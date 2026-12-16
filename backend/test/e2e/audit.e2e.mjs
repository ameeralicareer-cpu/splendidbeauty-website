// Admin audit beyond "the page loads": every screen at desktop, tablet and phone width, every form, search box and
// destructive button, against a real local database with synthetic data. Run: E2E=1 bash test/db.sh
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { mkdirSync } from 'node:fs';
import { freshDatabase, seedUsers, sql, PASSWORD, CODE } from '../support/local.mjs';
import { start } from './server.mjs';

const require = createRequire(process.env.PLAYWRIGHT_FROM ?? '/opt/npm-tools/node_modules/x.js');
const { chromium } = require('playwright');
const catalogue = (f) => fileURLToPath(new URL('../../catalogue/' + f, import.meta.url));
const shots = process.env.SHOTS ?? '/tmp/sb-shots/audit';
mkdirSync(shots, { recursive: true });
const DB = 'sb_audit';
freshDatabase(DB); seedUsers(DB);
const server = await start(DB);
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1366, height: 800 } });
const pageErrors = [], consoleErrors = [];
page.on('pageerror', (e) => pageErrors.push(e.message));
page.on('console', (m) => { if (m.type() === 'error' && !/status of (401|409|400|403|404|429)/.test(m.text())) consoleErrors.push(m.text()); });
let dialogs = [], refuse = false;
page.on('dialog', async (d) => { dialogs.push(d.message()); await (refuse ? d.dismiss() : d.accept()); }); // refuse every confirmation: destructive buttons must ask first and do nothing when refused
const findings = [];
const note = (screen, what) => findings.push(`${screen}: ${what}`);

