// Environment schema for the new backend. Fails closed: an unsafe mix is an error, never a warning.
export const APP_ENVS = ['local', 'staging', 'production'];

export const ENV_VARS = [
  { name: 'APP_ENV', required: true, secret: false, note: 'local, staging or production' },
  { name: 'SUPABASE_URL', required: false, secret: false, note: 'project URL (one project per environment)' },
  { name: 'SUPABASE_PUBLISHABLE_KEY', required: false, secret: false, note: 'sb_publishable_... protected by row level security' },
  { name: 'SUPABASE_SECRET_KEY', required: false, secret: true, note: 'sb_secret_... server only, never sent to a browser' },
  { name: 'PRODUCTION_SUPABASE_URL', required: false, secret: false, note: 'lets non-production refuse the live database' },
  { name: 'ORDER_TOKEN_SECRET', required: false, secret: true, note: 'optional; the database generates one. Signs guest order tracking links' },
  { name: 'PAYPAL_ENV', required: false, secret: false, note: 'sandbox or live' },
  { name: 'PAYPAL_CLIENT_ID', required: false, secret: false, note: '' },
  { name: 'PAYPAL_CLIENT_SECRET', required: false, secret: true, note: '' },
  { name: 'PAYPAL_WEBHOOK_ID', required: false, secret: true, note: '' },
  { name: 'PAYPAL_MERCHANT_ID', required: false, secret: false, note: 'money must arrive at this account' },
  { name: 'NOTIFY_MODE', required: false, secret: false, note: 'sink (record only) or send' },
  { name: 'NOTIFY_ALLOWLIST', required: false, secret: false, note: 'test only: exact addresses that may receive real email when NOTIFY_MODE=allowlist (at most five)' },
  { name: 'NOTIFY_EMAILS', required: false, secret: false, note: 'owner addresses, comma separated' },
  { name: 'NOTIFY_FROM', required: false, secret: false, note: 'verified sender' },
  { name: 'RESEND_API_KEY', required: false, secret: true, note: 'only needed when NOTIFY_MODE=send' },
  { name: 'SITE_URL', required: false, secret: false, note: 'address used in email links; defaults to the live domain' },
  { name: 'TRACK_PATH', required: false, secret: false, note: 'page path used in order-tracking links in emails; defaults to /preview/track until the production page address is approved' },
  { name: 'OUTBOX_CRON_SECRET', required: false, secret: true, note: 'optional; the database generates one. Protects the retry endpoint' },
  { name: 'TURNSTILE_SITE_KEY', required: false, secret: false, note: 'Cloudflare Turnstile site key (public)' },
  { name: 'TURNSTILE_SECRET_KEY', required: false, secret: true, note: 'Cloudflare Turnstile secret key; turns on the bot check' },
  { name: 'COUNTRY_PAGES', required: false, secret: false, note: 'on = serve /us/products/... on the real shop host (previews always do)' }
];

/**
 * @param {Record<string, string | undefined>} env
 * @returns {{ ok: boolean, appEnv: string | null, errors: string[], checks: Record<string, string> }}
 */
export function checkEnv(env) {
  const v = (/** @type {string} */ k) => String(env[k] ?? '').trim();
  const errors = [];
  const appEnv = APP_ENVS.includes(v('APP_ENV')) ? v('APP_ENV') : null;
  if (!appEnv) errors.push('APP_ENV must be local, staging or production');
  const production = appEnv === 'production';

  const paypal = v('PAYPAL_ENV');
  if (paypal && paypal !== 'sandbox' && paypal !== 'live') errors.push('PAYPAL_ENV must be sandbox or live');
  if (!production && paypal === 'live') errors.push('live PayPal is not allowed outside production');
  if (!production && v('PAYPAL_CLIENT_SECRET') && paypal !== 'sandbox') errors.push('set PAYPAL_ENV=sandbox before adding PayPal keys');

  if (!production && v('NOTIFY_MODE') === 'send') errors.push('external messages are not allowed outside production');
  if (!production && v('NOTIFY_MODE') === 'allowlist' && !v('NOTIFY_ALLOWLIST')) errors.push('NOTIFY_MODE=allowlist needs NOTIFY_ALLOWLIST (exact test addresses)');
  if (production && v('NOTIFY_MODE') === 'allowlist') errors.push('allowlist mode is for testing only');

  const url = v('SUPABASE_URL').replace(/\/+$/, '').toLowerCase();
  const prodUrl = v('PRODUCTION_SUPABASE_URL').replace(/\/+$/, '').toLowerCase();
  if (!production && url && prodUrl && url === prodUrl) errors.push('non-production must not use the production database');

  return {
    ok: errors.length === 0,
    appEnv,
    errors,
    checks: {
      database: url && v('SUPABASE_PUBLISHABLE_KEY') && v('SUPABASE_SECRET_KEY') ? 'configured' : 'not_configured',
      bot_protection: v('TURNSTILE_SITE_KEY') && v('TURNSTILE_SECRET_KEY') ? 'configured' : 'not_configured',
      payments: v('PAYPAL_CLIENT_ID') && v('PAYPAL_CLIENT_SECRET') ? 'configured' : 'not_configured'
    }
  };
}
