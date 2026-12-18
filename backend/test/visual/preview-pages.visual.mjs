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
// Contract check: every API path the pages call must exist in the OpenAPI document (mocks cannot hide a wrong path).
{
  const spec = readFileSync(new URL('../../docs/openapi.yaml', import.meta.url), 'utf8'), known = new Set([...spec.matchAll(/^ {2}\/([^:\s]+):/gm)].map((m) => m[1]));
  for (const m of readFileSync(new URL('../../src/api/trade.js', import.meta.url), 'utf8').matchAll(/action === '([a-z.]+)'/g)) known.add('trade/' + m[1]); // customer sign-in routes are not in the OpenAPI document
  for (const m of readFileSync(new URL('../../src/api/shop.js', import.meta.url), 'utf8').slice(readFileSync(new URL('../../src/api/shop.js', import.meta.url), 'utf8').indexOf('export async function checkoutRoute')).matchAll(/action === '(orders|capture|track)'/g)) known.add('checkout/' + m[1]); // checkout routes are not in the OpenAPI document
  const used = new Set();
  for (const [f, re] of [['../../../preview/app.js', /\bapi\(\s*[`']([a-z][a-z0-9/.-]+)/g], ['../../../store/catalogue-adapter.js', /(?<![.\w])get\(\s*'([a-z][a-z0-9/.-]+)/g]]) for (const m of readFileSync(new URL(f, import.meta.url), 'utf8').matchAll(re)) used.add(m[1].replace(/\/$/, ''));
  const missing = [...used].filter((u) => !known.has(u) && !known.has(u.replace(/^(.*)\/[^/]+$/, '$1/{id}')));
  if (missing.length) { console.log('FAIL pages call API paths that are not in openapi.yaml:', missing.join(', ')); process.exit(1); }
  console.log('API contract: ' + used.size + ' paths used by the pages are all documented');
}
const calls = [], trackCalls = []; let savedCart = null; const orders = [], captures = [], resets = [];
const srv = http.createServer(async (q, s) => {
  const u = new URL(q.url, 'http://x'), p = u.pathname;
  if (p.startsWith('/api/v1/')) {
    const a = p.slice(8); calls.push(a + u.search); const send = (code, o) => { s.writeHead(code, { 'content-type': 'application/json' }); s.end(JSON.stringify(o)); };
    if (a === 'storefront/search') { let r = items; const k = u.searchParams.get('kind'), cat = u.searchParams.get('category'), t = (u.searchParams.get('q') || '').toLowerCase(); if (cat) r = r.filter((i) => i.category.slug === cat); if (k) r = r.filter((i) => i.kind === k); if (t) r = r.filter((i) => (i.title + i.code).toLowerCase().includes(t)); return send(200, { ...fx.search, items: r, total: r.length }); }
    if (a === 'storefront/facets') { const kinds = {}; items.forEach((i) => { kinds[i.kind] = (kinds[i.kind] || 0) + 1; }); const cats = {}; items.forEach((i) => { cats[i.category.slug] = cats[i.category.slug] || { kind: i.kind, name: i.category.name, slug: i.category.slug, parent: null, products: 0 }; cats[i.category.slug].products++; }); return send(200, { categories: Object.values(cats), collections: [], kinds: Object.entries(kinds).map(([kind, products]) => ({ kind, products })), steel_listed: [{ label: 'Stainless steel', products: 5 }], sizes_listed: { values: [5.5, 6, 7] } }); }
    if (a === 'storefront/catalogue') return send(200, { ...fx.catalogue, products: fx.catalogue.products.map((pr) => ({ ...pr, variants: pr.variants.map((v) => (v.sku === 'SB-SC-001-J2' ? { ...v, price: { amount_minor: 12000, currency: 'GBP', exponent: 2 }, availability: 'in_stock' } : v)) })) });
    if (a === 'checkout/track') { let b = ''; for await (const c of q) b += c; const j = JSON.parse(b); trackCalls.push(j); if (j.number !== 'SB-ZZ-9' || j.token !== 'a'.repeat(64)) return send(404, { error: 'not_found' }); return send(200, { number: 'SB-ZZ-9', status: 'fulfilled', created_at: '2026-12-01T10:00:00Z', paid_at: '2026-12-01T10:05:00Z', has_preorder: false, items: [{ title: 'Test shear', option: '6 inch', quantity: 2 }], shipments: [{ carrier: 'Evri', tracking_number: 'TESTTRACK123', shipped_at: '2026-12-02T09:00:00Z', items: [{ title: 'Test shear', quantity: 2 }], events: [{ status: 'in_transit', at: '2026-12-02T12:00:00Z' }] }, { carrier: 'Some Local Courier', tracking_number: 'ABC1', events: [] }] }); }
    if (a === 'trade/reset') { let b = ''; for await (const c of q) b += c; resets.push(JSON.parse(b)); return send(200, { ok: true }); }
    if (a === 'checkout/orders') { let b = ''; for await (const c of q) b += c; orders.push(JSON.parse(b)); return send(200, { number: 'SB-ZZ-1', tracking_token: 't', paypal_order_id: 'PP1', currency: 'GBP', exponent: 2, subtotal_minor: 24000, discount_minor: 0, total_minor: 24000, has_preorder: false, approve_url: 'https://www.sandbox.paypal.com/checkoutnow?token=PP1' }); }
    if (a === 'checkout/capture') { let b = ''; for await (const c of q) b += c; captures.push(JSON.parse(b)); return send(200, { number: 'SB-ZZ-1', status: 'paid' }); }
    if (a === 'public/cart/save') { let b = ''; for await (const c of q) b += c; const j = JSON.parse(b); savedCart = { country: j.country, items: j.items }; return send(200, { recovery_token: '11111111-2222-3333-4444-555555555555', expires_in_days: 30, reminders_requested: false }); }
    if (a === 'public/cart/recover') { if (!savedCart) return send(404, { error: 'not_found' }); return send(200, savedCart); }
    if (a === 'public/cart/delete') { savedCart = null; return send(200, { deleted: true }); }
    if (a === 'storefront/product') { const i = items.find((x) => x.code === u.searchParams.get('code')); if (!i) return send(404, { error: 'not_found' }); const base = i.image.replace('-1.jpg', ''); return send(200, { ...i, specs: { Size: '6" to 7"', Finish: 'Silver', Packing: 'Leather pouch included' }, gallery: [1, 2, 3, 4].map((n) => ({ path: `${base}-${n}.jpg`, alt: `${i.title}, image ${n}` })), variants: fx.catalogue.products.find((x) => x.code === i.code).variants, specs_verified: false, description: null }); }
    if (a === 'storefront/compare') { const cs = (u.searchParams.get('code') || '').split(',').reverse(); return send(200, { products: cs.map((c) => ({ code: c, title: 'T ' + c })), rows: [{ label: 'Category', values: cs.map((c) => 'Cat ' + c) }, { label: 'Availability', values: cs.map(() => 'enquire') }] }); }
    if ((q.headers.cookie || '').includes('fx_in=1') && a.startsWith('account/')) {
      const empty = (q.headers.cookie || '').includes('fx_empty=1');
      if (a === 'account/overview') return send(200, { email: 'customer@example.test', full_name: 'Test Customer', phone: '', marketing: false, orders: empty ? 0 : 1, addresses: empty ? 0 : 1 });
      if (a === 'account/orders') return send(200, { items: empty ? [] : [{ number: 'SB-ZZ-9', created_at: '2026-12-01T15:00:00Z', status: 'fulfilled', total_minor: 24000, currency: 'GBP', exponent: 2, tracking: { carrier: 'Evri', tracking_number: 'TESTTRACK123' } }] });
      if (a === 'account/order') return send(200, { number: 'SB-ZZ-9', currency: 'GBP', exponent: 2, total_minor: 24000, items: [{ title: 'Amethyst', option: 'Japanese J2 steel', quantity: 2, line_minor: 24000 }], shipments: [{ carrier: 'Evri', tracking_number: 'TESTTRACK123', shipped_at: '2026-12-02T14:00:00Z' }] });
      if (a === 'account/addresses') return send(200, { items: empty ? [] : [{ id: 'a1', label: 'Home', full_name: 'Test Customer', line1: '1 Test Street', city: 'London', postcode: 'ZZ1 1ZZ', country: 'GB' }] });
      if (a === 'account/cases') return send(200, { items: empty ? [] : [{ number: 'RET-1', kind: 'return', status: 'requested' }] });
      return send(200, { ok: true });
    }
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
const browser = await chromium.launch(); const sizes = process.env.ALLSIZES ? { desktop: [1440, 900], laptop: [1366, 768], tablet: [834, 1112], mobile: [390, 844], small: [360, 740] } : { desktop: [1440, 900], tablet: [834, 1112], mobile: [390, 844] };
const pagesToCheck = ['shop', 'category', 'collection', 'category?c=hair-cutting-scissors', 'collection?c=nothing', 'product?code=SB-SC-031', 'account', 'contact', 'policy-delivery', 'policy-returns', 'policy-warranty', 'policy-privacy', 'policy-terms', 'distributors', 'custom-branding', 'steel-quality', 'demonstrations', 'support', 'trade', 'academy', 'students', 'private-label', 'craftsmanship', 'ambassador', 'about', 'faq', 'shipping', 'returns', 'wholesale', 'guides', 'guide-scissor-care'];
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
  for (const empty of [false, true]) { // customer dashboard, signed in with fixtures, every tab
    await ctx.addCookies([{ name: 'fx_in', value: '1', url: base }, { name: 'fx_empty', value: empty ? '1' : '0', url: base }]);
    const ap = await ctx.newPage(); const errs = []; ap.on('pageerror', (e) => errs.push(String(e)));
    await ap.goto(base + '/preview/account', { waitUntil: 'networkidle' });
    for (const tabName of ['Overview', 'Orders', 'Addresses', 'Returns and warranty', 'Preferences']) {
      const btn = ap.locator('.acct-nav button', { hasText: tabName }); assert.ok(await btn.isVisible(), `${name}: account tab "${tabName}" is visible`);
      const box = await btn.boundingBox(); assert.ok(box.height >= 44 - 1, `${name}: account tab "${tabName}" is at least 44px tall (${box.height})`);
      if (tabName === 'Overview') { const nb = await ap.locator('.acct-nav').boundingBox(), pb = await ap.locator('.acct > div[aria-live]').boundingBox(); assert.ok(nb.y < pb.y || nb.x < pb.x, `${name}: account tabs come before the content`); }
      await btn.click(); await ap.waitForTimeout(250);
      assert.ok(await ap.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), `${name} ${tabName} ${empty ? 'empty' : 'filled'} scrolls sideways`);
      await ap.screenshot({ path: `${out}/${name}-account-${tabName.split(' ')[0].toLowerCase()}-${empty ? 'empty' : 'filled'}.png`, fullPage: true });
    }
    assert.deepEqual(errs, []); await ap.close();
    await ctx.clearCookies();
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
  { // bag, saved bag, recovery, consent-aware attribution
    const bp = await ctx.newPage(); await bp.goto(base + '/preview/bag?utm_source=test&utm_campaign=zz', { waitUntil: 'networkidle' });
    assert.ok((await bp.locator('.pg-state').innerText()).includes('empty'), 'empty bag message');
    assert.equal(await bp.evaluate(() => localStorage.getItem('sb_stage_attr')), null, 'nothing is stored before consent');
    await bp.locator('#sbAttr .n').click(); assert.equal(await bp.evaluate(() => JSON.stringify([localStorage.getItem('sb_stage_attr'), localStorage.getItem('sb_cookie_consent'), window.SBAttr.get() ?? null])), '[null,"denied",null]', 'declining stores nothing');
    await bp.evaluate(() => { localStorage.setItem('sb_stage_bag', JSON.stringify([{ sku: 'SB-SC-001-J2', code: 'SB-SC-001', title: 'Amethyst', label: 'J2', qty: 2 }, { sku: 'SB-SC-001-440C', code: 'SB-SC-001', title: 'Amethyst', label: '440C', qty: 1 }])); }); await bp.reload({ waitUntil: 'networkidle' });
    assert.match(await bp.locator('.bag-total').innerText(), /Subtotal shown when every item has a price/, 'unpriced line blocks the subtotal');
    assert.ok(await bp.locator('a:has-text("Continue to secure checkout")').count() === 0, 'checkout disabled while a line cannot be ordered');
    await bp.locator('button:has-text("Remove")').nth(1).click(); await bp.waitForTimeout(400);
    assert.match(await bp.locator('.bag-total').innerText(), /£240\.00/, 'server price x quantity: 2 x 120.00'); assert.ok(await bp.locator('a[href="/preview/checkout"]').count() === 1, 'checkout link when all lines can be ordered');
    await bp.locator('button:has-text("Save my bag")').click(); await bp.waitForSelector('.pg-note-box input'); assert.match(await bp.inputValue('.pg-note-box input'), /\/preview\/bag\?recover=11111111-2222-3333-4444-555555555555$/, 'recovery link shown');
    assert.equal(JSON.stringify(savedCart.items), '[{"sku":"SB-SC-001-J2","quantity":2}]', 'only sku and quantity are sent, no prices');
    await bp.evaluate(() => { localStorage.setItem('sb_stage_bag', '[]'); localStorage.removeItem('sb_stage_saved'); });
    await bp.goto(base + '/preview/bag?recover=11111111-2222-3333-4444-555555555555', { waitUntil: 'networkidle' }); await bp.waitForSelector('.tbl.bag'); assert.match(await bp.locator('.bag-total').innerText(), /£240\.00/, 'recovered bag priced by the server');
    await bp.locator('button:has-text("Delete saved bag")').click(); await bp.waitForTimeout(400); assert.equal(savedCart, null, 'saved bag deleted on the server');
    // accepted consent keeps first touch only, and sends it
    await bp.evaluate(() => localStorage.clear()); const ap = await ctx.newPage(); await ap.goto(base + '/preview/shop?utm_source=newsletter&utm_campaign=ZZ-test&ref=zzacademy', { waitUntil: 'networkidle' }); await ap.locator('#sbAttr .y').click();
    assert.equal(await ap.evaluate(() => JSON.stringify(window.SBAttr.get())), '{"source":"newsletter","campaign":"ZZ-test","landing_path":"/preview/shop"}', 'first-touch campaign kept after consent'); assert.equal(await ap.evaluate(() => window.SBAttr.referral()), 'ZZACADEMY', 'referral kept after consent');
    await ap.goto(base + '/preview/shop?utm_source=other', { waitUntil: 'networkidle' }); assert.equal(await ap.evaluate(() => window.SBAttr.get().source), 'newsletter', 'later visits do not overwrite first touch');
    // checkout
    const cp = await ctx.newPage(); await cp.goto(base + '/preview/checkout', { waitUntil: 'networkidle' }); assert.ok((await cp.locator('.pg-state').innerText()).includes('empty'), 'checkout with an empty bag');
    await cp.evaluate(() => localStorage.setItem('sb_stage_bag', JSON.stringify([{ sku: 'SB-SC-001-J2', code: 'SB-SC-001', title: 'Amethyst', label: 'J2', qty: 2 }]))); await cp.reload({ waitUntil: 'networkidle' }); await cp.screenshot({ path: `${out}/${name}-checkout-form.png`, fullPage: true });
    await cp.click('#coGo'); assert.equal(await cp.evaluate(() => document.activeElement.id), 'coEmail', 'focus moves to the first invalid field'); assert.equal(await cp.getAttribute('#coEmail', 'aria-invalid'), 'true'); assert.ok((await cp.locator('#coEmailE').innerText()).includes('email address'), 'plain-language error');
    await cp.fill('#coEmail', 'zz@example.test'); await cp.fill('#coName', 'ZZ Test'); await cp.fill('#coLine1', '1 Test Street'); await cp.fill('#coCity', 'Testville'); await cp.fill('#coPost', 'ZZ1 1ZZ');
    await cp.click('#coGo'); await cp.waitForSelector('#coPay'); await cp.screenshot({ path: `${out}/${name}-checkout-pay.png`, fullPage: true }); assert.match(await cp.locator('#coTotals').innerText(), /Total\s*£240\.00/, 'server total shown'); assert.match(await cp.getAttribute('#coPay', 'href'), /sandbox\.paypal\.com/);
    const o = orders[0]; assert.equal(o.return_path, '/preview/checkout'); assert.deepEqual(o.items, [{ sku: 'SB-SC-001-J2', quantity: 2 }]); assert.ok(!JSON.stringify(o).match(/price|amount|total/i), 'no price is sent to the server'); assert.ok(/^[0-9a-f]{48}$/.test(o.idempotency_key), 'idempotency key');
    await cp.click('#coGo'); await cp.waitForSelector('#coPay'); assert.equal(orders[1].idempotency_key, o.idempotency_key, 'same details reuse the same key');
    await cp.goto(base + '/preview/checkout?paypal=return&token=PP1', { waitUntil: 'networkidle' }); await cp.waitForSelector('.pg-state h2'); await cp.screenshot({ path: `${out}/${name}-confirmation.png`, fullPage: true }); assert.ok((await cp.locator('.pg-state h2').innerText()).includes('Test payment received')); assert.equal((await cp.locator('#ccount').innerText()).trim(), '0', 'the bag count in the header clears after payment'); assert.equal(captures[0].paypal_order_id, 'PP1'); assert.equal(await cp.evaluate(() => localStorage.getItem('sb_stage_bag')), '[]', 'bag cleared after payment');
    await cp.close();
    // email links: recovery form, confirmed address, expired link; the token never stays in the address bar
    const ep = await ctx.newPage(); await ep.goto(base + '/preview/account#access_token=tok123&type=recovery', { waitUntil: 'networkidle' });
    assert.equal(new URL(ep.url()).hash, '', 'token removed from the address'); await ep.fill('input >> nth=0', 'a-long-password-1'); await ep.fill('input >> nth=1', 'different-password-2'); await ep.click('button[type=submit]');
    assert.ok((await ep.locator('.pg-msg').innerText()).includes('do not match')); await ep.fill('input >> nth=1', 'a-long-password-1'); await ep.click('button[type=submit]'); await ep.waitForSelector('.pg-state h2');
    assert.deepEqual(resets[0], { access_token: 'tok123', password: 'a-long-password-1' }); await ep.goto('about:blank'); await ep.goto(base + '/preview/account#access_token=t&type=signup', { waitUntil: 'networkidle' }); assert.ok((await ep.locator('.pg-state h2').innerText()).includes('confirmed'));
    await ep.goto('about:blank'); await ep.goto(base + '/preview/account#error=access_denied&error_code=otp_expired', { waitUntil: 'networkidle' }); assert.ok((await ep.locator('.pg-state h2').innerText()).includes('expired')); await ep.close();
    await bp.close(); await ap.close();
  }
    { // Guest order tracking: link with the token after the #, then a manual form, then wrong details.
      const tp = await ctx.newPage(); const reqs = []; tp.on('request', (r) => reqs.push(r.url()));
      await tp.goto(base + '/preview/track?o=sb-zz-9#t=' + 'a'.repeat(64), { waitUntil: 'networkidle' });
      await tp.waitForSelector('.pg-trk h2');
      assert.equal(trackCalls.at(-1).number, 'SB-ZZ-9'); assert.equal(trackCalls.at(-1).token, 'a'.repeat(64));
      assert.ok(!(await tp.evaluate(() => location.href)).includes('aaaa'), 'the code is removed from the address bar'); assert.ok(!reqs.some((u) => u.includes('aaaaaaaa')), 'the code is never in a request address');
      const txt = await tp.locator('main').innerText();
      assert.match(txt, /Order status \(our records\)/); assert.match(txt, /Dispatched/); assert.match(txt, /Sent with Evri/); assert.match(txt, /TESTTRACK123/); assert.match(txt, /not a live|lag behind the carrier/); assert.match(txt, /2 × Test shear \(6 inch\)/);
      assert.ok(!/£|@/.test(txt), 'no money or email on the page');
      assert.equal(await tp.locator('a:has-text("Open Evri tracking")').getAttribute('href'), 'https://www.evri.com/track-a-parcel'); assert.equal(await tp.locator('a:has-text("Open Some Local")').count(), 0, 'no link for an unknown carrier');
      assert.equal(await tp.locator('meta[name=referrer]').getAttribute('content'), 'no-referrer'); assert.match(await tp.locator('meta[name=robots]').getAttribute('content'), /noindex/);
      assert.equal(await tp.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true, 'track page does not scroll sideways at ' + name);
      await tp.screenshot({ path: `${out}/${name}-track.png`, fullPage: true });
      await tp.goto(base + '/preview/track', { waitUntil: 'networkidle' }); const before = trackCalls.length;
      await tp.click('button[type=submit]'); assert.match(await tp.locator('.pg-msg').innerText(), /both your order number/); assert.equal(trackCalls.length, before, 'nothing is sent without both fields');
      await tp.fill('input[name=o]', 'SB-ZZ-9'); await tp.fill('input[name=t]', 'b'.repeat(64)); await tp.click('button[type=submit]');
      await tp.waitForFunction(() => /could not find an order/.test(document.querySelector('.pg-msg').innerText)); assert.equal(await tp.locator('.pg-trk h2').count(), 0);
      await tp.fill('input[name=t]', 'a'.repeat(64)); await tp.click('button[type=submit]'); await tp.waitForSelector('.pg-trk h2'); assert.equal(await tp.locator('input[name=t]').inputValue(), '', 'the code is cleared after use');
      await tp.close();
    }
  if (name !== 'tablet') {
    const page = await ctx.newPage(); await page.goto(base + '/preview/shop', { waitUntil: 'networkidle' });
    if (name === 'mobile' || name === 'small') await page.click('#filterToggle');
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
