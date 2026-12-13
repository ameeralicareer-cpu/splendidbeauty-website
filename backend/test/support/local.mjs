// TEST ONLY. A stand-in for Supabase: database calls go to a local PostgreSQL with the same
// roles and claims, and sign-in accepts fixed synthetic accounts. PayPal is faked.
import { execFileSync, execFile } from 'node:child_process';
import { readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dbError } from '../../src/gateway.js';

const root = fileURLToPath(new URL('../../supabase/', import.meta.url));
const base = ['-X', '-q', '-t', '-A', '-v', 'ON_ERROR_STOP=1'];
export const files = (dir) => readdirSync(root + dir).filter((f) => f.endsWith('.sql')).sort().map((f) => root + dir + '/' + f);
export const psql = (db, args) => execFileSync('psql', [...base, '-d', db, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
export const sql = (db, q) => psql(db, ['-c', q]);

export function freshDatabase(name) {
  sql('postgres', `drop database if exists ${name} with (force)`);
  sql('postgres', `create database ${name}`);
  psql(name, ['-f', root + 'test-support/supabase_shim.sql']);
  for (const f of files('migrations')) psql(name, ['-1', '-f', f]);
}

export const USERS = {
  'owner@example.test': { id: '00000000-0000-0000-0000-000000000001', roles: ['owner'] },
  'stock@example.test': { id: '00000000-0000-0000-0000-000000000002', roles: ['staff_orders'] },
  'visitor@example.test': { id: '00000000-0000-0000-0000-000000000003', roles: [] }
};
export const PASSWORD = 'synthetic-test-only';
export const CODE = '246810';
export function seedUsers(db) {
  for (const [email, u] of Object.entries(USERS)) {
    sql(db, `insert into auth.users (id, email) values ('${u.id}', '${email}')`);
    for (const r of u.roles) sql(db, `insert into role_assignments (user_id, role) values ('${u.id}', '${r}')`);
  }
}

const lit = (v) => {
  if (v === null || v === undefined) return 'null';
  const s = Array.isArray(v) && v.every((x) => typeof x === 'string') ? '{' + v.map((x) => JSON.stringify(x)).join(',') + '}'
    : typeof v === 'object' ? JSON.stringify(v) : String(v);
  return "'" + s.replace(/'/g, "''") + "'";
};
// jsonb parameters; everything else is passed as an untyped literal and coerced by PostgreSQL.
const JSONB = new Set(['p', 'p_rows', 'p_media']);

export function localGateway(db) {
  let voids = null; // functions that return nothing need a cast before they can be read back
  const registered = new Map(); // accounts created through sign-up: email -> {id, password}
  const rpc = (fn, args, role, claims) => new Promise((resolve, reject) => {
    voids ??= new Set(sql(db, "select proname from pg_proc where pronamespace = 'public'::regnamespace and prorettype = 'void'::regtype").split('\n'));
    if (!/^[a-z_]+$/.test(fn)) return reject(new Error('bad function'));
    const list = Object.entries(args).map(([k, v]) => {
      if (!/^p[a-z_]*$/.test(k)) throw new Error('bad argument');
      return `${k} => ${JSONB.has(k) && v !== null ? lit(JSON.stringify(v)) + '::jsonb' : lit(v)}`;
    }).join(', ');
    const q = `begin; set local role ${role}; set local request.jwt.claims = ${lit(JSON.stringify(claims))};
      select to_jsonb(x.v) from (select public.${fn}(${list})${voids.has(fn) ? '::text' : ''} as v) x; commit;`;
    execFile('psql', [...base, '-d', db, '-c', q], { maxBuffer: 1 << 25 }, (error, out, stderr) => {
      if (error) { if (process.env.SBDEBUG) console.error('DBERR', stderr.slice(0, 400)); return reject(dbError((/ERROR:\s+(.*)/.exec(stderr) ?? [])[1] ?? 'unknown')); }
      const text = out.trim();
      resolve(text === '' || text === '""' ? null : JSON.parse(text));
    });
  });
  const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
  const token = (sub, aal) => `test.${b64({ sub, aal, amr: [{ method: 'totp', timestamp: Math.floor(Date.now() / 1000) }] })}.unsigned`;
  const claimsOf = (t) => JSON.parse(Buffer.from(t.split('.')[1], 'base64url'));
  const factors = new Map(); // user id -> factor

  const validRefresh = new Set(); let refreshCount = 0;
  const files = new Map(); // stored path -> bytes
  return {
    factors,
    files,
    async upload(bucket, path, bytes, type, t) {
      // Same storage rule as Supabase, evaluated as the signed-in user.
      const claims = claimsOf(t);
      try {
        psql(db, ['-c', `begin; set local role authenticated; set local request.jwt.claims = ${lit(JSON.stringify(claims))}; insert into storage.objects (bucket_id, name) values (${lit(bucket)}, ${lit(path)}); commit;`]);
      } catch { throw Object.assign(dbError('not_authorised')); }
      files.set(bucket + '/' + path, Buffer.from(bytes));
    },
    async uploadAsServer(bucket, path, bytes) { files.set(bucket + '/' + path, Buffer.from(bytes)); },
    async download(bucket, path) { const f = files.get(bucket + '/' + path); if (!f) throw dbError('not_found'); return f; },
    asUser: (fn, args, t) => rpc(fn, args, 'authenticated', claimsOf(t)),
    asVisitor: (fn, args) => rpc(fn, args, 'anon', {}),
    asServer: (fn, args) => rpc(fn, args, 'service_role', {}),
    async auth(path, o = {}) {
      const ok = (data) => ({ ok: true, status: 200, data }), no = (status = 400) => ({ ok: false, status, data: null });
      if (path === 'recover') return ok({});
      if (path === 'user' && o.method === 'PUT') {
        const found = [...registered.values()].find((u) => 'recovery-' + u.id === o.token);
        if (!found) return no(401);
        found.password = o.body.password; return ok({});
      }
      if (path.startsWith('logout')) return ok({});
      if (path === 'signup') {
        if (USERS[o.body.email] || registered.has(o.body.email)) return no(422);
        const id = '10000000-0000-0000-0000-' + String(registered.size + 1).padStart(12, '0');
        sql(db, `insert into auth.users (id, email) values ('${id}', ${lit(o.body.email)})`);
        registered.set(o.body.email, { id, password: o.body.password });
        return ok({ user: { id } });
      }
      if (path.startsWith('token') && o.body.refresh_token) {
        const id = /^refresh-([0-9a-f-]{36})-(\d+)$/.exec(o.body.refresh_token);
        if (!id || !validRefresh.delete(o.body.refresh_token)) return no(400);
        const next = `refresh-${id[1]}-${++refreshCount}`; validRefresh.add(next);
        return ok({ access_token: token(id[1], 'aal1'), expires_in: 3600, refresh_token: next });
      }
      if (path.startsWith('token')) {
        const u = USERS[o.body.email] ?? registered.get(o.body.email);
        if (!u || o.body.password !== (u.password ?? PASSWORD)) return no();
        const f = factors.get(u.id);
        const first = `refresh-${u.id}-${++refreshCount}`; validRefresh.add(first);
        return ok({ access_token: token(u.id, 'aal1'), expires_in: 3600, refresh_token: first, user: { factors: f ? [f] : [] } });
      }
      if (path.startsWith('logout')) return ok({});
      const sub = claimsOf(o.token).sub;
      if (path === 'user') return ok({ factors: factors.has(sub) ? [factors.get(sub)] : [] });
      if (path === 'factors') {
        factors.set(sub, { id: 'factor-' + sub.slice(-2), factor_type: 'totp', status: 'unverified' });
        return ok({ id: factors.get(sub).id, totp: { secret: 'TESTSECRET', qr_code: '<svg xmlns="http://www.w3.org/2000/svg" width="120" height="120"><rect width="120" height="120" fill="#ccc"/><text x="20" y="64">test QR</text></svg>' } });
      }
      if (o.method === 'DELETE') { factors.delete(sub); return ok({}); }
      if (path.endsWith('/challenge')) return ok({ id: 'challenge-1' });
      if (path.endsWith('/verify')) {
        if (o.body.code !== CODE || !factors.has(sub)) return no(422);
        factors.get(sub).status = 'verified';
        return ok({ access_token: token(sub, 'aal2'), expires_in: 3600 });
      }
      return no(404);
    }
  };
}

/** Fake PayPal. `tamper` lets a test change what was "captured". */
export function fakePayPal(merchant = 'TESTMERCHANT') {
  const orders = new Map();
  const state = { orders, tamper: null, signatureOk: true, decline: false, calls: [], refunds: new Map(), refundMode: 'COMPLETED' };
  state.fetch = async (url, init = {}) => {
    const u = new URL(url);
    const body = init.body && String(init.body).startsWith('{') ? JSON.parse(init.body) : null;
    state.calls.push({ host: u.host, path: u.pathname, body, headers: init.headers });
    const reply = (d, status = 200) => Response.json(d, { status });
    if (u.host === 'api.resend.com') return reply({ id: 'email' });
    if (u.host !== 'api-m.sandbox.paypal.com') throw new Error('tests must never call ' + u.host);
    if (u.pathname === '/v1/oauth2/token') return reply({ access_token: 'sandbox-token' });
    if (u.pathname === '/v1/notifications/verify-webhook-signature') return reply({ verification_status: state.signatureOk ? 'SUCCESS' : 'FAILURE' });
    if (u.pathname === '/v2/checkout/orders') {
      const id = 'PPORDER' + String(orders.size + 1).padStart(6, '0');
      orders.set(id, { id, purchase_units: [{ ...body.purchase_units[0], payee: { merchant_id: merchant }, payments: { captures: [] } }] });
      return reply({ id }, 201);
    }
    const rf = /^\/v2\/payments\/captures\/([^/]+)\/refund$/.exec(u.pathname);
    if (rf) {
      const rid = new Headers(init.headers).get('PayPal-Request-Id');
      if (state.refundMode === 'FAIL') return reply({ name: 'UNPROCESSABLE_ENTITY' }, 422);
      if (state.refundMode === 'NETWORK') throw new Error('network down');
      if (!state.refunds.has(rid)) state.refunds.set(rid, { id: 'REFUND-' + (state.refunds.size + 1), status: state.refundMode, amount: body.amount, capture: rf[1] });
      return reply(state.refunds.get(rid), 201);
    }
    const m = /^\/v2\/checkout\/orders\/([^/]+)(\/capture)?$/.exec(u.pathname);
    const o = m && orders.get(m[1]);
    if (!o) return reply({}, 404);
    if (m[2]) {
      if (state.decline) return reply({ name: 'UNPROCESSABLE_ENTITY', details: [{ issue: 'INSTRUMENT_DECLINED' }] }, 422);
      const unit = o.purchase_units[0];
      if (unit.payments.captures.length) return reply({ name: 'ORDER_ALREADY_CAPTURED' }, 422);
      unit.payments.captures.push({ id: 'CAP-' + o.id, status: 'COMPLETED', amount: { currency_code: unit.amount.currency_code, value: unit.amount.value }, ...state.tamper });
    }
    return reply(o);
  };
  return state;
}

export const testEnv = {
  APP_ENV: 'staging', PAYPAL_ENV: 'sandbox', PAYPAL_CLIENT_ID: 'sandbox-id', PAYPAL_CLIENT_SECRET: 'sandbox-secret', PAYPAL_WEBHOOK_ID: 'WH-TEST',
  PAYPAL_MERCHANT_ID: 'TESTMERCHANT', ORDER_TOKEN_SECRET: 'x'.repeat(40), OUTBOX_CRON_SECRET: 'y'.repeat(40), NOTIFY_MODE: 'sink', NOTIFY_EMAILS: 'owner@example.test'
};
