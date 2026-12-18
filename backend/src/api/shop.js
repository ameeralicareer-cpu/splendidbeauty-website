// Public storefront and checkout. Prices and totals come only from the database.
import { ApiError, json, readJson, cookie, requireSameOrigin } from '../http.js';
import { paypalClient, toMinor } from '../paypal.js';
import { minorUnits } from '../currency.js';
import { hex, sha256 } from '../hash.js';
import { serverSecret } from '../server-secret.js';
import { checkLinkToken } from '../tracking.js';

const enc = new TextEncoder();
/** The order's link-revocation counter (migration 0041). Before that migration the function does not exist and every order counts as 0; any other fault is passed on, so a revoked link is never accepted by mistake.
 *  @param {any} db @param {string} number @returns {Promise<{exists: boolean, epoch: number}>} */
async function orderEpoch(db, number) {
  try {
    const e = await db.asServer('order_tracking_epoch', { p_number: number });
    return typeof e === 'number' ? { exists: true, epoch: e } : { exists: false, epoch: 0 };
  } catch (err) {
    if (err instanceof ApiError && err.status === 400) return { exists: true, epoch: 0 };
    throw err;
  }
}
/** Same idempotency key gives the same token, so a retried checkout stays trackable. */
async function trackingToken(/** @type {string} */ secret, /** @type {string} */ key) {
  const k = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return hex(await crypto.subtle.sign('HMAC', k, enc.encode(key)));
}
const COUNTRY = /^[A-Z]{2}$/;

/** Manual choice wins, then the saved choice, then Cloudflare's own country lookup. The IP is not stored.
 *  @param {Request & {cf?: {country?: string}}} request */
export function detectCountry(request) {
  const chosen = new URL(request.url).searchParams.get('country')?.toUpperCase();
  if (chosen && COUNTRY.test(chosen)) return { country: chosen, source: 'selected' };
  const saved = cookie(request, 'sb_country');
  if (saved && COUNTRY.test(saved)) return { country: saved, source: 'saved' };
  const edge = request.cf?.country;
  if (edge && COUNTRY.test(edge) && edge !== 'XX' && edge !== 'T1') return { country: edge, source: 'detected' };
  return { country: 'GB', source: 'default' };
}

/** @param {Request} request @param {any} db */
export async function storefrontRoute(/** @type {string} */ action, request, db, limit = async (/** @type {string} */ _n) => {}) {
  if (request.method !== 'GET') throw new ApiError(405, 'method_not_allowed');
  if (DISCOVERY.has(action)) return discovery(action, request, db, limit);
  const where = detectCountry(request);
  /** @type {Record<string,string>} */
  const headers = { 'Cache-Control': 'private, no-store' };
  if (where.source === 'selected') headers['Set-Cookie'] = `sb_country=${where.country}; Path=/; Secure; SameSite=Lax; Max-Age=15552000`;
  if (action === 'context') return json(where, 200, headers);
  if (action === 'markets') return json({ ...where, markets: await db.asVisitor('storefront_markets', {}) }, 200, headers);
  if (action === 'catalogue') {
    const codes = (new URL(request.url).searchParams.get('code') ?? '').split(',').map((s) => s.trim().toUpperCase()).filter(Boolean).slice(0, 100);
    const [markets, products] = await Promise.all([db.asVisitor('storefront_markets', {}),
      db.asVisitor('storefront_catalogue', { p_country: where.country, p_codes: codes.length ? codes : null })]);
    return json({ ...where, markets, products }, 200, headers);
  }
  if (action === 'prices') {
    const skus = (new URL(request.url).searchParams.get('sku') ?? '').split(',').map((s) => s.trim()).filter(Boolean).slice(0, 50);
    return json({ ...where, items: await db.asVisitor('storefront_prices', { p_country: where.country, p_skus: skus }) }, 200, headers);
  }
  if (action === 'discounts') return json({ ...where, rules: await db.asVisitor('storefront_qty_discounts', { p_country: where.country }) }, 200, headers);
  if (action === 'content') {
    const u = new URL(request.url), key = u.searchParams.get('key') ?? '', lang = u.searchParams.get('locale') ?? 'en';
    if (!/^[a-z0-9][a-z0-9/_-]{1,80}$/.test(key) || !/^[a-z]{2}(-[A-Z]{2})?$/.test(lang)) throw new ApiError(400, 'bad_request');
    return json({ page: await db.asVisitor('storefront_content', { p_key: key, p_locale: lang }) }, 200, { 'Cache-Control': 'public, max-age=300' });
  }
  if (action === 'evidence') {
    const code = (new URL(request.url).searchParams.get('code') ?? '').toUpperCase();
    if (!/^SB-[A-Z0-9-]{2,30}$/.test(code)) throw new ApiError(400, 'bad_request');
    return json({ items: await db.asVisitor('storefront_product_evidence', { p_product_code: code }) }, 200, { 'Cache-Control': 'public, max-age=300' });
  }
  throw new ApiError(404, 'not_found');
}

