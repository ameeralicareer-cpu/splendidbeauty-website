// Drains the outbox. A failed send is retried later; the order itself is already stored.
import { deliveryLine } from './policy.js';
import { toDecimal } from './paypal.js';
import { quotationPdf } from './quotation-pdf.js';
import { POLICY } from './policy.js';
import { serverSecret } from './server-secret.js';
import { ApiError } from './http.js';
import { linkToken, trackUrl, LINK_DAYS } from './tracking.js';

const STAGES = /** @type {Record<string,string>} */ ({ preparing: `Your sample is being prepared. This usually takes ${POLICY.sampleWeeks}.`,
  sample_preparing: `Your sample is being prepared. This usually takes ${POLICY.sampleWeeks}.`, dispatched: 'Your sample has been dispatched.',
  sample_dispatched: 'Your sample has been dispatched.', in_production: `Your order is in production. Manufacturing usually takes ${POLICY.bulkWeeks}.`, shipped: 'Your order has been shipped.' });
const CASES = /** @type {Record<string,string>} */ ({ requested: 'We have received your request and will reply with the next step.',
  authorised: 'Your return is authorised. We will confirm where to send the item.', rejected: 'We are not able to accept this request as it stands. Reply to this email if you have more information. This does not affect your statutory rights.',
  replacement_approved: 'A new replacement piece has been approved.', replacement_sent: 'Your replacement has been sent.',
  refund_approved: 'Your refund has been approved.', refund_recorded: 'Your refund has been issued.' });

/** Messages that are not about one retail order. @param {any} m @param {Record<string,string|undefined>} env */
export function renderMail(m, env) {
  const p = m.payload ?? {};
  const owners = String(env.NOTIFY_EMAILS ?? '').split(',').map((x) => x.trim()).filter(Boolean).slice(0, 3);
  const to = m.to ? [m.to] : owners;
  const site = String(env.SITE_URL ?? 'https://splendidbeauty.co.uk').replace(/\/+$/, '');
  const out = (/** @type {string} */ subject, /** @type {(string|false|null|undefined)[]} */ lines) => ({ to, subject: subject.replace(/[\r\n]+/g, ' ').slice(0, 200), text: lines.filter((l) => typeof l === 'string').join('\n') });
  const sign = ['', 'Splendid Beauty'];
  const stop = p.token ? ['', `Stop these emails: ${site}/api/v1/public/unsubscribe?token=${p.token}`] : [];
  switch (m.kind) {
    case 'enquiry_owner': return out(`NEW ${String(p.kind).toUpperCase()}: ${p.number}`, [`Name: ${p.name ?? '-'}`, p.company && `Company: ${p.company}`, p.email && `Email: ${p.email}`, p.country && `Country: ${p.country}`, p.message && '', p.message]);
    case 'enquiry_ack': return out(`We have your enquiry ${p.number}`, [`Hello ${p.name},`, '', `Thank you. Your reference is ${p.number}. We will reply by email.`, ...sign]);
    case 'trade_decision': return out(p.status === 'approved' ? 'Your trade account is approved' : 'Your trade account application', [p.status === 'approved' ? `Your trade account is approved. Sign in at ${site}/portal/trade` : 'We are not able to approve a trade account at this time. Reply to this email if you have questions.', ...sign]);
    case 'quotation': return out(`Quotation ${p.number} from Splendid Beauty`, [`Hello ${p.quotation.customer.contact_name || p.quotation.customer.name},`, '', `Your quotation ${p.number} is attached. It is valid until ${p.quotation.valid_until}.`, 'Reply to this email to ask a question or to accept.', ...sign]);
    case 'trade_stage': return out(`${p.number}: ${p.title}`, [STAGES[p.stage] ?? '', p.carrier && `Carrier: ${p.carrier}`, p.tracking && `Tracking number: ${p.tracking}`, ...sign]);
    case 'case_owner': return out(`${String(p.kind).toUpperCase()} REQUEST ${p.number} for ${p.order}`, [p.within_window ? 'Within the allowed period.' : 'OUTSIDE the configured return window: decide manually.', '', p.reason]);
    case 'case_update': return out(`Your ${p.kind} request ${p.number}`, [CASES[p.status] ?? '', p.tracking && p.status === 'replacement_sent' && `Tracking number: ${p.tracking}`, ...sign]);
    case 'marketing_confirm': return out('Please confirm your Splendid Beauty emails', ['You (or someone using this address) asked to receive offers and news from Splendid Beauty.', '', `To confirm, open: ${site}/api/v1/public/confirm-marketing?token=${p.confirm}`, '', 'If this was not you, ignore this email and nothing will be sent.', ...sign]);
    case 'cart_reminder': return out('You left something in your basket', ['You asked us to remind you about your saved basket.', '', `Return to it: ${site}/cart?recover=${p.recovery}`, ...sign, ...stop]);
    case 'followup_digest': return out(`Follow-ups due: ${p.items.length}`, p.items.map((/** @type {any} */ i) => `${i.due_on}  ${i.name}: ${i.note}`));
    case 'low_stock': return out(`Low stock: ${p.items.length} item(s)`, p.items.map((/** @type {any} */ i) => `${i.sku}: ${i.available} available`));
    case 'low_stock_test': return out(`Sandbox test stock low: ${p.items.length} item(s)`, ['These are sandbox test items, not real shortages.', ...p.items.map((/** @type {any} */ i) => `${i.sku}: ${i.available} available`)]);
    case 'back_in_stock': return out(`Back in stock: ${p.title}`, [`${p.title} (${p.option_label}) is available again.`, site + p.url, ...sign, ...stop]);
    case 'review_request': return out('How are your Splendid Beauty tools?', [`Hello ${p.name},`, '', `We hope order ${p.number} is serving you well. Reply to this email with your honest feedback.`, ...sign, ...stop]);
    default: return null;
  }
}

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

