// Customer forms and the trade account. Prices and decisions come from the server; this only shows and sends.
import { botCheck, botToken, NEEDS_BOT } from '/portal/bot.js';
const view = document.getElementById('view'), msg = document.getElementById('msg');
function h(tag, props = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v === undefined || v === null || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k !== 'value') el.setAttribute(k, v === true ? '' : v);
  }
  el.append(...kids.flat().filter((x) => x !== null && x !== undefined && x !== false));
  if (props.value !== undefined) el.value = props.value;
  return el;
}
const WORDS = { bad_email: 'Please check the email address.', bad_request: 'Please check the details and try again.', too_many_requests: 'Too many attempts. Please wait a while.',
  not_found: 'We could not match that order number and email address.', weak_password: 'Use at least 12 characters for the password.', wrong_email_or_password: 'Wrong email or password.',
  already_applied: 'You have already applied.', bad_items: 'Enter a quantity for at least one item.', country_not_supported: 'Online trade pricing is not available for that country yet.',
  quotation_not_open: 'That quotation is no longer open.', quotation_expired: 'That quotation has expired.', database_not_configured: 'This test site is not connected yet.',
  bot_check_failed: 'Please complete the security check and try again.', too_large: 'That file is larger than 5 MB.', not_an_image: 'Please choose a JPG, PNG or WebP photograph.', too_many_images: 'Four photographs have already been received.',
  unsupported_file: 'Please choose a PDF, JPG, PNG or WebP file.', upload_expired: 'The upload time has passed. Send the request again to add photographs.', reset_failed: 'The password could not be changed. Ask for a new reset link.' };
