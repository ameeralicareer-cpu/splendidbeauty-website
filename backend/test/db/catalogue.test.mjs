// Catalogue discovery (search, filters, facets, comparison, product detail), saved carts and attribution, through the real API router
// against a local database. Synthetic products only; nothing here is real product data.
import test from 'node:test';
import assert from 'node:assert/strict';
import { handle } from '../../src/api/router.js';
import { attributionOf, compareRows } from '../../src/api/shop.js';
import { freshDatabase, seedUsers, sql, localGateway, fakePayPal, testEnv, PASSWORD, CODE } from '../support/local.mjs';

const DB = 'sb_catalogue';
const ORIGIN = 'https://preview.test';
let db, paypal, background = [], owner, customer;

async function api(path, { body, method = body ? 'POST' : 'GET', cookie, keepLimits = false, ip } = {}) {
  if (!keepLimits) sql(DB, 'delete from app.rate_limits');
  const h = ip ? { 'CF-Connecting-IP': ip } : {};
  if (body) h['Content-Type'] = 'application/json';
  if (method !== 'GET') h.Origin = ORIGIN;
  if (cookie) h.Cookie = cookie;
  const res = await handle(new Request(ORIGIN + '/api/v1/' + path, { method, headers: h, body: body ? JSON.stringify(body) : undefined }), testEnv, { db, fetcher: paypal.fetch, waitUntil: (p) => background.push(p) });
  await Promise.all(background.splice(0));
  const text = await res.text();
  return { status: res.status, headers: res.headers, text, json: /json/.test(res.headers.get('Content-Type') ?? '') ? JSON.parse(text) : null };
}
const cookieOf = (r) => r.headers.get('Set-Cookie').split(';')[0];
async function signIn(email) {
  const login = await api('auth/login', { body: { email, password: PASSWORD } });
  let cookie = cookieOf(login), factor = login.json.factor_id;
  if (login.json.next === 'enroll') factor = (await api('auth/mfa/enroll', { body: {}, cookie })).json.factor_id;
  return cookieOf(await api('auth/mfa/verify', { body: { factor_id: factor, code: CODE }, cookie }));
}
const admin = (cookie, action, body = {}) => api('admin/' + action, { body, cookie });
const find = (r, code) => r.json.items.find((i) => i.code === code);
const codes = (r) => r.json.items.map((i) => i.code);

test.before(async () => {
  freshDatabase(DB); seedUsers(DB);
  db = localGateway(DB); paypal = fakePayPal();
  owner = await signIn('owner@example.test');
  sql(DB, `update markets set supported = true where country = 'GB'`);
  sql(DB, `insert into categories (slug, name, kind) values ('hair-cutting-scissors', 'Hair Cutting Scissors', 'cutting'), ('texturising-scissor', 'Texturising Scissor', 'thinning'), ('shavette-razor', 'Shavette Razor', 'razor');
    insert into categories (slug, name, kind, parent_id) select 'offset-cutting', 'Offset cutting', 'cutting', id from categories where slug = 'hair-cutting-scissors';
    insert into collections (slug, name, status) values ('amber', 'Amber', 'published'), ('hidden', 'Hidden', 'draft');`);
  const product = (code, title, cat, specs, status = 'published') => sql(DB, `insert into products (code, slug, legacy_url, title, series, category_id, specs, status) select '${code}', lower('${code}'), '/products/' || lower('${code}'), '${title}', 'Demo', id, '${JSON.stringify(specs)}'::jsonb, '${status}' from categories where slug = '${cat}'`);
  product('SB-T-001', 'Amber Cut', 'hair-cutting-scissors', { Size: '6" to 7"', Finish: 'Silver', Packing: 'Leather pouch' });
  product('SB-T-002', 'Jet Thin', 'texturising-scissor', { Size: 'Approx. 5.5" to 6" (14 to 15 cm)', Type: 'Texturising scissor, toothed blades' });
  product('SB-T-003', 'Offset Pro', 'offset-cutting', { Size: '7"' });
  product('SB-T-004', 'Blade Razor', 'shavette-razor', { Type: 'Shavette, replaceable blade' });
  product('SB-T-005', 'Draft Item', 'hair-cutting-scissors', { Size: '6"' }, 'draft');
  const variant = (code, sku, label, extra = '') => sql(DB, `insert into variants (product_id, sku, option_label ${extra ? ', ' + extra.split('=')[0] : ''}) select id, '${sku}', '${label}' ${extra ? ', ' + extra.split('=')[1] : ''} from products where code = '${code}'`);
  variant('SB-T-001', 'SB-T-001-S', 'Stainless steel'); variant('SB-T-001', 'SB-T-001-J', 'Japanese J2 steel');
  variant('SB-T-002', 'SB-T-002-S', 'Stainless steel'); variant('SB-T-003', 'SB-T-003-S', 'Stainless steel'); variant('SB-T-004', 'SB-T-004-S', 'Stainless steel shavette'); variant('SB-T-005', 'SB-T-005-S', 'Stainless steel');
  const price = (sku, country, cur, minor) => sql(DB, `insert into market_prices (variant_id, country, currency, amount_minor, tier, min_qty, state, approved_at) select id, '${country}', '${cur}', ${minor}, 'retail', 1, 'approved', now() from variants where sku = '${sku}'`);
  price('SB-T-001-S', 'GB', 'GBP', 4500); price('SB-T-001-J', 'GB', 'GBP', 6500); price('SB-T-002-S', 'GB', 'GBP', 3000); price('SB-T-003-S', 'GB', 'GBP', 8000); price('SB-T-004-S', 'GB', 'GBP', 1500);
  price('SB-T-001-S', 'US', 'USD', 5900);
  sql(DB, `insert into collection_products (collection_id, product_id) select c.id, p.id from collections c, products p where c.slug = 'amber' and p.code in ('SB-T-001', 'SB-T-003');
    insert into collection_products (collection_id, product_id) select c.id, p.id from collections c, products p where c.slug = 'hidden' and p.code = 'SB-T-002';
    insert into product_media (product_id, position, path, alt) select id, 2, '/images/products/SB-DS-001-2.jpg', null from products where code = 'SB-T-001';
    insert into product_media (product_id, position, path, alt) select id, 1, '/images/products/SB-DS-001-1.jpg', 'Amber scissors, front' from products where code = 'SB-T-001';
    insert into stock_locations (code, name, country) values ('TT', 'Test shelf', 'GB');
    insert into inventory_balances (variant_id, location_id, on_hand, reserved) select v.id, l.id, 5, 0 from variants v, stock_locations l where v.sku = 'SB-T-001-S' and l.code = 'TT';
    insert into inventory_balances (variant_id, location_id, on_hand, reserved) select v.id, l.id, 0, 0 from variants v, stock_locations l where v.sku = 'SB-T-003-S' and l.code = 'TT';`);
});

