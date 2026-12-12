// Cloudflare Turnstile widget. Shows nothing when the site has no site key.
let widget = null, current = '';
export async function botCheck(mount) {
  let key = '';
  try { key = (await (await fetch('/api/v1/public/config')).json()).turnstile_site_key ?? ''; } catch { /* not configured */ }
  if (!key) return;
  await new Promise((resolve) => {
    if (window.turnstile) return resolve();
    const s = document.createElement('script');
    s.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit'; s.async = true; s.onload = resolve; s.onerror = resolve;
    document.head.append(s);
  });
  if (!window.turnstile) return;
  const box = document.createElement('div'); box.className = 'bot'; mount.append(box);
  widget = window.turnstile.render(box, { sitekey: key, callback: (t) => { current = t; }, 'expired-callback': () => { current = ''; } });
}
/** The token is single use, so asking for it also asks the widget for a fresh one. */
export function botToken() {
  const t = current; current = '';
  if (widget !== null && window.turnstile) window.turnstile.reset(widget);
  return t;
}
export const NEEDS_BOT = new Set(['public/enquiry', 'public/case', 'public/back-in-stock', 'public/configurator', 'trade/register', 'trade/login', 'trade/forgot', 'auth/login']);
