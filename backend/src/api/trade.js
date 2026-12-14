// Trade customer portal. A separate sign-in cookie from the admin; the database decides what each business sees.
import { ApiError, json, readJson, cookie, requireSameOrigin } from '../http.js';
import { notExpired } from './auth.js';
import { pdfResponse } from './admin.js';
import { quotationPdf } from '../quotation-pdf.js';

export const TRADE_SESSION = '__Host-sb_trade';
export const TRADE_REFRESH = '__Host-sb_trade_r';
const refreshCookie = (/** @type {string} */ v, /** @type {number} */ age) => `${TRADE_REFRESH}=${v}; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=${age}`;
/** @param {Response} res @param {string[]} cookies */
const withCookies = (res, cookies) => { for (const c of cookies) res.headers.append('Set-Cookie', c); return res; };
const setCookie = (/** @type {string} */ v, /** @type {number} */ age) => `${TRADE_SESSION}=${v}; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=${age}`;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const text = (/** @type {unknown} */ v, /** @type {number} */ max) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
/** Where an email link lands. Only these fixed paths on this site's own address are ever sent; anything else is ignored and the project's default applies.
 *  @param {Request} request @param {any} body */
export function landingQuery(request, body) {
  const ok = new Set(['/portal/trade', '/preview/account']);
  const path = typeof body?.return_to === 'string' ? body.return_to : '';
  return ok.has(path) ? '?redirect_to=' + encodeURIComponent(new URL(request.url).origin + path) : '';
}

/** @param {string} action @param {Request} request @param {{db: any, bot: (body: any) => Promise<void>, limit: (name: string, subject?: string) => Promise<void>, after: (p: Promise<any>) => void, dispatch: () => Promise<any>, loadImage: (path: string) => Promise<Uint8Array|null>}} ctx */
export async function tradeRoute(action, request, ctx) {
  const { db } = ctx;
  const url = new URL(request.url);
  const session = () => {
    const t = cookie(request, TRADE_SESSION);
    if (!t) throw new ApiError(401, 'sign_in_required');
    return notExpired(t);
  };
  if (request.method === 'GET') {
    if (action === 'me') return json(await db.asUser('trade_me', {}, session()));
    if (action === 'catalogue') return json({ items: await db.asUser('trade_catalogue', { p_country: url.searchParams.get('country') ?? 'GB' }, session()) });
    if (action === 'history') return json(await db.asUser('trade_history', {}, session()));
    if (action === 'quotation.pdf') {
      const id = url.searchParams.get('id') ?? '';
      if (!UUID.test(id)) throw new ApiError(400, 'bad_request');
      const quote = await db.asUser('trade_get_quote', { p_id: id }, session());
      return pdfResponse(quote.number, await quotationPdf(quote, ctx.loadImage));
    }
    throw new ApiError(404, 'not_found');
  }
  if (request.method !== 'POST') throw new ApiError(405, 'method_not_allowed');
  requireSameOrigin(request);
  const body = await readJson(request, 30_000);

  if (action === 'register') {
    await ctx.bot(body);
    await ctx.limit('register');
    const password = String(body.password ?? '');
    if (password.length < 12 || password.length > 100) throw new ApiError(400, 'weak_password');
    const r = await db.auth('signup' + landingQuery(request, body), { body: { email: text(body.email, 200), password } });
    if (r.status === 429) throw new ApiError(429, 'too_many_attempts');
    // The same answer whether or not the address already has an account.
    if (!r.ok && r.status >= 500) throw new ApiError(502, 'sign_up_failed');
    return json({ ok: true });
  }
  if (action === 'forgot') {
    await ctx.bot(body);
    await ctx.limit('forgot');
    await ctx.limit('forgot-email', text(body.email, 200));
    const r = await db.auth('recover' + landingQuery(request, body), { body: { email: text(body.email, 200) } });
    if (r.status === 429) throw new ApiError(429, 'too_many_attempts');
    return json({ ok: true }); // the same answer whether or not the address has a login
  }
  if (action === 'reset') {
    await ctx.limit('reset');
    const password = String(body.password ?? ''), recovery = String(body.access_token ?? '');
    if (password.length < 12 || password.length > 100) throw new ApiError(400, 'weak_password');
    // Supabase checks the token itself, and refuses accounts with two-step sign-in (staff).
    const r = recovery && await db.auth('user', { method: 'PUT', token: recovery, body: { password } });
    if (!r || !r.ok) throw new ApiError(400, 'reset_failed');
    await db.auth('logout?scope=global', { token: recovery }).catch(() => {});
    return json({ ok: true });
  }
  if (action === 'login') {
    await ctx.bot(body);
    await ctx.limit('login');
    await ctx.limit('login-email', String(body.email ?? ''));
    const r = await db.auth('token?grant_type=password', { body: { email: String(body.email ?? ''), password: String(body.password ?? '') } });
    if (r.status === 429) throw new ApiError(429, 'too_many_attempts');
    if (!r.ok || !r.data?.access_token) throw new ApiError(401, 'wrong_email_or_password');
    return withCookies(json({ ok: true }), [setCookie(r.data.access_token, Math.min(r.data.expires_in ?? 600, 3600)),
      ...(r.data.refresh_token ? [refreshCookie(r.data.refresh_token, 30 * 86400)] : [])]);
  }
  if (action === 'refresh') {
    // Swaps the long-lived refresh cookie for a new access token. Supabase rotates the refresh token on every use.
    await ctx.limit('refresh');
    const old = cookie(request, TRADE_REFRESH);
    if (!old) throw new ApiError(401, 'sign_in_required');
    const r = await db.auth('token?grant_type=refresh_token', { body: { refresh_token: old } });
    if (r.status === 429) throw new ApiError(429, 'too_many_attempts');
    if (!r.ok || !r.data?.access_token) return withCookies(json({ error: 'sign_in_required' }, 401), [setCookie('', 0), refreshCookie('', 0)]);
    return withCookies(json({ ok: true }), [setCookie(r.data.access_token, Math.min(r.data.expires_in ?? 600, 3600)),
      ...(r.data.refresh_token ? [refreshCookie(r.data.refresh_token, 30 * 86400)] : [])]);
  }
  if (action === 'logout') {
    const token = cookie(request, TRADE_SESSION);
    if (token) await db.auth('logout?scope=local', { token }).catch(() => {});
    return withCookies(json({ ok: true }), [setCookie('', 0), refreshCookie('', 0)]);
  }
  const token = session();
  await ctx.limit('trade-write');
  let result;
  if (action === 'apply') {
    const p = Object.fromEntries(['company', 'name', 'phone', 'country', 'website', 'message', 'kind'].map((k) => [k, text(body[k], k === 'message' ? 2000 : 200)]));
    result = await db.asUser('trade_apply', { p }, token);
  } else if (action === 'quote') {
    const items = (Array.isArray(body.items) ? body.items.slice(0, 100) : []).map((i) => ({ sku: text(i?.sku, 50), quantity: String(i?.quantity ?? '').slice(0, 6) }));
    result = await db.asUser('trade_request_quote', { p: { country: text(body.country, 2), items } }, token);
  } else if (action === 'decide') {
    if (!UUID.test(String(body.id ?? '')) || typeof body.accept !== 'boolean') throw new ApiError(400, 'bad_request');
    result = await db.asUser('trade_decide_quote', { p_id: body.id, p_accept: body.accept }, token);
  } else throw new ApiError(404, 'not_found');
  ctx.after(ctx.dispatch());
  return json(result);
}
