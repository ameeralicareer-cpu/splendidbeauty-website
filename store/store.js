/* Splendid Beauty staging shop: country prices, stock, bag and PayPal sandbox checkout.
   Loaded on preview sites only. Prices shown here come from the database; the total charged is
   calculated by the server again, and nothing the browser holds is trusted for money.
   If the backend is not connected, pages are left exactly as they were. */
(function () {
  'use strict';
  var BAG = 'sb_stage_bag', COUNTRY = 'sb_stage_country', ATTEMPT = 'sb_stage_attempt', ORDER = 'sb_stage_order';
  // A partner's referral link (?ref=CODE). It records who referred a sale and never changes a price.
  var REF = 'sb_stage_ref', ref = (new URLSearchParams(location.search).get('ref') || '').toUpperCase();
  var NAMES = { GB: 'United Kingdom', US: 'United States', DE: 'Germany', FR: 'France', IT: 'Italy', CA: 'Canada', AU: 'Australia' };
  var STATUS = { in_stock: 'In stock', preorder: 'Pre-order (about 20 working days)', out_of_stock: 'Out of stock', unconfirmed: 'Stock being confirmed: not available to order yet', enquire: 'Price on enquiry' };
  var ERRORS = {
    insufficient_stock: 'There is not enough stock for that quantity.', not_for_sale_in_country: 'One item cannot be ordered online in this country.',
    country_not_supported: 'We do not take online orders for that country yet.', bad_discount_code: 'That promotion code is not valid.',
    bad_email: 'Please check the email address.', bad_address: 'Please check the name and address.', bad_quantity: 'Choose a quantity from 1 to 10.',
    too_many_requests: 'Too many attempts. Please wait a few minutes.', payments_not_configured: 'Test payments are not set up yet.',
    checkout_not_configured: 'Test checkout is not set up yet.', payment_not_completed: 'Payment was not completed. You have not been charged.',
    unknown_item: 'One item is no longer available. Remove it and try again.'
  };
  var mem = {};
  function load(k, d) { try { var v = localStorage.getItem(k); return v ? JSON.parse(v) : d; } catch (e) { return k in mem ? mem[k] : d; } }
  function save(k, v) { mem[k] = v; try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} }
  if (/^[A-Z0-9]{3,20}$/.test(ref)) save(REF, { code: ref, at: Date.now() });
  function referral() { var r = load(REF, null); return r && Date.now() - r.at < 30 * 86400000 ? r.code : ''; }
  function readBag() { var b = load(BAG, []); return Array.isArray(b) ? b : []; }
  function qty(n) { return Math.max(1, Math.min(10, Math.floor(+n) || 1)); }
  function add(item) {
    var b = readBag(), f = b.filter(function (x) { return x.sku === item.sku; })[0];
    if (f) f.qty = qty(f.qty + item.qty); else b.push({ sku: item.sku, code: item.code, title: item.title, label: item.label, qty: qty(item.qty) });
    save(BAG, b.slice(0, 30)); pill();
  }
  function money(p) { return p ? new Intl.NumberFormat('en-GB', { style: 'currency', currency: p.currency }).format(p.amount_minor / Math.pow(10, p.exponent)) : 'Price on enquiry'; }
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return '&#' + c.charCodeAt(0) + ';'; }); }
  function $(id) { return document.getElementById(id); }
  function api(path, body) {
    var o = body ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {};
    return fetch('/api/v1/' + path, o).then(function (r) {
      return r.json().catch(function () { return {}; }).then(function (d) {
        if (!r.ok) { var e = new Error(d.error || 'error'); e.code = d.error; throw e; }
        return d;
      });
    });
  }
  function say(e) { return ERRORS[e && e.code] || 'Something went wrong. Please try again.'; }
  function catalogue(country, codes) {
    var q = [];
    if (country) q.push('country=' + encodeURIComponent(country));
    if (codes && codes.length) q.push('code=' + encodeURIComponent(codes.join(',')));
    return api('storefront/catalogue' + (q.length ? '?' + q.join('&') : ''));
  }
  function supported(data, country) { return data.markets.some(function (m) { return m.country === country; }); }
  function options(data, selected) {
    return data.markets.map(function (m) {
      return '<option value="' + esc(m.country) + '"' + (m.country === selected ? ' selected' : '') + '>' + esc(NAMES[m.country] || m.country) + ' (' + esc(m.currency) + ')</option>';
    }).join('');
  }
  var CSS = '.sbs{margin:18px 0;padding:16px;border:1px solid #cfc5b0;border-radius:8px;background:#fff;color:#1a1a1a}.sbs label{display:block;font-size:13px;margin:10px 0 4px}'
    + '.sbs select,.sbs input{width:100%;box-sizing:border-box;padding:11px;font-size:16px;border:1px solid #bbb;border-radius:4px;background:#fff;color:#111}'
    + '.sbs button,.sbs a.sbs-btn{display:block;width:100%;box-sizing:border-box;min-height:46px;margin-top:12px;padding:13px;border:0;border-radius:4px;background:#101010;color:#D9B66C;font-size:15px;text-align:center;cursor:pointer;text-decoration:none}'
    + '.sbs button:disabled{opacity:.5;cursor:default}.sbs-test{font-size:12px;color:#6b6458;margin-top:10px}.sbs-msg{margin-top:10px;font-size:14px}.sbs-err{color:#b3261e}'
    + '.sbs-row{display:flex;gap:10px;justify-content:space-between;align-items:center;padding:10px 0;border-bottom:1px solid #e4dccb}.sbs-row select{width:72px}.sbs-row button{width:auto;margin:0;min-height:36px;padding:6px 10px;background:none;color:#1a1a1a;text-decoration:underline}'
    + '#sbsPill{position:fixed;left:16px;bottom:84px;z-index:50;padding:12px 18px;border-radius:999px;background:#101010;color:#D9B66C;border:1px solid #B68D3C;font-size:13px;text-decoration:none}';
  function styles() { if ($('sbsCss')) return; var s = document.createElement('style'); s.id = 'sbsCss'; s.textContent = CSS; document.head.appendChild(s); }
  function pill() {
    if ($('cartRoot') || $('drawer')) return;
    var n = readBag().reduce(function (s, i) { return s + i.qty; }, 0), p = $('sbsPill');
    if (!n) { if (p) p.remove(); return; }
    if (!p) { p = document.createElement('a'); p.id = 'sbsPill'; p.href = '/cart'; document.body.appendChild(p); }
    p.textContent = 'Test bag (' + n + ')';
  }

  /* ---------- product page ---------- */
  function productPage() {
    var codeEl = document.querySelector('.code'), cta = document.querySelector('.cta');
    if (!codeEl || !cta) return;
    var code = codeEl.textContent.trim();
    // The address decides the country, never the visitor's location.
    var country = document.documentElement.getAttribute('data-country') || 'GB';
    catalogue(country, [code]).then(function (data) {
      var product = data.products[0];
      if (!product) return;
      styles();
      var wanted = new URLSearchParams(location.search).get('variant');
      var box = document.createElement('div'); box.className = 'sbs';
      var variants = product.variants;
      box.innerHTML = '<label for="sbsCountry">Delivery country</label><select id="sbsCountry">' + options(data, country) + '</select>'
        + '<label for="sbsVariant">Steel</label><select id="sbsVariant">' + variants.map(function (v) {
          return '<option value="' + esc(v.sku) + '"' + (v.sku === wanted ? ' selected' : '') + '>' + esc(v.option_label) + ' - ' + esc(money(v.price)) + '</option>';
        }).join('') + '</select><label for="sbsQty">Quantity</label><select id="sbsQty">' + [1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map(function (n) { return '<option>' + n + '</option>'; }).join('') + '</select>'
        + '<p class="sbs-msg" id="sbsStock"></p><p class="sbs-msg" id="sbsDeal" hidden></p><button type="button" id="sbsAdd">Add to bag</button><p class="sbs-msg" id="sbsMsg" aria-live="polite"></p>'
        + '<form id="sbsNotify" hidden><label for="sbsNotifyEmail">Email me when it is back</label><input id="sbsNotifyEmail" type="email" required autocomplete="email"><button type="submit">Notify me</button></form>'
        + '<p class="sbs-test">Test shop: no real money is taken and nothing is dispatched.</p>';
      cta.parentNode.insertBefore(box, cta);
      function current() { return variants.filter(function (v) { return v.sku === $('sbsVariant').value; })[0]; }
      function update() {
        var v = current(), can = v && v.price && (v.availability === 'in_stock' || v.availability === 'preorder');
        $('sbsStock').textContent = v ? STATUS[v.availability] : '';
        $('sbsAdd').disabled = !can;
        $('sbsNotify').hidden = !(v && v.availability === 'out_of_stock');
        if (!$('sbsNotify').hidden && typeof botSetup === 'function') botSetup();
      }
      // Quantity offers appear only once the owner has approved them; the server still decides the price at checkout.
      api('storefront/discounts').then(function (d) {
        var rules = (d.rules || []).filter(function (r) { return !r.product_code || r.product_code === product.code; });
        if (!rules.length) return;
        $('sbsDeal').textContent = 'Quantity offers: ' + rules.map(function (r) { return (r.max_qty ? r.min_qty + ' to ' + r.max_qty : r.min_qty + ' or more') + ' pieces save ' + r.percent + '%'; }).join('; ') + '. The better of this and a promotion code applies.';
        $('sbsDeal').hidden = false;
      }).catch(function () {});
      // Bot check for the notify form (Cloudflare Turnstile). The token is single use, so the widget is reset after each send.
      var botWidget = null, botToken = '';
      function botSetup() {
        if (botWidget) return;
        botWidget = -1;
        api('public/config').then(function (c) {
          if (!c.turnstile_site_key) return;
          var s = document.createElement('script');
          s.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit'; s.async = true;
          s.onload = function () {
            var box = document.createElement('div'); $('sbsNotify').insertBefore(box, $('sbsNotify').querySelector('button'));
            botWidget = window.turnstile.render(box, { sitekey: c.turnstile_site_key, callback: function (t) { botToken = t; }, 'expired-callback': function () { botToken = ''; } });
          };
          document.head.appendChild(s);
        }).catch(function () {});
      }
      $('sbsNotify').addEventListener('submit', function (e) {
        e.preventDefault();
        var tok = botToken; botToken = '';
        if (botWidget && botWidget !== -1 && window.turnstile) window.turnstile.reset(botWidget);
        api('public/back-in-stock', { email: $('sbsNotifyEmail').value, sku: current().sku, turnstile_token: tok }).then(function () { $('sbsMsg').textContent = 'We will email you when it is back in stock.'; })
          .catch(function (err) { $('sbsMsg').textContent = say(err); });
      });
      $('sbsVariant').addEventListener('change', update);
      $('sbsCountry').addEventListener('change', function () {
        var c = this.value; save(COUNTRY, c);
        var path = location.pathname.replace(/^\/[a-z]{2}(?=\/products\/)/, '').replace(/\.html$/, '');
        location.href = (c === 'GB' ? '' : '/' + c.toLowerCase()) + path;
      });
      $('sbsAdd').addEventListener('click', function () {
        var v = current();
        save(COUNTRY, country);
        add({ sku: v.sku, code: code, title: product.title, label: v.option_label, qty: +$('sbsQty').value });
        $('sbsMsg').innerHTML = 'Added. <a href="/cart">View bag and check out</a>';
      });
      // Show database prices in the page's own price table.
      var rows = document.querySelectorAll('.prices .r');
      rows.forEach(function (row) {
        var span = row.querySelector('span'), b = row.querySelector('b'); if (!span || !b) return;
        var copy = span.cloneNode(true); copy.querySelectorAll('small').forEach(function (x) { x.remove(); });
        var v = variants.filter(function (x) { return x.option_label === copy.textContent.trim(); })[0];
        if (v && v.price) b.textContent = money(v.price);
      });
      update(); pill();
      suggestCountry(data, product, country, box);
    }).catch(function () { /* backend not connected: leave the page as it was */ });
  }
  /* Offers the visitor's own country on the UK address only. It never redirects, and a country address
     (the kind Merchant Centre links to) is left exactly as it is. */
  function suggestCountry(data, product, country, box) {
    if (/^\/[a-z]{2}\/products\//.test(location.pathname) || country !== 'GB' || load(COUNTRY, '')) return;
    api('storefront/context').then(function (where) {
      var c = where.country;
      if (c === 'GB' || !supported(data, c) || (product.countries && product.countries.indexOf(c) < 0)) return;
      var note = document.createElement('p'); note.className = 'sbs-msg'; note.id = 'sbsSuggest';
      note.innerHTML = 'Delivering to ' + esc(NAMES[c] || c) + '? <a href="/' + esc(c.toLowerCase()) + esc(location.pathname.replace(/\.html$/, '')) + '">See prices for your country</a> · <button type="button" style="display:inline;width:auto;min-height:0;margin:0;padding:0;background:none;color:inherit;text-decoration:underline">Stay with UK prices</button>';
      note.querySelector('button').addEventListener('click', function () { save(COUNTRY, 'GB'); note.remove(); });
      box.insertBefore(note, box.firstChild);
    }).catch(function () {});
  }

  /* ---------- bag and checkout (cart page) ---------- */
  function cartPage(root) {
    styles();
    var params = new URLSearchParams(location.search);
    if (params.get('paypal') === 'return') return finishPayment(root, params.get('token'));
    var country = (params.get('country') || load(COUNTRY, '') || '').toUpperCase();
    var codes = readBag().map(function (i) { return i.code; });
    catalogue(country, codes.length ? codes : ['SB-NONE']).then(function (data) {
      var c = country || data.country;
      if (!supported(data, c)) c = supported(data, 'GB') ? 'GB' : (data.markets[0] || {}).country || 'GB';
      if (c !== data.country) { save(COUNTRY, c); return catalogue(c, codes.length ? codes : ['SB-NONE']).then(function (d) { drawBag(root, d, c, params.get('paypal') === 'cancel'); }); }
      drawBag(root, data, c, params.get('paypal') === 'cancel');
    }).catch(function () { root.innerHTML = '<p>The test shop is not connected yet. Please order on <a href="https://wa.me/447946633362">WhatsApp</a>.</p>'; });
  }
  function findVariant(data, sku) {
    var found = null;
    data.products.forEach(function (p) { p.variants.forEach(function (v) { if (v.sku === sku) found = v; }); });
    return found;
  }
  function drawBag(root, data, country, cancelled) {
    var items = readBag();
    if (!items.length) { root.innerHTML = '<p>Your bag is empty.</p><p><a href="/preview-04#collections">Browse the collection</a></p>'; return; }
    var subtotal = 0, blocked = false, first = null;
    var rows = items.map(function (it, i) {
      var v = findVariant(data, it.sku), ok = v && v.price && (v.availability === 'in_stock' || v.availability === 'preorder');
      if (ok) { subtotal += v.price.amount_minor * it.qty; first = first || v.price; } else blocked = true;
      return '<div class="sbs-row"><div><b>' + esc(it.title) + '</b><br><small>' + esc(it.label) + ' · ' + esc(v ? money(v.price) : 'Unavailable') + (v && v.availability !== 'in_stock' ? ' · ' + esc(STATUS[v.availability]) : '') + '</small></div>'
        + '<select data-q="' + i + '" aria-label="Quantity">' + [1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map(function (n) { return '<option' + (n === it.qty ? ' selected' : '') + '>' + n + '</option>'; }).join('') + '</select>'
        + '<button type="button" data-rm="' + i + '">Remove</button></div>';
    }).join('');
    var field = function (id, label, extra) { return '<label for="' + id + '">' + label + '</label><input id="' + id + '" ' + extra + '>'; };
    root.innerHTML = '<div class="sbs"><label for="sbsCountry">Delivery country</label><select id="sbsCountry">' + options(data, country) + '</select>' + rows
      + '<p class="sbs-msg"><b id="sbsSubtotal">Subtotal ' + esc(first ? money({ amount_minor: subtotal, currency: first.currency, exponent: first.exponent }) : '-') + '</b> · delivery included</p>'
      + (blocked ? '<p class="sbs-msg sbs-err">Remove unavailable items to continue.</p>' : '')
      + '<form id="sbsForm">' + field('sbsEmail', 'Email', 'type="email" required autocomplete="email"') + field('sbsName', 'Full name', 'required autocomplete="name"')
      + field('sbsLine1', 'Address', 'required autocomplete="address-line1"') + field('sbsLine2', 'Address line 2 (optional)', 'autocomplete="address-line2"')
      + field('sbsCity', 'Town or city', 'required autocomplete="address-level2"') + field('sbsRegion', 'County or state (optional)', 'autocomplete="address-level1"')
      + field('sbsPost', 'Postcode', 'required autocomplete="postal-code"') + field('sbsCode', 'Promotion code (optional)', 'autocomplete="off"')
      + '<button type="submit"' + (blocked ? ' disabled' : '') + '>Review order</button></form><div id="sbsReview" aria-live="polite">'
      + (cancelled ? '<p class="sbs-msg">Payment was cancelled. You have not been charged.</p>' : '') + '</div>'
      + '<p class="sbs-test">Test shop: PayPal sandbox only. No real money is taken. Use test details, not real customer data.</p></div>';
    $('sbsCountry').addEventListener('change', function () { save(COUNTRY, this.value); location.href = '/cart?country=' + this.value; });
    root.querySelectorAll('[data-q]').forEach(function (s) { s.addEventListener('change', function () { var b = readBag(); b[+s.dataset.q].qty = qty(s.value); save(BAG, b); drawBag(root, data, country); }); });
    root.querySelectorAll('[data-rm]').forEach(function (s) { s.addEventListener('click', function () { var b = readBag(); b.splice(+s.dataset.rm, 1); save(BAG, b); drawBag(root, data, country); }); });
    $('sbsForm').addEventListener('submit', function (e) { e.preventDefault(); review(country); });
  }
  function review(country) {
    var out = $('sbsReview'), button = $('sbsForm').querySelector('button');
    var val = function (id) { return $(id).value.trim(); };
    var body = {
      country: country, email: val('sbsEmail'), full_name: val('sbsName'), discount_code: val('sbsCode'), return_path: '/cart',
      shipping: { line1: val('sbsLine1'), line2: val('sbsLine2'), city: val('sbsCity'), region: val('sbsRegion'), postcode: val('sbsPost') },
      referral_code: referral(),
      items: readBag().map(function (i) { return { sku: i.sku, quantity: i.qty }; })
    };
    // The same request keeps the same key, so a double click or retry cannot create two orders.
    var fingerprint = JSON.stringify(body), attempt = load(ATTEMPT, null);
    if (!attempt || attempt.fingerprint !== fingerprint || Date.now() - attempt.at > 25 * 60000) {
      var bytes = crypto.getRandomValues(new Uint8Array(24));
      attempt = { fingerprint: fingerprint, at: Date.now(), key: Array.prototype.map.call(bytes, function (b) { return ('0' + b.toString(16)).slice(-2); }).join('') };
      save(ATTEMPT, attempt);
    }
    body.idempotency_key = attempt.key;
    button.disabled = true; out.innerHTML = '<p class="sbs-msg">Checking prices and stock…</p>';
    api('checkout/orders', body).then(function (o) {
      save(ORDER, { number: o.number, token: o.tracking_token, paypal: o.paypal_order_id });
      var amount = function (n) { return money({ amount_minor: n, currency: o.currency, exponent: o.exponent }); };
      out.innerHTML = '<p class="sbs-msg">Order <b>' + esc(o.number) + '</b><br>Items ' + esc(amount(o.subtotal_minor)) + (o.discount_minor ? '<br>Discount -' + esc(amount(o.discount_minor)) : '')
        + '<br><b>Total ' + esc(amount(o.total_minor)) + '</b>' + (o.has_preorder ? '<br>Includes a pre-order item.' : '') + '</p><a class="sbs-btn" id="sbsPay">Pay with PayPal sandbox</a>';
      $('sbsPay').href = o.approve_url;
      button.disabled = false;
    }).catch(function (e) {
      if (e.code === 'idempotency_conflict' || e.code === 'order_not_open') save(ATTEMPT, null);
      out.innerHTML = '<p class="sbs-msg sbs-err">' + esc(say(e)) + '</p>'; button.disabled = false;
    });
  }
  function finishPayment(root, paypalOrderId) {
    root.innerHTML = '<p>Confirming your payment…</p>';
    var order = load(ORDER, null);
    api('checkout/capture', { paypal_order_id: paypalOrderId || '' }).then(function (r) {
      var paid = r.status === 'paid' || r.status === 'fulfilled';
      if (paid) { save(BAG, []); save(ATTEMPT, null); }
      root.innerHTML = '<div class="sbs"><h2>' + (paid ? 'Test payment received' : 'Payment is being checked') + '</h2><p class="sbs-msg">Order <b>' + esc(r.number) + '</b>'
        + (paid ? ' is paid. No real money was taken.' : ' is not confirmed yet. Please do not pay again.') + '</p></div>';
      history.replaceState(null, '', '/cart');
    }).catch(function (e) {
      root.innerHTML = '<div class="sbs"><p class="sbs-msg sbs-err">' + esc(say(e)) + '</p>' + (order ? '<p>Order reference ' + esc(order.number) + '</p>' : '') + '<a class="sbs-btn" href="/cart">Back to bag</a></div>';
    });
  }

  /* ---------- approved Preview 04 page: same design, connected data ---------- */
  function previewPage() {
    /* global products, bag:writable, byId, update, render, show, drawer, detail:writable, openBag:writable */
    if (typeof products === 'undefined') return;
    var saved = load(COUNTRY, '');
    /* the catalogue adapter (when loaded) replaces the static list with published products first */
    (window.SBCatalogueReady || Promise.resolve()).then(function () {
      var codes = products.map(function (p) { return p.id; });
      if (!codes.length) return null;
      return catalogue(saved, codes);
    }).then(function (data) {
      if (!data) return;
      var country = data.country;
      var country = data.country;
      if (!supported(data, country)) return supported(data, 'GB') && country !== 'GB' ? (save(COUNTRY, 'GB'), previewPage()) : undefined;
      if (!data.products.length) return; // catalogue not imported yet
      styles();
      var market = data.markets.filter(function (m) { return m.country === country; })[0];
      window.SB_CURRENCY = market.currency;
      products.forEach(function (p) {
        var found = data.products.filter(function (x) { return x.code === p.id; })[0];
        var list = found ? found.variants : [];
        p.skus = list.map(function (v) { return v.sku; });
        p.variants = list.length ? list.map(function (v) { return [v.option_label, v.price ? v.price.amount_minor / Math.pow(10, v.price.exponent) : null]; }) : p.variants.map(function (v) { return [v[0], null]; });
        p.availability = list.map(function (v) { return v.availability; });
        p.stock = list.some(function (v) { return v.price && (v.availability === 'in_stock' || v.availability === 'preorder'); });
      });
      var controls = document.querySelector('.catalog-controls');
      if (controls && !$('sbsCountry')) {
        var select = document.createElement('select'); select.id = 'sbsCountry'; select.setAttribute('aria-label', 'Delivery country');
        select.innerHTML = options(data, country);
        select.addEventListener('change', function () { save(COUNTRY, select.value); location.reload(); });
        controls.appendChild(select);
      }
      var note = document.querySelector('.footnote');
      if (note) note.textContent = 'Preview site connected to the test catalogue. Checkout uses the PayPal sandbox only: no real money is taken and nothing is dispatched.';
      function sync() { bag = load(BAG, []).map(function (i) { return { qty: i.qty }; }); update(); }
      var original = detail;
      detail = function (id) {
        original(id);
        var p = byId(id), button = $('addBag'), choose = $('variant'), notice = document.querySelector('#drawerContent .notice');
        if (notice) notice.textContent = 'Test shop. Product information is from the existing listing.';
        $('qty').max = 10;
        if (!button) return;
        button.textContent = 'Add to bag';
        var check = function () { var i = +choose.value; button.disabled = !(p.variants[i][1] && (p.availability[i] === 'in_stock' || p.availability[i] === 'preorder')); };
        choose.addEventListener('change', check); check();
        button.onclick = function () {
          var i = +choose.value;
          add({ sku: p.skus[i], code: p.id, title: p.name, label: p.variants[i][0], qty: +$('qty').value });
          sync(); openBag();
        };
      };
      openBag = function () {
        var items = load(BAG, []);
        show('Your bag', (items.length ? items.map(function (x, i) {
          var p = byId(x.code), n = p ? p.skus.indexOf(x.sku) : -1;
          return '<div class="itemline"><div><strong>' + esc(x.title) + '</strong><br><small>' + esc(x.label) + ' · ' + x.qty + (n > -1 && p.variants[n][1] ? ' × ' + esc(new Intl.NumberFormat('en-GB', { style: 'currency', currency: market.currency }).format(p.variants[n][1])) : '') + '</small></div><button data-sbsrm="' + i + '">Remove</button></div>';
        }).join('') + '<div class="actions"><a class="btn" href="/cart?country=' + esc(country) + '">Checkout →</a></div><p class="notice">PayPal sandbox only. No real money is taken.</p>' : '<p>Your bag is empty.</p>'));
        document.querySelectorAll('[data-sbsrm]').forEach(function (b) { b.addEventListener('click', function () { var list = load(BAG, []); list.splice(+b.dataset.sbsrm, 1); save(BAG, list); sync(); openBag(); }); });
      };
      $('cartOpen').onclick = openBag;
      render(); sync();
    }).catch(function () { /* backend not connected: the approved preview behaves as before */ });
  }

  function start() {
    var root = $('cartRoot');
    if (root) cartPage(root);
    else if ($('drawer') && $('products')) previewPage();
    else { productPage(); pill(); }
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start); else start();
})();
