import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { onRequest as middleware } from '../../../functions/_middleware.js';
import { countryProduct } from '../../src/country-route.js';
import { mediaResponse } from '../../src/media-proxy.js';
import { handle } from '../../src/api/router.js';
import { dispatchOutbox } from '../../src/notifications.js';
import { linkToken } from '../../src/tracking.js';
import { freshDatabase, seedUsers, sql, localGateway, fakePayPal, testEnv, PASSWORD, CODE } from '../support/local.mjs';

const DB = 'sb_api';
const ORIGIN = 'https://preview.test';
let db, paypal, background = [];

async function api(path, { body, method = body ? 'POST' : 'GET', cookie, origin = ORIGIN, env = testEnv, headers = {}, cf, keepLimits = false } = {}) {
  const h = { ...headers };
  // Each ordinary test call starts with fresh request limits; the limit test keeps them.
  if (!keepLimits) sql(DB, 'delete from app.rate_limits');
  if (body) h['Content-Type'] = 'application/json';
  if (method !== 'GET' && origin) h.Origin = origin;
  if (cookie) h.Cookie = cookie;
  const request = new Request(ORIGIN + '/api/v1/' + path, { method, headers: h, body: body ? JSON.stringify(body) : undefined });
  if (cf) Object.defineProperty(request, 'cf', { value: cf });
  const res = await handle(request, env, { db, fetcher: paypal.fetch, waitUntil: (p) => background.push(p) });
  await Promise.all(background.splice(0));
  const text = await res.text();
  return { status: res.status, headers: res.headers, text, json: /json/.test(res.headers.get('Content-Type') ?? '') ? JSON.parse(text) : null };
}
const cookieOf = (r) => r.headers.get('Set-Cookie').split(';')[0];
async function signIn(email) {
  const login = await api('auth/login', { body: { email, password: PASSWORD } });
  assert.equal(login.status, 200, login.text);
  let cookie = cookieOf(login), factor = login.json.factor_id;
  if (login.json.next === 'enroll') factor = (await api('auth/mfa/enroll', { body: {}, cookie })).json.factor_id;
  const verify = await api('auth/mfa/verify', { body: { factor_id: factor, code: CODE }, cookie });
  assert.equal(verify.status, 200, verify.text);
  return cookieOf(verify);
}
const admin = async (cookie, action, body = {}) => api('admin/' + action, { body, cookie });
const ok = async (cookie, action, body) => { const r = await admin(cookie, action, body); assert.equal(r.status, 200, action + ' ' + r.text); return r.json.data ?? r.json; };

let owner, stockStaff, variantA, variantB, location;
const address = { line1: '1 Test Street', city: 'London', postcode: 'E1 1AA' };
let key = 0;
const checkout = (extra = {}) => ({ idempotency_key: `test-key-${String(++key).padStart(10, '0')}`, country: 'GB', email: 'buyer@example.test', full_name: 'Test Buyer', shipping: address, items: [{ sku: 'SB-TEST-001-A', quantity: 2 }], ...extra });
const orderRow = (number, col = 'status') => sql(DB, `select ${col} from orders where number = '${number}'`);
const outbox = (number) => sql(DB, `select coalesce(string_agg(n.kind || ':' || n.status, ',' order by n.id), '') from notification_outbox n join orders o on o.id = n.order_id where o.number = '${number}'`);

test.before(async () => {
  freshDatabase(DB); seedUsers(DB);
  db = localGateway(DB); paypal = fakePayPal();
});

test('admin sign-in needs a staff account, the right password and a second factor', async () => {
  assert.equal((await api('auth/login', { body: { email: 'owner@example.test', password: 'wrong' } })).status, 401);
  const visitor = await api('auth/login', { body: { email: 'visitor@example.test', password: PASSWORD } });
  assert.equal(visitor.status, 403);
  assert.equal(visitor.headers.get('Set-Cookie'), null);
  assert.equal((await api('auth/login', { body: { email: 'owner@example.test', password: PASSWORD }, origin: 'https://evil.example' })).status, 403);
  assert.equal((await api('admin/overview', { body: {} })).status, 401);

  const first = await api('auth/login', { body: { email: 'owner@example.test', password: PASSWORD } });
  assert.match(first.headers.get('Set-Cookie'), /HttpOnly; Secure; SameSite=Strict/);
  assert.doesNotMatch(first.text, /test\./, 'token must not appear in the response body');
  const half = await api('admin/overview', { body: {}, cookie: cookieOf(first) });
  assert.equal(half.json.error, 'two_factor_required');
  const enrol = await api('auth/mfa/enroll', { body: {}, cookie: cookieOf(first) });
  assert.match(enrol.json.qr, /^data:image\/svg\+xml/);
  assert.equal((await api('auth/mfa/verify', { body: { factor_id: enrol.json.factor_id, code: '000000' }, cookie: cookieOf(first) })).status, 401);

  owner = await signIn('owner@example.test');
  stockStaff = await signIn('stock@example.test');
  const again = await api('auth/login', { body: { email: 'owner@example.test', password: PASSWORD } });
  assert.equal(again.json.next, 'verify');
  assert.equal((await api('auth/mfa/enroll', { body: {}, cookie: cookieOf(again) })).status, 409, 'an existing factor cannot be replaced with a password alone');
});

test('roles limit what each staff member can do, and unknown fields are refused', async () => {
  assert.equal((await admin(stockStaff, 'products.save', { p: { code: 'SB-TEST-009', title: 'x' } })).status, 403);
  assert.equal((await admin(stockStaff, 'prices.list', { p_country: 'GB' })).status, 403);
  assert.equal((await admin(stockStaff, 'roles.set', { p_email: 'stock@example.test', p_role: 'admin', p_grant: true })).status, 403);
  assert.equal((await admin(owner, 'overview', { p_extra: 1 })).status, 400);
  assert.equal((await admin(owner, '__proto__', {})).status, 404);
});

test('CSV import previews, rejects bad rows as a whole, then applies', async () => {
  const csv = 'product_code,title,series,category,sku,option_label,steel_review_note\r\nSB-TEST-001,"Test, Scissor",Demo,Scissors,SB-TEST-001-A,Stainless steel,\r\nSB-TEST-001,"Test, Scissor",Demo,Scissors,SB-TEST-001-B,Japanese J2 steel,confirm grade\r\n';
  const preview = await ok(owner, 'import', { kind: 'catalogue', csv });
  assert.deepEqual([preview.applied, preview.created, preview.errors.length], [false, 2, 0]);
  assert.equal(sql(DB, 'select count(*) from products'), '0');
  const bad = await ok(owner, 'import', { kind: 'catalogue', csv: csv + 'SB-TEST-002,,,,SB-TEST-002-A,Stainless steel,\r\n', apply: true });
  assert.deepEqual([bad.applied, bad.errors[0].row], [false, 3]);
  assert.equal(sql(DB, 'select count(*) from products'), '0', 'one bad row means nothing is saved');
  assert.equal((await ok(owner, 'import', { kind: 'catalogue', csv, apply: true })).applied, true);

  const list = await ok(owner, 'products.list', { p_search: 'test' });
  const product = await ok(owner, 'products.get', { p_id: list.items[0].id });
  [variantA, variantB] = product.variants.map((v) => v.id);
  assert.equal(product.variants[1].steel_code, null, 'import never assigns a steel grade');
  assert.equal((await admin(owner, 'variants.save', { p: { id: variantB, steel_code: 'JP_C420' } })).json.error, 'steel_confirmation_required');
  await ok(owner, 'products.save', { p: { id: list.items[0].id, status: 'published', description: 'Synthetic test item' } });
  await ok(owner, 'media.set', { p_product: list.items[0].id, p_media: [{ path: '/images/logo.png', alt: 'Logo' }] });
  assert.equal((await admin(owner, 'media.set', { p_product: list.items[0].id, p_media: [{ path: '/images/../x.png' }] })).status, 409);
  const col = await ok(owner, 'groups.save', { p_kind: 'collection', p: { slug: 'test-set', name: 'Test set' } });
  await ok(owner, 'collections.set', { p_product: list.items[0].id, p_collections: [col] });
});

