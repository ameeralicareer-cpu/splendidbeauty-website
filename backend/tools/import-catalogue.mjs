// Dry run: reads the live-site product pages and writes a mapping plus a discrepancy report.
// It writes no database. Nothing is guessed: whatever a page does not state stays null.
import { readFileSync, readdirSync, writeFileSync, existsSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { toCsv } from '../src/csv.js';

const site = fileURLToPath(new URL('../../', import.meta.url));
const text = (s) => s.replace(/<small>[\s\S]*?<\/small>/g, '').replace(/<[^>]+>/g, '').replace(/&amp;/g, '&').replace(/&quot;/g, '"')
  .replace(/&pound;/g, '£').replace(/&ndash;/g, '–').replace(/\s+/g, ' ').trim();
const first = (html, re) => { const m = html.match(re); return m ? text(m[1]) : null; };
const minor = (s) => { const m = s.match(/^£(\d+)(?:\.(\d{2}))?$/); return m ? Number(m[1]) * 100 + Number(m[2] ?? 0) : null; };

export function parseProduct(file, html) {
  const slug = file.replace(/\.html$/, '');
  const block = (html.split('class="prices"')[1] || '').split('class="cta"')[0];
  const variants = [...block.matchAll(/<div class="r"><span>([\s\S]*?)<\/span><b>([\s\S]*?)<\/b>/g)]
    .map((m) => ({ option_label: text(m[1]), gbp_minor: minor(text(m[2])) }));
  const specs = Object.fromEntries([...html.matchAll(/<dt>([\s\S]*?)<\/dt><dd>([\s\S]*?)<\/dd>/g)].map((m) => [text(m[1]), text(m[2])]));
  const images = [...new Set([...html.matchAll(/data-full="(?:\.\.)?(\/images\/[^"?]+)(?:\?[^"]*)?"/g)].map((m) => m[1]))];
  return {
    code: first(html, /<div class="code">([\s\S]*?)<\/div>/),
    slug, legacy_url: `/products/${slug}`,
    series: first(html, /<div class="series">([\s\S]*?)<\/div>/),
    title: first(html, /<h1>([\s\S]*?)<\/h1>/),
    category: first(html, /<div class="cat">([\s\S]*?)<\/div>/),
    in_stock_flag: !html.includes('name="sb-stock" content="out"'),
    specs, images, variants
  };
}

export function parseFeed(xml) {
  return [...xml.matchAll(/<item>([\s\S]*?)<\/item>/g)].map((m) => {
    const get = (t) => { const x = m[1].match(new RegExp(`<${t}>([\\s\\S]*?)</${t}>`)); return x ? text(x[1]) : null; };
    return { id: get('g:id'), group: get('g:item_group_id'), availability: get('g:availability'),
      gbp_minor: Math.round(parseFloat(get('g:price') ?? 'NaN') * 100), material: get('g:material') };
  });
}

const SUFFIX = { 'Stainless steel': 'Stainless', 'Japanese J2 steel': 'J2', 'Japanese 440C steel': '440C', 'Stainless steel shavette': 'Shavette', 'Texturising scissor': 'Texturising' };
const PLAIN_STAINLESS = /^Stainless steel( shavette)?$/;

/** Rows for the admin CSV import. A SKU already used by the Merchant feed is kept exactly. */
export function importRows(products, feed) {
  const catalogue = [], prices = [];
  for (const p of products) {
    const rows = feed.filter((r) => r.group === p.code);
    for (const v of p.variants) {
      const listed = rows.find((r) => r.gbp_minor === v.gbp_minor && (r.id.endsWith('-STD') || r.id.endsWith('-' + SUFFIX[v.option_label])));
      const sku = listed?.id ?? `${p.code}-${SUFFIX[v.option_label] ?? 'STD'}`;
      catalogue.push({ product_code: p.code, title: p.title, series: p.series ?? '', category: p.category ?? '', sku, option_label: v.option_label,
        steel_review_note: PLAIN_STAINLESS.test(v.option_label) ? 'Confirm grade and hardness' : v.option_label.includes('steel') ? `Site says "${v.option_label}". Confirm certificate before assigning a grade` : '',
        specs: JSON.stringify(p.specs), images: p.images.slice(0, 20).join('|') });
      if (v.gbp_minor !== null) prices.push({ sku, country: 'GB', currency: 'GBP', tier: 'retail', min_qty: 1, amount: (v.gbp_minor / 100).toFixed(2) });
    }
  }
  return { catalogue, prices };
}

export function run() {
  const products = readdirSync(site + 'products').filter((f) => f.endsWith('.html')).sort()
    .map((f) => parseProduct(f, readFileSync(`${site}products/${f}`, 'utf8')));
  const feed = parseFeed(readFileSync(site + 'google-merchant.xml', 'utf8'));
  const sitemap = readFileSync(site + 'sitemap.xml', 'utf8');
  const issues = [];
  const flag = (type, code, detail) => issues.push({ type, code, detail });
  const seen = new Set();

  for (const p of products) {
    const id = p.code ?? p.slug;
    if (!p.code || p.code.toLowerCase() !== p.slug) flag('code-url-mismatch', id, `page ${p.slug} shows code ${p.code}`);
    if (seen.has(p.code)) flag('duplicate-code', id, 'code used on more than one page');
    seen.add(p.code);
    if (!p.title) flag('missing-title', id, '');
    if (!p.variants.length) flag('no-price', id, 'no price on the product page');
    for (const v of p.variants) if (v.gbp_minor === null) flag('unreadable-price', id, v.option_label);
    if (!p.images.length) flag('no-gallery', id, 'no gallery images found');
    for (const i of p.images) if (!existsSync(site + i.slice(1))) flag('missing-image', id, i);
    if (!sitemap.includes(`/products/${p.slug}<`)) flag('not-in-sitemap', id, '');

    const rows = feed.filter((r) => r.group === p.code);
    if (!rows.length) { flag('not-in-merchant-feed', id, ''); continue; }
    const pagePrices = p.variants.map((v) => v.gbp_minor);
    for (const r of rows) if (!pagePrices.includes(r.gbp_minor)) flag('feed-price-differs', id, `${r.id}: ${r.gbp_minor} pence is not on the page`);
    if (rows.length < p.variants.length) flag('options-missing-from-feed', id, `page has ${p.variants.length} price options, feed has ${rows.length}`);
    if (rows.some((r) => (r.availability === 'in_stock') !== p.in_stock_flag)) flag('feed-stock-differs', id, `page says ${p.in_stock_flag ? 'in stock' : 'out of stock'}`);
  }
  for (const g of new Set(feed.map((r) => r.group))) if (!seen.has(g)) flag('feed-item-without-page', g, '');

  const variantCount = products.reduce((n, p) => n + p.variants.length, 0);
  const labels = {};
  for (const p of products) for (const v of p.variants) labels[v.option_label] = (labels[v.option_label] ?? 0) + 1;
  const byType = {};
  for (const i of issues) (byType[i.type] ??= []).push(i);
  return { products, feed, issues, summary: { products: products.length, variants: variantCount, in_stock: products.filter((p) => p.in_stock_flag).length, option_labels: labels }, byType };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { products, feed, summary, byType, issues } = run();
  const rows = importRows(products, feed);
  writeFileSync(site + 'backend/catalogue/import-catalogue.csv', toCsv(rows.catalogue, ['product_code', 'title', 'series', 'category', 'sku', 'option_label', 'steel_review_note', 'specs', 'images']));
  writeFileSync(site + 'backend/catalogue/import-prices-gb-drafts.csv', toCsv(rows.prices, ['sku', 'country', 'currency', 'tier', 'min_qty', 'amount']));
  writeFileSync(site + 'backend/catalogue/mapping.json', JSON.stringify({ note: 'Dry run from public product pages. Not approved prices, not stock counts.', products }, null, 1) + '\n');
  const lines = ['# Catalogue import dry run', '', 'Generated by `npm run catalogue`. No database was written.', '',
    `- Product pages: ${summary.products}`, `- Variants (page and price option): ${summary.variants}`,
    `- Pages marked in stock: ${summary.in_stock}`, `- Discrepancies: ${issues.length}`, '',
    '## Price option wording on the site', '', '| Wording | Variants |', '|---|---|',
    ...Object.entries(summary.option_labels).map(([k, v]) => `| ${k} | ${v} |`), '',
    'Wording is copied unchanged. No steel grade code is assigned until certificates confirm it.', '', '## Discrepancies', ''];
  for (const [type, list] of Object.entries(byType)) {
    lines.push(`### ${type} (${list.length})`, '', ...list.map((i) => `- ${i.code}${i.detail ? ': ' + i.detail : ''}`), '');
  }
  writeFileSync(site + 'backend/catalogue/REPORT.md', lines.join('\n'));
  console.log(summary, Object.fromEntries(Object.entries(byType).map(([k, v]) => [k, v.length])));
}
