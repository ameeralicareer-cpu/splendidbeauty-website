// Product photograph upload. The file's own bytes decide its type; its name is chosen by the server.
import { ApiError, json } from '../http.js';

const MAX = 5 * 1024 * 1024;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** @param {Uint8Array} b @returns {{ext: string, type: string} | null} */
export function sniffImage(b) {
  const at = (/** @type {number} */ i, /** @type {number[]} */ sig) => sig.every((x, n) => b[i + n] === x);
  if (at(0, [0xff, 0xd8, 0xff])) return { ext: 'jpg', type: 'image/jpeg' };
  if (at(0, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return { ext: 'png', type: 'image/png' };
  if (at(0, [0x52, 0x49, 0x46, 0x46]) && at(8, [0x57, 0x45, 0x42, 0x50])) return { ext: 'webp', type: 'image/webp' };
  return null;
}

/** POST admin/media.upload?product=<id>&alt=<text> with the image as the request body.
 *  @param {Request} request @param {any} db @param {string} token */
export async function uploadImage(request, db, token) {
  const url = new URL(request.url);
  const product = url.searchParams.get('product') ?? '';
  if (!UUID.test(product)) throw new ApiError(400, 'bad_request');
  if (Number(request.headers.get('Content-Length') ?? 0) > MAX) throw new ApiError(413, 'too_large');
  const bytes = await request.arrayBuffer();
  if (bytes.byteLength > MAX) throw new ApiError(413, 'too_large');
  const kind = sniffImage(new Uint8Array(bytes, 0, Math.min(16, bytes.byteLength)));
  if (!kind) throw new ApiError(415, 'not_an_image');
  const current = await db.asUser('admin_get_product', { p_id: product }, token);
  if (!current) throw new ApiError(404, 'not_found');
  const code = String(current.code ?? current.product?.code ?? '');
  if (!/^SB-[A-Z0-9-]{3,20}$/.test(code)) throw new ApiError(404, 'not_found');
  const media = current.media ?? [];
  if (media.length >= 20) throw new ApiError(409, 'too_many_images');
  const file = `${code}/${crypto.randomUUID()}.${kind.ext}`;
  await db.upload('product-media', file, bytes, kind.type, token);
  const alt = (url.searchParams.get('alt') ?? '').trim().slice(0, 200);
  const next = [...media.map((/** @type {any} */ m) => ({ path: m.path, alt: m.alt })), { path: '/media/' + file, alt }];
  await db.asUser('admin_set_media', { p_product: product, p_media: next }, token);
  return json({ path: '/media/' + file });
}
