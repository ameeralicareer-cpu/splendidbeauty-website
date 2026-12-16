import test from 'node:test';
import assert from 'node:assert/strict';
import { buildFeed, parseFeed, parseCsv } from '../tools/merchant-feed.mjs';

const item = (id, price, availability) => `<item>
<g:id>${id}</g:id>
<g:item_group_id>${id.split('-').slice(0, 3).join('-')}</g:item_group_id>
<title>T ${id}</title>
<link>https://example.test/p/${id}</link>
<g:image_link>https://example.test/i/${id}.jpg</g:image_link>
<g:availability>${availability}</g:availability>
<g:price>${price}</g:price>
</item>`;
const live = parseFeed(`<channel>${item('SB-RZ-001-Stainless', '9.99 GBP', 'in_stock')}\n${item('SB-DS-001-Stainless', '14.99 GBP', 'out_of_stock')}\n</channel>`);
const catalogue = parseCsv('product_code,sku\nSB-RZ-001,SB-RZ-001-Shavette\nSB-DS-001,SB-DS-001-Stainless\nSB-NEW-001,SB-NEW-001-Stainless\n');
const idMap = { razor_ids: { 'SB-RZ-001-Shavette': 'SB-RZ-001-Stainless' } };

test('existing item ids are preserved through the map and nothing else changes by default', () => {
  const { xml, report } = buildFeed({ catalogue, idMap, live });
  assert.equal(report.generated, 2);
  assert.equal(report.id_preserved_through_map, 1);
  assert.ok(xml.includes('<g:id>SB-RZ-001-Stainless</g:id>') && !xml.includes('Shavette'));
  assert.equal(report.price_changed.length + report.availability_changed.length, 0);
});

test('a variant with no live listing is reported, never invented', () => {
  const { xml, report } = buildFeed({ catalogue, idMap, live });
  assert.deepEqual(report.not_generated.map((x) => x.sku), ['SB-NEW-001-Stainless']);
  assert.ok(!xml.includes('SB-NEW-001'));
});

test('supplied prices and stock change only price and availability, and are reported', () => {
  const { xml, report } = buildFeed({ catalogue, idMap, live, prices: new Map([['SB-DS-001-Stainless', 1799]]), stock: new Map([['SB-DS-001-Stainless', 'in_stock']]) });
  assert.deepEqual(report.price_changed, [{ id: 'SB-DS-001-Stainless', from: '14.99 GBP', to: '17.99 GBP' }]);
  assert.equal(report.availability_changed.length, 1);
  assert.ok(xml.includes('<g:price>17.99 GBP</g:price>'));
  assert.ok(xml.includes('<title>T SB-DS-001-Stainless</title>'));
});

test('invalid availability is flagged', () => {
  const { report } = buildFeed({ catalogue, idMap, live, stock: new Map([['SB-DS-001-Stainless', 'maybe']]) });
  assert.equal(report.problems.length, 1);
});

test('csv parser handles quotes and commas', () => {
  assert.deepEqual(parseCsv('a,b\n"x, y","say ""hi"""\n'), [{ a: 'x, y', b: 'say "hi"' }]);
});
