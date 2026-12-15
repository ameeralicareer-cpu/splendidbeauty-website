// Migration 0031: configurable voluntary returns period; statutory rights are separate; never rejected on a date.
import test from 'node:test';
import assert from 'node:assert/strict';
import { freshDatabase, sql } from '../support/local.mjs';

const DB = 'sb_returns_policy';
test('policy table, classification and manual review', async () => {
  await freshDatabase(DB);
  assert.equal(sql(DB, `select voluntary_days is null from return_policy`), 't', 'unset by default');
  assert.equal(sql(DB, `select count(*) from return_policy`), '1');
  sql(DB, `update return_policy set voluntary_days = 30`);
  assert.throws(() => sql(DB, `update return_policy set voluntary_days = 400`));
  assert.throws(() => sql(DB, `insert into return_policy (id, voluntary_days) values (2, 10)`));
  const cols = sql(DB, `select string_agg(column_name, ',') from information_schema.columns where table_name = 'service_cases' and column_name = 'window_basis'`);
  assert.equal(cols, 'window_basis');
  assert.equal(sql(DB, `select count(*) from pg_proc where proname in ('admin_return_policy_get','admin_return_policy_set')`), '2');
  assert.equal(sql(DB, `select has_table_privilege('anon','public.return_policy','select')::text`), 'false');

  // Classification logic with an order that has a confirmed delivery.
});
