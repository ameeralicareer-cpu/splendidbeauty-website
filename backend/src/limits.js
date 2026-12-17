// Request limits for the endpoints that can be abused: sign-in, checkout and order lookup.
import { ApiError } from './http.js';
import { sha256 } from './hash.js';
import { serverSecret } from './server-secret.js';

/** [attempts, seconds] per caller address, unless a subject (such as an email) is given. */
export const LIMITS = /** @type {Record<string, [number, number]>} */ ({
  account: [120, 600], search: [120, 60], compare: [60, 60], 'cart-save': [20, 3600], 'cart-recover': [60, 600], attribution: [60, 600], 'notify-email': [5, 86400], login: [10, 600], 'login-email': [20, 900], mfa: [10, 600],
  order: [10, 600], 'order-email': [6, 3600], capture: [30, 600], track: [20, 600], 'track-order': [30, 3600], webhook: [120, 60], upload: [60, 600],
  enquiry: [5, 3600], 'enquiry-email': [5, 86400], case: [8, 3600], 'case-photo': [20, 3600], configurator: [5, 3600], 'oem-file': [20, 3600], refresh: [60, 600], forgot: [5, 3600], 'forgot-email': [3, 3600], reset: [10, 3600], notify: [10, 3600], register: [5, 3600], 'trade-write': [30, 3600], unsubscribe: [20, 600]
});

/** @param {{db: any, env: Record<string,string|undefined>, request: Request}} ctx @param {string} name @param {string} [subject] */
export async function limit({ db, env, request }, name, subject) {
  const [max, seconds] = LIMITS[name];
  // Cloudflare sets this header itself; a visitor cannot choose it.
  const who = subject ?? request.headers.get('CF-Connecting-IP') ?? 'unknown';
  const key = name + ':' + (await sha256([await serverSecret(db, env, 'ORDER_TOKEN_SECRET'), name, who.toLowerCase()].join('|')));
  if ((await db.asServer('rate_hit', { p_key: key, p_limit: max, p_window_seconds: seconds })) !== true) throw new ApiError(429, 'too_many_requests');
}
