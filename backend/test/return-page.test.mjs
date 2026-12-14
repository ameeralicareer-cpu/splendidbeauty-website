import test from 'node:test';
import assert from 'node:assert/strict';
import { returnPage } from '../src/api/shop.js';

test('PayPal return page is limited to known pages on this origin', () => {
  const o = 'https://example.test';
  assert.equal(returnPage(o, '/preview/checkout'), o + '/preview/checkout');
  assert.equal(returnPage(o, '/preview-04'), o + '/preview-04');
  for (const bad of ['', '/cart', 'https://evil.test/x', '//evil.test', '/preview/checkout/../x', '/admin'])
    assert.equal(returnPage(o, bad), o + '/cart', bad);
});
