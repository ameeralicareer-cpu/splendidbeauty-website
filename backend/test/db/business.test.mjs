// Wholesale, quotations, private label, CRM, partners, warranty, analytics and automation,
// through the real API against a local database. Supabase Auth, email and PayPal are stand-ins.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { handle } from '../../src/api/router.js';
import { freshDatabase, seedUsers, sql, localGateway, fakePayPal, testEnv, PASSWORD, CODE, USERS } from '../support/local.mjs';

const DB = 'sb_business';
const ORIGIN = 'https://preview.test';
const jpeg = readFileSync(new URL('../../../images/products/SB-DS-001-1.jpg', import.meta.url));
let db, paypal, background = [], owner, staff, product;

async function api(path, { body, method = body ? 'POST' : 'GET', cookie, origin = ORIGIN, env = testEnv, keepLimits = false, ip } = {}) {
  if (!keepLimits) sql(DB, 'delete from app.rate_limits');
  const h = ip ? { 'CF-Connecting-IP': ip } : {};
  if (body) h['Content-Type'] = 'application/json';
  if (method !== 'GET' && origin) h.Origin = origin;
  if (cookie) h.Cookie = cookie;
  const res = await handle(new Request(ORIGIN + '/api/v1/' + path, { method, headers: h, body: body ? JSON.stringify(body) : undefined }), env,
    { db, fetcher: paypal.fetch, waitUntil: (p) => background.push(p), loadImage: async () => new Uint8Array(jpeg) });
  await Promise.all(background.splice(0));
  const bytes = Buffer.from(await res.arrayBuffer()), text = bytes.toString('latin1');
  return { status: res.status, headers: res.headers, bytes, text, json: /json/.test(res.headers.get('Content-Type') ?? '') ? JSON.parse(bytes.toString('utf8')) : null };
}
const cookieOf = (r) => r.headers.get('Set-Cookie').split(';')[0];
async function signIn(email) {
  const login = await api('auth/login', { body: { email, password: PASSWORD } });
  let cookie = cookieOf(login), factor = login.json.factor_id;
  if (login.json.next === 'enroll') factor = (await api('auth/mfa/enroll', { body: {}, cookie })).json.factor_id;
  return cookieOf(await api('auth/mfa/verify', { body: { factor_id: factor, code: CODE }, cookie }));
}
const run = (cookie, action, body = {}) => api('admin/' + action, { body, cookie });
const ok = async (cookie, action, body) => { const r = await run(cookie, action, body); assert.equal(r.status, 200, action + ' ' + r.text); return r.json.data; };
const refused = async (cookie, action, body, code) => { const r = await run(cookie, action, body); assert.equal(r.json?.error, code, action + ' ' + r.text); };
const mails = (where = 'true') => sql(DB, `select coalesce(string_agg(kind || ':' || coalesce(to_email, 'owner') || ':' || status, ',' order by id), '') from mail_queue where ${where}`);

async function buyer(email, company) {
  const password = 'a-long-test-password';
  assert.equal((await api('trade/register', { body: { email, password: 'short' } })).json.error, 'weak_password');
  assert.equal((await api('trade/register', { body: { email, password } })).status, 200);
  const login = await api('trade/login', { body: { email, password } });
  assert.match(login.headers.get('Set-Cookie'), /^__Host-sb_trade=.*HttpOnly; Secure; SameSite=Strict/);
  const cookie = cookieOf(login);
  assert.equal((await api('trade/apply', { body: { company, name: 'Test Person', country: 'GB', kind: 'trade' }, cookie })).json.status, 'pending');
  return cookie;
}

test.before(async () => {
  freshDatabase(DB); seedUsers(DB);
  db = localGateway(DB); paypal = fakePayPal();
  owner = await signIn('owner@example.test');
  staff = await signIn('stock@example.test');
  await ok(owner, 'markets.set', { p_country: 'GB', p_supported: true });
  await ok(owner, 'products.save', { p: { code: 'SB-TEST-001', title: 'Test Scissor' } });
  product = (await ok(owner, 'products.list', { p_search: 'SB-TEST-001' })).items[0].id;
  await ok(owner, 'variants.save', { p: { product_id: product, sku: 'SB-TEST-001-A', option_label: 'Stainless steel' } });
  await ok(owner, 'variants.save', { p: { product_id: product, sku: 'SB-TEST-001-B', option_label: 'Japanese steel' } });
  await ok(owner, 'products.save', { p: { id: product, status: 'published' } });
  await ok(owner, 'media.set', { p_product: product, p_media: [{ path: '/images/products/SB-DS-001-1.jpg', alt: 'x' }] });
  const variants = (await ok(owner, 'products.get', { p_id: product })).variants;
  for (const [tier, min, amount] of [['retail', 1, 1999], ['trade', 6, 1500], ['trade', 24, 1200]]) {
    const id = await ok(owner, 'prices.draft', { p_variant: variants.find((v) => v.sku === 'SB-TEST-001-A').id, p_country: 'GB', p_amount: amount, p_tier: tier, p_min_qty: min });
    await ok(owner, 'prices.publish', { p_price: id });
  }
});

test('an enquiry becomes a customer record; cross-site, spam and floods are stopped', async () => {
  const enquiry = { kind: 'oem', name: 'Pat Example', company: 'Example Salon Supplies', email: 'Pat@Example.test', country: 'gb', message: 'Branded scissors please', consent_marketing: true,
    details: { instrument: 'Thinning scissor', finish: 'Matt black', secret_field: 'ignored' }, items: [{ sku: 'SB-TEST-001-A', quantity: 30, unit_minor: 1 }] };
  assert.equal((await api('public/enquiry', { body: enquiry, origin: 'https://evil.example' })).status, 403);
  assert.deepEqual((await api('public/enquiry', { body: { ...enquiry, website_url: 'spam' } })).json, { ok: true });
  assert.equal(sql(DB, 'select count(*) from enquiries'), '0');
  const sent = await api('public/enquiry', { body: enquiry });
  assert.match(sent.json.number, /^SBE-\d+$/, sent.text);
  assert.equal(sql(DB, "select kind || '|' || email || '|' || country from accounts"), 'private_label|pat@example.test|GB');
  assert.equal(sql(DB, "select details ? 'secret_field', items::text like '%unit_minor%' from enquiries"), 'f|f');
  assert.equal(sql(DB, "select marketing || ',' || state from contact_preferences where email = 'pat@example.test'"), 'false,pending', 'a tick only starts double opt-in');
  assert.equal(mails(), 'enquiry_owner:owner:sent,enquiry_ack:pat@example.test:sent,marketing_confirm:pat@example.test:sent');
  assert.equal(paypal.calls.filter((c) => c.host === 'api.resend.com').length, 0, 'staging records email, never sends it');

  await api('public/enquiry', { body: { ...enquiry, name: 'Changed Name', company: 'Impostor Ltd' } });
  assert.equal(sql(DB, 'select count(*) || name from accounts group by name'), '1Example Salon Supplies', 'a public form cannot overwrite a profile');
  sql(DB, 'delete from app.rate_limits');
  const codes = [];
  for (let i = 0; i < 7; i++) codes.push((await api('public/enquiry', { body: { ...enquiry, email: `n${i}@example.test` }, keepLimits: true })).status);
  assert.deepEqual(codes.slice(-2), [429, 429]);
});

