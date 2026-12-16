// Migration 0033: product SEO fields. Synthetic fixtures only.
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../../supabase/', import.meta.url));
const DB = 'sb_product_seo';
const base = ['-X', '-q', '-t', '-A', '-v', 'ON_ERROR_STOP=1'];
const psql = (args, db = DB) => execFileSync('psql', [...base, '-d', db, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const sql = (q, db) => psql(['-c', q], db);
const files = (dir) => readdirSync(root + dir).filter((f) => f.endsWith('.sql')).sort().map((f) => root + dir + '/' + f);
const as = (who, q) => {
  const role = who === null ? 'anon' : who === 'server' ? 'service_role' : 'authenticated';
  const claims = who && who !== 'server' ? JSON.stringify({ sub: who.id, aal: 'aal2', amr: [{ method: 'totp', timestamp: Math.floor(Date.now() / 1000) }] }) : '{}';
  return sql(`begin; set local role ${role}; set local request.jwt.claims = '${claims}'; ${q}; commit;`);
};
const user = (n) => ({ id: `00000000-0000-0000-0000-0000000000${n}` });
const owner = user('01'), viewer = user('31');
const j = (o) => JSON.stringify(o).replace(/'/g, "''");
let pid;

test.before(() => {
  sql(`drop database if exists ${DB} with (force)`, 'postgres');
  sql(`create database ${DB}`, 'postgres');
  psql(['-f', root + 'test-support/supabase_shim.sql']);
  for (const f of files('migrations')) psql(['-1', '-f', f]);
  for (const u of [owner, viewer]) sql(`insert into auth.users (id) values ('${u.id}')`);
  sql(`insert into role_assignments (user_id, role) values ('${owner.id}','owner')`);
  sql(`update markets set supported = true where country = 'GB'`);
  pid = as(owner, `select admin_save_product('${j({ code: 'SB-SEO-A', title: 'SEO test item', status: 'published' })}')`).split('\n')[0];
});

test('SEO fields are empty by default, saved by staff only, trimmed, limited and independent of other edits', () => {
  assert.equal(sql(`select (seo_title is null and seo_description is null)::text from products where id = '${pid}'`), 'true');
  assert.throws(() => as(viewer, `select admin_save_product('${j({ id: pid, seo_title: 'x' })}')`), /not_authorised|permission denied/);
  as(owner, `select admin_save_product('${j({ id: pid, seo_title: '  Test title  ', seo_description: 'A short test description.' })}')`);
  assert.equal(sql(`select seo_title || '|' || seo_description from products where id = '${pid}'`), 'Test title|A short test description.');
  as(owner, `select admin_save_product('${j({ id: pid, title: 'SEO test item renamed' })}')`);
  assert.equal(sql(`select seo_title from products where id = '${pid}'`), 'Test title', 'an edit that omits the fields keeps them');
  assert.throws(() => as(owner, `select admin_save_product('${j({ id: pid, seo_title: 'x'.repeat(71) })}')`), /invalid_value/);
  assert.throws(() => as(owner, `select admin_save_product('${j({ id: pid, seo_description: 'x'.repeat(161) })}')`), /invalid_value/);
  as(owner, `select admin_save_product('${j({ id: pid, seo_title: '', seo_description: '' })}')`);
  assert.equal(sql(`select (seo_title is null and seo_description is null)::text from products where id = '${pid}'`), 'true', 'empty text clears the field');
  assert.equal(sql(`select slug || legacy_url from products where id = '${pid}'`), 'sb-seo-a/products/sb-seo-a', 'URL never changes');
});

test('the storefront product payload carries the fields; rollback removes them', () => {
  as(owner, `select admin_save_product('${j({ id: pid, seo_title: 'Public title', seo_description: 'Public description.' })}')`);
  const r = JSON.parse(as(null, `select storefront_product('GB', 'SB-SEO-A')`));
  assert.equal(r.seo_title, 'Public title');
  assert.equal(r.seo_description, 'Public description.');
  psql(['-1', '-f', root + 'rollback/0033_product_seo.down.sql']);
  assert.equal(sql(`select count(*) from information_schema.columns where table_name = 'products' and column_name like 'seo_%'`), '0');
  assert.equal(JSON.parse(as(null, `select storefront_product('GB', 'SB-SEO-A')`)).seo_title, undefined);
});
