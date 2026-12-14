// Pure rules used by functions/_middleware.js, kept separate so they can be tested.
const SHOP_HOSTS = new Set(['splendidbeauty.co.uk', 'www.splendidbeauty.co.uk']);

/** @param {string} hostname */
export function isShopHost(hostname) {
  return SHOP_HOSTS.has(hostname.toLowerCase());
}

/** @param {string} pathname */
export function isInternalPath(pathname) {
  let p = pathname;
  try { p = decodeURIComponent(pathname); } catch { return true; }
  p = p.replace(/\\/g, '/').replace(/\/{2,}/g, '/').toLowerCase();
  return /^\/(backend|\.github)(\/|$)/.test(p) || /^\/[^/]*\.md$/.test(p);
}

// Legacy live-shop endpoints that move money or send messages.
export const PREVIEW_BLOCKED_API = /^\/+api\/+(create-order|capture-order|paypal-webhook|wallet-ready)(\.js)?\/*$/i;

// Allow-list: anything not named here (PayPal, form relays, analytics, ad pixels) is refused by the browser.
export const PREVIEW_CSP = [
  "default-src 'self'",
  "script-src 'self' 'unsafe-inline' https://challenges.cloudflare.com",
  "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
  "font-src 'self' data: https://fonts.gstatic.com",
  "img-src 'self' data: https://splendidbeauty.co.uk https://raw.githubusercontent.com",
  "media-src 'self' https://splendidbeauty.co.uk https://raw.githubusercontent.com",
  "connect-src 'self'",
  "frame-src https://challenges.cloudflare.com",
  "form-action 'self'",
  "object-src 'none'",
  "base-uri 'self'"
].join('; ');

/** @param {string} pathname */
// Account and form pages get the same strict policy as the admin screens.
export const isAdminPath = (pathname) => /^\/+(admin|portal)(\/|\.html|$)/i.test(pathname);

// The admin screens run only their own files and cannot be framed.
export const ADMIN_HEADERS = {
  'Content-Security-Policy': "default-src 'self'; script-src 'self' https://challenges.cloudflare.com; frame-src https://challenges.cloudflare.com; img-src 'self' data:; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'",
  'X-Frame-Options': 'DENY',
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'X-Robots-Tag': 'noindex, nofollow',
  'Cache-Control': 'no-store'
};

/** Pages whose live payment buttons are swapped for the staging bag on preview sites. @param {string} pathname */
export const usesStagingStore = (pathname) => /^\/(products\/[a-z0-9-]+|cart)(\.html)?\/?$/i.test(pathname);

/** @param {string} html */
export const withStagingStore = (html) => html
  .replace(/<script src="\/(cart|paypal-checkout|meta-pixel|cookie-consent)\.js[^"]*"[^>]*><\/script>/g, '')
  .replace('</head>', '<script src="/store/attr.js" defer></script><script src="/store/store.js" defer></script></head>');
