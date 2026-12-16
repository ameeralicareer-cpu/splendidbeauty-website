// Migration 0038: real shortages and sandbox shortages are alerted separately; the rollback restores the old behaviour. Synthetic fixtures only.
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../../supabase/', import.meta.url));
const DB = 'sb_lowstock';
const base = ['-X', '-q', '-t', '-A', '-v', 'ON_ERROR_STOP=1'];
const psql = (args, db = DB) => execFileSync('psql', [...base, '-d', db, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const sql = (q, db) => psql(['-c', q], db);
const files = (dir) => readdirSync(root + dir).filter((f) => f.endsWith('.sql')).sort().map((f) => root + dir + '/' + f);
const mails = () => sql(`select kind || ':' || (payload->'items')::text from mail_queue where kind in ('low_stock','low_stock_test') order by kind`).split('\n').filter(Boolean);

test.before(() => {
  sql(`drop database if exists ${DB} with (force)`, 'postgres');
  sql(`create database ${DB}`, 'postgres');
  psql(['-f', root + 'test-support/supabase_shim.sql']);
  for (const f of files('migrations')) psql(['-1', '-f', f]);
  const loc = sql(`insert into stock_locations (code, name, country) values ('T','Shelf','GB') returning id`).split('\n')[0];
  for (const [code, sku] of [['SB-RG-L', 'SB-RG-L-1'], ['SB-ZZ-L', 'SB-ZZ-L-1']]) {
    sql(`insert into products (code, slug, legacy_url, title, status) values ('${code}','${code.toLowerCase()}','/products/${code.toLowerCase()}','Item','draft')`);
    sql(`insert into variants (product_id, sku, option_label, status) select id, '${sku}', 'One', 'active' from products where code = '${code}'`);
    sql(`insert into inventory_balances (variant_id, location_id, on_hand) select id, '${loc}', 1 from variants where sku = '${sku}'`);
  }
});
test.after(() => sql(`drop database if exists ${DB} with (force)`, 'postgres'));

test('a real shortage and a sandbox shortage are reported apart', () => {
  sql(`select public.run_automations()`);
  const m = mails();
  assert.equal(m.length, 2);
  assert.ok(m.find((x) => x.startsWith('low_stock:')).includes('SB-RG-L-1'));
  assert.ok(!m.find((x) => x.startsWith('low_stock:')).includes('SB-ZZ'));
  assert.ok(m.find((x) => x.startsWith('low_stock_test:')).includes('SB-ZZ-L-1'));
  assert.ok(!m.find((x) => x.startsWith('low_stock_test:')).includes('SB-RG'));
});

test('running it twice the same day sends nothing again, and quantities are unchanged', () => {
  sql(`select public.run_automations()`);
  assert.equal(mails().length, 2);
  assert.equal(sql(`select sum(on_hand) from inventory_balances`), '2');
});

test('with only sandbox stock short, no genuine alert is raised', () => {
  sql(`delete from mail_queue; update inventory_balances set on_hand = 50 where variant_id = (select id from variants where sku = 'SB-RG-L-1')`);
  sql(`select public.run_automations()`);
  const m = mails();
  assert.equal(m.length, 1);
  assert.ok(m[0].startsWith('low_stock_test:'));
});

test('the rollback restores one alert that counts every item', () => {
  psql(['-1', '-f', root + 'rollback/0038_low_stock_test_split.down.sql']);
  sql(`delete from mail_queue; update inventory_balances set on_hand = 1`);
  sql(`select public.run_automations()`);
  const m = mails();
  assert.equal(m.length, 1);
  assert.ok(m[0].startsWith('low_stock:') && m[0].includes('SB-ZZ-L-1') && m[0].includes('SB-RG-L-1'));
});
