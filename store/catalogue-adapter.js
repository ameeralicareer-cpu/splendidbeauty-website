/* Preview 04 catalogue adapter (read only).
   Replaces the static demonstration list with products the catalogue backend publishes,
   keeping the approved layout, typography, colours and original photographs untouched.
   Unpublished products are never shown: nothing is taken from the static list.
   Prices and availability are filled in afterwards by store.js from the country market. */
(function () {
  'use strict';
  var CAT = { cutting: 'Scissors', thinning: 'Scissors', set: 'Sets & kits', kit: 'Sets & kits', razor: 'Razors' };
  var done, fail;
  window.SBCatalogueReady = new Promise(function (a, b) { done = a; fail = b; });

  function get(path) {
    return fetch('/api/v1/' + path).then(function (r) { if (!r.ok) throw new Error('catalogue_' + r.status); return r.json(); });
  }
  function inches(s) {
    if (!s || s.min_inches == null) return 'Size as listed';
    var a = +s.min_inches, b = +s.max_inches;
    return (a === b ? a : a + '–' + b) + ' in';
  }
  var KIND = { cutting: 'Cutting scissors', thinning: 'Thinning scissors', set: 'Scissor set', kit: 'Grooming kit', razor: 'Razor' };
  function shape(item) {
    var name = item.title || item.code;
    if (/ Line$/.test(item.series || '') && name.toLowerCase().indexOf(item.series.toLowerCase()) < 0) name = item.series + ' ' + name;
    var steel = item.steel && item.steel.listed && item.steel.listed.length ? item.steel.listed.join(' / ') : 'As listed';
    return {
      id: item.code, name: name, cat: CAT[item.kind] || 'Scissors', kind: item.kind,
      size: inches(item.size_listed), finish: steel + ' · ' + (KIND[item.kind] || 'Instrument'),
      variants: [['As listed', null]], stock: false,
      img: String(item.image || '').split('/').pop(), fromCatalogue: true
    };
  }
  function pages(country, offset, acc) {
    return get('storefront/search?country=' + encodeURIComponent(country) + '&limit=48&offset=' + offset).then(function (d) {
      acc = acc.concat(d.items || []);
      return d.has_more ? pages(country, offset + 48, acc) : acc;
    });
  }
  var STYLE = '.sb-state{grid-column:1/-1;padding:46px 24px;border:1px solid var(--line);text-align:center;color:var(--muted)}.sb-state h3{font-family:Georgia,"Times New Roman",serif;font-weight:400;font-size:24px;color:var(--ivory);margin:0 0 10px}.sb-state p{margin:0 auto 18px;max-width:46ch;line-height:1.6}.sb-state .btn{display:inline-block}.sb-skel{min-height:260px;background:linear-gradient(100deg,#ffffff08 30%,#ffffff12 50%,#ffffff08 70%);background-size:200% 100%;animation:sbsk 1.6s linear infinite}@keyframes sbsk{to{background-position:-200% 0}}@media (prefers-reduced-motion:reduce){.sb-skel{animation:none}}';
  function box(html) { var g = document.getElementById('products'); if (g) g.innerHTML = html; }
  function style() { if (document.getElementById('sbCatStyle')) return; var t = document.createElement('style'); t.id = 'sbCatStyle'; t.textContent = STYLE; document.head.appendChild(t); }
  function loading() {
    style(); var c = document.getElementById('resultCount'); if (c) c.textContent = 'Loading the collection…';
    box('<div class="sb-skel" aria-hidden="true"></div><div class="sb-skel" aria-hidden="true"></div><div class="sb-skel" aria-hidden="true"></div>');
  }
  function unavailable() {
    style(); var c = document.getElementById('resultCount'); if (c) c.textContent = '';
    box('<div class="sb-state" role="status"><h3>The collection is temporarily unavailable.</h3><p>We could not reach the catalogue just now. Please try again in a moment, or browse the full catalogue below.</p><button class="btn ghost mini" type="button" id="sbRetry">Try again</button></div>');
    var r = document.getElementById('sbRetry'); if (r) r.onclick = function () { location.reload(); };
  }
  function empty() {
    style(); var c = document.getElementById('resultCount'); if (c) c.textContent = '';
    box('<div class="sb-state" role="status"><h3>New instruments are being added.</h3><p>The collection is being prepared for this country. For the current range, please send a trade enquiry.</p></div>');
  }
  /* Display clean-ups after each render: no "From" before a price that is not shown; products without a price are on enquiry, not "out of stock". */
  function tidy() {
    var g = document.getElementById('products'); if (!g) return;
    g.querySelectorAll('.price').forEach(function (n) { if (/^From Price on enquiry/.test(n.textContent)) n.textContent = 'Price on enquiry'; });
    g.querySelectorAll('.status.out').forEach(function (n) { var card = n.closest('.product'), pr = card && card.querySelector('.price'); if (pr && /on enquiry/.test(pr.textContent)) n.textContent = 'Available on enquiry · trade and retail'; });
  }
  function start() {
    if (typeof products === 'undefined') return done([]);
    var inner = window.render;
    if (typeof inner === 'function') window.render = function () { if (document.querySelector('#products .sb-state,#products .sb-skel')) return; var r = inner.apply(this, arguments); tidy(); return r; };
    loading();
    var country = 'GB';
    try { var v = JSON.parse(localStorage.getItem('sb_stage_country') || '"GB"'); if (/^[A-Z]{2}$/.test(v)) country = v; } catch (e) { /* storage unavailable: GB */ }
    pages(country, 0, []).then(function (items) {
      products.splice(0, products.length);
      items.map(shape).forEach(function (p) { products.push(p); });
      window.SB_CATALOGUE = { country: country, count: products.length };
      if (!products.length) { empty(); return done(items); }
      box(''); window.render ? window.render() : null;
      done(items);
    }).catch(function (e) {
      /* Backend not reachable: show nothing rather than unapproved static data. */
      products.splice(0, products.length);
      unavailable();
      fail(e);
    });
  }
  /* Comparison reads the catalogue's own rows (listed wording is labelled as such). */
  function wireCompare() {
    window.openCompare = function () {
      var codes = compare.slice(0, 3);
      mode = 'compare';
      if (!codes.length) return show('Compare instruments', '<p>Select products using the Compare button on each product.</p>');
      get('storefront/compare?country=' + encodeURIComponent(window.SB_CATALOGUE ? window.SB_CATALOGUE.country : 'GB') + '&code=' + encodeURIComponent(codes.join(','))).then(function (d) {
        var esc = function (s) { return String(s == null ? '' : s).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); };
        var rows = (d.rows || []).filter(function (r) { return r.values.some(function (v) { return v != null; }); });
        show('Compare instruments', '<table class="compare-table"><thead><tr><th>Specification</th>' + (d.products || []).map(function (c) { return '<th>' + esc(c.code) + (c.title ? '<br><small>' + esc(c.title) + '</small>' : '') + '</th>'; }).join('') + '</tr></thead><tbody>' +
          rows.map(function (r) { return '<tr><th>' + esc(r.label) + '</th>' + r.values.map(function (v) { return '<td>' + esc(v == null ? '—' : v) + '</td>'; }).join('') + '</tr>'; }).join('') +
          '</tbody></table><p class="notice">Choose up to three products. Only existing listed specifications are shown.</p>');
      }).catch(function () { show('Compare instruments', '<p>Comparison is not available at the moment.</p>'); });
    };
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', function () { start(); wireCompare(); });
  else { start(); wireCompare(); }
})();
