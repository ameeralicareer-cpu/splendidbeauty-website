// Quantity discounts, one-discount-only rule, private margin checks and availability states (migration 0017).
// Synthetic fixtures only: none of these numbers are real prices or costs.
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../../supabase/', import.meta.url));
const DB = 'sb_pricing';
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
  sql(`update markets set supported = true where country in ('GB', 'DE')`);
  loc = sql(`insert into stock_locations (code, name, country) values ('T','Test shelf','GB') returning id`);
  for (const [k, title, pre] of [['A', 'Counted item', false], ['B', 'Uncounted item', false], ['C', 'Preorder item', true], ['D', 'Other item', false]]) {
    sql(`insert into products (code, slug, legacy_url, title, status) values ('SB-PT-${k}','pt-${k}','/products/pt-${k}','${title}','published')`);
    ids[k] = sql(`insert into variants (product_id, sku, option_label, preorder_enabled) select id, 'SB-PT-${k}-1', 'One', ${pre} from products where code = 'SB-PT-${k}' returning id`);
    ids['p' + k] = sql(`select id from products where code = 'SB-PT-${k}'`);
    priceOf(ids[k], 10000);
  }
  as(staff, `select adjust_stock('${ids.A}','${loc}',50,'count','t1')`);
  as(staff, `select adjust_stock('${ids.D}','${loc}',50,'count','t2')`);
  sql(`insert into discount_codes (code, percent, active) values ('TEST10', 10, true), ('TEST20', 20, true)`);
});

test('quantity discounts: draft does nothing, approved applies per product line, most specific rule wins', () => {
  const before = order([{ sku: 'SB-PT-A-1', quantity: 3 }]);
  assert.equal(before.discount_minor, 0, 'seeded rules are drafts');
  const rules = JSON.parse(as(admin, 'select admin_qty_rule_list()'));
  assert.ok(rules.every((r) => r.state === 'draft'));
  denied(admin, `select admin_qty_rule_approve('${rules[0].id}')`);
  for (const r of rules) as(owner, `select admin_qty_rule_approve('${r.id}')`);
  const three = order([{ sku: 'SB-PT-A-1', quantity: 3 }]);
  assert.equal(three.subtotal_minor, 30000); assert.equal(three.discount_minor, 3000); assert.equal(three.total_minor, 27000);
  assert.equal(order([{ sku: 'SB-PT-A-1', quantity: 5 }]).discount_minor, 7500);
  assert.equal(order([{ sku: 'SB-PT-A-1', quantity: 1 }]).discount_minor, 0);
  assert.equal(order([{ sku: 'SB-PT-A-1', quantity: 10 }]).discount_minor, 15000, '5 to 15 is 15%');
  // A product-specific rule overrides the global rule for that product only.
  const rid = as(admin, `select admin_qty_rule_save('{"product_code":"SB-PT-D","min_qty":2,"max_qty":4,"percent":5}')`);
  as(owner, `select admin_qty_rule_approve('${rid}')`);
  assert.equal(order([{ sku: 'SB-PT-D-1', quantity: 2 }]).discount_minor, 1000);
  assert.equal(order([{ sku: 'SB-PT-A-1', quantity: 2 }]).discount_minor, 2000);
  assert.throws(() => as(admin, `select admin_qty_rule_save('{"min_qty":3,"max_qty":4,"percent":60}')`), /check/);
  assert.throws(() => sql(`insert into qty_discount_rules (min_qty, max_qty, percent, state) values (3, 6, 12, 'approved')`), /no_overlapping_rules/);
  // Visitors may read the approved retail rules only.
  const pub = JSON.parse(as(null, `select storefront_qty_discounts('GB')`));
  assert.ok(pub.length >= 3 && pub.every((r) => Object.keys(r).sort().join() === 'max_qty,min_qty,percent,product_code'));
  denied(null, 'select * from qty_discount_rules');
  denied(staff, 'select admin_qty_rule_approve(gen_random_uuid())');
});

