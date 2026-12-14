// Visual comparison of Preview 04: approved version (commit 22944fc) against the catalogue-connected page, at desktop, tablet and phone widths.
// Run: node backend/test/visual/preview04.visual.mjs   (API=down shows the unavailable state; OUT=dir for screenshots)
import { execSync } from 'node:child_process';
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { readFileSync, mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { extname, join } from 'node:path';
const require = createRequire('/opt/npm-tools/node_modules/x.js');
const { chromium } = require('playwright');
const root = '/home/claude/splendidbeauty-website/', fx = JSON.parse(readFileSync(new URL('./fixtures.json', import.meta.url)));
const approved = execSync('git show 22944fc:preview-04.html', { cwd: root, maxBuffer: 1e8 }).toString().replace('<script src="/store/store.js" defer></script>', '');
const T = { '.webp': 'image/webp', '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.jpg': 'image/jpeg', '.png': 'image/png', '.mp4': 'video/mp4', '.svg': 'image/svg+xml' };
const mode = process.env.API ?? 'ok';           // ok | down
const srv = http.createServer(async (q, s) => {
  const u = new URL(q.url, 'http://x'); const p = u.pathname;
  if (p === '/approved') { s.writeHead(200, { 'content-type': 'text/html' }); return s.end(approved); }
  if (p.startsWith('/api/v1/')) {
    if (mode === 'down') { s.writeHead(503); return s.end('{}'); }
    const a = p.slice(8); s.writeHead(a === 'storefront/search' || a === 'storefront/catalogue' ? 200 : 404, { 'content-type': 'application/json' });
    return s.end(JSON.stringify(a === 'storefront/search' ? fx.search : a === 'storefront/catalogue' ? fx.catalogue : { error: 'not_found' }));
  }
  let f = join(root, p === '/preview-04' ? 'preview-04.html' : p);
  try { const b = await readFile(f); s.writeHead(200, { 'content-type': T[extname(f)] ?? 'application/octet-stream' }); s.end(b); } catch { s.writeHead(404); s.end('no'); }
}).listen(0);
await new Promise((r) => srv.once('listening', r)); const base = 'http://localhost:' + srv.address().port;
const out = process.env.OUT ?? '/tmp/sb-visual'; mkdirSync(out, { recursive: true });
const browser = await chromium.launch();
const sizes = { desktop: [1440, 900], tablet: [834, 1112], mobile: [390, 844] };
const metrics = {};
for (const [name, [w, h]] of Object.entries(sizes)) for (const v of ['approved', 'preview-04']) {
  const ctx = await browser.newContext({ viewport: { width: w, height: h } });
  await ctx.route(/^https:\/\/splendidbeauty\.co\.uk\/images\/products\/(.*)$/, async (r) => { try { const m = r.request().url().split('/images/products/')[1]; r.fulfill({ body: await readFile(root + 'images/products/' + m), contentType: 'image/jpeg' }); } catch { r.abort(); } });
  await ctx.route(/^https:\/\/(fonts\.|raw\.githubusercontent|www\.googletagmanager)/, (r) => r.fulfill({ body: '', contentType: 'text/css' }));
  const page = await ctx.newPage(); await page.goto(base + '/' + v, { waitUntil: 'networkidle' }); await page.waitForTimeout(800);
  await page.addStyleTag({ content: '*{animation:none!important;transition:none!important}' });
  metrics[name + '-' + v] = await page.evaluate(() => { const o = []; document.querySelectorAll('main > section, main > div, header, footer').forEach((e) => { if (e.id === 'products') return; const r = e.getBoundingClientRect(); o.push([(e.tagName + '#' + e.id + '.' + String(e.className).split(' ')[0]), Math.round(r.height), getComputedStyle(e).backgroundColor]); });
    const c = document.querySelector('#products .product'); return { sections: o, side: document.documentElement.scrollWidth > innerWidth, card: c ? [Math.round(c.getBoundingClientRect().width), getComputedStyle(c).backgroundColor, getComputedStyle(c).borderRadius, getComputedStyle(c.querySelector('h3')).fontSize, getComputedStyle(c.querySelector('h3')).fontFamily.slice(0, 20)] : null, cards: document.querySelectorAll('#products .product').length, count: document.getElementById('resultCount')?.textContent }; });
  await page.screenshot({ path: `${out}/${name}-${v}-full.png`, fullPage: true });
  const col = page.locator('#collections'); await col.scrollIntoViewIfNeeded(); await col.screenshot({ path: `${out}/${name}-${v}-collections.png` });
  await ctx.close();
}
await browser.close(); srv.close();
let bad = 0;
for (const n of Object.keys(sizes)) { const a = metrics[n + '-approved'], b = metrics[n + '-preview-04'];
  a.sections.forEach((s, i) => { const t = b.sections[i]; if (!t || s[0] !== t[0] || s[2] !== t[2] || (s[0].indexOf('collections') < 0 && Math.abs(s[1] - t[1]) > 1)) { bad++; console.log(n, 'DIFF', JSON.stringify(s), JSON.stringify(t)); } });
  console.log(n, 'sections', a.sections.length, b.sections.length, 'side', a.side, b.side, 'card', JSON.stringify(a.card), JSON.stringify(b.card), 'counts', a.cards, b.cards, b.count);
  const c = a.sections.find((s) => s[0].includes('collections')), d = b.sections.find((s) => s[0].includes('collections')); console.log(n, 'collections height', c[1], '->', d[1]); }
console.log(bad ? 'DIFFERENCES: ' + bad : 'NO UNINTENDED SECTION DIFFERENCES');
