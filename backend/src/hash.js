const enc = new TextEncoder();
export const hex = (/** @type {ArrayBuffer} */ b) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, '0')).join('');
export const sha256 = async (/** @type {string} */ s) => hex(await crypto.subtle.digest('SHA-256', enc.encode(s)));
