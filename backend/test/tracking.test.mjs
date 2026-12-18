import test from 'node:test';
import assert from 'node:assert/strict';
import { linkToken, checkLinkToken, LINK_DAYS, sameToken, trackUrl, orderEpoch } from '../src/tracking.js';
import { ApiError } from '../src/http.js';
import { dbError } from '../src/gateway.js';
import { withTrackLink } from '../src/notifications.js';
import { forgetServerSecrets } from '../src/server-secret.js';

const SECRET = 'k'.repeat(40);
test('the link token is signed per order, expires, and cannot be moved to another order', async () => {
  const now = Date.UTC(2026, 11, 18), t = await linkToken(SECRET, 'SB-100001', now);
  assert.match(t, /^v1\.\d{10}\.[a-f0-9]{64}$/);
  assert.ok(await checkLinkToken(SECRET, 'sb-100001', t, now + 86400000), 'works the next day, any letter case');
  assert.ok(await checkLinkToken(SECRET, 'SB-100001', t, now + (LINK_DAYS - 1) * 86400000), 'still works just before expiry');
  assert.ok(!(await checkLinkToken(SECRET, 'SB-100001', t, now + (LINK_DAYS + 1) * 86400000)), 'stops after expiry');
  assert.ok(!(await checkLinkToken(SECRET, 'SB-100002', t, now + 1000)), 'another order refuses it');
  assert.ok(!(await checkLinkToken('j'.repeat(40), 'SB-100001', t, now + 1000)), 'another secret refuses it');
  const [v, exp, sig] = t.split('.'); // moving the expiry date forward breaks the signature
  assert.ok(!(await checkLinkToken(SECRET, 'SB-100001', [v, Number(exp) + 86400 * 400, sig].join('.'), now + (LINK_DAYS + 1) * 86400000)));
  for (const bad of ['', 'v1.1.zz', sig, 'v2.' + exp + '.' + sig]) assert.ok(!(await checkLinkToken(SECRET, 'SB-100001', bad, now)));
});
test('v2 links carry the order counter: only the current counter works, and v1 links only while it is 0', async () => {
  const now = Date.UTC(2026, 11, 18), t0 = await linkToken(SECRET, 'SB-100001', now, 0), t1 = await linkToken(SECRET, 'SB-100001', now, 1), v1 = await linkToken(SECRET, 'SB-100001', now);
  assert.match(t1, /^v2\.\d{10}\.1\.[a-f0-9]{64}$/); assert.match(v1, /^v1\./);
  assert.ok(await checkLinkToken(SECRET, 'SB-100001', t0, now + 1000, 0)); assert.ok(await checkLinkToken(SECRET, 'SB-100001', v1, now + 1000, 0));
  assert.ok(!(await checkLinkToken(SECRET, 'SB-100001', t0, now + 1000, 1)), 'counter raised: the old v2 link stops');
  assert.ok(!(await checkLinkToken(SECRET, 'SB-100001', v1, now + 1000, 1)), 'counter raised: the old v1 link stops');
  assert.ok(await checkLinkToken(SECRET, 'SB-100001', t1, now + 1000, 1));
  const [, exp, , sig] = t1.split('.'); // the counter inside the token cannot be edited without the secret
  assert.ok(!(await checkLinkToken(SECRET, 'SB-100001', ['v2', exp, '0', sig].join('.'), now + 1000, 0)), 'editing the counter breaks the signature');
  assert.ok(!(await checkLinkToken(SECRET, 'SB-100002', t1, now + 1000, 1)), 'another order refuses it');
  assert.ok(!(await checkLinkToken(SECRET, 'SB-100001', t1, now + (LINK_DAYS + 1) * 86400000, 1)), 'expired');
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
  const env = { ORDER_TOKEN_SECRET: SECRET, SITE_URL: 'https://x.test' }, db = { asServer: async (fn) => fn === 'order_tracking_epoch' ? 0 : '' };
  const msg = { to: ['a@example.test'], subject: 's', text: 'Hello,\n\nThanks.\n\nSplendid Beauty' };
  const n = (kind) => ({ kind, order: { number: 'SB-100001' } });
  const conf = await withTrackLink(msg, n('customer_confirmation'), db, env);
  const m = /Track your order: https:\/\/x\.test\/preview\/track\?o=SB-100001#t=(v2\.\d+\.0\.[a-f0-9]{64})/.exec(conf.text);
  assert.ok(m && await checkLinkToken(SECRET, 'SB-100001', m[1], Date.now(), 0), 'the email carries a valid link');
  assert.ok(conf.text.includes(`works for ${LINK_DAYS} days`));
  assert.ok(conf.text.trimEnd().endsWith('Splendid Beauty'));
  assert.ok((await withTrackLink(msg, n('customer_dispatch'), db, env)).text.includes('Track your order'));
  assert.equal((await withTrackLink(msg, n('owner_new_order'), db, env)).text, msg.text);
  assert.equal((await withTrackLink(msg, n('customer_confirmation'), db, {})).text, msg.text);
});

const missing = (fn) => { const e = dbError(`Could not find the function public.${fn}(p_number) in the schema cache`, 404); return e; };
test('only a database answer naming order_tracking_epoch as missing means "migration not installed"; every other fault fails closed', async () => {
  const dbOf = (f) => ({ asServer: async () => f() });
  assert.deepEqual(await orderEpoch(dbOf(() => 3), 'SB-1'), { exists: true, epoch: 3, legacy: false });
  assert.deepEqual(await orderEpoch(dbOf(() => null), 'SB-1'), { exists: false, epoch: 0, legacy: false });
  assert.deepEqual(await orderEpoch(dbOf(() => { throw missing('order_tracking_epoch'); }), 'SB-1'), { exists: true, epoch: 0, legacy: true });
  for (const err of [missing('some_other_function'), new ApiError(400, 'bad_request'), new ApiError(502, 'database_error'), new ApiError(503, 'database_not_configured'), new Error('network down'), dbError('permission denied for function', 403), dbError('', 500)])
    await assert.rejects(orderEpoch(dbOf(() => { throw err; }), 'SB-1'), 'must not fall back: ' + err.message);
});
test('emails: legacy v1 link only when migration 0041 is missing; a v2 link with the counter once it is installed; any other fault stops the email', async () => {
  forgetServerSecrets();
  const env = { ORDER_TOKEN_SECRET: SECRET, SITE_URL: 'https://x.test' }, msg = { to: ['a@example.test'], subject: 's', text: 'Hello,\n\nSplendid Beauty' }, n = { kind: 'customer_confirmation', order: { number: 'SB-100001' } };
  const dbWith = (f) => ({ asServer: async (fn) => fn === 'server_secret' ? '' : f() });
  assert.match((await withTrackLink(msg, n, dbWith(() => { throw missing('order_tracking_epoch'); }), env)).text, /#t=v1\./);
  assert.match((await withTrackLink(msg, n, dbWith(() => 2), env)).text, /#t=v2\.\d+\.2\./);
  await assert.rejects(withTrackLink(msg, n, dbWith(() => { throw new ApiError(502, 'database_error'); }), env));
  await assert.rejects(withTrackLink(msg, n, dbWith(() => { throw new ApiError(400, 'bad_request'); }), env));
  assert.equal((await withTrackLink(msg, n, dbWith(() => null), env)).text, msg.text, 'no such order: no link');
});
