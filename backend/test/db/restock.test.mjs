// Migration 0032: controlled restock. Synthetic fixtures only.
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../../supabase/', import.meta.url));
const DB = 'sb_restock';
const base = ['-X', '-q', '-t', '-A', '-v', 'ON_ERROR_STOP=1'];
const psql = (args, db = DB) => execFileSync('psql', [...base, '-d', db, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const sql = (q, db) => psql(['-c', q], db);
const files = (dir) => readdirSync(root + dir).filter((f) => f.endsWith('.sql')).sort().map((f) => root + dir + '/' + f);
const wrap = (who, q) => {
  const role = who === null ? 'anon' : who === 'server' ? 'service_role' : 'authenticated';
  const claims = who && who !== 'server' ? JSON.stringify({ sub: who.id, aal: 'aal2', amr: [{ method: 'totp', timestamp: who.stale ? 1000 : Math.floor(Date.now() / 1000) }] }) : '{}';
  return `begin; set local role ${role}; set local request.jwt.claims = '${claims}'; ${q}; commit;`;
};
const as = (who, q) => sql(wrap(who, q));
const denied = (who, q, pattern) => assert.throws(() => as(who, q), (e) => pattern.test(String(e.stderr)), q);
const user = (n) => ({ id: `00000000-0000-0000-0000-0000000000${n}` });
const owner = user('01'), admin = user('02'), staff = user('21');
const stale = { ...owner, stale: true };
let loc, variant, priceId, n = 0;

// A paid order with one line of `qty`, a committed reservation and a recorded sale, built the way checkout leaves it.
function paidOrder(qty) {
  const num = 'SB-T' + String(++n).padStart(5, '0');
  sql(`update inventory_balances set on_hand = on_hand + ${qty} where variant_id = '${variant}'`);
  const rid = sql(`insert into reservations (variant_id, location_id, quantity, state, idempotency_key, expires_at) values ('${variant}','${loc}',${qty},'committed','key-${num}-aaaa', now() + interval '1 hour') returning id`);
  const oid = sql(`insert into orders (number, status, email, full_name, ship_to, country, currency, currency_exponent, subtotal_minor, total_minor, provider, idempotency_key, request_hash, access_token_hash, paid_at)
    values ('${num}','paid','b@example.test','Test Buyer','{}'::jsonb,'GB','GBP',2,1000,1000,'paypal','idem-${num}-aaaaa','h','${'a'.repeat(64)}', now()) returning id`);
  const item = sql(`insert into order_items (order_id, variant_id, sku, title, option_label, quantity, unit_minor, line_minor, reservation_id, price_id) values ('${oid}','${variant}','SB-RS-A-1','Item','One',${qty},500,${500 * qty},'${rid}','${priceId}') returning id`);
  sql(`insert into stock_movements (variant_id, location_id, delta, reason, reference) values ('${variant}','${loc}',${-qty},'sale','${num}')`);
  sql(`update inventory_balances set on_hand = on_hand - ${qty} where variant_id = '${variant}'`);
  return { oid, item, num };
}
const onHand = () => Number(sql(`select on_hand from inventory_balances where variant_id = '${variant}'`));
const restock = (who, o, qty, kind, outcome, reason = 'Controlled restock test', c = null) =>
  as(who, `select admin_restock_order_item('${o.oid}', ${o.item}, ${qty}, '${kind}', '${outcome}', '${reason}', ${c ? `'${c}'` : 'null'})`);

test.before(() => {
  sql(`drop database if exists ${DB} with (force)`, 'postgres');
  sql(`create database ${DB}`, 'postgres');
  psql(['-f', root + 'test-support/supabase_shim.sql']);
  for (const f of files('migrations')) psql(['-1', '-f', f]);
  for (const u of [owner, admin, staff]) sql(`insert into auth.users (id) values ('${u.id}')`);
  sql(`insert into role_assignments (user_id, role) values ('${owner.id}','owner'), ('${admin.id}','admin'), ('${staff.id}','staff_orders')`);
  loc = sql(`insert into stock_locations (code, name, country) values ('T','Test shelf','GB') returning id`);
  sql(`insert into products (code, slug, legacy_url, title, status) values ('SB-RS-A','rs-a','/products/rs-a','Item A','draft')`);
  variant = sql(`insert into variants (product_id, sku, option_label) select id, 'SB-RS-A-1', 'One' from products where code = 'SB-RS-A' returning id`);
  sql(`insert into inventory_balances (variant_id, location_id, on_hand) values ('${variant}','${loc}',10)`);
  sql(`update markets set supported = true where country = 'GB'`);
  priceId = sql(`insert into market_prices (variant_id, country, currency, amount_minor, tier, min_qty, state, approved_at) values ('${variant}','GB','GBP',500,'retail',1,'approved', now()) returning id`);
});

test('refunds never restock: no refund or reversal path touches stock', () => {
  const o = paidOrder(1);
  const before = onHand();
  sql(`update orders set status = 'refunded' where id = '${o.oid}'`);
  assert.equal(onHand(), before);
  assert.equal(sql(`select count(*) from stock_movements where reason = 'return'`), '0');
});

test('cancellation before dispatch restores once, up to the quantity sold, with permissions and audit', () => {
  const o = paidOrder(2);
  const start = onHand();
  for (const who of [staff, null]) denied(who, `select admin_restock_order_item('${o.oid}', ${o.item}, 1, 'cancel_before_dispatch', 'saleable', 'Cancelled before dispatch')`, /not_authorised|permission denied/);
  denied(stale, `select admin_restock_order_item('${o.oid}', ${o.item}, 1, 'cancel_before_dispatch', 'saleable', 'Cancelled before dispatch')`, /recent_sign_in_required/);
  denied(owner, `select admin_restock_order_item('${o.oid}', ${o.item}, 1, 'cancel_before_dispatch', 'saleable', 'short')`, /bad_request/);
  denied(owner, `select admin_restock_order_item('${o.oid}', ${o.item}, 0, 'cancel_before_dispatch', 'saleable', 'Cancelled before dispatch')`, /bad_request/);
  denied(owner, `select admin_restock_order_item('${o.oid}', ${o.item}, 1, 'cancel_before_dispatch', 'damaged', 'Cancelled before dispatch')`, /bad_request/);
  assert.equal(onHand(), start, 'refused calls change nothing');
  const r = JSON.parse(restock(owner, o, 1, 'cancel_before_dispatch', 'saleable', 'Cancelled before dispatch'));
  assert.equal(r.remaining_restorable, 1);
  assert.equal(onHand(), start + 1);
  JSON.parse(restock(admin, o, 1, 'cancel_before_dispatch', 'saleable', 'Cancelled before dispatch'));
  assert.equal(onHand(), start + 2);
  denied(owner, `select admin_restock_order_item('${o.oid}', ${o.item}, 1, 'cancel_before_dispatch', 'saleable', 'Cancelled before dispatch')`, /exceeds_quantity_sold/);
  assert.equal(onHand(), start + 2, 'no duplicate restoration');
  assert.equal(sql(`select count(*) from stock_movements where reason = 'return' and reference like 'restore:%'`) >= '2', true);
  assert.equal(sql(`select count(*) from audit_events where entity = 'stock_restorations'`) >= '2', true);
  assert.equal(JSON.parse(as(owner, `select admin_restock_list('${o.oid}')`)).length, 2);
  denied(null, `select admin_restock_list('${o.oid}')`, /permission denied|not_authorised/);
});

test('a dispatched, unpaid or foreign order line cannot be restocked by cancellation', () => {
  const shipped = paidOrder(1);
  sql(`update orders set fulfilled_at = now(), carrier = 'TEST', tracking_number = 'T1' where id = '${shipped.oid}'`);
  denied(owner, `select admin_restock_order_item('${shipped.oid}', ${shipped.item}, 1, 'cancel_before_dispatch', 'saleable', 'Cancelled before dispatch')`, /already_dispatched/);
  const unpaid = paidOrder(1);
  sql(`update orders set status = 'pending_payment' where id = '${unpaid.oid}'`);
  denied(owner, `select admin_restock_order_item('${unpaid.oid}', ${unpaid.item}, 1, 'cancel_before_dispatch', 'saleable', 'Cancelled before dispatch')`, /order_not_paid/);
  const other = paidOrder(1);
  denied(owner, `select admin_restock_order_item('${other.oid}', ${shipped.item}, 1, 'cancel_before_dispatch', 'saleable', 'Cancelled before dispatch')`, /not_found/);
});

test('a return is restocked only after inspection; damaged units never enter saleable stock', () => {
  const o = paidOrder(2);
  sql(`update orders set fulfilled_at = now(), carrier = 'TEST', tracking_number = 'T2' where id = '${o.oid}'`);
  const c = sql(`insert into service_cases (kind, order_id, reason, within_window, status) values ('return','${o.oid}','Return test case',true,'item_received') returning id`);
  const start = onHand();
  denied(owner, `select admin_restock_order_item('${o.oid}', ${o.item}, 1, 'return_inspected', 'saleable', 'Returned and inspected', null)`, /case_required/);
  denied(owner, `select admin_restock_order_item('${o.oid}', ${o.item}, 1, 'return_inspected', 'saleable', 'Returned and inspected', '${c}')`, /inspection_required/);
  sql(`update service_cases set status = 'inspected' where id = '${c}'`);
  denied(owner, `select admin_restock_order_item('${o.oid}', ${o.item}, 1, 'return_inspected', 'saleable', 'Returned and inspected', '${c}')`, /inspection_required/);
  sql(`insert into case_events (case_id, type, body) values ('${c}','inspection','Inspected: one saleable, one damaged')`);
  const other = paidOrder(1);
  denied(owner, `select admin_restock_order_item('${other.oid}', ${other.item}, 1, 'return_inspected', 'saleable', 'Returned and inspected', '${c}')`, /case_mismatch/);
  restock(owner, o, 1, 'return_inspected', 'saleable', 'Returned and inspected', c);
  assert.equal(onHand(), start + 1);
  restock(owner, o, 1, 'return_inspected', 'damaged', 'Returned damaged, scrapped', c);
  assert.equal(onHand(), start + 1, 'damaged units do not change saleable stock');
  denied(owner, `select admin_restock_order_item('${o.oid}', ${o.item}, 1, 'return_inspected', 'saleable', 'Returned and inspected', '${c}')`, /exceeds_quantity_sold/);
  assert.equal(sql(`select count(*) from stock_restorations where order_item_id = ${o.item} and outcome = 'damaged'`), '1');
});

test('the restoration register is append only, the generic adjustment cannot record a return, rollback restores it', () => {
  assert.throws(() => sql(`update stock_restorations set quantity = 99`), /append|not allowed|immutable/i);
  assert.throws(() => sql(`delete from stock_restorations`), /append|not allowed|immutable/i);
  denied(staff, `select adjust_stock('${variant}','${loc}',1,'return','manual-return-1')`, /use_restock_workflow/);
  as(staff, `select adjust_stock('${variant}','${loc}',1,'count','manual-count-1')`);
  assert.equal(sql(`select has_table_privilege('anon','public.stock_restorations','select')::text`), 'false');
  psql(['-1', '-f', root + 'rollback/0032_controlled_restock.down.sql']);
  assert.equal(sql(`select count(*) from pg_proc where proname in ('admin_restock_order_item','admin_restock_list')`), '0');
  as(staff, `select adjust_stock('${variant}','${loc}',1,'return','manual-return-2')`);
});