let shop, other, account, quoteId;

test('trade accounts need approval and see only their own private prices', async () => {
  shop = await buyer('shop@example.test', 'North Barbers Ltd');
  other = await buyer('other@example.test', 'South Salon Ltd');
  assert.equal((await api('trade/me', { cookie: shop })).json.business.status, 'pending');
  assert.equal((await api('trade/catalogue?country=GB', { cookie: shop })).json.error, 'trade_account_required');
  assert.equal((await api('trade/apply', { body: { company: 'Again Ltd' }, cookie: shop })).json.error, 'already_applied');
  assert.equal((await run(shop.replace('__Host-sb_trade', '__Host-sb_admin'), 'crm.list')).status, 401, 'a customer session is not an admin session');

  const list = await ok(owner, 'crm.list', { p_search: 'north' });
  account = list.accounts[0].id;
  const record = await ok(owner, 'crm.get', { p_id: account });
  await refused(staff, 'trade.review', { p_business: record.trade.id, p_status: 'approved' }, 'not_authorised');
  await ok(owner, 'trade.review', { p_business: record.trade.id, p_status: 'approved' });
  const otherAccount = (await ok(owner, 'crm.list', { p_search: 'south' })).accounts[0].id;
  await ok(owner, 'trade.review', { p_business: (await ok(owner, 'crm.get', { p_id: otherAccount })).trade.id, p_status: 'approved' });

  const priceId = await ok(owner, 'trade.price', { p_account: account, p_sku: 'SB-TEST-001-A', p_country: 'GB', p_min_qty: 24, p_amount: 1100 });
  const tiers = async (cookie) => (await api('trade/catalogue?country=GB', { cookie })).json.items.find((i) => i.sku === 'SB-TEST-001-A').tiers.map((t) => `${t.min_qty}:${t.unit_minor}`).join(' ');
  assert.equal(await tiers(shop), '6:1500 24:1200', 'a draft customer price is not used');
  await ok(owner, 'trade.price.state', { p_id: priceId, p_state: 'approved' });
  assert.equal(await tiers(shop), '6:1500 24:1100');
  assert.equal(await tiers(other), '6:1500 24:1200', 'another business never sees it');
  assert.equal((await api('storefront/prices?sku=SB-TEST-001-A&country=GB')).json.items[0].price.amount_minor, 1999);
});

test('a mixed bulk request becomes a draft quotation that the owner prices, approves and sends', async () => {
  const request = await api('trade/quote', { cookie: shop, body: { country: 'GB', items: [{ sku: 'SB-TEST-001-A', quantity: 30, unit_minor: 1 }, { sku: 'SB-TEST-001-B', quantity: 10 }] } });
  assert.match(request.json.number, /^SBQ-\d{4}-0001$/, request.text);
  quoteId = (await ok(owner, 'quotes.list'))[0].id;
  let quote = await ok(owner, 'quotes.get', { p_id: quoteId });
  assert.deepEqual(quote.lines.map((l) => [l.unit_minor, l.price_source]), [[1100, 'customer'], [null, 'missing']], 'browser price ignored; unknown price left blank');
  await refused(owner, 'quotes.approve', { p_id: quoteId }, 'quotation_incomplete');
  await refused(staff, 'quotes.send', { p_id: quoteId }, 'quotation_not_approved');

  const mine = (await api('trade/history', { cookie: shop })).json.quotations[0];
  assert.deepEqual([mine.status, mine.total_minor], ['draft', null], 'figures stay private until sent');
  assert.equal((await api('trade/quotation.pdf?id=' + quoteId, { cookie: shop })).status, 404);

  await ok(owner, 'quotes.save', { p: { id: quoteId, discount_minor: 1000, notes: 'Mixed carton', lines: [{ sku: 'SB-TEST-001-A', quantity: 30 }, { sku: 'SB-TEST-001-B', quantity: 10, unit_minor: 2500 }] } });
  await refused(staff, 'quotes.approve', { p_id: quoteId }, 'not_authorised');
  await ok(owner, 'quotes.approve', { p_id: quoteId });
  await refused(owner, 'quotes.save', { p: { id: quoteId, discount_minor: 5000 } }, 'quotation_locked');
  assert.throws(() => sql(DB, `update quotation_lines set unit_minor = 1 where quotation_id = '${quoteId}'`), /quotation_locked/);
  await ok(owner, 'quotes.send', { p_id: quoteId });
  quote = await ok(owner, 'quotes.get', { p_id: quoteId });
  assert.deepEqual([quote.status, quote.total_minor], ['sent', 30 * 1100 + 10 * 2500 - 1000]);
  // A line with no SKU (free text and a manual price) must work: regression for the unassigned-record fault found on real staging.
  const freeAccount = await ok(owner, 'crm.save', { p: { kind: 'trade', name: 'Free Text Quote Ltd', email: 'free-text@example.test', country: 'GB' } });
  const freeId = await ok(owner, 'quotes.create', { p: { account_id: freeAccount, country: 'GB', lines: [{ description: 'Custom engraved set', specification: 'Laser engraving', quantity: '12', unit_minor: '2500' }] } });
  const free = await ok(owner, 'quotes.get', { p_id: freeId });
  assert.deepEqual(free.lines.map((l) => [l.sku ?? null, l.description, l.unit_minor, l.price_source]), [[null, 'Custom engraved set', 2500, 'manual']]);
  assert.equal(free.total_minor, 12 * 2500);
  assert.equal(mails("kind = 'quotation'"), 'quotation:shop@example.test:sent');

  const pdf = await api('trade/quotation.pdf?id=' + quoteId, { cookie: shop });
  assert.equal(pdf.headers.get('Content-Type'), 'application/pdf');
  assert.ok(pdf.text.startsWith('%PDF-1.4') && pdf.text.trimEnd().endsWith('%%EOF'));
  for (const expected of [quote.number, 'GBP 570.00', 'GBP 285.00', 'North Barbers Ltd', '4 to 6 weeks', '/DCTDecode']) assert.ok(pdf.text.includes(expected), 'PDF contains ' + expected);
  assert.doesNotMatch(pdf.text, /DRAFT/);
  if (process.env.PDF_OUT) writeFileSync(process.env.PDF_OUT, pdf.bytes);
  assert.equal((await api('trade/quotation.pdf?id=' + quoteId, { cookie: other })).status, 404);
  assert.equal((await api('trade/decide', { body: { id: quoteId, accept: true }, cookie: other })).status, 404);
});

