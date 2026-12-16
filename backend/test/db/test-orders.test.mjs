// Migration 0034: synthetic test orders never reach business reports. Synthetic fixtures only.
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../../supabase/', import.meta.url));
const DB = 'sb_testorders';
const base = ['-X', '-q', '-t', '-A', '-v', 'ON_ERROR_STOP=1'];
const psql = (args, db = DB) => execFileSync('psql', [...base, '-d', db, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const sql = (q, db) => psql(['-c', q], db);
const files = (dir) => readdirSync(root + dir).filter((f) => f.endsWith('.sql')).sort().map((f) => root + dir + '/' + f);
const owner = { id: '00000000-0000-0000-0000-000000000001' };
const asOwner = (q) => JSON.parse(sql(`begin; set local role authenticated; set local request.jwt.claims = '${JSON.stringify({ sub: owner.id, aal: 'aal2', amr: [{ method: 'totp', timestamp: Math.floor(Date.now() / 1000) }] })}'; select (${q})::text; commit;`).split('\n').filter((l) => l.startsWith('{') || l.startsWith('['))[0]);
let loc, priceId, partner, n = 0, G, T;

function order(sku, status, total, withCapture) {
  const num = 'SB-X' + String(++n).padStart(5, '0');
  const oid = sql(`insert into orders (number, status, email, full_name, ship_to, country, currency, currency_exponent, subtotal_minor, total_minor, provider, idempotency_key, request_hash, access_token_hash, paid_at, partner_id)
    values ('${num}','${status}','b@example.test','Buyer','{}'::jsonb,'GB','GBP',2,${total},${total},'paypal','idem-${num}-aaaaa','h','${'a'.repeat(64)}', now(), '${partner}') returning id`);
  const v = sql(`select id from variants where sku = '${sku}'`);
  sql(`insert into order_items (order_id, variant_id, sku, title, option_label, quantity, unit_minor, line_minor, price_id) values ('${oid}','${v}','${sku}','Item','One',1,${total},${total},'${priceId}')`);
  if (withCapture) sql(`insert into payment_transactions (transaction_id, order_id, kind, status, amount_minor, currency) values ('cap-${num}','${oid}','capture','COMPLETED',${total},'GBP')`);
  sql(`insert into commissions (partner_id, source_key, order_id, currency, currency_exponent, base_minor, percent, amount_minor, status) values ('${partner}','order:${oid}','${oid}','GBP',2,${total},10,${total / 10},'approved')`);
  return { oid, num };
}

test.before(() => {
  sql(`drop database if exists ${DB} with (force)`, 'postgres');
  sql(`create database ${DB}`, 'postgres');
  psql(['-f', root + 'test-support/supabase_shim.sql']);
  for (const f of files('migrations').filter((x) => !x.includes('0034_') && !x.includes('0035_') && !x.includes('0037_'))) psql(['-1', '-f', f]);
  sql(`insert into auth.users (id) values ('${owner.id}')`);
  sql(`insert into role_assignments (user_id, role) values ('${owner.id}','owner')`);
  loc = sql(`insert into stock_locations (code, name, country) values ('T','Test shelf','GB') returning id`);
  for (const [code, sku] of [['SB-RG-A', 'SB-RG-A-1'], ['SB-ZZ-T', 'SB-ZZ-T-1']]) {
    sql(`insert into products (code, slug, legacy_url, title, status) values ('${code}','${code.toLowerCase()}','/products/${code.toLowerCase()}','Item ${code}','draft')`);
    const v = sql(`insert into variants (product_id, sku, option_label) select id, '${sku}', 'One' from products where code = '${code}' returning id`);
    sql(`insert into inventory_balances (variant_id, location_id, on_hand) values ('${v}','${loc}',5)`);
  }
  sql(`update markets set supported = true where country = 'GB'`);
  priceId = sql(`insert into market_prices (variant_id, country, currency, amount_minor, tier, min_qty, state, approved_at) select id, 'GB','GBP',500,'retail',1,'approved', now() from variants where sku = 'SB-RG-A-1' returning id`);
  sql(`insert into accounts (kind, name, email) values ('affiliate','Test Partner','partner@example.test')`);
  partner = sql(`insert into partners (kind, account_id, code, commission_percent, status) select 'affiliate', id, 'TESTP1', 10, 'approved' from accounts where email = 'partner@example.test' returning id`);
  // Orders that exist BEFORE the migration, as on staging: one genuine, one test, both without any special marking.
  G = order('SB-RG-A-1', 'paid', 1000, false);
  T = order('SB-ZZ-T-1', 'paid', 2000, true);
  sql(`insert into payment_transactions (transaction_id, order_id, kind, status, amount_minor, currency) values ('ref-${T.num}','${T.oid}','refund','COMPLETED',500,'GBP')`);
  order('SB-RG-A-1', 'payment_review', 700, true);
  order('SB-ZZ-T-1', 'payment_review', 700, true);
  psql(['-1', '-f', root + 'migrations/0034_test_order_exclusion.sql']);
});

test('existing test orders are marked, genuine ones are not, and the flag is permanent', () => {
  assert.equal(sql(`select is_test from orders where id = '${G.oid}'`), 'f');
  assert.equal(sql(`select is_test from orders where id = '${T.oid}'`), 't');
  assert.throws(() => sql(`update orders set is_test = false where id = '${T.oid}'`), (e) => /test_flag_is_permanent/.test(String(e.stderr)));
});

test('a new order containing a test instrument is marked automatically, with no manual step', () => {
  const x = order('SB-ZZ-T-1', 'paid', 300, true);
  assert.equal(sql(`select is_test from orders where id = '${x.oid}'`), 't');
  const y = order('SB-RG-A-1', 'paid', 300, true);
  assert.equal(sql(`select is_test from orders where id = '${y.oid}'`), 'f');
  sql(`delete from commissions where order_id in ('${x.oid}','${y.oid}')`);
  sql(`update orders set status = 'cancelled', paid_at = null where id in ('${x.oid}','${y.oid}')`);
});

test('profit report and order list count only genuine orders and commissions', () => {
  const r = asOwner(`public.admin_profit_report(null, null, null)`);
  const p = r.currencies[0].periods[0];
  assert.equal(p.orders, 1);
  assert.equal(p.revenue_minor, 1000);
  assert.equal(p.refunded_minor, 0);
  assert.equal(p.commissions_minor, 170); // genuine paid order 100 plus the genuine order in review 70; no test commission
  const rows = asOwner(`public.admin_orders_profit(null, null)`);
  assert.deepEqual(rows.map((x) => x.order), [G.num]);
});

test('analytics leave out test sales, test stock and test commissions', () => {
  const a = asOwner(`public.admin_analytics(null, null)`);
  assert.equal(a.sales_by_country[0].orders, 1);
  assert.equal(a.sales_by_country[0].gross_minor, 1000);
  assert.deepEqual(a.best_sellers.map((x) => x.sku), ['SB-RG-A-1']);
  assert.ok(!a.inventory.some((x) => x.sku.startsWith('SB-ZZ-')));
  assert.ok(a.inventory.some((x) => x.sku === 'SB-RG-A-1'));
  assert.equal(a.partners[0].commission_minor, 170);
});

test('reconciliation and operational alerts ignore test orders', () => {
  const rec = asOwner(`public.admin_reconciliation(30)`);
  const nums = rec.map((x) => x.order);
  assert.ok(nums.includes(G.num), 'the genuine order without a capture is still reported');
  assert.ok(!nums.includes(T.num), 'the test order is not');
  const ex = asOwner(`public.admin_ops_exceptions()`);
  assert.equal(ex.orders_in_payment_review, 1);
  assert.equal(ex.refunds_or_reversals_last_7_days, 0);
});

test('partner balances and payouts never include test commissions', () => {
  const list = asOwner(`public.admin_partner_list()`);
  assert.equal(list[0].retail_sales, 3); // three genuine orders; the three test orders are not counted
  assert.equal(list[0].balances[0].approved_unpaid_minor, 170);
  sql(`select 1`); // payout runs as the owner and takes only the genuine amount
  sql(`begin; set local role authenticated; set local request.jwt.claims = '${JSON.stringify({ sub: owner.id, aal: 'aal2', amr: [{ method: 'totp', timestamp: Math.floor(Date.now() / 1000) }] })}'; select public.admin_payout_create('${partner}', 'GBP'); commit;`);
  assert.equal(sql(`select amount_minor from payouts`), '170');
  assert.equal(sql(`select count(*) from commissions c join orders o on o.id = c.order_id where o.is_test and c.payout_id is not null`), '0');
});

test('the other reports still run and show no test customers', () => {
  for (const q of ['public.admin_campaign_report(null, null)', 'public.admin_discount_report(null, null)', 'public.admin_retention_report(null, null)', 'public.admin_segments(null)']) asOwner(q);
  assert.equal(sql(`select orders from app.customers() where email = 'b@example.test'`), sql(`select count(*) from orders where not is_test and email = 'b@example.test' and status in ('paid','fulfilled','partially_refunded','refunded')`));
});

test('rollback restores the previous reports and removes the flag', () => {
  psql(['-1', '-f', root + 'rollback/0034_test_order_exclusion.down.sql']);
  assert.equal(sql(`select count(*) from information_schema.columns where table_name = 'orders' and column_name = 'is_test'`), '0');
  assert.equal(sql(`select position('real_orders' in pg_get_functiondef('public.admin_analytics(date,date)'::regprocedure))`), '0');
  const r = asOwner(`public.admin_analytics(null, null)`);
  assert.ok(r.sales_by_country[0].orders >= 2);
});
