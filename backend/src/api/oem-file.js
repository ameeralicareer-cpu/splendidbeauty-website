// A customer who has just sent an OEM configurator request may attach up to six drawings or images (PDF, JPEG, PNG, WebP).
// The permission is a short-lived signature for one case number, so no email travels with the file.
import { ApiError, json } from '../http.js';
import { hex, safeEqual } from '../hash.js';
import { serverSecret } from '../server-secret.js';
import { sniffImage } from './media.js';

const isPdf = (/** @type {Uint8Array} */ b) => [0x25, 0x50, 0x44, 0x46, 0x2d].every((x, i) => b[i] === x);

const MAX = 8 * 1024 * 1024;
const enc = new TextEncoder();

async function sign(/** @type {string} */ secret, /** @type {string} */ number, /** @type {number} */ expires) {
  const key = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return hex(await crypto.subtle.sign('HMAC', key, enc.encode(`oem-file:${number}:${expires}`)));
}

/** @param {any} db @param {any} env @param {string} number */
export async function oemUploadPermission(db, env, number) {
  const secret = await serverSecret(db, env, 'ORDER_TOKEN_SECRET');
  if (secret.length < 32) return null;
  const expires = Math.floor(Date.now() / 1000) + 3600;
  return { expires, token: await sign(secret, number, expires) };
}

/** POST public/oem-file?request=SBC-1001&expires=... with the image as the body and the signature in X-Upload-Token.
 *  @param {Request} request @param {{db: any, env: any, limit: (name: string) => Promise<void>}} ctx */
export async function oemFile(request, { db, env, limit }) {
  await limit('oem-file');
  const url = new URL(request.url);
  const number = url.searchParams.get('request') ?? '', expires = Number(url.searchParams.get('expires'));
  if (!/^SBC-\d{3,10}$/.test(number) || !Number.isInteger(expires) || expires < Date.now() / 1000) throw new ApiError(401, 'upload_expired');
  const secret = await serverSecret(db, env, 'ORDER_TOKEN_SECRET');
  if (secret.length < 32 || !(await safeEqual(request.headers.get('X-Upload-Token') ?? '', await sign(secret, number, expires)))) throw new ApiError(401, 'upload_expired');
  if (Number(request.headers.get('Content-Length') ?? 0) > MAX) throw new ApiError(413, 'too_large');
  const bytes = await request.arrayBuffer();
  if (bytes.byteLength > MAX) throw new ApiError(413, 'too_large');
  const head = new Uint8Array(bytes, 0, Math.min(16, bytes.byteLength));
  const kind = sniffImage(head) ?? (isPdf(head) ? { ext: 'pdf', type: 'application/pdf' } : null);
  if (!kind) throw new ApiError(415, 'unsupported_file');
  const path = `${number}/${crypto.randomUUID()}.${kind.ext}`;
  await db.asServer('configurator_file_add', { p_number: number, p_path: path, p_type: kind.type }); // enforces the limit first
  try {
    await db.uploadAsServer('oem-attachments', path, bytes, kind.type);
  } catch (e) {
    await db.asServer('configurator_file_remove', { p_path: path });
    throw e;
  }
  return json({ ok: true });
}
