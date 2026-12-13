// Regression guard: no admin screen may assume two decimal places for money. Amounts take their decimals from the currency (ISO 4217).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const dir = fileURLToPath(new URL('../../admin/', import.meta.url));
const sources = readdirSync(dir).filter((f) => f.endsWith('.js')).map((f) => [f, readFileSync(dir + f, 'utf8')]);

test('no admin script passes a literal 2 as the decimals of parseMoney or money', () => {
  for (const [file, src] of sources) {
    assert.doesNotMatch(src, /parseMoney\([^()]*,\s*2\)/, `${file}: parseMoney with fixed 2 decimals`);
    assert.doesNotMatch(src, /\bm(oney)?\([^()]*,\s*2\)/, `${file}: money formatter with fixed 2 decimals`);
  }
});

test('no admin script divides by a fixed 100 or formats with a fixed toFixed(2)', () => {
  for (const [file, src] of sources) {
    // basis points to percent (rate_bp / 100) is not money
    assert.doesNotMatch(src.replaceAll('rate_bp / 100', ''), /\/\s*100\b(?!\d)/, `${file}: division by 100`);
    assert.doesNotMatch(src, /toFixed\(2\)/, `${file}: toFixed(2)`);
  }
});

test('trade price and work-order amounts use the market currency of the country', () => {
  const business = sources.find(([f]) => f === 'business.js')[1];
  assert.match(business, /exponentFor\(pc\.value\)/);
  assert.match(business, /exponentFor\(a\.country/);
});

test('the suggested-price rounding follows the currency, not a fixed 100', () => {
  const dbSrc = readFileSync(fileURLToPath(new URL('../supabase/migrations/0028_price_suggestion_minor_units.sql', import.meta.url)), 'utf8');
  assert.doesNotMatch(dbSrc, /\/ 100\.0\)::bigint \* 100 - 1/);
  assert.match(dbSrc, /power\(10, ex\)/);
});