test('prices by CSV stay drafts until the owner publishes; export is safe for spreadsheets', async () => {
  await ok(owner, 'markets.set', { p_country: 'GB', p_supported: true });
  await ok(owner, 'markets.set', { p_country: 'DE', p_supported: true });
  const csv = 'sku,country,currency,amount\nSB-TEST-001-A,GB,GBP,19.99\nSB-TEST-001-A,DE,EUR,27.50\nSB-TEST-001-B,GB,GBP,39.99\n';
  const wrong = await ok(owner, 'import', { kind: 'prices', csv: 'sku,country,currency,amount\nSB-TEST-001-A,DE,GBP,1.00\n', apply: true });
  assert.match(wrong.errors[0].message, /currency must be EUR/);
  assert.equal((await ok(owner, 'import', { kind: 'prices', csv, apply: true })).applied, true);
  assert.equal((await api('storefront/prices?country=GB&sku=SB-TEST-001-A')).json.items[0].price, null);
  const list = await ok(owner, 'prices.list', { p_country: 'GB' });
  for (const v of list.items) for (const p of v.prices) await ok(owner, 'prices.publish', { p_price: p.id });
  for (const v of (await ok(owner, 'prices.list', { p_country: 'DE' })).items) for (const p of v.prices) await ok(owner, 'prices.publish', { p_price: p.id });

  await ok(owner, 'products.save', { p: { code: 'SB-TEST-003', title: '=HYPERLINK("x")' } });
  const id = (await ok(owner, 'products.list', { p_search: 'SB-TEST-003' })).items[0].id;
  await ok(owner, 'variants.save', { p: { product_id: id, sku: 'SB-TEST-003-A', option_label: 'Stainless steel' } });
  const out = await api('admin/export?kind=catalogue', { cookie: owner });
  assert.match(out.text, /"'=HYPERLINK\(""x""\)"/);
});

test('storefront shows each country its own price and does not cache it', async () => {
  const gb = await api('storefront/prices?sku=SB-TEST-001-A', { cf: { country: 'GB' } });
  const de = await api('storefront/prices?sku=SB-TEST-001-A', { cf: { country: 'DE' } });
  const us = await api('storefront/prices?sku=SB-TEST-001-A', { cf: { country: 'US' } });
  assert.deepEqual([gb.json.items[0].price.amount_minor, de.json.items[0].price.amount_minor, us.json.items[0].price], [1999, 2750, null]);
  assert.match(gb.headers.get('Cache-Control'), /private, no-store/);
  const chosen = await api('storefront/context?country=de', { cf: { country: 'GB' } });
  assert.deepEqual(chosen.json, { country: 'DE', source: 'selected' });
  assert.match(chosen.headers.get('Set-Cookie'), /sb_country=DE/);
  assert.equal(gb.json.items[0].availability, 'out_of_stock');
});

test('stock and pre-order are managed from the admin API', async () => {
  location = await ok(owner, 'locations.save', { p_code: 'uk1', p_name: 'UK test shelf', p_country: 'GB' });
  assert.equal((await ok(stockStaff, 'import', { kind: 'stock', csv: 'sku,location,on_hand\nSB-TEST-001-A,UK1,5\n', apply: true })).applied, true);
  await ok(stockStaff, 'stock.adjust', { p_variant: variantA, p_location: location, p_delta: 1, p_reason: 'count', p_reference: 'recount-1' });
  assert.equal((await ok(stockStaff, 'stock.list', { p_location: location })).items[0].on_hand, 6);
});

let paidNumber, paidPayPal, tracking;
test('checkout ignores browser prices and charges the delivery country price', async () => {
  const body = checkout({ items: [{ sku: 'SB-TEST-001-A', quantity: 2, price: 0.01, unit_amount: 1 }], total_minor: 1, discount_code: 'gavin15' });
  const r = await api('checkout/orders', { body });
  assert.equal(r.status, 200, r.text);
  assert.deepEqual([r.json.currency, r.json.subtotal_minor, r.json.discount_minor, r.json.total_minor], ['GBP', 3998, 600, 3398]);
  const sent = paypal.orders.get(r.json.paypal_order_id).purchase_units[0];
  assert.equal(sent.amount.value, '33.98');
  assert.equal(sent.shipping.address.country_code, 'GB');
  const replay = await api('checkout/orders', { body });
  assert.equal(replay.json.number, r.json.number);
  assert.equal(replay.json.tracking_token, r.json.tracking_token);
  assert.equal(sql(DB, 'select count(*) from orders'), '1', 'a retried checkout makes no second order');
  assert.equal((await api('checkout/orders', { body: { ...body, email: 'other@example.test' } })).json.error, 'idempotency_conflict');
  [paidNumber, paidPayPal, tracking] = [r.json.number, r.json.paypal_order_id, r.json.tracking_token];
});

test('checkout refuses bad SKU, grade wording, quantity, country, code and stock', async () => {
  const cases = [
    [{ items: [{ sku: 'NOPE-1', quantity: 1 }] }, 'unknown_item'],
    [{ items: [{ sku: 'SB-TEST-001-A', quantity: 1, option_label: 'Japanese 440C steel' }] }, 'option_mismatch'],
    [{ items: [{ sku: 'SB-TEST-001-A', quantity: 0 }] }, 'bad_quantity'],
    [{ items: [{ sku: 'SB-TEST-001-A', quantity: 1.5 }] }, 'bad_quantity'],
    [{ country: 'US' }, 'country_not_supported'],
    [{ country: 'DE', discount_code: 'GAVIN15' }, 'bad_discount_code'],
    [{ items: [{ sku: 'SB-TEST-001-A', quantity: 10 }] }, 'insufficient_stock'],
    [{ items: [{ sku: 'SB-TEST-001-A', quantity: 1 }, { sku: 'SB-TEST-001-B', quantity: 1 }] }, 'insufficient_stock'],
    [{ shipping: { line1: '', city: '' } }, 'bad_address']
  ];
  const before = sql(DB, 'select reserved from inventory_balances');
  for (const [extra, error] of cases) assert.equal((await api('checkout/orders', { body: checkout(extra) })).json.error, error, JSON.stringify(extra));
  assert.equal(sql(DB, 'select reserved from inventory_balances'), before, 'a refused basket holds no stock');
});

