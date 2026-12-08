const FILE = /^\/media\/(SB-[A-Z0-9-]{3,20}\/[0-9a-f-]{36}\.(jpg|png|webp))$/;

/** @param {Request} request @param {Record<string,string|undefined>} env @param {typeof fetch} [fetcher] */
export async function mediaResponse(request, env, fetcher = fetch) {
  const m = FILE.exec(new URL(request.url).pathname);
  const base = String(env.SUPABASE_URL ?? '').trim().replace(/\/+$/, '');
  if (!m || !base || (request.method !== 'GET' && request.method !== 'HEAD')) return new Response('Not found', { status: 404 });
  const res = await fetcher(`${base}/storage/v1/object/public/product-media/${m[1]}`);
  if (!res.ok) return new Response('Not found', { status: 404 });
  const type = { jpg: 'image/jpeg', png: 'image/png', webp: 'image/webp' }[m[2]] ?? 'application/octet-stream';
  return new Response(res.body, { headers: { 'Content-Type': type, 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'public, max-age=31536000, immutable' } });
}
