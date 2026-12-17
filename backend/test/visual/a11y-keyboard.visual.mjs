// Keyboard and form accessibility checks on every Preview 04 page, at phone and desktop width. Run: node test/visual/a11y-keyboard.visual.mjs
// This is NOT an axe or screen-reader audit. It checks: skip link, focus order and visibility, no keyboard trap, names on form controls, buttons, links and images, menu button state.
import http from 'node:http';
import { readFile, readdir } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { extname, join } from 'node:path';
const { chromium } = createRequire('/opt/npm-tools/node_modules/x.js')('playwright');
const root = new URL('../../../', import.meta.url).pathname;
const T = { '.webp': 'image/webp', '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.jpg': 'image/jpeg', '.png': 'image/png', '.svg': 'image/svg+xml', '.mp4': 'video/mp4' };
const srv = http.createServer(async (q, s) => {
  const p = new URL(q.url, 'http://x').pathname;
  if (p.startsWith('/api/')) { s.writeHead(503, { 'content-type': 'application/json' }); return s.end('{"error":"database_not_configured"}'); }
  const rel = p === '/preview-04' ? 'preview-04.html' : p.startsWith('/preview/') && !extname(p) ? p.slice(1) + '.html' : p.slice(1);
  try { const b = await readFile(join(root, rel)); s.writeHead(200, { 'content-type': T[extname(rel)] ?? 'application/octet-stream' }); s.end(b); } catch { s.writeHead(404); s.end(); }
}).listen(0);
const base = 'http://127.0.0.1:' + srv.address().port;
const pages = ['/preview-04', ...(await readdir(join(root, 'preview'))).filter((f) => f.endsWith('.html')).map((f) => '/preview/' + f.slice(0, -5))];
const browser = await chromium.launch(); const problems = [];
for (const [name, w, h] of [['phone', 390, 844], ['desktop', 1440, 900]]) {
  const ctx = await browser.newContext({ viewport: { width: w, height: h } });
  await ctx.route(/^https?:\/\/(?!127\.0\.0\.1)/, (r) => r.abort());
  for (const path of pages) {
    const pg = await ctx.newPage(); const bad = (m) => problems.push(`${name} ${path}: ${m}`);
    await pg.goto(base + path, { waitUntil: 'load' }).catch(() => bad('did not load'));
    await pg.waitForTimeout(250);
    // names and attributes
    const r = await pg.evaluate(() => {
      const out = []; const vis = (e) => { const s = getComputedStyle(e); return s.visibility !== 'hidden' && s.display !== 'none' && !e.closest('[hidden],[aria-hidden=true]'); };
      const closed = (e) => { const d = e.closest('details:not([open])'); return d && !e.closest('summary'); };
      const name = (e) => (e.getAttribute('aria-label') || (e.getAttribute('aria-labelledby') || '').split(' ').map((i) => document.getElementById(i)?.textContent).join(' ') || e.labels?.[0]?.textContent || e.textContent || e.getAttribute('title') || e.querySelector('img[alt]')?.alt || e.value || '').trim();
      for (const e of document.querySelectorAll('input:not([type=hidden]),select,textarea')) if (vis(e) && !closed(e) && !name(e)) out.push('unnamed field ' + (e.name || e.id || e.tagName));
      for (const e of document.querySelectorAll('button,[role=button]')) if (!closed(e) && !name(e)) out.push('unnamed button ' + (e.id || e.className));
      for (const e of document.querySelectorAll('a[href]')) if (vis(e) && !closed(e) && !name(e)) out.push('unnamed link ' + e.getAttribute('href'));
      for (const e of document.querySelectorAll('img')) if (!e.hasAttribute('alt')) out.push('image without alt ' + (e.getAttribute('src') || '').slice(0, 40));
      for (const e of document.querySelectorAll('[tabindex]')) if (+e.getAttribute('tabindex') > 0) out.push('positive tabindex');
      if (!document.querySelector('main#main, main')) out.push('no main landmark');
      if (document.documentElement.lang !== 'en-GB') out.push('lang is not en-GB');
      const ids = [...document.querySelectorAll('[id]')].map((e) => e.id); if (new Set(ids).size !== ids.length) out.push('duplicate ids');
      return out;
    });
    for (const m of r) bad(m);
    // skip link
    await pg.keyboard.press('Tab');
    const first = await pg.evaluate(() => { const a = document.activeElement; return { text: (a.textContent || '').trim().slice(0, 40), href: a.getAttribute('href') }; });
    if (!/skip/i.test(first.text)) bad('first Tab stop is not a skip link: ' + first.text);
    else { await pg.keyboard.press('Enter'); const inMain = await pg.evaluate(() => { const a = document.activeElement, m = document.querySelector('main'); return !!a && a !== document.body && ((!!m && m.contains(a)) || a === m || a.id === 'collections'); }); if (!inMain) bad('skip link does not move focus into main'); }
    // tab through: focus must always be visible, never stuck
    await pg.evaluate(() => { document.activeElement.blur(); window.scrollTo(0, 0); });
    const seen = new Set(); let stuck = 0, prev = '';
    for (let i = 0; i < 70; i++) {
      await pg.keyboard.press('Tab');
      const f = await pg.evaluate(() => { const a = document.activeElement; if (!a || a === document.body) return { body: true }; const s = getComputedStyle(a), r = a.getBoundingClientRect(); const ring = (s.outlineStyle !== 'none' && parseFloat(s.outlineWidth) > 0) || s.boxShadow !== 'none'; return { key: a.tagName + [...document.querySelectorAll(a.tagName)].indexOf(a) + (a.id || '') + (a.getAttribute('href') || '') + (a.textContent || '').trim().slice(0, 20), ring, tiny: r.width < 24 || r.height < 24 && a.tagName !== 'INPUT' && !(a.tagName === 'A' && getComputedStyle(a).display === 'inline'), skip: !!a.closest('.skip, [class*=skip]') }; });
      if (f.body) break;
      if (f.key === prev && !f.key.startsWith('VIDEO')) { stuck++; if (stuck > 2) { bad('keyboard trap at ' + f.key); break; } } else stuck = 0; prev = f.key;
      if (!f.ring && !f.key.startsWith('VIDEO')) bad('no visible focus on ' + f.key);
      seen.add(f.key);
    }
    if (seen.size < 5) bad('fewer than 5 focus stops: ' + seen.size);
    // menu button
    const mb = pg.locator('#menu'); if (await mb.count() && w < 900) {
      const a = await mb.getAttribute('aria-expanded'); await mb.focus(); await pg.keyboard.press('Enter'); const b = await mb.getAttribute('aria-expanded');
      if (a === b) bad('menu button aria-expanded did not change'); await pg.keyboard.press('Enter');
    }
    await pg.close();
  }
  await ctx.close();
}
await browser.close(); srv.close();
const uniq = [...new Set(problems)];
console.log(uniq.slice(0, 60).join('\n')); console.log(uniq.length ? uniq.length + ' PROBLEMS' : 'KEYBOARD CHECKS PASSED (' + pages.length + ' pages x 2 widths)');
process.exit(uniq.length ? 1 : 0);