/** Only these fields, as short plain strings. The database cleans them again. @param {any} a */
export function attributionOf(a) {
  const o = a && typeof a === 'object' ? a : {};
  const s = (/** @type {string} */ k, /** @type {number} */ n) => (typeof o[k] === 'string' ? o[k].slice(0, n) : undefined);
  return Object.fromEntries(Object.entries({ source: s('source', 60), medium: s('medium', 60), campaign: s('campaign', 80), content: s('content', 80), term: s('term', 80),
    landing_path: s('landing_path', 200), referrer_host: s('referrer_host', 100), click_network: s('click_network', 10) }).filter(([, v]) => v));
}
const DISCOVERY = new Set(['search', 'facets', 'compare', 'product']);
const SEARCH_KEYS = ['country', 'q', 'category', 'collection', 'kind', 'steel', 'listed_steel', 'handedness', 'handle_type', 'size', 'min_price_minor', 'max_price_minor', 'availability', 'sort', 'limit', 'offset'];
/** Search, filters, comparison and product detail. An explicit ?country= makes the answer safe to cache for a short time because the address itself
 *  carries the country; without it the country is worked out per visitor and nothing is cached.
 *  @param {string} action @param {Request} request @param {any} db @param {(name: string) => Promise<void>} limit */
async function discovery(action, request, db, limit) {
  const u = new URL(request.url);
  for (const k of u.searchParams.keys()) if (!SEARCH_KEYS.includes(k) && !(action === 'compare' && k === 'code') && !(action === 'product' && k === 'code')) throw new ApiError(400, 'bad_filter');
  const explicit = u.searchParams.get('country');
  if (explicit !== null && !/^[A-Za-z]{2}$/.test(explicit)) throw new ApiError(400, 'bad_filter');
  const where = explicit ? { country: explicit.toUpperCase() } : detectCountry(request);
  /** @type {Record<string,string>} */
  const headers = explicit ? { 'Cache-Control': 'public, max-age=30, s-maxage=30', 'X-Content-Type-Options': 'nosniff' } : { 'Cache-Control': 'private, no-store' };
  // The request limit and the data lookup are independent database round trips, so they run together. If the limit says no, the answer is discarded.
  const limited = limit(action === 'compare' ? 'compare' : 'search');
  limited.catch(() => {});
  try {
    const answer = await discoveryAnswer(action, u, where, headers, db);
    await limited;
    return answer;
  } catch (e) {
    if (e instanceof ApiError && e.code === 'bad_filter') throw new ApiError(400, 'bad_filter');
    await limited;
    throw e;
  }
}

/** @param {string} action @param {URL} u @param {{country: string}} where @param {Record<string,string>} headers @param {any} db */
async function discoveryAnswer(action, u, where, headers, db) {
  {
    if (action === 'search') {
      /** @type {Record<string,string>} */
      const p = { country: where.country };
      for (const k of SEARCH_KEYS) { const v = u.searchParams.get(k); if (v !== null && k !== 'country') p[k] = v.slice(0, 80); }
      return json(await db.asVisitor('storefront_search', { p }), 200, headers);
    }
    if (action === 'facets') return json(await db.asVisitor('storefront_facets', { p_country: where.country }), 200, headers);
    if (action === 'compare') {
      const codes = (u.searchParams.get('code') ?? '').split(',').map((c) => c.trim().toUpperCase()).filter(Boolean);
      const result = await db.asVisitor('storefront_compare', { p_country: where.country, p_codes: codes.slice(0, 8) });
      return json({ ...result, rows: compareRows(result.products) }, 200, headers);
    }
    const found = await db.asVisitor('storefront_product', { p_country: where.country, p_code: (u.searchParams.get('code') ?? '').toUpperCase() });
    if (!found) throw new ApiError(404, 'not_found');
    return json(found, 200, headers);
  }
}

