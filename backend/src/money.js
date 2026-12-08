/** Text for a price held in minor units. @param {{amount_minor: number, currency: string, exponent: number}} p */
export const formatPrice = (p) => new Intl.NumberFormat('en-GB', { style: 'currency', currency: p.currency, minimumFractionDigits: p.exponent, maximumFractionDigits: p.exponent })
  .format(p.amount_minor / 10 ** p.exponent);
export const escapeHtml = (/** @type {unknown} */ s) => String(s ?? '').replace(/[&<>"']/g, (c) => '&#' + c.charCodeAt(0) + ';');
