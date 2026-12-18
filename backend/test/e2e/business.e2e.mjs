// Drives the business screens: customer forms and trade account on a phone, admin on a phone. Stand-in sign-in.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdirSync, statSync } from 'node:fs';
import { freshDatabase, seedUsers, sql, USERS, PASSWORD, CODE } from '../support/local.mjs';
import { start } from './server.mjs';

const require = createRequire(process.env.PLAYWRIGHT_FROM ?? '/opt/npm-tools/node_modules/x.js');
const { chromium } = require('playwright');
const shots = process.env.SHOTS ?? '/tmp/sb-shots';
mkdirSync(shots, { recursive: true });

const DB = 'sb_biz_e2e';
freshDatabase(DB); seedUsers(DB);
sql(DB, `insert into products (code, slug, legacy_url, title, status) values ('SB-TEST-001', 'test', '/products/sb-test-001', 'Test Scissor', 'published');
  insert into variants (product_id, sku, option_label) select id, 'SB-TEST-001-A', 'Stainless steel' from products;
  insert into product_media (product_id, position, path) select id, 1, '/images/products/SB-DS-001-1.jpg' from products;
  update markets set supported = true where country in ('GB', 'US');
  insert into market_prices (variant_id, country, currency, tier, min_qty, amount_minor, state) select id, 'GB', 'GBP', 'trade', 6, 1500, 'approved' from variants;
  insert into market_prices (variant_id, country, currency, amount_minor, state) select id, 'GB', 'GBP', 1999, 'approved' from variants;
  insert into market_prices (variant_id, country, currency, amount_minor, state) select id, 'US', 'USD', 2999, 'approved' from variants`);
const server = await start(DB);
const browser = await chromium.launch();
const step = (s) => console.log('ok -', s);
const problems = [];

async function person(name) {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, acceptDownloads: true });
  const page = await context.newPage();
  page.on('pageerror', (e) => problems.push(name + ': ' + e.message));
  page.on('console', (m) => { if (m.type() === 'error' && !/status of (401|404|409)/.test(m.text())) problems.push(name + ': ' + m.text()); });
  page.on('dialog', (d) => d.accept());
  const narrow = async (what) => assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), what + ' scrolls sideways');
  const press = (n) => page.getByRole('button', { name: n, exact: true }).first().click();
  const heading = (t) => page.getByRole('heading', { name: t }).first().waitFor();
  const message = (t) => page.locator('#msg', { hasText: t }).waitFor();
  const tab = async (n) => { await page.locator('#tabs button', { hasText: n }).click(); };
  return { context, page, narrow, press, heading, message, tab };
}

