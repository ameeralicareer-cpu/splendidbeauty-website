// Migration 0024 has a safe rollback (reverse order: 0034 first). Tested on a database holding migrations 0001 to 0024 only; synthetic data.
import test from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { psql, sql, files } from '../support/local.mjs';
const root = fileURLToPath(new URL('../../supabase/', import.meta.url)), DB = 'sb_rb0024';
const upto = (n) => files('migrations').filter((f) => Number(f.split('/').pop().slice(0, 4)) <= n);
test.before(() => { sql('postgres', `drop database if exists ${DB} with (force)`); sql('postgres', `create database ${DB}`); psql(DB, ['-f', root + 'test-support/supabase_shim.sql']); for (const f of upto(24)) psql(DB, ['-1', '-f', f]); });
test.after(() => sql('postgres', `drop database if exists ${DB} with (force)`));
const down = root + 'rollback/0024_finance_reporting.down.sql', up = files('migrations').find((f) => f.includes('0024_'));
const count = (n) => sql(DB, `select count(*) from pg_proc where proname = '${n}'`);
test('refuses while an expense uses a category that 0024 added, and changes nothing', () => {
  sql(DB, `insert into expenses (category, amount_minor, currency, currency_exponent, incurred_on, note) values ('operations', 100, 'GBP', 2, current_date, 'synthetic')`);
  assert.throws(() => psql(DB, ['-1', '-f', down]), /categories added by 0024/);
  assert.equal(count('admin_orders_profit'), '1');
  sql(DB, `delete from expenses where note = 'synthetic'`);
});
test('restores the 0021 report and constraint, keeps other data, and 0024 can be applied again', () => {
  sql(DB, `insert into expenses (category, amount_minor, currency, currency_exponent, incurred_on, note) values ('advertising', 500, 'GBP', 2, current_date, 'keep me')`);
  psql(DB, ['-1', '-f', down]);
  assert.equal(count('admin_orders_profit'), '0'); assert.equal(count('period_key'), '0');
  assert.equal(sql(DB, `select count(*) from pg_proc where proname = 'admin_profit_report' and pronargs = 2`), '1');
  assert.equal(sql(DB, `select count(*) from pg_proc where proname = 'admin_profit_report' and pronargs = 3`), '0');
  assert.equal(sql(DB, `select count(*) from expenses where note = 'keep me'`), '1');
  assert.throws(() => sql(DB, `insert into expenses (category, amount_minor, currency, currency_exponent, incurred_on, note) values ('operations', 1, 'GBP', 2, current_date, 'x')`), /check/);
  assert.equal(sql(DB, `select has_function_privilege('anon','public.admin_profit_report(date,date)','execute')`), 'f');
  psql(DB, ['-1', '-f', up]);
  assert.equal(count('admin_orders_profit'), '1');
});
test('refuses while 0034 is installed', () => {
  sql(DB, `create function app.is_test_sku(t text) returns boolean language sql as $$ select false $$`);
  assert.throws(() => psql(DB, ['-1', '-f', down]), /roll back 0034 first/);
  sql(DB, `drop function app.is_test_sku(text)`);
});
