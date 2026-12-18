// The page generator (preview/build.py) is the source of truth for the generated pages. Regenerating in an isolated copy must reproduce every committed page
// exactly, so a future run can never remove a completed improvement (tracking links, focus targets, SEO descriptions, business route blocks).
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { cpSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../../', import.meta.url));
const pages = () => readdirSync(join(root, 'preview')).filter((f) => f.endsWith('.html')).sort();
let tmp;
test.before(() => {
  tmp = mkdtempSync(join(tmpdir(), 'sb-regen-'));
  for (const f of readdirSync(root)) if (f.endsWith('.html')) cpSync(join(root, f), join(tmp, f));
  for (const d of ['preview', 'images', 'products']) cpSync(join(root, d), join(tmp, d), { recursive: true });
  execFileSync('python3', ['preview/build.py'], { cwd: tmp, stdio: 'pipe' });
});
test.after(() => rmSync(tmp, { recursive: true, force: true }));

test('regenerating reproduces every committed preview page and the shared stylesheet exactly', () => {
  const different = [...pages(), 'preview.css'].filter((f) => readFileSync(join(tmp, 'preview', f), 'utf8') !== readFileSync(join(root, 'preview', f), 'utf8'));
  assert.deepEqual(different, [], 'regeneration would change: ' + different.join(', '));
});
test('regenerating twice changes nothing', () => {
  const before = pages().map((f) => readFileSync(join(tmp, 'preview', f), 'utf8'));
  execFileSync('python3', ['preview/build.py'], { cwd: tmp, stdio: 'pipe' });
  assert.deepEqual(pages().map((f) => readFileSync(join(tmp, 'preview', f), 'utf8')), before);
});
test('the improvements that are not part of the live-text sources are generated into the pages', () => {
  for (const f of pages()) {
    const h = readFileSync(join(tmp, 'preview', f), 'utf8');
    assert.ok(h.includes('href="/preview/track">Track your order</a>'), f + ' has the tracking link');
    if (/<main id="main"/.test(h)) assert.ok(/<main id="main"[^>]*tabindex="-1"/.test(h), f + ' main can take focus from the skip link');
  }
  for (const f of ['wholesale', 'distributors', 'private-label', 'academy', 'students', 'trade', 'ambassador']) {
    const h = readFileSync(join(tmp, 'preview', f + '.html'), 'utf8');
    assert.ok(h.includes('role="navigation" aria-label="Business routes"') && !h.includes('<nav aria-label="Business routes"'), f + ' has the business routes (not a nav element: the shared stylesheet hides those on phones)');
    assert.equal(h.split('biz-start').length - 1, 1, f + ' has exactly one route block');
    assert.ok(h.includes(`href="/preview/${f}" aria-current="page"`), f + ' marks itself');
  }
  assert.ok(!readFileSync(join(tmp, 'preview/private-label.html'), 'utf8').includes('biz-actions'), 'private label keeps its own actions');
});
