// Drives the real admin screens in a browser. Run with: npm run test:e2e
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { mkdirSync } from 'node:fs';
import { freshDatabase, seedUsers, sql, PASSWORD, CODE } from '../support/local.mjs';
import { start } from './server.mjs';

const require = createRequire(process.env.PLAYWRIGHT_FROM ?? '/opt/npm-tools/node_modules/x.js');
const { chromium } = require('playwright');
const catalogue = (f) => fileURLToPath(new URL('../../catalogue/' + f, import.meta.url));
const shots = process.env.SHOTS ?? '/tmp/sb-shots';
mkdirSync(shots, { recursive: true });

const DB = 'sb_e2e';
freshDatabase(DB); seedUsers(DB);
const server = await start(DB);
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
const problems = [];
page.on('pageerror', (e) => problems.push(e.message));
page.on('console', (m) => { if (m.type() === 'error' && !/status of 401/.test(m.text())) problems.push(m.text()); });
page.on('dialog', (d) => d.accept());
const message = (text) => page.locator('#msg', { hasText: text }).waitFor();
const tab = (name) => page.locator('#tabs button', { hasText: name }).click();
const press = (name) => page.getByRole('button', { name, exact: true }).first().click();
const step = (s) => console.log('ok -', s);

try {
  await page.goto(server.url + '/admin/');
  await page.getByLabel('Email').fill('owner@example.test');
  await page.getByLabel('Password').fill('wrong');
  await press('Continue');
  await message('Wrong email or password');
  await page.getByLabel('Password').fill(PASSWORD);
  await press('Continue');
  await page.locator('img.qr').waitFor();
  assert.ok(await page.locator('img.qr').evaluate((i) => i.naturalWidth > 0), 'QR image renders under the admin security policy');
  await page.screenshot({ path: shots + '/1-two-step.png' });
  await page.getByLabel('6-digit code').fill(CODE);
  await press('Verify');
  await page.locator('.stats').waitFor();
  step('sign in with mandatory two-step verification');

  const importFile = async (kind, file) => {
    await tab('Import / export');
    await page.getByLabel('Type').selectOption(kind);
    await page.getByLabel('File').setInputFiles(file);
    await press('Preview');
    await page.getByText('Preview only, nothing saved').waitFor();
    await press('Apply these changes');
    await page.getByText(/^Applied:/).waitFor();
  };
  await importFile('catalogue', catalogue('import-catalogue.csv'));
  assert.equal(sql(DB, 'select count(*) from products'), '94');
  assert.equal(sql(DB, 'select count(*) from variants'), '135');
  assert.equal(sql(DB, 'select count(*) from variants where steel_code is not null'), '0');
  assert.ok(Number(sql(DB, 'select count(*) from product_media')) > 300, 'existing photos are linked');
  assert.ok(Number(sql(DB, `select count(*) from products where specs <> '{}'`)) >= 90, 'existing specifications are kept');
  await page.screenshot({ path: shots + '/2-import.png' });
  await importFile('prices', catalogue('import-prices-gb-drafts.csv'));
  assert.equal(sql(DB, `select count(*) from market_prices where state = 'draft'`), '135');
  assert.equal(sql(DB, `select count(*) from market_prices where state = 'approved'`), '0');
  step('import the real catalogue and current GB prices as drafts');

  await tab('Products');
  await page.getByLabel('Search').fill('SB-SC-031');
  await press('Search');
  await page.getByText('1–1 of 1').waitFor();
  await press('Edit');
  await page.getByRole('heading', { name: 'Variants' }).waitFor();
  await page.getByLabel('Availability').selectOption('published');
  await page.getByLabel('Description', { exact: true }).fill('Synthetic test description <img src=x onerror=alert(1)>');
  await press('Save product');
  await message('Product saved');
  assert.equal(sql(DB, `select status from products where code = 'SB-SC-031'`), 'published');
  const card = page.locator('form.card', { has: page.getByRole('button', { name: 'Save variant' }) }).first();
  await card.getByLabel('Steel grade').selectOption('STAINLESS');
  await card.getByRole('button', { name: 'Save variant' }).click();
  await message('certificate checked');
  await card.getByLabel('Certificate checked').check();
  await card.getByLabel('Allow pre-order').check();
  await card.getByRole('button', { name: 'Save variant' }).click();
  await message('Variant saved');
  await page.getByRole('heading', { name: 'Images' }).scrollIntoViewIfNeeded();
  await page.locator('img[src^="/images/products/SB-SC-031"]').first().waitFor();
  assert.ok(await page.locator('img[src^="/images/products/SB-SC-031"]').first().evaluate((i) => i.decode().then(() => true)), 'photo loads');
  await page.screenshot({ path: shots + '/3-product.png' });
  step('edit a product and variant; steel grade needs a certificate tick');

  const photo = await page.screenshot();
  await page.getByLabel('Photograph (JPG, PNG or WebP)').setInputFiles({ name: 'photo.png', mimeType: 'image/png', buffer: photo });
  await page.getByLabel('Short description of the picture').fill('Synthetic test photo');
  await press('Upload');
  await message('Photograph added');
  assert.equal(sql(DB, `select count(*) from product_media where path like '/media/SB-SC-031/%.webp'`), '1');
  assert.equal(server.db.files.size, 1);
  step('upload a photograph (resized in the browser, stored through the staff permission)');

  await tab('Prices');
  await page.getByLabel('Search').fill('SB-SC-031');
  await press('Search');
  await page.locator('.card', { hasText: 'SB-SC-031' }).first().waitFor();
  await press('Publish');
  await message('Price is live');
  await press('Switch selling on');
  await message('Saved');
  await page.screenshot({ path: shots + '/4-prices.png' });
  assert.equal(sql(DB, `select count(*) from market_prices where state = 'approved'`), '1');
  step('publish one GB price and switch the country on');

  await tab('Stock');
  await page.getByLabel('Code').fill('UK1');
  await page.getByLabel('Name').fill('UK test shelf');
  await press('Add');
  await page.getByLabel('Search').fill('SB-SC-031');
  await press('Search');
  const row = page.locator('.card', { hasText: 'SB-SC-031' }).first();
  await row.getByLabel('Change').fill('3');
  await row.getByRole('button', { name: 'Record' }).click();
  await message('Stock updated');
  assert.equal(sql(DB, 'select on_hand from inventory_balances'), '3');
  step('record stock');

  // A customer order through the API (sandbox stand-in), then managed from the dashboard.
  const sku = sql(DB, `select v.sku from variants v join market_prices p on p.variant_id = v.id where p.state = 'approved'`);
  const post = (path, body) => fetch(server.url + '/api/v1/' + path, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: server.url }, body: JSON.stringify(body) }).then((r) => r.json());
  const created = await post('checkout/orders', { idempotency_key: 'e2e-order-0000000001', country: 'GB', email: 'buyer@example.test', full_name: 'Test Buyer', shipping: { line1: '1 Test Street', city: 'London', postcode: 'E1 1AA' }, items: [{ sku, quantity: 1 }] });
  assert.ok(created.number, JSON.stringify(created));
  await server.db.asServer('begin_capture', { p_provider_order_id: created.paypal_order_id });
  assert.equal((await post('checkout/capture', { paypal_order_id: created.paypal_order_id })).status, 'paid');
  await tab('Orders');
  await press('Open');
  await page.getByRole('heading', { name: 'Dispatch part or all of this order' }).waitFor();
  await page.getByRole('heading', { name: 'Profit on this order (private)' }).waitFor();
  await press('Calculate profit');
  await page.getByText(/Cannot be worked out yet|profit/).first().waitFor();
  await page.locator('form.card input[type=number]').first().fill('1');
  await page.getByLabel('Carrier').fill('Test carrier');
  await page.getByLabel('Tracking number').fill('TEST123');
  await press('Record shipment');
  await message('Shipment recorded');
  assert.equal(sql(DB, 'select status from orders'), 'fulfilled');
  assert.equal(sql(DB, `select status from notification_outbox where kind = 'customer_dispatch'`), 'sent');
  await page.screenshot({ path: shots + '/5-order.png', fullPage: true });
  step('see a paid order and mark it dispatched');

  await tab('Activity');
  await page.getByRole('heading', { name: 'Activity log' }).waitFor();
  await page.locator('tbody tr').first().waitFor();
  await tab('Overview');
  await page.locator('.stats').waitFor();
  await page.screenshot({ path: shots + '/6-overview.png' });
  const wide = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  assert.ok(wide <= 0, 'no sideways scrolling on a phone');
  await press('Sign out');
  await page.getByRole('heading', { name: 'Sign in' }).waitFor();
  assert.equal((await page.evaluate(() => fetch('/api/v1/auth/me').then((r) => r.status))), 401);
  step('activity log, overview and sign out');

  const real = problems.filter((p) => !/status of (409|422)/.test(p));
  assert.deepEqual(real, [], 'no script or security-policy errors');
  console.log('E2E PASSED');
} catch (e) {
  await page.screenshot({ path: shots + '/failure.png', fullPage: true });
  console.log('browser problems:', problems);
  throw e;
} finally {
  await browser.close();
  server.close();
}
