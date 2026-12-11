// Drives the shop pages in a browser, on a phone and a desktop screen. PayPal is a stand-in.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync, mkdirSync } from 'node:fs';
import { freshDatabase, seedUsers, sql, USERS } from '../support/local.mjs';
import { parseCsv } from '../../src/csv.js';
import { start } from './server.mjs';

const require = createRequire(process.env.PLAYWRIGHT_FROM ?? '/opt/npm-tools/node_modules/x.js');
const { chromium } = require('playwright');
const shots = process.env.SHOTS ?? '/tmp/sb-shots';
mkdirSync(shots, { recursive: true });

const DB = 'sb_shop';
freshDatabase(DB); seedUsers(DB);
const server = await start(DB);
const owner = `test.${Buffer.from(JSON.stringify({ sub: USERS['owner@example.test'].id, aal: 'aal2', amr: [{ method: 'totp', timestamp: Math.floor(Date.now() / 1000) }] })).toString('base64url')}.unsigned`;
const csv = parseCsv(readFileSync(new URL('../../catalogue/import-catalogue.csv', import.meta.url), 'utf8'));
assert.equal((await server.db.asUser('admin_import', { p_kind: 'catalogue', p_rows: csv, p_apply: true }, owner)).applied, true);
// Synthetic test state: publish, price two countries and put stock on a test shelf.
sql(DB, `update products set status = 'published';
  update markets set supported = true where country in ('GB','DE');
  insert into market_prices (variant_id, country, currency, amount_minor, state)
    select id, 'GB', 'GBP', case when sku like '%Stainless' then 1499 else 3999 end, 'approved' from variants;
  insert into market_prices (variant_id, country, currency, amount_minor, state)
    select id, 'DE', 'EUR', case when sku like '%Stainless' then 2200 else 5400 end, 'approved' from variants;
  insert into stock_locations (code, name, country) values ('UK1', 'Test shelf', 'GB');
  insert into inventory_balances (variant_id, location_id, on_hand) select v.id, l.id, 20 from variants v, stock_locations l`);

const PIXEL = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhWpbDAAAAABJRU5ErkJggg==', 'base64');
const browser = await chromium.launch();
const step = (s) => console.log('ok -', s);

async function visit(name, viewport) {
  const context = await browser.newContext({ viewport });
  const page = await context.newPage();
  const problems = [];
  page.on('pageerror', (e) => problems.push(e.message));
  // Outside services are not reachable in the test: photographs and fonts are stubbed, analytics is blocked by policy.
  page.on('console', (m) => { if (m.type() === 'error' && !/googletagmanager|status of (404|409|402)/.test(m.text())) problems.push(m.text()); });
  await context.route(/^https:\/\/(splendidbeauty\.co\.uk|raw\.githubusercontent\.com)\//, (r) => r.fulfill({ body: PIXEL, contentType: 'image/png' }));
  await context.route(/^https:\/\/fonts\./, (r) => r.fulfill({ body: '', contentType: 'text/css' }));
  let paypalVisits = 0;
  await context.route('https://www.sandbox.paypal.com/**', (r) => {
    paypalVisits++;
    const token = new URL(r.request().url()).searchParams.get('token');
    return r.fulfill({ contentType: 'text/html', body: `<a id="approve" href="${server.url}/cart?paypal=return&token=${token}">Approve</a>` });
  });
  const noSideScroll = async (what) => assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), what + ' scrolls sideways on ' + name);
  const shot = (f) => page.screenshot({ path: `${shots}/${name}-${f}.png` });
  try {
    await page.goto(server.url + '/preview-04');
    await page.locator('#sbsCountry').waitFor();
    await page.locator('#collections .price', { hasText: '£39.99' }).first().waitFor();
    await page.locator('#sbsCountry').selectOption('DE');
    await page.locator('#collections .price', { hasText: '€54.00' }).first().waitFor();
    await noSideScroll('Preview 04');
    await page.locator('#collections').scrollIntoViewIfNeeded();
    await shot('1-preview04');
    // Changing country reloads the page, and its fixed prices appear before the shop data: wait for both.
    await Promise.all([page.waitForEvent('load'), page.locator('#sbsCountry').selectOption('GB')]);
    await page.locator('#sbsCountry').waitFor();
    await page.locator('#collections .price', { hasText: '£39.99' }).first().waitFor();
    await page.locator('[data-detail="SB-SC-031"]').click();
    await page.getByRole('button', { name: 'Add to bag' }).click();
    await page.locator('#drawerContent', { hasText: 'Checkout' }).waitFor();
    assert.equal(await page.locator('#ccount').textContent(), '1');
    step(name + ': Preview 04 shows country prices and adds to the bag');

    await page.goto(server.url + '/products/sb-ds-013');
    await page.locator('#sbsVariant').selectOption('SB-DS-013-J2');
    await page.getByRole('button', { name: 'Add to bag' }).click();
    await page.locator('#sbsMsg', { hasText: 'Added' }).waitFor();
    await noSideScroll('product page');
    await shot('2-product');
    await page.locator('#sbsCountry').selectOption('DE');
    await page.waitForURL(/\/de\/products\/sb-ds-013$/);
    await page.locator('.prices', { hasText: '€54.00' }).waitFor();
    await page.locator('#sbsVariant').waitFor();
    assert.ok(await page.locator('#mainImg').evaluate((i) => i.complete && i.naturalWidth > 0), 'photo loads on the country address');
    step(name + ': product page and its country address');

    await page.goto(server.url + '/cart?country=GB');
    await page.locator('.sbs-row').nth(1).waitFor();
    await page.locator('#sbsSubtotal', { hasText: '£79.98' }).waitFor();
    await page.locator('.sbs-row select').first().selectOption('2');
    await page.locator('#sbsSubtotal', { hasText: '£119.97' }).waitFor();
    await page.locator('#sbsEmail').fill(name + '@example.test');
    await page.locator('#sbsName').fill('Test Buyer');
    await page.locator('#sbsLine1').fill('1 Test Street');
    await page.locator('#sbsCity').fill('London');
    await page.locator('#sbsPost').fill('E1 1AA');
    await page.getByRole('button', { name: 'Review order' }).click();
    await page.locator('#sbsPay').waitFor();
    await page.locator('#sbsReview', { hasText: 'Total £119.97' }).waitFor();
    await page.getByRole('button', { name: 'Review order' }).click();
    await page.locator('#sbsPay').waitFor();
    assert.equal(sql(DB, `select count(*) from orders where email = '${name}@example.test'`), '1', 'pressing twice makes one order');
    await noSideScroll('bag');
    await shot('3-bag');
    await page.locator('#sbsPay').click();
    await page.locator('#approve').click();
    await page.locator('h2', { hasText: 'Test payment received' }).waitFor();
    await shot('4-paid');
    assert.equal(paypalVisits, 1);
    assert.equal(sql(DB, `select status from orders where email = '${name}@example.test'`), 'paid');
    assert.equal(await page.evaluate(() => localStorage.getItem('sb_stage_bag')), '[]');
    step(name + ': bag, server total, PayPal stand-in and confirmation');
    assert.deepEqual(problems, [], 'no script or security-policy errors');
  } catch (e) {
    await page.screenshot({ path: `${shots}/${name}-failure.png`, fullPage: true });
    console.log('browser problems:', problems);
    throw e;
  } finally {
    await context.close();
  }
}

try {
  await visit('phone', { width: 390, height: 844 });
  await visit('desktop', { width: 1366, height: 850 });
  console.log('SHOP E2E PASSED');
} finally {
  await browser.close();
  server.close();
}
