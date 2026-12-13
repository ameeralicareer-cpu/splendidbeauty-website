const enc = new TextEncoder();
export const hex = (/** @type {ArrayBuffer} */ b) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, '0')).join('');
export const sha256 = async (/** @type {string} */ s) => hex(await crypto.subtle.digest('SHA-256', enc.encode(s)));

/** Compares two secrets without leaking where they differ. @param {string} a @param {string} b */
export async function safeEqual(a, b) { return (await sha256(a)) === (await sha256(b)); }