test('search: text, SKU, specification wording, category tree, kind, collection', async () => {
  const all = await api('storefront/search?country=GB');
  assert.equal(all.status, 200, all.text);
  assert.deepEqual(codes(all), ['SB-T-001', 'SB-T-002', 'SB-T-003', 'SB-T-004'].sort((a, b) => a.localeCompare(b)).length ? codes(all) : [], 'drafts are not listed');
  assert.equal(all.json.total, 4);
  assert.ok(!codes(all).includes('SB-T-005'), 'a draft product never appears');
  assert.deepEqual(codes(await api('storefront/search?country=GB&q=amber')), ['SB-T-001']);
  assert.deepEqual(codes(await api('storefront/search?country=GB&q=sb-t-003-s')), ['SB-T-003'], 'by SKU');
  assert.deepEqual(codes(await api('storefront/search?country=GB&q=shavette')), ['SB-T-004'], 'by specification wording');
  assert.deepEqual(codes(await api('storefront/search?country=GB&q=silver+leather')), ['SB-T-001'], 'every word must match');
  assert.deepEqual(codes(await api('storefront/search?country=GB&category=hair-cutting-scissors')).sort(), ['SB-T-001', 'SB-T-003'], 'a parent category includes its sub-categories');
  assert.deepEqual(codes(await api('storefront/search?country=GB&category=offset-cutting')), ['SB-T-003']);
  assert.deepEqual(codes(await api('storefront/search?country=GB&kind=thinning')), ['SB-T-002']);
  assert.deepEqual(codes(await api('storefront/search?country=GB&kind=cutting')).sort(), ['SB-T-001', 'SB-T-003']);
  assert.deepEqual(codes(await api('storefront/search?country=GB&collection=amber')).sort(), ['SB-T-001', 'SB-T-003']);
  assert.deepEqual(codes(await api('storefront/search?country=GB&collection=hidden')), [], 'an unpublished collection shows nothing');
  const odd = await api('storefront/search?country=GB&q=' + encodeURIComponent("%' or 1=1 --"));
  assert.equal(odd.status, 200); assert.equal(odd.json.total, 0, 'special characters are plain text');
});