test('accepting creates an order that cannot be made or shipped before the money is recorded', async () => {
  const accepted = await api('trade/decide', { body: { id: quoteId, accept: true }, cookie: shop });
  assert.match(accepted.json.order_number, /^SBW-/, accepted.text);
  assert.equal((await api('trade/decide', { body: { id: quoteId, accept: true }, cookie: shop })).json.error, 'quotation_not_open');
  let order = (await ok(owner, 'work.list', { p_kind: 'bulk' }))[0];
  assert.deepEqual([order.stage, order.total_minor, order.advance_due_minor], ['awaiting_advance', 57000, 28500]);
  await refused(staff, 'work.advance', { p_id: order.id, p_stage: 'in_production' }, 'advance_not_received');
  await refused(staff, 'work.payment', { p_id: order.id, p_amount: 28500, p_reference: 'BANK-1' }, 'not_authorised');
  await ok(owner, 'work.payment', { p_id: order.id, p_amount: 28500, p_reference: 'BANK-1' });
  await refused(owner, 'work.payment', { p_id: order.id, p_amount: 28500, p_reference: 'BANK-1' }, 'already_exists');
  await refused(owner, 'work.advance', { p_id: order.id, p_stage: 'shipped', p_tracking: 'T' }, 'wrong_stage_order');
  await ok(owner, 'work.advance', { p_id: order.id, p_stage: 'in_production' });
  assert.equal(sql(DB, `select due_on - current_date from trade_orders where id = '${order.id}'`), '42');
  await ok(owner, 'work.advance', { p_id: order.id, p_stage: 'ready_to_ship' });
  await refused(owner, 'work.advance', { p_id: order.id, p_stage: 'shipped', p_tracking: 'TRK1' }, 'balance_not_received');
  await refused(owner, 'work.payment', { p_id: order.id, p_amount: 30000, p_reference: 'BANK-2' }, 'payment_exceeds_total');
  await ok(owner, 'work.payment', { p_id: order.id, p_amount: 28500, p_reference: 'BANK-2' });
  await refused(owner, 'work.advance', { p_id: order.id, p_stage: 'shipped' }, 'tracking_required');
  await ok(owner, 'work.advance', { p_id: order.id, p_stage: 'shipped', p_carrier: 'DHL', p_tracking: 'TRK1' });
  const history = (await api('trade/history', { cookie: shop })).json.orders[0];
  assert.deepEqual([history.stage, history.paid_minor, history.tracking_number], ['shipped', 57000, 'TRK1']);
  assert.equal((await api('trade/history', { cookie: other })).json.orders.length, 0);
});

test('samples and private-label projects follow their own steps, and follow-ups are tracked', async () => {
  const sample = await ok(staff, 'work.create', { p: { account_id: account, kind: 'sample', title: 'Two sample shears' } });
  await ok(staff, 'work.advance', { p_id: sample, p_stage: 'preparing' });
  assert.equal(sql(DB, `select due_on - current_date from trade_orders where id = '${sample}'`), '21');
  await ok(staff, 'work.advance', { p_id: sample, p_stage: 'dispatched', p_tracking: 'S1' });
  const label = await ok(staff, 'work.create', { p: { account_id: account, kind: 'private_label', title: 'Branded kit', total_minor: 100000, spec: { branding: 'Laser logo', packaging: 'Pouch' } } });
  for (const s of ['sample_preparing', 'sample_dispatched', 'sample_approved', 'awaiting_advance']) await ok(staff, 'work.advance', { p_id: label, p_stage: s, p_tracking: 'S2' });
  await refused(staff, 'work.advance', { p_id: label, p_stage: 'in_production' }, 'advance_not_received');
  await refused(staff, 'work.advance', { p_id: label, p_stage: 'cancelled' }, 'not_authorised');

  await ok(staff, 'crm.note', { p_account: account, p_type: 'negotiation', p_body: 'Asked about larger pouch order', p_follow_up: '2020-01-01' });
  const board = await ok(staff, 'crm.list');
  assert.equal(board.due.length, 1);
  assert.ok(board.pipeline.won >= 1);
  const record = await ok(staff, 'crm.get', { p_id: account });
  assert.ok(record.activities.some((a) => a.type === 'negotiation') && record.quotations.length === 1 && record.orders.length === 3);
});

let partnerId, paidNumber;

async function retail({ referral, discount, email = 'retail@example.test' } = {}) {
  const key = 'biz-' + Math.random().toString(36).slice(2).padEnd(20, '0');
  const r = await api('checkout/orders', { body: { idempotency_key: key, country: 'GB', email, full_name: 'Retail Buyer', shipping: { line1: '1 Test Street', city: 'London', postcode: 'E1 1AA' },
    items: [{ sku: 'SB-TEST-001-A', quantity: 2 }], referral_code: referral, discount_code: discount } });
  assert.equal(r.status, 200, r.text);
  const captured = await api('checkout/capture', { body: { paypal_order_id: r.json.paypal_order_id } });
  assert.equal(captured.json.status, 'paid', captured.text);
  return { number: r.json.number, paypal: r.json.paypal_order_id, total: r.json.total_minor };
}

