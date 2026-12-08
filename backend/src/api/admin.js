// Admin API: a fixed list of database functions, each given only its expected arguments.
import { ApiError, json, readJson, requireSameOrigin } from '../http.js';
import { sessionToken, claims } from './auth.js';
import { parseCsv, toCsv } from '../csv.js';
import { uploadImage } from './media.js';

/** action -> [database function, allowed argument names] */
export const ACTIONS = /** @type {Record<string, [string, string[]]>} */ ({
  overview: ['admin_overview', []], lookups: ['admin_lookups', []],
  'products.list': ['admin_list_products', ['p_search', 'p_limit', 'p_offset']], 'products.get': ['admin_get_product', ['p_id']],
  'products.save': ['admin_save_product', ['p']], 'variants.save': ['admin_save_variant', ['p']],
  'media.set': ['admin_set_media', ['p_product', 'p_media']], 'groups.save': ['admin_save_group', ['p_kind', 'p']],
  'collections.set': ['admin_set_collections', ['p_product', 'p_collections']],
  'prices.list': ['admin_list_prices', ['p_country', 'p_search', 'p_limit', 'p_offset']],
  'prices.draft': ['admin_save_price_draft', ['p_variant', 'p_country', 'p_amount', 'p_tier', 'p_min_qty']],
  'prices.delete': ['admin_delete_price_draft', ['p_price']], 'prices.publish': ['approve_price', ['p_price']], 'prices.end': ['end_price', ['p_price']],
  'markets.set': ['admin_set_market', ['p_country', 'p_supported', 'p_currency']],
  'stock.list': ['admin_list_stock', ['p_location', 'p_search', 'p_limit', 'p_offset']],
  'stock.adjust': ['adjust_stock', ['p_variant', 'p_location', 'p_delta', 'p_reason', 'p_reference']],
  'locations.save': ['admin_save_location', ['p_code', 'p_name', 'p_country']],
  'orders.list': ['admin_list_orders', ['p_status', 'p_limit', 'p_offset']], 'orders.get': ['admin_get_order', ['p_id']],
  'orders.fulfil': ['admin_mark_fulfilled', ['p_order', 'p_carrier', 'p_tracking']], 'orders.cancel': ['admin_cancel_order', ['p_order', 'p_reason']],
  'notifications.retry': ['admin_retry_notification', ['p_id']],
  'roles.set': ['admin_set_role', ['p_email', 'p_role', 'p_grant']],
  audit: ['admin_audit', ['p_limit', 'p_before']]
});

const CSV_COLUMNS = /** @type {Record<string,string[]>} */ ({
  catalogue: ['product_code', 'title', 'series', 'category', 'sku', 'option_label', 'steel_review_note', 'status'],
  prices: ['sku', 'country', 'currency', 'tier', 'min_qty', 'amount', 'state'],
  stock: ['sku', 'location', 'on_hand', 'reserved']
});

/** @param {string} action @param {Request} request @param {any} db @param {(name: string, subject?: string) => Promise<void>} limit */
export async function adminRoute(action, request, db, limit) {
  const token = sessionToken(request);
  if (claims(token).aal !== 'aal2') throw new ApiError(401, 'two_factor_required');
  const url = new URL(request.url);

  if (action === 'export' && request.method === 'GET') {
    const kind = url.searchParams.get('kind') ?? '';
    if (!CSV_COLUMNS[kind]) throw new ApiError(400, 'bad_request');
    const rows = await db.asUser('admin_export', { p_kind: kind }, token);
    return new Response(toCsv(rows, CSV_COLUMNS[kind]), { headers: { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="${kind}.csv"`, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' } });
  }
  if (request.method !== 'POST') throw new ApiError(405, 'method_not_allowed');
  requireSameOrigin(request);
  if (action === 'media.upload') {
    await limit('upload', claims(token).sub);
    return uploadImage(request, db, token);
  }
  const body = await readJson(request);

  if (action === 'import') {
    if (!CSV_COLUMNS[body.kind]) throw new ApiError(400, 'bad_request');
    let rows;
    try { rows = parseCsv(String(body.csv ?? '')); } catch { throw new ApiError(400, 'bad_csv'); }
    if (!rows.length || rows.length > 2000) throw new ApiError(400, 'bad_csv');
    return json(await db.asUser('admin_import', { p_kind: body.kind, p_rows: rows, p_apply: body.apply === true }, token));
  }
  const entry = Object.hasOwn(ACTIONS, action) ? ACTIONS[action] : null;
  if (!entry) throw new ApiError(404, 'not_found');
  const [fn, names] = entry;
  if (Object.keys(body).some((k) => !names.includes(k))) throw new ApiError(400, 'unexpected_field');
  return json({ data: await db.asUser(fn, body, token) });
}