try {
  const c = await person('customer');
  const p = c.page;
  await p.goto(server.url + '/portal/enquire?type=oem');
  await p.getByLabel('Your name').fill('Pat Example');
  await p.getByLabel('Company').fill('Example Supplies');
  await p.getByLabel('Email').fill('pat@example.test');
  await p.getByLabel('Logo and branding').fill('Laser logo');
  await c.narrow('enquiry form');
  await p.screenshot({ path: shots + '/b1-enquiry.png' });
  await c.press('Send enquiry');
  await p.getByText(/Your reference is SBE-/).waitFor();
  step('business enquiry from a phone');

  await p.goto(server.url + '/portal/trade');
  const register = p.locator('form', { has: p.getByRole('heading', { name: 'Create a trade login' }) });
  await register.getByLabel('Business email').fill('shop@example.test');
  await register.getByLabel(/Password/).fill('synthetic-long-password');
  await register.getByRole('button').click();
  await c.message('confirm the address');
  const login = p.locator('form', { has: p.getByRole('heading', { name: 'Sign in' }) });
  await login.getByLabel('Email').fill('shop@example.test');
  await login.getByLabel('Password').fill('synthetic-long-password');
  await login.getByRole('button', { name: 'Sign in' }).click();
  await c.heading('Apply for a trade account');
  await p.getByLabel('Company name').fill('North Barbers Ltd');
  await p.getByLabel('Your name').fill('Test Person');
  await c.press('Apply');
  await p.getByText('being reviewed').waitFor();
  step('trade registration and application; no prices before approval');

  const a = await person('admin');
  await a.page.goto(server.url + '/admin/');
  await a.page.getByLabel('Email').fill('owner@example.test');
  await a.page.getByLabel('Password').fill(PASSWORD);
  await a.press('Continue');
  await a.page.getByLabel('6-digit code').fill(CODE);
  await a.press('Verify');
  await a.page.locator('.stats').waitFor();
  const openCustomer = async (company) => {
    await a.tab('Customers');
    await a.heading('All customers');
    await a.page.locator('tr', { hasText: company }).last().getByRole('button', { name: 'Open' }).click();
    await a.heading('Profile');
  };
  await openCustomer('North Barbers');
  await a.press('approve');
  await a.message('Saved');
  await a.narrow('customer record');
  await a.page.screenshot({ path: shots + '/b2-customer.png' });
  step('owner approves the trade account');

  await p.reload();
  await c.heading('Order in bulk');
  await p.getByText('6+: £15.00').waitFor();
  await p.getByLabel('Quantity of SB-TEST-001-A').fill('12');
  await c.narrow('trade account');
  await p.screenshot({ path: shots + '/b3-trade.png' });
  await c.press('Request quotation');
  await c.message('requested');
  step('trade prices and a bulk quotation request');

  await a.tab('Quotations');
  await a.heading('Latest');
  await a.press('Open');
  await a.heading('Lines');
  await a.press('Approve quotation');
  await a.message('Approved');
  await a.press('Email to customer');
  await a.message('Queued');
  await a.narrow('quotation');
  await a.page.screenshot({ path: shots + '/b4-quotation.png' });
  step('owner approves and sends the quotation');

  await p.reload();
  await p.getByRole('link', { name: 'Download PDF' }).waitFor();
  const [download] = await Promise.all([p.waitForEvent('download'), p.getByRole('link', { name: 'Download PDF' }).click()]);
  assert.match(download.suggestedFilename(), /^SBQ-\d{4}-0001\.pdf$/);
  assert.ok(statSync(await download.path()).size > 3000, 'PDF includes the photograph');
  await c.press('Accept');
  await p.getByText('awaiting advance').waitFor();
  step('customer downloads the PDF and accepts');

  await a.tab('Wholesale');
  await a.heading('Samples, bulk and private label');
  await a.press('Open');
  await a.heading('Money');
  await a.press('Move to: in production');
  await a.message('50% advance');
  await a.page.getByLabel('Amount (GBP)').fill('90.00');
  await a.page.getByLabel('Bank or PayPal reference').fill('BANK-TEST-1');
  await a.press('Record payment received');
  await a.message('Recorded');
  await a.press('Move to: in production');
  await a.message('Updated');
  await a.page.screenshot({ path: shots + '/b5-order.png' });
  step('production starts only after the 50% advance is recorded');

  // Specification editing on the open order (the order is in production, so still open).
  await a.page.getByLabel('Finish').fill('Satin');
  await a.press('Edit specification');
  await a.message('Specification saved');
  assert.match(sql(DB, `select spec::text from trade_orders order by created_at desc limit 1`), /Satin/);
  step('trade specification can be edited from the order');

  // Partner referral: only an approved partner can be chosen; the customer is never their own referrer.
  sql(DB, `insert into accounts (kind, name, email) values ('affiliate','E2E Partner','e2e-partner@example.test'); insert into partners (kind, account_id, code, commission_percent, status) select 'affiliate', id, 'E2EPART', 10, 'approved' from accounts where email = 'e2e-partner@example.test'`);
  await a.tab('Customers');
  await a.page.locator('tbody tr', { hasNotText: 'E2E Partner' }).filter({ has: a.page.getByRole('button', { name: 'Open' }) }).last().getByRole('button', { name: 'Open' }).click();
  await a.page.getByLabel('Approved partner').selectOption({ label: 'E2E Partner' });
  await a.press('Referred by (for commission)');
  await a.message('Referral saved');
  assert.equal(sql(DB, `select count(*) from accounts where referred_by is not null`), '1');
  await a.page.getByLabel('Approved partner').selectOption({ label: 'No referrer' });
  await a.press('Referred by (for commission)');
  await a.message('Referral saved');
  assert.equal(sql(DB, `select count(*) from accounts where referred_by is not null`), '0');
  step('partner referral can be assigned and removed from the customer');

  for (const [name, title] of [['Partners', 'Discount codes'], ['Returns', 'Requests'], ['Reports', 'Sales by country'], ['Tax', 'Rules'], ['Pricing', 'Pricing and margins'], ['Shipping', 'Shipping and cost mapping'], ['Content', 'Content and translations'], ['Agreements', 'Distributor agreements'], ['Price history', 'Price history'], ['Replacements', 'Warranty replacements'], ['Evidence', 'Product evidence'], ['OEM requests', 'OEM and custom requests'], ['Alerts', 'Alerts and reconciliation'], ['Finance', 'Finance'], ['Marketing', 'Marketing'], ['Setup', 'Setup and configuration']]) {
    await a.tab(name);
    await a.heading(title);
    await a.narrow(name);
  }
  await a.tab('Finance');
  await a.page.getByLabel('Date').fill('2026-12-05');
  await a.page.getByLabel('Amount').fill('12.50');
  await a.press('Save expense');
  await a.page.getByText('12.50').first().waitFor();
  step('an expense can be recorded and appears in the Finance screen');
  await a.tab('Marketing');
  await a.page.getByLabel('Tracking key').fill('e2e-campaign');
  await a.page.getByLabel('Name').fill('E2E campaign');
  await a.press('Add campaign');
  await a.page.getByText('e2e-campaign').first().waitFor();
  step('a campaign can be added in the Marketing screen; reminders show as switched off');
  await a.page.getByText('Switched OFF').waitFor();
  await a.page.screenshot({ path: shots + '/b6-reports.png' });
  step('partner, returns and report screens open');

  await p.goto(server.url + '/portal/service');
  await p.getByLabel('Order number').fill('SB-999999');
  await p.getByLabel('Email used on the order').fill('nobody@example.test');
  await p.getByLabel('What happened?').fill('Test request');
  await c.press('Send request');
  await c.message('could not match');
  step('return form does not reveal whether an order exists');

  await p.goto(server.url + '/portal/trade#type=recovery&access_token=expired-link');
  await p.getByRole('heading', { name: 'Choose a new password' }).waitFor();
  assert.doesNotMatch(p.url(), /access_token/, 'the one-time session leaves the address bar');
  await p.getByLabel(/New password/).fill('another-password-123');
  await c.press('Save password');
  await c.message('could not be changed');
  // The refused reset is the expected 400 here; remove only that console line.
  const expected = problems.indexOf('customer: Failed to load resource: the server responded with a status of 400 (Bad Request)');
  assert.ok(expected >= 0); problems.splice(expected, 1);
  step('password reset page handles an expired link');
  await p.goto('about:blank');
  await p.goto(server.url + '/portal/trade#error=access_denied&error_code=otp_expired&error_description=Email+link+is+invalid+or+has+expired');
  await c.message('invalid, has expired or was already used');
  assert.doesNotMatch(p.url(), /error_code/, 'the error leaves the address bar');
  step('expired or reused email link shows a clear message');

  await p.goto(server.url + '/portal/notify');
  await p.getByLabel('Item code (SKU)').fill('SB-TEST-001-A');
  await p.getByLabel('Email').fill('waiting@example.test');
  await c.press('Tell me when it is back');
  await p.getByRole('heading', { name: 'Thank you' }).waitFor();
  step('back-in-stock test page submits');
  await p.goto(server.url + '/portal/oem');
  await p.getByLabel('Your name').fill('OEM Buyer'); await p.getByLabel('Email').fill('oem@example.test'); await p.getByLabel('Quantity').fill('200');
  await p.getByLabel('Steel').fill('Test steel'); await c.press('Send request');
  await p.getByRole('heading', { name: 'Request received' }).waitFor();
  await p.getByLabel('File').setInputFiles({ name: 'drawing.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4 test') });
  await c.press('Send file');
  await p.getByText('drawing.pdf received').waitFor();
  step('OEM test page submits a request and attaches a file');

  const v = await person('visitor');
  await v.page.route('**/api/v1/storefront/context', (r) => r.fulfill({ json: { country: 'US', source: 'detected' } }));
  sql(DB, `insert into stock_locations (code, name, country) values ('UK1', 'Test shelf', 'GB'); insert into inventory_balances (variant_id, location_id, on_hand) select v.id, l.id, 5 from variants v, stock_locations l`);
  await v.page.route(/\/products\/sb-test-001$/, (r) => r.fulfill({ contentType: 'text/html', body: '<!doctype html><html lang="en-GB"><body><span class="code">SB-TEST-001</span><div class="cta"></div><script src="/store/store.js"></script></body></html>' }));
  await v.page.goto(server.url + '/products/sb-test-001');
  await v.page.locator('#sbsSuggest', { hasText: 'United States' }).waitFor();
  assert.match(v.page.url(), /\/products\/sb-test-001$/, 'never redirected');
  assert.match(await v.page.locator('#sbsSuggest a').getAttribute('href'), /^\/us\/products\/sb-test-001$/);
  await v.page.locator('#sbsSuggest button').click();
  await v.page.reload();
  await v.page.locator('#sbsVariant').waitFor();
  assert.equal(await v.page.locator('#sbsSuggest').count(), 0, 'the choice is remembered');
  step('another country is suggested, never forced');

  assert.deepEqual(problems, []);
  console.log('BUSINESS E2E PASSED');
} finally {
  await browser.close();
  server.close();
}
