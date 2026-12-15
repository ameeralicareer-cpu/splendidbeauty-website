import test from 'node:test';
import assert from 'node:assert/strict';
import { onRequest } from '../../functions/_middleware.js';
import { onRequestGet as health } from '../../functions/api/v1/health.js';
import { checkEnv } from '../src/env.js';

const page = () => new Response('<h1>page</h1>', { headers: { 'Content-Type': 'text/html' } });
const call = (url, method = 'GET') => {
  let reached = false;
  return onRequest({ request: new Request(url, { method }), next: async () => { reached = true; return page(); } })
    .then((res) => ({ res, reached }));
};
const PREVIEW = 'https://luxury-redesign-preview.splendidbeauty-website.pages.dev';

test('preview hosts cannot reach payment or order-message endpoints', async () => {
  for (const host of [PREVIEW, 'https://09915853.splendidbeauty-website.pages.dev', 'http://localhost:8788', 'https://splendidbeauty.co.uk.evil.example']) {
    for (const path of ['/api/create-order', '/api/capture-order', '/api/paypal-webhook', '/api/wallet-ready', '/api/create-order/', '/API/Create-Order']) {
      const { res, reached } = await call(host + path, 'POST');
      assert.equal(res.status, 403, host + path);
      assert.equal(reached, false, host + path);
    }
  }
});

test('preview pages get a policy with no PayPal, form relay or analytics origin', async () => {
  const { res } = await call(PREVIEW + '/products/sb-sc-001');
  const csp = res.headers.get('Content-Security-Policy');
  // The bot check host is the only outside origin, named exactly (no wildcard), for scripts and frames only.
  assert.match(csp, /script-src 'self' 'unsafe-inline' https:\/\/challenges\.cloudflare\.com;/);
  assert.match(csp, /frame-src https:\/\/challenges\.cloudflare\.com;/);
  assert.equal((csp.match(/challenges\.cloudflare\.com/g) ?? []).length, 2);
  assert.doesNotMatch(csp, /\*/);
  assert.match(csp, /connect-src 'self';/);
  assert.match(csp, /form-action 'self';/);
  assert.doesNotMatch(csp, /paypal|web3forms|google-analytics|googletagmanager|facebook/);
  assert.match(res.headers.get('X-Robots-Tag'), /noindex/);
  assert.equal(await res.text(), '<h1>page</h1>');
});

test('the real shop is passed through with no added headers', async () => {
  for (const url of ['https://splendidbeauty.co.uk/api/create-order', 'https://www.splendidbeauty.co.uk/', 'https://splendidbeauty.co.uk/products/sb-sc-001']) {
    const { res, reached } = await call(url, 'POST');
    assert.equal(reached, true);
    assert.equal(res.headers.get('Content-Security-Policy'), null);
    assert.equal(res.headers.get('X-Robots-Tag'), null);
  }
});

test('internal files are never served, on any host', async () => {
  for (const host of [PREVIEW, 'https://splendidbeauty.co.uk']) {
    for (const path of ['/backend', '/backend/README.md', '/BACKEND/src/env.js', '//backend/package.json', '/backend%2Fdocs%2FAUDIT.md', '/%62ackend/x', '/PREVIEW-04-HANDOVER.md', '/.github/workflows/backend-tests.yml']) {
      const { res, reached } = await call(host + path);
      assert.equal(res.status, 404, host + path);
      assert.equal(reached, false);
    }
    assert.equal((await call(host + '/guide-scissor-care')).reached, true);
  }
});

test('environment schema refuses unsafe mixes', () => {
  assert.equal(checkEnv({ APP_ENV: 'local' }).ok, true);
  assert.equal(checkEnv({}).ok, false);
  assert.equal(checkEnv({ APP_ENV: 'staging', PAYPAL_ENV: 'live' }).ok, false);
  assert.equal(checkEnv({ APP_ENV: 'staging', PAYPAL_CLIENT_SECRET: 'x' }).ok, false);
  assert.equal(checkEnv({ APP_ENV: 'staging', NOTIFY_MODE: 'send' }).ok, false);
  assert.equal(checkEnv({ APP_ENV: 'staging', SUPABASE_URL: 'https://A.supabase.co/', PRODUCTION_SUPABASE_URL: 'https://a.supabase.co' }).ok, false);
});

test('health reports status without leaking values', async () => {
  const secret = 'do-not-print-me';
  const res = health({ env: { APP_ENV: 'staging', PAYPAL_ENV: 'live', PAYPAL_CLIENT_ID: secret, PAYPAL_CLIENT_SECRET: secret, SUPABASE_SERVICE_ROLE_KEY: secret } });
  assert.equal(res.status, 503);
  const body = await res.text();
  assert.doesNotMatch(body, /do-not-print-me|live PayPal/);
  assert.equal(health({ env: { APP_ENV: 'local' } }).status, 200);
});

test('admin screens get strict headers on every host', async () => {
  for (const url of [PREVIEW + '/admin/', 'https://splendidbeauty.co.uk/admin/admin.js', PREVIEW + '/admin']) {
    const { res } = await call(url);
    assert.match(res.headers.get('Content-Security-Policy'), /default-src 'self';.*frame-ancestors 'none'/);
    assert.doesNotMatch(res.headers.get('Content-Security-Policy'), /unsafe-inline/);
    assert.equal(res.headers.get('X-Frame-Options'), 'DENY');
  }
});

test('non-shop hosts serve a disallow-all robots file and an empty sitemap; the real shop passes through', async () => {
  const robots = await call(PREVIEW + '/robots.txt');
  assert.equal(robots.reached, false);
  assert.match(await robots.res.text(), /Disallow: \//);
  const map = await call(PREVIEW + '/sitemap.xml');
  assert.equal(map.reached, false);
  assert.ok(!(await map.res.text()).includes('<url>'));
  const shop = await call('https://splendidbeauty.co.uk/robots.txt');
  assert.equal(shop.reached, true);
});
