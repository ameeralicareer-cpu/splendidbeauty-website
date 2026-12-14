// The branded quotation. Figures come from the stored quotation; nothing is recalculated from a browser.
import { pdfDocument, wrap } from './pdf.js';
import { toDecimal } from './paypal.js';
import { POLICY } from './policy.js';

const MAX_IMAGE = 600_000;

/** @param {any} q @param {(path: string) => Promise<Uint8Array|null>} [loadImage] */
export async function quotationPdf(q, loadImage = async () => null) {
  const doc = pdfDocument();
  const money = (/** @type {number|null} */ m) => (m === null ? '-' : `${q.currency} ${toDecimal(m, q.exponent)}`);
  const draft = q.status === 'draft' || q.status === 'approved';
  const cache = new Map();
  for (const line of q.lines.slice(0, 40)) {
    const path = String(line.image_path ?? '');
    if (!/\.(jpe?g|png)$/i.test(path) || cache.has(path)) continue;
    let name = null;
    try {
      const bytes = await loadImage(path);
      if (bytes && bytes.length <= MAX_IMAGE) name = bytes[0] === 0x89 ? await doc.png(bytes) : doc.jpeg(bytes);
    } catch { /* a missing picture never blocks a quotation */ }
    cache.set(path, name);
  }

  let y = 0;
  const newPage = () => {
    doc.addPage();
    doc.box(0, 0, 595, 70);
    doc.text(40, 38, 'SPLENDID BEAUTY', { size: 20, bold: true, grey: 1 });
    doc.text(40, 55, 'Professional beauty instruments', { size: 9, grey: 0.75 });
    doc.text(555, 38, 'QUOTATION', { size: 14, bold: true, grey: 1, right: true });
    doc.text(555, 55, q.number, { size: 10, grey: 0.85, right: true });
    y = 95;
  };
  const room = (/** @type {number} */ h) => { if (y + h > 790) newPage(); };
  newPage();
  if (draft) { doc.text(40, y, 'DRAFT - not an offer until sent by Splendid Beauty', { size: 11, bold: true, grey: 0.35 }); y += 20; }

  const date = (/** @type {string} */ s) => new Date(s).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
  doc.text(40, y, 'Prepared for', { size: 8, grey: 0.45 });
  doc.text(380, y, 'Date', { size: 8, grey: 0.45 });
  doc.text(480, y, 'Valid until', { size: 8, grey: 0.45 });
  y += 14;
  doc.text(40, y, q.customer.name, { size: 11, bold: true });
  doc.text(380, y, date(q.created_at));
  doc.text(480, y, date(q.valid_until));
  y += 14;
  for (const s of [q.customer.contact_name, q.customer.email, q.customer.country].filter(Boolean)) { doc.text(40, y, s, { size: 9, grey: 0.3 }); y += 12; }

  y += 14;
  const head = () => {
    doc.rule(40, 555, y, 0); y += 13;
    doc.text(100, y, 'Item', { size: 8, bold: true });
    doc.text(395, y, 'Qty', { size: 8, bold: true, right: true });
    doc.text(470, y, 'Unit price', { size: 8, bold: true, right: true });
    doc.text(555, y, 'Amount', { size: 8, bold: true, right: true });
    y += 6; doc.rule(40, 555, y); y += 8;
  };
  head();
  for (const l of q.lines) {
    const title = wrap(l.description, 10, 250), spec = wrap([l.sku, l.specification].filter(Boolean).join(' - '), 8, 250);
    const h = Math.max(54, title.length * 13 + spec.length * 11 + 12);
    if (y + h > 790) { newPage(); head(); }
    const picture = cache.get(l.image_path ?? '');
    if (picture) doc.image(picture, 40, y, 48);
    let t = y + 10;
    for (const s of title) { doc.text(100, t, s); t += 13; }
    for (const s of spec) { doc.text(100, t, s, { size: 8, grey: 0.4 }); t += 11; }
    doc.text(395, y + 10, String(l.quantity), { right: true });
    doc.text(470, y + 10, money(l.unit_minor), { right: true });
    doc.text(555, y + 10, money(l.unit_minor === null ? null : l.unit_minor * l.quantity), { right: true });
    y += h; doc.rule(40, 555, y); y += 8;
  }

  room(110);
  const subtotal = q.total_minor + q.discount_minor;
  const total = (/** @type {string} */ label, /** @type {string} */ value, bold = false) => { y += 15; doc.text(470, y, label, { right: true, bold }); doc.text(555, y, value, { right: true, bold }); };
  if (q.discount_minor) { total('Subtotal', money(subtotal)); total('Discount', '-' + money(q.discount_minor)); }
  total('Total', money(q.total_minor), true);
  const advance = Math.round(q.total_minor / 2);
  total('50% advance to start', money(advance));
  total('50% balance at shipment', money(q.total_minor - advance));

  y += 30;
  const terms = [
    'Payment: 50% in advance and the balance of 50% at shipment.',
    'Timelines: samples are prepared within 2 to 3 weeks; bulk manufacturing takes 4 to 6 weeks from receipt of the advance and approval of the specification.',
    `Delivery: free worldwide shipping is included in the prices. ${q.country === 'GB' ? 'UK delivery is usually ' + POLICY.deliveryUk + ' after dispatch.' : 'International delivery is usually ' + POLICY.deliveryInternational + ' for eligible orders. ' + POLICY.duties}`,
    'Warranty: your legal rights apply. Any manufacturer warranty is confirmed in writing with your order.',
    ...(q.notes ? ['Notes: ' + q.notes] : [])
  ];
  for (const t of terms) for (const [i, s] of wrap(t, 9, 515).entries()) { room(14); doc.text(40, y, s, { size: 9, grey: 0.2 }); y += i === wrap(t, 9, 515).length - 1 ? 17 : 12; }
  room(30);
  doc.rule(40, 555, y + 4, 0);
  doc.text(40, y + 20, 'Splendid Beauty - sales@splendidbeauty.co.uk - splendidbeauty.co.uk - WhatsApp +44 7946 633362', { size: 8, grey: 0.4 });
  return doc.bytes();
}
