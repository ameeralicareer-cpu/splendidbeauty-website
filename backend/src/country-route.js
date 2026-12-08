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
