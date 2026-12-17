// Migration 0039: the admin overview shows each staff role only its own figures. Synthetic fixtures only.
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../../supabase/', import.meta.url));
const DB = 'sb_overviewroles';
const base = ['-X', '-q', '-t', '-A', '-v', 'ON_ERROR_STOP=1'];
const psql = (args, db = DB) => execFileSync('psql', [...base, '-d', db, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const sql = (q, db) => psql(['-c', q], db);
const files = (dir) => readdirSync(root + dir).filter((f) => f.endsWith('.sql')).sort().map((f) => root + dir + '/' + f);
const ID = { owner: '00000000-0000-0000-0000-000000000001', nobody: '00000000-0000-0000-0000-000000000002', cat: '00000000-0000-0000-0000-000000000003', ord: '00000000-0000-0000-0000-000000000004' };
const claims = (id, aal) => JSON.stringify({ sub: id, aal, amr: [{ method: 'totp', timestamp: 1 }], role: 'authenticated' });
const asUser = (id, aal, q) => psql(['-c', `begin; set local role authenticated; set local request.jwt.claims = '${claims(id, aal)}'; ${q}; rollback;`]);
const overview = (id, aal = 'aal2') => JSON.parse(asUser(id, aal, 'select public.admin_overview()').split('\n').find((l) => l.startsWith('{')));

test.before(() => {
  sql(`drop database if exists ${DB} with (force)`, 'postgres'); sql(`create database ${DB}`, 'postgres');
  psql(['-f', root + 'test-support/supabase_shim.sql']);
  for (const f of files('migrations').filter((x) => !x.includes('0039_'))) psql(['-1', '-f', f]);
  psql(['-1', '-f', root + 'migrations/0039_overview_by_role.sql']);
  for (const id of Object.values(ID)) sql(`insert into auth.users (id) values ('${id}')`);
  sql(`insert into role_assignments (user_id, role) values ('${ID.owner}','owner'), ('${ID.cat}','staff_catalogue'), ('${ID.ord}','staff_orders')`);
  sql(`insert into products (code, slug, legacy_url, title, status) values ('SB-RG-P','sb-rg-p','/products/sb-rg-p','P','published')`);
  sql(`insert into variants (product_id, sku, option_label) select id, 'SB-RG-P-1', 'o1' from products`);
});
test.after(() => sql(`drop database if exists ${DB} with (force)`, 'postgres'));

test('each role sees only its own figures', () => {
  assert.deepEqual(Object.keys(overview(ID.owner)).sort(), ['draft_prices', 'markets_on', 'products', 'published', 'steel_to_review', 'test_units_on_hand', 'units_on_hand', 'variants']);
  assert.deepEqual(Object.keys(overview(ID.cat)).sort(), ['products', 'published', 'steel_to_review', 'variants']);
  assert.deepEqual(Object.keys(overview(ID.ord)).sort(), ['test_units_on_hand', 'units_on_hand']);
  assert.equal(overview(ID.cat).products, 1);
});

test('still staff only, second factor required, not open to visitors', () => {
  assert.throws(() => asUser(ID.nobody, 'aal2', 'select public.admin_overview()'), /not_authorised|42501|P0001/);
  assert.throws(() => asUser(ID.cat, 'aal1', 'select public.admin_overview()'), /not_authorised|42501|P0001/);
  assert.equal(sql(`select has_function_privilege('anon','public.admin_overview()','execute')`), 'f');
  assert.equal(sql(`select has_function_privilege('authenticated','public.admin_overview()','execute')`), 't');
});

test('the speed setting of 0036 is kept: definer with an empty search path', () => {
  assert.equal(sql(`select prosecdef from pg_proc where oid = 'public.admin_overview()'::regprocedure`), 't');
  assert.match(sql(`select proconfig::text from pg_proc where oid = 'public.admin_overview()'::regprocedure`), /search_path=(\\"\\"|"")/);
});

test('rollback restores every figure for every staff role', () => {
  psql(['-1', '-f', root + 'rollback/0039_overview_by_role.down.sql']);
  assert.equal(Object.keys(overview(ID.cat)).length, 8);
  assert.equal(Object.keys(overview(ID.ord)).length, 8);
  assert.equal(sql(`select prosecdef from pg_proc where oid = 'public.admin_overview()'::regprocedure`), 't');
});