test('partners earn commission only on approved terms; refunds take it back; payouts need the owner', async () => {
  const variant = (await ok(owner, 'products.get', { p_id: product })).variants.find((v) => v.sku === 'SB-TEST-001-A').id;
  const location = await ok(owner, 'locations.save', { p_code: 'UK1', p_name: 'UK stock', p_country: 'GB' });
  await ok(owner, 'stock.adjust', { p_variant: variant, p_location: location, p_delta: 20, p_reason: 'count', p_reference: 'test count' });
  await api('public/enquiry', { body: { kind: 'ambassador', name: 'Amy Ambassador', email: 'amy@example.test', country: 'GB' } });
  const amy = (await ok(owner, 'crm.list', { p_search: 'amy' })).accounts[0].id;
  partnerId = await ok(owner, 'partners.save', { p: { account_id: amy, kind: 'ambassador', code: 'amy10' } });
  await refused(owner, 'partners.save', { p: { id: partnerId, status: 'approved' } }, 'commission_required');
  await refused(staff, 'partners.save', { p: { id: partnerId, commission_percent: 50 } }, 'not_authorised');

  await retail({ referral: 'AMY10' });
  assert.equal(sql(DB, 'select count(*) from commissions'), '0', 'not approved yet');
  await ok(owner, 'partners.save', { p: { id: partnerId, commission_percent: 10, status: 'approved' } });
  const sale = await retail({ referral: 'amy10' });
  paidNumber = sale.number;
  await retail({ referral: 'AMY10', email: 'amy@example.test' });
  assert.equal(sql(DB, 'select count(*) || \'|\' || sum(amount_minor) from commissions'), `1|${Math.round(sale.total / 10)}`, 'own purchase earns nothing');

  const refund = { id: 'R1', event_type: 'PAYMENT.CAPTURE.REFUNDED', resource: { id: 'REF-1', amount: { currency_code: 'GBP', value: '10.00' }, links: [{ rel: 'up', href: 'https://x/v2/payments/captures/CAP-' + sale.paypal }] } };
  for (let i = 0; i < 2; i++) assert.equal((await api('payments/paypal/webhook', { body: refund, origin: null })).status, 200);
  assert.equal(sql(DB, 'select sum(amount_minor) from commissions'), String(Math.round(sale.total / 10) - 100), 'repeated refund event adjusts once');

  const book = await ok(owner, 'commissions.list', { p_partner: partnerId });
  assert.equal(book.commissions.every((c) => c.return_period_open), true);
  await refused(owner, 'payouts.create', { p_partner: partnerId, p_currency: 'GBP' }, 'nothing_to_pay');
  for (const c of book.commissions) await ok(owner, 'commissions.review', { p_id: c.id, p_status: 'approved' });
  const payout = await ok(owner, 'payouts.create', { p_partner: partnerId, p_currency: 'GBP' });
  await refused(owner, 'payouts.create', { p_partner: partnerId, p_currency: 'GBP' }, 'nothing_to_pay');
  await refused(owner, 'payouts.paid', { p_id: payout, p_reference: '' }, 'reference_required');
  await ok(owner, 'payouts.paid', { p_id: payout, p_reference: 'BANK-PAYOUT-1' });

  // Academy discount code and exclusive distributor territory.
  const academy = await ok(owner, 'partners.save', { p: { account_id: account, kind: 'academy', commission_percent: 5, status: 'approved' } });
  await ok(owner, 'discounts.save', { p_code: 'ACADEMY5', p_percent: 5, p_country: 'GB', p_partner: academy, p_active: true });
  const kit = await retail({ discount: 'ACADEMY5', referral: 'AMY10' });
  assert.equal(sql(DB, `select partner_id = '${academy}' from orders where number = '${kit.number}'`), 't', "the code's owner is credited");
  const d1 = await ok(owner, 'partners.save', { p: { account_id: amy, kind: 'distributor', countries: ['ae', 'sa'], exclusive: true, commission_percent: 8, status: 'approved' } });
  assert.ok(d1);
  await refused(owner, 'partners.save', { p: { account_id: account, kind: 'distributor', countries: ['AE'], commission_percent: 8, status: 'approved' } }, 'territory_taken');
});

