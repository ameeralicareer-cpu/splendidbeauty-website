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
  function shape(item) {
    var name = item.title || item.code;
    if (item.series && name.toLowerCase().indexOf(item.series.toLowerCase()) < 0) name = item.series + ' ' + name;
    var steel = item.steel && item.steel.listed && item.steel.listed.length ? item.steel.listed.join(' / ') : 'As listed';
    return {
      id: item.code, name: name, cat: CAT[item.kind] || 'Scissors', kind: item.kind,
      size: inches(item.size_listed), finish: steel,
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
  function start() {
    if (typeof products === 'undefined') return done([]);
    var country = 'GB';
    try { var v = JSON.parse(localStorage.getItem('sb_stage_country') || '"GB"'); if (/^[A-Z]{2}$/.test(v)) country = v; } catch (e) { /* storage unavailable: GB */ }
    pages(country, 0, []).then(function (items) {
      products.splice(0, products.length);
      items.map(shape).forEach(function (p) { products.push(p); });
      window.SB_CATALOGUE = { country: country, count: products.length };
      done(items);
    }).catch(function (e) {
      /* Backend not reachable: show nothing rather than unapproved static data. */
      products.splice(0, products.length);
      if (typeof render === 'function') try { render(); } catch (x) { /* page not ready */ }
      var c = document.getElementById('resultCount'); if (c) c.textContent = 'The catalogue is not available at the moment.';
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
        show('Compare instruments', '<table class="compare-table"><thead><tr><th>Specification</th>' + codes.map(function (c) { return '<th>' + esc(c) + '</th>'; }).join('') + '</tr></thead><tbody>' +
          rows.map(function (r) { return '<tr><th>' + esc(r.label) + '</th>' + r.values.map(function (v) { return '<td>' + esc(v == null ? '—' : v) + '</td>'; }).join('') + '</tr>'; }).join('') +
          '</tbody></table><p class="notice">Choose up to three products. Only existing listed specifications are shown.</p>');
      }).catch(function () { show('Compare instruments', '<p>Comparison is not available at the moment.</p>'); });
    };
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', function () { start(); wireCompare(); });
  else { start(); wireCompare(); }
})();