const esc = (/** @type {string} */ t) => String(t).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
/** Branded HTML version of a plain-text message. The text part is always sent too. Customer text is escaped; web addresses become links.
 *  @param {string} subject @param {string} text */
export function brandHtml(subject, text) {
  const body = esc(text).split(/\n{2,}/).map((para) => `<p style="margin:0 0 14px;line-height:1.55">${para.replace(/\n/g, '<br>').replace(/(https:\/\/[^\s<]+)/g, '<a href="$1" style="color:#8a6a1f">$1</a>')}</p>`).join('');
  return `<!doctype html><html lang="en-GB"><body style="margin:0;background:#f6f4ef;font-family:Helvetica,Arial,sans-serif;color:#1c1c1f"><table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:24px 12px">`
    + `<table role="presentation" width="600" cellpadding="0" cellspacing="0" style="max-width:600px;width:100%;background:#fff;border-radius:6px;overflow:hidden"><tr><td style="background:#0f0f12;color:#d9b45a;padding:18px 24px;font-size:18px;letter-spacing:2px">SPLENDID BEAUTY</td></tr>`
    + `<tr><td style="padding:24px"><h1 style="font-size:20px;margin:0 0 16px">${esc(subject)}</h1>${body}</td></tr>`
    + `<tr><td style="padding:16px 24px;background:#f6f4ef;font-size:12px;color:#666">Splendid Beauty, professional hairdressing instruments. Reply to this email if you need help.</td></tr></table></td></tr></table></body></html>`;
}

const base64 = (/** @type {Uint8Array} */ b) => { let s = ''; for (let i = 0; i < b.length; i += 32768) s += String.fromCharCode(...b.subarray(i, i + 32768)); return btoa(s); };

/** Exact, lower-case addresses only (no wildcards, no domains), at most five. @param {Record<string,string|undefined>} env */
export function testAllowlist(env) {
  const list = String(env.NOTIFY_ALLOWLIST ?? '').split(',').map((x) => x.trim().toLowerCase()).filter((x) => /^[^\s@*]+@[^\s@*]+\.[^\s@*]+$/.test(x));
  return new Set(list.slice(0, 5));
}

/** Adds a secure "track your order" line to the customer's confirmation and dispatch emails. A missing secret leaves the email as it was.
 *  @param {any} message @param {any} n @param {any} db @param {Record<string,string|undefined>} env */