test('returns and warranty: evidence first, then the owner decides, and refunds are capped', async () => {
  assert.equal((await api('public/case', { body: { order_number: paidNumber, email: 'someone@else.test', kind: 'return', reason: 'Changed my mind' } })).status, 404);
  const opened = await api('public/case', { body: { order_number: paidNumber, email: 'retail@example.test', kind: 'return', reason: 'Changed my mind' } });
  assert.match(opened.json.number, /^SBR-/, opened.text);
  assert.equal(opened.json.within_window, true);
  assert.equal((await api('public/case', { body: { order_number: paidNumber, email: 'retail@example.test', kind: 'return', reason: 'Asking twice' } })).json.number, opened.json.number);
  const id = (await ok(staff, 'cases.list'))[0].id;
  const step = (cookie, status, extra = {}) => run(cookie, 'cases.advance', { p: { id, status, ...extra } });
  assert.equal((await step(owner, 'refund_approved', { refund_minor: 100 })).json.error, 'wrong_stage_order');
  assert.equal((await step(staff, 'authorised')).status, 200);
  assert.equal((await step(staff, 'item_received', { carrier: 'Evri', tracking: 'RET1' })).status, 200);
  assert.equal((await step(staff, 'inspected')).json.error, 'inspection_required');
  await ok(staff, 'cases.note', { p_id: id, p_type: 'inspection', p_body: 'Unused, in original pouch' });
  assert.equal((await step(staff, 'inspected')).status, 200);
  assert.equal((await step(staff, 'refund_approved', { refund_minor: 100 })).json.error, 'not_authorised');
  assert.equal((await step(owner, 'refund_approved', { refund_minor: 999999 })).json.error, 'bad_refund_amount');
  assert.equal((await step(owner, 'refund_approved', { refund_minor: 3998 })).status, 200);
  assert.equal((await step(owner, 'refund_recorded')).json.error, 'reference_required');
  assert.equal((await step(owner, 'refund_recorded', { reference: 'PP-REFUND-9' })).status, 200);
  assert.equal(sql(DB, `select status from orders where number = '${paidNumber}'`), 'partially_refunded', 'recording a case does not move money by itself');
  assert.equal((await ok(owner, 'cases.get', { p_id: id })).events.length >= 6, true);

  sql(DB, `update orders set fulfilled_at = now() - interval '90 days', status = 'fulfilled' where number = '${paidNumber}'`);
  const late = await api('public/case', { body: { order_number: paidNumber, email: 'retail@example.test', kind: 'return', reason: 'Very late return' } });
  assert.equal(late.json.within_window, true, 'with no configured period or confirmed delivery, a request goes to manual review and is never rejected');
  assert.equal(late.json.window_basis, undefined, 'the internal classification is not shown to the customer');
  assert.equal(sql(DB, `select window_basis from service_cases where number = '${late.json.number}'`), 'manual_review');
  // A configured voluntary period counts from confirmed delivery only; outside it is flagged for review, never rejected.
  sql(DB, `update return_policy set voluntary_days = 30`);
  sql(DB, `insert into shipments (order_id, shipped_at) select id, now() - interval '80 days' from orders where number = '${paidNumber}'`);
  sql(DB, `insert into tracking_events (shipment_id, status, at) select id, 'delivered', now() - interval '60 days' from shipments order by shipped_at limit 1`);
  sql(DB, `update service_cases set status = 'closed' where kind = 'return' and order_id = (select id from orders where number = '${paidNumber}')`);
  const outside = await api('public/case', { body: { order_number: paidNumber, email: 'retail@example.test', kind: 'return', reason: 'Return after the voluntary period' } });
  assert.equal(outside.status, 200, 'a request is accepted, never rejected on a date');
  assert.equal(sql(DB, `select window_basis from service_cases where number = '${outside.json.number}'`), 'outside_voluntary_period');
  sql(DB, `update tracking_events set at = now() - interval '5 days'; update service_cases set status = 'closed' where number = '${outside.json.number}'`);
  const inside = await api('public/case', { body: { order_number: paidNumber, email: 'retail@example.test', kind: 'return', reason: 'Return inside the period' } });
  assert.equal(sql(DB, `select window_basis from service_cases where number = '${inside.json.number}'`), 'inside_voluntary_period');
  sql(DB, `update service_cases set status = 'closed' where number = '${inside.json.number}'; update return_policy set voluntary_days = null`);
  const warranty = await api('public/case', { body: { order_number: paidNumber, email: 'retail@example.test', kind: 'warranty', reason: 'Pivot screw defect' } });
  assert.equal(warranty.json.within_window, true, 'manufacturing defects are covered for life');
});

test('return photographs: signed, limited, private to staff', async () => {
  const opened = await api('public/case', { body: { order_number: paidNumber, email: 'retail@example.test', kind: 'warranty', reason: 'Pivot screw defect' } });
  assert.equal(opened.status, 200, opened.text);
  const { number, upload } = opened.json;
  const send = (query, token, body = jpeg) => handle(new Request(`${ORIGIN}/api/v1/public/case-photo?${query}`, { method: 'POST', headers: { Origin: ORIGIN, 'X-Upload-Token': token }, body }), testEnv, { db, fetcher: paypal.fetch });
  const query = `case=${number}&expires=${upload.expires}`;
  sql(DB, 'delete from app.rate_limits');
  assert.equal((await send(query, 'f'.repeat(64))).status, 401);
  assert.equal((await send(`case=SBR-9999&expires=${upload.expires}`, upload.token)).status, 401, 'one signature, one case');
  assert.equal((await send(query, upload.token, 'not a picture')).status, 415);
  for (let n = 0; n < 4; n++) assert.equal((await send(query, upload.token)).status, 200);
  assert.equal((await send(query, upload.token)).status, 409);
  assert.equal(sql(DB, 'select count(*) from case_photos'), '4');
  const id = sql(DB, `select id from service_cases where number = '${number}'`);
  const photos = await ok(staff, 'cases.photos', { p_id: id });
  const shown = await handle(new Request(`${ORIGIN}/api/v1/admin/case.photo?id=${photos[0].id}`, { headers: { Cookie: staff } }), testEnv, { db, fetcher: paypal.fetch });
  assert.equal(shown.headers.get('Content-Type'), 'image/jpeg');
  assert.equal((await shown.arrayBuffer()).byteLength, jpeg.length);
  assert.equal((await api('admin/case.photo?id=' + photos[0].id)).status, 401);
  assert.throws(() => sql(DB, 'set role anon; select * from case_photos'), /permission denied/);
});

test('trade password reset: same answer for any address, only a recovery session changes it', async () => {
  sql(DB, 'delete from app.rate_limits');
  await api('trade/register', { body: { email: 'forgetful@example.test', password: 'first-password-123' } });
  assert.deepEqual((await api('trade/forgot', { body: { email: 'forgetful@example.test' } })).json, { ok: true });
  assert.deepEqual((await api('trade/forgot', { body: { email: 'unknown@example.test' } })).json, { ok: true });
  const id = sql(DB, "select id from auth.users where email = 'forgetful@example.test'");
  assert.equal((await api('trade/reset', { body: { access_token: 'recovery-nobody', password: 'second-password-123' } })).json.error, 'reset_failed');
  assert.equal((await api('trade/reset', { body: { access_token: 'recovery-' + id, password: 'short' } })).json.error, 'weak_password');
  assert.equal((await api('trade/reset', { body: { access_token: 'recovery-' + id, password: 'second-password-123' } })).status, 200);
});