test('a verified capture makes one paid order, one stock movement and one set of messages', async () => {
  assert.equal(outbox(paidNumber), '');
  assert.equal((await admin(owner, 'orders.fulfil', { p_order: orderRow(paidNumber, 'id'), p_carrier: 'x', p_tracking: 'y' })).json.error, 'order_not_paid');
  const first = await api('checkout/capture', { body: { paypal_order_id: paidPayPal } });
  assert.deepEqual(first.json, { number: paidNumber, status: 'paid' });
  assert.deepEqual((await api('checkout/capture', { body: { paypal_order_id: paidPayPal } })).json, { number: paidNumber, status: 'paid' });
  const event = { id: 'WH-EVENT-1', event_type: 'PAYMENT.CAPTURE.COMPLETED', resource: { id: 'CAP-' + paidPayPal, supplementary_data: { related_ids: { order_id: paidPayPal } }, amount: { value: '0.01', currency_code: 'GBP' } } };
  for (let i = 0; i < 2; i++) assert.equal((await api('payments/paypal/webhook', { body: event, origin: null })).json.result, 'duplicate');
  assert.equal(sql(DB, `select count(*) from stock_movements where reason = 'sale'`), '1');
  assert.equal(sql(DB, 'select on_hand || \'/\' || reserved from inventory_balances'), '4/0');
  assert.equal(outbox(paidNumber), 'customer_confirmation:sent,owner_paid:sent');
  assert.equal(sql(DB, 'select count(*) from payment_events'), '1');
  assert.ok(!paypal.calls.some((c) => c.host === 'api.resend.com'), 'test mode sends no email');
});

test('wrong amount or currency is never confirmed or dispatched', async () => {
  for (const tamper of [{ amount: { currency_code: 'GBP', value: '0.01' } }, { amount: { currency_code: 'USD', value: '19.99' } }]) {
    const r = await api('checkout/orders', { body: checkout({ items: [{ sku: 'SB-TEST-001-A', quantity: 1 }] }) });
    paypal.tamper = tamper;
    const c = await api('checkout/capture', { body: { paypal_order_id: r.json.paypal_order_id } });
    paypal.tamper = null;
    assert.equal(c.status, 202);
    assert.equal(orderRow(r.json.number), 'payment_review');
    assert.equal(outbox(r.json.number), 'owner_alert:sent');
    const id = orderRow(r.json.number, 'id');
    assert.equal((await admin(owner, 'orders.fulfil', { p_order: id, p_carrier: '', p_tracking: '' })).json.error, 'order_not_paid');
    await ok(owner, 'orders.cancel', { p_order: id, p_reason: 'test' });
  }
});

test('forged webhooks and lapsed stock holds are refused', async () => {
  paypal.signatureOk = false;
  assert.equal((await api('payments/paypal/webhook', { body: { id: 'x', event_type: 'PAYMENT.CAPTURE.COMPLETED' }, origin: null })).json.error, 'bad_signature');
  paypal.signatureOk = true;
  const r = await api('checkout/orders', { body: checkout({ items: [{ sku: 'SB-TEST-001-A', quantity: 1 }] }) });
  sql(DB, `update reservations set expires_at = now() - interval '1 minute' where state = 'active'`);
  const c = await api('checkout/capture', { body: { paypal_order_id: r.json.paypal_order_id } });
  assert.equal(c.json.error, 'stock_hold_expired');
  assert.equal(paypal.orders.get(r.json.paypal_order_id).purchase_units[0].payments.captures.length, 0, 'buyer is not charged');
});

test('pre-order sells without stock and keeps stock at zero or above', async () => {
  await ok(owner, 'variants.save', { p: { id: variantB, preorder_enabled: true } });
  const r = await api('checkout/orders', { body: checkout({ items: [{ sku: 'SB-TEST-001-B', quantity: 1 }] }) });
  assert.equal(r.json.has_preorder, true, r.text);
  assert.equal((await api('checkout/capture', { body: { paypal_order_id: r.json.paypal_order_id } })).json.status, 'paid');
});

test('refunds are recorded once and out-of-order events are retried', async () => {
  const refund = (id, capture, value) => ({ id, event_type: 'PAYMENT.CAPTURE.REFUNDED', resource: { id: 'REF-' + id, amount: { value, currency_code: 'GBP' }, links: [{ rel: 'up', href: 'https://api-m.sandbox.paypal.com/v2/payments/captures/' + capture }] } });
  assert.equal((await api('payments/paypal/webhook', { body: refund('E9', 'CAP-UNKNOWN', '1.00'), origin: null })).status, 409);
  for (let i = 0; i < 2; i++) assert.equal((await api('payments/paypal/webhook', { body: refund('E10', 'CAP-' + paidPayPal, '10.00'), origin: null })).status, 200);
  assert.equal(orderRow(paidNumber), 'partially_refunded');
  // A refund in another currency, or with too many decimals for the order's currency, is refused and never recorded.
  const before = sql(DB, `select count(*) from payment_transactions where kind = 'refund'`);
  const wrongCur = refund('E11', 'CAP-' + paidPayPal, '1.00'); wrongCur.resource.amount.currency_code = 'USD';
  assert.equal((await api('payments/paypal/webhook', { body: wrongCur, origin: null })).status, 400);
  assert.equal((await api('payments/paypal/webhook', { body: refund('E12', 'CAP-' + paidPayPal, '1.005'), origin: null })).status, 400);
  assert.equal((await api('payments/paypal/webhook', { body: refund('E13', 'CAP-' + paidPayPal, '1'), origin: null })).status, 200);
  assert.equal(sql(DB, `select count(*) from payment_transactions where kind = 'refund'`), String(Number(before) + 1));
});

test('a failed email is retried, logged and never loses the order', async () => {
  const r = await api('checkout/orders', { body: checkout({ items: [{ sku: 'SB-TEST-001-B', quantity: 1 }] }) });
  const brokenEmail = { ...testEnv, APP_ENV: 'production', PAYPAL_ENV: 'sandbox', NOTIFY_MODE: 'send', RESEND_API_KEY: 'test', NOTIFY_FROM: 'orders@example.test' };
  const failing = async () => new Response('no', { status: 500 });
  sql(DB, `update notification_outbox set status = 'sent' where status <> 'sent'`);
  // Capture without dispatching, then dispatch with a failing email provider.
  await db.asServer('begin_capture', { p_provider_order_id: r.json.paypal_order_id });
  await db.asServer('record_capture', { p_provider_order_id: r.json.paypal_order_id, p_capture_id: 'CAP-EMAIL', p_amount_minor: r.json.total_minor, p_currency: 'GBP', p_status: 'COMPLETED' });
  assert.deepEqual(await dispatchOutbox(db, brokenEmail, failing), { claimed: 2, sent: 0, failed: 2 });
  assert.equal(orderRow(r.json.number), 'paid');
  assert.equal(outbox(r.json.number), 'customer_confirmation:pending,owner_paid:pending');
  assert.equal((await dispatchOutbox(db, brokenEmail, failing)).claimed, 0, 'waits before retrying');
  sql(DB, `update notification_outbox set next_attempt_at = now() where status = 'pending'`);
  const sent = [];
  const working = async (_url, init) => { sent.push(JSON.parse(init.body)); return Response.json({ id: 'ok' }); };
  assert.equal((await dispatchOutbox(db, brokenEmail, working)).sent, 2);
  assert.match(sent.find((m) => m.to[0] === 'buyer@example.test').text, /3 to 5 working days|Pre-order/);
  const detail = await ok(owner, 'orders.get', { p_id: orderRow(r.json.number, 'id') });
  assert.equal(detail.notifications[0].log.length, 2);
  assert.equal(detail.order.email, 'buyer@example.test');
  assert.equal(detail.order.access_token_hash, undefined);
});

