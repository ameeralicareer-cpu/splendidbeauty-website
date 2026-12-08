import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile, execFileSync } from 'node:child_process';
import { readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../../supabase/', import.meta.url));
const DB = 'sb_test';
const base = ['-X', '-q', '-t', '-A', '-v', 'ON_ERROR_STOP=1'];
const psql = (args, db = DB) => execFileSync('psql', [...base, '-d', db, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const sql = (q, db) => psql(['-c', q], db);
const files = (dir) => readdirSync(root + dir).filter((f) => f.endsWith('.sql')).sort().map((f) => root + dir + '/' + f);

/** Run SQL exactly as an API caller would: restricted role plus signed-in claims. */
function wrap(who, q) {
  const role = who === null ? 'anon' : who === 'server' ? 'service_role' : 'authenticated';
  const claims = who && who !== 'server' ? JSON.stringify({ sub: who.id, aal: who.aal ?? 'aal1' }) : '{}';
  return `begin; set local role ${role}; set local request.jwt.claims = '${claims}'; ${q}; commit;`;
}
const as = (who, q) => sql(wrap(who, q));
const denied = (who, q, pattern = /permission denied|row-level security|not_authorised/) =>
  assert.throws(() => as(who, q), (e) => pattern.test(String(e.stderr)), `expected refusal: ${q}`);

const user = (n, aal) => ({ id: `00000000-0000-0000-0000-0000000000${n}`, aal });
const owner = user('01', 'aal2'), ownerNoMfa = user('01', 'aal1'), admin = user('02', 'aal2');
const alice = user('11'), bob = user('12'), staff = user('21', 'aal2');
let variant, location;

test.before(() => {
  sql(`drop database if exists ${DB} with (force)`, 'postgres');
  sql(`create database ${DB}`, 'postgres');
  psql(['-f', root + 'test-support/supabase_shim.sql']);
  for (const f of files('migrations')) psql(['-1', '-f', f]);
  for (const u of [owner, admin, alice, bob, staff]) sql(`insert into auth.users (id) values ('${u.id}')`);
  sql(`insert into role_assignments (user_id, role) values ('${owner.id}','owner'), ('${admin.id}','admin'), ('${staff.id}','staff_orders')`);
  // Synthetic fixtures only.
  sql(`insert into products (code, slug, legacy_url, title, status) values ('SB-TEST-001','test','/products/test','Test item','published')`);
  variant = sql(`insert into variants (product_id, sku, option_label) select id, 'SB-TEST-001-A', 'A' from products returning id`);
  location = sql(`insert into stock_locations (code, name, country) values ('TEST','Test shelf','GB') returning id`);
});

test('every public table has row level security', () => {
  assert.equal(sql(`select coalesce(string_agg(relname, ','), '') from pg_class where relnamespace = 'public'::regnamespace and relkind = 'r' and not relrowsecurity`), '');
});

test('anonymous visitors cannot read private data', () => {
  for (const t of ['profiles', 'businesses', 'trade_applications', 'audit_events', 'inventory_balances', 'stock_movements', 'role_assignments']) denied(null, `select * from ${t}`);
});

test('nobody can give themselves a role, and owner actions need MFA', () => {
  denied(alice, `insert into role_assignments (user_id, role, granted_by) values ('${alice.id}','admin','${alice.id}')`);
  denied(admin, `insert into role_assignments (user_id, role, granted_by) values ('${alice.id}','staff_orders','${admin.id}')`);
  denied(ownerNoMfa, `insert into role_assignments (user_id, role, granted_by) values ('${alice.id}','staff_orders','${owner.id}')`);
  denied(owner, `insert into role_assignments (user_id, role, granted_by) values ('${alice.id}','owner','${owner.id}')`);
  as(owner, `insert into role_assignments (user_id, role, granted_by) values ('${bob.id}','sales_rep','${owner.id}')`);
});

test('two unrelated businesses are isolated and cannot self-approve', () => {
  const a = as(alice, `select create_business('Alice Test Salon', 'trade')`).split('\n')[0];
  const b = as(bob, `select create_business('Bob Test Academy', 'academy')`).split('\n')[0];
  assert.equal(as(alice, 'select count(*) from businesses'), '1');
  assert.equal(as(alice, `select count(*) from trade_applications where business_id = '${b}'`), '0');
  denied(alice, `update businesses set status = 'approved'`);
  denied(alice, `insert into business_memberships (business_id, user_id) values ('${b}','${alice.id}')`);
  denied(alice, `select review_business('${a}', 'approved')`);
  denied({ ...admin, aal: 'aal1' }, `select review_business('${a}', 'approved')`);
  as(admin, `select review_business('${a}', 'approved')`);
  assert.equal(sql(`select status from businesses where id = '${a}'`), 'approved');
});

test('prices: drafts hidden, owner publishes, countries stay independent', () => {
  sql(`update markets set supported = true where country in ('GB','DE','FR','US')`);
  const draft = (country, cur, amount, tier = 'retail', qty = 1) =>
    as(admin, `insert into market_prices (variant_id, country, currency, amount_minor, tier, min_qty) values ('${variant}','${country}','${cur}',${amount},'${tier}',${qty}) returning id`);
  const gb = draft('GB', 'GBP', 1999);
  const resolve = (who, country, qty = 1, business = null) =>
    as(who, `select amount_minor || ' ' || currency from resolve_price('${variant}','${country}',${qty},${business ? `'${business}'` : 'null'})`);
  assert.equal(resolve(null, 'GB'), '', 'draft price must not sell');
  denied(admin, `select approve_price('${gb}')`);
  denied(admin, `update market_prices set state = 'approved' where id = '${gb}'`);
  denied(admin, `insert into market_prices (variant_id, country, currency, amount_minor, state) values ('${variant}','GB','GBP',1,'approved')`);
  as(owner, `select approve_price('${gb}')`);
  as(owner, `select approve_price('${draft('DE', 'EUR', 2499)}')`);
  as(owner, `select approve_price('${draft('FR', 'EUR', 2699)}')`);
  assert.equal(resolve(null, 'GB'), '1999 GBP');
  assert.equal(resolve(null, 'de'), '2499 EUR');
  assert.equal(resolve(null, 'FR'), '2699 EUR');
  assert.equal(resolve(null, 'US'), '', 'no price means no sale, never a conversion');
  assert.throws(() => draft('GB', 'EUR', 100), /foreign key/);

  // Replacing a price keeps history and leaves one live price.
  const next = draft('GB', 'GBP', 2199);
  as(owner, `select approve_price('${next}')`);
  assert.equal(resolve(null, 'GB'), '2199 GBP');
  assert.throws(() => sql(`update market_prices set amount_minor = 1 where id = '${next}'`), /immutable/);
  assert.ok(Number(sql(`select count(*) from audit_events where entity = 'market_prices'`)) > 0);
  assert.throws(() => sql('delete from audit_events'), /append-only/);

  // Trade price is visible and resolvable only to the approved business's members.
  as(owner, `select approve_price('${draft('GB', 'GBP', 900, 'trade', 10)}')`);
  const a = sql(`select id from businesses where created_by = '${alice.id}'`);
  const b = sql(`select id from businesses where created_by = '${bob.id}'`);
  assert.equal(resolve(alice, 'GB', 10, a), '900 GBP');
  assert.equal(resolve(alice, 'GB', 9, a), '2199 GBP');
  assert.equal(resolve(bob, 'GB', 10, a), '2199 GBP', "cannot borrow another business's approval");
  assert.equal(resolve(bob, 'GB', 10, b), '2199 GBP', 'unapproved business gets retail');
  assert.equal(resolve(null, 'GB', 10, a), '2199 GBP');
  for (const who of [null, bob]) assert.equal(as(who, `select count(*) from market_prices where tier = 'trade'`), '0');
  assert.equal(as(alice, `select count(*) from market_prices where tier = 'trade'`), '1');
});

test('stock: ten buyers race for five units and exactly five win', async () => {
  as(staff, `select adjust_stock('${variant}','${location}',5,'count','opening-test')`);
  denied(alice, `select adjust_stock('${variant}','${location}',5,'count','x')`);
  denied(alice, `select reserve_stock('${variant}','${location}',1,'10 minutes','browser-attempt')`);
  const buyer = (i) => new Promise((resolve) => execFile('psql',
    [...base, '-d', DB, '-c', wrap('server', `select reserve_stock('${variant}','${location}',1,'10 minutes','race-key-${i}'); select pg_sleep(0.1)`)],
    (error, _out, stderr) => resolve(error ? String(stderr) : 'won')));
  const results = await Promise.all(Array.from({ length: 10 }, (_, i) => buyer(i)));
  assert.equal(results.filter((r) => r === 'won').length, 5);
  assert.ok(results.filter((r) => r !== 'won').every((r) => /insufficient_stock/.test(r)));
  assert.equal(sql('select on_hand || \'/\' || reserved from inventory_balances'), '5/5');
});

test('stock: retries, commit once, release, and late payment', () => {
  const [r1, r2, r3] = sql(`select id from reservations order by idempotency_key limit 3`).split('\n');
  const key = sql(`select idempotency_key from reservations where id = '${r1}'`);
  assert.equal(as('server', `select reserve_stock('${variant}','${location}',1,'10 minutes','${key}')`), r1);
  assert.throws(() => as('server', `select reserve_stock('${variant}','${location}',2,'10 minutes','${key}')`), /idempotency_conflict/);
  assert.equal(as('server', `select commit_reservation('${r1}')`), 'committed');
  assert.equal(as('server', `select commit_reservation('${r1}')`), 'already_committed');
  assert.equal(sql(`select count(*) from stock_movements where reason = 'sale'`), '1');
  assert.equal(as('server', `select release_reservation('${r2}')`), 't');
  assert.equal(as('server', `select release_reservation('${r2}')`), 'f');
  sql(`update reservations set expires_at = now() - interval '1 second' where id = '${r3}'`);
  assert.equal(as('server', `select commit_reservation('${r3}')`), 'needs_review');
  assert.equal(as('server', 'select expire_reservations()'), '1');
  assert.equal(sql('select on_hand || \'/\' || reserved from inventory_balances'), '4/2');
});

test('backup restores into a fresh database with the same rows', () => {
  const dump = execFileSync('pg_dump', ['-d', DB], { encoding: 'utf8', maxBuffer: 1 << 26 });
  sql(`drop database if exists sb_restore with (force)`, 'postgres');
  sql('create database sb_restore', 'postgres');
  execFileSync('psql', [...base, '-d', 'sb_restore'], { input: dump, stdio: ['pipe', 'ignore', 'pipe'] });
  const count = `select (select count(*) from market_prices) || ',' || (select count(*) from stock_movements) || ',' || (select count(*) from audit_events)`;
  assert.equal(sql(count, 'sb_restore'), sql(count));
  sql('drop database sb_restore with (force)', 'postgres');
});

test('rollback scripts undo everything and migrations re-apply', () => {
  for (const f of files('rollback').reverse()) psql(['-1', '-f', f]);
  assert.equal(sql(`select count(*) from pg_class where relnamespace = 'public'::regnamespace and relkind = 'r'`), '0');
  for (const f of files('migrations')) psql(['-1', '-f', f]);
});
