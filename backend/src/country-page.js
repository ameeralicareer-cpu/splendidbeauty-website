// Stable country addresses for product pages, e.g. /us/products/sb-sc-031.
// The existing page is the template; price, availability, delivery wording and structured data come from the
// database for the country in the address. Nothing depends on where the visitor is.
import { POLICY } from './policy.js';
import { formatPrice, escapeHtml as x } from './money.js';
import { toDecimal } from './paypal.js';

export const COUNTRY_ROUTE = /^\/([a-z]{2})\/products\/([a-z0-9-]{3,40})\/?$/;
const NAMES = /** @type {Record<string,string>} */ ({ GB: 'the UK', US: 'the United States', DE: 'Germany', FR: 'France', IT: 'Italy', CA: 'Canada', AU: 'Australia' });
const SHOP = 'https://splendidbeauty.co.uk';

/** The UK keeps the existing address; every other country has a prefix. @param {string} country @param {string} productUrl */
export const countryPath = (country, productUrl) => {
  const path = '/' + String(productUrl).replace(/^https?:\/\/[^/]+/, '').replace(/^\/+/, '').replace(/\.html$/, '');
  return country === 'GB' ? path : '/' + country.toLowerCase() + path;
};
const AVAIL = /** @type {Record<string,string>} */ ({ in_stock: 'InStock', preorder: 'PreOrder', out_of_stock: 'OutOfStock' });
const STATUS = /** @type {Record<string,string>} */ ({ in_stock: 'In stock', preorder: 'Pre-order', out_of_stock: 'Out of stock', unconfirmed: 'Stock being confirmed: not yet available to order', enquire: 'Price on enquiry' });

/** @param {string} html @param {{country: string, product: any, selected: string|null}} o */
export function renderCountryPage(html, { country, product, selected }) {
  const variants = [...product.variants].sort((a, b) => Number(b.sku === selected) - Number(a.sku === selected));
  const priced = variants.filter((v) => v.price);
  const chosen = priced[0] ?? null;
  const here = SHOP + countryPath(country, product.url);
  const where = NAMES[country] ?? country;
  const transit = country === 'GB' ? POLICY.deliveryUk : POLICY.deliveryInternational;

  const rows = variants.map((v) => `<div class="r" data-sku="${x(v.sku)}"><span>${x(v.option_label)}<small>${x(STATUS[v.availability])}</small></span><b>${v.price ? x(formatPrice(v.price)) : 'Enquire'}</b></div>`).join('');
  const footer = chosen ? `Free tracked delivery to ${where}.${country === 'GB' ? '' : ' ' + POLICY.duties}` : `Not yet available to order online in ${where}. Please enquire.`;
  const block = `<div class="prices"><div class="h">Price${chosen ? ', ' + x(chosen.price.currency) : ''}</div>${rows}<div class="f">${x(footer)}</div></div>`;
  const description = `${product.series ? product.series + ' ' : ''}${product.title}. ${chosen ? `${formatPrice(chosen.price)} with free tracked delivery to ${where}.` : `Enquire for ${where}.`}`;

  let out = html
    // Relative addresses would otherwise point inside the country folder.
    .replace(/(src|href|data-full)="\.\.\//g, '$1="/')
    .replace(/<div class="prices">[\s\S]*?<div class="f">[\s\S]*?<\/div>\s*<\/div>/, () => block)
    .replace(/(<meta (?:name|property)="(?:description|og:description|twitter:description)" content=")[^"]*(")/g, (_, a, b) => a + x(description) + b)
    .replace(/(<link rel="canonical" href=")[^"]*(")/, (_, a, b) => a + x(here) + b)
    .replace(/(<meta property="og:url" content=")[^"]*(")/, (_, a, b) => a + x(here) + b)
    .replace(/<html lang="en-GB"/, () => `<html lang="en-${country}" data-country="${country}"`)
    .replace(/<div><b>UK delivery<\/b>[^<]*<\/div>/, () => `<div><b>Delivery to ${x(where)}</b>Free tracked, ${x(transit)}</div>`)
    .replace(/<div><b>Returns<\/b>[^<]*<\/div>/, () => `<div><b>Returns</b>${POLICY.returnsDays} days from delivery</div>`);

  out = out.replace(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g, (whole, text) => {
    let data;
    try { data = JSON.parse(text); } catch { return whole; }
    if (data['@type'] !== 'Product') return whole;
    if (!chosen) delete data.offers;
    else {
      data.offers = {
        '@type': 'Offer', url: here, sku: chosen.sku, priceCurrency: chosen.price.currency, price: toDecimal(chosen.price.amount_minor, chosen.price.exponent),
        availability: 'https://schema.org/' + (AVAIL[chosen.availability] ?? 'OutOfStock'), itemCondition: 'https://schema.org/NewCondition',
        shippingDetails: { '@type': 'OfferShippingDetails', shippingRate: { '@type': 'MonetaryAmount', value: '0', currency: chosen.price.currency }, shippingDestination: { '@type': 'DefinedRegion', addressCountry: country } },
        hasMerchantReturnPolicy: { '@type': 'MerchantReturnPolicy', applicableCountry: country, returnPolicyCategory: 'https://schema.org/MerchantReturnFiniteReturnWindow', merchantReturnDays: POLICY.returnsDays,
          returnMethod: 'https://schema.org/ReturnByMail', returnFees: 'https://schema.org/ReturnFeesCustomerResponsibility', merchantReturnLink: SHOP + '/returns' }
      };
    }
    return `<script type="application/ld+json">${JSON.stringify(data).replace(/</g, '\\u003c')}</script>`;
  });

  const alternates = (product.countries ?? []).map((/** @type {string} */ c) => `<link rel="alternate" hreflang="en-${c}" href="${x(SHOP + countryPath(c, product.url))}">`).join('');
  const robots = chosen ? '' : '<meta name="robots" content="noindex">';
  return out.replace('</head>', () => alternates + robots + '</head>');
}
