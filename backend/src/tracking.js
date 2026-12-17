// Guest order tracking links. A link carries the order number and a signed token that only the server can make.
// The token sits after the # in the address, so it is not sent to any server in a request and not in a Referer header.
const enc = new TextEncoder();
const hex = (/** @type {ArrayBuffer} */ b) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, '0')).join('');

/** Signed token for one order number. @param {string} secret @param {string} number */
export async function linkToken(secret, number) {
  const k = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return hex(await crypto.subtle.sign('HMAC', k, enc.encode('track-link|' + String(number).toUpperCase())));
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
