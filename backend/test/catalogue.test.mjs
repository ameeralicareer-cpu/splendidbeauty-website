import test from 'node:test';
import assert from 'node:assert/strict';
import { run } from '../tools/import-catalogue.mjs';

test('every product page maps to one code, its existing URL and readable prices', () => {
  const { products, byType } = run();
  assert.ok(products.length > 0);
  for (const type of ['code-url-mismatch', 'duplicate-code', 'missing-title', 'unreadable-price']) assert.deepEqual(byType[type] ?? [], [], type);
  assert.equal(new Set(products.map((p) => p.legacy_url)).size, products.length);
});
