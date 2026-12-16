// Migration 0035: test activity views, test contacts and the alerts that stop the exclusion hiding anything. Synthetic fixtures only.
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../../supabase/', import.meta.url));
const DB = 'sb_testactivity';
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
  for (const f of files('migrations').filter((x) => !x.includes('0035_') && !x.includes('0037_'))) psql(['-1', '-f', f]);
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
  G = order('SB-RG-A-1', 'paid', 1000, true);
  T = order('SB-ZZ-T-1', 'refunded', 2000, true);
  sql(`insert into payment_transactions (transaction_id, order_id, kind, status, amount_minor, currency) values ('ref-${T.num}','${T.oid}','refund','COMPLETED',2000,'GBP')`);
  psql(['-1', '-f', root + 'migrations/0035_test_activity_views.sql']);
});

test('the test reconciliation lists only test orders with captured, refunded and net money', () => {
  const r = asOwner('public.admin_test_reconciliation()');
  assert.equal(r.orders.length, 1);
  const o = r.orders[0];
  assert.equal(o.number, T.num);
  assert.deepEqual([o.captured_minor, o.refunded_minor, o.net_minor, o.has_genuine_line], [2000, 2000, 0, false]);
});

test('ordinary staff and anonymous callers cannot read the test reconciliation or mark contacts', () => {
  assert.throws(() => sql(`begin; set local role anon; select public.admin_test_reconciliation(); commit;`), (e) => /permission denied/.test(String(e.stderr)));
  assert.throws(() => sql(`begin; set local role authenticated; select public.admin_test_contact_set('x@example.org','note here',true); commit;`), (e) => /not_authorised|permission|violates|jwt/i.test(String(e.stderr)));
});

test('a settled test order raises no alert, an unsettled one does', () => {
  assert.equal(asOwner('public.admin_ops_exceptions()').test_orders_with_unsettled_money, 0);
  const U = order('SB-ZZ-T-1', 'cancelled', 900, true); // captured 900, never refunded
  assert.equal(asOwner('public.admin_ops_exceptions()').test_orders_with_unsettled_money, 1);
  sql(`insert into payment_transactions (transaction_id, order_id, kind, status, amount_minor, currency) values ('ref-${U.num}','${U.oid}','refund','COMPLETED',900,'GBP')`);
  assert.equal(asOwner('public.admin_ops_exceptions()').test_orders_with_unsettled_money, 0);
});

test('an order that mixes a test item with a real one is flagged, never silently hidden', () => {
  const M = order('SB-ZZ-T-1', 'paid', 1500, true);
  const v = sql(`select id from variants where sku = 'SB-RG-A-1'`);
  sql(`insert into order_items (order_id, variant_id, sku, title, option_label, quantity, unit_minor, line_minor, price_id) values ('${M.oid}','${v}','SB-RG-A-1','Real','One',1,500,500,'${priceId}')`);
  assert.equal(asOwner('public.admin_ops_exceptions()').test_orders_with_genuine_lines, 1);
  const row = asOwner('public.admin_test_reconciliation()').orders.find((x) => x.number === M.num);
  assert.equal(row.has_genuine_line, true);
});

test('a genuine order discrepancy is still reported by reconciliation and alerts', () => {
  const D = order('SB-RG-A-1', 'paid', 800, false); // paid, no capture recorded
  const rec = asOwner('public.admin_reconciliation(30)');
  assert.ok(rec.some((x) => x.order === D.num), 'the genuine discrepancy is listed');
  assert.ok(!rec.some((x) => x.order === T.num), 'the settled test order is not');
  assert.ok(Object.keys(asOwner('public.admin_ops_exceptions()')).includes('orders_in_payment_review'));
});

test('test contacts leave the customer counts, genuine ones stay, and marking is audited', () => {
  const count = () => asOwner("jsonb_build_object('n', (public.admin_segments(null)->'segments'->>'all_known_contacts')::int)").n;
  sql(`insert into saved_carts (email, items, country) values ('real.person@gmail.com','[{"sku":"SB-RG-A-1","qty":1}]'::jsonb,'GB')`);
  sql(`insert into saved_carts (email, items, country) values ('x@zz.test','[{"sku":"SB-RG-A-1","qty":1}]'::jsonb,'GB')`);
  const before = count();
  assert.equal(sql(`select app.is_test_contact('real.person@gmail.com')`), 'f');
  assert.equal(sql(`select app.is_test_contact('real.person@gmail.com')`), 'f');
  asOwner("public.admin_test_contact_set('real.person@gmail.com','owner test mailbox',true)");
  assert.equal(count(), before - 1);
  assert.equal(sql(`select count(*) from audit_events where entity = 'test_contacts'`) >= '1', true);
  asOwner("public.admin_test_contact_set('real.person@gmail.com','x',false)");
  assert.equal(count(), before);
});

test('the rollback restores the functions and removes the objects', () => {
  psql(['-1', '-f', root + 'rollback/0035_test_activity_views.down.sql']);
  assert.equal(sql(`select to_regclass('public.test_contacts') is null`), 't');
  assert.ok(!('test_orders_with_genuine_lines' in asOwner('public.admin_ops_exceptions()')));
  assert.ok(!/is_test_contact/.test(sql(`select pg_get_functiondef('app.customers()'::regprocedure)`)));
});