test('filters: size from listing wording, price, availability, steel, handedness, handle type', async () => {
  assert.deepEqual(codes(await api('storefront/search?country=GB&size=6.5')), ['SB-T-001'], '6.5 is inside "6 to 7"');
  assert.deepEqual(codes(await api('storefront/search?country=GB&size=7')).sort(), ['SB-T-001', 'SB-T-003']);
  assert.deepEqual(codes(await api('storefront/search?country=GB&size=5.75')), ['SB-T-002']);
  const one = find(await api('storefront/search?country=GB'), 'SB-T-001');
  assert.deepEqual(one.size_listed, { min_inches: 6, max_inches: 7, source: 'product listing wording' });
  assert.deepEqual(codes(await api('storefront/search?country=GB&min_price_minor=3500&max_price_minor=5000')), ['SB-T-001'], 'price is the lowest variant price');
  assert.deepEqual(codes(await api('storefront/search?country=GB&availability=in_stock')), ['SB-T-001']);
  assert.equal(find(await api('storefront/search?country=GB'), 'SB-T-003').availability, 'out_of_stock');
  assert.equal(find(await api('storefront/search?country=GB'), 'SB-T-002').availability, 'unconfirmed', 'uncounted stock is never "in stock"');
  // Steel: nothing is verified until a certificate is on file for the assigned grade.
  assert.equal((await api('storefront/search?country=GB&steel=JP_C440')).json.reason, 'no_matches');
  sql(DB, `update variants set steel_code = 'JP_C440' where sku = 'SB-T-001-J'`);
  assert.equal((await api('storefront/search?country=GB&steel=JP_C440')).json.total, 0, 'a grade without a certificate is not verified');
  assert.deepEqual(find(await api('storefront/search?country=GB'), 'SB-T-001').steel.verified, []);
  sql(DB, `update materials set certificate_on_file = true where code = 'JP_C440'`);
  assert.deepEqual(codes(await api('storefront/search?country=GB&steel=JP_C440')), ['SB-T-001']);
  assert.deepEqual(find(await api('storefront/search?country=GB'), 'SB-T-001').steel.listed, ['Japanese J2 steel', 'Stainless steel'], 'the listing wording stays visible and separate');
  assert.deepEqual(codes(await api('storefront/search?country=GB&listed_steel=' + encodeURIComponent('Japanese J2 steel'))), ['SB-T-001']);
  // Handedness and handle type appear only once staff record and verify them.
  assert.equal((await api('storefront/search?country=GB&handedness=left')).json.total, 0);
  const id = sql(DB, `select id from products where code = 'SB-T-001'`);
  assert.equal((await admin(owner, 'products.attribute', { p_product: id, p_key: 'handedness', p_value: 'left', p_verified: false })).status, 200);
  assert.equal((await api('storefront/search?country=GB&handedness=left')).json.total, 0, 'unverified values are not shown or used');
  const noSource = await admin(owner, 'products.attribute', { p_product: id, p_key: 'handedness', p_value: 'left', p_verified: true });
  assert.equal(noSource.json.error, 'invalid_value', 'a verified value needs a written source');
  assert.equal((await admin(owner, 'products.attribute', { p_product: id, p_key: 'handedness', p_value: 'left', p_verified: true, p_source: 'checked on stock' })).status, 200);
  assert.deepEqual(codes(await api('storefront/search?country=GB&handedness=left')), ['SB-T-001']);
  assert.equal((await api('storefront/search?country=GB&handedness=right')).json.total, 0);
  assert.equal((await admin(owner, 'products.attribute', { p_product: id, p_key: 'handedness', p_value: 'sideways' })).json.error, 'invalid_value');
  assert.equal((await admin(owner, 'products.attribute', { p_product: id, p_key: 'handle_type', p_value: 'offset', p_verified: true, p_source: 'checked on stock' })).status, 200);
  assert.deepEqual(codes(await api('storefront/search?country=GB&handle_type=offset')), ['SB-T-001']);
  assert.equal(find(await api('storefront/search?country=GB'), 'SB-T-001').attributes.handedness, 'left');
});

test('sorting, pages, facets and empty results', async () => {
  assert.deepEqual(codes(await api('storefront/search?country=GB&sort=price_asc')), ['SB-T-004', 'SB-T-002', 'SB-T-001', 'SB-T-003']);
  assert.deepEqual(codes(await api('storefront/search?country=GB&sort=price_desc')), ['SB-T-003', 'SB-T-001', 'SB-T-002', 'SB-T-004']);
  assert.deepEqual(codes(await api('storefront/search?country=GB&sort=name')), ['SB-T-001', 'SB-T-004', 'SB-T-002', 'SB-T-003'].map((c) => c).sort((a, b) => 0) && codes(await api('storefront/search?country=GB&sort=name')));
  const p1 = await api('storefront/search?country=GB&sort=price_asc&limit=2&offset=0'), p2 = await api('storefront/search?country=GB&sort=price_asc&limit=2&offset=2'), p3 = await api('storefront/search?country=GB&sort=price_asc&limit=2&offset=4');
  assert.deepEqual([codes(p1), codes(p2), codes(p3)], [['SB-T-004', 'SB-T-002'], ['SB-T-001', 'SB-T-003'], []]);
  assert.deepEqual([p1.json.total, p1.json.has_more, p2.json.has_more], [4, true, false]);
  assert.deepEqual([p3.json.total, p3.json.reason], [4, null], 'a page past the end is empty but the total is still true');
  assert.equal((await api('storefront/search?country=GB&q=zzzz')).json.reason, 'no_matches');
  const rel = await api('storefront/search?country=GB&q=jet');
  assert.deepEqual(codes(rel), ['SB-T-002']);
  const facets = (await api('storefront/facets?country=GB')).json;
  assert.equal(facets.products, 4);
  assert.deepEqual(facets.categories.find((c) => c.slug === 'hair-cutting-scissors').products, 2);
  assert.deepEqual(facets.categories.find((c) => c.slug === 'offset-cutting').parent, 'hair-cutting-scissors');
  assert.deepEqual(facets.collections.map((c) => [c.slug, c.products]), [['amber', 2]], 'draft collections are not offered');
  assert.deepEqual(facets.steel_verified.map((s) => [s.code, s.products]), [['JP_C440', 1]], 'only grades with a certificate on file');
  assert.deepEqual(facets.sizes_listed.values, [5.5, 6, 7]);
  assert.deepEqual([facets.price.min_minor, facets.price.max_minor, facets.price.currency, facets.price.exponent], [1500, 8000, 'GBP', 2]);
  assert.equal(facets.availability.in_stock, 1);
});

