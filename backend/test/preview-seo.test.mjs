// Static checks on the Preview 04 pages: every page has one title and a useful, unique description, and staging stays noindex with no canonical or social tags.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';

const root = new URL('../../', import.meta.url);
const pages = [...readdirSync(new URL('preview/', root)).filter((f) => f.endsWith('.html')).map((f) => 'preview/' + f), 'preview-04.html'];
const read = (p) => readFileSync(new URL(p, root), 'utf8');
const meta = (s, n) => [...s.matchAll(/<meta\b[^>]*>/g)].map((m) => m[0]).filter((t) => new RegExp(`(name|property)="${n}"`).test(t));
const content = (t) => (t.match(/content="([^"]*)"/) ?? [])[1];

test('every preview page has one title and one description of a useful length', () => {
  for (const p of pages) {
    const s = read(p);
    assert.equal((s.match(/<title>/g) ?? []).length, 1, p + ' title');
    const d = meta(s, 'description'); assert.equal(d.length, 1, p + ' description');
    const len = content(d[0]).length; assert.ok(len >= 50 && len <= 170, `${p} description is ${len} characters`);
  }
});
test('descriptions are unique, except the pages that share one template', () => {
  const seen = new Map(), shared = new Set(['preview/checkout.html', 'preview/account.html']);
  for (const p of pages) { const d = content(meta(read(p), 'description')[0]); if (seen.has(d) && !shared.has(p)) assert.fail(`${p} repeats the description of ${seen.get(d)}`); seen.set(d, p); }
});
test('staging stays closed to search engines and carries no canonical or social tags', () => {
  for (const p of pages) {
    const s = read(p);
    assert.ok(/name="robots"/.test(s) && /noindex/.test(meta(s, 'robots').join('')), p + ' is noindex');
    assert.ok(!/rel="canonical"/.test(s), p + ' has no canonical'); assert.equal(meta(s, 'og:title').length, 0, p + ' has no social tags');
  }
});
test('descriptions do not foreground manufacturing origin', () => {
  for (const p of pages) assert.ok(!/sialkot|pakistan/i.test(content(meta(read(p), 'description')[0])), p);
});
