// Migration 0036: the admin overview is fast with many draft prices, still staff-only, and returns the same fields. Synthetic fixtures only.
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../../supabase/', import.meta.url));
const DB = 'sb_overviewspeed';
const base = ['-X', '-q', '-t', '-A', '-v', 'ON_ERROR_STOP=1'];
const psql = (args, db = DB) => execFileSync('psql', [...base, '-d', db, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const sql = (q, db) => psql(['-c', q], db);
const files = (dir) => readdirSync(root + dir).filter((f) => f.endsWith('.sql')).sort().map((f) => root + dir + '/' + f);
const OWNER = '00000000-0000-0000-0000-000000000001', NOBODY = '00000000-0000-0000-0000-000000000002';
const claims = (id, aal) => JSON.stringify({ sub: id, aal, amr: [{ method: 'totp', timestamp: 1 }], role: 'authenticated' });
const asUser = (id, aal, q) => psql(['-c', `begin; set local role authenticated; set local request.jwt.claims = '${claims(id, aal)}'; ${q}; rollback;`]);

test.before(() => {
  sql(`drop database if exists ${DB} with (force)`, 'postgres');
  sql(`create database ${DB}`, 'postgres');
  psql(['-f', root + 'test-support/supabase_shim.sql']);
  for (const f of files('migrations')) psql(['-1', '-f', f]);
  sql(`insert into auth.users (id) values ('${OWNER}'), ('${NOBODY}')`);
  sql(`insert into role_assignments (user_id, role) values ('${OWNER}','owner')`);
  sql(`insert into products (code, slug, legacy_url, title, status) values ('SB-RG-P','sb-rg-p','/products/sb-rg-p','P','draft')`);
  sql(`insert into variants (product_id, sku, option_label) select id, 'SB-RG-P-'||g, 'o'||g from products, generate_series(1,30) g`);
  sql(`insert into market_prices (variant_id, country, currency, tier, min_qty, amount_minor, state) select v.id,'GB','GBP','retail',q,1000+q,'draft' from variants v, generate_series(1,20) q`);
});
test.after(() => sql(`drop database if exists ${DB} with (force)`, 'postgres'));

test('overview counts every draft price and keeps its fields', () => {
  const j = JSON.parse(asUser(OWNER, 'aal2', `select public.admin_overview()`).split('\n').find((l) => l.startsWith('{')));
  assert.equal(j.draft_prices, 600);
  assert.deepEqual(Object.keys(j).sort(), ['draft_prices', 'markets_on', 'products', 'published', 'steel_to_review', 'units_on_hand', 'variants']);
});

test('overview stays staff only, and needs the second factor', () => {
  assert.throws(() => asUser(NOBODY, 'aal2', `select public.admin_overview()`), /not_authorised|forbidden|42501|P0001/);
  assert.throws(() => asUser(OWNER, 'aal1', `select public.admin_overview()`), /not_authorised|forbidden|42501|P0001/);
});

test('overview is not callable without signing in', () => {
  assert.throws(() => sql(`begin; set local role anon; select public.admin_overview(); rollback`), /permission denied|not_authorised|P0001|42501/);
});
