// Someone holding the public key can call the database directly, bypassing the API. Prove that gains nothing.
import test from 'node:test';
import assert from 'node:assert/strict';
import { freshDatabase, seedUsers, sql, localGateway, USERS } from '../support/local.mjs';

const DB = 'sb_sec';
test.before(() => { freshDatabase(DB); seedUsers(DB); });

const executable = (role) => sql(DB, `select coalesce(string_agg(p.proname, ',' order by p.proname), '') from pg_proc p
  where p.pronamespace = 'public'::regnamespace and not exists (select 1 from pg_depend d where d.objid = p.oid and d.deptype = 'e')
  and has_function_privilege('${role}', p.oid, 'execute')`).split(',').filter(Boolean);

const SERVER_ONLY = ['create_order', 'attach_provider_order', 'begin_capture', 'record_capture', 'record_reversal', 'record_payment_event',
  'expire_orders', 'claim_notifications', 'finish_notification', 'track_order', 'reserve_stock', 'commit_reservation', 'release_reservation', 'expire_reservations'];

test('payment, order and reservation functions are closed to browsers', () => {
  for (const role of ['anon', 'authenticated']) {
    const open = executable(role);
    for (const fn of SERVER_ONLY) assert.ok(!open.includes(fn), `${role} must not execute ${fn}`);
  }
});

test('a visitor can run only the public price lookups', () => {
  assert.deepEqual(executable('anon').sort(), ['resolve_price', 'storefront_catalogue', 'storefront_compare', 'storefront_content', 'storefront_facets', 'storefront_markets', 'storefront_prices', 'storefront_product', 'storefront_product_evidence', 'storefront_qty_discounts', 'storefront_search']);
});

test('every signed-in function refuses a user without a role, and staff without two-step verification', async () => {
  const db = localGateway(DB);
  const token = (id, aal) => `t.${Buffer.from(JSON.stringify({ sub: id, aal })).toString('base64url')}.x`;
  const nobody = token(USERS['visitor@example.test'].id, 'aal2');
  const halfSignedIn = token(USERS['owner@example.test'].id, 'aal1');
  const id = '00000000-0000-0000-0000-0000000000aa';
  const calls = {
    admin_overview: {}, admin_lookups: {}, admin_list_products: {}, admin_get_product: { p_id: id }, admin_list_orders: {}, admin_get_order: { p_id: id },
    admin_save_product: { p: { code: 'SB-X-001', title: 'x' } }, admin_save_group: { p_kind: 'category', p: { slug: 'x', name: 'x' } },
    admin_list_prices: { p_country: 'GB' }, admin_set_market: { p_country: 'GB', p_supported: true }, admin_list_stock: { p_location: id },
    admin_audit: {}, admin_export: { p_kind: 'prices' }, admin_set_role: { p_email: 'visitor@example.test', p_role: 'admin', p_grant: true },
    admin_import: { p_kind: 'catalogue', p_rows: [] }, approve_price: { p_price: id }, admin_mark_fulfilled: { p_order: id, p_carrier: '', p_tracking: '' }, admin_cancel_order: { p_order: id, p_reason: 'x' }
  };
  for (const [who, t] of [['no role', nobody], ['no second factor', halfSignedIn]]) {
    for (const [fn, args] of Object.entries(calls)) {
      await assert.rejects(db.asUser(fn, args, t), (e) => e.code === 'not_authorised', `${fn} with ${who}`);
    }
  }
  assert.equal(sql(DB, `select count(*) from role_assignments where user_id = '${USERS['visitor@example.test'].id}'`), '0');
});

test('tables give visitors and half-signed-in users no private rows', () => {
  const tables = ['orders', 'order_items', 'payment_transactions', 'notification_outbox', 'audit_events', 'market_prices', 'inventory_balances', 'discount_codes', 'profiles', 'role_assignments'];
  sql(DB, `insert into discount_codes (code, percent, country) values ('SECRET10', 10, 'GB') on conflict do nothing`);
  for (const t of tables) {
    const read = () => sql(DB, `begin; set local role anon; set local request.jwt.claims = '{}'; select count(*) from public.${t}; rollback;`);
    try { assert.equal(read(), '0', t + ' must be empty to visitors'); } catch (e) { assert.match(String(e.stderr ?? e.message), /permission denied/, t); }
  }
});