test('scheduled automations notify once, respect consent, and unsubscribe works', async () => {
  const cron = () => handle(new Request(ORIGIN + '/api/v1/internal/outbox', { method: 'POST', headers: { Authorization: 'Bearer ' + testEnv.OUTBOX_CRON_SECRET } }), testEnv, { db, fetcher: paypal.fetch }).then((r) => r.json());
  assert.equal((await api('internal/outbox', { method: 'POST' })).status, 401);
  await api('public/back-in-stock', { body: { email: 'waiting@example.test', sku: 'SB-TEST-001-B' } });
  await api('public/back-in-stock', { body: { email: 'waiting@example.test', sku: 'SB-TEST-001-B' } });
  const variant = (await ok(owner, 'products.get', { p_id: product })).variants.find((v) => v.sku === 'SB-TEST-001-B').id;
  const location = sql(DB, "select id from stock_locations where code = 'UK1'");
  await ok(owner, 'stock.adjust', { p_variant: variant, p_location: location, p_delta: 1, p_reason: 'purchase', p_reference: 'restock' });
  sql(DB, `update orders set fulfilled_at = now() - interval '20 days', status = 'fulfilled' where number in (select number from orders where status = 'paid')`);
  sql(DB, "select app.set_consent('retail@example.test', true, 'test')");
  const first = await cron();
  assert.equal(first.automations.back_in_stock, 1, JSON.stringify(first));
  assert.ok(first.automations.review_requests >= 1);
  const again = await cron();
  assert.deepEqual([again.automations.back_in_stock, again.automations.review_requests], [0, 0]);
  assert.equal(sql(DB, "select count(*) from mail_queue where kind in ('followup_digest', 'low_stock')"), '2');
  assert.equal(sql(DB, "select count(*) from mail_queue where kind = 'review_request' and to_email <> 'retail@example.test'"), '0', 'no consent, no request');

  const token = sql(DB, "select token from contact_preferences where email = 'retail@example.test'");
  const view = await api('public/unsubscribe?token=' + token);
  assert.match(view.text, /<form method="post"/);
  assert.equal(sql(DB, "select marketing from contact_preferences where email = 'retail@example.test'"), 't', 'opening the link changes nothing');
  await api('public/unsubscribe?token=' + token, { method: 'POST' });
  assert.equal(sql(DB, "select marketing from contact_preferences where email = 'retail@example.test'"), 'f');
  assert.equal(sql(DB, "select count(*) from consent_events where email = 'retail@example.test'"), '2');
});

test('analytics reports each currency separately, with stock, conversion and partner figures', async () => {
  await refused(staff, 'analytics', {}, 'not_authorised');
  const a = await ok(owner, 'analytics', {});
  assert.equal(a.sales_by_country[0].country, 'GB');
  assert.equal(a.sales_by_country[0].net_minor, a.sales_by_country[0].gross_minor - a.sales_by_country[0].refunded_minor);
  assert.equal(a.best_sellers[0].sku, 'SB-TEST-001-A');
  assert.ok(a.inventory.some((i) => i.sku === 'SB-TEST-001-B' && i.low));
  assert.ok(a.enquiry_conversion.some((e) => e.kind === 'oem'));
  assert.ok(a.partners.length >= 2);
});

const jar = (res) => Object.fromEntries(res.headers.getSetCookie().map((c) => c.split(';')[0].split('=')));
const asCookies = (o) => Object.entries(o).filter(([, v]) => v).map(([k, v]) => k + '=' + v).join('; ');

test('trade sessions refresh quietly; a used refresh token is dead; logout clears both cookies', async () => {
  await api('trade/register', { body: { email: 'refresher@example.test', password: 'long-enough-password' } });
  const login = await api('trade/login', { body: { email: 'refresher@example.test', password: 'long-enough-password' } });
  assert.equal(login.status, 200);
  const first = jar(login);
  assert.ok(first['__Host-sb_trade'] && first['__Host-sb_trade_r']);
  for (const c of login.headers.getSetCookie()) assert.match(c, /HttpOnly; Secure; SameSite=Strict/);
  assert.equal((await api('trade/me', { cookie: asCookies({ '__Host-sb_trade_r': first['__Host-sb_trade_r'] }) })).status, 401, 'the refresh cookie alone is not a session');
  const again = await api('trade/refresh', { method: 'POST', body: {}, cookie: asCookies({ '__Host-sb_trade_r': first['__Host-sb_trade_r'] }) });
  assert.equal(again.status, 200, again.text);
  const second = jar(again);
  assert.notEqual(second['__Host-sb_trade_r'], first['__Host-sb_trade_r'], 'the refresh token rotates');
  assert.equal((await api('trade/me', { cookie: asCookies({ '__Host-sb_trade': second['__Host-sb_trade'] }) })).status, 200);
  const replay = await api('trade/refresh', { method: 'POST', body: {}, cookie: asCookies({ '__Host-sb_trade_r': first['__Host-sb_trade_r'] }) });
  assert.equal(replay.status, 401, 'an old refresh token is refused');
  assert.ok(replay.headers.getSetCookie().every((c) => /Max-Age=0/.test(c)), 'and the cookies are cleared');
  assert.equal((await api('trade/refresh', { method: 'POST', body: {} })).status, 401);
  assert.equal((await api('trade/refresh', { method: 'POST', body: {}, origin: 'https://evil.test', cookie: asCookies(second) })).status, 403);
  const out = await api('trade/logout', { body: {}, cookie: asCookies(second) });
  assert.ok(out.headers.getSetCookie().length === 2 && out.headers.getSetCookie().every((c) => /Max-Age=0/.test(c)));
});

test('Turnstile: off without a secret key; with one, forms and sign-in need a valid token', async () => {
  const siteverify = [];
  const fetcher = async (url, init) => {
    if (String(url).startsWith('https://challenges.cloudflare.com/turnstile/v0/siteverify')) { siteverify.push(init.body.get('response')); return Response.json({ success: init.body.get('response') === 'good-token' }); }
    return paypal.fetch(url, init);
  };
  const on = { ...testEnv, TURNSTILE_SECRET_KEY: 'test-secret', TURNSTILE_SITE_KEY: 'test-site' };
  const call = (env, path, body, method = 'POST') => { sql(DB, 'delete from app.rate_limits'); return handle(new Request(ORIGIN + '/api/v1/' + path, { method, headers: { 'Content-Type': 'application/json', Origin: ORIGIN }, body: method === 'GET' ? undefined : JSON.stringify(body) }), env, { db, fetcher, waitUntil: () => {} }); };
  const enquiry = { kind: 'general', name: 'A Person', email: 'person@example.test', message: 'Hello' };
  assert.equal((await call(testEnv, 'public/enquiry', enquiry)).status, 200, 'off: nothing changes');
  assert.deepEqual(await (await call(testEnv, 'public/config', null, 'GET')).json(), { turnstile_site_key: '' });
  assert.deepEqual(await (await call(on, 'public/config', null, 'GET')).json(), { turnstile_site_key: 'test-site' });
  for (const [path, body] of [['public/enquiry', enquiry], ['public/case', { kind: 'return', order_number: 'SB-1', email: 'a@example.test', reason: 'reason' }], ['public/back-in-stock', { email: 'a@example.test', sku: 'SB-TEST-001-A' }],
    ['trade/register', { email: 'bot@example.test', password: 'long-enough-password' }], ['trade/login', { email: 'a@example.test', password: 'x' }], ['trade/forgot', { email: 'a@example.test' }], ['auth/login', { email: 'a@example.test', password: 'x' }]]) {
    const missing = await call(on, path, body), wrong = await call(on, path, { ...body, turnstile_token: 'bad-token' });
    assert.equal(missing.status, 403, path); assert.equal((await missing.json()).error, 'bot_check_failed');
    assert.equal(wrong.status, 403, path);
    assert.notEqual((await call(on, path, { ...body, turnstile_token: 'good-token' })).status, 403, path + ' passes the bot check');
  }
  assert.equal(sql(DB, "select count(*) from auth.users where email = 'bot@example.test'"), '1', 'only the verified sign-up was created');
  assert.ok(siteverify.includes('good-token'));
});

