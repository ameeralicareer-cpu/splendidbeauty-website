// Drives the Preview 04 pages (shop, product, content pages, forms, account) at desktop, tablet and phone widths against fixture catalogue data.
// Run: node backend/test/visual/preview-pages.visual.mjs   (OUT=dir for screenshots)
import http from 'node:http';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { readFileSync, mkdirSync, existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { extname, join } from 'node:path';
const require = createRequire('/opt/npm-tools/node_modules/x.js');
const { chromium } = require('playwright');
const root = new URL('../../../', import.meta.url).pathname, fx = JSON.parse(readFileSync(new URL('./fixtures.json', import.meta.url)));
const T = { '.webp': 'image/webp', '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.jpg': 'image/jpeg', '.png': 'image/png', '.svg': 'image/svg+xml' };
const slugOf = (n) => String(n).toLowerCase().replace(/[^a-z0-9]+/g, '-');
const items = fx.search.items.map((i) => ({ ...i, category: { ...i.category, slug: slugOf(i.category.name) } }));
const calls = [];
const srv = http.createServer(async (q, s) => {
  const u = new URL(q.url, 'http://x'), p = u.pathname;
  if (p.startsWith('/api/v1/')) {
    const a = p.slice(8); calls.push(a + u.search); const send = (code, o) => { s.writeHead(code, { 'content-type': 'application/json' }); s.end(JSON.stringify(o)); };
    if (a === 'storefront/search') { let r = items; const k = u.searchParams.get('kind'), cat = u.searchParams.get('category'), t = (u.searchParams.get('q') || '').toLowerCase(); if (cat) r = r.filter((i) => i.category.slug === cat); if (k) r = r.filter((i) => i.kind === k); if (t) r = r.filter((i) => (i.title + i.code).toLowerCase().includes(t)); return send(200, { ...fx.search, items: r, total: r.length }); }
    if (a === 'storefront/facets') { const kinds = {}; items.forEach((i) => { kinds[i.kind] = (kinds[i.kind] || 0) + 1; }); const cats = {}; items.forEach((i) => { cats[i.category.slug] = cats[i.category.slug] || { kind: i.kind, name: i.category.name, slug: i.category.slug, parent: null, products: 0 }; cats[i.category.slug].products++; }); return send(200, { categories: Object.values(cats), collections: [], kinds: Object.entries(kinds).map(([kind, products]) => ({ kind, products })), steel_listed: [{ label: 'Stainless steel', products: 5 }], sizes_listed: { values: [5.5, 6, 7] } }); }
    if (a === 'storefront/catalogue') return send(200, fx.catalogue);
    if (a === 'storefront/product') { const i = items.find((x) => x.code === u.searchParams.get('code')); if (!i) return send(404, { error: 'not_found' }); const base = i.image.replace('-1.jpg', ''); return send(200, { ...i, specs: { Size: '6" to 7"', Finish: 'Silver', Packing: 'Leather pouch included' }, gallery: [1, 2, 3, 4].map((n) => ({ path: `${base}-${n}.jpg`, alt: `${i.title}, image ${n}` })), variants: fx.catalogue.products.find((x) => x.code === i.code).variants, specs_verified: false, description: null }); }
    if (a === 'storefront/compare') { const cs = (u.searchParams.get('code') || '').split(',').reverse(); return send(200, { products: cs.map((c) => ({ code: c, title: 'T ' + c })), rows: [{ label: 'Category', values: cs.map((c) => 'Cat ' + c) }, { label: 'Availability', values: cs.map(() => 'enquire') }] }); }
    if (a.startsWith('account/') || a === 'trade/refresh') return send(401, { error: 'sign_in_required' });
    if (a === 'public/config') return send(200, {});
    if (a === 'public/enquiry') return send(200, { number: 'ENQ-TEST' });
    return send(404, { error: 'not_found' });
  }
  let f = join(root, p); if (!extname(f)) f += '.html';
  try { const b = await readFile(f); s.writeHead(200, { 'content-type': T[extname(f)] ?? 'application/octet-stream' }); s.end(b); } catch { s.writeHead(404); s.end('no'); }
}).listen(0);
await new Promise((r) => srv.once('listening', r)); const base = 'http://localhost:' + srv.address().port;
const out = process.env.OUT ?? '/tmp/sb-pages'; mkdirSync(out, { recursive: true });
const browser = await chromium.launch(); const sizes = { desktop: [1440, 900], tablet: [834, 1112], mobile: [390, 844] };
const pagesToCheck = ['shop', 'category', 'collection', 'category?c=hair-cutting-scissors', 'collection?c=nothing', 'product?code=SB-SC-031', 'account', 'contact', 'trade', 'academy', 'students', 'private-label', 'craftsmanship', 'ambassador', 'about', 'faq', 'shipping', 'returns', 'wholesale', 'guides', 'guide-scissor-care'];
let failures = 0; const bad = (m) => { failures++; console.log('FAIL', m); };
for (const [name, [w, h]] of Object.entries(sizes)) {
  const ctx = await browser.newContext({ viewport: { width: w, height: h } });
  await ctx.route(/^https:\/\/splendidbeauty\.co\.uk\/images\/(.*)$/, async (r) => { try { r.fulfill({ body: await readFile(root + 'images/' + r.request().url().split('/images/')[1]), contentType: 'image/jpeg' }); } catch { r.abort(); } });
  await ctx.route(/^https:\/\/(fonts\.|www\.googletagmanager)/, (r) => r.fulfill({ body: '', contentType: 'text/css' }));
  for (const path of pagesToCheck) {
    const page = await ctx.newPage(); const errs = []; page.on('console', (m) => { if (m.type() === 'error' && !/status of (401|404)/.test(m.text())) errs.push(m.text()); }); page.on('pageerror', (e) => errs.push(String(e)));
    await page.goto(`${base}/preview/${path}`, { waitUntil: 'networkidle' }); await page.waitForTimeout(300);
    const m = await page.evaluate(() => ({ side: document.documentElement.scrollWidth > innerWidth, h1: document.querySelector('h1')?.textContent, skip: !!document.querySelector('.skip'), emptyMain: document.querySelector('main').innerText.trim().length < 40, brokenImg: [...document.images].filter((i) => i.complete && i.naturalWidth === 0 && !i.hidden && !i.closest('[hidden]') && /\/images\/products/.test(i.src)).length }));
    if (m.side) bad(`${name} ${path} scrolls sideways`); if (m.emptyMain) bad(`${name} ${path} has an empty main`); if (m.brokenImg) bad(`${name} ${path} broken product images`); if (errs.length) bad(`${name} ${path} console: ${errs.join(' | ')}`);
    await page.screenshot({ path: `${out}/${name}-${path.replace(/[^a-z0-9]+/gi, '-')}.png`, fullPage: false }); await page.close();
  }
  { // categories, breadcrumbs, related products
    const pg = await ctx.newPage(); await pg.goto(base + '/preview/category', { waitUntil: 'networkidle' });
    const tiles = await pg.locator('.tiles a').count(); assert.ok(tiles >= 3, 'category index lists categories: ' + tiles);
    await pg.goto(base + '/preview/category?c=hair-cutting-scissors', { waitUntil: 'networkidle' });
    assert.equal((await pg.locator('.pg-head h1').innerText()).trim(), 'Hair Cutting Scissors', 'category heading');
    const nCat = await pg.locator('#grid .product').count(); assert.ok(nCat > 0 && nCat < 12, 'category filters the grid: ' + nCat);
    assert.equal((await pg.locator('.crumbs li').allInnerTexts()).join('>'), 'Home>Shop>Categories>Hair Cutting Scissors', 'category breadcrumb');
    assert.equal(await pg.locator('.crumbs [aria-current=page]').count(), 1, 'one current crumb');
    await pg.goto(base + '/preview/category?c=nope', { waitUntil: 'networkidle' }); assert.ok((await pg.locator('.pg-state').innerText()).includes('not available'), 'unknown category message');
    await pg.goto(base + '/preview/collection', { waitUntil: 'networkidle' }); assert.ok((await pg.locator('.pg-state').innerText()).includes('No collections'), 'empty collections message');
    await pg.goto(base + '/preview/product?code=SB-SC-031', { waitUntil: 'networkidle' });
    { const c = await pg.locator('.crumbs li').allInnerTexts(); assert.deepEqual(c.slice(0, 3), ['Home', 'Shop', 'Hair Cutting Scissors'], 'product breadcrumb'); }
    const rel = await pg.locator('.related .tiles a').count(); assert.ok(rel > 0 && rel <= 4, 'related products shown: ' + rel);
    assert.equal(await pg.locator('.related a[href*="SB-SC-031"]').count(), 0, 'product is not related to itself');
    await pg.close();
  }
  if (name !== 'tablet') {
    const page = await ctx.newPage(); await page.goto(base + '/preview/shop', { waitUntil: 'networkidle' });
    if (name === 'mobile') await page.click('#filterToggle');
    assert.equal(await page.locator('#grid .product').count(), 12, 'all 12 products listed'); assert.ok(!(await page.locator('#grid').innerText()).includes('£'), 'no price shown');
    await page.locator('#filters input[name=kind][value=razor]').check(); await page.waitForFunction(() => document.querySelectorAll('#grid .product').length === 2); assert.ok(calls.some((c) => c.includes('kind=razor')), 'kind filter reaches the API');
    await page.fill('#search', 'olive'); await page.waitForFunction(() => document.querySelectorAll('#grid .product').length === 1);
    await page.fill('#search', 'nomatch'); await page.waitForSelector('#grid .pg-state');
    await page.fill('#search', ''); await page.locator('#filters input[name=kind][value=""]').check(); await page.waitForFunction(() => document.querySelectorAll('#grid .product').length === 12);
    await page.locator('#grid .product').nth(0).getByRole('button', { name: /Compare/ }).click(); await page.locator('#grid .product').nth(1).getByRole('button', { name: /Compare/ }).click();
    await page.click('#cmp .btn:not(.ghost)'); await page.waitForSelector('#cmpView table'); { const al = await page.$$eval('#cmpView table', (t) => { const th = [...t[0].querySelectorAll('thead th')].slice(1).map((x) => x.textContent), td = [...t[0].querySelectorAll('tbody tr:first-child td')].map((x) => x.textContent); return th.every((h, i) => h.includes(td[i].replace('Cat ', ''))); }); if (!al) throw new Error('compare columns misaligned'); } await page.screenshot({ path: `${out}/${name}-shop-compare.png` });
    await page.goto(base + '/preview/product?code=SB-SC-031', { waitUntil: 'networkidle' });
    assert.equal(await page.locator('.pd-thumbs button').count(), 4, 'gallery thumbnails'); await page.locator('.pd-thumbs button').nth(2).click(); assert.match(await page.locator('.pd-main img').getAttribute('src'), /-3\.jpg/);
    await page.locator('.pd-main').click(); assert.ok(await page.locator('.pd-main.zoom').count(), 'zoom'); assert.ok(await page.locator('button:text("Add to bag")').isDisabled(), 'no price, so cannot be bought');
    await page.screenshot({ path: `${out}/${name}-product-zoom.png` }); await page.close();
    const p2 = await ctx.newPage(); await p2.goto(base + '/preview/product?code=SB-ZZ-TEST-A', { waitUntil: 'networkidle' }); assert.match(await p2.locator('main').innerText(), /not available/); await p2.close();
    const p3 = await ctx.newPage(); await p3.goto(base + '/preview/contact', { waitUntil: 'networkidle' }); await p3.fill('#form input[autocomplete=name]', 'Test'); await p3.fill('#form input[type=email]', 'a@example.test'); await p3.click('#form button[type=submit]'); await p3.waitForSelector('text=ENQ-TEST'); await p3.close();
  }
  await ctx.close();
}
await browser.close(); srv.close();
console.log(failures ? failures + ' FAILURES' : 'PREVIEW PAGES PASSED');
process.exit(failures ? 1 : 0);
