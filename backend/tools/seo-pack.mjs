// Builds the production metadata for every Preview 04 page WITHOUT changing any page: canonical, Open Graph, Twitter card and breadcrumb data,
// ready to be switched on at launch. Usage: node tools/seo-pack.mjs [out.json]
// The production address of each page is a launch decision: pages listed in PROD_PATH below are the ones whose address is settled;
// every other page is marked "address to approve" and gets no canonical.
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { canonicalFor, breadcrumbLd, organizationLd, SITE, BRAND } from '../src/seo.js';

const root = new URL('../../', import.meta.url);
const PROD_PATH = { 'preview-04.html': '/' }; // only the homepage is settled; add the others when the owner approves their live addresses
const pick = (s, re) => (s.match(re) ?? [])[1] ?? '';
const esc = (v) => String(v).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
const files = ['preview-04.html', ...readdirSync(new URL('preview/', root)).filter((f) => f.endsWith('.html')).map((f) => 'preview/' + f)];
const pack = files.map((f) => {
  const s = readFileSync(new URL(f, root), 'utf8');
  const title = pick(s, /<title>([^<]*)<\/title>/), description = pick(s, /name="description" content="([^"]*)"|content="([^"]*)" name="description"/) || pick(s, /content="([^"]*)" name="description"/);
  const path = PROD_PATH[f];
  if (path === undefined) return { file: f, title, description, status: 'address to approve' };
  const url = canonicalFor(path);
  const tags = [`<link rel="canonical" href="${url}">`, `<meta property="og:type" content="website">`, `<meta property="og:site_name" content="${BRAND}">`, `<meta property="og:locale" content="en_GB">`,
    `<meta property="og:title" content="${esc(title)}">`, `<meta property="og:description" content="${esc(description)}">`, `<meta property="og:url" content="${url}">`,
    `<meta name="twitter:card" content="summary_large_image">`, `<meta name="twitter:title" content="${esc(title)}">`, `<meta name="twitter:description" content="${esc(description)}">`];
  return { file: f, title, description, status: 'ready', url, tags, jsonld: [organizationLd(), breadcrumbLd([{ name: 'Home', path: '/' }])] };
});
const out = { site: SITE, note: 'Nothing here is switched on. Staging stays noindex. No og:image until an approved image address is chosen.', pages: pack };
writeFileSync(process.argv[2] ?? '/tmp/seo-pack.json', JSON.stringify(out, null, 1));
console.log(`${pack.filter((p) => p.status === 'ready').length} ready, ${pack.filter((p) => p.status !== 'ready').length} waiting for an approved live address`);
