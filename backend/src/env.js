// Environment schema for the new backend. Fails closed: an unsafe mix is an error, never a warning.
export const APP_ENVS = ['local', 'staging', 'production'];

export const ENV_VARS = [
  { name: 'APP_ENV', required: true, secret: false, note: 'local, staging or production' },
  { name: 'SUPABASE_URL', required: false, secret: false, note: 'project URL (one project per environment)' },
  { name: 'SUPABASE_ANON_KEY', required: false, secret: false, note: 'public key, protected by row level security' },
  { name: 'SUPABASE_SERVICE_ROLE_KEY', required: false, secret: true, note: 'server only, never sent to a browser' },
  { name: 'PRODUCTION_SUPABASE_URL', required: false, secret: false, note: 'lets non-production refuse the live database' },
  { name: 'PAYPAL_ENV', required: false, secret: false, note: 'sandbox or live' },
  { name: 'PAYPAL_CLIENT_ID', required: false, secret: false, note: '' },
  { name: 'PAYPAL_CLIENT_SECRET', required: false, secret: true, note: '' },
  { name: 'PAYPAL_WEBHOOK_ID', required: false, secret: true, note: '' },
  { name: 'NOTIFY_MODE', required: false, secret: false, note: 'sink (record only) or send' }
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

  const url = v('SUPABASE_URL').replace(/\/+$/, '').toLowerCase();
  const prodUrl = v('PRODUCTION_SUPABASE_URL').replace(/\/+$/, '').toLowerCase();
  if (!production && url && prodUrl && url === prodUrl) errors.push('non-production must not use the production database');

  return {
    ok: errors.length === 0,
    appEnv,
    errors,
    checks: {
      database: url && v('SUPABASE_ANON_KEY') ? 'configured' : 'not_configured',
      payments: v('PAYPAL_CLIENT_ID') && v('PAYPAL_CLIENT_SECRET') ? 'configured' : 'not_configured'
    }
  };
}
