import test from 'node:test';
import assert from 'node:assert/strict';
import { authRoute } from '../src/api/auth.js';
import { ApiError } from '../src/http.js';

const URL_ = 'https://staging.example.test/api/v1/auth/refresh';
const future = () => Math.floor(Date.now() / 1000) + 3600;
const refreshRequest = (deadline = future()) => new Request(URL_, { method: 'POST', headers: { Origin: 'https://staging.example.test', 'Content-Type': 'application/json', Cookie: `__Host-sb_admin_rt=${deadline}.abcdef123456` }, body: '{}' });
const noLimit = async () => {};
const jwt = (claims) => 'h.' + Buffer.from(JSON.stringify(claims)).toString('base64url') + '.s';
const setCookies = (res) => res.headers.getSetCookie();

test('a network fault during refresh is temporary and keeps the cookies', async () => {
  const db = { auth: async () => { throw new TypeError('fetch failed'); } };
  await assert.rejects(authRoute('refresh', refreshRequest(), db, noLimit), (e) => e instanceof ApiError && e.status === 503 && e.code === 'temporarily_unavailable');
});

test('an auth server error during refresh is temporary and keeps the cookies', async () => {
  const db = { auth: async () => ({ ok: false, status: 502, data: null }) };
  await assert.rejects(authRoute('refresh', refreshRequest(), db, noLimit), (e) => e.status === 503);
});

test('a refused refresh token answers 401 but does NOT clear cookies another tab may just have renewed', async () => {
  const db = { auth: async () => ({ ok: false, status: 400, data: { error: 'invalid_grant' } }) };
  const res = await authRoute('refresh', refreshRequest(), db, noLimit);
  assert.equal(res.status, 401);
  assert.deepEqual(setCookies(res), [], 'no Set-Cookie, so a valid cookie stored by another tab survives');
});

test('an expired sign-in deadline still clears the cookies', async () => {
  const res = await authRoute('refresh', refreshRequest(Math.floor(Date.now() / 1000) - 5), { auth: async () => { throw new Error('must not be called'); } }, noLimit);
  assert.equal(res.status, 401);
  assert.equal(setCookies(res).length, 2);
});

test('a successful refresh reports when the sign-in ends and keeps the absolute deadline', async () => {
  const deadline = future();
  const access = jwt({ aal: 'aal2', exp: Math.floor(Date.now() / 1000) + 3600 });
  const db = { auth: async () => ({ ok: true, status: 200, data: { access_token: access, refresh_token: 'newtoken123456', expires_in: 3600 } }), asUser: async () => ({ roles: ['owner'], mfa: true }) };
  const res = await authRoute('refresh', refreshRequest(deadline), db, noLimit);
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.session_ends, deadline);
  assert.equal(body.aal, 'aal2');
  assert.match(setCookies(res).find((c) => c.startsWith('__Host-sb_admin_rt=')), new RegExp(`^__Host-sb_admin_rt=${deadline}\\.newtoken123456`));
});

test('a role removed from the account ends the session at refresh', async () => {
  const access = jwt({ exp: Math.floor(Date.now() / 1000) + 3600 });
  const db = { auth: async () => ({ ok: true, status: 200, data: { access_token: access, refresh_token: 'newtoken123456' } }), asUser: async () => ({ roles: [] }) };
  const res = await authRoute('refresh', refreshRequest(), db, noLimit);
  assert.equal(res.status, 401);
  assert.equal(setCookies(res).length, 2);
});
