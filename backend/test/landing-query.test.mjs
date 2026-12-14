import test from 'node:test';
import assert from 'node:assert/strict';
import { landingQuery } from '../src/api/trade.js';

const req = new Request('https://example.test/api/v1/trade/register', { method: 'POST' });
test('only fixed paths on the request origin are sent as the email landing page', () => {
  assert.equal(landingQuery(req, { return_to: '/preview/account' }), '?redirect_to=' + encodeURIComponent('https://example.test/preview/account'));
  assert.equal(landingQuery(req, { return_to: '/portal/trade' }), '?redirect_to=' + encodeURIComponent('https://example.test/portal/trade'));
  for (const bad of ['https://evil.test/', '//evil.test', '/preview/account?x=1', '/admin', '', undefined, 5]) assert.equal(landingQuery(req, { return_to: bad }), '');
  assert.equal(landingQuery(req, {}), '');
});
