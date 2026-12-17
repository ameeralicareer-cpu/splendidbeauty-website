// Guest order tracking links. A link carries the order number and a signed token that only the server can make.
// The token sits after the # in the address, so it is not sent to any server in a request and not in a Referer header.
const enc = new TextEncoder();
const hex = (/** @type {ArrayBuffer} */ b) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, '0')).join('');

/** Links in emails stop working after this many days. A newer email carries a newer link. */
export const LINK_DAYS = 180;
const mac = async (/** @type {string} */ secret, /** @type {string} */ text) => {
  const k = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return hex(await crypto.subtle.sign('HMAC', k, enc.encode(text)));
};
/** Signed, expiring token for one order number: v1.<expiry in seconds>.<signature>. Only the server can make or check it.
 *  @param {string} secret @param {string} number @param {number} [now] milliseconds */
export async function linkToken(secret, number, now = Date.now()) {
  const exp = Math.floor(now / 1000) + LINK_DAYS * 86400, n = String(number).toUpperCase();
  return `v1.${exp}.${await mac(secret, `track-link|v1|${n}|${exp}`)}`;
}
/** @param {string} secret @param {string} number @param {string} token @param {number} [now] milliseconds */
export async function checkLinkToken(secret, number, token, now = Date.now()) {
  const m = /^v1\.(\d{9,11})\.([a-f0-9]{64})$/.exec(String(token));
  if (!m) return false;
  const good = sameToken(m[2], await mac(secret, `track-link|v1|${String(number).toUpperCase()}|${m[1]}`));
  return good && Number(m[1]) * 1000 > now; // the signature is always compared, so timing does not tell an expired link from a forged one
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
