import { ApiError } from './http.js';
import { isShopHost } from '../../functions/_lib/guard.js';

/** Live PayPal needs all three: production setting, live keys and the real shop host.
 *  @param {Record<string,string|undefined>} env @param {string} hostname */
export function paypalBase(env, hostname) {
  const mode = String(env.PAYPAL_ENV ?? '').trim();
  if (mode === 'sandbox') return 'https://api-m.sandbox.paypal.com';
  if (mode === 'live' && env.APP_ENV === 'production' && isShopHost(hostname)) return 'https://api-m.paypal.com';
  throw new ApiError(503, 'payments_not_configured');
}

/** @param {number} minor @param {number} exponent */
export const toDecimal = (minor, exponent) =>
  exponent === 0 ? String(minor) : `${Math.floor(minor / 10 ** exponent)}.${String(minor % 10 ** exponent).padStart(exponent, '0')}`;

/** Exact text-to-integer conversion; null for anything unexpected. @param {unknown} value @param {number} exponent */
export function toMinor(value, exponent) {
  const m = /^(\d{1,10})(?:\.(\d{1,3}))?$/.exec(String(value ?? ''));
  if (!m) return null;
  const frac = m[2] ?? '';
  if (frac.length > exponent) return null;
  return Number(m[1]) * 10 ** exponent + Number(frac.padEnd(exponent, '0') || 0);
}

/** @param {Record<string,string|undefined>} env @param {string} hostname @param {typeof fetch} [fetcher] */
export function paypalClient(env, hostname, fetcher = fetch) {
  const base = paypalBase(env, hostname);
  const id = String(env.PAYPAL_CLIENT_ID ?? '').trim(), secret = String(env.PAYPAL_CLIENT_SECRET ?? '').trim();
  if (!id || !secret) throw new ApiError(503, 'payments_not_configured');
  let token = '';
  /** @param {string} path @param {{method?: string, body?: any, requestId?: string}} [o] */
  async function call(path, o = {}) {
    if (!token) {
      const auth = await fetcher(base + '/v1/oauth2/token', { method: 'POST', headers: { Authorization: 'Basic ' + btoa(id + ':' + secret), 'Content-Type': 'application/x-www-form-urlencoded' }, body: 'grant_type=client_credentials' });
      token = (await auth.json()).access_token ?? '';
      if (!token) throw new ApiError(502, 'payment_provider_error');
    }
    /** @type {Record<string,string>} */
    // Without this PayPal may answer without the captured amount, which we must check.
    const headers = { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json', Prefer: 'return=representation' };
    if (o.requestId) headers['PayPal-Request-Id'] = o.requestId;
    const res = await fetcher(base + path, { method: o.method ?? (o.body ? 'POST' : 'GET'), headers, body: o.body ? JSON.stringify(o.body) : undefined });
    const data = await res.json().catch(() => ({}));
    return { ok: res.ok, status: res.status, data };
  }
  return {
    /** PayPal's own approval page for an order. The buyer pays there, so no PayPal script runs on our pages.
     *  @param {string} paypalOrderId */
    approveUrl: (paypalOrderId) => (base.includes('sandbox') ? 'https://www.sandbox.paypal.com' : 'https://www.paypal.com') + '/checkoutnow?token=' + encodeURIComponent(paypalOrderId),
    /** Order built only from the database's summary. @param {any} order @param {any} ship @param {string} name @param {string} returnTo */
    async createOrder(order, ship, name, returnTo) {
      const money = (/** @type {number} */ n) => ({ currency_code: order.currency, value: toDecimal(n, order.exponent) });
      const r = await call('/v2/checkout/orders', { requestId: 'create-' + order.order_id, body: {
        intent: 'CAPTURE',
        purchase_units: [{
          custom_id: order.number, invoice_id: order.number, description: 'Splendid Beauty order ' + order.number,
          amount: { ...money(order.total_minor), breakdown: { item_total: money(order.subtotal_minor), ...(order.discount_minor ? { discount: money(order.discount_minor) } : {}) } },
          items: order.items.map((/** @type {any} */ i) => ({ name: `${i.title} (${i.option_label})`.slice(0, 127), sku: i.sku, quantity: String(i.quantity), unit_amount: money(i.unit_minor), category: 'PHYSICAL_GOODS' })),
          shipping: { name: { full_name: name.slice(0, 300) }, address: { address_line_1: ship.line1, address_line_2: ship.line2 || undefined, admin_area_2: ship.city, admin_area_1: ship.region || undefined, postal_code: ship.postcode || undefined, country_code: order.country } }
        }],
        application_context: { brand_name: 'Splendid Beauty', shipping_preference: 'SET_PROVIDED_ADDRESS', user_action: 'PAY_NOW',
          return_url: returnTo + '?paypal=return', cancel_url: returnTo + '?paypal=cancel' }
      } });
      if (!r.ok || !r.data.id) throw new ApiError(502, 'payment_provider_error');
      return String(r.data.id);
    },
    /** Refund of one capture; the request id makes a retry safe. @param {string} captureId @param {number} minor @param {string} currency @param {number} exponent @param {string} requestId @param {string} note */
    refund: (captureId, minor, currency, exponent, requestId, note) => call(`/v2/payments/captures/${encodeURIComponent(captureId)}/refund`, { requestId,
      body: { amount: { currency_code: currency, value: toDecimal(minor, exponent) }, note_to_payer: note.slice(0, 255) } }),
    /** @param {string} paypalOrderId */
    capture: (paypalOrderId) => call(`/v2/checkout/orders/${encodeURIComponent(paypalOrderId)}/capture`, { requestId: 'capture-' + paypalOrderId, body: {} }),
    /** @param {string} paypalOrderId */
    getOrder: (paypalOrderId) => call(`/v2/checkout/orders/${encodeURIComponent(paypalOrderId)}`),
    /** @param {Headers} h @param {any} event */
    async verifyWebhook(h, event) {
      const webhookId = String(env.PAYPAL_WEBHOOK_ID ?? '').trim();
      if (!webhookId) throw new ApiError(503, 'payments_not_configured');
      const r = await call('/v1/notifications/verify-webhook-signature', { body: {
        auth_algo: h.get('paypal-auth-algo'), cert_url: h.get('paypal-cert-url'), transmission_id: h.get('paypal-transmission-id'),
        transmission_sig: h.get('paypal-transmission-sig'), transmission_time: h.get('paypal-transmission-time'),
        webhook_id: webhookId, webhook_event: event } });
      return r.data.verification_status === 'SUCCESS';
    }
  };
}
