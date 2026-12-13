import { ApiError, json } from '../http.js';
import { supabaseGateway } from '../gateway.js';
import { checkEnv } from '../env.js';
import { dispatchOutbox } from '../notifications.js';
import { authRoute } from './auth.js';
import { adminRoute, SENDS } from './admin.js';
import { accountRoute } from './account.js';
import { publicRoute } from './public.js';
import { tradeRoute } from './trade.js';
import { storefrontRoute, checkoutRoute, webhookRoute } from './shop.js';
import { merchantFeed } from './feed.js';
import { limit } from '../limits.js';
import { sha256 } from '../hash.js';
import { verifyTurnstile } from '../turnstile.js';
import { serverSecret } from '../server-secret.js';

/**
 * @param {Request} request @param {Record<string,string|undefined>} env
 * @param {{waitUntil?: (p: Promise<any>) => void, db?: any, fetcher?: typeof fetch, loadImage?: (path: string) => Promise<Uint8Array|null>}} [deps]
 */
export async function handle(request, env, deps = {}) {
  const path = new URL(request.url).pathname.replace(/^\/api\/v1\/?/, '').replace(/\/+$/, '');
  try {
    // An unsafe combination of settings switches the whole API off.
    if (!checkEnv(env).ok) throw new ApiError(503, 'misconfigured');
    const db = deps.db ?? supabaseGateway(env);
    const fetcher = deps.fetcher ?? fetch;
    // Pictures for quotation PDFs come from this site's own image folders only.
    const loadImage = deps.loadImage ?? (async (/** @type {string} */ p) => {
      if (!/^\/(images|media)\/[A-Za-z0-9_./ -]+\.jpe?g$/i.test(p) || p.includes('..')) return null;
      const res = await fetch(new URL(p, request.url));
      return res.ok ? new Uint8Array(await res.arrayBuffer()) : null;
    });
    const ctx = {
      env, db, fetcher, loadImage,
      bot: (/** @type {any} */ body) => verifyTurnstile(env, fetcher, body?.turnstile_token, request),
      limit: (/** @type {string} */ name, /** @type {string|undefined} */ subject = undefined) => limit({ db, env, request }, name, subject),
      dispatch: () => dispatchOutbox(db, env, fetcher, 10, loadImage).catch(() => console.error('outbox dispatch failed')),
      after: (/** @type {Promise<any>} */ p) => { if (deps.waitUntil) deps.waitUntil(p); }
    };
    const [area, ...rest] = path.split('/');
    const action = rest.join('/');
    if (area === 'auth') return await authRoute(action, request, db, ctx.limit, ctx.bot);
    if (area === 'admin') {
      const response = await adminRoute(action, request, db, ctx.limit, loadImage, ctx.env, fetcher);
      if (response.ok && SENDS.has(action)) ctx.after(ctx.dispatch());
      return response;
    }
    if (area === 'public') return await publicRoute(action, request, ctx);
    if (area === 'trade') return await tradeRoute(action, request, ctx);
    if (area === 'account') return await accountRoute(action, request, ctx);
    if (area === 'storefront') return await storefrontRoute(action, request, db, ctx.limit);
    if (path === 'feeds/merchant.xml') return await merchantFeed(request, db);
    if (area === 'checkout') return await checkoutRoute(action, request, ctx);
    if (path === 'payments/paypal/webhook') return await webhookRoute(request, ctx);
    if (path === 'internal/outbox' && request.method === 'POST') {
      const header = request.headers.get('Authorization') ?? '';
      if (!header.startsWith('Bearer ')) throw new ApiError(401, 'not_authorised'); // no lookup for unsigned calls
      const secret = await serverSecret(db, env, 'OUTBOX_CRON_SECRET');
      const given = header.replace(/^Bearer /, '');
      if (secret.length < 32 || (await sha256(given)) !== (await sha256(secret))) throw new ApiError(401, 'not_authorised');
      const expired = await db.asServer('expire_orders', {});
      const automations = await db.asServer('run_automations', {});
      const cartsPurged = await db.asServer('purge_saved_carts', {});
      return json({ expired, automations, carts_purged: cartsPurged, ...(await dispatchOutbox(db, env, fetcher, 25, loadImage)) });
    }
    throw new ApiError(404, 'not_found');
  } catch (e) {
    if (e instanceof ApiError) return json(e.detail && env.APP_ENV !== 'production' ? { error: e.code, reason: e.detail } : { error: e.code }, e.status); // reason: staging only, never in production
    const ref = crypto.randomUUID();
    console.error(JSON.stringify({ ref, path, error: e instanceof Error ? e.name : 'unknown' })); // no request data in logs
    return json({ error: 'server_error', ref }, 500);
  }
}
