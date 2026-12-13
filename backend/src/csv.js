/** Minimal RFC 4180 reader. @param {string} text @returns {Record<string,string>[]} */
export function parseCsv(text) {
  const rows = [];
  let row = [], field = '', quoted = false;
  const s = text.replace(/^﻿/, '');
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (quoted) {
      if (c === '"' && s[i + 1] === '"') { field += '"'; i++; }
      else if (c === '"') quoted = false;
      else field += c;
    } else if (c === '"' && field === '') quoted = true;
    else if (c === ',') { row.push(field); field = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && s[i + 1] === '\n') i++;
      row.push(field); rows.push(row); row = []; field = '';
    } else field += c;
  }
  if (quoted) throw new Error('unclosed quote');
  if (field !== '' || row.length) { row.push(field); rows.push(row); }
  const [header, ...body] = rows.filter((r) => r.some((v) => v.trim() !== ''));
  if (!header) return [];
  const names = header.map((h) => h.trim().toLowerCase());
  return body.map((r) => Object.fromEntries(names.map((n, i) => [n, unguard((r[i] ?? '').trim())])));
}

// Spreadsheet programs run cells that start with these. Export prefixes a quote; import removes it.
const RISKY = /^[=+\-@\t\r]/;
/** @param {string} v */
const unguard = (v) => (v.startsWith("'") && RISKY.test(v.slice(1)) ? v.slice(1) : v);

/** @param {Record<string, any>[]} rows @param {string[]} columns @param {boolean} [plainNumbers] plain negative numbers such as -12.50 stay numbers (finance exports) */
export function toCsv(rows, columns, plainNumbers = false) {
  const cell = (/** @type {any} */ v) => {
    let s = v === null || v === undefined ? '' : String(v);
    if (RISKY.test(s) && !(plainNumbers && /^-\d+(\.\d+)?$/.test(s))) s = "'" + s;
    return /[",\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  };
  return [columns.join(','), ...rows.map((r) => columns.map((c) => cell(r[c])).join(','))].join('\r\n') + '\r\n';
}
