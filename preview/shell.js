/* Shared behaviour for the Preview 04 pages: menu, bag count. No tracking. */
(function () {
  'use strict';
  var $ = function (s) { return document.querySelector(s); };
  var nav = $('#nav'), menu = $('#menu');
  function close() { if (!nav) return; nav.classList.remove('open'); if (menu) menu.setAttribute('aria-expanded', 'false'); document.querySelectorAll('.nav-group[open]').forEach(function (d) { d.open = false; }); }
  if (menu) menu.addEventListener('click', function () { var v = nav.classList.toggle('open'); menu.setAttribute('aria-expanded', String(v)); });
  document.querySelectorAll('.nav-group').forEach(function (d) { d.addEventListener('toggle', function () { if (d.open) document.querySelectorAll('.nav-group[open]').forEach(function (o) { if (o !== d) o.open = false; }); }); });
  document.addEventListener('keydown', function (e) { if (e.key === 'Escape') close(); });
  document.addEventListener('click', function (e) { if (!e.target.closest('.nav')) close(); });
  try { var bag = JSON.parse(localStorage.getItem('sb_stage_bag') || '[]'); var n = bag.reduce(function (a, x) { return a + (x.qty || 0); }, 0); var c = $('#ccount'); if (c) c.textContent = n; } catch (e) { /* storage unavailable */ }
})();
