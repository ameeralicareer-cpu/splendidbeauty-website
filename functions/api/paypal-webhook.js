import { API, token, json } from './_paypal.js';

// PayPal webhook: when a payment is captured, tell the shop owner by email (Resend) and/or Telegram.
// Needs Cloudflare variables: PAYPAL_CLIENT_ID, PAYPAL_CLIENT_SECRET, PAYPAL_WEBHOOK_ID (Live), plus
// email: RESEND_API_KEY and NOTIFY_EMAILS (comma separated, 1 to 3 addresses), optional NOTIFY_FROM
// and/or Telegram: TELEGRAM_BOT_TOKEN, TELEGRAM_CHAT_ID. Without them this does nothing and never blocks a sale.

async function verified(request, raw, env, t) {
  const h = request.headers;
  const r = await fetch(API + '/v1/notifications/verify-webhook-signature', {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + t, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      auth_algo: h.get('paypal-auth-algo'), cert_url: h.get('paypal-cert-url'), transmission_id: h.get('paypal-transmission-id'),
      transmission_sig: h.get('paypal-transmission-sig'), transmission_time: h.get('paypal-transmission-time'),
      webhook_id: String(env.PAYPAL_WEBHOOK_ID || '').trim(), webhook_event: JSON.parse(raw)
    })
  });
  const j = await r.json().catch(() => ({}));
  return j.verification_status === 'SUCCESS' ? true : (j.verification_status || ('http ' + r.status + ' ' + (j.name || '')));
}

// Short, secret-free result of each send, so PayPal's event log shows why an email did not go out.
async function summarise(results) {
  const out = [];
  for (const x of results) {
    if (x.status !== 'fulfilled') { out.push('error'); continue; }
    let t = ''; try { t = (await x.value.clone().text()).slice(0, 120); } catch (e) {}
    out.push(x.value.status + (x.value.ok ? '' : ' ' + t));
  }
  return out;
}