test('guest tracking needs the secret token; retry endpoint needs its secret', async () => {
  assert.equal((await api('checkout/track', { body: { number: paidNumber, token: tracking } })).json.number, paidNumber);
  assert.equal((await api('checkout/track', { body: { number: paidNumber, token: 'guess' } })).status, 404);
  // The page for guests (migration 0040): the checkout token and the signed email-link token both work; everything else answers the same 404.
  const good = (await api('checkout/track', { body: { number: paidNumber, token: tracking } })).json;
  assert.deepEqual(Object.keys(good).sort(), ['created_at', 'fulfilled_at', 'has_preorder', 'items', 'number', 'paid_at', 'shipments', 'status']);
  const link = await linkToken(testEnv.ORDER_TOKEN_SECRET, paidNumber);
  assert.equal((await api('checkout/track', { body: { number: paidNumber.toLowerCase(), token: link } })).json.number, paidNumber);
  assert.equal((await api('checkout/track', { body: { number: paidNumber, token: await linkToken(testEnv.ORDER_TOKEN_SECRET, paidNumber, Date.now() - 200 * 86400000) } })).status, 404, 'an expired link is refused like any other wrong code');
  const missing = await api('checkout/track', { body: { number: 'SB-NOPE-1', token: link } });
  const wrong = await api('checkout/track', { body: { number: paidNumber, token: 'f'.repeat(64) } });
  const other = await api('checkout/track', { body: { number: 'SB-NOPE-1', token: tracking } });
  for (const r of [missing, wrong, other]) assert.deepEqual([r.status, r.json.error], [404, 'not_found']);
  assert.equal(JSON.stringify(wrong.json), JSON.stringify(missing.json), 'a real order number and a made-up one look the same');
  assert.equal((await api('checkout/track', { body: { number: paidNumber, token: link.toUpperCase() } })).json.number, paidNumber, 'case of the token does not matter');
  assert.equal((await api('checkout/track', { body: { number: paidNumber } })).status, 404, 'an order number alone shows nothing');
  assert.equal((await api('checkout/track', { body: { number: paidNumber, token: link }, env: { ...testEnv, ORDER_TOKEN_SECRET: 'z'.repeat(40) } })).status, 404, 'a token made with another secret fails');
  assert.equal((await api('internal/outbox', { method: 'POST', origin: null })).status, 401);
  assert.equal((await api('internal/outbox', { method: 'POST', origin: null, headers: { Authorization: 'Bearer ' + testEnv.OUTBOX_CRON_SECRET } })).status, 200);
});

test('revoking one order\'s tracking links ends that order\'s signed links only (migration 0041)', async () => {
  const S = testEnv.ORDER_TOKEN_SECRET, num = paidNumber, id = orderRow(num, 'id');
  const other = orderRow(num, 'id') && sql(DB, `select number from orders where number <> '${num}' order by number limit 1`);
  assert.ok(other, 'a second order exists');
  const look = async (number, token) => (await api('checkout/track', { body: { number, token } })).status;
  const v1 = await linkToken(S, num), v2_0 = await linkToken(S, num, Date.now(), 0), otherV1 = await linkToken(S, other), otherV2 = await linkToken(S, other, Date.now(), 0);
  assert.match(v2_0, /^v2\.\d{10}\.0\.[a-f0-9]{64}$/);
  for (const t of [v1, v2_0]) assert.equal(await look(num, t), 200, 'both link versions work while the counter is 0');
  assert.equal(await look(num, await linkToken(S, num, Date.now(), 1)), 404, 'a link for a counter the order has not reached is refused');
  // Staff authorisation: a written reason is required; the answer for an unknown order is the same refusal as any other.
  assert.equal((await admin(owner, 'orders.revoketracking', { p_order: id, p_reason: 'x' })).json.error, 'reason_required');
  assert.equal((await admin(owner, 'orders.revoketracking', { p_order: '00000000-0000-0000-0000-00000000dead', p_reason: 'link shared by mistake' })).status, 404);
  assert.equal(await look(num, v1), 200, 'a refused request changes nothing');
  assert.equal(await ok(owner, 'orders.revoketracking', { p_order: id, p_reason: 'link shared by mistake' }), 1);
  const text = (n, t) => api('checkout/track', { body: { number: n, token: t } });
  const old1 = await text(num, v1), old2 = await text(num, v2_0), wrong = await text(num, 'f'.repeat(64));
  for (const r of [old1, old2]) { assert.equal(r.status, 404); assert.equal(r.text, wrong.text, 'a revoked link looks exactly like a wrong one'); }
  const fresh = await linkToken(S, num, Date.now(), 1);
  assert.equal(await look(num, fresh), 200, 'a new link carries the new counter');
  assert.equal(await look(num, tracking), 200, 'the checkout token is a different proof and is not affected');
  assert.equal((await api('checkout/track', { body: { number: num, token: tracking }, env: { ...testEnv, ORDER_TOKEN_SECRET: 'z'.repeat(40) } })).status, 200, 'rotating the signing secret does not end an issued checkout token: the database keeps only its SHA-256');
  assert.equal((await api('checkout/track', { body: { number: num, token: await linkToken(S, num, Date.now(), 1) }, env: { ...testEnv, ORDER_TOKEN_SECRET: 'z'.repeat(40) } })).status, 404, 'but it ends every signed link');
  assert.equal(await look(other, otherV1), 200, 'another order\'s v1 link still works');
  assert.equal(await look(other, otherV2), 200, 'another order\'s v2 link still works');
  assert.equal(await look(num, await linkToken('z'.repeat(40), num, Date.now(), 1)), 404, 'forged with another secret');
  assert.equal(await look(num, await linkToken(S, num, Date.now() - 200 * 86400000, 1)), 404, 'expired');
  assert.equal(sql(DB, `select count(*) from audit_events where action = 'tracking_links_revoked' and entity_id = '${id}' and detail ->> 'new_epoch' = '1' and detail ->> 'reason' = 'link shared by mistake' and actor is not null`), '1', 'the revocation is audited');
  assert.equal(await ok(owner, 'orders.revoketracking', { p_order: id, p_reason: 'second revocation' }), 2);
  assert.equal(await look(num, fresh), 404, 'each revocation ends the previous generation of links');
  assert.equal(await look(num, await linkToken(S, num, Date.now(), 2)), 200);
});

test('unsafe settings switch the API off; live PayPal is impossible outside the shop', async () => {
  assert.equal((await api('storefront/context', { env: { ...testEnv, PAYPAL_ENV: 'live' } })).status, 503);
  const live = { ...testEnv, APP_ENV: 'production', PAYPAL_ENV: 'live' };
  assert.equal((await api('checkout/orders', { body: checkout(), env: live })).json.error, 'payments_not_configured');
});

test('activity log records who changed what and is owner/admin only', async () => {
  const log = await ok(owner, 'audit', { p_limit: 200 });
  assert.ok(log.some((e) => e.entity === 'market_prices' && e.actor));
  assert.equal((await admin(stockStaff, 'audit', {})).status, 403);
});