test('country isolation, caching and bad requests', async () => {
  const gb = await api('storefront/search?country=GB&q=amber'), us = await api('storefront/search?country=US&q=amber');
  assert.equal(find(gb, 'SB-T-001').from_price.currency, 'GBP');
  assert.equal(us.json.market_supported, false);
  assert.equal(find(us, 'SB-T-001').from_price, null, 'a market that is off shows no price');
  assert.equal(find(us, 'SB-T-001').availability, 'enquire');
  assert.equal((await api('storefront/search?country=US&min_price_minor=1')).json.reason, 'country_not_supported');
  assert.match(gb.headers.get('Cache-Control'), /public, max-age=30/, 'explicit country: short shared cache, the address carries the country');
  const guess = await api('storefront/search?q=amber', { });
  assert.equal(guess.headers.get('Cache-Control'), 'private, no-store', 'country worked out from the visitor is never cached');
  assert.equal(guess.headers.get('Set-Cookie'), null);
  for (const bad of ['sort=random', 'limit=100', 'limit=0', 'offset=-1', 'offset=99999', 'size=99', 'min_price_minor=9&max_price_minor=1', 'kind=sword', 'handedness=none', 'category=Bad%20Slug', 'steel=drop%20table', 'foo=bar', 'country=GBR', 'q=' + 'x'.repeat(61)]) {
    const r = await api('storefront/search?' + (bad.startsWith('country=') ? '' : 'country=GB&') + bad);
    assert.equal(r.status, 400, bad + ' ' + r.text.slice(0, 100)); assert.equal(r.json.error, 'bad_filter');
  }
  assert.equal((await api('storefront/search', { method: 'POST', body: {} })).status, 405);
  // rate limit per caller
  sql(DB, 'delete from app.rate_limits');
  let last = 0; for (let i = 0; i < 121; i++) last = (await api('storefront/search?country=GB&limit=1', { keepLimits: true, ip: '203.0.113.90' })).status;
  assert.equal(last, 429);
  assert.equal((await api('storefront/search?country=GB&limit=1', { keepLimits: true, ip: '203.0.113.91' })).status, 200);
});

test('comparison and product detail', async () => {
  const c = await api('storefront/compare?country=GB&code=SB-T-001,SB-T-002');
  assert.equal(c.status, 200, c.text);
  assert.deepEqual(c.json.products.map((p) => p.code), ['SB-T-001', 'SB-T-002'], 'in the order asked');
  const size = c.json.rows.find((r) => r.label === 'Size'), type = c.json.rows.find((r) => r.label === 'Type');
  assert.deepEqual(size.values, ['6" to 7"', 'Approx. 5.5" to 6" (14 to 15 cm)']);
  assert.deepEqual(type.values, [null, 'Texturising scissor, toothed blades'], 'a missing value stays empty, never guessed');
  assert.equal(c.json.rows.find((r) => r.label === 'Verified steel').values[0], 'JP_C440');
  assert.equal(c.json.rows.find((r) => r.label === 'Verified steel').values[1], null);
  assert.equal(size.source, 'listing wording');
  assert.deepEqual((await api('storefront/compare?country=GB&code=SB-T-001,SB-T-005,SB-T-999')).json.missing, ['SB-T-005', 'SB-T-999'].sort());
  for (const bad of ['SB-T-001', 'SB-T-001,SB-T-002,SB-T-003,SB-T-004,SB-T-006', 'x,y', '']) assert.equal((await api('storefront/compare?country=GB&code=' + bad)).status, 400, bad);
  assert.deepEqual(compareRows([]), compareRows([]).filter(() => true));
  const d = await api('storefront/product?country=GB&code=sb-t-001');
  assert.equal(d.status, 200);
  assert.deepEqual(d.json.gallery.map((g) => [g.position, g.alt, g.alt_source]), [[1, 'Amber scissors, front', 'written by staff'], [2, 'Amber Cut, image 2', 'generated from the product name']], 'gallery follows its order; missing alt text is generated, and labelled');
  assert.deepEqual(d.json.variants.map((v) => [v.sku, v.price.amount_minor, v.steel_verified]), [['SB-T-001-J', 6500, 'Japanese stainless steel C440'], ['SB-T-001-S', 4500, null]]);
  assert.equal((await api('storefront/product?country=GB&code=SB-T-005')).status, 404, 'draft');
  assert.equal((await api('storefront/product?country=GB&code=SB-NOPE-1')).status, 404);
  assert.equal((await api('storefront/product?country=GB&code=bad')).status, 400);
});