export async function onRequestPost({ request, env }) {
  try {
    const useTg = !!(env.TELEGRAM_BOT_TOKEN && env.TELEGRAM_CHAT_ID);
    const emails = String(env.NOTIFY_EMAILS || '').split(',').map(x => x.trim()).filter(Boolean).slice(0, 3);
    const useMail = !!(env.RESEND_API_KEY && emails.length);
    if (!env.PAYPAL_WEBHOOK_ID || (!useTg && !useMail)) return json({ ok: true, skipped: 'not configured' });
    const raw = await request.text();
    const t = await token(env);
    const vr = await verified(request, raw, env, t);
    if (vr !== true) return json({ error: 'bad signature', detail: String(vr).slice(0, 80) }, 400);
    const ev = JSON.parse(raw);
    if (ev.event_type !== 'PAYMENT.CAPTURE.COMPLETED') {
      // Every other PayPal event the owner ticks in the webhook: send a plain alert email so nothing is missed.
      const r0 = ev.resource || {};
      const label = {
        'PAYMENT.CAPTURE.PENDING': 'PAYMENT PENDING (not yet received)', 'PAYMENT.CAPTURE.DENIED': 'PAYMENT DENIED',
        'PAYMENT.CAPTURE.REFUNDED': 'REFUND ISSUED', 'PAYMENT.CAPTURE.REVERSED': 'PAYMENT REVERSED',
        'CUSTOMER.DISPUTE.CREATED': 'NEW DISPUTE OPENED, reply in PayPal', 'CUSTOMER.DISPUTE.UPDATED': 'DISPUTE UPDATED',
        'CUSTOMER.DISPUTE.RESOLVED': 'DISPUTE RESOLVED', 'CHECKOUT.ORDER.APPROVED': 'CUSTOMER APPROVED PAYMENT (capture pending)',
        'CHECKOUT.PAYMENT-APPROVAL.REVERSED': 'CUSTOMER PAYMENT APPROVAL REVERSED'
      }[ev.event_type] || ev.event_type;
      const amt = (r0.amount && (r0.amount.currency_code + ' ' + r0.amount.value)) || (r0.dispute_amount && (r0.dispute_amount.currency_code + ' ' + r0.dispute_amount.value)) || '';
      const l2 = ['PAYPAL ALERT: ' + label, amt ? 'Amount: ' + amt : '', r0.status ? 'Status: ' + r0.status : '',
        r0.status_details && r0.status_details.reason ? 'Reason: ' + r0.status_details.reason : '', r0.reason ? 'Reason: ' + r0.reason : '',
        'Event: ' + ev.event_type, 'ID: ' + (r0.id || r0.dispute_id || ''), ev.summary ? 'Summary: ' + ev.summary : '', 'Check PayPal for details.'].filter(Boolean);
      const j0 = [];
      if (useTg) j0.push(fetch('https://api.telegram.org/bot' + env.TELEGRAM_BOT_TOKEN + '/sendMessage', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ chat_id: env.TELEGRAM_CHAT_ID, text: l2.join('\n') }) }));
      if (useMail) j0.push(fetch('https://api.resend.com/emails', {
        method: 'POST', headers: { Authorization: 'Bearer ' + String(env.RESEND_API_KEY).trim(), 'Content-Type': 'application/json', 'Idempotency-Key': 'ev-' + ev.id },
        body: JSON.stringify({ from: env.NOTIFY_FROM || 'Splendid Beauty Orders <orders@splendidbeauty.co.uk>', to: emails, subject: l2[0], text: l2.join('\n') })
      }));
      const r0s = await Promise.allSettled(j0);
      return json({ ok: true, alerted: ev.event_type, mail: await summarise(r0s) });
    }
    const cap = ev.resource || {};
    const orderId = cap.supplementary_data && cap.supplementary_data.related_ids && cap.supplementary_data.related_ids.order_id;
    let lines = ['NEW SALE: ' + (cap.amount ? cap.amount.currency_code + ' ' + cap.amount.value : '')];
    let buyer = null;
    if (orderId) {
      const r = await fetch(API + '/v2/checkout/orders/' + orderId, { headers: { Authorization: 'Bearer ' + t } });
      const o = await r.json();
      const pu = (o.purchase_units || [])[0] || {};
      (pu.items || []).forEach(i => lines.push(i.quantity + ' x ' + i.name));
      const code = pu.custom_id && !/^SB-/i.test(pu.custom_id) ? pu.custom_id : '';
      if (code) lines.push('PROMO CODE: ' + code);
      else if (/\(code ([A-Z0-9]+)\)/.test(pu.description || '')) lines.push('PROMO CODE: ' + RegExp.$1);
      const sh = pu.shipping || {};
      const a = sh.address || {};
      const addr = [sh.name && sh.name.full_name, a.address_line_1, a.address_line_2, a.admin_area_2, a.admin_area_1, a.postal_code].filter(Boolean).join(', ');
      lines.push('SHIP TO: ' + (addr || 'address not received, check PayPal'));
      if (o.payer && o.payer.email_address) lines.push('Email: ' + o.payer.email_address);
      const ph = o.payer && o.payer.phone && o.payer.phone.phone_number && o.payer.phone.phone_number.national_number;
      if (ph) lines.push('Phone: ' + ph);
      lines.push('PayPal order: ' + orderId);
      if (o.payer && o.payer.email_address) {
        const bn = (o.payer.name && o.payer.name.given_name) || (sh.name && sh.name.full_name) || '';
        buyer = { email: o.payer.email_address, name: String(bn).split(' ')[0], items: (pu.items || []).map(i => i.quantity + ' x ' + i.name), addr, total: cap.amount ? cap.amount.currency_code + ' ' + cap.amount.value : '', orderId };
      }
    } else lines.push('PayPal capture: ' + cap.id);
    const jobs = [];
    if (useTg) jobs.push(fetch('https://api.telegram.org/bot' + env.TELEGRAM_BOT_TOKEN + '/sendMessage', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ chat_id: env.TELEGRAM_CHAT_ID, text: lines.join('\n') })
    }));
    const rkey = String(env.RESEND_API_KEY || '').trim();
    const from = env.NOTIFY_FROM || 'Splendid Beauty Orders <orders@splendidbeauty.co.uk>';
    if (useMail) jobs.push(fetch('https://api.resend.com/emails', {
      method: 'POST', headers: { Authorization: 'Bearer ' + rkey, 'Content-Type': 'application/json', 'Idempotency-Key': 'sale-' + (orderId || cap.id) },
      body: JSON.stringify({
        from: env.NOTIFY_FROM || 'Splendid Beauty Orders <orders@splendidbeauty.co.uk>',
        to: emails, subject: lines[0], text: lines.join('\n')
      })
    }));
    // Order confirmation to the customer
    if (env.RESEND_API_KEY && buyer && env.BUYER_CONFIRMATION !== 'off') {
      const esc = x => String(x).replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));
      const hi = buyer.name ? 'Hi ' + buyer.name + ',' : 'Hello,';
      const text = [hi, '', 'Thank you for your order with Splendid Beauty. We have received your payment and will dispatch your order shortly.', '',
        'ORDER SUMMARY', ...buyer.items, 'Total paid: ' + buyer.total, 'Order reference: ' + buyer.orderId, '',
        'DELIVERING TO', buyer.addr || 'Please reply to this email with your full delivery address.', '',
        'Estimated delivery: 4 to 5 working days after dispatch (free UK delivery).', '',
        'Questions? Reply to this email or message us on WhatsApp: +44 7946 633362.', 'Returns: https://splendidbeauty.co.uk/returns', '', 'Splendid Beauty', 'https://splendidbeauty.co.uk'].join('\n');
      const html = '<div style="font-family:Arial,sans-serif;max-width:560px;margin:auto;color:#1b1b1b;line-height:1.5">'
        + '<h2 style="margin:0 0 12px">Thank you for your order</h2><p>' + esc(hi) + '</p>'
        + '<p>We have received your payment and will dispatch your order shortly.</p>'
        + '<h3 style="margin:18px 0 6px;font-size:15px">Order summary</h3><p style="margin:0">' + buyer.items.map(esc).join('<br>') + '</p>'
        + '<p style="margin:8px 0 0"><b>Total paid: ' + esc(buyer.total) + '</b><br>Order reference: ' + esc(buyer.orderId) + '</p>'
        + '<h3 style="margin:18px 0 6px;font-size:15px">Delivering to</h3><p style="margin:0">' + (buyer.addr ? esc(buyer.addr) : 'Please reply to this email with your full delivery address.') + '</p>'
        + '<p style="margin:18px 0 0">Estimated delivery: 4 to 5 working days after dispatch (free UK delivery).</p>'
        + '<p>Questions? Reply to this email or message us on WhatsApp: +44 7946 633362.<br><a href="https://splendidbeauty.co.uk/returns">Returns information</a></p>'
        + '<p style="color:#777;font-size:13px">Splendid Beauty, https://splendidbeauty.co.uk</p></div>';
      jobs.push(fetch('https://api.resend.com/emails', {
        method: 'POST', headers: { Authorization: 'Bearer ' + rkey, 'Content-Type': 'application/json', 'Idempotency-Key': 'confirm-' + buyer.orderId },
        body: JSON.stringify({ from: env.BUYER_FROM || 'Splendid Beauty <orders@splendidbeauty.co.uk>', to: [buyer.email], reply_to: 'sales@splendidbeauty.co.uk',
          subject: 'Your Splendid Beauty order is confirmed', text, html })
      }));
    }
    const rs = await Promise.allSettled(jobs);
    return json({ ok: true, mail: await summarise(rs) });
  } catch (e) {
    return json({ error: 'server error', detail: String(e && e.message || e).slice(0, 80) }, 500);
  }
}
