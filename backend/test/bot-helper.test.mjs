// The Turnstile helper: it never blocks a page, fetches the site key once, waits for a token instead of failing, and still sends nothing without one.
import test from 'node:test';
import assert from 'node:assert/strict';

let n = 0;
function setup({ key = 'KEY', tokenDelay = 30, scriptWorks = true } = {}) {
  const calls = { config: 0, renders: 0, resets: 0, removes: 0, scripts: 0 };
  const cbs = {};
  const el = () => ({ className: '', isConnected: true, children: [], append(c) { this.children.push(c); }, dataset: {} });
  globalThis.document = { head: el(), createElement: (t) => { const e = el(); e.tag = t; return e; }, querySelector: () => null };
  document.head.append = (s) => { if (s.tag === 'script') { calls.scripts++; if (scriptWorks) globalThis.window.turnstile = fake(); setTimeout(() => s.onload && s.onload(), 5); } };
  globalThis.window = {};
  const fake = () => ({
    render: (box, o) => { calls.renders++; cbs.cb = o.callback; setTimeout(() => cbs.cb('tok' + calls.renders), tokenDelay); return 'w' + calls.renders; },
    reset: () => { calls.resets++; setTimeout(() => cbs.cb('fresh' + calls.resets), tokenDelay); },
    remove: () => { calls.removes++; },
  });
  globalThis.fetch = async () => { calls.config++; return { json: async () => ({ turnstile_site_key: key }) }; };
  return { calls, mount: el() };
}
const load = () => import('../../portal/bot.js?v=' + ++n);

test('a form sent before the token is ready waits for it', async () => {
  const { mount } = setup({ tokenDelay: 80 });
  const { botCheck, botTokenWait } = await load();
  botCheck(mount);                       // not awaited: the page does not wait
  const t0 = Date.now();
  assert.equal(await botTokenWait(2000), 'tok1');
  assert.ok(Date.now() - t0 >= 60);
});

test('a token is used once, then the widget is reset and a fresh one is awaited', async () => {
  const { mount, calls } = setup();
  const { botCheck, botTokenWait } = await load();
  await botCheck(mount);
  assert.equal(await botTokenWait(2000), 'tok1');
  assert.equal(await botTokenWait(2000), 'fresh1');
  assert.ok(calls.resets >= 1);
});

test('without a site key nothing is rendered and no token is sent', async () => {
  const { mount, calls } = setup({ key: '' });
  const { botCheck, botTokenWait } = await load();
  await botCheck(mount);
  assert.equal(await botTokenWait(2000), '');
  assert.equal(calls.renders, 0);
  assert.equal(calls.scripts, 0);
});

test('the site key and script are fetched once however many forms are shown', async () => {
  const { mount, calls } = setup();
  const { botCheck } = await load();
  await botCheck(mount); await botCheck(mount); await botCheck(mount);
  assert.equal(calls.config, 1);
  assert.equal(calls.scripts, 1);
  assert.equal(calls.removes, 2);        // each new form replaces the old widget
});

test('if Cloudflare cannot be reached the form is not held up and still sends no token', async () => {
  const { mount } = setup({ scriptWorks: false });
  const { botCheck, botTokenWait } = await load();
  await botCheck(mount);
  const t0 = Date.now();
  assert.equal(await botTokenWait(10000), '');
  assert.ok(Date.now() - t0 < 1500);
});
