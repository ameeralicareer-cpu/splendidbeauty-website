// Migration 0040: guest tracking shows only what a guest may see, and only with the right proof. Synthetic fixtures only.
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../../supabase/', import.meta.url));
const DB = 'sb_guesttrack';
const base = ['-X', '-q', '-t', '-A', '-v', 'ON_ERROR_STOP=1'];
const psql = (args, db = DB) => execFileSync('psql', [...base, '-d', db, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const sql = (q, db) => psql(['-c', q], db);
const files = (dir) => readdirSync(root + dir).filter((f) => f.endsWith('.sql')).sort().map((f) => root + dir + '/' + f);
const HASH = 'a'.repeat(64);
test.before(() => {
  sql(`drop database if exists ${DB} with (force)`, 'postgres'); sql(`create database ${DB}`, 'postgres');
  psql(['-f', root + 'test-support/supabase_shim.sql']);
  for (const f of files('migrations')) psql(['-1', '-f', f]);
  sql(`insert into products (code, slug, legacy_url, title, status) values ('SB-RG-T','sb-rg-t','/products/sb-rg-t','Test shear','published')`);
  sql(`insert into variants (product_id, sku, option_label) select id,'SB-RG-T-1','6 inch' from products where code='SB-RG-T'`);
  sql(`insert into market_prices (variant_id, country, currency, tier, min_qty, amount_minor, state) select id,'GB','GBP','retail',1,1000,'draft' from variants where sku='SB-RG-T-1'`);
  sql(`insert into orders (number, status, email, full_name, phone, ship_to, country, currency, currency_exponent, subtotal_minor, discount_minor, total_minor, idempotency_key, request_hash, access_token_hash, paid_at)
       values ('SB-TRK-1','paid','secret.person@example.test','Secret Person','07000000000','{"line1":"1 Private Road","postcode":"ZZ1 1ZZ"}','GB','GBP',2,1000,0,1000,'k1','h1','${HASH}', now())`);
  sql(`insert into order_items (order_id, variant_id, price_id, sku, title, option_label, quantity, unit_minor, line_minor) select o.id, v.id, (select id from market_prices where variant_id = v.id limit 1),'SB-RG-T-1','Test shear','6 inch',1,1000,1000 from orders o, variants v where o.number='SB-TRK-1' and v.sku='SB-RG-T-1'`);
  sql(`insert into shipments (order_id, carrier, tracking_number) select id,'Evri','TESTTRACK123' from orders where number='SB-TRK-1'`);
  sql(`insert into tracking_events (shipment_id, status) select id,'in_transit' from shipments`);
});
test.after(() => sql(`drop database if exists ${DB} with (force)`, 'postgres'));
const call = (n, h, v) => sql(`select public.track_order_details('${n}', ${h ? `'${h}'` : 'null'}, ${v ? 'true' : 'false'})`);

test('the checkout token shows the order, shipments and delivery notes', () => {
  const j = JSON.parse(call('SB-TRK-1', HASH));
  assert.equal(j.number, 'SB-TRK-1'); assert.equal(j.status, 'paid');
  assert.equal(j.items[0].title, 'Test shear'); assert.equal(j.shipments[0].carrier, 'Evri'); assert.equal(j.shipments[0].tracking_number, 'TESTTRACK123');
  assert.equal(j.shipments[0].events[0].status, 'in_transit');
});
test('nothing personal or financial is ever returned', () => {
  const text = call('SB-TRK-1', HASH);
  for (const secret of ['secret.person', 'Secret Person', '07000000000', 'Private Road', 'ZZ1 1ZZ', 'total_minor', 'unit_minor', 'email', 'phone', 'ship_to', 'access_token']) assert.ok(!text.includes(secret), 'leaks ' + secret);
});
test('without the proof the answer is empty, whatever the order number', () => {
  assert.equal(call('SB-TRK-1', 'b'.repeat(64)), '');
  assert.equal(call('SB-TRK-1', null), '');
  assert.equal(call('SB-NOPE-9', HASH), '');
  assert.equal(call('SB-TRK-1', '', false), '');
});
test('a verified link works without the checkout token, and only the server role may ask', () => {
  assert.equal(JSON.parse(call('sb-trk-1', null, true)).number, 'SB-TRK-1');
  for (const role of ['anon', 'authenticated']) assert.equal(sql(`select has_function_privilege('${role}','public.track_order_details(text,text,boolean)','execute')`), 'f');
  assert.equal(sql(`select has_function_privilege('service_role','public.track_order_details(text,text,boolean)','execute')`), 't');
});
test('0041: the counter is readable only by the server role, starts at 0, and the staff action is reachable only by signed-in staff', () => {
  for (const role of ['anon', 'authenticated']) assert.equal(sql(`select has_function_privilege('${role}','public.order_tracking_epoch(text)','execute')`), 'f');
  assert.equal(sql(`select has_function_privilege('service_role','public.order_tracking_epoch(text)','execute')`), 't');
  assert.equal(sql(`select has_function_privilege('anon','public.admin_revoke_tracking_links(uuid,text)','execute')`), 'f');
  assert.equal(sql(`select has_function_privilege('authenticated','public.admin_revoke_tracking_links(uuid,text)','execute')`), 't');
  assert.equal(sql(`select public.order_tracking_epoch('sb-trk-1')`), '0');
  assert.equal(sql(`select coalesce(public.order_tracking_epoch('SB-NOPE-9')::text, 'none')`), 'none');
  assert.equal(sql(`select count(*) from orders where tracking_epoch <> 0`), '0');
  assert.equal(sql(`select prosecdef and proconfig::text like '%search_path%' from pg_proc where proname = 'admin_revoke_tracking_links'`), 't');
});
test('0041: the counter is bounded; the atomic lookup needs the exact counter; revocation at the limit is refused', () => {
  assert.equal(JSON.parse(sql(`select public.track_order_by_link('sb-trk-1', 0)`)).number, 'SB-TRK-1');
  for (const e of ['1', '-1', 'null']) assert.equal(sql(`select coalesce(public.track_order_by_link('SB-TRK-1', ${e})::text, 'none')`), 'none');
  assert.equal(sql(`select coalesce(public.track_order_by_link('SB-NOPE-9', 0)::text, 'none')`), 'none');
  for (const role of ['anon', 'authenticated']) assert.equal(sql(`select has_function_privilege('${role}','public.track_order_by_link(text,integer)','execute')`), 'f');
  assert.throws(() => sql(`update orders set tracking_epoch = 1000000000 where number = 'SB-TRK-1'`), /check constraint/);
  assert.throws(() => sql(`update orders set tracking_epoch = -1 where number = 'SB-TRK-1'`), /check constraint/);
  sql(`update orders set tracking_epoch = 999999999 where number = 'SB-TRK-1'`);
  assert.equal(sql(`select coalesce(public.track_order_by_link('SB-TRK-1', 999999999)::text, 'none') <> 'none'`), 't');
  assert.throws(() => sql(`begin; set local role authenticated; set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-000000000001","aal":"aal2","amr":[{"method":"totp","timestamp":${Math.floor(Date.now() / 1000)}}]}'; select public.admin_revoke_tracking_links((select id from public.orders where number='SB-TRK-1'), 'limit test reason'); rollback;`), /revocation_limit|not_authorised/);
  sql(`update orders set tracking_epoch = 0 where number = 'SB-TRK-1'`);
});
test('0041 upgrade: orders that exist before the migration start at 0, keep their checkout token and their v1 links', () => {
  const UP = 'sb_guesttrack_up';
  sql(`drop database if exists ${UP} with (force)`, 'postgres'); sql(`create database ${UP}`, 'postgres');
  try {
    psql(['-f', root + 'test-support/supabase_shim.sql'], UP);
    for (const f of files('migrations').filter((x) => !x.includes('0041_'))) psql(['-1', '-f', f], UP);
    sql(`insert into orders (number, status, email, full_name, phone, ship_to, country, currency, currency_exponent, subtotal_minor, discount_minor, total_minor, idempotency_key, request_hash, access_token_hash)
         values ('SB-OLD-1','paid','a@example.test','A','0','{}','GB','GBP',2,1000,0,1000,'k9','h9','${HASH}')`, UP);
    psql(['-1', '-f', files('migrations').find((x) => x.includes('0041_'))], UP);
    assert.equal(sql(`select tracking_epoch from orders where number = 'SB-OLD-1'`, UP), '0');
    assert.equal(JSON.parse(sql(`select public.track_order_details('SB-OLD-1','${HASH}',false)`, UP)).number, 'SB-OLD-1', 'the checkout token still works');
    assert.equal(sql(`select access_token_hash from orders where number = 'SB-OLD-1'`, UP), HASH);
  } finally { sql(`drop database if exists ${UP} with (force)`, 'postgres'); }
});
test('0041 rollback keeps revocations: step 1 only stops the staff action; step 2 refuses while any order is revoked unless explicitly allowed', () => {
  const down = root + 'rollback/0041_tracking_link_revocation.down.sql';
  sql(`update orders set tracking_epoch = 2 where number = 'SB-TRK-1'`);
  psql(['-1', '-f', down]);
  assert.equal(sql(`select count(*) from pg_proc where proname = 'admin_revoke_tracking_links'`), '0');
  assert.equal(sql(`select tracking_epoch from orders where number = 'SB-TRK-1'`), '2', 'the revocation is still recorded');
  assert.equal(sql(`select count(*) from pg_proc where proname in ('order_tracking_epoch','track_order_by_link')`), '2', 'the checks stay, so revoked links stay revoked');
  assert.equal(sql(`select coalesce(public.track_order_by_link('SB-TRK-1', 0)::text, 'none')`), 'none');
  psql(['-1', '-c', "set sb.allow_unrevoke = 'yes'", '-f', down]);
  assert.equal(sql(`select count(*) from information_schema.columns where table_name = 'orders' and column_name = 'tracking_epoch'`), '0', 'removed only with the explicit setting');
  assert.equal(sql(`select count(*) from pg_proc where proname in ('order_tracking_epoch','track_order_by_link')`), '0');
  assert.equal(JSON.parse(call('SB-TRK-1', HASH)).number, 'SB-TRK-1', 'guest tracking from 0040 is intact');
});
test('rollback removes only the new function', () => {
  psql(['-1', '-f', root + 'rollback/0040_guest_order_tracking.down.sql']);
  assert.equal(sql(`select count(*) from pg_proc where proname = 'track_order_details'`), '0');
  assert.equal(sql(`select count(*) from pg_proc where proname = 'track_order'`), '1');
});
