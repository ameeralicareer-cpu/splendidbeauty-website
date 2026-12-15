// Forms anyone can send: business enquiries, back-in-stock, return and warranty requests, unsubscribe.
// Each is rate limited, same-origin, and reads only the fields listed here.
import { ApiError, json, readJson, requireSameOrigin } from '../http.js';
import { casePhoto, uploadPermission } from './case-photo.js';
import { oemFile, oemUploadPermission } from './oem-file.js';

const KINDS = ['general', 'wholesale', 'quote', 'oem', 'sample', 'academy', 'distributor', 'rep', 'ambassador', 'affiliate'];
const DETAILS = ['instrument', 'steel', 'size', 'finish', 'branding', 'packaging', 'quantity', 'timeline', 'territory', 'social', 'students'];
const text = (/** @type {unknown} */ v, /** @type {number} */ max) => (typeof v === 'string' || typeof v === 'number' ? String(v).trim().slice(0, max) : '');
const fields = (/** @type {any} */ o, /** @type {Record<string, number>} */ spec) => Object.fromEntries(Object.entries(spec).map(([k, n]) => [k, text(o?.[k], n)]));
const UUIDISH = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const NO_CART_CACHE = { 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const page = (/** @type {string} */ body) => new Response(`<!doctype html><html lang="en-GB"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>Email preferences</title><body style="font:16px system-ui;max-width:32rem;margin:3rem auto;padding:0 1rem">${body}</body></html>`,
  { headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'Referrer-Policy': 'same-origin', 'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'" } });

/** @param {string} action @param {Request} request @param {{db: any, env: any, bot: (body: any) => Promise<void>, limit: (name: string, subject?: string) => Promise<void>, after: (p: Promise<any>) => void, dispatch: () => Promise<any>}} ctx */
export async function publicRoute(action, request, ctx) {
  if (action === 'unsubscribe') {
    const token = new URL(request.url).searchParams.get('token') ?? '';
    if (!UUID.test(token)) throw new ApiError(400, 'bad_request');
    // Mail scanners open links, so opening the page changes nothing; the button does.
    if (request.method === 'GET') return page(`<h1>Stop marketing emails?</h1><form method="post" action="/api/v1/public/unsubscribe?token=${token}"><button style="font:inherit;padding:.6rem 1rem">Unsubscribe</button></form>`);
    if (request.method !== 'POST') throw new ApiError(405, 'method_not_allowed');
    await ctx.limit('unsubscribe');
    await ctx.db.asServer('unsubscribe', { p_token: token });
    return page('<h1>Done</h1><p>You will not receive further marketing emails from Splendid Beauty. Messages about your orders are still sent.</p>');
  }
  if (action === 'confirm-marketing') {
    const token = new URL(request.url).searchParams.get('token') ?? '';
    if (!UUID.test(token)) throw new ApiError(400, 'bad_request');
    // Same rule as unsubscribe: opening the link (mail scanners do) changes nothing; the button confirms.
    if (request.method === 'GET') return page(`<h1>Confirm marketing emails?</h1><p>Press the button to confirm you want occasional offers and news from Splendid Beauty. You can stop at any time.</p><form method="post" action="/api/v1/public/confirm-marketing?token=${token}"><button style="font:inherit;padding:.6rem 1rem">Yes, send me offers</button></form>`);
    if (request.method !== 'POST') throw new ApiError(405, 'method_not_allowed');
    await ctx.limit('unsubscribe');
    const ok = await ctx.db.asServer('marketing_confirm', { p_token: token });
    return page(ok === true ? '<h1>Confirmed</h1><p>Thank you. You will now receive occasional offers and news.</p>' : '<h1>Link expired</h1><p>This confirmation link is no longer valid. Please sign up again.</p>');
  }
  if (action === 'config' && request.method === 'GET') return json({ turnstile_site_key: String(ctx.env.TURNSTILE_SECRET_KEY ? ctx.env.TURNSTILE_SITE_KEY ?? '' : '') });
  if (request.method !== 'POST') throw new ApiError(405, 'method_not_allowed');
  requireSameOrigin(request);
  if (action === 'case-photo') return casePhoto(request, ctx);
  if (action === 'oem-file') return oemFile(request, ctx);
  const body = await readJson(request, 30_000);
  if (body.website_url) return json({ ok: true }); // a hidden field only automated spam fills in
  if (!action.startsWith('cart/')) await ctx.bot(body);
  if (action === 'cart/save') {
    await ctx.limit('cart-save');
    const reminders = body.reminders_requested === true;
    if (reminders) await ctx.bot(body); // the email path needs the bot check; a plain save does not
    if (reminders) await ctx.limit('enquiry-email', text(body.email, 200)); // one address cannot be flooded with confirmation requests
    const items = (Array.isArray(body.items) ? body.items.slice(0, 31) : []).map((i) => ({ sku: text(i?.sku, 50), quantity: i?.quantity }));
    const saved = await ctx.db.asServer('save_cart', { p: { token: typeof body.token === 'string' && UUIDISH.test(body.token) ? body.token : undefined, country: text(body.country, 2), items,
      reminders_requested: reminders, email: reminders ? text(body.email, 200) : undefined } });
    if (reminders) ctx.after(ctx.dispatch());
    return json(saved, 200, NO_CART_CACHE);
  }
  if (action === 'cart/recover' || action === 'cart/delete') {
    await ctx.limit('cart-recover');
    if (typeof body.token !== 'string' || !UUIDISH.test(body.token)) throw new ApiError(404, 'not_found');
    if (action === 'cart/delete') return json({ deleted: (await ctx.db.asServer('delete_cart', { p_token: body.token })) === true }, 200, NO_CART_CACHE);
    const cart = await ctx.db.asServer('recover_cart', { p_token: body.token });
    if (!cart) throw new ApiError(404, 'not_found'); // unknown and expired links look the same
    return json(cart, 200, NO_CART_CACHE);
  }

  if (action === 'enquiry') {
    await ctx.limit('enquiry');
    const base = fields(body, { name: 200, company: 200, email: 200, phone: 40, country: 2, website: 300, message: 4000, kind: 20 });
    if (!KINDS.includes(base.kind)) throw new ApiError(400, 'bad_request');
    await ctx.limit('enquiry-email', base.email);
    const items = (Array.isArray(body.items) ? body.items.slice(0, 100) : []).map((i) => fields(i, { sku: 50, quantity: 6 })).filter((i) => i.sku && /^\d+$/.test(i.quantity));
    const details = Object.fromEntries(Object.entries(fields(body.details, Object.fromEntries(DETAILS.map((d) => [d, 400])))).filter(([, v]) => v));
    const saved = await ctx.db.asServer('submit_enquiry', { p: { ...base, items, details } });
    if (body.consent_marketing === true) await ctx.db.asServer('record_consent', { p_email: base.email, p_source: 'enquiry form' });
    ctx.after(ctx.dispatch());
    return json(saved);
  }
  if (action === 'back-in-stock') {
    await ctx.limit('notify');
    await ctx.limit('notify-email', text(body.email, 200)); // nobody can sign a stranger's address up to many alerts
    await ctx.db.asServer('request_back_in_stock', { p_email: text(body.email, 200), p_sku: text(body.sku, 50) });
    return json({ ok: true });
  }
  if (action === 'case') {
    await ctx.limit('case');
    const saved = await ctx.db.asServer('open_case', { p: fields(body, { order_number: 20, email: 200, kind: 10, reason: 4000 }) });
    ctx.after(ctx.dispatch());
    const { window_basis: _internal, ...visible } = saved;
    return json({ ...visible, upload: await uploadPermission(ctx.db, ctx.env, saved.number) });
  }
  if (action === 'configurator') {
    await ctx.limit('configurator');
    const base = fields(body, { name: 200, company: 200, email: 200, phone: 40, country: 2, website: 300, model_ref: 120, steel: 80, size: 40, finish: 120, logo_note: 1000, packaging: 300, quantity: 8, notes: 4000 });
    if (!/^\d{1,7}$/.test(base.quantity)) throw new ApiError(400, 'bad_request');
    await ctx.limit('enquiry-email', base.email);
    const saved = await ctx.db.asServer('configurator_submit', { p: { ...base, quantity: Number(base.quantity) } });
    ctx.after(ctx.dispatch());
    const { window_basis: _internal, ...visible } = saved;
    return json({ ...visible, upload: await oemUploadPermission(ctx.db, ctx.env, saved.number) });
  }
  throw new ApiError(404, 'not_found');
}