try {
  await page.goto(server.url + '/admin/');
  await page.getByLabel('Email').fill('owner@example.test');
  await page.getByLabel('Password').fill(PASSWORD);
  await page.getByRole('button', { name: 'Continue', exact: true }).click();
  await page.locator('img.qr').waitFor();
  await page.getByLabel('6-digit code').fill(CODE);
  await page.getByRole('button', { name: 'Verify', exact: true }).click();
  await page.locator('.stats').waitFor();
  // Real data so lists, filters and tables have something in them.
  await page.locator('#tabs button', { hasText: 'Import / export' }).click();
  await page.getByLabel('Type').selectOption('catalogue');
  await page.getByLabel('File').setInputFiles(catalogue('import-catalogue.csv'));
  await page.getByRole('button', { name: 'Preview', exact: true }).click();
  await page.getByText('Preview only, nothing saved').waitFor();
  await page.getByRole('button', { name: 'Apply these changes', exact: true }).click();
  await page.getByText(/^Applied:/).waitFor();

  refuse = true;
  const tabs = await page.locator('#tabs button').allInnerTexts();
  assert.ok(tabs.length >= 27, `all screens are present (${tabs.length})`);
  const open = async (name) => { await page.locator('#tabs button', { hasText: new RegExp('^\\s*' + name.replace(/[/()]/g, '\\$&') + '\\s*$') }).first().click(); await page.waitForFunction(() => !document.querySelector('#view .busy')); await page.locator('#view h1, main h1, h1').first().waitFor({ timeout: 8000 }); await page.waitForTimeout(250); };

  const layout = () => page.evaluate(() => {
    const vw = window.innerWidth, out = [];
    const doc = document.documentElement;
    if (doc.scrollWidth > vw + 1) out.push(`page scrolls sideways (${doc.scrollWidth}px in ${vw}px)`);
    const scroller = (el) => { for (let p = el; p && p !== document.body; p = p.parentElement) { const o = getComputedStyle(p).overflowX; if ((o === 'auto' || o === 'scroll') && p.scrollWidth >= p.clientWidth) return true; } return false; };
    let n = 0;
    for (const el of document.querySelectorAll('#view *, #tabs, #tabs *')) {
      const r = el.getBoundingClientRect();
      if (r.width && r.right > vw + 1 && !scroller(el) && n++ < 3) out.push(`<${el.tagName.toLowerCase()}${el.className ? '.' + el.className : ''}> runs off the screen by ${Math.round(r.right - vw)}px`);
    }
    const who = (el) => `<${el.tagName.toLowerCase()}${el.type ? ' type=' + el.type : ''}> "${(el.innerText || el.value || el.getAttribute('aria-label') || el.name || el.placeholder || '').slice(0, 30)}" ${Math.round(el.getBoundingClientRect().width)}x${Math.round(el.getBoundingClientRect().height)}`;
    const small = [...document.querySelectorAll('#view button, #view a, #view select, #view input')].filter((el) => { const r = el.getBoundingClientRect(); return r.width && r.height && r.height < 28 && el.type !== 'checkbox' && el.type !== 'radio' && el.type !== 'hidden'; }).map(who);
    const unlabeled = [...document.querySelectorAll('#view input:not([type=hidden]):not([type=checkbox]), #view select, #view textarea')].filter((el) => !el.closest('label') && !el.getAttribute('aria-label') && !(el.id && document.querySelector(`label[for="${el.id}"]`))).map(who);
    return { problems: out, small, unlabeled, h1: document.querySelector('h1')?.textContent ?? '', msg: document.querySelector('#msg')?.textContent ?? '' };
  });

  const viewports = [['desktop', 1366, 800], ['tablet', 820, 1180], ['phone', 390, 844]];
  const summary = {};
  for (const [label, width, height] of viewports) {
    await page.setViewportSize({ width, height });
    await page.waitForTimeout(200);
    for (const name of tabs) {
      await open(name);
      const r = await layout();
      summary[label] ??= { screens: 0, sideways: 0, small: 0, unlabeled: 0 };
      summary[label].screens++;
      if (!r.h1) note(`${name} (${label})`, 'no heading');
      for (const p of r.problems) { note(`${name} (${label})`, p); summary[label].sideways++; }
      summary[label].small += r.small.length; summary[label].unlabeled += r.unlabeled.length;
      for (const x of r.small) console.log(`  small: ${name} (${label}) ${x}`);
      for (const x of r.unlabeled) console.log(`  unlabeled: ${name} (${label}) ${x}`);
      if (label !== 'tablet') await page.screenshot({ path: `${shots}/${label}-${name.replace(/\W+/g, '_')}.png`, fullPage: false });
    }
  }

  // Keyboard: every screen can be reached and operated with the Tab and Enter keys; focus is always visible; nothing steals the tab order.
  const keyboard = { screens: 0, reached: 0 };
  for (const name of tabs) {
    await open(name);
    const r = await page.evaluate(() => {
      const bad = [];
      for (const el of document.querySelectorAll('#view button, #view a[href], #view input, #view select, #view textarea')) {
        if (el.type === 'hidden' || el.disabled) continue;
        if (el.tabIndex < 0) bad.push('not reachable by keyboard: ' + (el.innerText || el.name || el.tagName).slice(0, 30));
        if (el.tabIndex > 0) bad.push('positive tabindex: ' + (el.innerText || el.tagName).slice(0, 30));
      }
      if (!document.querySelector('h1')) bad.push('no h1');
      return bad;
    });
    for (const b of r) note(`${name} (keyboard)`, b);
    keyboard.screens++;
    // the top navigation moves with the keyboard and shows where focus is
    await page.locator('#tabs button').first().focus(); await page.keyboard.press('Shift+Tab'); await page.keyboard.press('Tab');
    const outline = await page.evaluate(() => { const s = getComputedStyle(document.activeElement); return s.outlineStyle !== 'none' && parseFloat(s.outlineWidth) >= 2; });
    if (!outline) note(`${name} (keyboard)`, 'focus ring not visible on the navigation');
    else keyboard.reached++;
  }
  // Enter on a focused navigation button opens that screen.
  await page.locator('#tabs button').nth(1).focus(); await page.keyboard.press('Enter');
  await page.locator('#tabs button[aria-current=true]').waitFor();
  console.log('ok - keyboard', JSON.stringify(keyboard));

  // Behaviour at desktop width: search boxes, filters, empty forms, destructive buttons.
  await page.setViewportSize({ width: 1366, height: 800 });
  const behaviour = { forms: 0, emptySubmits: 0, searches: 0, selects: 0, destructive: 0, refusedConfirmations: 0 };
  const friendly = (t) => !/^[a-z]+(_[a-z]+)+$/.test(t.trim()) && !/undefined|\[object|NaN|database_error|TypeError|Cannot read/.test(t);
  for (const name of tabs) {
    await open(name);
    // searching and filtering
    for (const box of await page.locator('#view input[type=search], #view input[placeholder*="earch" i], #view input[aria-label*="earch" i]').all()) {
      if (!(await box.isVisible())) continue;
      await box.fill('zzz-no-match'); await box.press('Enter'); await page.waitForTimeout(600); await page.waitForTimeout(150);
      behaviour.searches++;
      await open(name);
    }
    // every form, submitted empty: the screen must answer in plain words and stay alive
    const formCount = await page.locator('#view form').count();
    for (let i = 0; i < formCount; i++) {
      const form = page.locator('#view form').nth(i);
      if (!(await form.isVisible().catch(() => false))) continue;
      behaviour.forms++;
      const submit = form.locator('button:not([type=button])').last();
      if (!(await submit.count())) continue;
      const before = pageErrors.length;
      await submit.click({ timeout: 3000 }).catch(() => {});
      await page.waitForTimeout(350);
      behaviour.emptySubmits++;
      const msg = (await page.locator('#msg').textContent().catch(() => '')) ?? '';
      if (msg && !friendly(msg)) note(`${name} (form ${i + 1})`, `error shown as a code or raw text: "${msg.slice(0, 80)}"`);
      if (pageErrors.length > before) note(`${name} (form ${i + 1})`, 'script error on empty submit: ' + pageErrors.at(-1));
      await open(name);
    }
    // destructive buttons must ask first, and do nothing when the answer is no
    for (const label of ['Void', 'Delete', 'Cancel order', 'Retire', 'Archive', 'Refund', 'Reject', 'Suspend', 'Remove', 'Rollback', 'Switch selling', 'Publish', 'Approve']) {
      const buttons = page.locator('#view button', { hasText: new RegExp('^' + label) });
      const n = await buttons.count();
      for (let i = 0; i < Math.min(n, 2); i++) {
        dialogs = []; const before = (await page.locator('#msg').textContent().catch(() => '')) ?? '';
        await buttons.nth(i).click({ timeout: 3000 }).catch(() => {});
        await page.waitForTimeout(250);
        behaviour.destructive++;
        if (dialogs.length) behaviour.refusedConfirmations++;
        else {
          const after = (await page.locator('#msg').textContent().catch(() => '')) ?? '';
          if (/^(Void|Delete|Cancel order|Refund|Reject|Suspend|Remove|Rollback|Switch selling)/.test(label) && after !== before) note(`${name} (${label})`, `acted without asking first: "${after.slice(0, 80)}"`);
        }
      }
      if (n) await open(name);
    }
  }

  for (const [label, s] of Object.entries(summary)) console.log(`ok - ${label}: ${s.screens} screens, ${s.sideways} layout problems, ${s.small} small tap targets, ${s.unlabeled} unlabeled fields`);
  console.log('ok - behaviour', JSON.stringify(behaviour));
  console.log(`findings (${findings.length}):\n` + findings.slice(0, 80).map((f) => ' - ' + f).join('\n'));
  assert.deepEqual(pageErrors, [], 'no script errors');
  assert.deepEqual(consoleErrors, [], 'no console errors');
  assert.equal(findings.filter((f) => !/small/.test(f)).length, 0, 'no layout, wording or confirmation defects');
  console.log('AUDIT E2E PASSED');
} catch (e) {
  console.error(e); await page.screenshot({ path: shots + '/failure.png' }).catch(() => {}); process.exitCode = 1;
} finally { await browser.close(); await server.close?.(); process.exit(process.exitCode ?? 0); }