test('cost reference: owner only, never visible to staff, shoppers or exports', async () => {
  const rows = [{ market: 'UK', line_key: 'test_line', min_qty: 1, unit_cost: 11, shipping_cost: 3 }];
  await refused(staff, 'costs.save', { p: { rows } }, 'not_authorised');
  await refused(staff, 'costs.list', {}, 'not_authorised');
  assert.equal(await ok(owner, 'costs.save', { p: { rows } }), 1);
  assert.equal(await ok(owner, 'costs.save', { p: { rows: [{ ...rows[0], unit_cost: 12 }] } }), 1);
  const listed = await ok(owner, 'costs.list');
  assert.deepEqual(listed.map((c) => [c.line_key, Number(c.unit_cost)]), [['test_line', 12]]);
  await refused(owner, 'costs.save', { p: { rows: [{ ...rows[0], unit_cost: -1 }] } }, 'invalid_value');
  for (const who of ['anon', 'authenticated', 'service_role']) assert.throws(() => sql(DB, `set role ${who}; select * from public.cost_reference`), /permission denied/);
  for (const kind of ['catalogue', 'prices', 'stock']) assert.ok(!JSON.stringify(await ok(owner, 'products.list', {})).includes('unit_cost'), kind);
  sql(DB, 'delete from cost_reference');
});

test('tax: no built-in rates; only an approved owner rule is recorded on new orders', async () => {
  const before = await retail({ email: 'tax0@example.test' });
  assert.equal(sql(DB, `select tax_minor || '|' || coalesce(tax_label, '-') from orders where number = '${before.number}'`), '0|-', 'nothing is taxed by default');
  assert.equal(sql(DB, 'select count(*) from tax_rules'), '0');
  await refused(staff, 'tax.save', { p: { country: 'GB', label: 'VAT', rate_percent: '20' } }, 'not_authorised');
  await refused(owner, 'tax.save', { p: { country: 'GB', label: 'VAT', rate_percent: '20', prices_include_tax: false } }, 'exclusive_tax_not_supported');
  await refused(owner, 'tax.save', { p: { country: 'GB', label: 'VAT', rate_percent: 'abc' } }, 'bad_request');
  const id = await ok(owner, 'tax.save', { p: { country: 'GB', label: 'Test tax', rate_percent: '20', registration_ref: 'TEST-REF' } });
  assert.equal(sql(DB, `select tax_minor from orders where number = '${(await retail({ email: 'tax1@example.test' })).number}'`), '0', 'a draft rule is ignored');
  await refused(staff, 'tax.state', { p_id: id, p_state: 'approved' }, 'not_authorised');
  await ok(owner, 'tax.state', { p_id: id, p_state: 'approved' });
  await refused(owner, 'tax.save', { p: { id, country: 'GB', label: 'Changed', rate_percent: '5' } }, 'tax_rule_locked');
  const sale = await retail({ email: 'tax2@example.test' });
  assert.equal(sql(DB, `select round(total_minor::numeric * 2000 / 12000) = tax_minor and tax_minor > 0 and tax_rate_bp = 2000 from orders where number = '${sale.number}'`), 't', 'tax part of an inclusive total');
  assert.equal(sql(DB, `select total_minor from orders where number = '${sale.number}'`), sql(DB, `select total_minor from orders where number = '${before.number}'`), 'the price the customer pays does not change');
  await ok(owner, 'tax.state', { p_id: id, p_state: 'retired' });
  assert.equal(sql(DB, `select tax_minor from orders where number = '${(await retail({ email: 'tax3@example.test' })).number}'`), '0');
});

test('every new admin function refuses a signed-in customer and staff without two-step verification', async () => {
  const functions = sql(DB, `select p.proname || '|' || coalesce((select string_agg(n, ',') from unnest(p.proargnames[1:p.pronargs]) n), '')
    from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname ~ '^admin_(crm|quote|trade|business|follow|enquiry|review|partner|referral|discount|commission|payout|case|analytics|low|mail|tax)'`).split('\n');
  assert.ok(functions.length >= 30, String(functions.length));
  const token = (id, aal) => `t.${Buffer.from(JSON.stringify({ sub: id, aal })).toString('base64url')}.x`;
  for (const t of [token(USERS['visitor@example.test'].id, 'aal2'), token(USERS['owner@example.test'].id, 'aal1')]) {
    for (const line of functions) {
      const [fn, names] = line.split('|');
      const args = Object.fromEntries(names.split(',').filter(Boolean).map((n) => [n, null]));
      await assert.rejects(db.asUser(fn, args, t), (e) => e.code === 'not_authorised', fn);
    }
  }
  for (const table of ['accounts', 'quotations', 'business_prices', 'commissions', 'mail_queue', 'contact_preferences', 'service_cases']) {
    assert.throws(() => sql(DB, `begin; set local role authenticated; select * from public.${table}; rollback;`), /permission denied/, table);
  }
});

