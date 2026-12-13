// ISO 4217 minor units. Must match app.iso_minor_units() in migration 0027 (a test compares them).
const ZERO = ['BIF', 'CLP', 'DJF', 'GNF', 'ISK', 'JPY', 'KMF', 'KRW', 'PYG', 'RWF', 'UGX', 'UYI', 'VND', 'VUV', 'XAF', 'XOF', 'XPF'];
const THREE = ['BHD', 'IQD', 'JOD', 'KWD', 'LYD', 'OMR', 'TND'];
const NONE = ['CLF', 'UYW', 'XAU', 'XAG', 'XPT', 'XPD', 'XDR', 'XTS', 'XXX', 'XBA', 'XBB', 'XBC', 'XBD'];
/** Number of decimal places for a currency, or null when this system does not support it. @param {unknown} code @returns {number|null} */
export function minorUnits(code) {
  const c = String(code ?? '').toUpperCase();
  if (!/^[A-Z]{3}$/.test(c) || NONE.includes(c)) return null;
  return ZERO.includes(c) ? 0 : THREE.includes(c) ? 3 : 2;
}
export const CURRENCY_LISTS = { ZERO, THREE, NONE };
