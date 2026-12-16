// Builds a Merchant Centre feed locally and compares it, read-only, with the current live feed file.
// Never writes to the live feed or to Merchant Centre. Run: node tools/merchant-feed.mjs [--live f] [--catalogue f] [--map f] [--prices f] [--stock f] [--out dir]
//  - Item ids are preserved: a catalogue SKU is looked up through the id map first, so the 36 razor ids ending -Stainless keep their id.
//  - A listing that already exists keeps its live title, description, link and images; only price and availability can change, and only when supplied.
//  - A variant with no existing listing is NOT generated: it needs an approved title, description and price first. It is reported instead.
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

export function parseCsv(text) {
  const rows = []; let row = [], cell = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) { if (c === '"' && text[i + 1] === '"') { cell += '"'; i++; } else if (c === '"') q = false; else cell += c; }
    else if (c === '"') q = true;
    else if (c === ',') { row.push(cell); cell = ''; }
    else if (c === '\n' || c === '\r') { if (c === '\r' && text[i + 1] === '\n') i++; row.push(cell); cell = ''; if (row.some((x) => x !== '')) rows.push(row); row = []; }
    else cell += c;
  }
  if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
  const [head, ...rest] = rows;
  return rest.map((r) => Object.fromEntries(head.map((h, i) => [h, r[i] ?? ''])));
}

export function parseFeed(xml) {
  const items = [];
  for (const m of xml.matchAll(/<item>\n?([\s\S]*?)<\/item>/g)) {
    const raw = m[1], get = (t) => raw.match(new RegExp(`<${t}>([\\s\\S]*?)</${t}>`))?.[1];
    items.push({ id: get('g:id'), group: get('g:item_group_id'), price: get('g:price'), availability: get('g:availability'), link: get('link'), image: get('g:image_link'), raw });
  }
  return items;
}

const gbp = (minor) => `${(minor / 100).toFixed(2)} GBP`;

export function buildFeed({ catalogue, idMap, live, prices = new Map(), stock = new Map() }) {
  const liveById = new Map(live.map((i) => [i.id, i]));
  const mapped = idMap?.razor_ids ?? {};
  const out = [], report = { generated: 0, id_preserved_through_map: 0, price_changed: [], availability_changed: [], not_generated: [], problems: [] };
  const seen = new Set();
  for (const v of catalogue) {
    const id = mapped[v.sku] ?? v.sku, item = liveById.get(id);
    if (!item) { report.not_generated.push({ sku: v.sku, reason: 'no existing live listing; needs an approved title, description and price' }); continue; }
    if (seen.has(id)) { report.problems.push(`duplicate id ${id}`); continue; }
    seen.add(id);
    let raw = item.raw;
    const p = prices.get(v.sku);
    if (p !== undefined) { const np = gbp(p); if (np !== item.price) { report.price_changed.push({ id, from: item.price, to: np }); raw = raw.replace(/<g:price>.*?<\/g:price>/, `<g:price>${np}</g:price>`); } }
    const a = stock.get(v.sku);
    if (a !== undefined) {
      if (!['in_stock', 'out_of_stock', 'preorder'].includes(a)) report.problems.push(`bad availability for ${id}`);
      else if (a !== item.availability) { report.availability_changed.push({ id, from: item.availability, to: a }); raw = raw.replace(/<g:availability>.*?<\/g:availability>/, `<g:availability>${a}</g:availability>`); }
    }
    if (mapped[v.sku]) report.id_preserved_through_map++;
    out.push(`<item>\n${raw}</item>`); report.generated++;
  }
  report.live_items_without_catalogue_variant = live.filter((i) => !seen.has(i.id)).map((i) => i.id);
  for (const i of out.map((x) => parseFeed(x)[0])) {
    if (!/^\d+\.\d{2} GBP$/.test(i.price ?? '')) report.problems.push(`bad price on ${i.id}`);
    if (!i.link || !i.image || !i.group) report.problems.push(`missing link, image or group on ${i.id}`);
  }
  return { xml: `<?xml version="1.0" encoding="UTF-8"?>\n<rss xmlns:g="http://base.google.com/ns/1.0" version="2.0"><channel><title>Splendid Beauty</title><link>https://splendidbeauty.co.uk/</link><description>Splendid Beauty product feed</description>\n${out.join('\n')}\n</channel></rss>\n`, report };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const arg = (n, d) => { const i = process.argv.indexOf('--' + n); return i > 0 ? process.argv[i + 1] : d; };
  const here = fileURLToPath(new URL('..', import.meta.url));
  const live = parseFeed(readFileSync(arg('live', here + '../google-merchant.xml'), 'utf8'));
  const catalogue = parseCsv(readFileSync(arg('catalogue', here + 'catalogue/import-catalogue.csv'), 'utf8'));
  const idMap = JSON.parse(readFileSync(arg('map', here + 'seo/merchant-id-map.json'), 'utf8'));
  const prices = arg('prices') ? new Map(parseCsv(readFileSync(arg('prices'), 'utf8')).map((r) => [r.sku, Math.round(Number(r.amount) * 100)])) : undefined;
  const stock = arg('stock') ? new Map(Object.entries(JSON.parse(readFileSync(arg('stock'), 'utf8')))) : undefined;
  const { xml, report } = buildFeed({ catalogue, idMap, live, prices, stock });
  const out = arg('out', '/tmp/merchant-feed'); mkdirSync(out, { recursive: true });
  writeFileSync(out + '/google-merchant.generated.xml', xml); writeFileSync(out + '/report.json', JSON.stringify(report, null, 1));
  console.log(JSON.stringify({ live_items: live.length, catalogue_variants: catalogue.length, generated: report.generated, id_preserved_through_map: report.id_preserved_through_map, not_generated: report.not_generated.length, live_without_catalogue: report.live_items_without_catalogue_variant.length, price_changed: report.price_changed.length, availability_changed: report.availability_changed.length, problems: report.problems.length, out }));
  if (report.problems.length) { console.error(report.problems.join('\n')); process.exit(1); }
}
