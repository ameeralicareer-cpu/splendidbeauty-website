import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { decodePng, pdfDocument } from '../src/pdf.js';

const file = (n) => new Uint8Array(readFileSync(new URL('./fixtures/' + n + '.png', import.meta.url)));

test('PNG pictures of every common colour type decode, with transparency placed on white', async () => {
  for (const n of ['png-rgb', 'png-rgba', 'png-l', 'png-la', 'png-p']) {
    const d = await decodePng(file(n));
    assert.ok(d, n);
    assert.equal(d.width, 7); assert.equal(d.height, 5); assert.equal(d.rgb.length, 7 * 5 * 3);
  }
  const rgb = await decodePng(file('png-rgb'));
  assert.deepEqual([...rgb.rgb.subarray(3, 6)], [30, 0, 0], 'pixel (1,0)');
  assert.deepEqual([...rgb.rgb.subarray((2 * 7 + 3) * 3, (2 * 7 + 3) * 3 + 3)], [90, 80, 54], 'pixel (3,2)');
  const rgba = await decodePng(file('png-rgba')); // pixel (0,0): alpha 0, so pure white
  assert.deepEqual([...rgba.rgb.subarray(0, 3)], [255, 255, 255]);
});

test('PNGs that cannot be embedded are refused, not corrupted', async () => {
  assert.equal(await decodePng(new Uint8Array([1, 2, 3])), null);
  const broken = file('png-rgb').slice(0, 60);
  assert.equal(await decodePng(broken).catch(() => null), null);
});

test('a PDF with a PNG picture is written and names the picture', async () => {
  const doc = pdfDocument(); doc.addPage();
  const name = await doc.png(file('png-rgba'));
  doc.image(name, 40, 100, 100);
  const text = Buffer.from(doc.bytes()).toString('latin1');
  assert.match(text, /\/Filter \/FlateDecode/);
  assert.match(text, /^%PDF-1\.4/);
});