const SPEC_ORDER = ['Size', 'Type', 'Material', 'Finish', 'Style', 'Set', 'Look', 'Stone', 'Rings', 'Steel options', 'Steel', 'Packing', 'MOQ'];
/** Aligned rows for a comparison table. A value a product does not list is null, never guessed.
 *  @param {any[]} products */
export function compareRows(products) {
  const keys = new Set(); for (const p of products ?? []) for (const k of Object.keys(p.specs ?? {})) keys.add(k);
  const ordered = [...SPEC_ORDER.filter((k) => keys.has(k)), ...[...keys].filter((k) => !SPEC_ORDER.includes(k)).sort()];
  /** @type {[string, (p: any) => any][]} */
  const fixed = [
    ['Category', (/** @type {any} */ p) => p.category?.name ?? null], ['Kind', (/** @type {any} */ p) => p.kind ?? null],
    ['Verified steel', (/** @type {any} */ p) => (p.steel?.verified?.length ? p.steel.verified.join(', ') : null)],
    ['Steel listed on the product page', (/** @type {any} */ p) => (p.steel?.listed?.length ? p.steel.listed.join(', ') : null)],
    ['Handedness (verified)', (/** @type {any} */ p) => p.attributes?.handedness ?? null], ['Handle type (verified)', (/** @type {any} */ p) => p.attributes?.handle_type ?? null],
    ['Price from', (/** @type {any} */ p) => p.from_price ?? null], ['Availability', (/** @type {any} */ p) => p.availability ?? null]];
  return [
    ...fixed.map(([label, get]) => ({ label, source: 'verified-or-system', values: (products ?? []).map((/** @type {any} */ p) => get(p)) })),
    ...ordered.map((k) => ({ label: k, source: 'listing wording', values: (products ?? []).map((/** @type {any} */ p) => p.specs?.[k] ?? null) }))];
}

const pick = (/** @type {any} */ o, /** @type {string[]} */ keys) =>
  Object.fromEntries(keys.filter((k) => typeof o?.[k] === 'string' || typeof o?.[k] === 'number').map((k) => [k, String(o[k])]));

/** Where PayPal sends the customer back to. Only these pages are accepted; anything else falls back to the older bag page. */
export const RETURN_PAGES = new Set(['/preview-04', '/preview/checkout']);
/** @param {string} origin @param {string} path */
export const returnPage = (origin, path) => origin + (RETURN_PAGES.has(path) ? path : '/cart');

