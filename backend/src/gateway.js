// Talks to Supabase. User calls carry the user's own token, so row level security applies.
import { ApiError } from './http.js';

/** Database error codes that are safe and useful to show a caller. */
const PUBLIC = new Set(['not_authorised', 'not_found', 'unknown_user', 'unknown_market', 'currency_required', 'steel_confirmation_required',
  'bad_media_path', 'too_many_images', 'bad_request', 'bad_email', 'bad_address', 'bad_items', 'bad_quantity', 'bad_idempotency_key',
  'idempotency_conflict', 'duplicate_sku', 'country_not_supported', 'unknown_item', 'option_mismatch', 'not_for_sale_in_country',
  'insufficient_stock', 'bad_discount_code', 'discount_not_combinable', 'below_margin_threshold', 'no_draft_rule', 'recent_sign_in_required', 'reason_required', 'translation_not_reviewed', 'locale_not_enabled', 'agreement_locked', 'bad_transition', 'draft_exists', 'too_many_shipped', 'too_many_files', 'order_not_paid', 'cannot_cancel', 'order_not_open', 'unknown_order', 'capture_not_recorded',
  'capture_belongs_to_another_order', 'no_draft_price', 'sales are recorded by checkout only',
  'trade_account_required', 'already_applied', 'too_many_applications', 'quotation_locked', 'quotation_incomplete', 'quotation_expired',
  'quotation_not_open', 'quotation_not_approved', 'wrong_stage_order', 'advance_not_received', 'balance_not_received', 'tracking_required',
  'payment_exceeds_total', 'commission_required', 'territory_taken', 'nothing_to_pay', 'reference_required', 'inspection_required', 'already_dispatched', 'case_required', 'case_mismatch', 'exceeds_quantity_sold', 'not_sold', 'use_restock_workflow',
  'bad_refund_amount', 'exclusive_tax_not_supported', 'tax_rule_locked', 'cannot_review_own_business', 'sign_in_required', 'revocation_limit', 'confirmation_mismatch', 'order_not_refundable', 'refund_exceeds_balance', 'invalid_value', 'too_many_addresses','bad_filter','category_too_deep','preconditions_not_confirmed','bad_items','bad_quantity','bad_email']);

/** @param {string} message @param {number} [status] */
export function dbError(message, status) {
  if (PUBLIC.has(message)) return new ApiError(message === 'not_authorised' ? 403 : message === 'sign_in_required' ? 401 : message === 'not_found' ? 404 : 409, message);
  if (/duplicate key|already exists/.test(message)) return new ApiError(409, 'already_exists');
  if (/violates|invalid input|out of range/.test(message)) return new ApiError(400, 'invalid_value');
  if (/permission denied|row-level security/.test(message)) return new ApiError(403, 'not_authorised');
  if (/Could not find the function/.test(message)) { const e = /** @type {any} */ (new ApiError(400, 'bad_request')); const m = /Could not find the function (?:public\.)?(\w+)\(/.exec(message); e.missingFunction = m ? m[1] : ''; return e; } // a missing or misnamed argument is the caller's fault, not a server fault
  if (status === 401 || /JWT/i.test(message)) return new ApiError(401, 'sign_in_required');
  return new ApiError(502, 'database_error');
}

/** @param {Record<string, string|undefined>} env @param {typeof fetch} [fetcher] */
export function supabaseGateway(env, fetcher = fetch) {
  const url = String(env.SUPABASE_URL ?? '').trim().replace(/\/+$/, '');
  const publishable = String(env.SUPABASE_PUBLISHABLE_KEY ?? '').trim();
  const secret = String(env.SUPABASE_SECRET_KEY ?? '').trim();
  if (!url || !publishable) throw new ApiError(503, 'database_not_configured');

  const serverHeaders = () => /** @type {Record<string,string>} */ ({ apikey: secret, ...(secret.startsWith('eyJ') ? { Authorization: 'Bearer ' + secret } : {}) });

  /** @param {string} path @param {string} key @param {string|null} bearer @param {any} [body] @param {string} [method] */
  async function call(path, key, bearer, body, method = 'POST') {
    /** @type {Record<string,string>} */
    const headers = { apikey: key, 'Content-Type': 'application/json' };
    if (bearer) headers.Authorization = 'Bearer ' + bearer;
    const res = await fetcher(url + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
    const text = await res.text();
    let data = null;
    try { data = text ? JSON.parse(text) : null; } catch { /* non-JSON error page */ }
    return { ok: res.ok, status: res.status, data };
  }
  /** @param {string} fn @param {any} args @param {string} key @param {string|null} bearer */
  async function rpc(fn, args, key, bearer) {
    const r = await call('/rest/v1/rpc/' + fn, key, bearer, args);
    if (!r.ok) throw dbError(String(r.data?.message ?? ''), r.status);
    return r.data;
  }
  return {
    /** @param {string} fn @param {any} args @param {string} token */
    asUser: (fn, args, token) => rpc(fn, args, publishable, token),
    /** @param {string} fn @param {any} args */
    asVisitor: (fn, args) => rpc(fn, args, publishable, null),
    /** @param {string} fn @param {any} args */
    asServer: (fn, args) => {
      if (!secret) throw new ApiError(503, 'database_not_configured');
      // New secret keys are not JWTs and go in apikey only; legacy service_role keys are JWTs.
      return rpc(fn, args, secret, secret.startsWith('eyJ') ? secret : null);
    },
    /** Stores one new file as the signed-in user, so storage rules apply.
     *  @param {string} bucket @param {string} path @param {ArrayBuffer} bytes @param {string} type @param {string} token */
    async upload(bucket, path, bytes, type, token) {
      const res = await fetcher(`${url}/storage/v1/object/${bucket}/${path}`, { method: 'POST',
        headers: { apikey: publishable, Authorization: 'Bearer ' + token, 'Content-Type': type, 'x-upsert': 'false', 'cache-control': '31536000' }, body: bytes });
      if (!res.ok) throw new ApiError(res.status === 403 || res.status === 401 ? 403 : 502, res.status === 403 || res.status === 401 ? 'not_authorised' : 'upload_failed');
    },
    /** Private files that only the server may write or read (no storage policy grants anyone else).
     *  @param {string} bucket @param {string} path @param {ArrayBuffer} bytes @param {string} type */
    async uploadAsServer(bucket, path, bytes, type) {
      if (!secret) throw new ApiError(503, 'database_not_configured');
      const res = await fetcher(`${url}/storage/v1/object/${bucket}/${path}`, { method: 'POST', headers: { ...serverHeaders(), 'Content-Type': type, 'x-upsert': 'false' }, body: bytes });
      if (!res.ok) throw new ApiError(502, 'upload_failed');
    },
    /** @param {string} bucket @param {string} path @returns {Promise<ArrayBuffer>} */
    async download(bucket, path) {
      if (!secret) throw new ApiError(503, 'database_not_configured');
      const res = await fetcher(`${url}/storage/v1/object/authenticated/${bucket}/${path}`, { headers: serverHeaders() });
      if (!res.ok) throw new ApiError(404, 'not_found');
      return res.arrayBuffer();
    },
    /** Supabase Auth. @param {string} path @param {{method?: string, body?: any, token?: string|null}} [o] */
    auth: (path, o = {}) => call('/auth/v1/' + path, publishable, o.token ?? null, o.body, o.method ?? 'POST')
  };
}
