import test from 'node:test';
import assert from 'node:assert/strict';
import { canonicalFor, productLd, breadcrumbLd, organizationLd, sitemapXml, ldScript } from '../src/seo.js';

test('canonical addresses keep the existing extensionless URLs', () => {
  assert.equal(canonicalFor('/products/sb-ds-001.html?x=1'), 'https://splendidbeauty.co.uk/products/sb-ds-001');
  assert.equal(canonicalFor('/index.html'), 'https://splendidbeauty.co.uk/');
  assert.equal(canonicalFor('/'), 'https://splendidbeauty.co.uk/');
});
test('product data has no offer without an approved price and invents nothing', () => {
  const base = { code: 'SB-DS-001', title: 'Amber Duo', path: '/products/sb-ds-001', images: ['/images/products/SB-DS-001-1.jpg'] };
  const none = productLd({ ...base, variants: [{ sku: 'a', amount_minor: 1499, approved: false }] });
  assert.equal(none.offers, undefined);
  assert.equal(none.aggregateRating, undefined);
  const priced = productLd({ ...base, variants: [{ sku: 'a', amount_minor: 1499, approved: true, in_stock: false }] });
  assert.equal(priced.offers[0].price, '14.99');
  assert.match(priced.offers[0].availability, /OutOfStock/);
});
test('breadcrumb, organisation and script escaping', () => {
  assert.equal(breadcrumbLd([{ name: 'Shop', path: '/shop' }]).itemListElement[0].position, 1);
  assert.equal(organizationLd().name, 'Splendid Beauty');
  assert.ok(!ldScript({ a: '</script>' }).slice(40).includes('</script><'));
  assert.match(sitemapXml(['/a.html', '/a']), /<loc>https:\/\/splendidbeauty.co.uk\/a<\/loc>/);
});
