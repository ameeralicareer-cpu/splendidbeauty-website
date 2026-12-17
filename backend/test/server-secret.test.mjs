import test from 'node:test';
import assert from 'node:assert/strict';
import { serverSecret, forgetServerSecrets } from '../src/server-secret.js';

test('an environment value wins and the database is not asked', async () => {
  forgetServerSecrets(); let calls = 0;
  const db = { asServer: async () => { calls++; return 'db'; } };
  assert.equal(await serverSecret(db, { ORDER_TOKEN_SECRET: 'env' }, 'ORDER_TOKEN_SECRET'), 'env');
  assert.equal(calls, 0);
});
test('the database value is fetched once, then remembered per project', async () => {
  forgetServerSecrets(); let calls = 0;
  const db = { asServer: async () => { calls++; return 'generated'; } };
  const env = { SUPABASE_URL: 'https://a.example' };
  assert.equal(await serverSecret(db, env, 'ORDER_TOKEN_SECRET'), 'generated');
  assert.equal(await serverSecret(db, env, 'ORDER_TOKEN_SECRET'), 'generated');
  assert.equal(calls, 1);
  assert.equal(await serverSecret(db, { SUPABASE_URL: 'https://b.example' }, 'ORDER_TOKEN_SECRET'), 'generated');
  assert.equal(calls, 2, 'another project is never served from this memory');
});
test('an empty answer is never remembered', async () => {
  forgetServerSecrets(); let calls = 0;
  const db = { asServer: async () => { calls++; return ''; } };
  await serverSecret(db, {}, 'ORDER_TOKEN_SECRET'); await serverSecret(db, {}, 'ORDER_TOKEN_SECRET');
  assert.equal(calls, 2);
});