const say = (text, bad = false) => { msg.textContent = text; msg.className = bad ? 'err' : ''; if (text) msg.scrollIntoView({ block: 'nearest' }); };
async function api(path, body, retried = false) {
  if (body !== undefined && NEEDS_BOT.has(path)) body = { ...body, turnstile_token: botToken() };
  const res = await fetch('/api/v1/' + path, body === undefined ? {} : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  if (res.status === 401 && path.startsWith('trade/') && path !== 'trade/login' && path !== 'trade/refresh' && !retried && (await fetch('/api/v1/trade/refresh', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' })).ok) return api(path, body === undefined ? undefined : { ...body }, true);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) { const e = new Error(WORDS[data.error] ?? 'Something went wrong. Please try again.'); e.status = res.status; throw e; }
  return data;
}
const submit = (fn) => async (event) => {
  event.preventDefault();
  const b = event.submitter ?? event.currentTarget;
  b.disabled = true; say('');
  try { await fn(); } catch (e) { say(e.message, true); } finally { b.disabled = false; }
};
const field = (label, el) => h('label', {}, label, el);
const input = (props = {}) => h('input', props);
const select = (list, value) => h('select', { value }, list.map(([v, t]) => h('option', { value: v }, t)));
const draw = (...nodes) => view.replaceChildren(...nodes.flat().filter(Boolean));
const money = (minor, currency, exponent) => new Intl.NumberFormat('en-GB', { style: 'currency', currency }).format(minor / 10 ** exponent);
const words = (s) => String(s).replace(/_/g, ' ');

const KINDS = [['wholesale', 'Wholesale or trade enquiry'], ['quote', 'Request a quotation'], ['oem', 'OEM / private label manufacturing'], ['sample', 'Sample request'],
  ['academy', 'Academy partnership'], ['distributor', 'Distributor application'], ['rep', 'Sales representative application'], ['ambassador', 'Ambassador application'], ['affiliate', 'Affiliate application'], ['general', 'Other question']];
const EXTRA = {
  oem: [['instrument', 'Instrument type'], ['steel', 'Steel'], ['size', 'Size'], ['finish', 'Finish'], ['branding', 'Logo and branding'], ['packaging', 'Packaging'], ['quantity', 'Quantity'], ['timeline', 'When you need it']],
  sample: [['instrument', 'Which instruments'], ['quantity', 'Quantity']], academy: [['students', 'Students per year'], ['branding', 'Academy branding wanted']],
  distributor: [['territory', 'Countries or regions']], rep: [['territory', 'Countries or regions']], ambassador: [['social', 'Social media accounts']], affiliate: [['social', 'Website or social accounts']]
};

function enquire() {
  const wanted = new URLSearchParams(location.search).get('type');
  const kind = select(KINDS, KINDS.some(([k]) => k === wanted) ? wanted : 'wholesale'), extra = h('div');
  const f = { name: input({ required: true, autocomplete: 'name' }), company: input({ autocomplete: 'organization' }), email: input({ type: 'email', required: true, autocomplete: 'email' }),
    phone: input({ type: 'tel', autocomplete: 'tel' }), country: input({ maxlength: 2, placeholder: 'GB', autocomplete: 'country' }), message: h('textarea', { rows: 4 }) };
  const consent = input({ type: 'checkbox' }), trap = input({ tabindex: -1, autocomplete: 'off', class: 'hp', 'aria-hidden': 'true' });
  let details = {};
  const fields = () => { details = Object.fromEntries((EXTRA[kind.value] ?? []).map(([k]) => [k, input()])); extra.replaceChildren(...(EXTRA[kind.value] ?? []).map(([k, label]) => field(label, details[k]))); };
  kind.addEventListener('change', fields); fields();
  draw(h('p', {}, 'Samples are prepared within 2 to 3 weeks and bulk manufacturing takes 4 to 6 weeks. Wholesale and private label orders are paid 50% in advance and 50% at shipment.'),
    h('form', { onsubmit: submit(async () => {
      const r = await api('public/enquiry', { kind: kind.value, ...Object.fromEntries(Object.entries(f).map(([k, el]) => [k, el.value])),
        details: Object.fromEntries(Object.entries(details).map(([k, el]) => [k, el.value])), consent_marketing: consent.checked, website_url: trap.value });
      draw(h('div', { class: 'card' }, h('h2', {}, 'Thank you'), h('p', {}, r.number ? `Your reference is ${r.number}. We will reply by email.` : 'We will reply by email.')));
    }) }, field('What is this about?', kind), field('Your name', f.name), field('Company', f.company), field('Email', f.email), field('Phone', f.phone), field('Country code', f.country), extra,
      field('Message', f.message), h('label', {}, consent, 'Send me product news and offers (optional)'), trap, h('button', {}, 'Send enquiry')));
}

function photoForm({ number, upload }) {
  const file = input({ type: 'file', accept: 'image/jpeg,image/png,image/webp', required: true }), list = h('ul');
  return h('form', { class: 'card', onsubmit: submit(async () => {
    const chosen = file.files[0];
    const res = await fetch(`/api/v1/public/case-photo?case=${number}&expires=${upload.expires}`, { method: 'POST', headers: { 'X-Upload-Token': upload.token }, body: chosen });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(WORDS[data.error] ?? 'The photograph could not be sent. Please try again.');
    list.append(h('li', {}, `${chosen.name} received`)); file.value = '';
  }) }, h('h2', {}, 'Add photographs (optional)'), h('p', { class: 'muted' }, 'Up to four JPG, PNG or WebP files, 5 MB each.'), field('Photograph', file), h('button', {}, 'Send photograph'), list);
}

function service() {
  const kind = select([['return', 'Return within 30 days'], ['warranty', 'Manufacturing defect (lifetime warranty)']]);
  const order = input({ required: true, placeholder: 'SB-100001' }), email = input({ type: 'email', required: true }), reason = h('textarea', { rows: 4, required: true, minlength: 5 });
  draw(h('p', {}, 'Retail items can be returned within 30 days. Manufacturing defects are covered for life and replaced with a new piece.'),
    h('form', { onsubmit: submit(async () => {
      const r = await api('public/case', { kind: kind.value, order_number: order.value, email: email.value, reason: reason.value });
      draw(h('div', { class: 'card' }, h('h2', {}, 'Request received'), h('p', {}, `Reference ${r.number}. ${r.within_window ? 'We will email the next step.' : 'This is outside the 30-day period; we will review it and reply.'}`)), r.upload && photoForm(r));
    }) }, field('Request type', kind), field('Order number', order), field('Email used on the order', email), field('What happened?', reason), h('button', {}, 'Send request')));
}

/* ---------- back-in-stock and OEM request (staging test pages; the public product page form is a later frontend step) ---------- */
function notify() {
  const email = input({ type: 'email', required: true, autocomplete: 'email' }), sku = input({ required: true, placeholder: 'SB-XXX-000-A', maxlength: 50 });
  draw(h('p', {}, 'Tell us the item and your email and we will write once when it is back in stock.'),
    h('form', { class: 'card', onsubmit: submit(async () => {
      await api('public/back-in-stock', { email: email.value, sku: sku.value.trim() });
      draw(h('div', { class: 'card' }, h('h2', {}, 'Thank you'), h('p', {}, 'If this item is out of stock we will email you once when it returns.')));
    }) }, field('Item code (SKU)', sku), field('Email', email), h('button', {}, 'Tell me when it is back')));
}
function oemFiles({ number, upload }) {
  const file = input({ type: 'file', accept: 'application/pdf,image/jpeg,image/png,image/webp', required: true }), list = h('ul');
  return h('form', { class: 'card', onsubmit: submit(async () => {
    const chosen = file.files[0];
    const res = await fetch(`/api/v1/public/oem-file?request=${number}&expires=${upload.expires}`, { method: 'POST', headers: { 'X-Upload-Token': upload.token }, body: chosen });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(WORDS[data.error] ?? 'The file could not be sent. Please try again.');
    list.append(h('li', {}, `${chosen.name} received`)); file.value = '';
  }) }, h('h2', {}, 'Add drawings or logos (optional)'), h('p', { class: 'muted' }, 'Up to six PDF, JPG, PNG or WebP files, 8 MB each.'), field('File', file), h('button', {}, 'Send file'), list);
}
function oem() {
  const f = Object.fromEntries(['name', 'company', 'email', 'phone', 'country', 'website', 'model_ref', 'steel', 'size', 'finish', 'logo_note', 'packaging', 'quantity'].map((k) => [k, input({ required: ['name', 'email', 'quantity'].includes(k), ...(k === 'country' ? { maxlength: 2, value: 'GB' } : {}), ...(k === 'quantity' ? { type: 'number', min: 1, inputmode: 'numeric' } : {}), ...(k === 'email' ? { type: 'email' } : {}) })]));
  const notes = h('textarea', { rows: 4 });
  draw(h('p', {}, 'Private label and OEM: tell us the model, steel, size, finish, logo and packaging you want. Samples are prepared within 2 to 3 weeks and bulk manufacturing takes 4 to 6 weeks.'),
    h('form', { class: 'card', onsubmit: submit(async () => {
      const r = await api('public/configurator', { ...Object.fromEntries(Object.entries(f).map(([k, el]) => [k, el.value])), notes: notes.value });
      draw(h('div', { class: 'card' }, h('h2', {}, 'Request received'), h('p', {}, `Your reference is ${r.number}. We will reply by email.`)), r.upload ? oemFiles(r) : null);
    }) }, field('Your name', f.name), field('Company', f.company), field('Email', f.email), field('Phone', f.phone), field('Country code', f.country), field('Website or social page', f.website),
      field('Model or reference', f.model_ref), field('Steel', f.steel), field('Size', f.size), field('Finish', f.finish), field('Logo and engraving', f.logo_note), field('Packaging', f.packaging), field('Quantity', f.quantity), field('Notes', notes), h('button', {}, 'Send request')));
}

/* ---------- trade account ---------- */
function signedOut() {
  const email = input({ type: 'email', required: true, autocomplete: 'username' }), password = input({ type: 'password', required: true, autocomplete: 'current-password' });
  const email2 = input({ type: 'email', required: true, autocomplete: 'username' }), password2 = input({ type: 'password', required: true, minlength: 12, autocomplete: 'new-password' });
  const forgot = h('button', { type: 'button', class: 'alt', onclick: submit(async () => {
    if (!email.value) throw new Error('Enter your email above first.');
    await api('trade/forgot', { email: email.value }); say('If that address has a login, we have emailed a reset link.');
  }) }, 'Forgot password');
  draw(h('form', { class: 'card', onsubmit: submit(async () => { await api('trade/login', { email: email.value, password: password.value }); await trade(); }) }, h('h2', {}, 'Sign in'), field('Email', email), field('Password', password), h('button', {}, 'Sign in'), forgot),
    h('form', { class: 'card', onsubmit: submit(async () => { await api('trade/register', { email: email2.value, password: password2.value }); password2.value = ''; say('Check your email to confirm the address, then sign in.'); }) }, h('h2', {}, 'Create a trade login'), field('Business email', email2), field('Password (12 characters or more)', password2), h('button', {}, 'Create login')));
}
function applyForm() {
  const f = { company: input({ required: true }), name: input({ required: true }), phone: input({ type: 'tel' }), country: input({ maxlength: 2, value: 'GB' }), website: input(), message: h('textarea', { rows: 3 }) };
  const kind = select([['trade', 'Barbershop, salon or retailer'], ['distributor', 'Distributor'], ['academy', 'Academy'], ['private_label', 'Private label brand']]);
  draw(h('form', { class: 'card', onsubmit: submit(async () => { await api('trade/apply', { kind: kind.value, ...Object.fromEntries(Object.entries(f).map(([k, el]) => [k, el.value])) }); await trade(); }) },
    h('h2', {}, 'Apply for a trade account'), field('Business type', kind), field('Company name', f.company), field('Your name', f.name), field('Phone', f.phone), field('Country code', f.country), field('Website or social page', f.website), field('About your business', f.message), h('button', {}, 'Apply')));
}
async function trade(country) {
  let me;
  try { me = await api('trade/me'); } catch (e) { if (e.status === 401) return signedOut(); throw e; }
  const out = h('button', { type: 'button', class: 'alt', onclick: submit(async () => { await api('trade/logout', {}); signedOut(); }) }, 'Sign out');
  if (!me.business) { applyForm(); return view.append(out); }
  if (me.business.status !== 'approved') return draw(h('div', { class: 'card' }, h('h2', {}, me.business.name), h('p', {}, me.business.status === 'pending' || me.business.status === 'verified' ? 'Your application is being reviewed.' : 'This account is not active. Please contact us.')), out);
  const chosen = country ?? (me.markets.some((m) => m.country === 'GB') ? 'GB' : me.markets[0]?.country);
  const market = me.markets.find((m) => m.country === chosen);
  const [catalogue, history] = await Promise.all([api('trade/catalogue?country=' + chosen), api('trade/history')]);
  const where = select(me.markets.map((m) => [m.country, `${m.country} (${m.currency})`]), chosen);
  where.addEventListener('change', () => trade(where.value).catch((e) => say(e.message, true)));
  const rows = catalogue.items.map((i) => ({ i, qty: input({ type: 'number', min: 1, max: 100000, inputmode: 'numeric', 'aria-label': `Quantity of ${i.sku}` }) }));
  draw(h('p', {}, h('b', {}, me.business.name)), field('Delivery country', where),
    h('h2', {}, 'Order in bulk'), h('p', { class: 'muted' }, 'Mix any products. Enter quantities and ask for a quotation; we confirm every price before it is final.'),
    h('form', { onsubmit: submit(async () => {
      const r = await api('trade/quote', { country: chosen, items: rows.filter((x) => x.qty.value).map((x) => ({ sku: x.i.sku, quantity: x.qty.value })) });
      await trade(chosen); say(`Quotation ${r.number} requested. We will email it after checking.`);
    }) }, rows.map((x) => h('div', { class: 'card row' }, h('div', {}, h('b', {}, x.i.title), h('br'), `${x.i.option_label} · ${x.i.sku}`, h('br'),
      h('span', { class: 'muted' }, x.i.tiers.length ? x.i.tiers.map((t) => `${t.min_qty}+: ${money(t.unit_minor, market.currency, market.exponent)}`).join(' · ') : 'Price on quotation')), x.qty)), h('button', {}, 'Request quotation')),
    h('h2', {}, 'Quotations'), history.quotations.length === 0 ? h('p', { class: 'muted' }, 'None yet.') : history.quotations.map((q) => h('div', { class: 'card' },
      h('p', {}, `${q.number} · ${q.status === 'draft' ? 'being prepared' : words(q.status)}${q.total_minor === null ? '' : ' · ' + money(q.total_minor, q.currency, q.exponent)}`),
      q.total_minor !== null && h('p', {}, h('a', { href: '/api/v1/trade/quotation.pdf?id=' + q.id }, 'Download PDF')),
      q.status === 'sent' && h('div', { class: 'row' }, [true, false].map((yes) => h('button', { type: 'button', class: yes ? null : 'alt', onclick: submit(async () => {
        if (!window.confirm(yes ? `Accept ${q.number}? 50% is payable in advance.` : `Decline ${q.number}?`)) return;
        await api('trade/decide', { id: q.id, accept: yes }); await trade(chosen);
      }) }, yes ? 'Accept' : 'Decline'))))),
    h('h2', {}, 'Orders and samples'), history.orders.length === 0 ? h('p', { class: 'muted' }, 'None yet.') : history.orders.map((o) => h('div', { class: 'card' },
      h('p', {}, h('b', {}, o.number), ` · ${o.title}`), h('p', {}, `Stage: ${words(o.stage)}${o.due_on ? ' · expected by ' + o.due_on : ''}${o.tracking_number ? ' · tracking ' + o.tracking_number : ''}`),
      o.total_minor > 0 && h('p', {}, `Total ${money(o.total_minor, o.currency, o.exponent)} · received ${money(o.paid_minor, o.currency, o.exponent)}`))), out);
}

// A reset link arrives with a one-time session after "#". It is removed from the address bar at once.
function newPassword(token) {
  const password = input({ type: 'password', required: true, minlength: 12, autocomplete: 'new-password' });
  draw(h('form', { class: 'card', onsubmit: submit(async () => {
    await api('trade/reset', { access_token: token, password: password.value });
    password.value = ''; signedOut(); say('Password changed. Sign in with the new password.');
  }) }, h('h2', {}, 'Choose a new password'), field('New password (12 characters or more)', password), h('button', {}, 'Save password')));
}
function tradeStart() {
  const link = new URLSearchParams(location.hash.slice(1));
  if (link.get('error_code')) {
    // An expired, invalid or already used email link: say so plainly and offer the way forward (the code is in the page address, never sent anywhere).
    history.replaceState(null, '', location.pathname);
    return Promise.resolve(trade()).then(() => say('That email link is invalid, has expired or was already used. Use "Forgot password" to get a new one.', true));
  }
  if (link.get('type') !== 'recovery' || !link.get('access_token')) return trade();
  history.replaceState(null, '', location.pathname);
  return newPassword(link.get('access_token'));
}

const PAGES = { enquire, service, notify, oem, trade: tradeStart };
Promise.resolve(botCheck(document.querySelector('main')).then(() => PAGES[document.body.dataset.page]())).catch((e) => say(e.message, true));
