// Marketing infrastructure (migration 0026). Synthetic fixtures only; no email is ever sent from here.
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../../supabase/', import.meta.url));
const DB = 'sb_marketing';
const base = ['-X', '-q', '-t', '-A', '-v', 'ON_ERROR_STOP=1'];
const psql = (args, db = DB) => execFileSync('psql', [...base, '-d', db, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const sql = (q, db) => psql(['-c', q], db);
const files = (dir) => readdirSync(root + dir).filter((f) => f.endsWith('.sql')).sort().map((f) => root + dir + '/' + f);
function wrap(who, q) {
  const role = who === null ? 'anon' : who === 'server' ? 'service_role' : 'authenticated';
  const claims = who && who !== 'server' ? JSON.stringify({ sub: who.id, aal: who.aal ?? 'aal1', amr: [{ method: 'totp', timestamp: Math.floor(Date.now() / 1000) }] }) : '{}';
  return `begin; set local role ${role}; set local request.jwt.claims = '${claims}'; ${q}; commit;`;
}
const as = (who, q) => sql(wrap(who, q));
const denied = (who, q, pattern = /permission denied|row-level security|not_authorised/) =>
  assert.throws(() => as(who, q), (e) => pattern.test(String(e.stderr)), `expected refusal: ${q}`);
const user = (n, aal) => ({ id: `00000000-0000-0000-0000-0000000000${n}`, aal });
const owner = user('01', 'aal2'), admin = user('02', 'aal2'), staff = user('21', 'aal2');
const J = (o) => JSON.stringify(o).replace(/'/g, "''");
let n = 0;

test.before(() => {
  sql(`drop database if exists ${DB} with (force)`, 'postgres');
  sql(`create database ${DB}`, 'postgres');
  psql(['-f', root + 'test-support/supabase_shim.sql']);
  for (const f of files('migrations')) psql(['-1', '-f', f]);
  for (const u of [owner, admin, staff]) sql(`insert into auth.users (id) values ('${u.id}')`);
  sql(`insert into role_assignments (user_id, role) values ('${owner.id}','owner'), ('${admin.id}','admin'), ('${staff.id}','staff_orders')`);
  sql(`update markets set supported = true where country in ('GB')`);
  sql(`insert into products (code, slug, legacy_url, title, status) values ('SB-MK-A','mk-a','/products/mk-a','Item A','published')`);
  sql(`insert into variants (product_id, sku, option_label) select id, 'SB-MK-A-1', 'One' from products where code = 'SB-MK-A'`);
});

const state = (e) => sql(`select state || ',' || marketing from contact_preferences where email = '${e}'`);

test('a ticked box only starts a request: nothing is subscribed until the inbox owner confirms; one transactional confirm mail; history kept', () => {
  as('server', `select record_consent('Person@Example.test', 'footer form')`);
  assert.equal(state('person@example.test'), 'pending,false');
  assert.equal(sql(`select count(*) from mail_queue where kind = 'marketing_confirm'`), '1');
  as('server', `select record_consent('person@example.test', 'footer form')`); // same day: no second mail
  assert.equal(sql(`select count(*) from mail_queue where kind = 'marketing_confirm'`), '1');
  assert.equal(sql(`select count(*) from consent_events where email = 'person@example.test' and marketing`), '0');
  assert.equal(as('server', `select marketing_confirm('${randomUuid()}')`), 'f');
  const tok = sql(`select confirm_token from contact_preferences where email = 'person@example.test'`);
  assert.equal(as('server', `select marketing_confirm('${tok}')`), 't');
  assert.equal(state('person@example.test'), 'confirmed,true');
  assert.equal(as('server', `select marketing_confirm('${tok}')`), 'f'); // token is single use
  const un = sql(`select token from contact_preferences where email = 'person@example.test'`);
  assert.equal(as('server', `select unsubscribe('${un}')`), 't');
  assert.equal(state('person@example.test'), 'unsubscribed,false');
  assert.ok(Number(sql(`select count(*) from consent_events where email = 'person@example.test'`)) >= 3);
  assert.throws(() => sql(`update consent_events set marketing = true`), /append|not allowed|immutable/i);
  for (const f of ['record_consent', 'marketing_confirm']) denied(null, `select ${f}(${f === 'record_consent' ? "'a@example.test','x'" : `'${randomUuid()}'`})`);
});

test('saved cart: validated, no price from the browser, reminders only for confirmed subscribers and only after the owner switch with written checks', () => {
  assert.throws(() => as('server', `select save_cart('${J({ email: 'x', reminders_requested: true, items: [{ sku: 'SB-MK-A-1', quantity: 1 }] })}')`), /bad_email/);
  assert.throws(() => as('server', `select save_cart('${J({ email: 'c@example.test', items: [{ sku: 'NOPE', quantity: 1 }] })}')`), /unknown_item/);
  assert.throws(() => as('server', `select save_cart('${J({ email: 'c@example.test', items: [{ sku: 'SB-MK-A-1', quantity: 99 }] })}')`), /bad_quantity/);
  const r = JSON.parse(as('server', `select save_cart('${J({ email: 'c@example.test', country: 'gb', reminders_requested: true, items: [{ sku: 'SB-MK-A-1', quantity: 2, price: 1 }] })}')`));
  assert.equal(sql(`select items::text from saved_carts where email = 'c@example.test'`), '[{"sku": "SB-MK-A-1", "quantity": 2}]');
  assert.equal(state('c@example.test'), 'pending,false'); // reminder box did not subscribe anyone
  assert.equal(JSON.parse(as('server', `select recover_cart('${r.recovery_token}')`)).items.length, 1);
  assert.equal(as('server', `select recover_cart('${randomUuid()}')`), '');
  sql(`update saved_carts set updated_at = now() - interval '3 hours'`);
  // switch off by default: nothing queued
  assert.equal(JSON.parse(as('server', `select queue_cart_reminders()`)).enabled, false);
  // confirmed consent but switch still off
  sql(`update contact_preferences set marketing = true, state = 'confirmed' where email = 'c@example.test'`);
  assert.equal(JSON.parse(as('server', `select queue_cart_reminders()`)).queued, 0);
  assert.equal(sql(`select count(*) from mail_queue where kind = 'cart_reminder'`), '0');
  // owner switch needs owner, fresh sign-in and every written check
  denied(admin, `select admin_marketing_setting_set('cart_reminders_enabled','true','{}')`);
  assert.throws(() => as(owner, `select admin_marketing_setting_set('cart_reminders_enabled','true','${J({ consent_flow_verified: 'true', sender_configured: 'true' })}')`), /preconditions_not_confirmed/);
  assert.throws(() => as(owner, `select admin_marketing_setting_set('other','true','{}')`), /invalid_value/);
  as(owner, `select admin_marketing_setting_set('cart_reminders_enabled','true','${J({ consent_flow_verified: 'true', sender_configured: 'true', privacy_notice_updated: 'true', legal_review_done: 'true' })}')`);
  assert.equal(JSON.parse(as('server', `select queue_cart_reminders()`)).queued, 1);
  assert.equal(JSON.parse(as('server', `select queue_cart_reminders()`)).queued, 0); // once per cart
  // a person who did not confirm never gets one
  as('server', `select save_cart('${J({ email: 'd@example.test', reminders_requested: true, items: [{ sku: 'SB-MK-A-1', quantity: 1 }] })}')`);
  sql(`update saved_carts set updated_at = now() - interval '3 hours'`);
  assert.equal(JSON.parse(as('server', `select queue_cart_reminders()`)).queued, 0);
  as(owner, `select admin_marketing_setting_set('cart_reminders_enabled','false')`);
  for (const f of ['queue_cart_reminders()', `save_cart('{}')`]) denied(admin, `select ${f}`);
  denied(null, `select * from saved_carts`);
});

test('campaigns, attribution, ad spend (written once to the ledger), ROAS per currency, voided spend ignored, discount and retention reports, segments', () => {
  const cid = as(admin, `select admin_campaign_save('${J({ key: 'meta-spring', name: 'Meta spring', channel: 'meta_ads' })}')`);
  assert.throws(() => as(admin, `select admin_campaign_save('${J({ key: 'Bad Key!', name: 'x', channel: 'meta_ads' })}')`), /invalid_value/);
  assert.throws(() => as(admin, `select admin_campaign_save('${J({ key: 'k2', name: 'x', channel: 'carrier_pigeon' })}')`), /invalid_value/);
  denied(staff, `select admin_campaign_list()`); denied(null, `select admin_campaign_list()`);
  denied(admin, `select admin_campaign_spend_add('${cid}', '2026-12-02', 'GBP', 5000)`);
  const sp = as(owner, `select admin_campaign_spend_add('${cid}', '2026-12-02', 'GBP', 5000)`);
  assert.equal(sql(`select count(*) from expenses where category = 'advertising' and amount_minor = 5000`), '1');
  const mkOrder = (email, code) => {
    const o = JSON.parse(as('server', `select create_order('${J({ idempotency_key: 'mk-test-key-' + String(++n).padStart(4, '0'), access_token_hash: 'a'.repeat(64), email, full_name: 'Test Buyer', country: 'GB',
      shipping: { line1: '1 Test Street', city: 'Testville', postcode: 'T1 1TT' }, items: [{ sku: 'SB-MK-A-1', quantity: 1 }], discount_code: code })}'::jsonb)`));
    return o.number;
  };
  const loc = sql(`insert into stock_locations (code, name, country) values ('T','Test shelf','GB') returning id`);
  const vid = sql(`select id from variants where sku = 'SB-MK-A-1'`);
  as(staff, `select adjust_stock('${vid}','${loc}',50,'count','t-mk')`);
  sql(`insert into market_prices (variant_id, country, currency, amount_minor, tier, min_qty, state, approved_at) select id,'GB','GBP',10000,'retail',1,'approved',now() from variants where sku='SB-MK-A-1'`);
  const a = mkOrder('first@example.test'), b = mkOrder('first@example.test'), c = mkOrder('other@example.test');
  for (const [num, at] of [[a, '2026-12-02'], [b, '2026-12-05'], [c, '2026-12-03']]) sql(`update orders set status = 'paid', paid_at = '${at}T10:00:00Z' where number = '${num}'`);
  as('server', `select set_order_attribution('${a}', '${J({ source: 'Facebook', medium: 'paid', campaign: 'Meta-Spring', click_network: 'meta' })}')`);
  as('server', `select set_order_attribution('${a}', '${J({ campaign: 'overwrite' })}')`); // first touch wins
  as('server', `select set_order_attribution('${c}', '${J({ campaign: 'unknown-campaign' })}')`);
  assert.throws(() => as('server', `select set_order_attribution('NOPE', '{}')`), /unknown_item/);
  denied(null, `select set_order_attribution('${a}','{}')`); denied(admin, `select set_order_attribution('${a}','{}')`);
  sql(`insert into payment_transactions (transaction_id, order_id, kind, amount_minor, currency, status) select 'ref-mk-1', id, 'refund', 2000, 'GBP', 'COMPLETED' from orders where number = '${a}'`);
  const rep = JSON.parse(as(admin, `select admin_campaign_report('2026-12-01','2026-12-31')`)).rows;
  const meta = rep.find((r) => r.campaign === 'meta-spring');
  assert.equal(meta.orders, 1); assert.equal(meta.net_revenue_minor, 8000); assert.equal(meta.spend_minor, 5000); assert.equal(meta.roas, 1.6); assert.equal(meta.new_customers, 1);
  assert.equal(rep.find((r) => r.campaign === 'unknown-campaign').channel, 'unregistered');
  assert.equal(rep.find((r) => r.campaign === '(none)').orders, 1);
  as(owner, `select admin_expense_void('${sql(`select expense_id from campaign_spend where id = '${sp}'`)}', 'entered in error')`);
  assert.equal(JSON.parse(as(admin, `select admin_campaign_report('2026-12-01','2026-12-31')`)).rows.find((r) => r.campaign === 'meta-spring').spend_minor, 0);
  // retention: first@ bought twice within 90 days, other@ once
  const ret = JSON.parse(as(admin, `select admin_retention_report('2026-12-01','2026-12-31')`));
  assert.equal(ret.summary.customers, 2); assert.equal(ret.summary.repeat_customers, 1); assert.equal(ret.cohorts[0].repeat_within_90_days, 1);
  const seg = JSON.parse(as(admin, `select admin_segments()`)).segments;
  assert.equal(seg.repeat_buyers, 1); assert.equal(seg.one_time_buyers, 1);
  const list = JSON.parse(as(admin, `select admin_segment_list('repeat_buyers')`));
  assert.equal(list.length, 1); assert.equal(list[0].marketing_confirmed, false);
  assert.throws(() => as(admin, `select admin_segment_list('everyone; drop table orders')`), /invalid_value/);
  assert.deepEqual(JSON.parse(as(admin, `select admin_discount_report('2026-12-01','2026-12-31')`)), []);
  const cs = JSON.parse(as(admin, `select admin_consent_summary()`));
  assert.ok(cs.states.confirmed >= 1 && cs.recent.length >= 1);
  for (const f of ['admin_segments()', 'admin_retention_report()', 'admin_discount_report()', 'admin_consent_summary()', 'admin_campaign_report()']) { denied(staff, `select ${f}`); denied(null, `select ${f}`); }
  denied(admin, `select * from app.customers()`);
});

function randomUuid() { return `${String(++n).padStart(8, '0')}-0000-4000-8000-000000000000`; }
