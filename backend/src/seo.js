// Production SEO building blocks. Pure functions: nothing here switches anything on.
// Staging stays noindex (middleware sends X-Robots-Tag and serves a disallow-all robots.txt and an empty sitemap).
export const SITE = 'https://splendidbeauty.co.uk';
export const BRAND = 'Splendid Beauty';

/** Existing live addresses are extensionless (/products/sb-ds-001). Preview and .html forms map to them. */
/** @param {string} path */
export function canonicalFor(path) {
  const clean = String(path).split(/[?#]/)[0].replace(/\.html$/, '').replace(/\/index$/, '/').replace(/\/+$/, '') || '/';
  return SITE + clean;
}

export function organizationLd() {
  return { '@context': 'https://schema.org', '@type': 'Organization', name: BRAND, url: SITE + '/', logo: SITE + '/favicon-512.png' };
}

/** @param {{name: string, path: string}[]} trail */
export function breadcrumbLd(trail) {
  return {
    '@context': 'https://schema.org', '@type': 'BreadcrumbList',
    itemListElement: trail.map((t, i) => ({ '@type': 'ListItem', position: i + 1, name: t.name, item: canonicalFor(t.path) }))
  };
}

/**
 * Product data. Offers appear only for a variant with an APPROVED price, in stock terms the caller states;
 * nothing is invented: no rating, no review, no steel grade, no handedness. Listed steel is shown as a plain
 * additional property labelled as listed, never as verified.
 */
/** @param {{code: string, title: string, path: string, images?: string[], description?: string, variants?: {sku: string, amount_minor?: number, approved?: boolean, currency?: string, in_stock?: boolean}[]}} p */
export function productLd(p) {
  /** @type {Record<string, any>} */
  const ld = {
    '@context': 'https://schema.org', '@type': 'Product', name: p.title, sku: p.code, brand: { '@type': 'Brand', name: BRAND },
    url: canonicalFor(p.path), image: (p.images ?? []).map((i) => (i.startsWith('http') ? i : SITE + i))
  };
  if (p.description) ld.description = p.description;
  const priced = (p.variants ?? []).filter((v) => Number.isInteger(v.amount_minor) && v.approved === true);
  if (priced.length) {
    ld.offers = priced.map((v) => ({
      '@type': 'Offer', sku: v.sku, priceCurrency: v.currency ?? 'GBP', price: ((v.amount_minor ?? 0) / 100).toFixed(2), url: canonicalFor(p.path),
      availability: v.in_stock ? 'https://schema.org/InStock' : 'https://schema.org/OutOfStock', itemCondition: 'https://schema.org/NewCondition'
    }));
  }
  return ld;
}

/** @param {object} obj */
export function ldScript(obj) {
  return '<script type="application/ld+json">' + JSON.stringify(obj).replace(/</g, '\\u003c') + '</script>';
}

/** Sitemap for the real shop only: lists exactly the paths given. */
/** @param {string[]} paths @param {string} [lastmod] */
export function sitemapXml(paths, lastmod) {
  const urls = [...new Set(paths.map(canonicalFor))].sort();
  return '<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n' +
    urls.map((u) => `<url><loc>${u}</loc>${lastmod ? `<lastmod>${lastmod}</lastmod>` : ''}</url>`).join('\n') + '\n</urlset>\n';
}
