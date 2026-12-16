// Cloudflare Turnstile widget. Shows nothing when the site has no site key.
// The check itself is unchanged: every protected request still needs a fresh token that the server verifies.
// What is faster: the site key and the Cloudflare script are fetched once and early, the page never waits for them,
// and a form that is sent before the token is ready waits briefly for it instead of failing.
let widget = null, current = '', keyP = null, apiP = null, waiting = [];

const siteKey = () => (keyP ??= fetch('/api/v1/public/config').then((r) => r.json()).then((j) => j.turnstile_site_key ?? '').catch(() => ''));
const loadApi = () => (apiP ??= new Promise((resolve) => {
  if (window.turnstile) return resolve();
  const s = document.createElement('script');
  s.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit'; s.async = true; s.onload = resolve; s.onerror = resolve;
  document.head.append(s);
}));

/** Call as soon as a page knows it may show a protected form: opens the connection and starts the downloads. */
export function warmBot() {
  if (!document.querySelector('link[data-bot]')) {
    const l = document.createElement('link'); l.rel = 'preconnect'; l.href = 'https://challenges.cloudflare.com'; l.dataset.bot = '1'; document.head.append(l);
  }
  siteKey().then((k) => { if (k) loadApi(); });
}

/** Puts the widget in `mount`. Never throws and never needs awaiting: the page can show at once. */
export async function botCheck(mount) {
  try {
    const key = await siteKey();
    if (!key) return;
    await loadApi();
    if (!window.turnstile || !mount.isConnected) return;
    if (widget !== null) { try { window.turnstile.remove(widget); } catch { /* already gone */ } widget = null; current = ''; }
    const box = document.createElement('div'); box.className = 'bot'; mount.append(box);
    widget = window.turnstile.render(box, {
      sitekey: key,
      callback: (t) => { current = t; const w = waiting; waiting = []; w.forEach((f) => f(t)); },
      'expired-callback': () => { current = ''; },
    });
  } catch { /* the server still refuses a request without a valid token */ }
}

/** The token is single use, so asking for it also asks the widget for a fresh one. */
export function botToken() {
  const t = current; current = '';
  if (widget !== null && window.turnstile) window.turnstile.reset(widget);
  return t;
}

/** Same as botToken, but if the widget is still working waits up to `ms` for it. Returns '' when there is no widget. */
export async function botTokenWait(ms = 10000) {
  const key = await Promise.race([siteKey(), new Promise((r) => setTimeout(() => r(''), 2000))]);
  if (!key) return botToken();
  await Promise.race([loadApi(), new Promise((r) => setTimeout(r, 4000))]);
  if (!window.turnstile) return botToken();
  const end = Date.now() + ms;
  while (!current && Date.now() < end) await new Promise((resolve) => { waiting.push(resolve); setTimeout(resolve, 200); });
  return botToken();
}
export const NEEDS_BOT = new Set(['public/enquiry', 'public/case', 'public/back-in-stock', 'public/configurator', 'trade/register', 'trade/login', 'trade/forgot', 'auth/login']);
