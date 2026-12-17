import test from 'node:test';
import assert from 'node:assert/strict';
import { linkToken, sameToken, trackUrl } from '../src/tracking.js';
import { withTrackLink } from '../src/notifications.js';
import { forgetServerSecrets } from '../src/server-secret.js';

const SECRET = 'k'.repeat(40);
test('the link token is stable, per order, and not the order number', async () => {
  const a = await linkToken(SECRET, 'SB-100001'), b = await linkToken(SECRET, 'sb-100001'), c = await linkToken(SECRET, 'SB-100002');
  assert.match(a, /^[a-f0-9]{64}$/); assert.equal(a, b); assert.notEqual(a, c);
  assert.notEqual(await linkToken('j'.repeat(40), 'SB-100001'), a);
});
test('sameToken compares whole strings', () => {
  assert.ok(sameToken('abc', 'abc')); assert.ok(!sameToken('abc', 'abd')); assert.ok(!sameToken('abc', 'abcd')); assert.ok(!sameToken(undefined, 'a'));
});
test('the link puts the token after the # so it is never sent in a request or a Referer header', () => {
  const u = trackUrl({ SITE_URL: 'https://x.test/' }, 'SB-1', 'abc');
  assert.equal(u, 'https://x.test/preview/track?o=SB-1#t=abc');
  assert.equal(new URL(u).search, '?o=SB-1');
  assert.equal(trackUrl({ SITE_URL: 'https://x.test', TRACK_PATH: 'track-order' }, 'SB-1', 't'), 'https://x.test/track-order?o=SB-1#t=t');
});
test('confirmation and dispatch emails carry the link; other emails and a missing secret do not', async () => {
  forgetServerSecrets();
  const env = { ORDER_TOKEN_SECRET: SECRET, SITE_URL: 'https://x.test' }, db = { asServer: async () => '' };
  const msg = { to: ['a@example.test'], subject: 's', text: 'Hello,\n\nThanks.\n\nSplendid Beauty' };
  const n = (kind) => ({ kind, order: { number: 'SB-100001' } });
  const conf = await withTrackLink(msg, n('customer_confirmation'), db, env);
  assert.ok(conf.text.includes('Track your order: https://x.test/preview/track?o=SB-100001#t=' + await linkToken(SECRET, 'SB-100001')));
  assert.ok(conf.text.trimEnd().endsWith('Splendid Beauty'));
  assert.ok((await withTrackLink(msg, n('customer_dispatch'), db, env)).text.includes('Track your order'));
  assert.equal((await withTrackLink(msg, n('owner_new_order'), db, env)).text, msg.text);
  assert.equal((await withTrackLink(msg, n('customer_confirmation'), db, {})).text, msg.text);
});