export async function withTrackLink(message, n, db, env) {
  if (!message || !['customer_confirmation', 'customer_dispatch'].includes(n.kind) || !n.order?.number) return message;
  const secret = await serverSecret(db, env, 'ORDER_TOKEN_SECRET');
  if (secret.length < 32) return message;
  let epoch = null; // before migration 0041 the function is missing and the email carries a v1 link
  try { const e = await db.asServer('order_tracking_epoch', { p_number: n.order.number }); if (typeof e === 'number') epoch = e; } catch (err) { if (!(err instanceof ApiError) || err.status !== 400) throw err; }
  const url = trackUrl(env, n.order.number, await linkToken(secret, n.order.number, Date.now(), epoch));
  const lines = message.text.split('\n'), at = lines.lastIndexOf('Splendid Beauty');
  const add = ['Track your order: ' + url, `This link works for ${LINK_DAYS} days. Only share it with people you trust: anyone who has it can see the status of this order.`, ''];
  if (at >= 0) lines.splice(at, 0, ...add); else lines.push('', ...add.slice(0, 2));
  return { ...message, text: lines.join('\n') };
}

/** @param {{asServer: (fn: string, args: any) => Promise<any>}} db @param {Record<string,string|undefined>} env @param {typeof fetch} [fetcher]
 *  @param {number} [limit] @param {(path: string) => Promise<Uint8Array|null>} [loadImage] */
export async function dispatchOutbox(db, env, fetcher = fetch, limit = 10, loadImage = undefined) {
  const production = env.APP_ENV === 'production';
  // Production sends when NOTIFY_MODE=send. Outside production nothing leaves the system unless NOTIFY_MODE=allowlist, and then only to exact addresses in NOTIFY_ALLOWLIST.
  const allow = production ? null : testAllowlist(env);
  const send = production ? env.NOTIFY_MODE === 'send' : env.NOTIFY_MODE === 'allowlist' && allow !== null && allow.size > 0;
  const batch = await db.asServer('claim_notifications', { p_limit: limit });
  const mail = await db.asServer('claim_mail', { p_limit: limit });
  const result = { claimed: batch.length + mail.length, sent: 0, failed: 0 };
  const queue = [
    ...batch.map((/** @type {any} */ n) => ({ id: n.id, key: n.dedupe_key, finish: 'finish_notification', build: async () => withTrackLink(renderMessage(n, env), n, db, env) })),
    ...mail.map((/** @type {any} */ m) => ({ id: m.id, key: m.dedupe_key, finish: 'finish_mail', build: async () => {
      const message = /** @type {any} */ (renderMail(m, env));
      if (message && m.kind === 'quotation') message.attachments = [{ filename: m.payload.number + '.pdf', content: base64(await quotationPdf(m.payload.quotation, loadImage)) }];
      return message;
    } }))
  ];
  for (const item of queue) {
    let ok = false, detail = '';
    try {
      const message = await item.build();
      if (message && allow !== null && send) { message.to = message.to.filter((/** @type {string} */ a) => allow.has(String(a).trim().toLowerCase())); }
      if (!message) detail = 'unknown message type';
      else if (!send) { ok = true; detail = 'test mode: recorded, not sent'; }
      else if (allow !== null && message.to.length === 0) { ok = true; detail = 'recipient not on the test allowlist: recorded, not sent'; }
      else if (!env.RESEND_API_KEY || !env.NOTIFY_FROM || !message.to.length) detail = 'email settings missing';
      else {
        if (!message.html) message.html = brandHtml(message.subject, message.text);
        const res = await fetcher('https://api.resend.com/emails', { method: 'POST',
          headers: { Authorization: 'Bearer ' + env.RESEND_API_KEY.trim(), 'Content-Type': 'application/json', 'Idempotency-Key': item.key },
          body: JSON.stringify({ from: env.NOTIFY_FROM, ...message }) });
        ok = res.ok;
        detail = 'email provider status ' + res.status;
      }
    } catch { detail = 'send failed'; }
    await db.asServer(item.finish, { p_id: item.id, p_ok: ok, p_detail: detail });
    result[ok ? 'sent' : 'failed']++;
  }
  return result;
}