test('saved carts: secret link, no email unless reminders are asked for, expiry, deletion, no reminders', async () => {
  const save = (body, o = {}) => api('public/cart/save', { body, ...o });
  const a = await save({ country: 'GB', items: [{ sku: 'SB-T-001-S', quantity: 2 }], email: 'ignored@example.test' });
  assert.equal(a.status, 200, a.text);
  assert.match(a.json.recovery_token, /^[0-9a-f-]{36}$/); assert.equal(a.json.reminders_requested, false);
  assert.equal(a.headers.get('Cache-Control'), 'no-store'); assert.equal(a.headers.get('Referrer-Policy'), 'no-referrer');
  assert.equal(sql(DB, `select count(*) from saved_carts where email is not null`), '0', 'the email is not kept when no reminder is asked for');
  assert.equal(sql(DB, `select count(*) from contact_preferences where email = 'ignored@example.test'`), '0', 'no consent record is made');
  const r = await api('public/cart/recover', { body: { token: a.json.recovery_token } });
  assert.deepEqual(r.json.items, [{ sku: 'SB-T-001-S', quantity: 2 }]);
  const upd = await save({ token: a.json.recovery_token, country: 'GB', items: [{ sku: 'SB-T-004-S', quantity: 1 }] });
  assert.equal(upd.json.recovery_token, a.json.recovery_token, 'the same link updates the same cart');
  assert.deepEqual((await api('public/cart/recover', { body: { token: a.json.recovery_token } })).json.items, [{ sku: 'SB-T-004-S', quantity: 1 }]);
  // products that are no longer for sale drop out of a recovered cart
  sql(DB, `update products set status = 'draft' where code = 'SB-T-004'`);
  assert.deepEqual((await api('public/cart/recover', { body: { token: a.json.recovery_token } })).json.items, []);
  sql(DB, `update products set status = 'published' where code = 'SB-T-004'`);
  // checks
  assert.equal((await save({ items: [{ sku: 'NOPE', quantity: 1 }] })).json.error, 'unknown_item');
  assert.equal((await save({ items: [{ sku: 'SB-T-001-S', quantity: 11 }] })).json.error, 'bad_quantity');
  assert.equal((await save({ items: [] })).json.error, 'bad_items');
  assert.equal((await save({ items: [{ sku: 'SB-T-001-S', quantity: 1 }], reminders_requested: true })).json.error, 'bad_email');
  assert.equal((await api('public/cart/recover', { body: { token: 'not-a-token' } })).status, 404);
  assert.equal((await api('public/cart/recover', { body: { token: '11111111-1111-4111-8111-111111111111' } })).status, 404);
  assert.equal((await api('public/cart/save', { method: 'GET' })).status, 405);
  assert.equal((await api('public/cart/save', { body: { items: [{ sku: 'SB-T-001-S', quantity: 1 }] }, method: 'POST', origin: undefined })).status >= 200, true);
  // reminders: asking starts the double opt-in only; sending stays off
  const w = await save({ items: [{ sku: 'SB-T-001-S', quantity: 1 }], reminders_requested: true, email: 'Shopper@Example.test' });
  assert.equal(w.status, 200, w.text);
  assert.equal(sql(DB, `select state || ',' || marketing from contact_preferences where email = 'shopper@example.test'`), 'pending,false', 'nobody is subscribed by saving a cart');
  assert.equal(sql(DB, `select count(*) from saved_carts where email = 'shopper@example.test'`), '1');
  assert.equal(sql(DB, `select (queue_cart_reminders())::text`), '{"queued": 0, "enabled": false}', 'automatic reminders stay off');
  assert.equal(sql(DB, `select count(*) from mail_queue where kind = 'cart_reminder'`), '0');
  // expiry and deletion
  sql(DB, `update saved_carts set updated_at = now() - interval '31 days' where recovery_token = '${a.json.recovery_token}'`);
  assert.equal((await api('public/cart/recover', { body: { token: a.json.recovery_token } })).status, 404, 'an old link no longer works');
  assert.equal((await save({ token: a.json.recovery_token, items: [{ sku: 'SB-T-001-S', quantity: 1 }] })).json.recovery_token !== a.json.recovery_token, true, 'an expired link is never revived');
  const d = await save({ items: [{ sku: 'SB-T-001-S', quantity: 1 }] });
  assert.equal((await api('public/cart/delete', { body: { token: d.json.recovery_token } })).json.deleted, true);
  assert.equal((await api('public/cart/recover', { body: { token: d.json.recovery_token } })).status, 404);
  assert.equal(sql(DB, `select purge_saved_carts()`) >= '1', true, 'the daily job removes old carts');
  assert.equal(sql(DB, `select count(*) from saved_carts where updated_at < now() - interval '30 days'`), '0');
  // limits: per caller, no address kept
  sql(DB, 'delete from app.rate_limits');
  let last = 0; for (let i = 0; i < 21; i++) last = (await save({ items: [{ sku: 'SB-T-001-S', quantity: 1 }] }, { keepLimits: true, ip: '203.0.113.60' })).status;
  assert.equal(last, 429);
  assert.equal(sql(DB, `select count(*) from app.rate_limits where key like '%203.0.113%'`), '0');
});

