// Admin sign-in. The token lives in an HttpOnly cookie that page scripts cannot read.
import { ApiError, json, readJson, cookie, requireSameOrigin } from '../http.js';

export const SESSION = '__Host-sb_admin';
const setCookie = (/** @type {string} */ v, /** @type {number} */ age) => `${SESSION}=${v}; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=${age}`;
/** The short-lived access token expires within the hour. A second HttpOnly cookie holds the refresh token so a working session
 *  continues quietly. It dies after 2 hours without use and 8 hours after sign-in, and never raises the two-step level:
 *  the new token carries whatever level the session already had, and sensitive actions still need a fresh two-step code. */
export const REFRESH = '__Host-sb_admin_rt';
const IDLE = 2 * 3600, ABSOLUTE = 8 * 3600;
const refreshCookie = (/** @type {string} */ v, /** @type {number} */ age) => `${REFRESH}=${v}; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=${age}`;
const withCookies = (/** @type {Response} */ res, /** @type {string[]} */ cookies) => { for (const c of cookies) res.headers.append('Set-Cookie', c); return res; };
/** Refresh cookie value: "<sign-in deadline, seconds>.<refresh token>". @param {string} token @param {number} deadline */
const packRefresh = (token, deadline) => `${deadline}.${token}`;
const sessionCookies = (/** @type {any} */ data, /** @type {number} */ deadline) => {
  const left = Math.min(IDLE, deadline - Math.floor(Date.now() / 1000));
  return [setCookie(data.access_token, Math.min(data.expires_in ?? 600, 3600)), ...(data.refresh_token && left > 0 ? [refreshCookie(packRefresh(data.refresh_token, deadline), left)] : [])];
};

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
/** The sign-in deadline already stored in the refresh cookie, so two-step verification does not extend it. @param {Request} request */
const packedDeadline = (request) => { const v = cookie(request, REFRESH) ?? ''; const d = Number(v.slice(0, v.indexOf('.'))); return Number.isFinite(d) && d > Date.now() / 1000 ? d : 0; };
const verified = (/** @type {any} */ user) => (user?.factors ?? []).filter((/** @type {any} */ f) => f.factor_type === 'totp' && f.status === 'verified');

/** @param {string} action @param {Request} request @param {any} db @param {(name: string, subject?: string) => Promise<void>} limit @param {(body: any) => Promise<void>} [bot] */
export async function authRoute(action, request, db, limit, bot = async (/** @type {any} */ _b) => {}) {
  if (action === 'me' && request.method === 'GET') {
    const token = sessionToken(request);
    const who = await db.asUser('admin_me', {}, token);
    // When the sign-in ends (seconds since 1970), so the page can warn before it happens. It is not a secret and cannot extend the session.
    return json(who && typeof who === 'object' ? { ...who, session_ends: packedDeadline(request) || null } : who);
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
    return withCookies(json({ next: factor ? 'verify' : 'enroll', factor_id: factor?.id ?? null }), sessionCookies(r.data, Math.floor(Date.now() / 1000) + ABSOLUTE));
  }
  if (action === 'logout') {
    const token = cookie(request, SESSION);
    if (token) await db.auth('logout?scope=local', { token }).catch(() => {});
    return withCookies(json({ ok: true }), [setCookie('', 0), refreshCookie('', 0)]);
  }
  if (action === 'refresh') {
    await limit('refresh');
    const packed = cookie(request, REFRESH) ?? '', dot = packed.indexOf('.');
    const deadline = Number(packed.slice(0, dot)), old = packed.slice(dot + 1);
    const gone = () => withCookies(json({ error: 'sign_in_required' }, 401), [setCookie('', 0), refreshCookie('', 0)]);
    if (dot < 1 || !/^[A-Za-z0-9_-]{6,200}$/.test(old) || !Number.isFinite(deadline) || deadline <= Date.now() / 1000) return gone();
    // A network or server fault must never end a working session: report it as temporary and keep the cookies so the next try can succeed.
    const temporary = () => new ApiError(503, 'temporarily_unavailable');
    /** @type {{ok: boolean, status: number, data: any}} */
    let r;
    try { r = await db.auth('token?grant_type=refresh_token', { body: { refresh_token: old } }); } catch { throw temporary(); }
    if (r.status === 429) throw new ApiError(429, 'too_many_attempts');
    if (r.status >= 500) throw temporary();
    // A refused token does NOT clear the cookies: a second tab may have just rotated the token and stored the new cookies,
    // and clearing would end that tab's valid session. The refused token is useless to anyone either way.
    if (!r.ok || !r.data?.access_token) return json({ error: 'sign_in_required' }, 401);
    // Staff status is checked again, so removing someone's role ends their session at the next refresh.
    let me;
    try { me = await db.asUser('admin_me', {}, r.data.access_token); } catch (e) { if (e instanceof ApiError && e.status >= 500) throw temporary(); throw e; }
    if (!me?.roles?.some((/** @type {string} */ x) => ['owner', 'admin', 'staff_catalogue', 'staff_orders'].includes(x))) return gone();
    return withCookies(json({ ok: true, aal: claims(r.data.access_token).aal ?? 'aal1', session_ends: deadline }), sessionCookies(r.data, deadline));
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
    const started = Number(packedDeadline(request)) || Math.floor(Date.now() / 1000) + ABSOLUTE;
    return withCookies(json({ ok: true }), sessionCookies(v.data, started));
  }
  throw new ApiError(404, 'not_found');
}
