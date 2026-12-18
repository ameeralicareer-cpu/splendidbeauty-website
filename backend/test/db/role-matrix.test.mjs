// Role matrix for EVERY admin_ function: what each restricted staff role can and cannot run, measured, not assumed.
// Output (set ROLE_MATRIX_OUT=file) lists the functions each role is allowed to reach.
import test from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { freshDatabase, seedUsers, sql, USERS } from '../support/local.mjs';

const DB = 'sb_role_matrix';
const CAT = '00000000-0000-0000-0000-0000000000c1';
test.before(() => {
  freshDatabase(DB); seedUsers(DB);
  sql(DB, `insert into auth.users (id, email) values ('${CAT}', 'catalogue@example.test')`);
  sql(DB, `insert into role_assignments (user_id, role) values ('${CAT}', 'staff_catalogue')`);
});
const list = () => sql(DB, `select p.proname || '|' || coalesce(pg_get_function_identity_arguments(p.oid), '') from pg_proc p
  where p.pronamespace = 'public'::regnamespace and p.proname ~ '^admin_' and has_function_privilege('authenticated', p.oid, 'execute')
  and not exists (select 1 from pg_depend d where d.objid = p.oid and d.deptype = 'e') order by 1`)
  .split('\n').filter(Boolean).map((l) => { const [name, args] = l.split('|'); return { name, args }; });
const DUMMY = (t) => /uuid\[\]/.test(t) ? "'{}'::uuid[]" : /\[\]/.test(t) ? "'{}'" : /^uuid/.test(t) ? "'00000000-0000-0000-0000-00000000dead'" : /jsonb/.test(t) ? "'{}'::jsonb" : /int|numeric/.test(t) ? '1' : /boolean/.test(t) ? 'false' : /date/.test(t) ? 'null' : "'x'";
const call = ({ name, args }) => `select public.${name}(${(args === '' ? [] : args.split(/,\s*(?=\w+ )/).map((a) => a.replace(/ DEFAULT .*/, '').trim())).map((a) => DUMMY(a.replace(/^\w+ /, ''))).join(', ')})`;
const aal2 = (id) => ({ sub: id, aal: 'aal2', amr: [{ method: 'totp', timestamp: Math.floor(Date.now() / 1000) }] });
const reachable = (claims, f) => {
  try { sql(DB, `begin; set local role authenticated; set local request.jwt.claims = '${JSON.stringify(claims)}'; ${call(f)}; rollback;`); return true; }
  catch (e) { return !/not_authorised|permission denied/.test(String(e.stderr)); }
};
const ROLES = { owner: aal2(USERS['owner@example.test'].id), staff_catalogue: aal2(CAT), staff_orders: aal2(USERS['stock@example.test'].id) };

test('restricted staff roles reach a strict subset of what the owner reaches, and never the sensitive actions', () => {
  const fns = list(); assert.ok(fns.length > 100);
  const allowed = Object.fromEntries(Object.entries(ROLES).map(([r, c]) => [r, new Set(fns.filter((f) => reachable(c, f)).map((f) => f.name))]));
  for (const r of ['staff_catalogue', 'staff_orders']) for (const n of allowed[r]) assert.ok(allowed.owner.has(n), `${r} reaches ${n} but the owner does not`);
  const SENSITIVE = ['admin_set_role', 'admin_approve_price', 'approve_price', 'admin_cancel_order', 'admin_mark_fulfilled', 'admin_set_market', 'admin_set_test_contact', 'admin_import', 'admin_refund_order', 'admin_restore_stock', 'admin_revoke_tracking_links'];
  const present = SENSITIVE.filter((n) => fns.some((f) => f.name === n));
  assert.ok(present.length >= 4, 'sensitive names found: ' + present.join(','));
  for (const n of present) {
    assert.ok(!allowed.staff_catalogue.has(n), `staff_catalogue can reach ${n}`);
    if (['admin_set_role', 'admin_approve_price', 'admin_set_market', 'admin_set_test_contact'].includes(n)) assert.ok(!allowed.staff_orders.has(n), `staff_orders can reach ${n}`);
  }
  assert.ok(!allowed.staff_catalogue.has('admin_list_orders') && !allowed.staff_catalogue.has('admin_get_order'), 'catalogue staff must not read orders');
  assert.ok(!allowed.staff_orders.has('admin_save_product'), 'order staff must not edit products');
  if (process.env.ROLE_MATRIX_OUT) writeFileSync(process.env.ROLE_MATRIX_OUT, JSON.stringify(Object.fromEntries(Object.entries(allowed).map(([r, s]) => [r, [...s].sort()])), null, 1));
  console.log('functions', fns.length, 'owner', allowed.owner.size, 'catalogue', allowed.staff_catalogue.size, 'orders', allowed.staff_orders.size);
});
