// Cloudflare Turnstile. When no secret key is set the check is skipped, and /health says so.
import { ApiError } from './http.js';

/** @param {Record<string, string|undefined>} env @param {typeof fetch} fetcher @param {unknown} token @param {Request} request */
export async function verifyTurnstile(env, fetcher, token, request) {
  const secret = String(env.TURNSTILE_SECRET_KEY ?? '');
  if (!secret) return;
  const value = typeof token === 'string' ? token : '';
  if (!value || value.length > 2048) throw new ApiError(403, 'bot_check_failed');
  const form = new URLSearchParams({ secret, response: value });
  const ip = request.headers.get('CF-Connecting-IP');
  if (ip) form.set('remoteip', ip);
  let result = null;
  let reason = 'siteverify_unreachable';
  try { result = await (await fetcher('https://challenges.cloudflare.com/turnstile/v0/siteverify', { method: 'POST', body: form })).json(); reason = ''; } catch { /* treated as a failed check */ }
  if (result?.success !== true) {
    // Only Cloudflare's public error codes are passed on (e.g. invalid-input-secret); the router shows them outside production only.
    const codes = Array.isArray(result?.['error-codes']) ? result['error-codes'].filter((c) => /^[a-z-]{3,60}$/.test(c)).join(',') : '';
    throw new ApiError(403, 'bot_check_failed', codes || reason);
  }
}
