// Migration 0042: the stock list tells a confirmed zero from a variant nobody has counted. Synthetic fixtures only.
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../../supabase/', import.meta.url));
const DB = 'sb_stockcounted';
const base = ['-X', '-q', '-t', '-A', '-v', 'ON_ERROR_STOP=1'];
const psql = (args, db = DB) => execFileSync('psql', [...base, '-d', db, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const sql = (q, db) => psql(['-c', q], db);
const files = (dir) => readdirSync(root + dir).filter((f) => f.endsWith('.sql')).sort().map((f) => root + dir + '/' + f);
const as = (who, q) => {
  const claims = JSON.stringify({ sub: who.id, aal: 'aal2', amr: [{ method: 'totp', timestamp: Math.floor(Date.now() / 1000) }] });
  return sql(`begin; set local role authenticated; set local request.jwt.claims = '${claims}'; ${q}; commit;`);
};
const user = (n) => ({ id: `00000000-0000-0000-0000-0000000000${n}` });
const owner = user('01'), catalogue = user('22');
let loc;
const list = () => JSON.parse(as(owner, `select public.admin_list_stock('${loc}')`).split('\n').find((l) => l.startsWith('{'))).items;

test.before(() => {
  sql(`drop database if exists ${DB} with (force)`, 'postgres');
  sql(`create database ${DB}`, 'postgres');
  psql(['-f', root + 'test-support/supabase_shim.sql']);
  for (const f of files('migrations')) psql(['-1', '-f', f]);
  for (const u of [owner, catalogue]) sql(`insert into auth.users (id) values ('${u.id}')`);
  sql(`insert into role_assignments (user_id, role) values ('${owner.id}','owner'), ('${catalogue.id}','staff_catalogue')`);
  loc = sql(`insert into stock_locations (code, name, country) values ('T','Shelf','GB') returning id`).split('\n')[0];
  for (const c of ['SB-CT-A', 'SB-CT-B', 'SB-CT-C']) {
    sql(`insert into products (code, slug, legacy_url, title, status) values ('${c}','${c.toLowerCase()}','/products/${c.toLowerCase()}','Item ${c}','draft')`);
    sql(`insert into variants (product_id, sku, option_label, status) select id, '${c}-1', 'One', 'active' from products where code = '${c}'`);
  }
  sql(`insert into inventory_balances (variant_id, location_id, on_hand) select id, '${loc}', 5 from variants where sku = 'SB-CT-A-1'`);
});
test.after(() => sql(`drop database if exists ${DB} with (force)`, 'postgres'));

test('a variant with no balance row is not counted; one with a row is counted', () => {
  const by = Object.fromEntries(list().map((x) => [x.sku, x]));
  assert.equal(by['SB-CT-A-1'].counted, true); assert.equal(by['SB-CT-A-1'].on_hand, 5);
  assert.equal(by['SB-CT-B-1'].counted, false); assert.equal(by['SB-CT-B-1'].on_hand, 0);
  assert.equal(by['SB-CT-B-1'].low_stock_at, 2);
});
test('confirming zero makes it counted at zero, changes no quantity, and is audited', () => {
  const v = sql(`select id from variants where sku = 'SB-CT-B-1'`);
  as(owner, `select admin_confirm_zero_stock('${v}', '${loc}')`);
  const by = Object.fromEntries(list().map((x) => [x.sku, x]));
  assert.equal(by['SB-CT-B-1'].counted, true); assert.equal(by['SB-CT-B-1'].on_hand, 0);
  assert.equal(by['SB-CT-C-1'].counted, false);
  assert.equal(sql(`select count(*) from audit_events where action = 'stock_confirmed_zero'`), '1');
  as(owner, `select admin_confirm_zero_stock('${v}', '${loc}')`);
  assert.equal(sql(`select on_hand from inventory_balances where variant_id = '${v}'`), '0');
});
test('confirm-zero is refused for a catalogue-only staff role', () => {
  const v = sql(`select id from variants where sku = 'SB-CT-C-1'`);
  assert.throws(() => as(catalogue, `select admin_confirm_zero_stock('${v}', '${loc}')`), (e) => /not_authorised/.test(String(e.stderr)));
});
test('rolling 0042 back restores the previous list shape without touching data', () => {
  psql(['-1', '-f', root + 'rollback/0042_stock_list_counted.down.sql']);
  const row = JSON.parse(as(owner, `select public.admin_list_stock('${loc}')`).split('\n').find((l) => l.startsWith('{'))).items[0];
  assert.equal('counted' in row, false);
  assert.equal(sql(`select count(*) from inventory_balances`), '2');
  psql(['-1', '-f', files('migrations').find((f) => f.includes('0042_'))]);
});
