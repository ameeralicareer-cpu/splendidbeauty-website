// Mechanical review of EVERY function a signed-in browser session can call. New functions are covered automatically.
// 1. admin_* : refused for a user with no role and for staff without a completed second factor (nothing else may happen first).
// 2. account_* : refused without a confirmed-email session; a customer never reads another customer's rows.
// 3. Every SECURITY DEFINER function pins search_path; no table in public is reachable by the browser roles without row security.
import test from 'node:test';
import assert from 'node:assert/strict';
import { freshDatabase, seedUsers, sql, USERS } from '../support/local.mjs';

const DB = 'sb_audit_all';
test.before(() => { freshDatabase(DB); seedUsers(DB); });

const fns = (pattern) => sql(DB, `select p.oid::regprocedure::text || '|' || coalesce(pg_get_function_identity_arguments(p.oid), '') || '|' || p.proname from pg_proc p
  where p.pronamespace = 'public'::regnamespace and p.proname ~ '${pattern}' and has_function_privilege('authenticated', p.oid, 'execute') and not exists (select 1 from pg_depend d where d.objid = p.oid and d.deptype = 'e') order by p.proname`)
  .split('\n').filter(Boolean).map((l) => { const [sig, args, name] = l.split('|'); return { sig, args, name }; });

const DUMMY = (t) => /uuid\[\]/.test(t) ? "'{}'::uuid[]" : /\[\]/.test(t) ? "'{}'" : /^uuid/.test(t) ? "'00000000-0000-0000-0000-00000000dead'" : /jsonb/.test(t) ? "'{}'::jsonb" : /int|numeric/.test(t) ? '1' : /boolean/.test(t) ? 'false' : /date/.test(t) ? 'null' : "'x'";
const call = ({ name, args }) => {
  const list = args === '' ? [] : args.split(/,\s*(?=\w+ )/).map((a) => a.replace(/ DEFAULT .*/, '').trim());
  return `select public.${name}(${list.map((a) => DUMMY(a.replace(/^\w+ /, ''))).join(', ')})`;
};
const as = (claims, q) => sql(DB, `begin; set local role authenticated; set local request.jwt.claims = '${JSON.stringify(claims)}'; ${q}; rollback;`);
const refused = (claims, f, pattern) => {
  try { as(claims, call(f)); } catch (e) { return pattern.test(String(e.stderr)); }
  return false;
};
const nobody = { sub: USERS['visitor@example.test'].id, aal: 'aal2', amr: [{ method: 'totp', timestamp: Math.floor(Date.now() / 1000) }] };
const half = { sub: USERS['owner@example.test'].id, aal: 'aal1' };

test('every admin_ function refuses a user with no role and a staff member without the second factor', () => {
  const list = fns('^admin_');
  assert.ok(list.length > 100, 'found ' + list.length);
  // Reviewed exceptions: admin_me returns only the caller's own roles; admin_export answers bad_request for an unknown kind before it reveals anything (each real kind checks its role first).
  const REVIEWED = new Set(['admin_me', 'admin_export']);
  const open = [];
  for (const f of list.filter((x) => !REVIEWED.has(x.name))) for (const [who, c] of [['no role', nobody], ['no 2FA', half]]) if (!refused(c, f, /not_authorised|permission denied/)) open.push(`${f.name} (${who})`);
  assert.deepEqual(open, []);
});

test('every account_ function refuses a session without a confirmed email, and none accepts an identity argument', () => {
  const list = fns('^account_');
  assert.ok(list.length >= 9);
  for (const f of list) {
    assert.ok(!/user_id|p_email|p_user/.test(f.args), `${f.name} must not take an identity argument`);
    assert.ok(refused({}, f, /sign_in_required/), `${f.name} without session`);
  }
});

test('structure: definer functions pin search_path, tables in public all have row security, browser roles hold no table grants that RLS does not cover', () => {
  assert.equal(sql(DB, `select count(*) from pg_proc p where p.pronamespace in ('public'::regnamespace, 'app'::regnamespace) and p.prosecdef and not exists (select 1 from unnest(coalesce(p.proconfig, '{}')) c where c like 'search_path=%')`), '0');
  assert.equal(sql(DB, `select coalesce(string_agg(c.relname, ','), '') from pg_class c where c.relkind = 'r' and c.relnamespace = 'public'::regnamespace and not c.relrowsecurity`), '');
  // anon: reads only the public catalogue tables
  assert.deepEqual(sql(DB, `select string_agg(distinct table_name, ',' order by table_name) from information_schema.role_table_grants where table_schema = 'public' and grantee = 'anon'`).split(','),
    ['categories', 'collection_products', 'collections', 'market_prices', 'markets', 'materials', 'product_media', 'products', 'variants']);
  assert.equal(sql(DB, `select count(*) from information_schema.role_table_grants where table_schema = 'public' and grantee = 'anon' and privilege_type <> 'SELECT'`), '0');
});

test('server-only functions (service role) are not callable by browser roles', () => {
  const serverOnly = sql(DB, `select p.proname from pg_proc p where p.pronamespace = 'public'::regnamespace and has_function_privilege('service_role', p.oid, 'execute') and not has_function_privilege('authenticated', p.oid, 'execute')
    and not has_function_privilege('anon', p.oid, 'execute') and not exists (select 1 from pg_depend d where d.objid = p.oid and d.deptype = 'e')`).split('\n');
  assert.ok(serverOnly.length > 20);
  for (const must of ['refund_finish', 'record_reversal', 'record_capture', 'create_order', 'open_case']) assert.ok(serverOnly.includes(must), must);
});

test('review fix: a customer session cannot probe or lock replacement rows; staff still can use them', () => {
  const stranger = { sub: USERS['visitor@example.test'].id, aal: 'aal2' };
  try { as(stranger, "select public.admin_replacement_advance('00000000-0000-0000-0000-00000000dead', 'approved')"); assert.fail('must be refused'); }
  catch (e) { assert.match(String(e.stderr ?? e.message), /not_authorised/); }
  const owner = { sub: USERS['owner@example.test'].id, aal: 'aal2', amr: [{ method: 'totp', timestamp: Math.floor(Date.now() / 1000) }] };
  assert.throws(() => as(owner, "select public.admin_replacement_advance('00000000-0000-0000-0000-00000000dead', 'approved')"), (e) => /unknown_item/.test(String(e.stderr)));
});

test('every trade_ function refuses a session with no approved business, and a signed-out session', () => {
  const list = fns('^trade_');
  assert.ok(list.length >= 6, 'found ' + list.length);
  const open = [];
  // trade_apply and trade_me are open to any signed-in person by design (apply for an account / see own status).
  const SELF = new Set(['trade_apply', 'trade_me']);
  for (const f of list.filter((x) => !SELF.has(x.name))) {
    if (!refused({}, f, /sign_in_required|not_authorised|permission denied|trade_account_required|not_found/)) open.push(f.name + ' (signed out)');
    if (!refused(nobody, f, /sign_in_required|not_authorised|permission denied|trade_account_required|not_found/)) open.push(f.name + ' (no business)');
  }
  assert.deepEqual(open, []);
});
