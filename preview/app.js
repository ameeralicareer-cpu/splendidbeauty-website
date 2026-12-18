/* Preview 04 pages: shop, product, account, enquiries. Real catalogue data only; the server decides prices and availability. */
import { botCheck, botTokenWait, NEEDS_BOT } from '/portal/bot.js';
const $ = (s, r = document) => r.querySelector(s);
function h(tag, props = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v === undefined || v === null || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v); else if (k === 'value') el.value = v; else el.setAttribute(k, v === true ? '' : v);
  }
  el.append(...kids.flat().filter((x) => x !== null && x !== undefined && x !== false));
  return el;
}
const WORDS = { bad_email: 'Please check the email address.', bad_request: 'Please check the details and try again.', too_many_requests: 'Too many attempts. Please wait a few minutes.', too_many_attempts: 'Too many attempts. Please wait a few minutes.',
  not_found: 'We could not find that.', weak_password: 'Use at least 12 characters for the password.', wrong_email_or_password: 'The email or password is not right.', sign_in_required: 'Please sign in.',
  bot_check_failed: 'Please complete the security check and try again.', database_not_configured: 'This test site is not connected yet.', bad_filter: 'That search could not be understood.', country_not_supported: 'We do not sell to that country online yet.' };
const say = (box, text, bad) => { if (!box) return; box.textContent = text; box.className = 'pg-msg ' + (bad ? 'err' : 'ok'); box.hidden = !text; };
async function api(path, body, retried = false) {
  if (body !== undefined && NEEDS_BOT.has(path)) body = { ...body, turnstile_token: await botTokenWait() };
  const res = await fetch('/api/v1/' + path, body === undefined ? {} : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  if (res.status === 401 && path.startsWith('account/') && !retried && (await fetch('/api/v1/trade/refresh', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' })).ok) return api(path, body, true);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) { const e = new Error(WORDS[data.error] ?? 'Something went wrong. Please try again.'); e.status = res.status; e.code = data.error; throw e; }
  return data;
}
const store = { get(k, d) { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : d; } catch { return d; } }, set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* private mode */ } if (k === 'sb_stage_bag') { const c = document.getElementById('ccount'); if (c) c.textContent = Array.isArray(v) ? v.reduce((n, x) => n + (x.qty || 0), 0) : 0; } } };
const money = (m, cur, exp) => new Intl.NumberFormat('en-GB', { style: 'currency', currency: cur }).format(m / 10 ** exp);
const country = () => { const c = store.get('sb_stage_country', 'GB'); return /^[A-Z]{2}$/.test(c) ? c : 'GB'; };
const KIND = { cutting: 'Cutting scissors', thinning: 'Thinning and texturising scissors', set: 'Scissor sets', kit: 'Kits', razor: 'Razors', other: 'Other' };
const AVAIL = { in_stock: 'In stock', preorder: 'Made to order', enquire: 'Available on enquiry', out_of_stock: 'Out of stock' };
const img = (p) => String(p || '');
const field = (label, el) => h('label', {}, label, el);
const input = (p = {}) => h('input', p);
const priceText = (p, c) => (p.from_price ? 'From ' + money(p.from_price.amount_minor, p.from_price.currency, p.from_price.exponent) : 'Price on enquiry');

/* ---------- breadcrumbs ---------- */
function crumbs(items) {
  const last = items.length - 1;
  const nav = h('nav', { class: 'crumbs', 'aria-label': 'Breadcrumb' }, h('ol', {}, items.map(([label, href], i) => h('li', i === last ? { 'aria-current': 'page' } : {}, i === last || !href ? label : h('a', { href }, label)))));
  const old = $('main .wrap > .crumbs'); if (old) old.remove();
  $('main .wrap').prepend(nav);
}

/* ---------- country picker ---------- */
async function countrySelect(onchange) {
  let data; try { data = await api('storefront/catalogue?country=' + country() + '&code=NONE'); } catch { return null; }
  const names = { GB: 'United Kingdom', US: 'United States', DE: 'Germany', FR: 'France', IE: 'Ireland', NL: 'Netherlands' };
  const s = h('select', { 'aria-label': 'Delivery country' }, (data.markets || []).map((m) => h('option', { value: m.country }, `${names[m.country] || m.country} (${m.currency})`)));
  s.value = country(); s.addEventListener('change', () => { store.set('sb_stage_country', s.value); onchange(); });
  return s;
}

/* ---------- shop ---------- */
const COLL_IMG = { 'cutting-scissors': ['macro-blade', 'Close view of two scissor blades'], 'thinning-scissors': ['macro-screw', 'Close view of a scissor tension screw and handle'], 'scissor-sets': ['complete-kit', 'A zipped kit with scissors, combs and a razor'], razors: ['razors', 'Shavette razors with olive wood and red handles'], kits: ['academy-kit', 'A zipped kit with scissors, combs and razors'] };
const collImg = (slug) => COLL_IMG[slug] ? h('img', { src: `/images/${COLL_IMG[slug][0]}.webp`, alt: COLL_IMG[slug][1], loading: 'lazy', decoding: 'async', width: 600, height: 400 }) : null;
async function shop() {
  const root = $('#shop'), grid = $('#grid'), count = $('#count'), cmp = $('#cmp');
  const q = new URLSearchParams(location.search);
  const mode = document.body.dataset.mode || '', slug = (q.get('c') || '').toLowerCase().replace(/[^a-z0-9-]/g, '');
  const st = { q: q.get('q') || '', kind: q.get('kind') || '', category: mode === 'category' ? slug : (q.get('category') || ''), collection: mode === 'collection' ? slug : '', listed_steel: q.get('steel') || '', size: q.get('size') || '', sort: q.get('sort') || '', page: +(q.get('page') || 1) };
  let facets; try { facets = await api('storefront/facets?country=' + country()); } catch { return unavailable(grid, count); }
  const sidebar = $('#filters');
  if (mode && !slug) {
    const list = mode === 'category' ? (facets.categories || []) : (facets.collections || []);
    crumbs([['Home', '/preview-04'], ['Shop', '/preview/shop'], [mode === 'category' ? 'Categories' : 'Collections']]);
    $('main .wrap .shop').replaceChildren(list.length ? h('ul', { class: 'tiles' }, list.map((c) => h('li', {}, h('a', { href: `/preview/${mode === 'category' ? 'category' : 'collection'}?c=${encodeURIComponent(c.slug)}` }, ...(mode === 'collection' && collImg(c.slug) ? [collImg(c.slug)] : []), h('span', { class: 'eyebrow' }, KIND[c.kind] || ''), h('strong', {}, c.name), h('span', { class: 'pd-note' }, `${c.products} instrument${c.products === 1 ? '' : 's'}`))))) : h('div', { class: 'pg-state' }, h('h2', {}, mode === 'category' ? 'No categories yet.' : 'No collections are published yet.'), h('p', {}, 'Browse all instruments instead.'), h('a', { class: 'btn ghost mini', href: '/preview/shop' }, 'All instruments')));
    const cm = $('.cmp-bar'); if (cm) cm.remove();
    return;
  }
  if (mode && slug) {
    const list = mode === 'category' ? (facets.categories || []) : (facets.collections || []), it = list.find((c) => c.slug === slug);
    if (!it) { crumbs([['Home', '/preview-04'], ['Shop', '/preview/shop'], [mode === 'category' ? 'Categories' : 'Collections', `/preview/${mode}`], ['Not found']]); $('main .wrap .shop').replaceChildren(h('div', { class: 'pg-state', role: 'status' }, h('h2', {}, mode === 'category' ? 'This category is not available.' : 'This collection is not available.'), h('a', { class: 'btn ghost mini', href: `/preview/${mode}` }, 'See all'))); return; }
    crumbs([['Home', '/preview-04'], ['Shop', '/preview/shop'], [mode === 'category' ? 'Categories' : 'Collections', `/preview/${mode}`], [it.name]]);
    $('.pg-head h1').textContent = it.name; if (it.seo_description) $('.pg-head .pg-lead').textContent = it.seo_description; document.title = (it.seo_title || it.name) + ' | Splendid Beauty';
  } else crumbs([['Home', '/preview-04'], ['Shop']]);
  const search = input({ type: 'search', id: 'search', placeholder: 'Name or code', value: st.q, 'aria-label': 'Search instruments' });
  const kinds = h('fieldset', {}, h('legend', {}, 'Type'), radio('kind', '', 'All instruments'), ...(facets.kinds || []).map((k) => radio('kind', k.kind, `${KIND[k.kind] || k.kind} (${k.products})`)));
  const steels = h('fieldset', {}, h('legend', {}, 'Steel as listed'), radio('steel', '', 'Any'), ...(facets.steel_listed || []).map((s) => radio('steel', s.label, `${s.label} (${s.products})`)));
  const sizes = h('select', { 'aria-label': 'Size' }, h('option', { value: '' }, 'Any size'), ...((facets.sizes_listed && facets.sizes_listed.values) || []).map((v) => h('option', { value: v }, v + ' in')));
  sizes.value = st.size;
  function radio(name, value, label) { const i = input({ type: 'radio', name, value }); i.checked = (name === 'kind' ? st.kind : st.listed_steel) === value; i.addEventListener('change', () => { if (name === 'kind') st.kind = value; else st.listed_steel = value; st.page = 1; run(); }); return h('label', {}, i, label); }
  search.addEventListener('input', debounce(() => { st.q = search.value.trim(); st.page = 1; run(); }, 250));
  sizes.addEventListener('change', () => { st.size = sizes.value; st.page = 1; run(); });
  sidebar.replaceChildren(h('fieldset', {}, h('legend', {}, 'Search'), search), kinds, steels, h('fieldset', {}, h('legend', {}, 'Size as listed'), sizes), h('button', { class: 'btn ghost mini', type: 'button', onclick: () => { Object.assign(st, { q: '', kind: '', listed_steel: '', size: '', page: 1 }); search.value = ''; sizes.value = ''; sidebar.querySelectorAll('input[type=radio]').forEach((r) => { r.checked = r.value === ''; }); run(); } }, 'Clear filters'));
  const sort = $('#sort'); sort.value = st.sort; sort.addEventListener('change', () => { st.sort = sort.value; run(); });
  const cs = await countrySelect(run); if (cs) $('#country').replaceChildren(cs);
  $('#filterToggle').addEventListener('click', (e) => { const o = sidebar.classList.toggle('open'); e.currentTarget.setAttribute('aria-expanded', o); });
  let seq = 0;
  async function run() {
    const my = ++seq, p = new URLSearchParams({ country: country(), limit: '24', offset: String((st.page - 1) * 24) });
    for (const k of ['q', 'kind', 'category', 'collection', 'size', 'sort']) if (st[k]) p.set(k, st[k]);
    if (st.listed_steel) p.set('listed_steel', st.listed_steel);
    const keep = new URLSearchParams(); if (mode && slug) keep.set('c', slug); for (const k of ['q', 'kind', 'size', 'sort']) if (st[k]) keep.set(k, st[k]); if (st.listed_steel) keep.set('steel', st.listed_steel); if (st.page > 1) keep.set('page', st.page);
    history.replaceState(null, '', location.pathname + (keep.toString() ? '?' + keep : ''));
    grid.setAttribute('aria-busy', 'true');
    let d; try { d = await api('storefront/search?' + p); } catch { if (my === seq) unavailable(grid, count); return; }
    if (my !== seq) return;
    grid.removeAttribute('aria-busy');
    count.textContent = d.total ? `${d.total} instrument${d.total === 1 ? '' : 's'}` : '';
    grid.replaceChildren(...(d.items.length ? d.items.map(card) : [h('div', { class: 'pg-state' }, h('h2', {}, 'No instruments match.'), h('p', {}, 'Try fewer filters or a different search.'))]));
    $('#pager').replaceChildren(...[st.page > 1 && h('button', { class: 'btn ghost mini', onclick: () => { st.page--; run(); scrollTo(0, 0); } }, '← Previous'), d.has_more && h('button', { class: 'btn ghost mini', onclick: () => { st.page++; run(); scrollTo(0, 0); } }, 'Next →')].filter(Boolean));
    cmpBar();
  }
  function card(p) {
    const inCmp = store.get('sb_cmp', []).includes(p.code);
    const b = h('button', { class: 'btn ghost mini', type: 'button', 'aria-pressed': inCmp }, inCmp ? '✓ Comparing' : '+ Compare');
    b.addEventListener('click', () => { let l = store.get('sb_cmp', []); if (l.includes(p.code)) l = l.filter((x) => x !== p.code); else if (l.length < 3) l.push(p.code); else return say($('#shopMsg'), 'You can compare up to three instruments.', true); store.set('sb_cmp', l); b.textContent = l.includes(p.code) ? '✓ Comparing' : '+ Compare'; b.setAttribute('aria-pressed', l.includes(p.code)); cmpBar(); });
    return h('article', { class: 'product' }, h('a', { class: 'product-img', href: '/preview/product?code=' + encodeURIComponent(p.code), 'aria-label': p.title }, h('img', { src: img(p.image), alt: p.title, loading: 'lazy' })),
      h('div', { class: 'product-body' }, h('span', { class: 'code' }, p.code), h('h3', {}, h('a', { href: '/preview/product?code=' + encodeURIComponent(p.code), style: 'color:inherit;text-decoration:none' }, p.title)),
        h('p', {}, [sizeText(p), (p.steel && p.steel.listed || []).join(' / ')].filter(Boolean).join(' · ')), h('span', { class: 'price' }, priceText(p)), h('span', { class: 'status' }, AVAIL[p.availability] || ''),
        h('div', { class: 'actions' }, h('a', { class: 'btn', href: '/preview/product?code=' + encodeURIComponent(p.code) }, 'Details'), b)));
  }
  function cmpBar() {
    const l = store.get('sb_cmp', []); cmp.classList.toggle('on', l.length > 0);
    cmp.querySelector('.wrap').replaceChildren(h('span', {}, `${l.length} selected to compare`), h('button', { class: 'btn mini', disabled: l.length < 2, onclick: openCompare }, 'Compare now'), h('button', { class: 'btn ghost mini', onclick: () => { store.set('sb_cmp', []); run(); } }, 'Clear'));
  }
  async function openCompare() {
    const l = store.get('sb_cmp', []), box = $('#cmpView'); box.hidden = false; box.replaceChildren(h('p', {}, 'Loading comparison…'));
    try {
      const d = await api(`storefront/compare?country=${country()}&code=${encodeURIComponent(l.join(','))}`);
      const rows = (d.rows || []).filter((r) => r.values.some((v) => v !== null && v !== undefined));
      box.replaceChildren(h('h2', {}, 'Comparison'), h('table', { class: 'tbl' }, h('thead', {}, h('tr', {}, h('th', {}, 'Specification'), ...(d.products || []).map((c) => h('th', { scope: 'col' }, c.code, c.title ? h('small', { style: 'display:block;font-weight:400' }, c.title) : '')))),
        h('tbody', {}, rows.map((r) => h('tr', {}, h('th', { scope: 'row' }, r.label), ...r.values.map((v) => h('td', {}, v === null || v === undefined ? '—' : String(typeof v === 'object' ? (v.amount_minor ? money(v.amount_minor, v.currency, v.exponent) : '') : v))))))),
        h('p', { class: 'pd-note' }, 'Specifications marked "listing wording" are taken from the product pages and are not certificate-verified.'), h('button', { class: 'btn ghost mini', onclick: () => { box.hidden = true; } }, 'Close'));
      box.scrollIntoView({ block: 'nearest' });
    } catch { box.replaceChildren(h('p', {}, 'The comparison is not available at the moment.')); }
  }
  run();
}
const sizeText = (p) => (p.size_listed && p.size_listed.min_inches != null ? (p.size_listed.min_inches === p.size_listed.max_inches ? p.size_listed.min_inches : p.size_listed.min_inches + '–' + p.size_listed.max_inches) + ' in' : '');
function unavailable(grid, count) { count.textContent = ''; grid.replaceChildren(h('div', { class: 'pg-state', role: 'status' }, h('h2', {}, 'The collection is temporarily unavailable.'), h('p', {}, 'We could not reach the catalogue just now. Please try again in a moment.'), h('button', { class: 'btn ghost mini', onclick: () => location.reload() }, 'Try again'))); }
function debounce(fn, ms) { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; }

/* ---------- product ---------- */
async function product() {
  const root = $('#product'), code = (new URLSearchParams(location.search).get('code') || '').toUpperCase();
  let p; try { if (!code) { const e = new Error('no code'); e.status = 404; throw e; } p = await api(`storefront/product?country=${country()}&code=${encodeURIComponent(code)}`); } catch (e) {
    root.replaceChildren(h('div', { class: 'pg-state', role: 'status' }, h('h1', {}, e.status === 404 ? 'This instrument is not available.' : 'This page is temporarily unavailable.'), h('p', {}, 'It may not be published yet.'), h('a', { class: 'btn ghost mini', href: '/preview/shop' }, 'Back to the collection'))); return;
  }
  document.title = `${p.seo_title || p.title} | Splendid Beauty`;
  { const md = (p.seo_description || String(p.description || '').replace(/\s+/g, ' ').trim().slice(0, 155)); if (md) { let m = document.querySelector('meta[name="description"]'); if (!m) { m = document.createElement('meta'); m.name = 'description'; document.head.append(m); } m.content = md; } }
  const gallery = (p.gallery && p.gallery.length ? p.gallery : [{ path: p.image, alt: p.title }]);
  const main = h('div', { class: 'pd-main', tabindex: 0, role: 'button', 'aria-label': 'Zoom the photograph' }, h('img', { src: img(gallery[0].path), alt: gallery[0].alt }));
  const thumbs = h('div', { class: 'pd-thumbs' }, gallery.map((g, i) => { const b = h('button', { type: 'button', 'aria-label': `Photograph ${i + 1} of ${gallery.length}`, 'aria-current': i === 0 }, h('img', { src: img(g.path), alt: '' })); b.addEventListener('click', () => { main.querySelector('img').src = img(g.path); main.querySelector('img').alt = g.alt; thumbs.querySelectorAll('button').forEach((x) => x.setAttribute('aria-current', x === b)); main.classList.remove('zoom'); }); return b; }));
  const toggleZoom = (e) => { if (e.type === 'keydown' && e.key !== 'Enter' && e.key !== ' ') return; e.preventDefault(); main.classList.toggle('zoom'); };
  main.addEventListener('click', toggleZoom); main.addEventListener('keydown', toggleZoom);
  main.addEventListener('mousemove', (e) => { if (!main.classList.contains('zoom')) return; const r = main.getBoundingClientRect(); main.querySelector('img').style.transformOrigin = `${((e.clientX - r.left) / r.width) * 100}% ${((e.clientY - r.top) / r.height) * 100}%`; });
  const sel = h('select', { id: 'variant', 'aria-label': 'Steel option' }, p.variants.map((v, i) => h('option', { value: i }, v.option_label + (v.price ? ' — ' + money(v.price.amount_minor, v.price.currency, v.price.exponent) : ' — price on enquiry'))));
  const qty = input({ type: 'number', min: 1, max: 10, value: 1, id: 'qty', 'aria-label': 'Quantity', style: 'width:90px' });
  const msg = h('p', { class: 'pg-msg', hidden: true, role: 'status' });
  const add = h('button', { class: 'btn', type: 'button' }, 'Add to bag');
  const av = h('p', { class: 'pd-note' });
  const buyable = (v) => v && v.price && (v.availability === 'in_stock' || v.availability === 'preorder');
  const ask = h('a', { class: 'btn', href: '/preview/enquire?type=general&code=' + encodeURIComponent(p.code) }, 'Ask about this instrument');
  // An instrument that cannot be bought online yet leads with an enquiry, not with a greyed-out button.
  const update = () => { const v = p.variants[+sel.value]; add.disabled = !buyable(v); add.hidden = !buyable(v); ask.hidden = buyable(v); av.textContent = AVAIL[v.availability] || ''; };
  sel.addEventListener('change', update); update();
  add.addEventListener('click', () => { const v = p.variants[+sel.value]; if (!buyable(v)) return; const bag = store.get('sb_stage_bag', []); const n = Math.max(1, Math.min(10, +qty.value || 1)); const ex = bag.find((x) => x.sku === v.sku); if (ex) ex.qty = Math.min(10, ex.qty + n); else bag.push({ sku: v.sku, code: p.code, title: p.title, label: v.option_label, qty: n }); store.set('sb_stage_bag', bag); $('#ccount').textContent = bag.reduce((a, x) => a + x.qty, 0); say(msg, 'Added to your bag.', false); });
  const cmpBtn = h('button', { class: 'btn ghost', type: 'button' }, 'Compare'); cmpBtn.addEventListener('click', () => { const l = store.get('sb_cmp', []); if (!l.includes(p.code)) { if (l.length >= 3) return say(msg, 'You can compare up to three instruments.', true); l.push(p.code); store.set('sb_cmp', l); } location.href = '/preview/shop'; });
  const specs = Object.entries(p.specs || {}).filter(([k]) => !['MOQ'].includes(k));
  const verified = (p.steel && p.steel.verified) || [];
  const dl = h('table', { class: 'pd-spec' }, h('tbody', {},
    [['Category', p.category && p.category.name], ['Steel', verified.length ? verified.join(', ') + ' (certificate checked)' : null], ['Steel as listed', (p.steel && p.steel.listed || []).join(', ') || null], ['Handedness', p.attributes && p.attributes.handedness], ['Handle type', p.attributes && p.attributes.handle_type]]
      .concat(specs.filter(([k]) => !/^steel( options)?$/i.test(k)).map(([k, v]) => [k, v])).filter(([, v]) => v).map(([k, v]) => h('tr', {}, h('th', { scope: 'row' }, k), h('td', {}, String(v))))));
  root.replaceChildren(h('div', { class: 'pd' }, h('div', { class: 'pd-gallery' }, main, thumbs, h('p', { class: 'pd-note' }, 'Select the photograph to zoom. Original product photographs.')),
    h('div', {}, h('span', { class: 'pd-code' }, p.code), /^SB-ZZ/.test(p.code) ? h('p', { class: 'pg-state', role: 'note' }, 'Staging test item. Not a real product and not for sale. Sandbox payment only; no goods will be sent.') : null, h('h1', {}, p.title), p.series ? h('p', { class: 'pg-lead' }, p.series) : null,
      h('p', {}, verified.length ? h('span', { class: 'badge' }, 'Steel certificate on file') : h('span', { class: 'badge plain' }, 'Steel as listed, not certificate-verified'), p.attributes && p.attributes.handedness ? h('span', { class: 'badge plain' }, p.attributes.handedness) : null),
      h('p', { class: 'price', style: 'font-size:22px' }, priceText(p)), h('div', { class: 'pg-form', style: 'max-width:420px' }, field('Steel option', sel), field('Quantity', qty), av),
      h('div', { class: 'pd-actions' }, add, ask, cmpBtn, h('a', { class: 'btn ghost', href: '/preview/enquire?type=wholesale&code=' + encodeURIComponent(p.code) }, 'Trade enquiry')), msg,
      dl, h('p', { class: 'pd-note' }, 'Specifications are taken from the existing product listing. Anything not shown has not been verified.'), p.description ? h('p', {}, p.description) : null,
      h('p', { class: 'pd-note' }, h('a', { href: '/preview/shop' }, '← All instruments'), ' · ', h('a', { href: '/preview/returns' }, 'Returns and warranty'), ' · ', h('a', { href: '/preview/shipping' }, 'Shipping')))));
  crumbs([['Home', '/preview-04'], ['Shop', '/preview/shop'], ...(p.category ? [[p.category.name, '/preview/category?c=' + encodeURIComponent(p.category.slug)]] : []), [p.title]]);
  const cs = await countrySelect(() => location.reload()); if (cs) $('#country').replaceChildren(h('p', { class: 'hint', 'aria-hidden': 'true' }, 'Prices and delivery shown for'), cs);
  if (p.category) {
    try {
      const rel = await api(`storefront/search?country=${country()}&category=${encodeURIComponent(p.category.slug)}&limit=5`);
      const others = (rel.items || []).filter((x) => x.code !== p.code).slice(0, 4);
      if (others.length) root.parentElement.append(h('section', { class: 'pg-sec related', 'aria-labelledby': 'relh' }, h('h2', { id: 'relh' }, 'More in ' + p.category.name), h('ul', { class: 'tiles thumbs' }, others.map((x) => h('li', {}, h('a', { href: '/preview/product?code=' + encodeURIComponent(x.code) }, h('img', { src: img(x.image), alt: '', loading: 'lazy' }), h('strong', {}, x.title), h('span', { class: 'pd-note' }, x.code)))))));
    } catch { /* related products are optional */ }
  }
}

/* ---------- enquiries (contact, wholesale, academy, private label, samples) ---------- */
const KINDS = [['general', 'A question'], ['wholesale', 'Wholesale or trade'], ['quote', 'A quotation'], ['oem', 'Private label or OEM'], ['sample', 'A sample'], ['academy', 'An academy partnership'], ['distributor', 'Becoming a distributor'], ['rep', 'Sales representation'], ['ambassador', 'Ambassador collaboration'], ['affiliate', 'Affiliate partnership']];
const EXTRA = { oem: [['instrument', 'Instrument type'], ['steel', 'Steel'], ['size', 'Size'], ['finish', 'Finish'], ['branding', 'Logo and branding'], ['packaging', 'Packaging'], ['quantity', 'Quantity'], ['timeline', 'When you need it']], sample: [['instrument', 'Which instruments'], ['quantity', 'Quantity']], academy: [['students', 'Students per year'], ['branding', 'Academy branding wanted']], distributor: [['territory', 'Countries or regions']], rep: [['territory', 'Countries or regions']], ambassador: [['social', 'Social media accounts']], affiliate: [['social', 'Website or social accounts']] };
async function enquire() {
  const root = $('#form'), want = new URLSearchParams(location.search), box = h('p', { class: 'pg-msg', hidden: true, role: 'alert' });
  const kind = h('select', { id: 'kind' }, KINDS.map(([v, t]) => h('option', { value: v }, t))); const w = want.get('type') || root.dataset.kind || 'general'; kind.value = KINDS.some(([v]) => v === w) ? w : 'general';
  if (root.dataset.kind) kind.disabled = false;
  const f = { name: input({ required: true, autocomplete: 'name' }), company: input({ autocomplete: 'organization' }), email: input({ type: 'email', required: true, autocomplete: 'email' }), phone: input({ type: 'tel', autocomplete: 'tel' }), country: input({ maxlength: 2, placeholder: 'GB', autocomplete: 'country' }), message: h('textarea', { rows: 5 }) };
  if (want.get('code')) f.message.value = 'About ' + want.get('code').replace(/[^A-Za-z0-9-]/g, '') + ': ';
  const consent = input({ type: 'checkbox', id: 'consent' }), trap = input({ tabindex: -1, autocomplete: 'off', 'aria-hidden': 'true', style: 'position:absolute;left:-9999px' });
  let details = {}; const extra = h('div', { class: 'pg-form', style: 'max-width:none' });
  const fields = () => { details = Object.fromEntries((EXTRA[kind.value] || []).map(([k]) => [k, input()])); extra.replaceChildren(...(EXTRA[kind.value] || []).map(([k, l]) => field(l, details[k]))); };
  kind.addEventListener('change', fields); fields();
  const form = h('form', { class: 'pg-form', novalidate: false }, field('What is this about?', kind), field('Your name', f.name), field('Company (optional)', f.company), field('Email', f.email), field('Phone (optional)', f.phone), field('Country code, for example GB', f.country), extra, field('Message', f.message),
    h('label', { class: 'pg-check' }, consent, 'Send me product news and offers by email (optional, you can stop at any time).'), trap, h('button', { class: 'btn', type: 'submit' }, 'Send'), box);
  form.addEventListener('submit', async (e) => { e.preventDefault(); const b = form.querySelector('button[type=submit]'); b.disabled = true; say(box, '', false);
    try { const r = await api('public/enquiry', { kind: kind.value, ...Object.fromEntries(Object.entries(f).map(([k, el]) => [k, el.value])), details: Object.fromEntries(Object.entries(details).map(([k, el]) => [k, el.value])), consent_marketing: consent.checked, website_url: trap.value });
      root.replaceChildren(h('div', { class: 'pg-state', role: 'status' }, h('h2', {}, 'Thank you.'), h('p', {}, r.number ? `Your reference is ${r.number}. We will reply by email.` : 'We will reply by email.'))); } catch (err) { say(box, err.message, true); b.disabled = false; } });
  root.replaceChildren(form); botCheck(form);
}

/* ---------- warranty and returns request ---------- */
async function service() {
  const root = $('#form'), box = h('p', { class: 'pg-msg', hidden: true, role: 'alert' });
  const kind = h('select', {}, h('option', { value: 'return' }, 'A return'), h('option', { value: 'warranty' }, 'A warranty claim')), order = input({ required: true, placeholder: 'SB-100001' }), email = input({ type: 'email', required: true, autocomplete: 'email' }), reason = h('textarea', { rows: 4, required: true, minlength: 5 });
  const form = h('form', { class: 'pg-form' }, field('Request type', kind), field('Order number', order), field('Email used on the order', email), field('What happened?', reason), h('button', { class: 'btn', type: 'submit' }, 'Send request'), box);
  form.addEventListener('submit', async (e) => { e.preventDefault(); const b = form.querySelector('button'); b.disabled = true; say(box, '', false);
    try { const r = await api('public/case', { kind: kind.value, order_number: order.value, email: email.value, reason: reason.value }); root.replaceChildren(h('div', { class: 'pg-state', role: 'status' }, h('h2', {}, 'Request received.'), h('p', {}, `Reference ${r.number}. We will email the next step.`))); } catch (err) { say(box, err.message === WORDS.not_found || err.code === 'not_found' ? 'We could not match that order number and email address.' : err.message, true); b.disabled = false; } });
  root.replaceChildren(form); botCheck(form);
}

/* ---------- customer account ---------- */
// Links in confirmation and recovery emails arrive with the details in the part of the address after "#".
function emailLanding(root) {
  const q = new URLSearchParams(location.hash.slice(1));
  if (!q.has('access_token') && !q.has('error_code') && !q.has('error')) return false;
  const type = q.get('type'), tok = q.get('access_token') || '', failed = q.has('error') || q.has('error_code');
  history.replaceState(null, '', location.pathname); // the token never stays in the address bar or history
  if (failed) { root.replaceChildren(h('div', { class: 'pg-state', role: 'alert' }, h('h2', {}, 'That link has expired or was already used.'), h('p', {}, 'Request a new one from the sign-in page.'), h('a', { class: 'btn ghost mini', href: '/preview/account' }, 'Back to sign in'))); return true; }
  if (type === 'recovery' && tok) {
    const box = h('p', { class: 'pg-msg', hidden: true, role: 'alert' }), pw = input({ type: 'password', required: true, minlength: 12, autocomplete: 'new-password' }), pw2 = input({ type: 'password', required: true, minlength: 12, autocomplete: 'new-password' });
    root.replaceChildren(h('form', { class: 'pg-form', onsubmit: async (e) => { e.preventDefault(); if (pw.value !== pw2.value) return say(box, 'The two passwords do not match.', true); e.submitter.disabled = true; try { await api('trade/reset', { access_token: tok, password: pw.value }); root.replaceChildren(h('div', { class: 'pg-state', role: 'status' }, h('h2', {}, 'Your password has been changed.'), h('a', { class: 'btn ghost mini', href: '/preview/account' }, 'Sign in'))); } catch { say(box, 'We could not change the password. The link may have expired. Request a new one.', true); e.submitter.disabled = false; } } }, h('h2', {}, 'Choose a new password'), field('New password (12 characters or more)', pw), field('Repeat the password', pw2), h('button', { class: 'btn', type: 'submit' }, 'Change password'), box));
    return true;
  }
  root.replaceChildren(h('div', { class: 'pg-state', role: 'status' }, h('h2', {}, 'Your email address is confirmed.'), h('p', {}, 'You can now sign in.'), h('a', { class: 'btn ghost mini', href: '/preview/account' }, 'Sign in')));
  return true;
}
async function account() {
  const root = $('#account');
  if (emailLanding(root)) return;
  try { await api('account/overview'); } catch (e) { if (e.status === 401) return signedOut(root); }
  return dashboard(root);
}
function signedOut(root) {
  const box = h('p', { class: 'pg-msg', hidden: true, role: 'alert' });
  const em = input({ type: 'email', required: true, autocomplete: 'username' }), pw = input({ type: 'password', required: true, autocomplete: 'current-password' });
  const em2 = input({ type: 'email', required: true, autocomplete: 'username' }), pw2 = input({ type: 'password', required: true, minlength: 12, autocomplete: 'new-password' });
  const wrap = async (fn, b) => { b.disabled = true; say(box, '', false); try { await fn(); } catch (e) { say(box, e.message, true); } finally { b.disabled = false; } };
  const login = h('form', { class: 'pg-form', onsubmit: (e) => { e.preventDefault(); wrap(async () => { await api('trade/login', { email: em.value, password: pw.value }); account(); }, e.submitter); } }, h('h2', {}, 'Sign in'), field('Email', em), field('Password', pw), h('button', { class: 'btn', type: 'submit' }, 'Sign in'),
    h('button', { class: 'btn ghost', type: 'button', onclick: (e) => wrap(async () => { if (!em.value) throw new Error('Enter your email first.'); await api('trade/forgot', { email: em.value, return_to: '/preview/account' }); say(box, 'If that address has an account, we have emailed a reset link.', false); }, e.currentTarget) }, 'Forgotten password'));
  const reg = h('form', { class: 'pg-form', onsubmit: (e) => { e.preventDefault(); wrap(async () => { await api('trade/register', { email: em2.value, password: pw2.value, return_to: '/preview/account' }); pw2.value = ''; say(box, 'Check your email to confirm the address, then sign in.', false); }, e.submitter); } }, h('h2', {}, 'Create an account'), field('Email', em2), field('Password (12 characters or more)', pw2), h('p', { class: 'hint' }, 'Your account lets you follow orders and shipments, keep addresses and make returns requests. Marketing email is never switched on for you.'), h('button', { class: 'btn', type: 'submit' }, 'Create account'));
  root.replaceChildren(h('div', { style: 'display:grid;grid-template-columns:repeat(auto-fit,minmax(300px,1fr));gap:56px' }, login, reg), box); botCheck(login);
}
async function dashboard(root) {
  const views = { Overview: overview, Orders: orders, Addresses: addresses, 'Returns and warranty': cases, Preferences: prefs };
  const nav = h('nav', { class: 'acct-nav', 'aria-label': 'Account' }), pane = h('div', { 'aria-live': 'polite' });
  const go = async (name) => { nav.querySelectorAll('button').forEach((b) => b.setAttribute('aria-current', b.textContent === name)); pane.replaceChildren(h('p', {}, 'Loading…')); try { await views[name](pane, go); } catch (e) { if (e.status === 401) return signedOut(root); pane.replaceChildren(h('p', { class: 'pg-msg err' }, e.message)); } };
  nav.append(...Object.keys(views).map((n) => h('button', { type: 'button', onclick: () => go(n) }, n)), h('button', { type: 'button', onclick: async () => { await api('trade/logout', {}); account(); } }, 'Sign out'));
  root.replaceChildren(h('div', { class: 'acct' }, nav, pane)); go('Overview');
}
async function overview(pane, go) { const d = await api('account/overview'); pane.replaceChildren(h('h2', {}, d.full_name ? `Welcome, ${d.full_name}` : 'Welcome'), h('p', { class: 'pd-note' }, d.email), h('p', {}, `${d.orders ?? 0} order${d.orders === 1 ? '' : 's'} · ${d.addresses ?? 0} saved address${d.addresses === 1 ? '' : 'es'}`), h('div', { class: 'pg-cta' }, h('button', { class: 'btn', onclick: () => go('Orders') }, 'View orders'), h('a', { class: 'btn ghost', href: '/preview/shop' }, 'Browse instruments'))); }
async function orders(pane) {
  const d = await api('account/orders'); const list = d.items || [];
  if (!list.length) return pane.replaceChildren(h('h2', {}, 'Orders'), h('p', {}, 'You have no orders yet.'));
  const detail = h('div');
  pane.replaceChildren(h('h2', {}, 'Orders'), h('table', { class: 'tbl hist' }, h('thead', {}, h('tr', {}, ['Order', 'Date', 'Status', 'Total', 'Tracking'].map((t) => h('th', {}, t)))), h('tbody', {}, list.map((o) => h('tr', {}, h('td', {}, h('button', { class: 'btn ghost mini', onclick: () => open(o.number) }, o.number)), h('td', { 'data-l': 'Date' }, new Date(o.created_at).toLocaleDateString('en-GB')), h('td', { 'data-l': 'Status' }, String(o.status).replace(/_/g, ' ')), h('td', { 'data-l': 'Total' }, money(o.total_minor, o.currency, o.exponent)), h('td', { 'data-l': 'Tracking' }, o.tracking ? `${o.tracking.carrier} ${o.tracking.tracking_number}` : '—'))))), detail);
  async function open(n) { const o = await api('account/order?number=' + encodeURIComponent(n)); detail.replaceChildren(h('h3', {}, 'Order ' + o.number), h('table', { class: 'tbl' }, h('tbody', {}, (o.items || []).map((i) => h('tr', {}, h('td', {}, `${i.title} (${i.option})`), h('td', {}, '× ' + i.quantity), h('td', {}, money(i.line_minor, o.currency, o.exponent)))))), h('p', {}, 'Total ' + money(o.total_minor, o.currency, o.exponent)), ...(o.shipments || []).map((s) => h('p', {}, `Shipped with ${s.carrier}, tracking ${s.tracking_number}${s.shipped_at ? ' on ' + new Date(s.shipped_at).toLocaleDateString('en-GB') : ''}.`)), (o.shipments || []).length ? null : h('p', { class: 'pd-note' }, 'Not dispatched yet. Tracking appears here once it ships.')); detail.scrollIntoView({ block: 'nearest' }); }
}
async function addresses(pane) {
  const d = await api('account/addresses'); const box = h('p', { class: 'pg-msg', hidden: true, role: 'status' }); const f = Object.fromEntries(['label', 'full_name', 'line1', 'line2', 'city', 'region', 'postcode', 'country', 'phone'].map((k) => [k, input({ autocomplete: 'off', required: ['full_name', 'line1', 'city', 'postcode', 'country'].includes(k) })])); f.country.value = 'GB'; f.country.maxLength = 2;
  const L = { label: 'Label (home, shop…)', full_name: 'Full name', line1: 'Address line 1', line2: 'Address line 2', city: 'Town or city', region: 'County or region', postcode: 'Postcode', country: 'Country code', phone: 'Phone' };
  const form = h('form', { class: 'pg-form', onsubmit: async (e) => { e.preventDefault(); try { await api('account/address.save', Object.fromEntries(Object.entries(f).map(([k, el]) => [k, el.value]))); addresses(pane); } catch (er) { say(box, er.message, true); } } }, h('h3', {}, 'Add an address'), ...Object.entries(f).map(([k, el]) => field(L[k], el)), h('button', { class: 'btn', type: 'submit' }, 'Save address'), box);
  pane.replaceChildren(h('h2', {}, 'Addresses'), ...((d.items || []).length ? d.items.map((a) => h('p', {}, [a.label, a.full_name, a.line1, a.line2, a.city, a.postcode, a.country].filter(Boolean).join(', '), ' ', h('button', { class: 'btn ghost mini', onclick: async () => { await api('account/address.delete', { id: a.id }); addresses(pane); } }, 'Remove'))) : [h('p', {}, 'No saved addresses.')]), form);
}
async function cases(pane) { const d = await api('account/cases'); const box = h('p', { class: 'pg-msg', hidden: true }); const kind = h('select', {}, h('option', { value: 'return' }, 'A return'), h('option', { value: 'warranty' }, 'A warranty claim')), order = input({ required: true, placeholder: 'SB-100001' }), reason = h('textarea', { rows: 4, required: true, minlength: 5 });
  pane.replaceChildren(h('h2', {}, 'Returns and warranty'), ...((d.items || []).length ? [h('table', { class: 'tbl' }, h('tbody', {}, d.items.map((c) => h('tr', {}, h('td', {}, c.number), h('td', {}, c.kind), h('td', {}, String(c.status).replace(/_/g, ' '))))))] : [h('p', {}, 'No requests yet.')]),
    h('form', { class: 'pg-form', onsubmit: async (e) => { e.preventDefault(); try { await api('account/case', { order_number: order.value, kind: kind.value, reason: reason.value }); cases(pane); } catch (er) { say(box, er.message, true); } } }, h('h3', {}, 'Open a request'), field('Type', kind), field('Order number', order), field('What happened?', reason), h('button', { class: 'btn', type: 'submit' }, 'Send request'), box)); }
async function prefs(pane) { const d = await api('account/overview'); const box = h('p', { class: 'pg-msg', hidden: true, role: 'status' }); const name = input({ value: d.full_name || '' }), phone = input({ value: d.phone || '' }), mk = input({ type: 'checkbox' }); mk.checked = !!d.marketing;
  pane.replaceChildren(h('h2', {}, 'Preferences'), h('form', { class: 'pg-form', onsubmit: async (e) => { e.preventDefault(); try { await api('account/profile', { full_name: name.value, phone: phone.value }); await api('account/marketing', { marketing: mk.checked }); say(box, 'Saved.', false); } catch (er) { say(box, er.message, true); } } }, field('Full name', name), field('Phone', phone), h('label', { class: 'pg-check' }, mk, 'Send me product news and offers by email'), h('p', { class: 'hint' }, 'This is off unless you switch it on.'), h('button', { class: 'btn', type: 'submit' }, 'Save'), box)); }


/* ---------- bag: server prices, saved bags, recovery ---------- */
const BAGKEY = 'sb_stage_bag';
const codeOfSku = (sku) => String(sku).replace(/-[^-]+$/, '');
async function bag() {
  const root = $('#bag'), msg = $('#bagMsg');
  crumbs([['Home', '/preview-04'], ['Shop', '/preview/shop'], ['Bag']]);
  const rec = new URLSearchParams(location.search).get('recover');
  let saved = store.get('sb_stage_saved', null); // { token } of the bag this browser saved
  if (rec && /^[0-9a-f-]{36}$/i.test(rec)) {
    try {
      const c = await api('public/cart/recover', { token: rec });
      const items = (c.items || []).map((i) => ({ sku: i.sku, code: codeOfSku(i.sku), qty: Math.max(1, Math.min(10, +i.quantity || 1)) }));
      if (items.length) { store.set(BAGKEY, items); if (c.country && /^[A-Z]{2}$/.test(c.country)) store.set('sb_stage_country', c.country); saved = { token: rec }; store.set('sb_stage_saved', saved); say(msg, 'Your saved bag has been restored.', false); }
    } catch { say(msg, 'That saved bag link is not valid or has expired.', true); }
    history.replaceState(null, '', location.pathname);
  }
  const draw = async () => {
    const items = store.get(BAGKEY, []).filter((x) => x && x.sku);
    if (!items.length) { root.replaceChildren(h('div', { class: 'pg-state' }, h('h2', {}, 'Your bag is empty.'), h('p', {}, 'Instruments with a confirmed price can be added from their page. Others are available on enquiry rather than online.'), h('div', { class: 'pd-actions' }, h('a', { class: 'btn', href: '/preview/shop' }, 'Browse instruments'), h('a', { class: 'btn ghost', href: '/preview/enquire?type=general' }, 'Ask about an instrument'), h('a', { class: 'btn ghost', href: '/preview/wholesale' }, 'Wholesale and trade')))); return; }
    let cat; try { cat = await api(`storefront/catalogue?country=${country()}&code=${encodeURIComponent([...new Set(items.map((i) => i.code || codeOfSku(i.sku)))].join(','))}`); } catch { root.replaceChildren(h('div', { class: 'pg-state', role: 'status' }, h('h2', {}, 'Your bag is temporarily unavailable.'), h('p', {}, 'Your items are kept on this device.'))); return; }
    const find = (sku) => { for (const p of cat.products || []) for (const v of p.variants || []) if (v.sku === sku) return { p, v }; return null; };
    let total = 0, cur = null, ok = true;
    const rows = items.map((it, i) => {
      const f = find(it.sku), line = f && f.v.price && (f.v.availability === 'in_stock' || f.v.availability === 'preorder');
      if (!line) ok = false; else { total += f.v.price.amount_minor * it.qty; cur = f.v.price; }
      const q = h('select', { 'aria-label': `Quantity for ${f ? f.p.title : it.sku}` }, [1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((n) => h('option', { value: n }, n)));
      q.value = it.qty; q.addEventListener('change', () => { const b = store.get(BAGKEY, []); b[i].qty = +q.value; store.set(BAGKEY, b); draw(); });
      return h('tr', {}, h('td', {}, h('strong', {}, f ? f.p.title : it.title || it.sku), h('br'), h('small', {}, f ? f.v.option_label : it.label || ''), !line ? h('p', { class: 'pg-msg err', role: 'status' }, 'This item cannot be ordered online at the moment. Remove it to continue.') : null), h('td', {}, q),
        h('td', { class: 'num' }, line ? money(f.v.price.amount_minor * it.qty, f.v.price.currency, f.v.price.exponent) : '—'),
        h('td', {}, h('button', { class: 'btn ghost mini', type: 'button', 'aria-label': `Remove ${f ? f.p.title : it.sku}`, onclick: () => { const b = store.get(BAGKEY, []); b.splice(i, 1); store.set(BAGKEY, b); draw(); } }, 'Remove')));
    });
    const saveBtn = h('button', { class: 'btn ghost', type: 'button' }, saved ? 'Update my saved bag' : 'Save my bag');
    const out = h('div', { class: 'pg-note-box' });
    const showLink = (token) => { const url = `${location.origin}/preview/bag?recover=${token}`; out.replaceChildren(h('p', {}, 'Your bag is saved for 30 days. Anyone with this link can open it, so keep it private. We will not email you about it.'), h('input', { readonly: true, value: url, 'aria-label': 'Link to your saved bag', onfocus: (e) => e.target.select() }), h('button', { class: 'btn ghost mini', type: 'button', onclick: async () => { try { await api('public/cart/delete', { token }); } catch { /* already gone */ } store.set('sb_stage_saved', null); saved = null; draw(); say(msg, 'Your saved bag has been deleted.', false); } }, 'Delete saved bag')); };
    saveBtn.addEventListener('click', async () => { saveBtn.disabled = true; try { const r = await api('public/cart/save', { token: saved && saved.token, country: country(), items: items.map((i) => ({ sku: i.sku, quantity: i.qty })) }); saved = { token: r.recovery_token }; store.set('sb_stage_saved', saved); saveBtn.textContent = 'Update my saved bag'; showLink(r.recovery_token); say(msg, '', false); } catch (e) { say(msg, e.code === 'bad_request' || e.code === 'bad_items' ? 'This bag cannot be saved right now.' : e.message, true); } saveBtn.disabled = false; });
    if (saved) showLink(saved.token);
    root.replaceChildren(h('table', { class: 'tbl bag' }, h('thead', {}, h('tr', {}, h('th', {}, 'Item'), h('th', {}, 'Quantity'), h('th', { class: 'num' }, 'Price'), h('th', {}, h('span', { class: 'sr' }, 'Remove')))), h('tbody', {}, rows)),
      h('p', { class: 'bag-total' }, ok && cur ? h('span', {}, 'Subtotal ', h('strong', {}, money(total, cur.currency, cur.exponent))) : 'Subtotal shown when every item has a price.', h('small', { style: 'display:block;color:var(--muted)' }, 'Delivery is free. The server confirms the final total, tax and any promotion at checkout.')),
      h('div', { class: 'pg-cta' }, ok ? h('a', { class: 'btn', href: '/preview/checkout' }, 'Continue to secure checkout') : h('button', { class: 'btn', disabled: true, type: 'button' }, 'Continue to secure checkout'), saveBtn, h('a', { class: 'btn ghost', href: '/preview/shop' }, 'Keep browsing')), out);
  };
  await draw();
  const cs = await countrySelect(() => draw()); if (cs) $('#country').replaceChildren(cs);
}

/* ---------- checkout: server prices, one idempotent order, PayPal sandbox ---------- */
async function checkout() {
  const root = $('#checkout'), msg = $('#coMsg'), qs = new URLSearchParams(location.search);
  crumbs([['Home', '/preview-04'], ['Shop', '/preview/shop'], ['Bag', '/preview/bag'], ['Checkout']]);
  if (qs.get('paypal') === 'return') return finish(qs.get('token'));
  const items = store.get(BAGKEY, []).filter((x) => x && x.sku);
  if (!items.length) { root.replaceChildren(h('div', { class: 'pg-state' }, h('h2', {}, 'Your bag is empty.'), h('p', {}, 'There is nothing to pay for yet.'), h('div', { class: 'pd-actions' }, h('a', { class: 'btn', href: '/preview/shop' }, 'Browse instruments'), h('a', { class: 'btn ghost', href: '/preview/enquire?type=general' }, 'Ask about an instrument')))); return; }
  let cat; try { cat = await api(`storefront/catalogue?country=${country()}&code=${encodeURIComponent([...new Set(items.map((i) => i.code || codeOfSku(i.sku)))].join(','))}`); } catch { root.replaceChildren(h('div', { class: 'pg-state', role: 'status' }, h('h2', {}, 'Checkout is temporarily unavailable.'), h('p', {}, 'Your bag is kept on this device.'))); return; }
  const find = (sku) => { for (const p of cat.products || []) for (const v of p.variants || []) if (v.sku === sku) return { p, v }; return null; };
  if (!(cat.markets || []).some((m) => m.country === country())) { root.replaceChildren(h('div', { class: 'pg-state', role: 'status' }, h('h2', {}, 'We cannot deliver to this country yet.'), h('a', { class: 'btn ghost mini', href: '/preview/bag' }, 'Change country in the bag'))); return; }
  let subtotal = 0, cur = null, ok = true;
  const lines = items.map((it) => { const f = find(it.sku), live = f && f.v.price && (f.v.availability === 'in_stock' || f.v.availability === 'preorder'); if (!live) ok = false; else { subtotal += f.v.price.amount_minor * it.qty; cur = f.v.price; } return h('li', {}, h('span', {}, h('strong', {}, f ? f.p.title : it.sku), h('small', {}, `${f ? f.v.option_label : ''} × ${it.qty}`)), h('span', {}, live ? money(f.v.price.amount_minor * it.qty, f.v.price.currency, f.v.price.exponent) : 'Unavailable')); });
  if (!ok) { root.replaceChildren(h('div', { class: 'pg-state', role: 'status' }, h('h2', {}, 'Some items cannot be ordered online.'), h('p', {}, 'Please remove them in your bag to continue.'), h('a', { class: 'btn ghost mini', href: '/preview/bag' }, 'Back to the bag'))); return; }
  const summary = h('aside', { class: 'co-sum', 'aria-label': 'Order summary' }, h('h2', {}, 'Order summary'), h('ul', {}, lines), h('p', { class: 'co-row' }, h('span', {}, 'Subtotal'), h('span', { id: 'coSub' }, money(subtotal, cur.currency, cur.exponent))), h('p', { class: 'co-row' }, h('span', {}, 'Delivery'), h('span', {}, 'Free')), h('div', { id: 'coTotals', 'aria-live': 'polite' }, h('p', { class: 'pd-note' }, 'The server confirms the final total, tax and any promotion when you review the order.')), h('p', { class: 'pd-note' }, 'Test checkout: PayPal sandbox only. No real money is taken.'));
  const f = (id, label, attrs = {}) => h('div', { class: 'co-f' }, h('label', { for: id }, label, attrs.required ? h('span', { class: 'req', 'aria-hidden': 'true' }, ' *') : ''), h('input', { id, name: id, ...attrs }), h('p', { class: 'co-err', id: id + 'E', hidden: true }));
  const form = h('form', { id: 'coForm', novalidate: true, class: 'co-form' },
    h('fieldset', {}, h('legend', {}, 'Contact'), f('coEmail', 'Email', { type: 'email', required: true, autocomplete: 'email', inputmode: 'email' }), f('coName', 'Full name', { required: true, autocomplete: 'name' })),
    h('fieldset', {}, h('legend', {}, 'Delivery address'), h('p', { class: 'pd-note' }, `Delivering to ${new Intl.DisplayNames(['en-GB'], { type: 'region' }).of(country())}. `, h('a', { href: '/preview/bag' }, 'Change country')), f('coLine1', 'Address', { required: true, autocomplete: 'address-line1' }), f('coLine2', 'Address line 2 (optional)', { autocomplete: 'address-line2' }), f('coCity', 'Town or city', { required: true, autocomplete: 'address-level2' }), f('coRegion', 'County or state (optional)', { autocomplete: 'address-level1' }), f('coPost', 'Postcode', { required: true, autocomplete: 'postal-code' })),
    h('fieldset', {}, h('legend', {}, 'Promotion'), f('coCode', 'Promotion code (optional)', { autocomplete: 'off' })),
    h('p', { id: 'coMsg2', class: 'pg-msg', hidden: true, role: 'alert' }), h('button', { class: 'btn', type: 'submit', id: 'coGo' }, 'Review order'));
  root.replaceChildren(h('div', { class: 'co' }, form, summary));
  // A signed-in customer gets their details and saved addresses offered; guests are never asked to register.
  api('account/overview').then(async (me) => {
    if (me.email && !$('#coEmail').value) $('#coEmail').value = me.email; if (me.full_name && !$('#coName').value) $('#coName').value = me.full_name;
    const a = await api('account/addresses'), list = (a.items || []).filter((x) => x.country === country());
    if (list.length) { const sel = h('select', { id: 'coSaved', 'aria-label': 'Use a saved address' }, h('option', { value: '' }, 'Choose a saved address'), list.map((x, i) => h('option', { value: i }, [x.label, x.line1, x.city, x.postcode].filter(Boolean).join(', ')))); sel.addEventListener('change', () => { const x = list[+sel.value]; if (!x) return; $('#coName').value = x.full_name || $('#coName').value; $('#coLine1').value = x.line1 || ''; $('#coLine2').value = x.line2 || ''; $('#coCity').value = x.city || ''; $('#coRegion').value = x.region || ''; $('#coPost').value = x.postcode || ''; }); form.querySelectorAll('fieldset')[1].insertBefore(sel, form.querySelectorAll('fieldset')[1].children[1]); }
  }).catch(() => {}); // signed out or unavailable: guest checkout carries on
  const val = (id) => $('#' + id).value.trim(), errs = {};
  const flag = (id, text) => { const e = $('#' + id + 'E'), i = $('#' + id); e.textContent = text; e.hidden = !text; if (text) { i.setAttribute('aria-invalid', 'true'); i.setAttribute('aria-describedby', id + 'E'); } else { i.removeAttribute('aria-invalid'); i.removeAttribute('aria-describedby'); } return !text; };
  form.addEventListener('submit', async (e) => {
    e.preventDefault(); const box = $('#coMsg2'); say(box, '', false);
    const checks = [['coEmail', /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(val('coEmail')), 'Enter an email address such as name@example.com.'], ['coName', val('coName').length > 1, 'Enter your full name.'], ['coLine1', val('coLine1').length > 2, 'Enter the first line of your address.'], ['coCity', val('coCity').length > 1, 'Enter your town or city.'], ['coPost', val('coPost').length > 2, 'Enter your postcode.']];
    let first = null; for (const [id, good, text] of checks) { if (!flag(id, good ? '' : text) && !first) first = id; }
    if (first) { $('#' + first).focus(); return; }
    const body = { country: country(), email: val('coEmail'), full_name: val('coName'), discount_code: val('coCode'), return_path: '/preview/checkout', shipping: { line1: val('coLine1'), line2: val('coLine2'), city: val('coCity'), region: val('coRegion'), postcode: val('coPost') }, referral_code: window.SBAttr ? window.SBAttr.referral() || undefined : undefined, attribution: window.SBAttr ? window.SBAttr.get() : undefined, items: items.map((i) => ({ sku: i.sku, quantity: i.qty })) };
    // The same request keeps the same key, so a double click or retry cannot create two orders.
    const fp = JSON.stringify(body); let att = store.get('sb_stage_attempt', null);
    if (!att || att.fingerprint !== fp || Date.now() - att.at > 25 * 60000) { att = { fingerprint: fp, at: Date.now(), key: [...crypto.getRandomValues(new Uint8Array(24))].map((b) => b.toString(16).padStart(2, '0')).join('') }; store.set('sb_stage_attempt', att); }
    body.idempotency_key = att.key; const go = $('#coGo'); go.disabled = true; go.textContent = 'Checking prices and stock…';
    try {
      const o = await api('checkout/orders', body); store.set('sb_stage_order', { number: o.number, token: o.tracking_token, paypal: o.paypal_order_id });
      const m = (n) => money(n, o.currency, o.exponent);
      $('#coTotals').replaceChildren(o.discount_minor ? h('p', { class: 'co-row' }, h('span', {}, 'Discount'), h('span', {}, '−' + m(o.discount_minor))) : '', h('p', { class: 'co-row co-total' }, h('strong', {}, 'Total'), h('strong', {}, m(o.total_minor))), h('p', { class: 'pd-note' }, `Order ${o.number}` + (o.has_preorder ? '. Includes a pre-order item.' : '')), h('a', { class: 'btn', href: o.approve_url, id: 'coPay' }, 'Pay with PayPal sandbox'));
      go.textContent = 'Review order again'; go.disabled = false; $('#coPay').focus();
    } catch (er) { if (er.code === 'idempotency_conflict' || er.code === 'order_not_open') store.set('sb_stage_attempt', null); say(box, er.message || 'We could not review this order. Please check your details and try again.', true); go.textContent = 'Review order'; go.disabled = false; box.focus?.(); }
  });
  if (qs.get('paypal') === 'cancel') say($('#coMsg2'), 'Payment was cancelled. You have not been charged.', false);
  async function finish(pid) {
    root.replaceChildren(h('div', { class: 'pg-state', role: 'status' }, h('p', {}, 'Confirming your payment…')));
    const order = store.get('sb_stage_order', null);
    try {
      const r = await api('checkout/capture', { paypal_order_id: pid || '' }), paid = r.status === 'paid' || r.status === 'fulfilled';
      if (paid) { store.set(BAGKEY, []); store.set('sb_stage_attempt', null); }
      root.replaceChildren(h('div', { class: 'pg-state', role: 'status' }, h('h2', {}, paid ? 'Test payment received' : 'Payment is being checked'), h('p', {}, `Order ${r.number}` + (paid ? ' is paid. No real money was taken.' : ' is not confirmed yet. Please do not pay again.')), h('div', { class: 'pd-actions' }, order && order.token && order.number === r.number ? h('a', { class: 'btn mini', href: `/preview/track?o=${encodeURIComponent(r.number)}#t=${order.token}` }, 'Track this order') : null, h('a', { class: 'btn ghost mini', href: '/preview/account' }, 'View your orders'), h('a', { class: 'btn ghost mini', href: '/preview/shop' }, 'Continue browsing'))));
      history.replaceState(null, '', '/preview/checkout');
    } catch (er) { root.replaceChildren(h('div', { class: 'pg-state', role: 'alert' }, h('h2', {}, 'We could not confirm the payment.'), h('p', {}, er.message || 'Please try again.'), order ? h('p', {}, 'Order reference ' + order.number) : '', h('a', { class: 'btn ghost mini', href: '/preview/bag' }, 'Back to the bag'))); }
  }
}

/* ---------- guest order tracking ---------- */
// Official tracking pages, each opened and checked on the carrier's own site on 17 Dec 2026 (DPD, UPS and FedEx could not be verified, so they show name and number only). The page address is only shown for a carrier on this list; any other carrier shows its name and number only.
const CARRIERS = [['evri', 'Evri', 'https://www.evri.com/track-a-parcel'], ['royal mail', 'Royal Mail', 'https://www.royalmail.com/track-your-item'], ['parcelforce', 'Parcelforce', 'https://www.parcelforce.com/track-trace'], ['dhl', 'DHL', 'https://www.dhl.com/gb-en/home/tracking.html']];
const carrierLink = (name) => { const n = String(name || '').toLowerCase(); const c = CARRIERS.find(([k]) => new RegExp('(^|[^a-z])' + k + '([^a-z]|$)').test(n)); return c ? c[2] : null; };
const ORDER_STATUS = { pending_payment: ['Awaiting payment', 'We have not yet received payment for this order.'], paid: ['Payment received', 'Your payment is confirmed and we are preparing your order.'], payment_review: ['Payment being checked', 'We are checking your payment and will update this page.'], fulfilled: ['Dispatched', 'Your order has been handed to the carrier.'], cancelled: ['Cancelled', 'This order was cancelled.'], expired: ['Expired', 'Payment was not completed in time, so this order was closed.'], partially_refunded: ['Partly refunded', 'Part of this order has been refunded.'], refunded: ['Refunded', 'This order has been refunded.'] };
const EVENT_STATUS = { label_created: 'Label created', in_transit: 'In transit', out_for_delivery: 'Out for delivery', delivered: 'Delivered', delivery_problem: 'Delivery problem', returned_to_sender: 'Returned to sender' };
const fmtDate = (v) => { const d = new Date(v); return isNaN(d) ? '' : d.toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' }); };
async function track() {
  const root = $('#track');
  crumbs([['Home', '/preview-04'], ['Customer support', '/preview/faq'], ['Track your order']]);
  const q = new URLSearchParams(location.search), hash = new URLSearchParams(location.hash.replace(/^#/, ''));
  const first = { o: (q.get('o') || '').trim().toUpperCase().slice(0, 40), t: (hash.get('t') || '').trim().toLowerCase().slice(0, 100) };
  // The code is read once and then removed from the address bar and history, so it is not kept in a bookmark or shared by mistake.
  if (location.search || location.hash) history.replaceState(null, '', location.pathname);
  const msg = h('p', { class: 'pg-msg', hidden: true, role: 'alert' }), out = h('div', { class: 'pg-trk', tabindex: '-1' });
  const num = input({ name: 'o', required: true, autocomplete: 'off', autocapitalize: 'characters', spellcheck: 'false', maxlength: 40, value: first.o });
  const code = input({ name: 't', required: true, autocomplete: 'off', spellcheck: 'false', maxlength: 100, 'aria-describedby': 'trkHint', value: first.t });
  const go = h('button', { class: 'btn', type: 'submit' }, 'Track order');
  const form = h('form', { class: 'pg-form', novalidate: true }, field('Order number', num), field('Tracking code', code), h('p', { class: 'hint', id: 'trkHint' }, 'Your tracking code is in your order confirmation email. It is not the carrier’s parcel number.'), go);
  const failed = 'We could not find an order with those details. Please check the order number and tracking code, or use the link in your email. If you need help, contact us and quote your order number.';
  const draw = (d) => {
    const st = ORDER_STATUS[d.status] || [String(d.status || ''), ''];
    const items = h('ul', { class: 'pg-trk-items' }, (d.items || []).map((i) => h('li', {}, `${i.quantity} × ${i.title}${i.option ? ' (' + i.option + ')' : ''}${i.preorder ? ' – made to order' : ''}`)));
    const ships = (d.shipments || []).map((s) => {
      const link = carrierLink(s.carrier);
      return h('section', { class: 'pg-trk-ship' },
        h('h3', {}, s.carrier ? 'Sent with ' + s.carrier : 'Shipment'),
        s.shipped_at ? h('p', {}, 'Handed to the carrier: ' + fmtDate(s.shipped_at)) : null,
        s.tracking_number ? h('p', {}, 'Carrier tracking number: ', h('strong', {}, s.tracking_number)) : h('p', {}, 'The carrier tracking number has not been added yet.'),
        link && s.tracking_number ? h('p', {}, h('a', { class: 'btn ghost mini', href: link, target: '_blank', rel: 'noopener noreferrer' }, `Open ${s.carrier} tracking (opens in a new tab)`)) : null,
        (s.items || []).length ? h('p', { class: 'hint' }, 'In this parcel: ' + s.items.map((i) => `${i.quantity} × ${i.title}`).join(', ')) : null,
        (s.events || []).length ? h('div', {}, h('h4', {}, 'Delivery notes from our dispatch team'), h('ol', { class: 'pg-trk-events' }, s.events.map((e) => h('li', {}, h('strong', {}, EVENT_STATUS[e.status] || e.status), ' ', h('span', { class: 'hint' }, fmtDate(e.at)))))) : null);
    });
    out.replaceChildren(
      h('h2', {}, 'Order ' + d.number),
      h('section', { class: 'pg-trk-order' }, h('h3', {}, 'Order status (our records)'), h('p', {}, h('strong', {}, st[0]), st[1] ? ' – ' + st[1] : ''),
        d.created_at ? h('p', { class: 'hint' }, 'Placed: ' + fmtDate(d.created_at) + (d.paid_at ? ' · Paid: ' + fmtDate(d.paid_at) : '')) : null, items),
      ships.length ? h('div', {}, h('h3', {}, 'Delivery'), h('p', { class: 'hint' }, 'Delivery notes are added by our team and may lag behind the carrier. For the live position of your parcel, use the carrier’s own tracking page.'), ships)
        : h('p', { class: 'pg-state' }, d.status === 'fulfilled' ? 'Your order is dispatched. The carrier details will appear here once we add them.' : 'No parcel has been sent yet. Delivery details will appear here once your order is dispatched.'));
    out.focus();
  };
  const run = async () => {
    const o = num.value.trim().toUpperCase(), t = code.value.trim().toLowerCase();
    say(msg, '', false); out.replaceChildren();
    if (!o || !t) { say(msg, 'Please enter both your order number and your tracking code.', true); return; }
    go.disabled = true; go.textContent = 'Checking…';
    try { draw(await api('checkout/track', { number: o, token: t })); code.value = ''; }
    catch (er) { say(msg, er.status === 404 ? failed : er.code === 'too_many_requests' ? 'Too many attempts. Please wait a few minutes and try again.' : 'We could not check this order just now. Please try again shortly.', true); }
    finally { go.disabled = false; go.textContent = 'Track order'; }
  };
  form.addEventListener('submit', (e) => { e.preventDefault(); run(); });
  root.replaceChildren(form, msg, out);
  if (first.o && first.t) run();
}

const PAGES = { shop, product, enquire, service, account, bag, checkout, track };
const page = document.body.dataset.page; if (PAGES[page]) PAGES[page]().catch(() => { const r = $('main .wrap'); if (r) r.append(h('div', { class: 'pg-state', role: 'status' }, h('h2', {}, 'This page is temporarily unavailable.'), h('p', {}, 'Please try again shortly.'))); });
