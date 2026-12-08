import { ApiError, json } from '../http.js';
import { supabaseGateway } from '../gateway.js';
import { checkEnv } from '../env.js';
import { dispatchOutbox } from '../notifications.js';
import { authRoute } from './auth.js';
import { adminRoute } from './admin.js';
import { storefrontRoute, checkoutRoute, webhookRoute } from './shop.js';
import { merchantFeed } from './feed.js';
import { limit } from '../limits.js';
import { sha256 } from '../hash.js';

/**
 * @param {Request} request @param {Record<string,string|undefined>} env
 * @param {{waitUntil?: (p: Promise<any>) => void, db?: any, fetcher?: typeof fetch}} [deps]
 */
export async function handle(request, env, deps = {}) {
  const path = new URL(request.url).pathname.replace(/^\/api\/v1\/?/, '').replace(/\/+$/, '');
  try {
    // An unsafe combination of settings switches the whole API off.
    if (!checkEnv(env).ok) throw new ApiError(503, 'misconfigured');
    const db = deps.db ?? supabaseGateway(env);
    const fetcher = deps.fetcher ?? fetch;
    const ctx = {
      env, db, fetcher,
      limit: (/** @type {string} */ name, /** @type {string|undefined} */ subject = undefined) => limit({ db, env, request }, name, subject),
      dispatch: () => dispatchOutbox(db, env, fetcher).catch(() => console.error('outbox dispatch failed')),
      after: (/** @type {Promise<any>} */ p) => { if (deps.waitUntil) deps.waitUntil(p); }
    };
    const [area, ...rest] = path.split('/');
    const action = rest.join('/');
    if (area === 'auth') return await authRoute(action, request, db, ctx.limit);
    if (area === 'admin') {
      const response = await adminRoute(action, request, db, ctx.limit);
      // Dispatching or retrying queues an email; send it now rather than waiting for the next sweep.
      if (response.ok && (action === 'orders.fulfil' || action === 'notifications.retry')) ctx.after(ctx.dispatch());
      return response;
    }
    if (area === 'storefront') return await storefrontRoute(action, request, db);
    if (path === 'feeds/merchant.xml') return await merchantFeed(request, db);
    if (area === 'checkout') return await checkoutRoute(action, request, ctx);
    if (path === 'payments/paypal/webhook') return await webhookRoute(request, ctx);
    if (path === 'internal/outbox' && request.method === 'POST') {
      const secret = String(env.OUTBOX_CRON_SECRET ?? '');
      const given = (request.headers.get('Authorization') ?? '').replace(/^Bearer /, '');
      if (secret.length < 32 || (await sha256(given)) !== (await sha256(secret))) throw new ApiError(401, 'not_authorised');
      const expired = await db.asServer('expire_orders', {});
      return json({ expired, ...(await dispatchOutbox(db, env, fetcher, 25)) });
    }
    throw new ApiError(404, 'not_found');
  } catch (e) {
    if (e instanceof ApiError) return json({ error: e.code }, e.status);
    const ref = crypto.randomUUID();
    console.error(JSON.stringify({ ref, path, error: e instanceof Error ? e.name : 'unknown' })); // no request data in logs
    return json({ error: 'server_error', ref }, 500);
  }
}