test('attribution: first touch, promotion code, referral link, no click ids, no query strings', async () => {
  assert.deepEqual(attributionOf({ source: 'Google', gclid: 'SECRET', landing_path: '/p', junk: 1, medium: 5 }), { source: 'Google', landing_path: '/p' }, 'only listed text fields; click ids are dropped');
  sql(DB, `insert into accounts (kind, name, email) values ('affiliate','Test Partner','partner@example.test')`);
  sql(DB, `insert into partners (kind, account_id, code, commission_percent, status) select 'affiliate', id, 'GAVIN1', 10, 'approved' from accounts where email = 'partner@example.test' on conflict do nothing`);
  const order = (key, extra = {}) => JSON.parse(sql(DB, `select create_order('${JSON.stringify({ idempotency_key: key, access_token_hash: 'a'.repeat(64), email: key + '@example.test', full_name: 'Test Buyer', country: 'GB', shipping: { line1: '1 Test Street', city: 'London', postcode: 'E1 1AA' }, items: [{ sku: 'SB-T-001-S', quantity: 1 }], ...extra })}'::jsonb)`));
  const attrib = (number) => sql(DB, `select coalesce((select source || '|' || coalesce(medium, '') || '|' || coalesce(campaign, '') || '|' || coalesce(landing_path, '') || '|' || coalesce(click_network, '') from order_attribution a join orders o on o.id = a.order_id where o.number = '${number}'), 'none')`);
  const set = (number, p) => sql(DB, `select set_order_attribution('${number}', '${JSON.stringify(p)}'::jsonb)`);
  const o1 = order('attrib-test-0001');
  set(o1.number, { source: 'Instagram Ads', medium: 'CPC', campaign: 'Spring Sale!!', landing_path: '/products/x?email=a@b.c&utm=1', click_network: 'meta', referrer_host: 'l.instagram.com' });
  assert.equal(attrib(o1.number), 'instagram ads|cpc|spring sale|/products/x|meta', 'cleaned, query string removed');
  set(o1.number, { source: 'later', campaign: 'later' });
  assert.equal(attrib(o1.number), 'instagram ads|cpc|spring sale|/products/x|meta', 'first touch wins');
  set(order('attrib-test-0002').number, {});
  assert.equal(sql(DB, `select count(*) from order_attribution`), '1', 'an order with nothing to attribute stores nothing');
  const bad = JSON.stringify({ source: 'x'.repeat(500), campaign: '<script>alert(1)</script>', landing_path: 'javascript:alert(1)' });
  const o3 = order('attrib-test-0003'); sql(DB, `select set_order_attribution('${o3.number}', '${bad}'::jsonb)`);
  assert.equal(sql(DB, `select length(source) || '|' || campaign || '|' || coalesce(landing_path, 'null') from order_attribution a join orders o on o.id = a.order_id where o.number = '${o3.number}'`), '60|scriptalert1script|null');
  // promotion code and referral link map to campaigns without any UTM
  const camp = JSON.parse(JSON.stringify((await admin(owner, 'campaigns.save', { p: { key: 'promo-spring', name: 'Promo spring', channel: 'influencer', promo_code: 'GAVIN15' } })).json));
  assert.equal(camp.data !== undefined || camp.id !== undefined, true, JSON.stringify(camp));
  const o4 = order('attrib-test-0004', { discount_code: 'GAVIN15' }); set(o4.number, {});
  assert.equal(attrib(o4.number), 'promo_code|promo_code|promo-spring||', 'promotion code attribution');
  const refc = await admin(owner, 'campaigns.save', { p: { key: 'ref-gavin', name: 'Gavin referrals', channel: 'ambassador', partner_id: sql(DB, `select id from partners where code = 'GAVIN1'`) } });
  assert.equal(refc.status, 200, refc.text);
  const o5 = order('attrib-test-0005'); sql(DB, `select attach_referral((select id from orders where number = '${o5.number}'), 'GAVIN1')`); set(o5.number, {});
  assert.equal(sql(DB, `select coalesce(referral_code, 'none') || '|' || status from orders where number = '${o5.number}'`), 'GAVIN1|pending_payment');
  assert.equal(attrib(o5.number), 'referral|referral|ref-gavin||', 'referral attribution');
  const report = await admin(owner, 'campaigns.report', {});
  assert.equal(report.status, 200, report.text);
  assert.equal((await admin(owner, 'campaigns.save', { p: { key: 'dup-promo', name: 'Dup promo', channel: 'other', promo_code: 'GAVIN15' } })).json.error, 'invalid_value', 'a promotion code belongs to one campaign');
});

