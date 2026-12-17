export class ApiError extends Error {
  /** @param {number} status @param {string} code @param {string} [detail] */
  constructor(status, code, detail = '') { super(code); this.status = status; this.code = code; this.detail = detail; }
}

/** @param {any} body @param {number} [status] @param {Record<string,string>} [headers] */
export function json(body, status = 200, headers = {}) {
  return Response.json(body, { status, headers: { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer', ...headers } });
}

/** State-changing browser requests must come from our own pages, as JSON. Blocks cross-site forgery.
 *  @param {Request} request */
export function requireSameOrigin(request) {
  if (request.headers.get('Origin') !== new URL(request.url).origin) throw new ApiError(403, 'bad_origin');
}

/** @param {Request} request @returns {Promise<Record<string, any>>} */
export async function readJson(request, limit = 1_500_000) {
  if (!/^application\/json\b/i.test(request.headers.get('Content-Type') ?? '')) throw new ApiError(415, 'json_required');
  if (Number(request.headers.get('Content-Length') ?? 0) > limit) throw new ApiError(413, 'too_large'); // refuse before reading the body
  const text = await request.text();
  if (text.length > limit) throw new ApiError(413, 'too_large');
  try {
    const value = JSON.parse(text || '{}');
    if (value && typeof value === 'object' && !Array.isArray(value)) return value;
  } catch { /* handled below */ }
  throw new ApiError(400, 'bad_json');
}

/** @param {Request} request @param {string} name */
export function cookie(request, name) {
  for (const part of (request.headers.get('Cookie') ?? '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0 && part.slice(0, i).trim() === name) return part.slice(i + 1).trim();
  }
  return null;
}
