// Concurrency: simultaneous refund requests and simultaneous capture recording must never over-refund or double-record.
// Synthetic data only.
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile, execFileSync } from 'node:child_process';
import { readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../../supabase/', import.meta.url));
const DB = 'sb_concurrency';
const base = ['-X', '-q', '-t', '-A', '-v', 'ON_ERROR_STOP=1'];
const psql = (args, db = DB) => execFileSync('psql', [...base, '-d', db, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const sql = (q, db) => psql(['-c', q], db);
const files = (dir) => readdirSync(root + dir).filter((f) => f.endsWith('.sql')).sort().map((f) => root + dir + '/' + f);
const owner = { id: '00000000-0000-0000-0000-000000000001' };
const claims = JSON.stringify({ sub: owner.id, aal: 'aal2', amr: [{ method: 'totp', timestamp: Math.floor(Date.now() / 1000) }] });
/** Runs one statement as the owner in its own connection and transaction; resolves with {ok, err}. */
const asOwnerAsync = (q) => new Promise((resolve) => execFile('psql', [...base, '-d', DB, '-c', `begin; set local role authenticated; set local request.jwt.claims = '${claims}'; ${q}; commit;`],
  (err, out, errOut) => resolve({ ok: !err, out: String(out).trim(), err: String(errOut) })));
const asServerAsync = (q) => new Promise((resolve) => execFile('psql', [...base, '-d', DB, '-c', `begin; set local role service_role; set local request.jwt.claims = '{}'; ${q}; commit;`],
  (err, out, errOut) => resolve({ ok: !err, out: String(out).trim(), err: String(errOut) })));

let orderId, number;
test.before(() => {
  sql(`drop database if exists ${DB} with (force)`, 'postgres'); sql(`create database ${DB}`, 'postgres');
  psql(['-f', root + 'test-support/supabase_shim.sql']);
  for (const f of files('migrations')) psql(['-1', '-f', f]);
  sql(`insert into auth.users (id) values ('${owner.id}')`);
  sql(`insert into role_assignments (user_id, role) values ('${owner.id}','owner')`);
  sql(`update markets set supported = true where country = 'GB'`);
  const loc = sql(`insert into stock_locations (code, name, country) values ('T','Test shelf','GB') returning id`);
  sql(`insert into products (code, slug, legacy_url, title, status) values ('SB-CC-A','cc-a','/products/cc-a','Item A','published')`);
  const v = sql(`insert into variants (product_id, sku, option_label) select id, 'SB-CC-A-1', 'One' from products where code = 'SB-CC-A' returning id`);
  sql(`insert into market_prices (variant_id, country, currency, amount_minor, tier, min_qty, state, approved_at) values ('${v}','GB','GBP',10000,'retail',1,'approved', now())`);
  sql(`insert into auth.users (id) values ('00000000-0000-0000-0000-000000000021')`); sql(`insert into role_assignments (user_id, role) values ('00000000-0000-0000-0000-000000000021','staff_orders')`);
  const sc = JSON.stringify({ sub: '00000000-0000-0000-0000-000000000021', aal: 'aal2', amr: [{ method: 'totp', timestamp: Math.floor(Date.now() / 1000) }] });
  sql(`begin; set local role authenticated; set local request.jwt.claims = '${sc}'; select adjust_stock('${v}','${loc}',50,'count','t-cc'); commit;`);
});

test('two refund requests at once cannot reserve more than the captured amount', async () => {
  const o = JSON.parse(sql(`select create_order('${JSON.stringify({ idempotency_key: 'cc-test-key-0001', access_token_hash: 'a'.repeat(64), email: 'buyer@example.test', full_name: 'Test Buyer', country: 'GB',
    shipping: { line1: '1 Test Street', city: 'Testville', postcode: 'T1 1TT' }, items: [{ sku: 'SB-CC-A-1', quantity: 2 }] })}'::jsonb)`));
  number = o.number; orderId = sql(`select id from orders where number = '${number}'`);
  sql(`update orders set status = 'paid', paid_at = now() where id = '${orderId}'`);
  sql(`insert into payment_transactions (transaction_id, order_id, kind, amount_minor, currency, status) values ('cap-cc-1','${orderId}','capture',20000,'GBP','COMPLETED')`);
  const call = (amt) => asOwnerAsync(`select admin_refund_prepare('${orderId}', ${amt}, 'concurrency test refund', '${number}')`);
  const results = await Promise.all([call(12000), call(12000), call(12000), call(12000)]);
  assert.equal(results.filter((r) => r.ok).length, 1, JSON.stringify(results.map((r) => r.err.slice(0, 80))));
  assert.equal(sql(`select coalesce(sum(amount_minor), 0) from refund_requests where order_id = '${orderId}' and state <> 'failed'`), '12000');
  assert.ok(results.filter((r) => !r.ok).every((r) => /refund_exceeds_balance/.test(r.err)));
});

test('the same capture recorded by many callers at once is stored once', async () => {
  const o = JSON.parse(sql(`select create_order('${JSON.stringify({ idempotency_key: 'cc-test-key-0002', access_token_hash: 'a'.repeat(64), email: 'buyer2@example.test', full_name: 'Test Buyer', country: 'GB',
    shipping: { line1: '1 Test Street', city: 'Testville', postcode: 'T1 1TT' }, items: [{ sku: 'SB-CC-A-1', quantity: 1 }] })}'::jsonb)`));
  sql(`select attach_provider_order('${o.order_id}', 'PPORDER-CC-2')`);
  const rec = () => asServerAsync(`select record_capture('PPORDER-CC-2', 'CAP-CC-2', ${o.total_minor}, 'GBP', 'COMPLETED')`);
  const results = await Promise.all([rec(), rec(), rec(), rec(), rec()]);
  assert.ok(results.every((r) => r.ok), JSON.stringify(results.map((r) => r.err.slice(0, 80))));
  assert.equal(sql(`select count(*) from payment_transactions where transaction_id = 'CAP-CC-2'`), '1');
  assert.equal(sql(`select count(*) from notification_outbox where order_id = '${o.order_id}' and kind = 'customer_confirmation'`), '1');
});

test('privilege escalation: staff cannot grant roles or write the role table; nobody can grant owner', async () => {
  const staffClaims = JSON.stringify({ sub: '00000000-0000-0000-0000-000000000021', aal: 'aal2', amr: [{ method: 'totp', timestamp: Math.floor(Date.now() / 1000) }] });
  const asStaff = (q) => new Promise((resolve) => execFile('psql', [...base, '-d', DB, '-c', `begin; set local role authenticated; set local request.jwt.claims = '${staffClaims}'; ${q}; commit;`], (err, out, e) => resolve({ ok: !err, err: String(e) })));
  sql(`insert into auth.users (id, email) values ('00000000-0000-0000-0000-000000000031', 'target@example.test')`);
  assert.equal((await asStaff(`select admin_set_role('target@example.test', 'admin', true)`)).ok, false);
  assert.equal((await asStaff(`insert into role_assignments (user_id, role) values ('00000000-0000-0000-0000-000000000021', 'owner')`)).ok, false);
  assert.equal((await asStaff(`update role_assignments set role = 'owner' where user_id = '00000000-0000-0000-0000-000000000021'`)).ok, false);
  const grantOwner = await asOwnerAsync(`select admin_set_role('target@example.test', 'owner', true)`);
  assert.equal(grantOwner.ok, false); assert.match(grantOwner.err, /not_authorised/);
  assert.equal(sql(`select count(*) from role_assignments where user_id = '00000000-0000-0000-0000-000000000031'`), '0');
  assert.equal((await asOwnerAsync(`select admin_set_role('target@example.test', 'staff_catalogue', true)`)).ok, true);
});
