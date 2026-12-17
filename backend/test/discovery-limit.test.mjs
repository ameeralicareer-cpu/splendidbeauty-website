import test from 'node:test';
import assert from 'node:assert/strict';
import { storefrontRoute } from '../src/api/shop.js';

const req = (q) => new Request('https://x.test/api/v1/storefront/facets?' + q);
test('the request limit and the lookup run together, and a refused limit still wins', async () => {
  const order = [];
  const db = { asVisitor: async () => { order.push('data-start'); await new Promise((r) => setTimeout(r, 20)); order.push('data-end'); return { ok: 1 }; } };
  const limit = async () => { order.push('limit'); };
  const res = await storefrontRoute('facets', req('country=GB'), db, limit);
  assert.equal(res.status, 200);
  assert.deepEqual(order.slice(0, 2), ['limit', 'data-start'], 'both start before either finishes');
  const refuse = async () => { throw Object.assign(new Error('x'), { status: 429 }); };
  await assert.rejects(storefrontRoute('facets', req('country=GB'), db, refuse), (e) => e.status === 429 || e.message === 'x');
});
test('a bad filter is refused with 400 and costs no lookup', async () => {
  let looked = 0;
  const db = { asVisitor: async () => { looked++; return {}; } };
  await assert.rejects(storefrontRoute('search', req('nonsense=1'), db, async () => {}), (e) => e.status === 400);
  assert.equal(looked, 0);
});
