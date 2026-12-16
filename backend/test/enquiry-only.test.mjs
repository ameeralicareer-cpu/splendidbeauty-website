import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { parseCsv } from '../tools/merchant-feed.mjs';

const dir = new URL('../catalogue/', import.meta.url);
const rows = parseCsv(readFileSync(new URL('import-enquiry-only.csv', dir), 'utf8'));

test('SB-TX-001 enquiry-only import keeps the original URL code and photographs and invents nothing', () => {
  assert.equal(rows.length, 1);
  const r = rows[0];
  assert.equal(r.product_code, 'SB-TX-001');
  const images = r.images.split('|');
  assert.equal(images.length, 4);
  for (const i of images) assert.ok(existsSync(new URL('../..' + i, dir)), i + ' exists');
  const specs = JSON.parse(r.specs);
  assert.ok(!Object.keys(specs).some((k) => /price|stock|size|hardness|hrc|grade/i.test(k)), 'no price, stock, size or hardness keys');
  assert.ok(!/\b(440C|J2)\b.*\b(HRC|certified|verified)\b/i.test(JSON.stringify(r)), 'no verified steel grade');
});

test('there is no price row, so the product is enquiry-only and stays out of the Merchant feed', () => {
  const prices = readFileSync(new URL('import-prices-gb-drafts.csv', dir), 'utf8');
  assert.ok(!prices.includes('SB-TX-001'));
  const feed = readFileSync(new URL('../../google-merchant.xml', dir), 'utf8');
  assert.ok(!feed.includes('SB-TX-001'));
});
