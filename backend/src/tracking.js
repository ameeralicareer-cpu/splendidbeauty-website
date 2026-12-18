// Guest order tracking links. A link carries the order number and a signed token that only the server can make.
// The token sits after the # in the address, so it is not sent to any server in a request and not in a Referer header.
import { ApiError } from './http.js';
const enc = new TextEncoder();
const hex = (/** @type {ArrayBuffer} */ b) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, '0')).join('');

/** Links in emails stop working after this many days. A newer email carries a newer link. */
export const LINK_DAYS = 180;
const mac = async (/** @type {string} */ secret, /** @type {string} */ text) => {
  const k = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return hex(await crypto.subtle.sign('HMAC', k, enc.encode(text)));
};
/** Signed, expiring token for one order number. With an order counter (migration 0041) it is v2.<expiry>.<counter>.<signature>, so raising the counter
 *  revokes every older link for that order. Without one it is the older v1.<expiry>.<signature>. Only the server can make or check either.
 *  @param {string} secret @param {string} number @param {number} [now] milliseconds @param {number|null} [epoch] the order's counter, or null before migration 0041 */
export async function linkToken(secret, number, now = Date.now(), epoch = null) {
  const exp = Math.floor(now / 1000) + LINK_DAYS * 86400, n = String(number).toUpperCase();
  if (epoch === null || epoch === undefined) return `v1.${exp}.${await mac(secret, `track-link|v1|${n}|${exp}`)}`;
  return `v2.${exp}.${epoch}.${await mac(secret, `track-link|v2|${n}|${exp}|${epoch}`)}`;
}
/** A v1 link is valid only while the order's counter is 0 (it never carried one); a v2 link only while its counter is the order's current counter.
 *  @param {string} secret @param {string} number @param {string} token @param {number} [now] milliseconds @param {number} [epoch] the order's current counter */
export async function checkLinkToken(secret, number, token, now = Date.now(), epoch = 0) {
  const t = String(token), n = String(number).toUpperCase();
  const a = /^v1\.(\d{9,11})\.([a-f0-9]{64})$/.exec(t), b = /^v2\.(\d{9,11})\.(\d{1,9})\.([a-f0-9]{64})$/.exec(t);
  if (!a && !b) return false;
  const exp = (a ?? /** @type {RegExpExecArray} */ (b))[1], carried = a ? 0 : Number(/** @type {RegExpExecArray} */ (b)[2]);
  const want = a ? await mac(secret, `track-link|v1|${n}|${exp}`) : await mac(secret, `track-link|v2|${n}|${exp}|${carried}`);
  const good = sameToken(a ? a[2] : /** @type {RegExpExecArray} */ (b)[3], want);
  return good && carried === Number(epoch) && Number(exp) * 1000 > now; // the signature is always compared, so timing does not tell an expired, revoked or forged link apart
}
/** Compares two hex strings without stopping at the first difference. @param {string} a @param {string} b */
export function sameToken(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false;
  let d = 0; for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}
/** @param {Record<string,string|undefined>} env @param {string} number @param {string} token */
export function trackUrl(env, number, token) {
  const site = String(env.SITE_URL ?? 'https://splendidbeauty.co.uk').replace(/\/+$/, '');
  const path = String(env.TRACK_PATH ?? '/preview/track').replace(/^\/?/, '/');
  return `${site}${path}?o=${encodeURIComponent(number)}#t=${token}`;
}

/** The order's link-revocation counter (migration 0041). Only a database answer that names exactly this function as missing counts as "migration not installed yet" and gives the
 *  legacy behaviour (counter 0). Every other fault is passed on, so once 0041 is active a database error can never make a revoked link work.
 *  @param {{asServer: (fn: string, args: any) => Promise<any>}} db @param {string} number @returns {Promise<{exists: boolean, epoch: number, legacy: boolean}>} */
export async function orderEpoch(db, number) {
  try {
    const e = await db.asServer('order_tracking_epoch', { p_number: number });
    return typeof e === 'number' ? { exists: true, epoch: e, legacy: false } : { exists: false, epoch: 0, legacy: false };
  } catch (err) {
    if (err instanceof ApiError && /** @type {any} */ (err).missingFunction === 'order_tracking_epoch') return { exists: true, epoch: 0, legacy: true };
    throw err;
  }
}
