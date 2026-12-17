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
test('rollback removes only the new function', () => {
  psql(['-1', '-f', root + 'rollback/0040_guest_order_tracking.down.sql']);
  assert.equal(sql(`select count(*) from pg_proc where proname = 'track_order_details'`), '0');
  assert.equal(sql(`select count(*) from pg_proc where proname = 'track_order'`), '1');
});