test('one discount only: the better of quantity discount and code, or code refused', () => {
  const q3 = [{ sku: 'SB-PT-A-1', quantity: 3 }];
  const same = order(q3, 'TEST10');
  assert.equal(same.discount_minor, 3000, 'not 20%: they do not stack');
  assert.equal(order(q3, 'TEST20').discount_minor, 6000);
  assert.equal(sql(`select discount_basis from orders where number = '${order(q3, 'TEST20').number}'`), 'code');
  assert.equal(sql(`select discount_basis from orders where number = '${order(q3).number}'`), 'quantity');
  assert.equal(order([{ sku: 'SB-PT-A-1', quantity: 1 }], 'TEST10').discount_minor, 1000, 'code alone still works');
  sql(`update pricing_settings set discount_stacking = 'refuse_code'`);
  assert.throws(() => order(q3, 'TEST10'), /discount_not_combinable/);
  assert.equal(order([{ sku: 'SB-PT-A-1', quantity: 1 }], 'TEST10').discount_minor, 1000);
  sql(`update pricing_settings set discount_stacking = 'best_of'`);
  // A browser cannot supply prices or discounts.
  assert.equal(order([{ sku: 'SB-PT-A-1', quantity: 2, unit_minor: 1, discount_minor: 99999 }]).total_minor, 18000);
});

test('availability: uncounted stock is unconfirmed and cannot be bought; counted zero is out of stock; pre-order only where enabled', () => {
  const status = Object.fromEntries(JSON.parse(as(null, `select storefront_catalogue('GB')`)).flatMap((p) => p.variants.map((v) => [v.sku, v.availability])));
  assert.equal(status['SB-PT-A-1'], 'in_stock'); assert.equal(status['SB-PT-B-1'], 'unconfirmed'); assert.equal(status['SB-PT-C-1'], 'preorder');
  assert.throws(() => order([{ sku: 'SB-PT-B-1', quantity: 1 }]), /insufficient_stock/);
  denied(null, `select admin_confirm_zero_stock('${ids.B}','${loc}')`);
  as(staff, `select admin_confirm_zero_stock('${ids.B}','${loc}')`);
  assert.equal(JSON.parse(as(null, `select storefront_catalogue('GB', array['SB-PT-B'])`))[0].variants[0].availability, 'out_of_stock');
  assert.throws(() => order([{ sku: 'SB-PT-B-1', quantity: 1 }]), /insufficient_stock/);
  const pre = order([{ sku: 'SB-PT-C-1', quantity: 1 }]);
  assert.equal(pre.has_preorder, true); assert.equal(pre.items[0].preorder_working_days, 20);
});