/** @param {string} action @param {Request} request @param {{env: any, db: any, fetcher: typeof fetch, after: (p: Promise<any>) => void, dispatch: () => Promise<any>, limit: (name: string, subject?: string) => Promise<void>}} ctx */
export async function checkoutRoute(action, request, ctx) {
  const { env, db, fetcher } = ctx;
  if (request.method !== 'POST') throw new ApiError(405, 'method_not_allowed');
  requireSameOrigin(request);
  const body = await readJson(request, 20_000);
  const host = new URL(request.url).hostname;
  if (action === 'orders' || action === 'capture' || action === 'track') await ctx.limit(action === 'orders' ? 'order' : action);

  if (action === 'track') {
    // Every failure gives the same answer, so a stranger cannot tell a real order number from a made-up one.
    const number = String(body.number ?? '').trim().toUpperCase(), token = String(body.token ?? '').trim().toLowerCase();
    if (!/^[A-Z0-9-]{3,40}$/.test(number) || !/^(?:[a-f0-9]{64}|v1\.\d{9,11}\.[a-f0-9]{64}|v2\.\d{9,11}\.\d{1,9}\.[a-f0-9]{64})$/.test(token)) throw new ApiError(404, 'not_found');
    await ctx.limit('track-order', number);
    let found = /^[a-f0-9]{64}$/.test(token) ? await db.asServer('track_order_details', { p_number: number, p_token_hash: await sha256(token), p_verified: false }) : null;
    if (!found) {
      // A link from one of our emails carries a signed token instead of the checkout token.
      const secret = await serverSecret(db, env, 'ORDER_TOKEN_SECRET');
      const order = await orderEpoch(db, number); // the order's revocation counter; a missing order is refused like any other failure
      if (secret.length >= 32 && order.exists && await checkLinkToken(secret, number, token, Date.now(), order.epoch)) found = await db.asServer('track_order_details', { p_number: number, p_token_hash: null, p_verified: true });
    }
    if (!found) throw new ApiError(404, 'not_found');
    return json(found, 200, { 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' });
  }
  if (action === 'orders') {
    const secret = await serverSecret(db, env, 'ORDER_TOKEN_SECRET');
    if (secret.length < 32) throw new ApiError(503, 'checkout_not_configured');
    const paypal = paypalClient(env, host, fetcher); // fail before reserving stock
    const token = await trackingToken(secret, String(body.idempotency_key ?? ''));
    // Only these fields are read. Any price or total sent by the browser is dropped here.
    const p = {
      ...pick(body, ['idempotency_key', 'country', 'email', 'full_name', 'phone', 'discount_code']),
      shipping: pick(body.shipping, ['line1', 'line2', 'city', 'region', 'postcode']),
      items: Array.isArray(body.items) ? body.items.slice(0, 31).map((i) => pick(i, ['sku', 'quantity', 'option_label'])) : [],
      access_token_hash: await sha256(token)
    };
    await ctx.limit('order-email', String(body.email ?? ''));
    const order = await db.asServer('create_order', { p });
    const referral = String(body.referral_code ?? '').toUpperCase();
    // Records who referred the sale. It never changes the price, and a bad code never blocks checkout.
    if (/^[A-Z0-9]{3,20}$/.test(referral)) await db.asServer('attach_referral', { p_order: order.order_id, p_code: referral }).catch(() => {});
    // First-touch attribution, promotion code and referral link: stored once per order, never blocks checkout, never stores the click id itself.
    await db.asServer('set_order_attribution', { p_number: order.number, p: attributionOf(body.attribution) }).catch(() => {});
    let paypalOrderId = order.provider_order_id;
    if (!paypalOrderId) {
      paypalOrderId = await paypal.createOrder(order, p.shipping, String(body.full_name ?? ''),
        returnPage(new URL(request.url).origin, String(body.return_path ?? '')));
      await db.asServer('attach_provider_order', { p_order: order.order_id, p_provider_order_id: paypalOrderId });
    }
    return json({ number: order.number, paypal_order_id: paypalOrderId, currency: order.currency, exponent: order.exponent,
      subtotal_minor: order.subtotal_minor, discount_minor: order.discount_minor, total_minor: order.total_minor,
      has_preorder: order.has_preorder, tracking_token: token, approve_url: paypal.approveUrl(paypalOrderId) });
  }
  if (action === 'capture') {
    const id = String(body.paypal_order_id ?? '');
    if (!/^[A-Z0-9-]{8,40}$/.test(id)) throw new ApiError(400, 'bad_request');
    const paypal = paypalClient(env, host, fetcher);
    const open = await db.asServer('begin_capture', { p_provider_order_id: id });
    if (!open.can_capture) {
      if (open.status === 'paid' || open.status === 'fulfilled') return json({ number: open.number, status: open.status });
      throw new ApiError(409, open.reason ?? 'order_not_open'); // nothing has been charged
    }
    let r = await paypal.capture(id);
    if (!r.ok) r = await paypal.getOrder(id); // already captured, or declined: ask PayPal what is true
    const capture = r.data?.purchase_units?.[0]?.payments?.captures?.[0];
    if (!capture) throw new ApiError(402, 'payment_not_completed');
    const result = await recordCapture(db, env, id, capture, open.exponent);
    ctx.after(ctx.dispatch());
    if (result.status !== 'paid' && result.status !== 'fulfilled') {
      return json({ number: result.number, status: result.result === 'not_completed' ? 'payment_pending' : 'payment_review' }, 202);
    }
    return json({ number: result.number, status: result.status });
  }
  throw new ApiError(404, 'not_found');
}

/** @param {any} db @param {any} env @param {string} paypalOrderId @param {any} capture @param {number} exponent */
export async function recordCapture(db, env, paypalOrderId, capture, exponent) {
  const merchant = String(env.PAYPAL_MERCHANT_ID ?? '').trim();
  if (!merchant) throw new ApiError(503, 'payments_not_configured');
  // Money sent to any other account is not payment for our order.
  if (capture.payee?.merchant_id && capture.payee.merchant_id !== merchant) throw new ApiError(409, 'wrong_merchant');
  const amount = toMinor(capture.amount?.value, exponent);
  return db.asServer('record_capture', { p_provider_order_id: paypalOrderId, p_capture_id: String(capture.id ?? ''),
    p_amount_minor: amount ?? -1, p_currency: String(capture.amount?.currency_code ?? ''), p_status: String(capture.status ?? '') });
}

/** PayPal webhook: signature first, then facts are re-read from PayPal rather than trusted from the message.
 *  @param {Request} request @param {{env: any, db: any, fetcher: typeof fetch, after: (p: Promise<any>) => void, dispatch: () => Promise<any>, limit: (name: string) => Promise<void>}} ctx */
export async function webhookRoute(request, ctx) {
  const { env, db, fetcher } = ctx;
  if (request.method !== 'POST') throw new ApiError(405, 'method_not_allowed');
  await ctx.limit('webhook');
  const raw = await request.text();
  if (raw.length > 200_000) throw new ApiError(413, 'too_large');
  let event;
  try { event = JSON.parse(raw); } catch { throw new ApiError(400, 'bad_json'); }
  const paypal = paypalClient(env, new URL(request.url).hostname, fetcher);
  if (!(await paypal.verifyWebhook(request.headers, event))) throw new ApiError(400, 'bad_signature');

  const type = String(event.event_type ?? ''), resource = event.resource ?? {};
  let result = 'ignored';
  try {
    if (type === 'PAYMENT.CAPTURE.COMPLETED') {
      const orderId = resource.supplementary_data?.related_ids?.order_id;
      if (orderId) {
        const o = await paypal.getOrder(orderId);
        const unit = o.data?.purchase_units?.[0];
        const capture = unit?.payments?.captures?.find((/** @type {any} */ c) => c.id === resource.id);
        if (!o.ok || !capture) throw new ApiError(502, 'payment_provider_error');
        const target = await db.asServer('begin_capture', { p_provider_order_id: orderId });
        result = (await recordCapture(db, env, orderId, { ...capture, payee: unit.payee }, target.exponent)).result;
        ctx.after(ctx.dispatch());
      }
    } else if (type === 'PAYMENT.CAPTURE.REFUNDED' || type === 'PAYMENT.CAPTURE.REVERSED') {
      const up = (resource.links ?? []).find((/** @type {any} */ l) => l.rel === 'up')?.href ?? '';
      const captureId = type.endsWith('REVERSED') && !up ? resource.id : up.split('/').pop();
      const currency = String(resource.amount?.currency_code ?? '').toUpperCase();
      if (!captureId) throw new ApiError(400, 'bad_event');
      // Read the amount with the order's own exponent (never an assumed two decimals) and refuse a currency that is not the order's.
      const known = await db.asServer('capture_currency', { p_capture_id: captureId });
      if (!known) throw new ApiError(409, 'capture_not_recorded'); // out of order: PayPal delivers it again later
      const amount = known.currency === currency && minorUnits(currency) === known.exponent ? toMinor(resource.amount?.value, known.exponent) : null;
      if (amount === null) throw new ApiError(400, 'bad_event');
      result = (await db.asServer('record_reversal', { p_capture_id: captureId, p_reversal_id: type.endsWith('REVERSED') ? 'reversal-' + resource.id : resource.id,
        p_kind: type.endsWith('REVERSED') ? 'reversal' : 'refund', p_amount_minor: amount, p_currency: currency })).result;
      ctx.after(ctx.dispatch());
    }
  } catch (e) {
    // An order this system never created (for example from the current shop buttons) is not retried.
    if (e instanceof ApiError && e.code === 'unknown_order') result = 'unknown_order';
    else throw e; // PayPal will deliver the event again
  }
  await db.asServer('record_payment_event', { p_provider: 'paypal', p_event_id: String(event.id ?? ''), p_type: type, p_result: result });
  return json({ ok: true, result });
}
