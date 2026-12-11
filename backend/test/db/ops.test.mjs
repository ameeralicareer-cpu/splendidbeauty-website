// Content, agreements, price history, shipments, replacements, evidence, OEM configurator, operations (migration 0020).
// Synthetic fixtures only: none of these numbers are real prices or costs.
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../../supabase/', import.meta.url));
const DB = 'sb_ops';
const base = ['-X', '-q', '-t', '-A', '-v', 'ON_ERROR_STOP=1'];
const psql = (args, db = DB) => execFileSync('psql', [...base, '-d', db, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const sql = (q, db) => psql(['-c', q], db);
const files = (dir) => readdirSync(root + dir).filter((f) => f.endsWith('.sql')).sort().map((f) => root + dir + '/' + f);
function wrap(who, q) {
  const role = who === null ? 'anon' : who === 'server' ? 'service_role' : 'authenticated';
  const claims = who && who !== 'server' ? JSON.stringify({ sub: who.id, aal: who.aal ?? 'aal1', amr: [{ method: 'totp', timestamp: who.stale ? 1000 : Math.floor(Date.now() / 1000) }] }) : '{}';
  return `begin; set local role ${role}; set local request.jwt.claims = '${claims}'; ${q}; commit;`;
}
const as = (who, q) => sql(wrap(who, q));
const denied = (who, q, pattern = /permission denied|row-level security|not_authorised/) =>
  assert.throws(() => as(who, q), (e) => pattern.test(String(e.stderr)), `expected refusal: ${q}`);
const user = (n, aal) => ({ id: `00000000-0000-0000-0000-0000000000${n}`, aal });
const owner = user('01', 'aal2'), admin = user('02', 'aal2'), staff = user('21', 'aal2');
let loc, keyN = 0;

const order = (items, code) => JSON.parse(as('server', `select create_order('${JSON.stringify({
  idempotency_key: 'pricing-test-key-' + String(++keyN).padStart(4, '0'), access_token_hash: 'a'.repeat(64), email: 'buyer@example.test', full_name: 'Test Buyer',
  country: 'GB', shipping: { line1: '1 Test Street', city: 'Testville', postcode: 'T1 1TT' }, items, discount_code: code }).replace(/'/g, "''")}'::jsonb)`));
const priceOf = (v, amount, state = 'approved', country = 'GB', cur = 'GBP', tier = 'retail', qty = 1) =>
  sql(`insert into market_prices (variant_id, country, currency, amount_minor, tier, min_qty, state, approved_at) values ('${v}','${country}','${cur}',${amount},'${tier}',${qty},'${state}', ${state === 'approved' ? 'now()' : 'null'}) returning id`);
const ids = {};
const stale = { ...owner, stale: true };

test.before(() => {
  sql(`drop database if exists ${DB} with (force)`, 'postgres');
  sql(`create database ${DB}`, 'postgres');
  psql(['-f', root + 'test-support/supabase_shim.sql']);
  for (const f of files('migrations')) psql(['-1', '-f', f]);
  for (const u of [owner, admin, staff]) sql(`insert into auth.users (id) values ('${u.id}')`);
  sql(`insert into role_assignments (user_id, role) values ('${owner.id}','owner'), ('${admin.id}','admin'), ('${staff.id}','staff_orders')`);
  sql(`update markets set supported = true where country in ('GB')`);
  loc = sql(`insert into stock_locations (code, name, country) values ('T','Test shelf','GB') returning id`);
  for (const k of ['A', 'B']) {
    sql(`insert into products (code, slug, legacy_url, title, status) values ('SB-OP-${k}','op-${k}','/products/op-${k}','Item ${k}','published')`);
    ids[k] = sql(`insert into variants (product_id, sku, option_label) select id, 'SB-OP-${k}-1', 'One' from products where code = 'SB-OP-${k}' returning id`);
    priceOf(ids[k], 10000);
    as(staff, `select adjust_stock('${ids[k]}','${loc}',50,'count','t-${k}')`);
  }
});

test('fresh sign-in: sensitive owner actions need a second factor completed in the last 15 minutes', () => {
  const pid = as(admin, `select admin_content_save('{"key":"about","locale":"en","title":"About","body":"Hello"}')`);
  assert.throws(() => as(stale, `select admin_content_publish('${pid}', true)`), /recent_sign_in_required/);
  as(owner, `select admin_content_publish('${pid}', true)`);
});

test('content: staff draft, only the owner publishes, machine translations and disabled languages are blocked, public sees only published text', () => {
  const en = sql(`select id from content_pages where key = 'about'`);
  assert.equal(JSON.parse(as(null, `select storefront_content('about','en')`)).title, 'About');
  as(admin, `select admin_content_save('{"key":"about","locale":"en","title":"About us","body":"Changed draft"}')`);
  assert.equal(JSON.parse(as(null, `select storefront_content('about','en')`)).body, 'Hello', 'editing a draft never changes the live page');
  assert.equal(JSON.parse(as(owner, `select admin_content_list('en')`))[0].live_differs, true);
  denied(admin, `select admin_content_publish('${en}', true)`, /not_authorised/); denied(null, `select admin_content_list()`);
  const de = as(admin, `select admin_content_save('{"key":"about","locale":"de","title":"Über uns","body":"Hallo","translation_status":"machine_draft"}')`);
  assert.throws(() => as(owner, `select admin_content_publish('${de}', true)`), /translation_not_reviewed/);
  as(admin, `select admin_content_save('{"key":"about","locale":"de","title":"Über uns","body":"Hallo","translation_status":"reviewed"}')`);
  assert.throws(() => as(owner, `select admin_content_publish('${de}', true)`), /locale_not_enabled/);
  as(owner, `select admin_locale_set('de', true)`); as(owner, `select admin_content_publish('${de}', true)`);
  assert.equal(JSON.parse(as(null, `select storefront_content('about','de')`)).title, 'Über uns');
  const fr = JSON.parse(as(null, `select storefront_content('about','fr')`)); assert.equal(fr.locale, 'en'); assert.equal(fr.fallback, true);
  assert.equal(sql(`select count(*) from content_versions`) >= '3', true);
  denied(admin, `select admin_locale_set('fr', true)`, /not_authorised/);
});

test('distributor agreements: history, exclusive terms need commitment, note and contract reference; owner approves; one exclusive per territory', () => {
  const biz = sql(`insert into businesses (name, kind, status, created_by) values ('Test Distributor Ltd','distributor','approved','${admin.id}') returning id`);
  const aid = as(admin, `select admin_agreement_save('${JSON.stringify({ business_id: biz, kind: 'non_exclusive', territory: 'Testland', annual_commitment_minor: 500000, currency: 'GBP' })}')`);
  as(admin, `select admin_agreement_advance('${aid}', 'proposed')`);
  denied(admin, `select admin_agreement_advance('${aid}', 'approved')`, /not_authorised/);
  assert.throws(() => as(stale, `select admin_agreement_advance('${aid}', 'approved')`), /recent_sign_in_required/);
  as(owner, `select admin_agreement_advance('${aid}', 'approved', 'agreed in writing')`); as(owner, `select admin_agreement_advance('${aid}', 'active')`);
  assert.throws(() => as(admin, `select admin_agreement_save('${JSON.stringify({ id: aid, territory: 'Elsewhere' })}')`), /agreement_locked/);
  const ex = as(admin, `select admin_agreement_save('${JSON.stringify({ business_id: biz, kind: 'exclusive', territory: 'Exclusiveland' })}')`);
  as(admin, `select admin_agreement_advance('${ex}', 'proposed')`);
  assert.throws(() => as(owner, `select admin_agreement_advance('${ex}', 'approved', 'owner reviewed it')`), /violates check constraint|agreement/);
  as(admin, `select admin_agreement_save('${JSON.stringify({ id: ex, kind: 'exclusive', territory: 'Exclusiveland', annual_commitment_minor: 900000, currency: 'GBP', contract_ref: 'TEST-CONTRACT-1', performance_note: 'Two years of steady orders, checked' })}')`);
  assert.throws(() => as(owner, `select admin_agreement_advance('${ex}', 'approved')`), /reason_required/);
  as(owner, `select admin_agreement_advance('${ex}', 'approved', 'owner reviewed performance')`);
  const ex2 = as(admin, `select admin_agreement_save('${JSON.stringify({ business_id: biz, kind: 'exclusive', territory: 'exclusiveland', annual_commitment_minor: 1, currency: 'GBP', contract_ref: 'X', performance_note: 'twenty characters note..' })}')`);
  as(admin, `select admin_agreement_advance('${ex2}', 'proposed')`);
  assert.throws(() => as(owner, `select admin_agreement_advance('${ex2}', 'approved', 'second one for same territory')`), /one_exclusive_per_territory|duplicate key/);
  const list = JSON.parse(as(admin, `select admin_agreement_list('${biz}')`));
  assert.ok(list.find((x) => x.id === aid).history.length >= 4);
  denied(staff, `select admin_agreement_list()`, /not_authorised/); denied(null, `select * from distributor_agreements`);
});

test('price history shows changes; rollback makes only a new draft, with a reason, never an approval', () => {
  sql(`update market_prices set state = 'retired' where variant_id = '${ids.B}'`); const p1 = priceOf(ids.B, 5000, 'retired'); const p2 = priceOf(ids.B, 6000, 'approved');
  const h = JSON.parse(as(admin, `select admin_price_history('${ids.B}', 'GB', 'retail')`));
  assert.ok(h.length >= 2 && h.some((x) => x.change_minor === 1000 || x.change_minor === -1000));
  assert.throws(() => as(owner, `select admin_price_rollback('${p1}', 'short')`), /reason_required/);
  assert.throws(() => as(stale, `select admin_price_rollback('${p1}', 'Customer price rise reversed')`), /recent_sign_in_required/);
  denied(admin, `select admin_price_rollback('${p1}', 'Customer price rise reversed')`, /not_authorised/);
  const d = as(owner, `select admin_price_rollback('${p1}', 'Customer price rise reversed')`);
  assert.equal(sql(`select state || ':' || amount_minor from market_prices where id = '${d}'`), 'draft:5000');
  assert.throws(() => as(owner, `select admin_price_rollback('${p1}', 'Customer price rise reversed')`), /draft_exists/);
  assert.equal(sql(`select state from market_prices where id = '${p2}'`), 'approved', 'live price untouched');
});

test('shipments: partial dispatch, remaining quantity, tracking history, one email per parcel, whole-order dispatch still works', () => {
  const mk = () => { const o = order([{ sku: 'SB-OP-A-1', quantity: 3 }, { sku: 'SB-OP-B-1', quantity: 1 }]); sql(`update orders set status = 'paid', paid_at = now() where number = '${o.number}'`); return sql(`select id from orders where number = '${o.number}'`); };
  const oid = mk(); const items = sql(`select id from order_items where order_id = '${oid}' order by sku`).split('\n');
  const s1 = as(staff, `select admin_shipment_create('${oid}', '${JSON.stringify([{ order_item_id: Number(items[0]), quantity: 2 }])}', 'Test Carrier', 'TRK1')`);
  assert.equal(sql(`select status from orders where id = '${oid}'`), 'paid', 'partial dispatch leaves the order open');
  assert.throws(() => as(staff, `select admin_shipment_create('${oid}', '${JSON.stringify([{ order_item_id: Number(items[0]), quantity: 2 }])}', 'C', 'T')`), /too_many_shipped/);
  as(staff, `select admin_tracking_add('${s1}', 'in_transit', 'left depot')`);
  as(staff, `select admin_shipment_create('${oid}', '${JSON.stringify([{ order_item_id: Number(items[0]), quantity: 1 }, { order_item_id: Number(items[1]), quantity: 1 }])}', 'Test Carrier', 'TRK2')`);
  assert.equal(sql(`select status from orders where id = '${oid}'`), 'fulfilled');
  const ship = JSON.parse(as(staff, `select admin_shipments_for_order('${oid}')`)); assert.equal(ship.length, 2); assert.equal(ship[0].events.length, 2);
  assert.equal(sql(`select count(*) from notification_outbox where order_id = '${oid}' and kind = 'customer_dispatch'`), '2');
  const oid2 = mk(); as(staff, `select admin_mark_fulfilled('${oid2}', 'Test Carrier', 'TRK3')`);
  assert.equal(sql(`select count(*) from shipment_items si join shipments s on s.id = si.shipment_id where s.order_id = '${oid2}'`), '2');
  denied(null, `select admin_shipments_for_order('${oid}')`); denied(null, `select * from shipments`);
});

test('warranty replacement: staff request, owner approves with fresh sign-in, stock leaves only on dispatch', () => {
  const o = order([{ sku: 'SB-OP-A-1', quantity: 1 }]); const oid = sql(`select id from orders where number = '${o.number}'`);
  const cid = sql(`insert into service_cases (kind, order_id, reason, within_window) values ('warranty','${oid}','Blade chipped in normal use', true) returning id`);
  const before = sql(`select on_hand from inventory_balances where variant_id = '${ids.A}'`);
  const rid = as(staff, `select admin_replacement_request('${cid}', 'SB-OP-A-1', 1)`);
  assert.throws(() => as(staff, `select admin_replacement_advance('${rid}', 'dispatched', '${loc}')`), /bad_transition/);
  denied(staff, `select admin_replacement_advance('${rid}', 'approved')`, /not_authorised/);
  assert.throws(() => as(stale, `select admin_replacement_advance('${rid}', 'approved')`), /recent_sign_in_required/);
  as(owner, `select admin_replacement_advance('${rid}', 'approved')`);
  assert.equal(sql(`select on_hand from inventory_balances where variant_id = '${ids.A}'`), before);
  as(staff, `select admin_replacement_advance('${rid}', 'dispatched', '${loc}', 'Test Carrier', 'TRK9')`);
  assert.equal(Number(sql(`select on_hand from inventory_balances where variant_id = '${ids.A}'`)), Number(before) - 1);
  const ret = sql(`insert into service_cases (kind, order_id, reason, within_window) values ('return','${oid}','Changed my mind', true) returning id`);
  assert.throws(() => as(staff, `select admin_replacement_request('${ret}', 'SB-OP-A-1', 1)`), /unknown_item/);
  assert.equal(JSON.parse(as(staff, `select admin_replacement_list()`)).length, 1);
});

test('evidence: any edit removes verification; only verified specification, packaging and quality items are public; certificates and reports never are', () => {
  const e1 = as(admin, `select admin_evidence_save('${JSON.stringify({ product_code: 'SB-OP-A', kind: 'specification', title: 'Test spec line', detail: 'Placeholder wording for the test' })}')`);
  const e2 = as(admin, `select admin_evidence_save('${JSON.stringify({ product_code: 'SB-OP-A', kind: 'certificate', title: 'Test certificate', detail: 'Private test detail' })}')`);
  assert.deepEqual(JSON.parse(as(null, `select storefront_product_evidence('SB-OP-A')`)), []);
  denied(admin, `select admin_evidence_verify('${e1}', true)`, /not_authorised/);
  as(owner, `select admin_evidence_verify('${e1}', true)`); as(owner, `select admin_evidence_verify('${e2}', true)`);
  assert.deepEqual(JSON.parse(as(null, `select storefront_product_evidence('SB-OP-A')`)).map((x) => x.kind), ['specification']);
  as(admin, `select admin_evidence_save('${JSON.stringify({ id: e1, product_code: 'SB-OP-A', kind: 'specification', title: 'Test spec line', detail: 'Edited wording' })}')`);
  assert.deepEqual(JSON.parse(as(null, `select storefront_product_evidence('SB-OP-A')`)), []);
  denied(null, `select admin_evidence_list()`); denied(null, `select * from product_evidence`);
});

test('OEM configurator: structured request, private attachments with a limit, staff-only listing', () => {
  const r = JSON.parse(as('server', `select configurator_submit('${JSON.stringify({ email: 'maker@example.test', name: 'Test Maker', company: 'Test Salon Brand', quantity: 50, model_ref: 'SB-OP-A', steel: 'test steel', size: '6 inch', finish: 'matt', logo_note: 'laser logo', packaging: 'black box' })}')`));
  assert.match(r.number, /^SBC-\d+$/);
  for (let i = 0; i < 6; i++) as('server', `select configurator_file_add('${r.number}', '${r.number}/${'0123456789abcdef0123456789abcdef0123'.slice(0, 35)}${i}.pdf', 'application/pdf')`);
  assert.throws(() => as('server', `select configurator_file_add('${r.number}', '${r.number}/${'0123456789abcdef0123456789abcdef0123'.slice(0, 35)}9.pdf', 'application/pdf')`), /too_many_files/);
  assert.throws(() => as('server', `select configurator_submit('{"email":"bad","name":"X Y","quantity":5}')`), /bad_email/);
  assert.throws(() => as('server', `select configurator_submit('{"email":"a@example.test","name":"Test","quantity":0}')`), /bad_request/);
  const list = JSON.parse(as(staff, `select admin_configurator_list('new')`)); assert.equal(list.length, 1); assert.equal(list[0].files.length, 6);
  as(staff, `select admin_configurator_advance('${list[0].id}', 'feasibility', 'needs a drawing')`);
  denied(null, `select configurator_submit('{}')`); denied(null, `select * from configurator_files`); denied(null, `select admin_configurator_list()`);
});

test('operations: exceptions and reconciliation list only what needs attention', () => {
  const o = order([{ sku: 'SB-OP-B-1', quantity: 1 }]); sql(`update orders set status = 'paid', paid_at = now() - interval '1 hour' where number = '${o.number}'`);
  const ex = JSON.parse(as(admin, `select admin_ops_exceptions()`));
  assert.equal(ex.paid_without_customer_email >= 1, true);
  const rec = JSON.parse(as(admin, `select admin_reconciliation(30)`)); assert.ok(rec.some((x) => x.order === o.number && x.captured_minor === 0));
  denied(staff, `select admin_ops_exceptions()`, /not_authorised/); denied(null, `select admin_reconciliation()`);
});
