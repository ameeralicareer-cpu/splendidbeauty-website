import { API, token, json } from './_paypal.js';

// Adds the delivery address from Apple Pay / Google Pay to the order, then captures the payment.
export async function onRequestPost({ request, env }) {
  try {
    const { id, shipping, action } = await request.json();
    if (!/^[A-Z0-9]{10,30}$/.test(String(id || ''))) return json({ error: 'bad id' }, 400);
    let shipText = '';
    const a0 = shipping && shipping.address || {};
    if (!(shipping && String(shipping.name || '').trim() && String(a0.address_line_1 || '').trim() && String(a0.admin_area_2 || '').trim() && String(a0.postal_code || '').trim())) {
      return json({ error: 'shipping required' }, 400);
    }
    const t = await token(env);
    const H = { Authorization: 'Bearer ' + t, 'Content-Type': 'application/json' };
    if (shipping && shipping.address && shipping.address.address_line_1) {
      const s = {
        name: { full_name: String(shipping.name || '').slice(0, 300) },
        address: {
          address_line_1: String(shipping.address.address_line_1).slice(0, 300),
          address_line_2: String(shipping.address.address_line_2 || '').slice(0, 300) || undefined,
          admin_area_2: String(shipping.address.admin_area_2 || '').slice(0, 120),
          admin_area_1: String(shipping.address.admin_area_1 || '').slice(0, 300) || undefined,
          postal_code: String(shipping.address.postal_code || '').slice(0, 60),
          country_code: 'GB'
        }
      };
      const path = "/purchase_units/@reference_id=='default'/shipping";
      if (action === 'shipping') {
        // Must happen BEFORE the wallet confirms the order: PayPal refuses to change shipping afterwards (NOT_PATCHABLE).
        let pr = await fetch(API + '/v2/checkout/orders/' + id, { method: 'PATCH', headers: H, body: JSON.stringify([{ op: 'add', path, value: s }]) });
        if (!pr.ok) pr = await fetch(API + '/v2/checkout/orders/' + id, { method: 'PATCH', headers: H, body: JSON.stringify([{ op: 'replace', path, value: s }]) });
        return pr.ok ? json({ ok: true }) : json({ error: 'shipping not saved' }, 502);
      }
      shipText = [s.name.full_name, s.address.address_line_1, s.address.address_line_2, s.address.admin_area_2, s.address.admin_area_1, s.address.postal_code].filter(Boolean).join(', ');
    }
    const r = await fetch(API + '/v2/checkout/orders/' + id + '/capture', { method: 'POST', headers: H, body: '{}' });
    const j = await r.json();
    if (j.status !== 'COMPLETED') return json({ error: 'not completed', status: j.status }, 402);
    // Safety copy: email the delivery address straight away, in case PayPal does not keep it on the order.
    try {
      const to = String(env.NOTIFY_EMAILS || '').split(',').map(x => x.trim()).filter(Boolean).slice(0, 3);
      if (shipText && env.RESEND_API_KEY && to.length) {
        await fetch('https://api.resend.com/emails', {
          method: 'POST', headers: { Authorization: 'Bearer ' + String(env.RESEND_API_KEY).trim(), 'Content-Type': 'application/json' },
          body: JSON.stringify({ from: env.NOTIFY_FROM || 'Splendid Beauty Orders <orders@splendidbeauty.co.uk>', to,
            subject: 'DELIVERY ADDRESS for PayPal order ' + id, text: 'SHIP TO: ' + shipText + '\nPayPal order: ' + id })
        });
      }
    } catch (e) {}
    return json({ id: j.id, status: j.status });
  } catch (e) {
    return json({ error: 'server error' }, 500);
  }
}
