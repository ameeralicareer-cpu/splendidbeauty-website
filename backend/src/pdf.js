// A small PDF writer for branded quotations: Helvetica text, rules and JPEG photographs. No dependencies.

// Helvetica widths (per 1000) for characters 32 to 126; bold is close enough to scale by 1.06.
const W = [278,278,355,556,556,889,667,191,333,333,389,584,278,333,278,278,556,556,556,556,556,556,556,556,556,556,278,278,584,584,584,556,1015,667,667,722,722,667,611,778,722,278,500,667,556,833,722,778,667,778,722,667,611,722,667,944,667,667,611,278,278,278,469,556,333,556,556,500,556,556,278,556,556,222,222,500,222,833,556,556,556,556,333,500,278,556,500,722,500,500,500,334,260,334,584];

const clean = (/** @type {unknown} */ s) => String(s ?? '').replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/[–—]/g, '-').replace(/\s+/g, ' ').replace(/[^\x20-\x7E\xA1-\xFF]/g, '?');
const escape = (/** @type {string} */ s) => s.replace(/[\\()]/g, '\\$&');
export const width = (/** @type {string} */ s, /** @type {number} */ size, bold = false) =>
  [...clean(s)].reduce((n, c) => n + (W[c.charCodeAt(0) - 32] ?? 556), 0) * size / 1000 * (bold ? 1.06 : 1);

/** @param {string} text @param {number} size @param {number} max */
export function wrap(text, size, max) {
  const lines = [];
  let line = '';
  for (let word of clean(text).split(' ').filter(Boolean)) {
    while (width(word, size) > max) {            // a very long word is cut rather than overflowing
      let n = word.length - 1;
      while (n > 1 && width(word.slice(0, n), size) > max) n--;
      if (line) { lines.push(line); line = ''; }
      lines.push(word.slice(0, n)); word = word.slice(n);
    }
    const next = line ? line + ' ' + word : word;
    if (width(next, size) > max) { lines.push(line); line = word; } else line = next;
  }
  if (line) lines.push(line);
  return lines;
}

/** Size and colour channels of a JPEG, or null if it is not one we can embed. @param {Uint8Array} b */
export function jpegInfo(b) {
  if (b[0] !== 0xff || b[1] !== 0xd8) return null;
  let i = 2;
  while (i + 9 < b.length) {
    if (b[i] !== 0xff) return null;
    const marker = b[i + 1];
    if (marker === 0xff) { i++; continue; }
    if (marker >= 0xc0 && marker <= 0xc3) {
      const channels = b[i + 9];
      return channels === 1 || channels === 3 ? { height: (b[i + 5] << 8) | b[i + 6], width: (b[i + 7] << 8) | b[i + 8], channels } : null;
    }
    i += 2 + ((b[i + 2] << 8) | b[i + 3]);
  }
  return null;
}

const pipe = async (/** @type {Uint8Array} */ bytes, /** @type {any} */ stream) => new Uint8Array(await new Response(new Blob([/** @type {BlobPart} */ (bytes)]).stream().pipeThrough(stream)).arrayBuffer());

/** Decodes an 8-bit, non-interlaced PNG to flattened RGB (transparency is placed on white), or null.
 *  @param {Uint8Array} b @returns {Promise<{width: number, height: number, rgb: Uint8Array} | null>} */