test('a declined payment takes no money, confirms nothing and can be tried again', async () => {
  await ok(stockStaff, 'stock.adjust', { p_variant: variantA, p_location: location, p_delta: 3, p_reason: 'count', p_reference: 'recount-2' });
  const r = await api('checkout/orders', { body: checkout({ items: [{ sku: 'SB-TEST-001-A', quantity: 1 }] }) });
  assert.match(r.json.approve_url, /^https:\/\/www\.sandbox\.paypal\.com\/checkoutnow\?token=PPORDER/);
  const sent = paypal.calls.filter((c) => c.path === '/v2/checkout/orders').at(-1).body.application_context;
  assert.equal(sent.return_url, ORIGIN + '/cart?paypal=return');
  paypal.decline = true;
  const declined = await api('checkout/capture', { body: { paypal_order_id: r.json.paypal_order_id } });
  paypal.decline = false;
  assert.equal(declined.status, 402);
  assert.equal(orderRow(r.json.number), 'pending_payment');
  assert.equal(outbox(r.json.number), '');
  assert.equal((await api('checkout/capture', { body: { paypal_order_id: r.json.paypal_order_id } })).json.status, 'paid');
});

test('sign-in, checkout and order lookup are rate limited per caller', async () => {
  sql(DB, 'delete from app.rate_limits');
  const from = (ip) => ({ keepLimits: true, headers: { 'CF-Connecting-IP': ip } });
  const guess = (ip) => api('auth/login', { body: { email: 'nobody@example.test', password: 'x' }, ...from(ip) });
  for (let i = 0; i < 10; i++) assert.equal((await guess('203.0.113.1')).status, 401);
  assert.equal((await guess('203.0.113.1')).status, 429);
  assert.equal((await guess('203.0.113.2')).status, 401, 'another address is not affected');
  for (let i = 0; i < 20; i++) await api('checkout/track', { body: { number: 'x', token: 'y' }, ...from('203.0.113.3') });
  assert.equal((await api('checkout/track', { body: { number: 'x', token: 'y' }, ...from('203.0.113.3') })).status, 429);
  assert.equal(sql(DB, `select count(*) from app.rate_limits where key like '%203.0.113%' or key like '%nobody%'`), '0', 'no address or email is stored');
  // A window that has passed starts again.
  sql(DB, `update app.rate_limits set window_start = now() - interval '1 hour'`);
  assert.equal((await guess('203.0.113.1')).status, 401);
});

