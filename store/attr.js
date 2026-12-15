/* Consent-aware campaign and referral attribution for the staging site.
   Nothing is stored until the visitor accepts. Declining stores nothing and shows no further prompt.
   What is kept: where the visitor came from (campaign tags, referral code, landing page, referring host), first visit only, for 30 days.
   Click identifiers, IP addresses and page-by-page histories are never stored. Prices are never affected. */
(function () {
  'use strict';
  var CONSENT = 'sb_cookie_consent', ATTR = 'sb_stage_attr', REF = 'sb_stage_ref', DAYS = 30 * 86400000;
  function read(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }
  function write(k, v) { try { localStorage.setItem(k, v); } catch (e) {} }
  function clear(k) { try { localStorage.removeItem(k); } catch (e) {} }
  var q = new URLSearchParams(location.search);
  function clean(s, n) { return String(s || '').replace(/[^\w\-. +]/g, '').slice(0, n); }
  function capture() {
    var ref = (q.get('ref') || '').toUpperCase();
    if (/^[A-Z0-9]{3,20}$/.test(ref)) write(REF, JSON.stringify({ code: ref, at: Date.now() }));
    var existing = null; try { existing = JSON.parse(read(ATTR) || 'null'); } catch (e) {}
    if (existing && Date.now() - existing.at < DAYS) return; // first touch wins
    var a = { source: clean(q.get('utm_source'), 60), medium: clean(q.get('utm_medium'), 60), campaign: clean(q.get('utm_campaign'), 80), content: clean(q.get('utm_content'), 80), term: clean(q.get('utm_term'), 80) };
    var host = ''; try { host = document.referrer ? new URL(document.referrer).hostname : ''; } catch (e) {}
    if (host && host !== location.hostname) a.referrer_host = host.slice(0, 100);
    if (!a.source && !a.campaign && !a.referrer_host) return;
    a.landing_path = location.pathname.slice(0, 200);
    write(ATTR, JSON.stringify({ at: Date.now(), v: a }));
  }
  function forget() { clear(ATTR); clear(REF); }
  window.SBAttr = {
    granted: function () { return read(CONSENT) === 'granted'; },
    get: function () { // only ever returned with consent
      if (read(CONSENT) !== 'granted') return undefined;
      try { var o = JSON.parse(read(ATTR) || 'null'); if (o && Date.now() - o.at < DAYS) { var out = {}; Object.keys(o.v).forEach(function (k) { if (o.v[k]) out[k] = o.v[k]; }); return Object.keys(out).length ? out : undefined; } } catch (e) {}
      return undefined;
    },
    referral: function () { if (read(CONSENT) !== 'granted') return ''; try { var r = JSON.parse(read(REF) || 'null'); return r && Date.now() - r.at < DAYS ? r.code : ''; } catch (e) { return ''; } },
    decide: function (yes) { write(CONSENT, yes ? 'granted' : 'denied'); if (yes) capture(); else forget(); }
  };
  var state = read(CONSENT);
  if (state === 'granted') { capture(); return; }
  if (state === 'denied') { forget(); return; }
  function banner() {
    var css = document.createElement('style');
    css.textContent = '#sbAttr{position:fixed;left:12px;right:12px;bottom:12px;z-index:99998;max-width:760px;margin:0 auto;background:#0f0f10;color:#eee;border:1px solid #d6b77c66;padding:10px 14px;font:13px/1.5 system-ui,sans-serif;display:flex;gap:8px 16px;align-items:center;flex-wrap:wrap}#sbAttr p{margin:0;flex:1 1 320px}#sbAttr a{color:#d6b77c}#sbAttr .b{display:flex;gap:10px;flex:0 0 auto}#sbAttr button{min-height:44px;padding:0 18px;font:inherit;cursor:pointer;border:1px solid #d6b77c;background:transparent;color:#eee}#sbAttr button.y{background:#d6b77c;color:#111}#sbAttr button:focus-visible{outline:2px solid #fff;outline-offset:2px}';
    document.head.appendChild(css);
    var d = document.createElement('div'); d.id = 'sbAttr'; d.setAttribute('role', 'region'); d.setAttribute('aria-label', 'Measurement choice');
    d.innerHTML = '<p>May we remember which campaign or referral link brought you here? It is used only to see what works; on this test site nothing is sent to advertising or analytics services. Decline stores nothing. <a style="text-decoration:underline" href="/privacy">Privacy policy</a>.</p><div class="b"><button class="y" type="button">Accept</button><button class="n" type="button">Decline</button></div>';
    d.querySelector('.y').addEventListener('click', function () { window.SBAttr.decide(true); d.remove(); });
    d.querySelector('.n').addEventListener('click', function () { window.SBAttr.decide(false); d.remove(); });
    document.body.appendChild(d);
  }
  if (document.body) banner(); else document.addEventListener('DOMContentLoaded', banner);
})();