export async function decodePng(b) {
  const sig = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  if (b.length < 33 || !sig.every((x, i) => b[i] === x)) return null;
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
  let width = 0, height = 0, depth = 0, type = -1, interlace = 0, i = 8;
  /** @type {Uint8Array[]} */ const idat = [];
  /** @type {Uint8Array|null} */ let palette = null, trns = null;
  while (i + 12 <= b.length) {
    const len = dv.getUint32(i), name = String.fromCharCode(b[i + 4], b[i + 5], b[i + 6], b[i + 7]), data = b.subarray(i + 8, i + 8 + len);
    if (name === 'IHDR') { width = dv.getUint32(i + 8); height = dv.getUint32(i + 12); depth = b[i + 16]; type = b[i + 17]; interlace = b[i + 20]; }
    else if (name === 'PLTE') palette = data;
    else if (name === 'tRNS') trns = data;
    else if (name === 'IDAT') idat.push(data);
    else if (name === 'IEND') break;
    i += 12 + len;
  }
  const channels = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 }[/** @type {0|2|3|4|6} */ (type)];
  if (!channels || depth !== 8 || interlace !== 0 || !width || !height || width * height > 16_000_000 || !idat.length || (type === 3 && !palette)) return null;
  const joined = new Uint8Array(idat.reduce((n, c) => n + c.length, 0));
  idat.reduce((at, c) => (joined.set(c, at), at + c.length), 0);
  const raw = await pipe(joined, new DecompressionStream('deflate'));
  const stride = width * channels;
  if (raw.length < (stride + 1) * height) return null;
  const px = new Uint8Array(stride * height);
  for (let y = 0; y < height; y++) {
    const f = raw[y * (stride + 1)], line = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1));
    for (let x = 0; x < stride; x++) {
      const a = x >= channels ? px[y * stride + x - channels] : 0, up = y ? px[(y - 1) * stride + x] : 0, c = x >= channels && y ? px[(y - 1) * stride + x - channels] : 0;
      let v = line[x];
      if (f === 1) v += a; else if (f === 2) v += up; else if (f === 3) v += (a + up) >> 1;
      else if (f === 4) { const p = a + up - c, pa = Math.abs(p - a), pb = Math.abs(p - up), pc = Math.abs(p - c); v += pa <= pb && pa <= pc ? a : pb <= pc ? up : c; }
      else if (f !== 0) return null;
      px[y * stride + x] = v & 255;
    }
  }
  const rgb = new Uint8Array(width * height * 3);
  const over = (/** @type {number} */ c, /** @type {number} */ a) => Math.round((c * a + 255 * (255 - a)) / 255);
  for (let n = 0; n < width * height; n++) {
    let r, g, bl, al = 255;
    if (type === 0) { r = g = bl = px[n]; if (trns && trns.length >= 2 && px[n] === trns[1]) al = 0; }
    else if (type === 2) { r = px[n * 3]; g = px[n * 3 + 1]; bl = px[n * 3 + 2]; }
    else if (type === 3) { const k = px[n]; r = palette?.[k * 3] ?? 0; g = palette?.[k * 3 + 1] ?? 0; bl = palette?.[k * 3 + 2] ?? 0; al = trns?.[k] ?? 255; }
    else if (type === 4) { r = g = bl = px[n * 2]; al = px[n * 2 + 1]; }
    else { r = px[n * 4]; g = px[n * 4 + 1]; bl = px[n * 4 + 2]; al = px[n * 4 + 3]; }
    rgb[n * 3] = over(r, al); rgb[n * 3 + 1] = over(g, al); rgb[n * 3 + 2] = over(bl, al);
  }
  return { width, height, rgb };
}