test('photographs: only catalogue staff, only real images, server-chosen name', async () => {
  const id = (await ok(owner, 'products.list', { p_search: 'SB-TEST-001' })).items[0].id;
  const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4, 5, 6, 7, 8]);
  const upload = async (cookie, bytes, product = id, origin = ORIGIN) => {
    const res = await handle(new Request(`${ORIGIN}/api/v1/admin/media.upload?product=${product}&alt=Test`, { method: 'POST', headers: { 'Content-Type': 'image/jpeg', Cookie: cookie, Origin: origin }, body: bytes }), testEnv, { db, fetcher: paypal.fetch });
    return { status: res.status, json: await res.json() };
  };
  assert.equal((await upload(stockStaff, jpeg)).status, 403);
  assert.equal((await upload(owner, jpeg, id, 'https://evil.example')).status, 403);
  assert.equal((await upload(owner, Buffer.from('<svg onload=alert(1)>'))).status, 415);
  assert.equal((await upload(owner, Buffer.concat([jpeg, Buffer.alloc(6 * 1024 * 1024)]))).status, 413);
  assert.equal(db.files.size, 0, 'refused uploads store nothing');
  const done = await upload(owner, jpeg);
  assert.equal(done.status, 200, JSON.stringify(done.json));
  assert.match(done.json.path, /^\/media\/SB-TEST-001\/[0-9a-f-]{36}\.jpg$/);
  assert.equal((await ok(owner, 'products.get', { p_id: id })).media.at(-1).path, done.json.path);
  const served = await mediaResponse(new Request(ORIGIN + done.json.path), { SUPABASE_URL: 'https://x.supabase.co' }, async (u) => { assert.match(String(u), /\/object\/public\/product-media\/SB-TEST-001\//); return new Response(jpeg); });
  assert.equal(served.headers.get('Content-Type'), 'image/jpeg');
  assert.equal((await mediaResponse(new Request(ORIGIN + '/media/../secret'), { SUPABASE_URL: 'https://x.supabase.co' })).status, 404);
});

test('country addresses and feeds show that country only, whoever is looking', async () => {
  await ok(owner, 'products.save', { p: { code: 'SB-SC-031', title: 'Slim Black Hair Cutting Scissors', series: 'Precision Line', status: 'published' } });
  const id = (await ok(owner, 'products.list', { p_search: 'SB-SC-031' })).items[0].id;
  await ok(owner, 'variants.save', { p: { product_id: id, sku: 'SB-SC-031-440C', option_label: 'Japanese 440C steel' } });
  await ok(owner, 'media.set', { p_product: id, p_media: [{ path: '/images/products/SB-SC-031-1.jpg' }] });
  await ok(owner, 'import', { kind: 'prices', csv: 'sku,country,currency,amount\nSB-SC-031-440C,DE,EUR,54.00\n', apply: true });
  for (const v of (await ok(owner, 'prices.list', { p_country: 'DE', p_search: 'SB-SC-031' })).items) for (const p of v.prices) await ok(owner, 'prices.publish', { p_price: p.id });

  const page = async (path) => new Response(await readFile(new URL('../../..' + path + '.html', import.meta.url)), { headers: { 'Content-Type': 'text/html' } });
  const get = (path, country) => { const q = new Request(ORIGIN + path); Object.defineProperty(q, 'cf', { value: { country } }); return countryProduct(q, testEnv, page, db); };
  const de = await (await get('/de/products/sb-sc-031', 'US')).text();
  assert.equal(de, await (await get('/de/products/sb-sc-031', 'GB')).text(), 'the visitor location changes nothing');
  assert.match(de, /<b>€54\.00<\/b>/);
  assert.ok(!de.includes('£39.99') && !de.includes('39.99'), 'no pound price left anywhere on the page');
  assert.match(de, /<link rel="canonical" href="https:\/\/splendidbeauty\.co\.uk\/de\/products\/sb-sc-031">/);
  assert.match(de, /hreflang="en-DE"/);
  assert.match(de, /8 to 10 days/);
  assert.ok(!de.includes('"../') && !de.includes('4 to 5 working days') && !de.includes('14-day'));
  const data = JSON.parse(/<script type="application\/ld\+json">(\{[^<]*"Product"[^<]*)<\/script>/.exec(de)[1]);
  assert.deepEqual([data.offers.price, data.offers.priceCurrency, data.offers.availability], ['54.00', 'EUR', 'https://schema.org/OutOfStock']);
  assert.equal((await get('/gb/products/sb-sc-031', 'DE')).status, 301);
  assert.equal((await get('/zz/products/sb-sc-031', 'GB')).status, 404);
  assert.equal((await get('/de/products/sb-none-999', 'GB')).status, 404);

  const feed = await api('feeds/merchant.xml?country=DE');
  assert.match(feed.text, /<g:id>SB-SC-031-440C<\/g:id>.*<g:price>54\.00 EUR<\/g:price>/);
  assert.match(feed.text, /<link>https:\/\/preview\.test\/de\/products\/sb-sc-031<\/link>/);
  assert.ok(!feed.text.includes('GBP'));
  assert.equal((await api('feeds/merchant.xml?country=US')).status, 404);
  const cat = await api('storefront/catalogue?country=DE&code=sb-sc-031');
  assert.equal(cat.json.products[0].variants[0].price.amount_minor, 5400);
});

test('landing page, structured data, feed and checkout agree on the price, per country', async () => {
  await ok(owner, 'import', { kind: 'prices', csv: 'sku,country,currency,amount\nSB-SC-031-440C,GB,GBP,44.50\n', apply: true });
  for (const v of (await ok(owner, 'prices.list', { p_country: 'GB', p_search: 'SB-SC-031' })).items) for (const p of v.prices.filter((x) => x.state === 'draft')) await ok(owner, 'prices.publish', { p_price: p.id });
  const variant = (await ok(owner, 'products.get', { p_id: (await ok(owner, 'products.list', { p_search: 'SB-SC-031' })).items[0].id })).variants[0].id;
  const shelf = sql(DB, "select id from stock_locations order by code limit 1");
  await ok(owner, 'stock.adjust', { p_variant: variant, p_location: shelf, p_delta: 5, p_reason: 'count', p_reference: 'consistency test' });
  const html = await readFile(new URL('../../../products/sb-sc-031.html', import.meta.url), 'utf8');
  const serve = async () => new Response(html, { headers: { 'Content-Type': 'text/html' } });

  for (const [country, path, price, currency] of [['GB', '/products/sb-sc-031', '44.50', 'GBP'], ['DE', '/de/products/sb-sc-031', '54.00', 'EUR']]) {
    const page = await (await middleware({ request: new Request(ORIGIN + path), env: testEnv, db, next: serve })).text();
    assert.ok(page.includes(`${currency === 'GBP' ? '£' : '€'}${price}`), country + ' visible price');
    if (country === 'GB') assert.ok(!page.includes('39.99'), 'the old fixed price is gone from the preview page');
    const data = JSON.parse(/<script type="application\/ld\+json">(\{[^<]*"Product"[^<]*)<\/script>/.exec(page)[1]);
    assert.deepEqual([data.offers.price, data.offers.priceCurrency], [price, currency], country + ' structured data');
    const feed = (await api('feeds/merchant.xml?country=' + country)).text;
    const item = feed.split('<item>').find((i) => i.includes('<g:id>SB-SC-031-440C</g:id>'));
    assert.ok(item.includes(`<g:price>${price} ${currency}</g:price>`), country + ' feed price');
    assert.equal(new URL(/<link>([^<]+)<\/link>/.exec(item)[1].replace(/&amp;/g, '&')).pathname, path, country + ' feed address');
    const order = await api('checkout/orders', { body: checkout({ country, items: [{ sku: 'SB-SC-031-440C', quantity: 1 }] }) });
    if (country === 'GB') assert.equal(order.json.total_minor, 4450, order.text);
    else assert.equal(order.json.total_minor, 5400, order.text);
  }
});

test('on preview sites the live payment buttons are replaced; the real shop is untouched', async () => {
  const html = await readFile(new URL('../../../products/sb-sc-031.html', import.meta.url), 'utf8');
  const run = async (url) => (await middleware({ request: new Request(url), env: {}, next: async () => new Response(html, { headers: { 'Content-Type': 'text/html' } }) })).text();
  const preview = await run('https://luxury-redesign-preview.splendidbeauty-website.pages.dev/products/sb-sc-031');
  assert.ok(!/paypal-checkout\.js|cart\.js\?|meta-pixel\.js/.test(preview));
  assert.match(preview, /<script src="\/store\/store\.js" defer><\/script><\/head>/);
  assert.equal(await run('https://splendidbeauty.co.uk/products/sb-sc-031'), html);
  assert.equal((await middleware({ request: new Request('https://splendidbeauty.co.uk/de/products/sb-sc-031'), env: {}, next: async () => new Response('static', { status: 404 }) })).status, 404, 'country pages are off on the shop');
});

test('server secrets: generated in the database, readable by the server key only, used when no variable is set', async () => {
  const { OUTBOX_CRON_SECRET: _a, ORDER_TOKEN_SECRET: _b, ...bare } = testEnv;
  const generated = sql(DB, "select value from server_secrets where name = 'outbox_cron_secret'");
  assert.match(generated, /^[0-9a-f]{64}$/);
  assert.notEqual(generated, sql(DB, "select value from server_secrets where name = 'order_token_secret'"));
  for (const role of ['anon', 'authenticated']) {
    assert.throws(() => sql(DB, `set role ${role}; select public.server_secret('outbox_cron_secret')`), /permission denied/);
    assert.throws(() => sql(DB, `set role ${role}; select * from public.server_secrets`), /permission denied/);
  }
  assert.throws(() => sql(DB, 'set role service_role; select * from public.server_secrets'), /permission denied/);
  const call = (bearer) => handle(new Request(ORIGIN + '/api/v1/internal/outbox', { method: 'POST', headers: bearer ? { Authorization: 'Bearer ' + bearer } : {} }), bare, { db, fetcher: paypal.fetch });
  assert.equal((await call()).status, 401);
  assert.equal((await call('z'.repeat(64))).status, 401);
  assert.equal((await call(generated)).status, 200);
});

test('owner refunds: owner only, fresh sign-in, reason, typed order number, never more than the balance, never twice', async () => {
  // A fresh paid order of its own.
  const order = await api('checkout/orders', { body: checkout({ items: [{ sku: 'SB-TEST-001-A', quantity: 1 }] }) });
  assert.equal(order.status, 200, order.text);
  assert.equal((await api('checkout/capture', { body: { paypal_order_id: order.json.paypal_order_id } })).json.status, 'paid');
  const id = orderRow(order.json.number, 'id'), total = Number(orderRow(order.json.number, 'total_minor'));
  const refund = (extra = {}, who = owner) => admin(who, 'orders.refund', { p_order: id, p_reason: 'Customer returned the item', p_confirm: order.json.number, ...extra });
  const calls = () => paypal.calls.filter((c) => /\/refund$/.test(c.path)).length;
  // Refusals send nothing to PayPal and hold nothing.
  assert.equal((await refund({}, stockStaff)).status, 403);
  assert.equal((await refund({ p_confirm: 'SB-000000' })).json.error, 'confirmation_mismatch');
  assert.equal((await refund({ p_reason: 'short' })).json.error, 'reason_required');
  assert.equal((await refund({ p_amount_minor: total + 1 })).json.error, 'refund_exceeds_balance');
  assert.equal((await refund({ p_amount_minor: 0 })).json.error, 'invalid_value');
  assert.equal((await refund({ p_amount_minor: 1.5 })).json.error, 'invalid_value');
  assert.equal((await refund({ extra: 1 })).json.error, 'unexpected_field');
  assert.equal(calls(), 0);
  // PayPal declines: nothing recorded, the amount is free again.
  paypal.refundMode = 'FAIL';
  assert.equal((await refund({ p_amount_minor: 100 })).json.error, 'refund_failed');
  assert.equal(sql(DB, `select count(*) from payment_transactions where order_id = '${id}' and kind = 'refund'`), '0');
  // Network drops: unknown result keeps the amount held until the owner resolves it.
  paypal.refundMode = 'NETWORK';
  assert.equal((await refund({ p_amount_minor: total })).json.error, 'refund_unconfirmed');
  paypal.refundMode = 'COMPLETED';
  assert.equal((await refund({ p_amount_minor: 1 })).json.error, 'refund_exceeds_balance', 'a held refund counts against the balance');
  const held = (await ok(owner, 'refunds.list', { p_order: id })).find((x) => x.state === 'submitted');
  await ok(owner, 'refunds.resolve', { p_id: held.id, p_note: 'Checked PayPal: no refund was made' });
  // Partial refund, then the remainder; a second attempt at the same money is refused.
  const part = await refund({ p_amount_minor: 1000 });
  assert.equal(part.status, 200, part.text);
  assert.equal(part.json.data.state, 'completed');
  assert.equal(orderRow(order.json.number), 'partially_refunded');
  assert.equal((await refund({ p_amount_minor: total })).json.error, 'refund_exceeds_balance');
  const rest = await refund({});
  assert.equal(rest.status, 200, rest.text);
  assert.equal(rest.json.data.amount_minor, total - 1000);
  assert.equal(orderRow(order.json.number), 'refunded');
  assert.equal((await refund({})).json.error, 'order_not_refundable');
  // The late webhook for a refund we already recorded changes nothing.
  const hook = (rid, value) => ({ id: 'WH-' + rid, event_type: 'PAYMENT.CAPTURE.REFUNDED', resource: { id: rid, amount: { value, currency_code: 'GBP' }, links: [{ rel: 'up', href: 'https://api-m.sandbox.paypal.com/v2/payments/captures/CAP-' + order.json.paypal_order_id }] } });
  const first = [...paypal.refunds.values()].find((x) => x.status === 'COMPLETED');
  assert.equal((await api('payments/paypal/webhook', { body: hook(first.id, first.amount.value), origin: null })).json.result, 'duplicate');
  assert.equal(sql(DB, `select sum(amount_minor) from payment_transactions where order_id = '${id}' and kind = 'refund'`), String(total));
  assert.equal(sql(DB, `select count(*) from refund_requests where order_id = '${id}' and state = 'completed'`), '2');
  assert.ok(Number(sql(DB, `select count(*) from audit_events where entity = 'refund_requests'`)) >= 6, 'every step is in the activity log');
});

test('customer accounts: own orders only, no existence leak, profile, addresses, returns, consent, isolation between customers', async () => {
  const pw = 'customer-password-123';
  const signUp = async (email) => { assert.equal((await api('trade/register', { body: { email, password: pw } })).status, 200); const l = await api('trade/login', { body: { email, password: pw } }); assert.equal(l.status, 200, l.text); return cookieOf(l); };
  const buyer = await signUp('buyer@example.test'), other = await signUp('other-customer@example.test');
  const get = (cookie, path) => api('account/' + path, { cookie });
  const post = (cookie, path, body) => api('account/' + path, { cookie, body });
  assert.equal((await api('account/orders')).status, 401, 'no session');
  assert.equal((await api('account/orders', { cookie: 'x=y' })).status, 401);
  const mine = (await get(buyer, 'orders')).json.items;
  assert.ok(mine.length >= 1 && mine.every((o) => o.status !== 'pending_payment'), 'the buyer sees paid orders, never unpaid baskets');
  assert.deepEqual((await get(other, 'orders')).json.items, []);
  const number = mine.find((o) => ['paid', 'fulfilled', 'partially_refunded'].includes(o.status)).number;
  const detail = (await get(buyer, 'order?number=' + number)).json;
  assert.equal(detail.number, number); assert.ok(detail.items.length >= 1 && 'total_minor' in detail);
  for (const secret of ['access_token_hash', 'request_hash', 'idempotency_key', 'provider_order_id', 'email']) assert.ok(!(secret in detail), secret + ' is not returned');
  const leak = await get(other, 'order?number=' + number);
  assert.equal(leak.status, 404); assert.equal(leak.json.error, 'not_found');
  assert.equal((await get(other, 'order?number=SB-999999')).status, 404, 'same answer for an order that does not exist');
  // Profile and consent
  assert.equal((await post(buyer, 'profile', { full_name: 'Test Buyer', phone: '0123' })).status, 200);
  assert.equal((await get(buyer, 'overview')).json.full_name, 'Test Buyer');
  assert.equal((await get(buyer, 'overview')).json.marketing, false, 'marketing is off until the person turns it on');
  assert.equal((await post(buyer, 'marketing', { marketing: 'yes' })).status, 400);
  assert.equal((await post(buyer, 'marketing', { marketing: true })).status, 200);
  assert.equal(sql(DB, `select marketing from contact_preferences where email = 'buyer@example.test'`), 't');
  assert.equal((await get(other, 'overview')).json.marketing, false, 'one person cannot change another person\'s consent');
  // Addresses
  const addr = { label: 'Home', full_name: 'Test Buyer', line1: '1 Test Street', city: 'London', postcode: 'E1 1AA', country: 'gb', is_default: true };
  const saved = await post(buyer, 'address.save', addr); assert.equal(saved.status, 200, saved.text);
  assert.equal((await post(buyer, 'address.save', { ...addr, country: 'Britain' })).json.error, 'invalid_value');
  assert.equal((await post(buyer, 'address.save', { ...addr, line1: '' })).json.error, 'invalid_value');
  assert.equal((await post(buyer, 'address.save', { ...addr, id: 'not-a-uuid' })).status, 400);
  assert.equal((await get(buyer, 'addresses')).json.items.length, 1);
  assert.deepEqual((await get(other, 'addresses')).json.items, []);
  assert.equal((await post(other, 'address.delete', { id: saved.json.id })).status, 404, 'cannot delete another customer\'s address');
  assert.equal((await post(other, 'address.save', { ...addr, id: saved.json.id })).status, 404, 'cannot overwrite another customer\'s address');
  assert.equal((await get(buyer, 'addresses')).json.items[0].line1, '1 Test Street');
  for (let i = 0; i < 9; i++) await post(buyer, 'address.save', addr);
  assert.equal((await post(buyer, 'address.save', addr)).json.error, 'too_many_addresses');
  assert.equal((await post(buyer, 'address.delete', { id: saved.json.id })).status, 200);
  // Returns and warranty
  assert.equal((await post(other, 'case', { order_number: number, kind: 'return', reason: 'Not mine to return' })).status, 404);
  assert.equal((await post(buyer, 'case', { order_number: number, kind: 'chargeback', reason: 'Invalid kind here' })).status, 409);
  const opened = await post(buyer, 'case', { order_number: number, kind: 'warranty', reason: 'The pivot screw is loose' });
  assert.equal(opened.status, 200, opened.text);
  assert.equal((await get(buyer, 'cases')).json.items.length >= 1, true); assert.deepEqual((await get(other, 'cases')).json.items, []);
  // Cross-site writes are refused
  assert.equal((await api('account/profile', { cookie: buyer, body: { full_name: 'X' }, origin: 'https://evil.example' })).status, 403);
  // Unknown extra fields do not reach the database
  assert.equal((await post(buyer, 'profile', { full_name: 'Test Buyer', user_id: '00000000-0000-0000-0000-000000000001' })).status, 200);
  assert.equal(sql(DB, `select count(*) from profiles where user_id = '00000000-0000-0000-0000-000000000001' and full_name = 'Test Buyer'`), '0');
});

test('finance CSV exports: owner only, valid kinds and dates, safe against spreadsheet formulas, negative amounts stay numbers', async () => {
  const csv = (qs, cookie = owner) => api('admin/finance.csv?' + qs, { cookie });
  await ok(owner, 'expenses.save', { p: { incurred_on: '2026-12-04', category: 'advertising', currency: 'GBP', amount_minor: 1234, supplier: '=HYPERLINK("http://x")', note: 'test' } });
  const ex = await csv('kind=expenses&from=2026-12-01&to=2026-12-31');
  assert.equal(ex.status, 200); assert.match(ex.headers.get('Content-Type'), /text\/csv/); assert.equal(ex.headers.get('Cache-Control'), 'no-store');
  assert.match(ex.text, /12\.34/); assert.ok(!/,=HYPERLINK/.test(ex.text), 'formula text is neutralised'); assert.match(ex.text, /'=HYPERLINK/);
  assert.equal((await csv('kind=expenses', stockStaff)).status, 403);
  assert.equal((await api('admin/finance.csv?kind=expenses')).status, 401);
  assert.equal((await csv('kind=secrets')).status, 400);
  assert.equal((await csv('kind=profit&from=yesterday')).status, 400);
  assert.equal((await csv('kind=profit&group=week')).status, 409);
  const pr = await csv('kind=profit&from=2026-01-01&to=2026-12-31&group=month');
  assert.equal(pr.status, 200); assert.match(pr.text.split('\r\n')[0], /^currency,period,orders,revenue,refunded/);
  assert.equal((await csv('kind=orders&from=2026-01-01&to=2026-12-31')).status, 200);
});

test('review fixes: oversized bodies are refused before reading, one address cannot be signed up to many stock alerts', async () => {
  const big = await handle(new Request(ORIGIN + '/api/v1/public/enquiry', { method: 'POST', headers: { Origin: ORIGIN, 'Content-Type': 'application/json', 'Content-Length': '9999999' }, body: '{}' }), testEnv, { db, fetcher: paypal.fetch, waitUntil: () => {} });
  assert.equal(big.status, 413);
  sql(DB, 'delete from app.rate_limits');
  const sku = sql(DB, `select sku from variants limit 1`);
  let last;
  for (let i = 0; i < 7; i++) last = await api('public/back-in-stock', { body: { email: 'victim@example.test', sku }, keepLimits: true });
  assert.equal(last.status, 429);
  const other = await api('public/back-in-stock', { body: { email: 'someone-else@example.test', sku }, keepLimits: true });
  assert.notEqual(other.status, 429);
});

test('security: uploads are judged by their bytes, need a real product, and are rate limited', async () => {
  const id = (await ok(owner, 'products.list', { p_search: 'SB-TEST-001' })).items[0].id;
  const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4, 5, 6, 7, 8]);
  const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(16)]);
  const put = async (cookie, bytes, { product = id, type = 'image/jpeg', keep = false, ip } = {}) => {
    if (!keep) sql(DB, 'delete from app.rate_limits');
    const headers = { 'Content-Type': type, Origin: ORIGIN, ...(cookie ? { Cookie: cookie } : {}), ...(ip ? { 'CF-Connecting-IP': ip } : {}) };
    const res = await handle(new Request(`${ORIGIN}/api/v1/admin/media.upload?product=${product}&alt=x`, { method: 'POST', headers, body: bytes }), testEnv, { db, fetcher: paypal.fetch });
    return { status: res.status, json: await res.json().catch(() => null) };
  };
  const stored = db.files.size, products = sql(DB, 'select count(*) from products');
  assert.equal((await put(null, jpeg)).status, 401, 'signed out');
  assert.equal((await put(owner, Buffer.from('<html><script>alert(1)</script></html>'), { type: 'image/jpeg' })).status, 415, 'HTML labelled as a JPEG');
  assert.equal((await put(owner, Buffer.from('GIF89a......'), { type: 'image/gif' })).status, 415, 'GIF is not accepted');
  assert.equal((await put(owner, Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>'), { type: 'image/svg+xml' })).status, 415, 'SVG is not accepted');
  assert.equal((await put(owner, Buffer.alloc(0))).status >= 400, true, 'empty body');
  assert.equal((await put(owner, jpeg, { product: 'not-a-uuid' })).status >= 400, true, 'bad product id');
  assert.equal((await put(owner, jpeg, { product: '00000000-0000-0000-0000-000000000000' })).status >= 400, true, 'unknown product');
  assert.equal((await put(owner, jpeg, { product: `${id}'; drop table products; --` })).status >= 400, true, 'injection in the product id');
  assert.equal(db.files.size, stored, 'nothing refused was stored');
  const asPng = await put(owner, png, { type: 'image/jpeg' });
  assert.equal(asPng.status, 200, 'the bytes decide the type, not the header');
  assert.match(asPng.json.path, /\.png$/, 'stored with the extension the bytes prove');
  assert.equal(sql(DB, 'select count(*) from products'), products, 'the product table is intact');
  // Uploads are limited per signed-in member of staff.
  sql(DB, 'delete from app.rate_limits');
  let refused = 0;
  for (let i = 0; i < 70 && !refused; i++) if ((await put(owner, jpeg, { keep: true, ip: '203.0.113.77' })).status === 429) refused = i + 1;
  assert.equal(refused, 61, 'the 61st upload in ten minutes is refused');
  sql(DB, 'delete from app.rate_limits');
});

test('admin session continues quietly with a refresh cookie, and stays bounded', async () => {
  const login = await api('auth/login', { body: { email: 'owner@example.test', password: PASSWORD } });
  const cookies = login.headers.getSetCookie().map((c) => c.split(';')[0]);
  const refresh = cookies.find((c) => c.startsWith('__Host-sb_admin_rt='));
  assert.ok(refresh, 'a refresh cookie is issued at sign-in');
  for (const c of login.headers.getSetCookie()) assert.match(c, /HttpOnly; Secure; SameSite=Strict/);
  const idle = Number(/Max-Age=(\d+)/.exec(login.headers.getSetCookie().find((c) => c.startsWith('__Host-sb_admin_rt=')))[1]);
  assert.ok(idle <= 7200, 'idle limit is two hours at most');
  // Only the refresh cookie remains (the access cookie has expired): a new access token is issued.
  const again = await api('auth/refresh', { body: {}, cookie: refresh });
  assert.equal(again.status, 200, again.text);
  assert.ok(again.headers.getSetCookie().some((c) => c.startsWith('__Host-sb_admin=') && /Max-Age=\d+/.test(c)));
  assert.equal(again.json.aal, 'aal1', 'refresh never raises the two-step level');
  const next = again.headers.getSetCookie().find((c) => c.startsWith('__Host-sb_admin_rt=')).split(';')[0];
  assert.notEqual(next, refresh, 'the refresh token rotates');
  assert.equal((await api('auth/refresh', { body: {}, cookie: refresh })).status, 401, 'an old refresh token is refused');
  // A refreshed sign-in without the second step is still not an admin session.
  const me = await api('auth/me', { cookie: again.headers.getSetCookie()[0].split(';')[0] });
  assert.ok(!me.json?.mfa, 'no two-step level, so no admin access');
  // Refusals: no cookie, wrong origin, past the eight-hour limit, forged token.
  assert.equal((await api('auth/refresh', { body: {} })).status, 401);
  assert.equal((await api('auth/refresh', { body: {}, cookie: next, origin: 'https://evil.example' })).status, 403);
  const stale = '__Host-sb_admin_rt=' + (Math.floor(Date.now() / 1000) - 5) + '.' + next.split('.').slice(1).join('.');
  assert.equal((await api('auth/refresh', { body: {}, cookie: stale })).status, 401, 'past the absolute limit');
  assert.equal((await api('auth/refresh', { body: {}, cookie: '__Host-sb_admin_rt=9999999999.bad token!' })).status, 401);
  assert.match((await api('auth/logout', { body: {}, cookie: next })).headers.getSetCookie().join(' '), /__Host-sb_admin_rt=; .*Max-Age=0/);
});
