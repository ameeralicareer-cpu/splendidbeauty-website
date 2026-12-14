// Customer account area. Uses the same sign-in cookie as the trade portal. Identity always comes from the session inside the database.
import { ApiError, json, readJson, cookie, requireSameOrigin } from '../http.js';
import { TRADE_SESSION } from './trade.js';
import { notExpired } from './auth.js';

const text = (/** @type {unknown} */ v, /** @type {number} */ max) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const NO_STORE = { 'Cache-Control': 'no-store' };

/** @param {string} action @param {Request} request @param {{db: any, limit: (name: string, subject?: string) => Promise<void>, after: (p: Promise<any>) => void, dispatch: () => Promise<any>}} ctx */
export async function accountRoute(action, request, ctx) {
  const { db } = ctx;
  const token = cookie(request, TRADE_SESSION);
  if (!token) throw new ApiError(401, 'sign_in_required');
  notExpired(token);
  await ctx.limit('account');
  const url = new URL(request.url);
  if (request.method === 'GET') {
    if (action === 'overview') return json(await db.asUser('account_overview', {}, token), 200, NO_STORE);
    if (action === 'orders') return json({ items: await db.asUser('account_orders', {}, token) }, 200, NO_STORE);
    if (action === 'order') return json(await db.asUser('account_order', { p_number: text(url.searchParams.get('number'), 20) }, token), 200, NO_STORE);
    if (action === 'cases') return json({ items: await db.asUser('account_cases', {}, token) }, 200, NO_STORE);
    if (action === 'addresses') return json({ items: await db.asUser('account_addresses', {}, token) }, 200, NO_STORE);
    throw new ApiError(404, 'not_found');
  }
  if (request.method !== 'POST') throw new ApiError(405, 'method_not_allowed');
  requireSameOrigin(request);
  const body = await readJson(request, 20_000);
  if (action === 'profile') {
    await db.asUser('account_profile_save', { p: { full_name: text(body.full_name, 200), phone: text(body.phone, 40) } }, token);
    return json({ ok: true });
  }
  if (action === 'marketing') {
    if (typeof body.marketing !== 'boolean') throw new ApiError(400, 'bad_request');
    await db.asUser('account_marketing_set', { p_marketing: body.marketing }, token);
    return json({ ok: true });
  }
  if (action === 'address.save') {
    if (body.id !== undefined && body.id !== null && !UUID.test(String(body.id))) throw new ApiError(400, 'bad_request');
    const p = Object.fromEntries(['label', 'full_name', 'line1', 'line2', 'city', 'region', 'postcode', 'country', 'phone'].map((k) => [k, text(body[k], k === 'country' ? 10 : 200)]));
    return json({ id: await db.asUser('account_address_save', { p: { ...p, id: body.id ?? null, is_default: body.is_default === true } }, token) });
  }
  if (action === 'address.delete') {
    if (!UUID.test(String(body.id ?? ''))) throw new ApiError(400, 'bad_request');
    await db.asUser('account_address_delete', { p_id: body.id }, token);
    return json({ ok: true });
  }
  if (action === 'case') {
    const saved = await db.asUser('account_case_open', { p_number: text(body.order_number, 20), p_kind: text(body.kind, 10), p_reason: text(body.reason, 4000) }, token);
    ctx.after(ctx.dispatch());
    return json(saved);
  }
  throw new ApiError(404, 'not_found');
}
