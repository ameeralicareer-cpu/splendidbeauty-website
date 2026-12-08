// Drains the outbox. A failed send is retried later; the order itself is already stored.
import { deliveryLine } from './policy.js';
import { toDecimal } from './paypal.js';

/** @param {any} n @param {Record<string,string|undefined>} env */
export function renderMessage(n, env) {
  const o = n.order;
  const money = (/** @type {number} */ m) => `${o.currency} ${toDecimal(m, o.exponent)}`;
  const items = o.items.map((/** @type {any} */ i) => `${i.quantity} x ${i.title} (${i.option_label}) [${i.sku}]${i.preorder ? ' - PRE-ORDER' : ''}`);
  const address = [o.full_name, o.ship_to.line1, o.ship_to.line2, o.ship_to.city, o.ship_to.region, o.ship_to.postcode, o.country].filter(Boolean).join(', ');
  const owners = String(env.NOTIFY_EMAILS ?? '').split(',').map((x) => x.trim()).filter(Boolean).slice(0, 3);
  const summary = [...items, `Total: ${money(o.total_minor)}`, `Deliver to: ${address}`];
  if (n.kind === 'customer_confirmation') return { to: [o.email], subject: `Your Splendid Beauty order ${o.number} is confirmed`,
    text: [`Hello ${o.full_name},`, '', 'Thank you. We have received your payment.', '', ...summary, '', deliveryLine(o.country, o.has_preorder), '', 'Splendid Beauty'].join('\n') };
  if (n.kind === 'customer_dispatch') return { to: [o.email], subject: `Your order ${o.number} has been dispatched`,
    text: [`Hello ${o.full_name},`, '', `Your order ${o.number} is on its way.`, o.carrier ? `Carrier: ${o.carrier}` : '', o.tracking_number ? `Tracking number: ${o.tracking_number}` : '', '', 'Splendid Beauty'].join('\n') };
  const heading = n.kind === 'owner_paid' ? `NEW PAID ORDER ${o.number}: ${money(o.total_minor)}` : `CHECK ORDER ${o.number}: ${n.note} - do not dispatch until reviewed`;
  return { to: owners, subject: heading, text: [heading, '', ...summary, `Email: ${o.email}`, o.phone ? `Phone: ${o.phone}` : ''].join('\n') };
}

/** @param {{asServer: (fn: string, args: any) => Promise<any>}} db @param {Record<string,string|undefined>} env @param {typeof fetch} [fetcher] */
export async function dispatchOutbox(db, env, fetcher = fetch, limit = 10) {
  const send = env.NOTIFY_MODE === 'send' && env.APP_ENV === 'production';
  const batch = await db.asServer('claim_notifications', { p_limit: limit });
  const result = { claimed: batch.length, sent: 0, failed: 0 };
  for (const n of batch) {
    let ok = false, detail = '';
    try {
      const message = renderMessage(n, env);
      if (!send) { ok = true; detail = 'test mode: recorded, not sent'; }
      else if (!env.RESEND_API_KEY || !env.NOTIFY_FROM || !message.to.length) detail = 'email settings missing';
      else {
        const res = await fetcher('https://api.resend.com/emails', { method: 'POST',
          headers: { Authorization: 'Bearer ' + env.RESEND_API_KEY.trim(), 'Content-Type': 'application/json', 'Idempotency-Key': n.dedupe_key },
          body: JSON.stringify({ from: env.NOTIFY_FROM, to: message.to, subject: message.subject, text: message.text }) });
        ok = res.ok;
        detail = 'email provider status ' + res.status;
      }
    } catch { detail = 'send failed'; }
    await db.asServer('finish_notification', { p_id: n.id, p_ok: ok, p_detail: detail });
    result[ok ? 'sent' : 'failed']++;
  }
  return result;
}