test('margins: private, flags a loss, refuses approval without a written reason, suggests a price', () => {
  as(owner, `select admin_pricing_config_save('{"settings":{"min_margin_percent":20},"fx":[{"currency":"GBP","pkr_per_unit":300}],"delivery":[{"country":"GB","amount_minor":100}]}')`);
  as(owner, `select admin_cost_save('{"rows":[{"market":"UK","line_key":"test_line","min_qty":1,"unit_cost":700,"shipping_cost":300}]}')`);
  as(owner, `select admin_cost_map_save('{"rows":[{"sku":"SB-PT-D-1","line_key":"test_line","confirmed":false}]}')`);
  const low = priceOf(ids.D, 400, 'draft', 'GB', 'GBP', 'retail', 2);
  const report = JSON.parse(as(owner, `select admin_margin_report('GB', null, 'draft')`));
  const row = report.find((r) => r.sku === 'SB-PT-D-1' && r.min_qty === 2);
  assert.equal(row.assessable, true);
  assert.ok(row.flags.includes('loss') && row.flags.includes('mapping_provisional') && row.flags.includes('fee_unconfirmed'));
  assert.equal(row.cost_minor, 333); assert.equal(row.delivery_minor, 100); assert.equal(row.fee_minor, 42); assert.equal(row.profit_minor, -75);
  assert.ok(row.suggested_minor > row.cost_minor + row.delivery_minor && row.suggested_minor % 100 === 99);
  assert.ok(JSON.parse(as(owner, `select admin_margin_report('GB', null, null, true)`)).every((r) => r.flags.includes('loss') || r.flags.includes('low_margin')));
  assert.throws(() => as(owner, `select approve_price('${low}')`), /below_margin_threshold/);
  assert.throws(() => as(owner, `select approve_price('${low}', 'ok')`), /below_margin_threshold/);
  assert.equal(sql(`select state from market_prices where id = '${low}'`), 'draft', 'never approved by itself');
  as(owner, `select approve_price('${low}', 'Clearance of old stock, owner decision')`);
  assert.equal(sql(`select count(*) from audit_events where action = 'price_approved_below_margin'`), '1');
  // Prices with no cost data are not blocked and not guessed at.
  const unknown = JSON.parse(as(owner, `select admin_margin_report('GB')`)).find((r) => r.sku === 'SB-PT-A-1');
  assert.deepEqual(unknown.flags, ['no_cost_mapping']);
  // A discount rule that pushes mapped prices below the threshold needs a reason too.
  as(owner, `select admin_cost_save('{"rows":[{"market":"UK","line_key":"test_line","min_qty":20,"unit_cost":20000,"shipping_cost":300}]}')`);
  const rid = as(admin, `select admin_qty_rule_save('{"product_code":"SB-PT-D","min_qty":20,"max_qty":30,"percent":40}')`);
  assert.throws(() => as(owner, `select admin_qty_rule_approve('${rid}')`), /below_margin_threshold/);
  as(owner, `select admin_qty_rule_retire('${rid}')`);
  // Only the owner sees any of it.
  for (const who of [admin, staff, null]) denied(who, `select admin_margin_report()`);
  for (const t of ['cost_reference', 'cost_line_map', 'fx_rates', 'payment_fees', 'delivery_cost', 'pricing_settings', 'cost_country_market'])
    for (const who of [null, admin, owner, 'server']) denied(who, `select * from ${t}`);
  denied(admin, `select admin_pricing_config_get()`); denied(admin, `select admin_cost_map_list()`);
});

test('delivery cost basis is never assumed: per order, per parcel and per item give different margins; targets are per country', () => {
  const margin = (qty, price = 5000) => JSON.parse(sql(`select app.price_margin('${ids.D}', 'GB', ${qty}, ${price})`));
  const set = (d) => as(owner, `select admin_pricing_config_save('${JSON.stringify({ delivery: [{ country: 'GB', amount_minor: 100, ...d }] })}')`);
  as(owner, `select admin_cost_save('{"rows":[{"market":"UK","line_key":"test_line","min_qty":100,"unit_cost":300,"shipping_cost":0}]}')`);
  set({});
  let r = margin(100); assert.equal(r.delivery_minor, 100); assert.ok(r.flags.includes('delivery_basis_unconfirmed'), 'unknown basis: dearest reading, flagged');
  set({ basis: 'per_item', confirmed: true }); r = margin(100); assert.equal(r.delivery_minor, 100); assert.ok(!r.flags.includes('delivery_unconfirmed'));
  set({ basis: 'per_order', confirmed: true }); assert.equal(margin(100).delivery_minor, 1); assert.equal(margin(1).delivery_minor, 100);
  set({ basis: 'per_parcel', items_per_parcel: 10, confirmed: true }); assert.equal(margin(100).delivery_minor, 10); assert.equal(margin(5).delivery_minor, 20);
  assert.ok(JSON.parse(as(owner, 'select admin_pricing_config_get()')).delivery[0].basis === 'per_parcel');
  // A country's own profit target replaces the global one for that country only.
  as(owner, `select admin_pricing_config_save('{"targets":[{"country":"GB","min_margin_percent":90}]}')`);
  assert.ok(margin(100, 1000).flags.includes('low_margin'));
  as(owner, `select admin_pricing_config_save('{"targets":[{"country":"GB","min_margin_percent":""}]}')`);
  assert.ok(!margin(100, 1000).flags.includes('low_margin'));
  denied(admin, `select admin_pricing_config_save('{"targets":[]}')`); denied(null, 'select * from pricing_targets');
});