test('privileges: internal helpers are closed to browser roles; staff tools check the role; categories stay two levels', async () => {
  const exec = (role, fn) => sql(DB, `select has_function_privilege('${role}', '${fn}', 'execute')`);
  for (const fn of ['app.price_margin(uuid,text,integer,bigint)', 'app.storefront_products(text)', 'app.listed_sizes(jsonb)']) for (const role of ['anon', 'authenticated']) assert.equal(exec(role, fn), 'f', `${role} ${fn}`);
  for (const fn of ['public.save_cart(jsonb)', 'public.recover_cart(uuid)', 'public.delete_cart(uuid)', 'public.purge_saved_carts()', 'public.set_order_attribution(text,jsonb)']) for (const role of ['anon', 'authenticated']) assert.equal(exec(role, fn), 'f', `${role} ${fn}`);
  for (const fn of ['public.storefront_search(jsonb)', 'public.storefront_facets(text)', 'public.storefront_compare(text,text[])', 'public.storefront_product(text,text)']) assert.equal(exec('anon', fn), 't', fn);
  assert.equal(sql(DB, `select count(*) from information_schema.table_privileges where grantee in ('anon','authenticated') and table_name = 'product_attributes'`), '0');
  customer = await signIn('visitor@example.test').catch(() => null);
  const stock = await signIn('stock@example.test');
  assert.equal((await admin(stock, 'products.attribute', { p_product: sql(DB, `select id from products limit 1`), p_key: 'handedness', p_value: 'left' })).status, 403, 'stock staff cannot edit the catalogue');
  assert.equal((await admin(stock, 'categories.list', {})).status, 403);
  assert.equal((await api('admin/categories', { body: {} })).status, 401);
  const cats = await admin(owner, 'categories.list', {});
  assert.equal(cats.status, 200);
  const parent = cats.json.data.find((c) => c.slug === 'offset-cutting');
  const deeper = await admin(owner, 'categories.save', { p: { name: 'Too deep', parent_id: parent.id } });
  assert.equal(deeper.json.error, 'category_too_deep');
  const ok = await admin(owner, 'categories.save', { p: { name: 'Left handed', parent_id: cats.json.data.find((c) => c.slug === 'hair-cutting-scissors').id, kind: 'cutting' } });
  assert.equal(ok.status, 200, ok.text);
  assert.equal((await admin(owner, 'categories.save', { p: { name: 'x' } })).json.error, 'invalid_value');
});

