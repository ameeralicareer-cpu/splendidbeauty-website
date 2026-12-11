// Google Merchant feed for one country, built from approved prices only.
import { ApiError } from '../http.js';
import { escapeHtml as x } from '../money.js';
import { toDecimal } from '../paypal.js';
import { countryPath } from '../country-page.js';

const AVAILABILITY = /** @type {Record<string,string>} */ ({ in_stock: 'in_stock', preorder: 'preorder', out_of_stock: 'out_of_stock', unconfirmed: 'out_of_stock' });

/** @param {Request} request @param {any} db */
export async function merchantFeed(request, db) {
  if (request.method !== 'GET') throw new ApiError(405, 'method_not_allowed');
  const url = new URL(request.url);
  const country = (url.searchParams.get('country') ?? '').toUpperCase();
  if (!/^[A-Z]{2}$/.test(country)) throw new ApiError(400, 'bad_request');
  const markets = await db.asVisitor('storefront_markets', {});
  if (!markets.some((/** @type {any} */ m) => m.country === country)) throw new ApiError(404, 'country_not_supported');
  const products = await db.asVisitor('storefront_catalogue', { p_country: country, p_codes: null });
  const items = [];
  for (const p of products) {
    for (const v of p.variants) {
      // Items without an approved price or a photograph are left out rather than guessed.
      if (!v.price || !p.image) continue;
      const link = `${url.origin}${countryPath(country, p.url)}${p.variants.length > 1 ? '?variant=' + encodeURIComponent(v.sku) : ''}`;
      const tags = {
        'g:id': v.sku, 'g:item_group_id': p.variants.length > 1 ? p.code : null,
        title: `${p.series ? p.series + ' ' : ''}${p.title}${p.variants.length > 1 ? ', ' + v.option_label : ''}`.slice(0, 150),
        description: p.description || p.title, link, 'g:image_link': url.origin + encodeURI(p.image),
        'g:price': `${toDecimal(v.price.amount_minor, v.price.exponent)} ${v.price.currency}`,
        'g:availability': AVAILABILITY[v.availability], 'g:brand': 'Splendid Beauty', 'g:condition': 'new', 'g:identifier_exists': 'no'
      };
      items.push('<item>' + Object.entries(tags).filter(([, val]) => val).map(([k, val]) => `<${k}>${x(val)}</${k}>`).join('') + '</item>');
    }
  }
  const body = `<?xml version="1.0" encoding="UTF-8"?>\n<rss version="2.0" xmlns:g="http://base.google.com/ns/1.0"><channel><title>Splendid Beauty ${country}</title><link>${x(url.origin)}</link><description>Professional instruments</description>\n${items.join('\n')}\n</channel></rss>\n`;
  return new Response(body, { headers: { 'Content-Type': 'application/xml; charset=utf-8', 'Cache-Control': 'public, max-age=300', 'X-Content-Type-Options': 'nosniff' } });
}
