// Runs in front of every request (see _routes.json). Jobs:
//  1. Never serve internal project files, on any host.
//  2. On every host except the real shop, make real side effects impossible:
//     no live payments, no order emails, no enquiry forms, no analytics.
//     The shop pages there use the staging bag and PayPal sandbox instead of the live buttons.
//  3. Serve country product addresses (off on the real shop until COUNTRY_PAGES=on), and on previews
//     show approved UK database prices on the UK product pages.
// On the real shop host, everything else passes through untouched.
import { isShopHost, isInternalPath, isAdminPath, ADMIN_HEADERS, PREVIEW_CSP, PREVIEW_BLOCKED_API, usesStagingStore, withStagingStore } from './_lib/guard.js';
import { COUNTRY_ROUTE } from '../backend/src/country-page.js';
import { countryProduct, ukProduct } from '../backend/src/country-route.js';

export async function onRequest({ request, next, env = {}, db }) {
  const url = new URL(request.url);
  if (isInternalPath(url.pathname)) return new Response('Not found', { status: 404 });
  const admin = isAdminPath(url.pathname);
  const shop = isShopHost(url.hostname);
  const country = COUNTRY_ROUTE.test(url.pathname) && (!shop || env.COUNTRY_PAGES === 'on');
  if (shop && !admin && !country) return next();
  if (!shop && url.pathname === '/robots.txt') {
    return new Response('User-agent: *\nDisallow: /\n', { headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex, nofollow' } });
  }
  if (!shop && url.pathname === '/sitemap.xml') {
    return new Response('<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"></urlset>\n', { headers: { 'Content-Type': 'application/xml; charset=utf-8', 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex, nofollow' } });
  }

  if (!shop && PREVIEW_BLOCKED_API.test(url.pathname)) {
    return Response.json(
      { error: 'preview', message: 'Payments and order messages are switched off on preview sites.' },
      { status: 403, headers: { 'Cache-Control': 'no-store' } }
    );
  }
  let response = country
    ? await countryProduct(request, env, (path) => next(new Request(new URL(path, url), { headers: { Accept: 'text/html' } })), db)
    : (!shop && await ukProduct(request, env, () => next(), db)) || await next();
  const headers = new Headers(response.headers);
  let body = response.body;
  if (!shop && (country || usesStagingStore(url.pathname)) && response.status === 200 && /text\/html/i.test(headers.get('Content-Type') ?? '')) {
    body = withStagingStore(await response.text());
    headers.delete('Content-Length');
    headers.delete('ETag');
  }
  if (admin) for (const [name, value] of Object.entries(ADMIN_HEADERS)) headers.set(name, value);
  else if (!shop) {
    headers.set('Content-Security-Policy', PREVIEW_CSP);
    headers.set('X-Robots-Tag', 'noindex, nofollow');
  }
  return new Response(body, { status: response.status, statusText: response.statusText, headers });
}
