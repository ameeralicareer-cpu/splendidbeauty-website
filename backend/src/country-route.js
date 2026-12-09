import { supabaseGateway } from './gateway.js';
import { checkEnv } from './env.js';
import { COUNTRY_ROUTE, renderCountryPage, countryPath } from './country-page.js';

const notFound = () => new Response('Not found', { status: 404 });

/** @param {Request} request @param {Record<string,string|undefined>} env
 *  @param {(path: string) => Promise<Response>} page fetches the existing static page @param {any} [db] */
export async function countryProduct(request, env, page, db) {
  const url = new URL(request.url);
  const m = COUNTRY_ROUTE.exec(url.pathname);
  if (!m || !checkEnv(env).ok) return notFound();
  const country = m[1].toUpperCase(), slug = m[2];
  // One address per page: the UK stays where it has always been.
  if (country === 'GB') return Response.redirect(url.origin + countryPath('GB', '/products/' + slug) + url.search, 301);
  let product;
  try {
    const store = db ?? supabaseGateway(env);
    const markets = await store.asVisitor('storefront_markets', {});
    if (!markets.some((/** @type {any} */ x) => x.country === country)) return notFound();
    product = (await store.asVisitor('storefront_catalogue', { p_country: country, p_codes: [slug.toUpperCase()] }))[0];
  } catch {
    return new Response('Prices are temporarily unavailable.', { status: 503, headers: { 'Retry-After': '300' } });
  }
  if (!product) return notFound();
  const source = await page('/products/' + slug);
  if (!source.ok) return notFound();
  const html = renderCountryPage(await source.text(), { country, product, selected: url.searchParams.get('variant') });
  return new Response(html, { headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'public, max-age=300' } });
}

const UK_ROUTE = /^\/products\/([a-z0-9-]{3,40})\/?$/;
/** Preview sites only: the UK product page shows the same database price as its feed and checkout.
 *  Returns null when there is no approved UK price (or no database), so the existing page is served unchanged.
 *  @param {Request} request @param {Record<string,string|undefined>} env @param {() => Promise<Response>} page @param {any} [db] */
export async function ukProduct(request, env, page, db) {
  const url = new URL(request.url);
  const m = UK_ROUTE.exec(url.pathname);
  if (!m || request.method !== 'GET' || !checkEnv(env).ok) return null;
  let product;
  try {
    product = (await (db ?? supabaseGateway(env)).asVisitor('storefront_catalogue', { p_country: 'GB', p_codes: [m[1].toUpperCase()] }))[0];
  } catch { return null; }
  if (!product?.variants.some((/** @type {any} */ v) => v.price)) return null;
  const source = await page();
  if (!source.ok) return null;
  const html = renderCountryPage(await source.text(), { country: 'GB', product, selected: url.searchParams.get('variant') });
  return new Response(html, { headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' } });
}