test('security: trade write actions are rate limited per signed-in caller', async () => {
  sql(DB, 'delete from app.rate_limits');
  const bad = (cookie, ip = '203.0.113.50') => api('trade/quote', { body: { country: 'GB', items: [] }, cookie, keepLimits: true, ip });
  let last = 0;
  for (let i = 0; i < 30; i++) { last = (await bad(shop)).status; assert.notEqual(last, 429, 'call ' + (i + 1)); }
  assert.equal((await bad(shop)).status, 429, 'the 31st write in an hour is refused');
  assert.notEqual((await bad(other, '203.0.113.51')).status, 429, 'another caller is not affected');
  assert.equal(sql(DB, `select count(*) from app.rate_limits where key like '%shop@example.test%'`), '0', 'no email is stored in the limit table');
  sql(DB, 'delete from app.rate_limits');
});

test('security: a stale second factor cannot do sensitive things; an unsigned or tampered cookie does nothing', async () => {
  const token = decodeURIComponent(owner.split('=')[1]);
  const [h, body, sig] = token.split('.');
  const claims = JSON.parse(Buffer.from(body, 'base64url'));
  const old = (age) => `__Host-sb_admin=${[h, Buffer.from(JSON.stringify({ ...claims, amr: [{ method: 'totp', timestamp: Math.floor(Date.now() / 1000) - age }] })).toString('base64url'), sig].join('.')}`;
  await refused(old(1200), 'tax.state', { p_id: '00000000-0000-0000-0000-000000000000', p_state: 'approved' }, 'recent_sign_in_required');
  await refused(old(1200), 'roles.set', { p_email: 'x@example.test', p_role: 'admin', p_grant: true }, 'recent_sign_in_required');
  await refused(old(1200), 'expenses.void', { p_id: '00000000-0000-0000-0000-000000000000', p_reason: 'stale session test' }, 'recent_sign_in_required');
  assert.equal((await run(old(1200), 'overview')).status, 200, 'ordinary reading still works for a signed-in member of staff');
  assert.notEqual((await run(old(60), 'tax.state', { p_id: '00000000-0000-0000-0000-000000000000', p_state: 'approved' })).json?.error, 'recent_sign_in_required', 'a fresh sign-in passes this gate');
  // Claims with a password-only level and a made-up user do nothing.
  const weak = `__Host-sb_admin=${[h, Buffer.from(JSON.stringify({ ...claims, aal: 'aal1', amr: [{ method: 'password', timestamp: Math.floor(Date.now() / 1000) }] })).toString('base64url'), sig].join('.')}`;
  assert.equal((await run(weak, 'overview')).json.error, 'two_factor_required');
  const ghost = `__Host-sb_admin=${[h, Buffer.from(JSON.stringify({ ...claims, sub: '00000000-0000-0000-0000-0000000000ff' })).toString('base64url'), sig].join('.')}`;
  assert.ok([401, 403].includes((await run(ghost, 'overview')).status), 'an unknown user is refused');
  assert.equal((await run('__Host-sb_admin=garbage', 'overview')).status >= 400, true);
  assert.equal((await run('', 'overview')).status, 401);
});

test('security: CSV imports refuse malformed, oversized and abusive files and change nothing', async () => {
  const before = sql(DB, 'select (select count(*) from products) || \'/\' || (select count(*) from market_prices) || \'/\' || (select count(*) from stock_movements)');
  const head = 'product_code,title,series,category,sku,option_label,steel_review_note\r\n';
  const cases = {
    unterminated_quote: head + 'SB-X,"Open quote,Demo,Scissors,SB-X-A,Steel,\r\n',
    wrong_header: 'a,b,c\r\n1,2,3\r\n',
    empty: '',
    only_header: head,
    nul_bytes: head + 'SB-X,Ti\u0000tle,Demo,Scissors,SB-X-A,Steel,\r\n',
    too_many_rows: head + Array.from({ length: 2001 }, (_, i) => `SB-M${i},T,S,C,SB-M${i}-A,Steel,`).join('\r\n'),
    sku_of_another_product: head + 'SB-TEST-001,T,S,C,SB-TEST-002-ZZ,Steel,\r\n' + 'SB-OTHER,T,S,C,SB-TEST-001-A,Steel,\r\n'
  };
  for (const [name, csv] of Object.entries(cases)) {
    const r = await run(owner, 'import', { kind: 'catalogue', csv, apply: true });
    assert.ok(r.status >= 400 || (r.json?.applied ?? r.json?.data?.applied) === false, `${name}: refused (${r.status} ${r.text.slice(0, 120)})`);
    assert.notEqual(r.status, 500, name);
  }
  // Wrong kinds and roles.
  assert.ok((await run(owner, 'import', { kind: 'orders', csv: head, apply: true })).status >= 400, 'unknown kind');
  assert.ok((await run(owner, 'import', { kind: 'catalogue', csv: 12345, apply: true })).status >= 400, 'csv must be text');
  assert.ok((await run(owner, 'import', { kind: 'catalogue', apply: true })).status >= 400, 'csv missing');
  const prices = 'sku,country,currency,tier,min_qty,amount\r\n';
  for (const row of ['SB-TEST-001-A,GB,GBP,retail,1,10.999', 'SB-TEST-001-A,GB,USD,retail,1,10.99', 'SB-TEST-001-A,GB,GBP,retail,1,-5', 'SB-TEST-001-A,GB,GBP,retail,1,1e3', 'SB-TEST-001-A,ZZ,GBP,retail,1,5', 'NOPE,GB,GBP,retail,1,5', 'SB-TEST-001-A,GB,GBP,retail,1,"=1+1"']) {
    const r = await run(owner, 'import', { kind: 'prices', csv: prices + row + '\r\n', apply: true });
    assert.equal(r.json?.applied ?? r.json?.data?.applied, false, row + ' ' + r.text.slice(0, 150));
  }
  assert.equal(sql(DB, 'select (select count(*) from products) || \'/\' || (select count(*) from market_prices) || \'/\' || (select count(*) from stock_movements)'), before, 'nothing changed');
  // Staff without the right role cannot import at all.
  assert.equal((await run(staff, 'import', { kind: 'prices', csv: prices, apply: true })).status >= 400, true);
  // A very large body is refused before it is read.
  const big = await api('admin/import', { body: { kind: 'catalogue', csv: 'x'.repeat(6_000_000) }, cookie: owner });
  assert.ok([400, 413].includes(big.status), 'oversized body ' + big.status);
});
