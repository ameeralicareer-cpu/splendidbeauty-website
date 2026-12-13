// Expense ledger and profit-and-loss report (migration 0021 expenses and profit report).
// Synthetic fixtures only: none of these numbers are real prices or costs.
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../../supabase/', import.meta.url));
const DB = 'sb_finance';
const base = ['-X', '-q', '-t', '-A', '-v', 'ON_ERROR_STOP=1'];
const psql = (args, db = DB) => execFileSync('psql', [...base, '-d', db, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const sql = (q, db) => psql(['-c', q], db);
const files = (dir) => readdirSync(root + dir).filter((f) => f.endsWith('.sql')).sort().map((f) => root + dir + '/' + f);
function wrap(who, q) {
  const role = who === null ? 'anon' : who === 'server' ? 'service_role' : 'authenticated';
  const claims = who && who !== 'server' ? JSON.stringify({ sub: who.id, aal: who.aal ?? 'aal1', amr: [{ method: 'totp', timestamp: who.stale ? 1000 : Math.floor(Date.now() / 1000) }] }) : '{}';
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
const stale = { ...owner, stale: true };

test.before(() => {
  sql(`drop database if exists ${DB} with (force)`, 'postgres');
  sql(`create database ${DB}`, 'postgres');
  psql(['-f', root + 'test-support/supabase_shim.sql']);
  for (const f of files('migrations')) psql(['-1', '-f', f]);
  for (const u of [owner, admin, staff]) sql(`insert into auth.users (id) values ('${u.id}')`);
  sql(`insert into role_assignments (user_id, role) values ('${owner.id}','owner'), ('${admin.id}','admin'), ('${staff.id}','staff_orders')`);
  sql(`update markets set supported = true where country in ('GB')`);
  loc = sql(`insert into stock_locations (code, name, country) values ('T','Test shelf','GB') returning id`);
  sql(`insert into products (code, slug, legacy_url, title, status) values ('SB-FN-A','fn-a','/products/fn-a','Item A','published')`);
  ids.A = sql(`insert into variants (product_id, sku, option_label) select id, 'SB-FN-A-1', 'One' from products where code = 'SB-FN-A' returning id`);
  priceOf(ids.A, 10000);
  as(staff, `select adjust_stock('${ids.A}','${loc}',50,'count','t-A')`);
});

test('expenses are owner-only, validated, audited, and voiding needs a fresh sign-in and a reason', () => {
  const e = (o) => JSON.stringify({ incurred_on: '2026-12-01', category: 'software', currency: 'GBP', amount_minor: 1500, ...o }).replace(/'/g, "''");
  for (const who of [admin, staff, null]) denied(who, `select admin_expense_save('${e({})}')`);
  const id = as(owner, `select admin_expense_save('${e({ supplier: 'Test supplier' })}')`);
  for (const bad of [{ amount_minor: 0 }, { amount_minor: -5 }, { category: 'gifts' }, { currency: 'ZZZ' }, { incurred_on: 'not-a-date' }, { amount_minor: 'abc' }])
    assert.throws(() => as(owner, `select admin_expense_save('${e(bad)}')`), /invalid_value/, JSON.stringify(bad));
  denied(admin, `select admin_expense_list()`);
  assert.equal(JSON.parse(as(owner, `select admin_expense_list('2026-12-01','2026-12-31')`)).length, 1);
  assert.throws(() => as(stale, `select admin_expense_void('${id}', 'entered twice by mistake')`), /recent_sign_in_required/);
  assert.throws(() => as(owner, `select admin_expense_void('${id}', 'x')`), /reason_required/);
  as(owner, `select admin_expense_void('${id}', 'entered twice by mistake')`);
  assert.throws(() => as(owner, `select admin_expense_void('${id}', 'entered twice by mistake')`), /unknown_item/);
  assert.ok(Number(sql(`select count(*) from audit_events where entity = 'expenses'`)) >= 2);
});

test('profit report: per currency, refunds subtracted, orders without a cost basis are counted not guessed, voided expenses ignored, owner only', () => {
  const o = JSON.parse(as('server', `select create_order('${JSON.stringify({ idempotency_key: 'finance-test-key-0001', access_token_hash: 'a'.repeat(64), email: 'buyer@example.test', full_name: 'Test Buyer',
    country: 'GB', shipping: { line1: '1 Test Street', city: 'Testville', postcode: 'T1 1TT' }, items: [{ sku: 'SB-FN-A-1', quantity: 2 }] })}'::jsonb)`));
  const id = sql(`select id from orders where number = '${o.number}'`);
  sql(`update orders set status = 'paid', paid_at = '2026-12-02T10:00:00Z' where id = '${id}'`);
  sql(`insert into payment_transactions (transaction_id, order_id, kind, amount_minor, currency, status) values ('cap-fn-1','${id}','capture',20000,'GBP','COMPLETED'), ('ref-fn-1','${id}','refund',2500,'GBP','COMPLETED')`);
  as(owner, `select admin_expense_save('{"incurred_on":"2026-12-03","category":"advertising","currency":"GBP","amount_minor":4000}')`);
  denied(admin, `select admin_profit_report('2026-12-01','2026-12-31')`); denied(null, `select admin_profit_report()`);
  const r = JSON.parse(as(owner, `select admin_profit_report('2026-12-01','2026-12-31')`)).currencies.find((c) => c.currency === 'GBP');
  assert.equal(r.orders, 1); assert.equal(r.revenue_minor, 20000); assert.equal(r.refunded_minor, 2500); assert.equal(r.net_revenue_minor, 17500);
  assert.equal(r.orders_without_cost_basis, 1); assert.equal(r.orders_with_cost_basis, 0); assert.equal(r.complete, false);
  assert.equal(r.expenses_minor, 4000, 'the voided expense is ignored'); assert.equal(r.expenses_by_category.advertising, 4000);
  assert.equal(r.estimated_profit_after_expenses_minor, -4000, 'no cost basis: nothing is invented, expenses stand alone');
  const outside = JSON.parse(as(owner, `select admin_profit_report('2026-11-01','2026-11-30')`));
  assert.equal(outside.currencies.length, 0);
});
