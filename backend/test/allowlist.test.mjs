import test from 'node:test';
import assert from 'node:assert/strict';
import { dispatchOutbox, testAllowlist } from '../src/notifications.js';
import { checkEnv } from '../src/env.js';

const order = { number: 'SB-T-1', currency: 'GBP', exponent: 2, total_minor: 1000, full_name: 'Test', email: 'allowed@example.test', country: 'GB', ship_to: { line1: '1 Test St', city: 'X', postcode: 'T1' }, items: [], carrier: 'C', tracking_number: 'T' };
const fakeDb = (rows) => { const done = []; return { done, asServer: async (fn, a) => { if (fn === 'claim_notifications') return rows; if (fn === 'claim_mail') return []; if (fn === 'server_secret') return ''; done.push([fn, a.p_ok, a.p_detail]); } }; };
const row = (email) => ({ id: 1, dedupe_key: 'k' + email, kind: 'customer_dispatch', order: { ...order, email } });

test('allowlist parsing: exact addresses only, no wildcards, at most five', () => {
  const s = testAllowlist({ NOTIFY_ALLOWLIST: ' A@Example.test, *@example.test, @example.test, b@example.test,not-an-address, c@x.test,d@x.test,e@x.test,f@x.test' });
  assert.deepEqual([...s], ['a@example.test', 'b@example.test', 'c@x.test', 'd@x.test', 'e@x.test']);
});

test('staging sink mode never sends; allowlist mode sends only to listed addresses', async () => {
  let calls = 0; const fetcher = async () => { calls++; return Response.json({ id: 'x' }); };
  const staging = { APP_ENV: 'staging', RESEND_API_KEY: 'k', NOTIFY_FROM: 'staging@example.test' };
  let db = fakeDb([row('allowed@example.test')]);
  await dispatchOutbox(db, { ...staging, NOTIFY_MODE: 'sink', NOTIFY_ALLOWLIST: 'allowed@example.test' }, fetcher);
  assert.equal(calls, 0, 'sink mode sends nothing even with a list');
  db = fakeDb([row('allowed@example.test'), row('customer@example.test')]);
  const r = await dispatchOutbox(db, { ...staging, NOTIFY_MODE: 'allowlist', NOTIFY_ALLOWLIST: 'allowed@example.test' }, fetcher);
  assert.equal(calls, 1, 'only the listed recipient is emailed');
  assert.equal(r.sent, 2);
  assert.match(db.done.find((d) => d[2].includes('allowlist'))[2], /not on the test allowlist/);
  const none = fakeDb([row('allowed@example.test')]);
  await dispatchOutbox(none, { ...staging, NOTIFY_MODE: 'allowlist' }, fetcher);
  assert.equal(calls, 1, 'an empty list sends nothing');
});

test('environment check: allowlist needs a list and is never production', () => {
  const base = { APP_ENV: 'staging', SUPABASE_URL: 'https://a.supabase.co', SUPABASE_SECRET_KEY: 'x', SUPABASE_PUBLISHABLE_KEY: 'y' };
  assert.ok(checkEnv({ ...base, NOTIFY_MODE: 'allowlist' }).errors.some((e) => /NOTIFY_ALLOWLIST/.test(e)));
  assert.ok(!checkEnv({ ...base, NOTIFY_MODE: 'allowlist', NOTIFY_ALLOWLIST: 'a@example.test' }).errors.some((e) => /ALLOWLIST/.test(e)));
  assert.ok(checkEnv({ ...base, APP_ENV: 'production', NOTIFY_MODE: 'allowlist' }).errors.some((e) => /testing only/.test(e)));
});

test('branded email: escaped customer text, linked https addresses, plain text still sent', async () => {
  const { brandHtml } = await import('../src/notifications.js');
  const h = brandHtml('Your order <b>1</b>', 'Hello <script>alert(1)</script>\n\nSee https://example.test/track?x=1&y=2');
  assert.ok(!h.includes('<script>') && h.includes('&lt;script&gt;'));
  assert.ok(h.includes('SPLENDID BEAUTY') && h.includes('href="https://example.test/track?x=1&amp;y=2"'));
  const sent = []; const fetcher = async (_u, init) => { sent.push(JSON.parse(init.body)); return Response.json({ id: 'x' }); };
  await dispatchOutbox(fakeDb([row('allowed@example.test')]), { APP_ENV: 'staging', NOTIFY_MODE: 'allowlist', NOTIFY_ALLOWLIST: 'allowed@example.test', RESEND_API_KEY: 'k', NOTIFY_FROM: 's@example.test' }, fetcher);
  assert.ok(sent[0].html.includes('SPLENDID BEAUTY') && sent[0].text.length > 10);
});
