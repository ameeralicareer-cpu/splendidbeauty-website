// Currency minor units: one ISO 4217 rule in the database and in the application (migration 0027).
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { minorUnits, CURRENCY_LISTS } from '../../src/currency.js';
import { toDecimal, toMinor } from '../../src/paypal.js';

const root = fileURLToPath(new URL('../../supabase/', import.meta.url));
const DB = 'sb_currency';
const base = ['-X', '-q', '-t', '-A', '-v', 'ON_ERROR_STOP=1'];
const psql = (args, db = DB) => execFileSync('psql', [...base, '-d', db, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const sql = (q, db) => psql(['-c', q], db);
const files = (dir) => readdirSync(root + dir).filter((f) => f.endsWith('.sql')).sort().map((f) => root + dir + '/' + f);

test.before(() => {
  sql(`drop database if exists ${DB} with (force)`, 'postgres'); sql(`create database ${DB}`, 'postgres');
  psql(['-f', root + 'test-support/supabase_shim.sql']);
  for (const f of files('migrations')) psql(['-1', '-f', f]);
});

test('the database and the application agree on minor units for every listed and sample currency', () => {
  const all = [...CURRENCY_LISTS.ZERO, ...CURRENCY_LISTS.THREE, ...CURRENCY_LISTS.NONE, 'GBP', 'USD', 'EUR', 'CAD', 'AUD', 'PKR', 'AED', 'SEK', 'bad', 'GB'];
  for (const c of all) {
    const db = sql(`select coalesce(app.iso_minor_units('${c}')::text, 'null')`);
    assert.equal(db, String(minorUnits(c)), c);
  }
  assert.equal(minorUnits('JPY'), 0); assert.equal(minorUnits('KWD'), 3); assert.equal(minorUnits('GBP'), 2); assert.equal(minorUnits('XAU'), null);
});

test('a market cannot hold a wrong exponent; existing markets already match', () => {
  assert.equal(sql(`select count(*) from public.markets where currency_exponent is distinct from app.iso_minor_units(currency)`), '0');
  assert.throws(() => sql(`insert into public.markets (country, currency, currency_exponent) values ('JP','JPY',2)`), /bad_currency_exponent/);
  assert.throws(() => sql(`update public.markets set currency_exponent = 0 where country = 'GB'`), /bad_currency_exponent/);
  assert.throws(() => sql(`insert into public.markets (country, currency, currency_exponent) values ('ZZ','XAU',2)`), /bad_currency_exponent/);
  sql(`insert into public.markets (country, currency, currency_exponent) values ('JP','JPY',0), ('KW','KWD',3)`);
  assert.equal(sql(`select count(*) from public.markets where supported and country in ('JP','KW')`), '0', 'new markets stay switched off');
});

test('money text converts exactly with the right number of decimals', () => {
  assert.equal(toMinor('1500', 0), 1500); assert.equal(toMinor('1500.5', 0), null);
  assert.equal(toMinor('1.234', 3), 1234); assert.equal(toMinor('1.2345', 3), null); assert.equal(toMinor('10.00', 2), 1000); assert.equal(toMinor('10.005', 2), null);
  assert.equal(toDecimal(1500, 0), '1500'); assert.equal(toDecimal(1234, 3), '1.234'); assert.equal(toDecimal(5, 2), '0.05');
});

test('capture_currency is server-only', () => {
  assert.throws(() => sql(`set role authenticated; select public.capture_currency('x')`), /permission denied/);
  assert.throws(() => sql(`set role anon; select public.capture_currency('x')`), /permission denied/);
});
