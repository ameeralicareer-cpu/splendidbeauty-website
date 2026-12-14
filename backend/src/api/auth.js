// Admin sign-in. The token lives in an HttpOnly cookie that page scripts cannot read.
import { ApiError, json, readJson, cookie, requireSameOrigin } from '../http.js';

export const SESSION = '__Host-sb_admin';
const setCookie = (/** @type {string} */ v, /** @type {number} */ age) => `${SESSION}=${v}; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=${age}`;

/** Reads claims for routing only. The database verifies the signature on every call. @param {string} token */
export function claims(token) {
  try { return JSON.parse(atob(token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/'))); } catch { return {}; }
}
/** @param {Request} request */
export function sessionToken(request) {
  const t = cookie(request, SESSION);
  if (!t) throw new ApiError(401, 'sign_in_required');
  return notExpired(t);
}
/** Defence in depth: a token past its own expiry is refused without a database call. The database still verifies the signature and expiry on every call.
 *  @param {string} t */
export function notExpired(t) {
  const exp = Number(claims(t).exp);
  if (Number.isFinite(exp) && exp > 0 && exp < Date.now() / 1000) throw new ApiError(401, 'sign_in_required');
  return t;
}
const verified = (/** @type {any} */ user) => (user?.factors ?? []).filter((/** @type {any} */ f) => f.factor_type === 'totp' && f.status === 'verified');

/** @param {string} action @param {Request} request @param {any} db @param {(name: string, subject?: string) => Promise<void>} limit @param {(body: any) => Promise<void>} [bot] */
export async function authRoute(action, request, db, limit, bot = async (/** @type {any} */ _b) => {}) {
  if (action === 'me' && request.method === 'GET') {
    const token = sessionToken(request);
    return json(await db.asUser('admin_me', {}, token));
  }
  if (request.method !== 'POST') throw new ApiError(405, 'method_not_allowed');
  requireSameOrigin(request);
  const body = await readJson(request, 5000);

  if (action === 'login') {
    await bot(body);
    await limit('login');
    await limit('login-email', String(body.email ?? ''));
    const r = await db.auth('token?grant_type=password', { body: { email: String(body.email ?? ''), password: String(body.password ?? '') } });
    if (r.status === 429) throw new ApiError(429, 'too_many_attempts');
    if (!r.ok || !r.data?.access_token) throw new ApiError(401, 'wrong_email_or_password');
    const token = r.data.access_token;
    const me = await db.asUser('admin_me', {}, token);
    if (!me?.roles?.some((/** @type {string} */ x) => ['owner', 'admin', 'staff_catalogue', 'staff_orders'].includes(x))) throw new ApiError(403, 'not_a_staff_account');
    const factor = verified(r.data.user)[0];
    return json({ next: factor ? 'verify' : 'enroll', factor_id: factor?.id ?? null }, 200, { 'Set-Cookie': setCookie(token, Math.min(r.data.expires_in ?? 600, 3600)) });
  }
  if (action === 'logout') {
    const token = cookie(request, SESSION);
    if (token) await db.auth('logout?scope=local', { token }).catch(() => {});
    return json({ ok: true }, 200, { 'Set-Cookie': setCookie('', 0) });
  }
  const token = sessionToken(request);
  if (action === 'mfa/enroll') {
    const u = await db.auth('user', { method: 'GET', token });
    if (!u.ok) throw new ApiError(401, 'sign_in_required');
    // A second factor can only be added here when none exists, so a stolen password cannot replace it.
    if (verified(u.data).length) throw new ApiError(409, 'already_enrolled');
    for (const f of u.data.factors ?? []) if (f.status === 'unverified') await db.auth('factors/' + encodeURIComponent(f.id), { method: 'DELETE', token });
    const r = await db.auth('factors', { token, body: { factor_type: 'totp', friendly_name: 'Splendid Beauty admin' } });
    if (!r.ok || !r.data?.totp) throw new ApiError(502, 'enrolment_failed');
    const qr = String(r.data.totp.qr_code ?? '');
    return json({ factor_id: r.data.id, secret: r.data.totp.secret, qr: qr.startsWith('data:') ? qr : 'data:image/svg+xml;utf-8,' + encodeURIComponent(qr) });
  }
  if (action === 'mfa/verify') {
    await limit('mfa');
    const factor = String(body.factor_id ?? ''), code = String(body.code ?? '').replace(/\s/g, '');
    if (!/^[A-Za-z0-9-]{3,60}$/.test(factor) || !/^\d{6}$/.test(code)) throw new ApiError(400, 'bad_code');
    const c = await db.auth(`factors/${factor}/challenge`, { token, body: {} });
    if (!c.ok) throw new ApiError(401, 'bad_code');
    const v = await db.auth(`factors/${factor}/verify`, { token, body: { challenge_id: c.data.id, code } });
    if (v.status === 429) throw new ApiError(429, 'too_many_attempts');
    if (!v.ok || claims(v.data?.access_token ?? '').aal !== 'aal2') throw new ApiError(401, 'bad_code');
    return json({ ok: true }, 200, { 'Set-Cookie': setCookie(v.data.access_token, Math.min(v.data.expires_in ?? 600, 3600)) });
  }
  throw new ApiError(404, 'not_found');
}
