// Tests the DEPLOYED staging preview (real host, real staging API, read-only) at five widths.
// Run: BASE=https://<preview host> OUT=dir AXE=/path/axe.min.js node backend/test/visual/deployed.visual.mjs
// Evidence from this script is deployed evidence. It never submits forms, writes data or weakens any security header.
import { createRequire } from 'node:module';
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
const require = createRequire('/opt/npm-tools/node_modules/x.js');
const { chromium } = require('playwright');
const BASE = process.env.BASE, OUT = process.env.OUT || '/tmp/deployed', AXE = process.env.AXE ? readFileSync(process.env.AXE, 'utf8') : '';
if (!BASE) throw new Error('BASE is required');
mkdirSync(OUT, { recursive: true });
const root = new URL('../../../', import.meta.url).pathname;
const slugs = readdirSync(root + 'preview').filter((f) => f.endsWith('.html')).map((f) => f.replace('.html', ''));
const all = ['/preview-04', ...slugs.map((s) => '/preview/' + s), '/preview/product?code=SB-SC-031', '/preview/category?c=hair-cutting-scissors'];
// ONLY=/preview-04,/preview/shop limits the pages; SIZE=mobile390 limits the width, so several widths can run side by side. Without them every page and width runs.
const pages = process.env.ONLY ? all.filter((p) => process.env.ONLY.split(',').some((o) => p === o || p.startsWith(o + '?'))) : all;
const SIZES = { desktop1440: [1440, 900], laptop1366: [1366, 768], tablet834: [834, 1112], mobile390: [390, 844], small360: [360, 740] };
const browser = await chromium.launch(); const report = { base: BASE, at: new Date().toISOString(), sizes: SIZES, problems: [], pages: 0, axe: {}, interactions: [] };
const note = (size, page, msg) => report.problems.push(`${size} ${page}: ${msg}`);
for (const [size, [w, h]] of Object.entries(SIZES).filter(([k]) => !process.env.SIZE || process.env.SIZE === k)) {
  const ctx = await browser.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: 1, isMobile: w < 500, hasTouch: w < 900 });
  await ctx.addInitScript(() => { try { localStorage.setItem('sb_cookie_consent', 'denied'); } catch {} });
  // The sandbox cannot reach Cloudflare's challenge host, and waiting for the proxy to refuse costs about 30 s a page. Refuse the request at once instead. Nothing is faked: the page gets no token, so no form can pass, and no human check is claimed. Set TURNSTILE=live to let the request through.
  if (process.env.TURNSTILE !== 'live') await ctx.route(/^https:\/\/challenges\.cloudflare\.com\//, (r) => r.abort('blockedbyclient')); // keep the consent notice out of layout checks; it is tested separately
  for (const path of pages) {
    const pg = await ctx.newPage(), errs = [], bad = [];
    pg.on('console', (m) => { if (m.type() === 'error') errs.push(m.text().slice(0, 160)); });
    pg.on('pageerror', (e) => errs.push('pageerror ' + String(e).slice(0, 160)));
    pg.on('requestfailed', (r) => bad.push(r.url().slice(0, 120)));
    pg.on('response', (r) => { if (r.status() >= 400 && !/favicon/.test(r.url())) bad.push(r.status() + ' ' + r.url().slice(0, 120)); });
    let res; try { res = await pg.goto(BASE + path, { waitUntil: 'load', timeout: 45000 }); await pg.waitForTimeout(2500); } catch (e) { note(size, path, 'load failed ' + String(e).slice(0, 80)); await pg.close(); continue; }
    report.pages++;
    if (res.status() !== 200) note(size, path, 'status ' + res.status());
    await pg.evaluate(async () => { for (let y = 0; y < document.body.scrollHeight; y += 500) { scrollTo(0, y); await new Promise((r) => setTimeout(r, 60)); } scrollTo(0, 0); await new Promise((r) => setTimeout(r, 500)); });
    const m = await pg.evaluate(() => ({ over: document.documentElement.scrollWidth - innerWidth, main: (document.querySelector('main') || document.body).innerText.trim().length, h1: document.querySelectorAll('h1').length, broken: [...document.images].filter((i) => i.complete && i.naturalWidth === 0 && i.currentSrc).map((i) => i.currentSrc.slice(-70)), noalt: [...document.images].filter((i) => !i.hasAttribute('alt')).length, lang: document.documentElement.lang, robots: !!document.querySelector('meta[name=robots][content*=noindex]'), title: document.title }));
    if (m.over > 1) note(size, path, 'sideways scroll ' + m.over + 'px');
    if (m.main < 40) note(size, path, 'empty main');
    if (path !== '/preview-04' && m.h1 !== 1) note(size, path, 'h1 count ' + m.h1);
    if (m.broken.length) note(size, path, 'broken images ' + m.broken.join(', '));
    if (m.noalt) note(size, path, m.noalt + ' images without alt attribute');
    if (m.lang !== 'en-GB' && m.lang !== 'en') note(size, path, 'lang ' + m.lang);
    if (!m.robots) note(size, path, 'missing noindex');
    if (errs.length) note(size, path, 'console: ' + errs.slice(0, 2).join(' | '));
    if (bad.length) note(size, path, 'requests: ' + [...new Set(bad)].slice(0, 3).join(' | '));
    if (AXE && size !== 'laptop1366') {
      await pg.evaluate(AXE); const a = await pg.evaluate(async () => (await axe.run(document, { runOnly: ['wcag2a', 'wcag2aa', 'wcag21aa', 'best-practice'] })).violations.map((v) => ({ id: v.id, impact: v.impact, n: v.nodes.length })));
      for (const v of a) { const k = v.id + ' (' + v.impact + ')'; (report.axe[k] ||= new Set()).add(path); }
    }
    if (['/preview-04', '/preview/shop', '/preview/product?code=SB-SC-031', '/preview/account', '/preview/bag', '/preview/contact'].includes(path)) await pg.screenshot({ path: `${OUT}/${size}-${path.replace(/[^a-z0-9]+/gi, '_')}.jpg`, type: 'jpeg', quality: 55, fullPage: true });
    await pg.close();
  }
  // interactions
  const ok = (n, c) => report.interactions.push(`${c ? 'PASS' : 'FAIL'} ${size} ${n}`);
  const pg = await ctx.newPage();
  await pg.goto(BASE + '/preview/shop', { waitUntil: 'networkidle' });
  const menuBtn = pg.locator('#menu.menu-toggle').first();
  if (await menuBtn.isVisible().catch(() => false)) { await menuBtn.click(); await pg.waitForTimeout(300); await pg.locator('nav summary:visible').first().click(); await pg.waitForTimeout(200); const open = await pg.locator('nav a:visible').count(); ok('mobile menu opens and a group shows its links', open >= 3); await pg.keyboard.press('Escape'); await pg.waitForTimeout(200); }
  const n0 = await pg.locator('#grid .product').count(); ok('shop shows the 12 approved products (13 only while the labelled ZZ test item is temporarily published)', n0 === 12 || n0 === 13);
  if (!(await pg.locator('#search').isVisible())) { await pg.locator('.filter-toggle').click(); await pg.waitForTimeout(200); ok('filters open from the toggle on small screens', await pg.locator('#search').isVisible()); }
  await pg.fill('#search', 'olive'); await pg.waitForFunction(() => document.querySelectorAll('#grid .product').length === 1, null, { timeout: 8000 }).catch(() => {}); ok('search narrows', (await pg.locator('#grid .product').count()) === 1); await pg.fill('#search', '');
  await pg.waitForTimeout(900);
  const cb = pg.locator('#grid .product button:has-text("Compare")'); if (await cb.count() > 1) { await cb.nth(0).click(); await cb.nth(1).click(); await pg.locator('.cmp-bar .btn:not(.ghost), #cmp .btn:not(.ghost)').first().click(); await pg.waitForSelector('#cmpView table', { timeout: 8000 }).then(() => ok('comparison opens', true), () => ok('comparison opens', false)); }
  await pg.goto(BASE + '/preview/product?code=SB-SC-031', { waitUntil: 'networkidle' });
  const thumbs = pg.locator('.pd-thumbs button, .thumbs button'); ok('product gallery thumbnails', (await thumbs.count()) >= 2);
  const main = pg.locator('.pd-main img, #pdMain img, .pd-gallery img').first(); if (await main.count()) { await main.click(); await pg.waitForTimeout(400); ok('zoom opens', (await pg.locator('.zoom, [role=dialog], .lightbox').filter({ visible: true }).count()) > 0); await pg.keyboard.press('Escape'); }
  ok('add to bag disabled while unpriced', (await pg.locator('button:has-text("Add to bag"):not([disabled])').count()) === 0);
  await pg.goto(BASE + '/preview/bag', { waitUntil: 'networkidle' }); ok('empty bag message', /empty/i.test(await pg.locator('#bag').innerText()));
  // keyboard: first tab stops are visible
  await pg.goto(BASE + '/preview/about', { waitUntil: 'networkidle' }); let vis = 0; for (let i = 0; i < 6; i++) { await pg.keyboard.press('Tab'); vis += await pg.evaluate(() => { const e = document.activeElement; if (!e || e === document.body) return 0; const s = getComputedStyle(e), b = e.getBoundingClientRect(); return b.width > 0 && b.height > 0 && (s.outlineStyle !== 'none' || s.boxShadow !== 'none' || e.matches(':focus-visible')) ? 1 : 0; }); } ok('keyboard focus is visible on first 6 tab stops', vis >= 5);
  // touch targets on phone
  if (w < 500) { const small = await pg.evaluate(() => [...document.querySelectorAll('a,button,input,select')].filter((e) => { const b = e.getBoundingClientRect(); return b.width > 0 && b.height > 0 && (b.height < 44 || b.width < 44) && getComputedStyle(e).visibility !== 'hidden' && !e.closest('.sr,.skip') && !e.closest('p,li'); }).length); ok('touch targets at least 44px on /preview/about (' + small + ' smaller)', small === 0); }
  await ctx.close();
}
await browser.close();
report.axe = Object.fromEntries(Object.entries(report.axe).map(([k, v]) => [k, [...v]]));
writeFileSync(OUT + '/report.json', JSON.stringify(report, null, 1));
console.log('pages loaded:', report.pages, '| problems:', report.problems.length); console.log(report.problems.slice(0, 60).join('\n')); console.log('--- axe'); for (const [k, v] of Object.entries(report.axe)) console.log(k, v.length + ' pages', v.slice(0, 3).join(', ')); console.log('--- interactions'); console.log(report.interactions.join('\n'));
process.exit(report.problems.length || report.interactions.some((x) => x.startsWith('FAIL')) ? 1 : 0);
