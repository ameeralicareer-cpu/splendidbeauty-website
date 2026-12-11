// Parcel-level shipping rules, mixed baskets, bulk rules and order profit (migration 0019).
// Synthetic fixtures only: none of these numbers are real prices or costs.
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../../supabase/', import.meta.url));
const DB = 'sb_shipping';
const base = ['-X', '-q', '-t', '-A', '-v', 'ON_ERROR_STOP=1'];
const psql = (args, db = DB) => execFileSync('psql', [...base, '-d', db, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const sql = (q, db) => psql(['-c', q], db);
const files = (dir) => readdirSync(root + dir).filter((f) => f.endsWith('.sql')).sort().map((f) => root + dir + '/' + f);
function wrap(who, q) {
  const role = who === null ? 'anon' : who === 'server' ? 'service_role' : 'authenticated';
  const claims = who && who !== 'server' ? JSON.stringify({ sub: who.id, aal: who.aal ?? 'aal1' }) : '{}';
  return `begin; set local role ${role}; set local request.jwt.claims = '${claims}'; ${q}; commit;`;
}
const as = (who, q) => sql(wrap(who, q));
const denied = (who, q, pattern = /permission denied|row-level security|not_authorised/) =>
  assert.throws(() => as(who, q), (e) => pattern.test(String(e.stderr)), `expected refusal: ${q}`);
const user = (n, aal) => ({ id: `00000000-0000-0000-0000-0000000000${n}`, aal });
const owner = user('01', 'aal2'), admin = user('02', 'aal2'), staff = user('21', 'aal2');
let loc, keyN = 0;

const order = (items, code) => JSON.parse(as('server', `select create_order('${JSON.stringify({
  idempotency_key: 'pricing-test-key-' + String(++keyN).padStart(4, '0'), access_token_hash: 'a'.repeat(64), email: 'buyer@example.test', full_name: 'Test Buyer',
  country: 'GB', shipping: { line1: '1 Test Street', city: 'Testville', postcode: 'T1 1TT' }, items, discount_code: code }).replace(/'/g, "''")}'::jsonb)`));
const priceOf = (v, amount, state = 'approved', country = 'GB', cur = 'GBP', tier = 'retail', qty = 1) =>
  sql(`insert into market_prices (variant_id, country, currency, amount_minor, tier, min_qty, state, approved_at) values ('${v}','${country}','${cur}',${amount},'${tier}',${qty},'${state}', ${state === 'approved' ? 'now()' : 'null'}) returning id`);
const ids = {};

test.before(() => {
  sql(`drop database if exists ${DB} with (force)`, 'postgres');
  sql(`create database ${DB}`, 'postgres');
  psql(['-f', root + 'test-support/supabase_shim.sql']);
  for (const f of files('migrations')) psql(['-1', '-f', f]);
  for (const u of [owner, admin, staff]) sql(`insert into auth.users (id) values ('${u.id}')`);
  sql(`insert into role_assignments (user_id, role) values ('${owner.id}','owner'), ('${admin.id}','admin'), ('${staff.id}','staff_orders')`);
  sql(`update markets set supported = true where country in ('GB')`);
  loc = sql(`insert into stock_locations (code, name, country) values ('T','Test shelf','GB') returning id`);
  for (const k of ['S', 'P', 'X']) {
    sql(`insert into products (code, slug, legacy_url, title, status) values ('SB-SH-${k}','sh-${k}','/products/sh-${k}','Item ${k}','published')`);
    ids[k] = sql(`insert into variants (product_id, sku, option_label) select id, 'SB-SH-${k}-1', 'One' from products where code = 'SB-SH-${k}' returning id`);
    priceOf(ids[k], 10000);
    as(staff, `select adjust_stock('${ids[k]}','${loc}',50,'count','t-${k}')`);
  }
  as(owner, `select admin_pricing_config_save('{"settings":{"min_margin_percent":20},"fx":[{"currency":"GBP","pkr_per_unit":300}]}')`);
  as(owner, `select admin_cost_save('{"rows":[{"market":"UK","line_key":"line_single","min_qty":1,"unit_cost":700,"shipping_cost":300},{"market":"UK","line_key":"line_single","min_qty":300,"unit_cost":600,"shipping_cost":300},{"market":"UK","line_key":"line_pair","min_qty":1,"unit_cost":1400,"shipping_cost":300}]}')`);
  as(owner, `select admin_cost_map_save('{"rows":[{"sku":"SB-SH-S-1","line_key":"line_single","shipping_class":""},{"sku":"SB-SH-P-1","line_key":"line_pair"}]}')`).toString();
});

const quote = (lines, method = null) => JSON.parse(as(owner, `select admin_ship_quote('GB', '${JSON.stringify(lines)}'::jsonb, ${method ? `'${method}'` : 'null'})`));

test('shipping rules are owner-only and refuse bad input', () => {
  for (const who of [admin, staff, null]) {
    denied(who, `select admin_shipping_get()`); denied(who, `select admin_shipping_save('{}')`); denied(who, `select admin_ship_quote('GB','[]')`);
    denied(who, `select admin_cost_map_summary()`); denied(who, `select admin_cost_map_confirm('x', true)`); denied(who, `select admin_order_margin(gen_random_uuid())`);
  }
  for (const t of ['shipping_classes', 'shipping_methods', 'shipping_rates']) for (const who of [null, admin, owner, 'server']) denied(who, `select * from ${t}`);
  assert.throws(() => as(owner, `select admin_shipping_save('{"classes":[{"key":"Bad Key!","label":"x"}]}')`));
});

test('parcel capacity by product class: one parcel cost covers up to its capacity, beyond the confirmed range there is no guess', () => {
  as(owner, `select admin_shipping_save('${JSON.stringify({
    classes: [{ key: 'single', label: 'Single scissors', parcel_capacity: 4 }, { key: 'pair', label: 'Pairs and kits', parcel_capacity: 2 }],
    methods: [{ country: 'GB', method_key: 'standard', label: 'Standard', is_default: true }],
    rates: [{ country: 'GB', method_key: 'standard', class_key: 'single', basis: 'per_parcel', amount_minor: 250, max_parcels: 1, confirmed: true },
            { country: 'GB', method_key: 'standard', class_key: 'pair', basis: 'per_parcel', amount_minor: 250, max_parcels: 1, confirmed: true }] })}')`);
  assert.equal(as(owner, `select admin_cost_line_class_set('line_single', 'single')`), '1');
  as(owner, `select admin_cost_line_class_set('line_pair', 'pair')`);
  for (const q of [1, 2, 4]) { const r = quote([{ sku: 'SB-SH-S-1', qty: q }]); assert.equal(r.total_minor, 250, `${q} single in one parcel`); assert.equal(r.parcels, 1); assert.equal(r.assessable, true); }
  for (const q of [1, 2]) assert.equal(quote([{ sku: 'SB-SH-P-1', qty: q }]).total_minor, 250);
  let r = quote([{ sku: 'SB-SH-S-1', qty: 5 }]); assert.equal(r.assessable, false); assert.ok(r.flags.includes('shipping_rate_missing'), 'five pieces need a second parcel the owner has not priced');
  r = quote([{ sku: 'SB-SH-P-1', qty: 3 }]); assert.equal(r.assessable, false);
  // The owner extends the confirmed rule to several parcels: arithmetic only, per class capacity.
  as(owner, `select admin_shipping_save('${JSON.stringify({ rates: JSON.parse(as(owner, 'select admin_shipping_get()')).rates.map((x) => ({ ...x, max_parcels: 5 })) })}')`);
  r = quote([{ sku: 'SB-SH-S-1', qty: 5 }]); assert.equal(r.parcels, 2); assert.equal(r.total_minor, 500);
  assert.equal(quote([{ sku: 'SB-SH-P-1', qty: 3 }]).total_minor, 500);
});

test('mixed baskets are costed class by class; unmapped items are named; unconfirmed rates are flagged', () => {
  let r = quote([{ sku: 'SB-SH-S-1', qty: 4 }, { sku: 'SB-SH-P-1', qty: 2 }]);
  assert.equal(r.total_minor, 500); assert.equal(r.parcels, 2); assert.ok(r.flags.includes('mixed_classes_separate_parcels')); assert.equal(r.breakdown.length, 2);
  r = quote([{ sku: 'SB-SH-S-1', qty: 1 }, { sku: 'SB-SH-X-1', qty: 1 }]);
  assert.deepEqual(r.unmapped_skus, ['SB-SH-X-1']); assert.ok(r.flags.includes('shipping_class_unset')); assert.equal(r.assessable, false, 'an unclassified item has no rate of its own');
  const rates = JSON.parse(as(owner, 'select admin_shipping_get()')).rates;
  as(owner, `select admin_shipping_save('${JSON.stringify({ rates: rates.map((x) => ({ ...x, confirmed: false })) })}')`);
  assert.ok(quote([{ sku: 'SB-SH-S-1', qty: 1 }]).flags.includes('shipping_unconfirmed'));
  as(owner, `select admin_shipping_save('${JSON.stringify({ rates: rates.map((x) => ({ ...x, confirmed: true })) })}')`);
});

test('bulk whole-order rule and a second method per country', () => {
  as(owner, `select admin_shipping_save('${JSON.stringify({
    methods: [{ country: 'GB', method_key: 'express', label: 'Express', is_default: false }],
    rates: [{ country: 'GB', method_key: 'standard', basis: 'per_order', min_qty: 100, amount_minor: 4000, confirmed: false },
            { country: 'GB', method_key: 'express', class_key: 'single', basis: 'per_item', amount_minor: 900, confirmed: true }] })}')`);
  const bulk = quote([{ sku: 'SB-SH-S-1', qty: 150 }]);
  assert.equal(bulk.total_minor, 4000); assert.equal(bulk.assessable, true); assert.ok(bulk.flags.includes('shipping_unconfirmed'));
  assert.equal(quote([{ sku: 'SB-SH-S-1', qty: 3 }], 'express').total_minor, 2700);
  assert.equal(quote([{ sku: 'SB-SH-S-1', qty: 3 }]).method, 'standard', 'default method');
  assert.equal(sql(`select count(*) from shipping_methods where country = 'GB' and is_default`), '1');
});

test('margin uses parcel rules: per-unit delivery follows the parcels, uncovered bulk quantities are not assessable until a rule exists', () => {
  const margin = (qty, price = 5000) => JSON.parse(sql(`select app.price_margin('${ids.S}', 'GB', ${qty}, ${price})`));
  // Quantity 1 and 4: one parcel shared by up to four pieces.
  as(owner, `select admin_shipping_save('${JSON.stringify({ rates: JSON.parse(as(owner, 'select admin_shipping_get()')).rates.filter((x) => x.basis === 'per_order').map((x) => ({ id: x.id, delete: true })) })}')`);
  assert.equal(margin(1).delivery_minor, 250); assert.equal(margin(4).delivery_minor, 63);
  let r = margin(300); assert.equal(r.assessable, false); assert.ok(r.flags.includes('shipping_rate_missing'));
  as(owner, `select admin_shipping_save('${JSON.stringify({ rates: [{ country: 'GB', method_key: 'standard', basis: 'per_order', min_qty: 100, amount_minor: 3000, confirmed: true }] })}')`);
  r = margin(300); assert.equal(r.assessable, true); assert.equal(r.delivery_minor, 10);
  assert.ok(JSON.parse(as(owner, `select admin_margin_report('GB')`)).every((x) => Array.isArray(x.flags)));
});

test('order profit uses real lines, parcel shipping and the payment fee; cost mapping confirmation by line', () => {
  const o = order([{ sku: 'SB-SH-S-1', quantity: 2 }]);
  const id = sql(`select id from orders where number = '${o.number}'`);
  const m = JSON.parse(as(owner, `select admin_order_margin('${id}')`));
  assert.equal(m.assessable, true); assert.equal(m.shipping_minor, 250); assert.equal(m.cost_minor, 666);
  assert.equal(m.profit_minor, m.revenue_minor - m.cost_minor - m.shipping_minor - m.fee_minor);
  assert.ok(m.flags.includes('fee_unconfirmed') && m.flags.includes('mapping_provisional'));
  const summary = JSON.parse(as(owner, 'select admin_cost_map_summary()'));
  assert.equal(summary.find((x) => x.line_key === 'line_single').confirmed, 0);
  assert.equal(as(owner, `select admin_cost_map_confirm('line_single', true, 'checked against the photos')`), '1');
  assert.equal(JSON.parse(as(owner, 'select admin_cost_map_summary()')).find((x) => x.line_key === 'line_single').confirmed, 1);
  assert.ok(!JSON.parse(as(owner, `select admin_order_margin('${id}')`)).flags.includes('mapping_provisional'));
  assert.equal(sql(`select count(*) from audit_events where action in ('cost_map_confirmed','shipping_config_saved','cost_line_class_set')`) > '0', true);
});
