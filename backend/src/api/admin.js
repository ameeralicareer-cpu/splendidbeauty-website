// Admin API: a fixed list of database functions, each given only its expected arguments.
import { ApiError, json, readJson, requireSameOrigin } from '../http.js';
import { sessionToken, claims } from './auth.js';
import { parseCsv, toCsv } from '../csv.js';
import { uploadImage } from './media.js';
import { quotationPdf } from '../quotation-pdf.js';
import { paypalClient, toMinor, toDecimal } from '../paypal.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** @param {string} number @param {Uint8Array} bytes */
export const pdfResponse = (number, bytes) => new Response(/** @type {any} */ (bytes), { headers: { 'Content-Type': 'application/pdf',
  'Content-Disposition': `attachment; filename="${number.replace(/[^A-Za-z0-9-]/g, '')}.pdf"`, 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' } });

/** action -> [database function, allowed argument names] */
export const ACTIONS = /** @type {Record<string, [string, string[]]>} */ ({
  overview: ['admin_overview', []], lookups: ['admin_lookups', []],
  'products.list': ['admin_list_products', ['p_search', 'p_limit', 'p_offset']], 'products.get': ['admin_get_product', ['p_id']],
  'products.save': ['admin_save_product', ['p']], 'variants.save': ['admin_save_variant', ['p']],
  'media.set': ['admin_set_media', ['p_product', 'p_media']], 'groups.save': ['admin_save_group', ['p_kind', 'p']],
  'collections.set': ['admin_set_collections', ['p_product', 'p_collections']],
  'prices.list': ['admin_list_prices', ['p_country', 'p_search', 'p_limit', 'p_offset']],
  'prices.draft': ['admin_save_price_draft', ['p_variant', 'p_country', 'p_amount', 'p_tier', 'p_min_qty']],
  'prices.delete': ['admin_delete_price_draft', ['p_price']], 'prices.publish': ['approve_price', ['p_price', 'p_override_reason']], 'prices.end': ['end_price', ['p_price']],
  'markets.set': ['admin_set_market', ['p_country', 'p_supported', 'p_currency']],
  'stock.list': ['admin_list_stock', ['p_location', 'p_search', 'p_limit', 'p_offset']],
  'stock.restock': ['admin_restock_order_item', ['p_order', 'p_item', 'p_qty', 'p_kind', 'p_outcome', 'p_reason', 'p_case']], 'stock.restocklist': ['admin_restock_list', ['p_order']],
  'stock.adjust': ['adjust_stock', ['p_variant', 'p_location', 'p_delta', 'p_reason', 'p_reference']],
  'locations.save': ['admin_save_location', ['p_code', 'p_name', 'p_country']],
  'orders.list': ['admin_list_orders', ['p_status', 'p_limit', 'p_offset']], 'orders.get': ['admin_get_order', ['p_id']],
  'orders.fulfil': ['admin_mark_fulfilled', ['p_order', 'p_carrier', 'p_tracking']], 'orders.cancel': ['admin_cancel_order', ['p_order', 'p_reason']], 'orders.revoketracking': ['admin_revoke_tracking_links', ['p_order', 'p_reason']],
  'notifications.retry': ['admin_retry_notification', ['p_id']],
  'roles.set': ['admin_set_role', ['p_email', 'p_role', 'p_grant']], 'categories.list': ['admin_categories', []], 'categories.save': ['admin_category_save', ['p']],
  'products.attribute': ['admin_product_attribute_set', ['p_product', 'p_key', 'p_value', 'p_verified', 'p_source']], 'products.attributes': ['admin_product_attributes', ['p_product']],
  'collections.list': ['admin_collections', []], 'collections.save': ['admin_collection_save', ['p']], 'certificates.list': ['admin_certificates', []], 'certificates.add': ['admin_certificate_add', ['p']],
  'certificates.revoke': ['admin_certificate_revoke', ['p_id', 'p_reason']], 'assignments.list': ['admin_catalogue_assignments', ['p_search', 'p_limit', 'p_offset']],
  audit: ['admin_audit', ['p_limit', 'p_before']],
  'crm.list': ['admin_crm_list', ['p_search', 'p_stage']], 'crm.get': ['admin_crm_get', ['p_id']], 'crm.save': ['admin_crm_save', ['p']],
  'crm.note': ['admin_crm_note', ['p_account', 'p_type', 'p_body', 'p_follow_up']], 'crm.followup.done': ['admin_follow_up_done', ['p_id']],
  'enquiry.status': ['admin_enquiry_status', ['p_id', 'p_status']], 'trade.review': ['admin_review_trade', ['p_business', 'p_status']],
  'trade.price': ['admin_business_price', ['p_account', 'p_sku', 'p_country', 'p_min_qty', 'p_amount']], 'trade.price.state': ['admin_business_price_state', ['p_id', 'p_state']],
  'quotes.list': ['admin_quote_list', ['p_status']], 'quotes.get': ['admin_quote_get', ['p_id']], 'quotes.create': ['admin_quote_create', ['p']],
  'quotes.save': ['admin_quote_save', ['p']], 'quotes.approve': ['admin_quote_approve', ['p_id']], 'quotes.send': ['admin_quote_send', ['p_id']],
  'quotes.decide': ['admin_quote_decide', ['p_id', 'p_decision', 'p_kind']],
  'work.list': ['admin_trade_list', ['p_kind']], 'work.create': ['admin_trade_create', ['p']], 'work.spec': ['admin_trade_spec', ['p_id', 'p']],
  'work.advance': ['admin_trade_advance', ['p_id', 'p_stage', 'p_carrier', 'p_tracking']], 'work.payment': ['admin_trade_payment', ['p_id', 'p_amount', 'p_reference', 'p_received_on']],
  'costs.list': ['admin_cost_list', []], 'costs.save': ['admin_cost_save', ['p']],
  'pricing.config': ['admin_pricing_config_get', []], 'pricing.config.save': ['admin_pricing_config_save', ['p']],
  'costs.map': ['admin_cost_map_list', []], 'costs.map.save': ['admin_cost_map_save', ['p']],
  'margins.report': ['admin_margin_report', ['p_country', 'p_tier', 'p_state', 'p_only_issues', 'p_limit', 'p_offset']],
  'qtyrules.list': ['admin_qty_rule_list', ['p_check']], 'qtyrules.save': ['admin_qty_rule_save', ['p']],
  'qtyrules.approve': ['admin_qty_rule_approve', ['p_id', 'p_override_reason']], 'qtyrules.retire': ['admin_qty_rule_retire', ['p_id']],
  'shipping.get': ['admin_shipping_get', []], 'shipping.save': ['admin_shipping_save', ['p']], 'ship.quote': ['admin_ship_quote', ['p_country', 'p_lines', 'p_method']],
  'costs.summary': ['admin_cost_map_summary', []], 'costs.confirm': ['admin_cost_map_confirm', ['p_line_key', 'p_confirmed', 'p_note']], 'costs.class': ['admin_cost_line_class_set', ['p_line_key', 'p_class']],
  'orders.margin': ['admin_order_margin', ['p_order']],
  'expenses.save': ['admin_expense_save', ['p']], 'expenses.void': ['admin_expense_void', ['p_id', 'p_reason']], 'expenses.list': ['admin_expense_list', ['p_from', 'p_to', 'p_limit', 'p_offset']],
  'profit.report': ['admin_profit_report', ['p_from', 'p_to', 'p_group']], 'orders.profit': ['admin_orders_profit', ['p_from', 'p_to']],
  'marketing.settings': ['admin_marketing_settings', []], 'marketing.setting': ['admin_marketing_setting_set', ['p_key', 'p_value', 'p_checks']],
  'campaigns.list': ['admin_campaign_list', []], 'campaigns.save': ['admin_campaign_save', ['p']], 'campaigns.spend': ['admin_campaign_spend_add', ['p_campaign', 'p_spent_on', 'p_currency', 'p_amount_minor', 'p_note']],
  'campaigns.report': ['admin_campaign_report', ['p_from', 'p_to']], 'discounts.report': ['admin_discount_report', ['p_from', 'p_to']], 'retention.report': ['admin_retention_report', ['p_from', 'p_to']],
  'segments.summary': ['admin_segments', ['p_country']], 'segments.list': ['admin_segment_list', ['p_segment', 'p_country', 'p_limit', 'p_offset']], 'consent.summary': ['admin_consent_summary', []],
  'refunds.list': ['admin_refund_list', ['p_order']], 'refunds.resolve': ['admin_refund_resolve', ['p_id', 'p_note']],
  'content.list': ['admin_content_list', ['p_locale']], 'content.save': ['admin_content_save', ['p']], 'content.publish': ['admin_content_publish', ['p_id', 'p_publish']],
  'locales.list': ['admin_locale_list', []], 'locales.set': ['admin_locale_set', ['p_code', 'p_enabled']],
  'agreements.list': ['admin_agreement_list', ['p_business']], 'agreements.save': ['admin_agreement_save', ['p']], 'agreements.advance': ['admin_agreement_advance', ['p_id', 'p_state', 'p_note']],
  'prices.history': ['admin_price_history', ['p_variant', 'p_country', 'p_tier']], 'prices.rollback': ['admin_price_rollback', ['p_price', 'p_reason']],
  'shipments.create': ['admin_shipment_create', ['p_order', 'p_items', 'p_carrier', 'p_tracking', 'p_note']], 'shipments.list': ['admin_shipments_for_order', ['p_order']], 'tracking.add': ['admin_tracking_add', ['p_shipment', 'p_status', 'p_note']],
  'replacements.list': ['admin_replacement_list', ['p_case']], 'replacements.request': ['admin_replacement_request', ['p_case', 'p_sku', 'p_qty', 'p_note']],
  'replacements.advance': ['admin_replacement_advance', ['p_id', 'p_state', 'p_location', 'p_carrier', 'p_tracking']],
  'evidence.list': ['admin_evidence_list', ['p_product_code']], 'evidence.save': ['admin_evidence_save', ['p']], 'evidence.verify': ['admin_evidence_verify', ['p_id', 'p_verified']],
  'configurator.list': ['admin_configurator_list', ['p_state']], 'configurator.advance': ['admin_configurator_advance', ['p_id', 'p_state', 'p_note']],
  'ops.exceptions': ['admin_ops_exceptions', []], 'ops.reconciliation': ['admin_reconciliation', ['p_days']], 'tests.reconciliation': ['admin_test_reconciliation', []], 'tests.contact.set': ['admin_test_contact_set', ['p_email', 'p_note', 'p_mark']],
  'stock.confirmzero': ['admin_confirm_zero_stock', ['p_variant', 'p_location']],
  'tax.list': ['admin_tax_list', []], 'tax.save': ['admin_tax_save', ['p']], 'tax.state': ['admin_tax_state', ['p_id', 'p_state']],
  'partners.list': ['admin_partner_list', []], 'partners.save': ['admin_partner_save', ['p']], 'partners.refer': ['admin_referral_set', ['p_account', 'p_partner']],
  'discounts.list': ['admin_discount_list', []], 'discounts.save': ['admin_discount_save', ['p_code', 'p_percent', 'p_country', 'p_partner', 'p_active']],
  'commissions.list': ['admin_commission_list', ['p_partner']], 'commissions.review': ['admin_commission_review', ['p_id', 'p_status']],
  'payouts.create': ['admin_payout_create', ['p_partner', 'p_currency']], 'payouts.paid': ['admin_payout_paid', ['p_id', 'p_reference']],
  'returnpolicy.get': ['admin_return_policy_get', []], 'returnpolicy.set': ['admin_return_policy_set', ['p_days']], 'cases.list': ['admin_case_list', ['p_status']], 'cases.get': ['admin_case_get', ['p_id']], 'cases.note': ['admin_case_note', ['p_id', 'p_type', 'p_body']],
  'cases.advance': ['admin_case_advance', ['p']], 'cases.photos': ['admin_case_photos', ['p_id']],
  analytics: ['admin_analytics', ['p_from', 'p_to']], 'stock.lowlevel': ['admin_low_stock_level', ['p_sku', 'p_level']],
  'mail.list': ['admin_mail_list', []], 'mail.retry': ['admin_mail_retry', ['p_id']]
});

/** Sensitive actions: the second factor must have been completed in the last 15 minutes (the database checks again for the newest ones). */
export const SENSITIVE = new Set(['stock.restock', 'prices.publish', 'prices.rollback', 'qtyrules.approve', 'roles.set', 'payouts.create', 'payouts.paid', 'orders.cancel', 'orders.revoketracking', 'trade.review', 'costs.confirm',
  'content.publish', 'agreements.advance', 'evidence.verify', 'replacements.advance', 'commissions.review', 'tax.state', 'trade.price.state', 'locales.set', 'expenses.void', 'marketing.setting', 'campaigns.spend', 'refunds.resolve', 'certificates.add', 'certificates.revoke']);
/** @param {string} token */
export function freshSignIn(token) {
  const amr = /** @type {any[]} */ (claims(token).amr ?? []);
  const last = Math.max(0, ...amr.map((e) => Number(e?.timestamp) || 0));
  return last >= Date.now() / 1000 - 900;
}

/** Actions that queue an email; it is sent straight away rather than waiting for the sweep. */
export const SENDS = new Set(['orders.fulfil', 'notifications.retry', 'trade.review', 'quotes.send', 'work.advance', 'cases.advance', 'mail.retry', 'shipments.create']);

const CSV_COLUMNS = /** @type {Record<string,string[]>} */ ({
  catalogue: ['product_code', 'title', 'series', 'category', 'sku', 'option_label', 'steel_review_note', 'status'],
  prices: ['sku', 'country', 'currency', 'tier', 'min_qty', 'amount', 'state'],
  stock: ['sku', 'location', 'on_hand', 'reserved']
});

/** @param {string} action @param {Request} request @param {any} db @param {(name: string, subject?: string) => Promise<void>} limit
 *  @param {(path: string) => Promise<Uint8Array|null>} [loadImage] */
export async function adminRoute(action, request, db, limit, loadImage, /** @type {Record<string, any>} */ env = {}, fetcher = fetch) {
  const token = sessionToken(request);
  if (claims(token).aal !== 'aal2') throw new ApiError(401, 'two_factor_required');
  const url = new URL(request.url);

  if (action === 'export' && request.method === 'GET') {
    const kind = url.searchParams.get('kind') ?? '';
    if (!CSV_COLUMNS[kind]) throw new ApiError(400, 'bad_request');
    const rows = await db.asUser('admin_export', { p_kind: kind }, token);
    return new Response(toCsv(rows, CSV_COLUMNS[kind]), { headers: { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="${kind}.csv"`, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' } });
  }
  if (action === 'finance.csv' && request.method === 'GET') {
    const kind = url.searchParams.get('kind') ?? '', from = url.searchParams.get('from') || null, to = url.searchParams.get('to') || null;
    const day = /^\d{4}-\d{2}-\d{2}$/;
    if ((from && !day.test(from)) || (to && !day.test(to))) throw new ApiError(400, 'bad_request');
    const dec = (/** @type {any} */ n, /** @type {number} */ x) => (n === null || n === undefined ? '' : toDecimal(Math.abs(n), x).replace(/^/, n < 0 ? '-' : ''));
    let rows = [], columns = [];
    if (kind === 'profit') {
      const group = url.searchParams.get('group') || 'month';
      const r = await db.asUser('admin_profit_report', { p_from: from, p_to: to, p_group: group }, token);
      columns = ['currency', 'period', 'orders', 'revenue', 'refunded', 'net_revenue', 'orders_with_cost_basis', 'orders_without_cost_basis', 'estimated_order_profit', 'refunds_on_assessed_orders', 'overhead_expenses', 'order_level_expenses_not_deducted', 'commissions', 'estimated_profit_after_costs', 'complete'];
      for (const c of r.currencies) for (const p of c.periods) rows.push({ currency: c.currency, period: p.period, orders: p.orders, revenue: dec(p.revenue_minor, c.exponent), refunded: dec(p.refunded_minor, c.exponent), net_revenue: dec(p.net_revenue_minor, c.exponent),
        orders_with_cost_basis: p.orders_with_cost_basis, orders_without_cost_basis: p.orders_without_cost_basis, estimated_order_profit: dec(p.estimated_order_profit_minor, c.exponent), refunds_on_assessed_orders: dec(p.refunds_on_assessed_orders_minor, c.exponent),
        overhead_expenses: dec(p.overhead_expenses_minor, c.exponent), order_level_expenses_not_deducted: dec(p.order_level_expenses_not_deducted_minor, c.exponent), commissions: dec(p.commissions_minor, c.exponent), estimated_profit_after_costs: dec(p.estimated_profit_after_costs_minor, c.exponent), complete: p.complete });
    } else if (kind === 'orders') {
      columns = ['order', 'paid_at', 'country', 'currency', 'status', 'revenue', 'refunded', 'assessable', 'cost', 'shipping', 'payment_fee', 'profit', 'flags'];
      rows = (await db.asUser('admin_orders_profit', { p_from: from, p_to: to }, token)).map((/** @type {any} */ o) => ({ order: o.order, paid_at: o.paid_at, country: o.country, currency: o.currency, status: o.status, revenue: dec(o.revenue_minor, o.exponent), refunded: dec(o.refunded_minor, o.exponent),
        assessable: o.assessable, cost: dec(o.cost_minor, o.exponent), shipping: dec(o.shipping_minor, o.exponent), payment_fee: dec(o.fee_minor, o.exponent), profit: dec(o.profit_minor, o.exponent), flags: (o.flags ?? []).join(' ') }));
    } else if (kind === 'expenses') {
      columns = ['date', 'category', 'supplier', 'note', 'currency', 'amount', 'status'];
      rows = (await db.asUser('admin_expense_list', { p_from: from, p_to: to, p_limit: 500, p_offset: 0 }, token)).map((/** @type {any} */ x) => ({ date: x.incurred_on, category: x.category, supplier: x.supplier, note: x.note, currency: x.currency, amount: dec(x.amount_minor, x.exponent), status: x.status }));
    } else throw new ApiError(400, 'bad_request');
    return new Response(toCsv(rows, columns, true), { headers: { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="finance-${kind}.csv"`, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' } });
  }
  if (action === 'case.photo' && request.method === 'GET') {
    const id = url.searchParams.get('id') ?? '';
    if (!UUID.test(id)) throw new ApiError(400, 'bad_request');
    const photo = await db.asUser('admin_case_photo', { p_id: id }, token); // staff with 2FA only
    if (!photo) throw new ApiError(404, 'not_found');
    return new Response(await db.download('case-evidence', photo.path), { headers: { 'Content-Type': photo.type, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': "default-src 'none'" } });
  }
  if (action === 'setup.status' && request.method === 'GET') {
    await db.asUser('admin_ops_exceptions', {}, token); // staff only; the database refuses anyone else
    const set = (/** @type {string} */ k) => typeof env[k] === 'string' && env[k].trim() !== '';
    // Only yes/no answers. Values are never returned.
    return json({
      environment: env.APP_ENV ?? 'unknown', notify_mode: env.NOTIFY_MODE ?? 'unset', notify_allowlist: String(env.NOTIFY_ALLOWLIST ?? '').split(',').filter((x) => x.trim()).length,
      database: set('SUPABASE_URL') && set('SUPABASE_SECRET_KEY') && set('SUPABASE_PUBLISHABLE_KEY'),
      turnstile: set('TURNSTILE_SITE_KEY') && set('TURNSTILE_SECRET_KEY'),
      owner_email: set('RESEND_API_KEY') && set('NOTIFY_FROM'), resend_key: set('RESEND_API_KEY'), notify_from: set('NOTIFY_FROM'),
      paypal: { env: env.PAYPAL_ENV ?? 'unset', client: set('PAYPAL_CLIENT_ID') && set('PAYPAL_CLIENT_SECRET'), webhook: set('PAYPAL_WEBHOOK_ID') },
    }, 200, { 'Cache-Control': 'no-store' });
  }
  if (action === 'configurator.file' && request.method === 'GET') {
    const id = url.searchParams.get('id') ?? '';
    if (!UUID.test(id)) throw new ApiError(400, 'bad_request');
    const file = await db.asUser('admin_configurator_file', { p_id: id }, token);
    if (!file) throw new ApiError(404, 'not_found');
    return new Response(await db.download('oem-attachments', file.path), { headers: { 'Content-Type': file.type, 'Content-Disposition': 'attachment', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': "default-src 'none'" } });
  }
  if (action === 'quotation.pdf' && request.method === 'GET') {
    const id = url.searchParams.get('id') ?? '';
    if (!UUID.test(id)) throw new ApiError(400, 'bad_request');
    const quote = await db.asUser('admin_quote_get', { p_id: id }, token);
    if (!quote) throw new ApiError(404, 'not_found');
    return pdfResponse(quote.number, await quotationPdf(quote, loadImage));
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
  if (action === 'orders.refund') return refundOrder(body, request, db, token, env, fetcher);
  const entry = Object.hasOwn(ACTIONS, action) ? ACTIONS[action] : null;
  if (!entry) throw new ApiError(404, 'not_found');
  const [fn, names] = entry;
  if (SENSITIVE.has(action) && !freshSignIn(token)) throw new ApiError(401, 'recent_sign_in_required');
  if (Object.keys(body).some((k) => !names.includes(k))) throw new ApiError(400, 'unexpected_field');
  return json({ data: await db.asUser(fn, body, token) });
}

/** Owner-only PayPal refund. The database reserves the amount first; the request id is PayPal's idempotency key; the result is recorded by the same path as the webhook.
 *  @param {any} body @param {Request} request @param {any} db @param {string} token @param {Record<string, any>} env @param {typeof fetch} fetcher */
async function refundOrder(body, request, db, token, env, fetcher) {
  const allowed = ['p_order', 'p_amount_minor', 'p_reason', 'p_confirm'];
  if (Object.keys(body).some((k) => !allowed.includes(k))) throw new ApiError(400, 'unexpected_field');
  if (!freshSignIn(token)) throw new ApiError(401, 'recent_sign_in_required');
  const paypal = paypalClient(env, new URL(request.url).hostname, fetcher); // fail before anything is reserved
  const amount = body.p_amount_minor === undefined || body.p_amount_minor === null ? null : body.p_amount_minor;
  if (amount !== null && !(Number.isSafeInteger(amount) && amount > 0)) throw new ApiError(400, 'invalid_value');
  const prep = await db.asUser('admin_refund_prepare', { p_order: body.p_order, p_amount_minor: amount, p_reason: body.p_reason ?? null, p_confirm: body.p_confirm ?? null }, token);
  await db.asServer('refund_finish', { p_id: prep.id, p_state: 'submitted', p_provider_refund_id: null, p_error: null });
  let r;
  try { r = await paypal.refund(prep.capture_id, prep.amount_minor, prep.currency, prep.exponent, 'refund-' + prep.id, `Refund for order ${prep.order}`); }
  catch { throw new ApiError(502, 'refund_unconfirmed'); } // stays "submitted" and keeps the amount held until the owner checks PayPal
  if (!r.ok || !r.data?.id) {
    await db.asServer('refund_finish', { p_id: prep.id, p_state: 'failed', p_provider_refund_id: null, p_error: String(r.data?.name ?? 'provider_error') });
    throw new ApiError(502, 'refund_failed');
  }
  const refundId = String(r.data.id), status = String(r.data.status ?? '');
  if (r.data.amount?.value !== undefined && toMinor(r.data.amount.value, prep.exponent) !== prep.amount_minor) {
    await db.asServer('refund_finish', { p_id: prep.id, p_state: 'submitted', p_provider_refund_id: refundId, p_error: 'amount_mismatch' });
    throw new ApiError(502, 'refund_unconfirmed');
  }
  if (status === 'COMPLETED') {
    await db.asServer('record_reversal', { p_capture_id: prep.capture_id, p_reversal_id: refundId, p_kind: 'refund', p_amount_minor: prep.amount_minor, p_currency: prep.currency });
    await db.asServer('refund_finish', { p_id: prep.id, p_state: 'completed', p_provider_refund_id: refundId, p_error: null });
  } else await db.asServer('refund_finish', { p_id: prep.id, p_state: 'submitted', p_provider_refund_id: refundId, p_error: null });
  return json({ data: { request: prep.id, order: prep.order, amount_minor: prep.amount_minor, currency: prep.currency, state: status === 'COMPLETED' ? 'completed' : 'submitted', provider_status: status } });
}