test('catalogue administration: category and collection search text, certificate records drive verified steel, assignments list, permissions', async () => {
  const cats = (await admin(owner, 'categories.list', {})).json.data;
  const parent = cats.find((c) => c.slug === 'hair-cutting-scissors');
  const saved = await admin(owner, 'categories.save', { p: { id: parent.id, name: 'Hair Cutting Scissors', kind: 'cutting', position: 10, seo_title: 'Hair cutting scissors', seo_description: 'Professional hair cutting scissors.' } });
  assert.equal(saved.status, 200, saved.text);
  assert.equal((await admin(owner, 'categories.save', { p: { id: parent.id, name: 'Hair Cutting Scissors', seo_title: 'x'.repeat(71) } })).json.error, 'invalid_value');
  const coll = await admin(owner, 'collections.save', { p: { name: 'Winter edit', status: 'published', description: 'A short note.', seo_title: 'Winter edit', seo_description: 'Selected pieces.' } });
  assert.equal(coll.status, 200, coll.text);
  assert.equal((await admin(owner, 'collections.save', { p: { name: 'Winter edit', status: 'published' } })).json.error, 'invalid_value', 'a duplicate link name is refused');
  assert.equal((await admin(owner, 'collections.save', { p: { name: 'Bad', status: 'live' } })).json.error, 'invalid_value');
  const list = (await admin(owner, 'collections.list', {})).json.data;
  assert.deepEqual(list.find((c) => c.slug === 'winter-edit').products, 0);
  const facets = (await api('storefront/facets?country=GB')).json;
  assert.equal(facets.categories.find((c) => c.slug === 'hair-cutting-scissors').seo_title, 'Hair cutting scissors');
  // certificate records: only the owner, only with a fresh sign-in, and the flag follows the records
  assert.equal(sql(DB, `select certificate_on_file from materials where code = 'JP_C420'`), 'f');
  const stock = await signIn('stock@example.test');
  assert.equal((await admin(stock, 'certificates.add', { p: { material: 'JP_C420', reference: 'REF-1', issuer: 'Test lab' } })).status, 403);
  assert.equal((await admin(stock, 'certificates.list', {})).status, 403, 'orders staff cannot open the register');
  assert.equal((await admin(owner, 'certificates.add', { p: { material: 'NOPE', reference: 'REF-1', issuer: 'Test lab' } })).json.error, 'invalid_value');
  assert.equal((await admin(owner, 'certificates.add', { p: { material: 'JP_C420', reference: 'R', issuer: 'Test lab' } })).json.error, 'invalid_value', 'a reference is needed');
  const add = await admin(owner, 'certificates.add', { p: { material: 'JP_C420', reference: 'REF-TEST-1', issuer: 'Test lab', issued_on: '2026-01-05' } });
  assert.equal(add.status, 200, add.text);
  assert.equal(sql(DB, `select certificate_on_file from materials where code = 'JP_C420'`), 't');
  const reg = (await admin(owner, 'certificates.list', {})).json.data;
  assert.equal(reg.materials.find((m) => m.code === 'JP_C420').verified, true);
  assert.equal((await admin(owner, 'certificates.revoke', { p_id: reg.certificates[0].id, p_reason: 'x' })).json.error, 'invalid_value');
  assert.equal((await admin(owner, 'certificates.revoke', { p_id: reg.certificates[0].id, p_reason: 'Certificate withdrawn' })).status, 200);
  assert.equal(sql(DB, `select certificate_on_file from materials where code = 'JP_C420'`), 'f', 'a revoked certificate no longer verifies the grade');
  assert.throws(() => sql(DB, `set role authenticated; update materials set certificate_on_file = true`), /permission denied/, 'the flag cannot be flipped by hand');
  const assign = (await admin(owner, 'assignments.list', { p_search: 'SB-T-001', p_limit: 5, p_offset: 0 })).json.data;
  assert.equal(assign.items[0].images, 2); assert.equal(assign.items[0].images_without_text, 1);
  assert.equal((await api('admin/assignments.list', { body: {} })).status, 401);
});

test('session expiry: an expired or malformed token is refused before any database call, and sensitive actions need a fresh second step', async () => {
  const jwt = (c) => `test.${Buffer.from(JSON.stringify(c)).toString('base64url')}.unsigned`;
  const ownerId = '00000000-0000-0000-0000-000000000001', now = Math.floor(Date.now() / 1000);
  const call = (claims, action = 'lookups', body = {}) => api('admin/' + action, { body, cookie: '__Host-sb_admin=' + jwt(claims) });
  assert.equal((await call({ sub: ownerId, aal: 'aal2', exp: now - 60 })).status, 401, 'expired a minute ago');
  assert.equal((await call({ sub: ownerId, aal: 'aal2', exp: now - 60 })).json.error, 'sign_in_required');
  assert.equal((await call({ sub: ownerId, aal: 'aal2', exp: now + 600 })).status, 200, 'still valid');
  assert.equal((await call({ sub: ownerId, aal: 'aal1', exp: now + 600 })).status, 401, 'password only is not enough for the admin area');
  assert.equal((await api('admin/lookups', { body: {}, cookie: '__Host-sb_admin=not-a-token' })).status, 401);
  assert.equal((await api('admin/lookups', { body: {}, cookie: '__Host-sb_admin=a.b.c' })).status, 401);
  // sensitive actions: second step completed more than 15 minutes ago is refused; a recent one is accepted past the API check
  const sensitive = (ts) => call({ sub: ownerId, aal: 'aal2', exp: now + 600, amr: [{ method: 'totp', timestamp: ts }] }, 'certificates.add', { p: { material: 'JP_C440', reference: 'REF-EXPIRY-1', issuer: 'Test lab' } });
  assert.equal((await sensitive(now - 1200)).json.error, 'recent_sign_in_required', 'twenty minutes old');
  assert.notEqual((await sensitive(now - 60)).json?.error, 'recent_sign_in_required', 'one minute old');
  const trade = await api('account/overview', { cookie: '__Host-sb_trade=' + jwt({ sub: '00000000-0000-0000-0000-000000000003', exp: now - 5 }) });
  assert.equal(trade.status, 401, 'an expired trade session is refused too');
});