export function pdfDocument() {
  /** @type {{ops: string[], images: Set<string>}[]} */
  const pages = [];
  /** @type {{name: string, bytes: Uint8Array, info: {width: number, height: number, channels: number}, flate?: boolean}[]} */
  const images = [];
  const page = () => pages[pages.length - 1];
  const api = {
    addPage() { pages.push({ ops: [], images: new Set() }); },
    get pageCount() { return pages.length; },
    /** y is measured from the top of an A4 page.
     *  @param {number} x @param {number} y @param {string} s @param {{size?: number, bold?: boolean, grey?: number, right?: boolean}} [o] */
    text(x, y, s, o = {}) {
      const size = o.size ?? 10, at = o.right ? x - width(s, size, o.bold) : x;
      page().ops.push(`BT ${o.grey ?? 0} g /${o.bold ? 'F2' : 'F1'} ${size} Tf ${at.toFixed(2)} ${(842 - y).toFixed(2)} Td (${escape(clean(s))}) Tj ET`);
    },
    /** @param {number} x1 @param {number} x2 @param {number} y */
    rule(x1, x2, y, grey = 0.8) { page().ops.push(`${grey} G 0.7 w ${x1} ${842 - y} m ${x2} ${842 - y} l S`); },
    /** @param {number} x @param {number} y @param {number} w @param {number} h */
    box(x, y, w, h, grey = 0) { page().ops.push(`${grey} g ${x} ${842 - y - h} ${w} ${h} re f`); },
    /** @param {Uint8Array} bytes */
    jpeg(bytes) {
      const info = jpegInfo(bytes);
      if (!info) return null;
      const name = 'Im' + (images.length + 1);
      images.push({ name, bytes, info });
      return name;
    },
    /** PNG pictures (any 8-bit colour type, with or without transparency). Null when it cannot be read.
     *  @param {Uint8Array} bytes */
    async png(bytes) {
      const d = await decodePng(bytes);
      if (!d) return null;
      const name = 'Im' + (images.length + 1);
      images.push({ name, bytes: await pipe(d.rgb, new CompressionStream('deflate')), info: { width: d.width, height: d.height, channels: 3 }, flate: true });
      return name;
    },
    /** Fits the picture inside a square. @param {string} name @param {number} x @param {number} y @param {number} side */
    image(name, x, y, side) {
      const im = images.find((i) => i.name === name);
      if (!im) return;
      const k = side / Math.max(im.info.width, im.info.height), w = im.info.width * k, h = im.info.height * k;
      page().images.add(name);
      page().ops.push(`q ${w.toFixed(2)} 0 0 ${h.toFixed(2)} ${(x + (side - w) / 2).toFixed(2)} ${(842 - y - h - (side - h) / 2).toFixed(2)} cm /${name} Do Q`);
    },
    /** @returns {Uint8Array} */
    bytes() {
      const enc = (/** @type {string} */ s) => Uint8Array.from(s, (c) => c.charCodeAt(0) & 255);
      /** @type {Uint8Array[]} */
      const parts = [enc('%PDF-1.4\n%\xE2\xE3\xCF\xD3\n')];
      /** @type {number[]} */
      const offsets = [];
      let length = parts[0].length;
      const push = (/** @type {Uint8Array} */ b) => { parts.push(b); length += b.length; };
      const object = (/** @type {number} */ n, /** @type {string} */ dict, /** @type {Uint8Array|null} */ stream = null) => {
        offsets[n] = length;
        push(enc(`${n} 0 obj\n${dict}\n`));
        if (stream) { push(enc('stream\n')); push(stream); push(enc('\nendstream\n')); }
        push(enc('endobj\n'));
      };
      const firstImage = 5, firstPage = firstImage + images.length;
      object(1, '<< /Type /Catalog /Pages 2 0 R >>');
      object(2, `<< /Type /Pages /Count ${pages.length} /Kids [${pages.map((_, i) => `${firstPage + i * 2} 0 R`).join(' ')}] >>`);
      object(3, '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>');
      object(4, '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>');
      images.forEach((im, i) => object(firstImage + i,
        `<< /Type /XObject /Subtype /Image /Width ${im.info.width} /Height ${im.info.height} /ColorSpace /${im.info.channels === 1 ? 'DeviceGray' : 'DeviceRGB'} /BitsPerComponent 8 /Filter /${im.flate ? 'FlateDecode' : 'DCTDecode'} /Length ${im.bytes.length} >>`, im.bytes));
      pages.forEach((p, i) => {
        const used = images.map((im, n) => (p.images.has(im.name) ? `/${im.name} ${firstImage + n} 0 R` : '')).join(' ');
        object(firstPage + i * 2, `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> /XObject << ${used} >> >> /Contents ${firstPage + i * 2 + 1} 0 R >>`);
        const content = enc(p.ops.join('\n'));
        object(firstPage + i * 2 + 1, `<< /Length ${content.length} >>`, content);
      });
      const count = firstPage + pages.length * 2, xref = length;
      push(enc(`xref\n0 ${count}\n0000000000 65535 f \n${Array.from({ length: count - 1 }, (_, i) => String(offsets[i + 1]).padStart(10, '0') + ' 00000 n \n').join('')}trailer\n<< /Size ${count} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`));
      const out = new Uint8Array(length);
      let at = 0;
      for (const part of parts) { out.set(part, at); at += part.length; }
      return out;
    }
  };
  return api;
}
