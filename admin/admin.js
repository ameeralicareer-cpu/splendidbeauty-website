// Admin screens. All permission checks happen on the server; this only shows and sends data.
// Data is always inserted as text, never as HTML.
import businessScreens from './business.js';
import operationsScreens from './operations.js';
import catalogueScreens from './catalogue.js';
import { botCheck, botTokenWait } from '/portal/bot.js';
const view = document.getElementById('view'), msg = document.getElementById('msg'), tabs = document.getElementById('tabs'), signout = document.getElementById('signout');
let me = null, look = null;

function h(tag, props = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v === undefined || v === null || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'value') continue;
    else el.setAttribute(k, v === true ? '' : v);
  }
  el.append(...kids.flat().filter((x) => x !== null && x !== undefined && x !== false));
  if (props.value !== undefined && props.value !== null) el.value = props.value;
  return el;
}
const say = (text, bad = false) => { msg.textContent = text; msg.className = bad ? 'err' : ''; if (text) msg.scrollIntoView({ block: 'nearest' }); };
const WORDS = { category_too_deep: 'Categories can only go two levels deep. Choose a top-level category as the parent.', bad_filter: 'That search option is not valid.', invalid_value: 'A value is missing or not valid. Check the form and try again.', bad_request: 'Something in the form is missing or not valid. Check it and try again.',
  recent_sign_in_required: 'For safety, please sign in again with your two-step code, then repeat this.', bad_currency_exponent: 'That currency cannot be used here.',
  preconditions_not_confirmed: 'Tick all four checks first.', unknown_market: 'That country is not set up.', wrong_email_or_password: 'Wrong email or password.', not_a_staff_account: 'This account has no staff role.', bad_code: 'That code did not work.',
  not_authorised: 'Your role does not allow this.', steel_confirmation_required: 'Tick "certificate checked" to assign a steel grade.',
  sign_in_required: 'Please sign in again.', temporarily_unavailable: 'The service is busy for a moment. Your sign-in is kept: please try again.', two_factor_required: 'Please sign in again.', database_not_configured: 'The database is not connected yet. Follow the setup guide.',
  too_many_requests: 'Too many attempts. Please wait a few minutes.', upload_failed: 'The upload failed. Please try again.', not_an_image: 'That file is not a JPG, PNG or WebP picture.',
  misconfigured: 'Server settings are missing or unsafe. Follow the setup guide.', already_exists: 'That already exists.', order_not_paid: 'Only a correctly paid order can be dispatched.',
  quotation_incomplete: 'Every line needs a price before approval.', quotation_locked: 'This quotation can no longer be edited.', quotation_not_approved: 'The owner must approve this quotation first.',
  advance_not_received: 'Record the 50% advance before starting production.', balance_not_received: 'Record the full balance before shipping.', tracking_required: 'Enter the tracking number.',
  wrong_stage_order: 'That step is not next.', payment_exceeds_total: 'That is more than the order total.', commission_required: 'Enter the agreed commission before approving.',
  territory_taken: 'Another partner already holds that territory exclusively.', nothing_to_pay: 'There is no approved commission to pay.', reference_required: 'Enter the payment reference.',
  inspection_required: 'Add the inspection record first.', bad_refund_amount: 'The refund must be more than zero and within the order total.', unknown_item: 'That SKU was not found.', bad_items: 'Check the item lines.', bad_quantity: 'Check the quantities.', trade_account_required: 'This customer has no trade account.', country_not_supported: 'Switch that country on under Prices first.' };

/** A plain-English sentence for any error code, so a raw code never reaches the screen. */
const plain = (code) => WORDS[code] ?? (typeof code === 'string' && /^[a-z0-9]+(_[a-z0-9]+)*$/.test(code) ? code.replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase()) + '.' : (code ?? 'Request failed'));
/* ---------- session: quiet refresh, warning, safe re-sign-in ---------- */
const NETWORK = 'Connection problem. Nothing was lost: your changes are still on the screen. Check your connection and try again.';
let refreshing = null, sessionEnds = 0, lastRefresh = Date.now(), lastActivity = Date.now(), dirty = false;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
/** Only one tab at a time may spend the rotating refresh token. */
const exclusively = (fn) => (navigator.locks?.request ? navigator.locks.request('sb-admin-refresh', fn) : fn());
const stamp = (key, value) => { try { return value === undefined ? Number(localStorage.getItem(key) || 0) : localStorage.setItem(key, String(value)); } catch { return 0; } };
/** Swaps the refresh cookie for a new access token (once at a time, across tabs). Never raises the two-step level.
 *  Answers 'ok', 'gone' (the sign-in really ended) or 'offline' (a temporary fault: keep the session and the screen). */
const refreshSession = () => (refreshing ??= exclusively(async () => {
  // Another tab refreshed a moment ago and the cookies are shared: use that result instead of spending the token a second time.
  if (Date.now() - stamp('sb_admin_refreshed') < 8000) { lastRefresh = Date.now(); return 'ok'; }
  for (let i = 0; i < 3; i++) {
    try {
      const r = await fetch('/api/v1/auth/refresh', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
      if (r.ok) { const j = await r.json().catch(() => ({})); if (j.session_ends) sessionEnds = j.session_ends; lastRefresh = Date.now(); stamp('sb_admin_refreshed', Date.now()); return 'ok'; }
      if (r.status === 401) return 'gone'; // a 403 or an edge page is a fault to retry, not the end of the sign-in
    } catch { /* offline: try again */ }
    await wait(700 * (i + 1));
  }
  return 'offline';
}).finally(() => { refreshing = null; }));

let reauthing = null;
/** Asks for the password and two-step code in a window on top of the current screen, so unsaved work stays where it is.
 *  Resolves when the same account is signed in again; rejects if the person chooses to leave. */
const reauth = () => (reauthing ??= new Promise((resolve, reject) => {
  const who = me?.user_id;
  const dlg = h('dialog', { class: 'reauth', 'aria-labelledby': 'reauth-title' });
  const close = (ok, text) => { dlg.close(); dlg.remove(); reauthing = null; if (ok) { say(''); resolve(); } else reject(new Error(text ?? plain('sign_in_required'))); };
  const leave = h('button', { type: 'button', class: 'alt', onclick: () => { close(false); me = null; showLogin(); } }, 'Leave without finishing');
  const note = h('p', { class: 'muted' }, 'Your sign-in ended. Sign in again to carry on: what you have typed on the screen is kept.');
  const step1 = () => {
    const email = input({ type: 'email', autocomplete: 'username', required: true }), password = input({ type: 'password', autocomplete: 'current-password', required: true }), botBox = h('div');
    botCheck(botBox);
    dlg.replaceChildren(h('h2', { id: 'reauth-title' }, 'Sign in again'), note, h('form', { onsubmit: async (e) => {
      e.preventDefault();
      try {
        const r = await request('auth/login', { email: email.value, password: password.value, turnstile_token: await botTokenWait() });
        password.value = '';
        if (r.next !== 'verify') return close(false, 'Two-step verification must be set up on the sign-in page.');
        step2(r.factor_id);
      } catch (x) { say(x.message, true); }
    } }, field('Email', email), field('Password', password), botBox, h('div', { class: 'row' }, h('button', {}, 'Continue'), leave)));
  };
  const step2 = (factorId) => {
    const code = input({ inputmode: 'numeric', autocomplete: 'one-time-code', maxlength: 6, required: true });
    dlg.replaceChildren(h('h2', { id: 'reauth-title' }, 'Two-step verification'), h('form', { onsubmit: async (e) => {
      e.preventDefault();
      try {
        await request('auth/mfa/verify', { factor_id: factorId, code: code.value });
        const again = await request('auth/me');
        if (who && again.user_id !== who) return close(false, 'That is a different account. Sign in with the same account, or leave.');
        me = again; sessionEnds = again.session_ends ?? 0; lastRefresh = Date.now(); close(true);
      } catch (x) { say(x.message, true); }
    } }, field('6-digit code from your authenticator app', code), h('div', { class: 'row' }, h('button', {}, 'Verify'), leave)));
  };
  dlg.addEventListener('cancel', (e) => e.preventDefault()); // Escape must not leave the request hanging
  document.body.append(dlg); dlg.showModal(); step1();
}));

const READS = /(\.(list|get|report|summary|history|restocklist|attributes)|^(overview|lookups|audit|analytics)|^(pricing\.config|marketing\.settings|shipping\.get|returnpolicy\.get|ops\.exceptions|ops\.reconciliation|tests\.reconciliation|margins\.report|orders\.margin|orders\.profit|profit\.report|ship\.quote|segments\.list))$/;
/** Anything not clearly a read counts as a change. */
const isRead = (path) => path === 'auth/me' || (path.startsWith('admin/') && READS.test(path.slice(6)));
async function request(path, body, retried = false) {
  const auth = /^auth\/(login|logout|refresh|mfa)/.test(path);
  let res;
  try { res = await fetch('/api/v1/' + path, body === undefined ? {} : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }); }
  catch { if (body === undefined && !retried) { await wait(800); return request(path, body, true); } throw new Error(NETWORK); }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    if (res.status === 401 && !retried && !auth) {
      const state = await refreshSession();
      if (state === 'ok') return request(path, body, true);
      if (state === 'offline') throw new Error(NETWORK);
      if (me) {
        await reauth();
        // A fresh two-step code was just given. It must not silently authorise an action the person asked for minutes ago:
        // only reads are repeated; anything that changes money, stock, prices or access waits for a deliberate second press.
        if (isRead(path)) return request(path, body, true);
        throw new Error('You are signed in again. That action was NOT run. Check the screen, then press the button again.');
      }
    }
    if (res.status === 401 && me && !auth) { me = null; showLogin(); }
    throw new Error(plain(data.error));
  }
  return data;
}
/** A warning before the sign-in ends, and a quiet refresh while the person is working. */
const sess = h('p', { id: 'sess', role: 'alert', hidden: true });
msg.before(sess);
function checkSession() {
  const left = sessionEnds ? sessionEnds - Date.now() / 1000 : Infinity;
  if (!me || left > 600) { sess.hidden = true; return; }
  sess.replaceChildren(`Your sign-in ends in ${Math.max(1, Math.ceil(left / 60))} minutes. Sign in again now to keep working. `, h('button', { type: 'button', onclick: () => reauth().then(() => { sess.hidden = true; }).catch((e) => say(e.message, true)) }, 'Sign in again'));
  sess.hidden = false;
}
for (const ev of ['pointerdown', 'keydown', 'scroll']) addEventListener(ev, () => { lastActivity = Date.now(); }, { passive: true });
const keepAlive = async () => { if (!me || document.hidden) return; if (Date.now() - lastActivity < 20 * 60000 && Date.now() - lastRefresh > 5 * 60000) await refreshSession(); checkSession(); };
setInterval(keepAlive, 30000);
addEventListener('online', keepAlive);
document.addEventListener('visibilitychange', keepAlive);
view.addEventListener('input', (e) => { if (e.target.closest?.('form.card') || e.target.matches?.('textarea')) dirty = true; });
addEventListener('beforeunload', (e) => { if (dirty) { e.preventDefault(); e.returnValue = ''; } });
const call = async (action, body = {}) => (await request('admin/' + action, body)).data;
/** Runs an action, shows the result, and keeps the button from being pressed twice. */
const act = (fn, done, confirmText) => async (event) => {
  event?.preventDefault();
  if (confirmText && !window.confirm(confirmText)) return;
  const button = event?.submitter ?? event?.currentTarget;
  if (button) button.disabled = true;
  say('');
  try { await fn(); dirty = false; if (done) say(done); } catch (e) { say(e.message, true); } finally { if (button) button.disabled = false; }
};
const field = (text, input) => h('label', {}, text, input);
const input = (props = {}) => h('input', props);
const select = (options, value) => h('select', { value }, options.map(([v, t]) => h('option', { value: v }, t)));
const button = (text, onclick, alt) => h('button', { type: 'button', class: alt ? 'alt' : null, onclick }, text);
const table = (head, rows) => h('div', { class: 'scroll' }, h('table', {}, h('thead', {}, h('tr', {}, head.map((t) => h('th', {}, t)))), h('tbody', {}, rows.map((r) => h('tr', {}, r.map((c) => h('td', {}, c)))))));
// ISO 4217 minor units, the same rule as the database (migration 0027). The currency decides the decimals, never a guess.
const ZERO_DP = ['BIF', 'CLP', 'DJF', 'GNF', 'ISK', 'JPY', 'KMF', 'KRW', 'PYG', 'RWF', 'UGX', 'UYI', 'VND', 'VUV', 'XAF', 'XOF', 'XPF'], THREE_DP = ['BHD', 'IQD', 'JOD', 'KWD', 'LYD', 'OMR', 'TND'];
const isoExp = (c) => (ZERO_DP.includes(String(c).toUpperCase()) ? 0 : THREE_DP.includes(String(c).toUpperCase()) ? 3 : 2);
const money = (minor, currency, exponent) => { const e = currency ? isoExp(currency) : (exponent ?? 2); return `${currency} ${(minor / 10 ** e).toFixed(e)}`; };
function parseMoney(text, exponent) {
  const m = /^(\d{1,9})(?:\.(\d{1,3}))?$/.exec(text.trim());
  if (!m || (m[2] ?? '').length > exponent) throw new Error('Enter an amount like 19.99');
  return Number(m[1]) * 10 ** exponent + Number((m[2] ?? '').padEnd(exponent, '0') || 0);
}
const draw = (...nodes) => { dirty = false; view.replaceChildren(...nodes.flat().filter(Boolean)); };
const lookups = async () => (look = await call('lookups'));
// Decimal places of the currency a country sells in (ISO 4217, via the market row). Unknown market: refuse rather than guess.
const exponentFor = (country) => { const m = (look?.markets ?? []).find((x) => x.country === String(country).toUpperCase()); if (!m) throw new Error('Unknown country for pricing.'); return isoExp(m.currency); };
const can = (...roles) => me.roles.some((r) => roles.includes(r));

/* ---------- sign in ---------- */
function showLogin() {
  tabs.hidden = true; signout.hidden = true;
  const email = input({ type: 'email', autocomplete: 'username', required: true }), password = input({ type: 'password', autocomplete: 'current-password', required: true });
  const botBox = h('div');
  botCheck(botBox);
  draw(h('section', {}, h('h1', {}, 'Sign in'), h('form', { onsubmit: act(async () => {
    const r = await request('auth/login', { email: email.value, password: password.value, turnstile_token: await botTokenWait() });
    password.value = '';
    if (r.next === 'enroll') await showEnrol(); else showCode(r.factor_id);
  }) }, field('Email', email), field('Password', password), botBox, h('div', { class: 'row' }, h('button', {}, 'Continue')))));
}
function codeForm(factorId, extra) {
  const code = input({ inputmode: 'numeric', autocomplete: 'one-time-code', maxlength: 6, required: true });
  return h('section', {}, h('h1', {}, 'Two-step verification'), extra, h('form', { onsubmit: act(async () => {
    await request('auth/mfa/verify', { factor_id: factorId, code: code.value });
    await start();
  }) }, field('6-digit code from your authenticator app', code), h('div', { class: 'row' }, h('button', {}, 'Verify'))));
}
const showCode = (factorId) => draw(codeForm(factorId));
async function showEnrol() {
  const r = await request('auth/mfa/enroll', {});
  draw(codeForm(r.factor_id, [
    h('p', {}, 'Two-step verification is required. Scan this with Google Authenticator, Microsoft Authenticator or 1Password.'),
    h('img', { class: 'qr', src: r.qr, alt: 'QR code for your authenticator app' }),
    h('p', { class: 'muted' }, 'Cannot scan? Type this key into the app: ' + r.secret)]));
}

/* ---------- screens ---------- */
async function overview() {
  const o = await call('overview');
  const names = { products: 'Products', published: 'Published', variants: 'Variants', steel_to_review: 'Steel grades to review', draft_prices: 'Draft prices', markets_on: 'Countries on sale', units_on_hand: 'Units in stock', test_units_on_hand: 'Sandbox test units (not for sale)' };
  draw(h('h1', {}, 'Overview'), h('div', { class: 'stats' }, Object.entries(names).filter(([k]) => o[k] !== undefined).map(([k, n]) => h('div', {}, n, h('b', {}, String(o[k]))))),
    o.products === 0 && h('p', { class: 'muted' }, 'No products yet. Use Import / export to load the catalogue file.'));
}

function pager(total, limit, offset, go) {
  return h('div', { class: 'row' }, h('span', { class: 'muted' }, `${total ? offset + 1 : 0}–${Math.min(offset + limit, total)} of ${total}`),
    h('button', { type: 'button', class: 'alt', disabled: offset === 0, onclick: act(() => go(offset - limit)) }, 'Previous'),
    h('button', { type: 'button', class: 'alt', disabled: offset + limit >= total, onclick: act(() => go(offset + limit)) }, 'Next'));
}
function searchBar(value, go) {
  const q = input({ type: 'search', value, placeholder: 'Code, SKU or name' });
  return h('form', { class: 'row', onsubmit: act(() => go(q.value)) }, field('Search', q), h('button', {}, 'Search'));
}

async function products(search = '', offset = 0) {
  const r = await call('products.list', { p_search: search, p_limit: 25, p_offset: offset });
  await lookups();
  const code = input({ placeholder: 'SB-SC-099' }), title = input();
  const kind = select([['category', 'Category'], ['collection', 'Collection']]), gslug = input({ placeholder: 'barber-sets' }), gname = input();
  draw(h('h1', {}, 'Products'), searchBar(search, (q) => products(q, 0)),
    h('section', {}, table(['Code', 'Name', 'Variants', 'Status', ''], r.items.map((p) => [p.code, [p.series, p.title].filter(Boolean).join(' · '), String(p.variants), h('span', { class: 'tag' }, p.status), button('Edit', act(() => product(p.id)), true)])), pager(r.total, 25, offset, (o) => products(search, o))),
    can('owner', 'admin', 'staff_catalogue') && h('section', {}, h('h2', {}, 'New product'),
      h('form', { class: 'row', onsubmit: act(async () => product(await call('products.save', { p: { code: code.value, title: title.value } }))) }, field('Code', code), field('Name', title), h('button', {}, 'Create draft'))),
    can('owner', 'admin', 'staff_catalogue') && h('section', {}, h('h2', {}, 'Categories and collections'),
      h('p', { class: 'muted' }, 'Categories: ' + (look.categories.map((c) => c.name).join(', ') || 'none') + '. Collections: ' + (look.collections.map((c) => `${c.name} (${c.status})`).join(', ') || 'none')),
      h('form', { class: 'row', onsubmit: act(async () => { await call('groups.save', { p_kind: kind.value, p: { slug: gslug.value, name: gname.value } }); await products(search, offset); }, 'Saved.') }, field('Type', kind), field('Short name for links', gslug), field('Name', gname), h('button', {}, 'Add')),
      look.collections.map((c) => h('div', { class: 'row' }, h('span', {}, c.name), button(c.status === 'published' ? 'Unpublish' : 'Publish', act(async () => { await call('groups.save', { p_kind: 'collection', p: { id: c.id, status: c.status === 'published' ? 'draft' : 'published' } }); await products(search, offset); }, 'Saved.'), true)))));
}

/** Redraws the picture before sending it: smaller file, and camera location data is left behind. */
async function prepareImage(file) {
  const bitmap = await createImageBitmap(file).catch(() => { throw new Error('That file is not a picture this browser can read. Use JPG, PNG or WebP.'); });
  const scale = Math.min(1, 1600 / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(bitmap.width * scale); canvas.height = Math.round(bitmap.height * scale);
  canvas.getContext('2d').drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  const blob = await new Promise((done) => canvas.toBlob(done, 'image/webp', 0.9));
  if (!blob || blob.size > 5 * 1024 * 1024) throw new Error('The picture is too large.');
  return blob;
}
function uploadCard(id, reload) {
  const file = input({ type: 'file', accept: 'image/jpeg,image/png,image/webp' }), alt = input({ maxlength: 200 });
  return h('form', { class: 'card', onsubmit: act(async () => {
    if (!file.files[0]) throw new Error('Choose a photograph first.');
    const blob = await prepareImage(file.files[0]);
    const res = await fetch(`/api/v1/admin/media.upload?product=${encodeURIComponent(id)}&alt=${encodeURIComponent(alt.value)}`, { method: 'POST', headers: { 'Content-Type': blob.type }, body: blob });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(WORDS[data.error] ?? data.error ?? 'Upload failed');
    await reload();
  }, 'Photograph added.') }, h('h2', {}, 'Add a photograph'), field('Photograph (JPG, PNG or WebP)', file), field('Short description of the picture', alt), h('div', { class: 'row' }, h('button', {}, 'Upload')));
}

async function product(id) {
  const [d, attrs] = await Promise.all([call('products.get', { p_id: id }), call('products.attributes', { p_product: id }), lookups()]);
  const p = d.product, reload = () => product(id);
  const title = input({ value: p.title }), series = input({ value: p.series ?? '' }), desc = h('textarea', { rows: 4, value: p.description ?? '' });
  const category = select([['', 'None'], ...look.categories.map((c) => [c.id, c.name])], p.category_id ?? '');
  const status = select([['draft', 'Draft'], ['published', 'Published'], ['archived', 'Archived']], p.status);
  const seoTitle = input({ value: p.seo_title ?? '', maxlength: 70 }), seoDesc = h('textarea', { rows: 2, maxlength: 160, value: p.seo_description ?? '' });
  const tCount = h('span', { class: 'muted' }), dCount = h('span', { class: 'muted' }), serp = h('div', { class: 'serp' });
  const drawSeo = () => {
    const t = seoTitle.value.trim(), d = seoDesc.value.trim(), shownT = (t || title.value.trim() || 'Product') + ' | Splendid Beauty', shownD = d || String(desc.value || '').replace(/\s+/g, ' ').trim().slice(0, 160) || 'No description yet.';
    tCount.textContent = `${seoTitle.value.length} / 70 characters. About 50 to 60 shows in full on Google.${t ? '' : ' Empty: the product name is used.'}`;
    dCount.textContent = `${seoDesc.value.length} / 160 characters. About 120 to 155 shows in full on Google.${d ? '' : ' Empty: the start of the description is used.'}`;
    serp.replaceChildren(h('div', { class: 'serp-url' }, 'splendidbeauty.co.uk' + (p.legacy_url ?? '')), h('div', { class: 'serp-title' }, shownT.length > 60 ? shownT.slice(0, 57) + '...' : shownT), h('div', { class: 'serp-desc' }, shownD.length > 155 ? shownD.slice(0, 152) + '...' : shownD));
  };
  for (const el of [seoTitle, seoDesc, title, desc]) el.addEventListener('input', drawSeo);
  drawSeo();
  const specs = h('textarea', { rows: 5, value: Object.entries(p.specs).map(([k, v]) => `${k}: ${v}`).join('\n') });
  const items = d.media.map((m) => ({ path: m.path, alt: m.alt ?? '' }));
  const galleryList = h('ul', { class: 'gallery' });
  const paint = () => galleryList.replaceChildren(...items.map((m, i) => {
    const alt = input({ value: m.alt, maxlength: 200, 'aria-label': `Description of picture ${i + 1}` }); alt.addEventListener('input', () => { m.alt = alt.value; });
    const move = (by) => () => { const j = i + by; if (j < 0 || j >= items.length) return; [items[i], items[j]] = [items[j], items[i]]; paint(); };
    return h('li', {}, h('img', { src: m.path, alt: m.alt || `Picture ${i + 1}` }), h('div', { class: 'hint' }, `Position ${i + 1}${i === 0 ? ' (main picture)' : ''}`), field('Description for screen readers and search engines', alt),
      h('div', { class: 'row' }, button('Move earlier', move(-1), true), button('Move later', move(1), true), button('Remove', () => { items.splice(i, 1); paint(); }, true)));
  }));
  paint();
  const attrOf = (k) => attrs.find((a) => a.key === k) ?? null;
  const attrForm = (key, label, options) => {
    const cur = attrOf(key), val = select([['', 'Not recorded'], ...options], cur?.value ?? ''), ver = input({ type: 'checkbox', checked: cur?.verified }), src = input({ value: cur?.source ?? '', maxlength: 200, placeholder: 'For example: checked on the stock in hand' });
    return h('form', { class: 'row', onsubmit: act(async () => { await call('products.attribute', { p_product: id, p_key: key, p_value: val.value, p_verified: ver.checked, p_source: src.value }); await reload(); }, `${label} saved.`) },
      field(label, val), h('label', {}, ver, 'Verified'), field('Where this was checked (needed to verify)', src), h('button', {}, `Save ${label.toLowerCase()}`));
  };
  const inCollections = look.collections.map((c) => [c, input({ type: 'checkbox', checked: d.collections.includes(c.id) })]);
  const materials = [['', 'Not confirmed'], ...look.materials.map((m) => [m.code, `${m.name}, ${m.hrc_min}–${m.hrc_max} HRC`])];

  const variantCard = (v) => {
    const label = input({ value: v?.option_label ?? '' }), sku = input({ value: v?.sku ?? '', disabled: Boolean(v) }), size = input({ value: v?.size ?? '' }), colour = input({ value: v?.colour ?? '' });
    const steel = select(materials, v?.steel_code ?? ''), checked = input({ type: 'checkbox' }), pre = input({ type: 'checkbox', checked: v?.preorder_enabled }), days = input({ type: 'number', min: 1, max: 120, value: v?.preorder_working_days ?? 20 });
    const state = select([['active', 'Active'], ['archived', 'Archived']], v?.status ?? 'active');
    return h('form', { class: 'card', onsubmit: act(async () => {
      await call('variants.save', { p: { ...(v ? { id: v.id } : { product_id: id, sku: sku.value }), option_label: label.value, size: size.value, colour: colour.value, steel_code: steel.value, steel_confirmed: checked.checked, preorder_enabled: pre.checked, preorder_working_days: Number(days.value), status: state.value } });
      await reload();
    }, 'Variant saved.') },
      h('h3', {}, v ? v.sku : 'New variant'), v?.steel_review_note && !v.steel_code && h('p', { class: 'tag' }, 'Review: ' + v.steel_review_note),
      h('div', { class: 'row' }, field('SKU', sku), field('Option wording shown to buyers', label), field('Size', size), field('Colour', colour)),
      h('div', { class: 'row' }, field('Steel grade', steel), h('label', {}, checked, 'Certificate checked'), field('Status', state)),
      h('div', { class: 'row' }, h('label', {}, pre, 'Allow pre-order'), field('Working days until available', days), h('button', {}, v ? 'Save variant' : 'Add variant')));
  };

  draw(button('← All products', act(() => products()), true), h('h1', {}, `${p.code} · ${p.title}`),
    h('p', { class: 'muted' }, 'Web address kept: ' + p.legacy_url),
    h('form', { class: 'card', onsubmit: act(async () => {
      const parsed = Object.fromEntries(specs.value.split('\n').filter((l) => l.includes(':')).map((l) => [l.slice(0, l.indexOf(':')).trim(), l.slice(l.indexOf(':') + 1).trim()]));
      await call('products.save', { p: { id, title: title.value, series: series.value, description: desc.value, category_id: category.value, status: status.value, specs: parsed, seo_title: seoTitle.value, seo_description: seoDesc.value } });
      await reload();
    }, 'Product saved.') }, h('h2', {}, 'Details'), field('Name', title), field('Series', series), field('Category', category), field('Description', desc), field('Search title (up to 70 characters, empty uses the product name)', seoTitle), tCount, field('Search description (up to 160 characters, empty uses the description)', seoDesc), dCount, h('p', { class: 'muted' }, 'How it may look in search results (a guide only):'), serp, button('Clear search title and description', () => { seoTitle.value = ''; seoDesc.value = ''; drawSeo(); }, true), field('Specifications, one "Name: value" per line', specs), field('Availability', status), h('div', { class: 'row' }, h('button', {}, 'Save product'))),
    h('section', {}, h('h2', {}, 'Variants'), d.variants.map(variantCard), variantCard(null)),
    h('form', { class: 'card', onsubmit: act(async () => {
      await call('media.set', { p_product: id, p_media: items.map((m) => ({ path: m.path, alt: m.alt.trim() })) });
      await reload();
    }, 'Pictures saved.') }, h('h2', {}, 'Picture gallery'), h('p', { class: 'muted' }, 'The first picture is the main one. Describe each picture in a short plain sentence; a picture without a description gets the product name and its number.'),
      items.length ? galleryList : h('p', { class: 'muted' }, 'No pictures yet. Add one below.'), h('div', { class: 'row' }, h('button', {}, 'Save pictures'))),
    h('section', {}, h('h2', {}, 'Handedness and handle type'), h('p', { class: 'muted' }, 'Shown to customers only when marked verified with a written source. Leave as not recorded if unsure.'),
      attrForm('handedness', 'Handedness', [['right', 'Right-handed'], ['left', 'Left-handed'], ['ambidextrous', 'Ambidextrous'], ['both', 'Both versions']]),
      attrForm('handle_type', 'Handle type', [['offset', 'Offset'], ['straight', 'Straight (even)'], ['crane', 'Crane'], ['swivel', 'Swivel']])),
    uploadCard(id, reload),
    inCollections.length > 0 && h('section', {}, h('h2', {}, 'Collections'), inCollections.map(([c, box]) => h('label', {}, box, c.name)),
      h('div', { class: 'row' }, button('Save collections', act(async () => { await call('collections.set', { p_product: id, p_collections: inCollections.filter(([, b]) => b.checked).map(([c]) => c.id) }); }, 'Collections saved.')))));
}

async function prices(country, search = '', offset = 0) {
  await lookups();
  const market = look.markets.find((m) => m.country === country) ?? look.markets.find((m) => m.country === 'GB');
  const r = await call('prices.list', { p_country: market.country, p_search: search, p_limit: 25, p_offset: offset });
  const choose = select(look.markets.map((m) => [m.country, `${m.country} · ${m.currency}${m.supported ? '' : ' (off)'}`]), market.country);
  choose.addEventListener('change', act(() => prices(choose.value, search, 0)));
  const reload = () => prices(market.country, search, offset);
  const owner = can('owner');
  const cards = r.items.map((v) => {
    const amount = input({ inputmode: 'decimal', placeholder: '0.00' }), tier = select([['retail', 'Retail'], ['trade', 'Trade']]), qty = input({ type: 'number', min: 1, value: 1 });
    return h('div', { class: 'card' }, h('b', {}, v.sku), h('div', { class: 'muted' }, `${v.title} · ${v.option_label}`),
      v.prices.map((p) => h('div', { class: 'row' }, h('span', {}, `${money(p.amount_minor, p.currency, market.currency_exponent)} · ${p.tier} from ${p.min_qty}`), h('span', { class: 'tag' }, p.state === 'approved' ? 'live' : 'draft'),
        p.state === 'draft' && owner && button('Publish', act(async () => { await call('prices.publish', { p_price: p.id }); await reload(); }, 'Price is live.', `Publish ${money(p.amount_minor, p.currency, market.currency_exponent)} for ${v.sku} in ${market.country}?`)),
        p.state === 'draft' && button('Delete draft', act(async () => { await call('prices.delete', { p_price: p.id }); await reload(); }), true),
        p.state === 'approved' && owner && button('Stop price', act(async () => { await call('prices.end', { p_price: p.id }); await reload(); }, 'Price stopped.', `Stop selling ${v.sku} at this price in ${market.country}?`), true))),
      h('form', { class: 'row', onsubmit: act(async () => { await call('prices.draft', { p_variant: v.variant_id, p_country: market.country, p_amount: parseMoney(amount.value, market.currency_exponent), p_tier: tier.value, p_min_qty: Number(qty.value) }); await reload(); }, 'Draft saved. It is not live until published.') },
        field(`New price (${market.currency}, delivery included)`, amount), field('Type', tier), field('From quantity', qty), h('button', {}, 'Save draft')));
  });
  const nc = input({ maxlength: 2, placeholder: 'NL' }), ncur = input({ maxlength: 3, placeholder: 'EUR' });
  draw(h('h1', {}, 'Country prices'), h('div', { class: 'row' }, field('Country', choose),
      owner && button(market.supported ? 'Switch selling off' : 'Switch selling on', act(async () => { await call('markets.set', { p_country: market.country, p_supported: !market.supported }); await prices(market.country, search, offset); }, 'Saved.', `${market.supported ? 'Stop' : 'Start'} selling to ${market.country}? Confirm tax, courier and payment cover first.`), true)),
    searchBar(search, (q) => prices(market.country, q, 0)), cards, r.total === 0 && h('p', { class: 'muted' }, 'No variants found.'), pager(r.total, 25, offset, (o) => prices(market.country, search, o)),
    owner && h('form', { class: 'card', onsubmit: act(async () => { await call('markets.set', { p_country: nc.value, p_supported: false, p_currency: ncur.value }); await prices(nc.value.toUpperCase()); }, 'Country added, selling off.') }, h('h2', {}, 'Add a country'), h('div', { class: 'row' }, field('Country code', nc), field('Currency', ncur), h('button', {}, 'Add'))));
}

async function stock(location, search = '', offset = 0) {
  await lookups();
  const loc = look.locations.find((l) => l.id === location) ?? look.locations[0];
  const code = input({ placeholder: 'UK1' }), name = input(), country = input({ maxlength: 2, value: 'GB' });
  const addLocation = can('owner', 'admin') && h('form', { class: 'card', onsubmit: act(async () => stock(await call('locations.save', { p_code: code.value, p_name: name.value, p_country: country.value })), 'Location added.') }, h('h2', {}, 'Add stock location'), h('div', { class: 'row' }, field('Code', code), field('Name', name), field('Country', country), h('button', {}, 'Add')));
  if (!loc) return draw(h('h1', {}, 'Stock'), h('p', { class: 'muted' }, 'Add a stock location first.'), addLocation);
  const r = await call('stock.list', { p_location: loc.id, p_search: search, p_limit: 25, p_offset: offset });
  const choose = select(look.locations.map((l) => [l.id, `${l.code} · ${l.name}`]), loc.id);
  choose.addEventListener('change', act(() => stock(choose.value, search, 0)));
  const rows = r.items.map((v) => {
    const lvl = input({ type: 'number', min: '0', max: '100000', value: v.low_stock_at === undefined ? '' : String(v.low_stock_at) }), delta = input({ type: 'number', placeholder: '+/-' }), reason = select(['count', 'purchase', 'damage', 'correction', 'sample'].map((x) => [x, x])), ref = input({ placeholder: 'Note or invoice no.' });
    return h('div', { class: 'card' }, h('b', {}, v.sku), h('div', { class: 'muted' }, `${v.title} · ${v.option_label}`),
      h('p', {}, v.counted === false ? 'Not counted yet at this location. This is unknown, not zero. ' : '', `In stock ${v.on_hand}${v.counted === true && v.on_hand === 0 ? ' (counted)' : ''} · held for checkouts ${v.reserved} · pre-order ${v.preorder_enabled ? 'on (' + v.preorder_working_days + ' working days)' : 'off'}`),
      v.counted === false && can('owner', 'admin', 'staff_orders') && h('form', { onsubmit: act(async () => { await call('stock.confirmzero', { p_variant: v.variant_id, p_location: loc.id }); await stock(loc.id, search, offset); }, 'Recorded as counted at zero.', `Confirm that you have checked ${v.sku} and there are none at ${loc.code}? This records a counted zero. It does not change any other stock.`) }, h('button', { class: 'ghost' }, 'Confirm zero (counted, none on the shelf)')),
      can('owner', 'admin', 'staff_orders') && h('form', { class: 'row', onsubmit: act(async () => { await call('stock.lowlevel', { p_sku: v.sku, p_level: Number(lvl.value) }); await stock(loc.id, search, offset); }, 'Low-stock level saved.') }, field(`Low-stock alert at (units)${v.low_stock_at === undefined ? '' : ', now ' + v.low_stock_at}`, lvl), h('button', { class: 'ghost' }, 'Save level')),
      h('form', { class: 'row', onsubmit: act(async () => { await call('stock.adjust', { p_variant: v.variant_id, p_location: loc.id, p_delta: Number(delta.value), p_reason: reason.value, p_reference: ref.value || new Date().toISOString() }); await stock(loc.id, search, offset); }, 'Stock updated.') }, field('Change', delta), field('Reason', reason), field('Reference', ref), h('button', {}, 'Record')));
  });
  draw(h('h1', {}, 'Stock'), field('Location', choose), searchBar(search, (q) => stock(loc.id, q, 0)), rows, pager(r.total, 25, offset, (o) => stock(loc.id, search, o)), addLocation);
}

async function orders(status = '', offset = 0) {
  const r = await call('orders.list', { p_status: status || null, p_limit: 25, p_offset: offset });
  const choose = select([['', 'All'], ...['pending_payment', 'paid', 'payment_review', 'fulfilled', 'cancelled', 'expired', 'partially_refunded', 'refunded'].map((s) => [s, s.replace(/_/g, ' ')])], status);
  choose.addEventListener('change', act(() => orders(choose.value, 0)));
  draw(h('h1', {}, 'Orders'), field('Status', choose), h('section', {}, r.total === 0 ? h('p', { class: 'muted' }, 'No orders yet.') : table(['Order', 'Customer', 'Total', 'Status', ''], r.items.map((o) => [o.number, `${o.full_name} (${o.country})`, money(o.total_minor, o.currency, o.currency_exponent), h('span', { class: 'tag' }, o.status.replace(/_/g, ' ')), button('Open', act(() => order(o.id)), true)])), pager(r.total, 25, offset, (n) => orders(status, n))));
}
async function order(id) {
  const canRestock = can('owner', 'admin');
  const [d, ships, restored, caseList, refundReqs] = await Promise.all([call('orders.get', { p_id: id }), call('shipments.list', { p_order: id }).catch(() => []),
    canRestock ? call('stock.restocklist', { p_order: id }).catch(() => []) : [], canRestock ? call('cases.list', {}).catch(() => []) : [], can('owner') ? call('refunds.list', { p_order: id }).catch(() => []) : []]);
  const o = d.order, reload = () => order(id);
  const doneQty = {}; for (const x of restored) doneQty[x.order_item_id] = (doneQty[x.order_item_id] ?? 0) + x.quantity;
  const returnCases = caseList.filter((c) => c.order_number === o.number && c.kind === 'return');
  const rsItem = select(d.items.map((i) => [String(i.id), `${i.sku} (${Math.max(0, i.quantity - (doneQty[i.id] ?? 0))} can still be restored)`]), String(d.items[0]?.id ?? '')),
    rsQty = input({ type: 'number', min: 1, value: 1 }),
    rsKind = select([['cancel_before_dispatch', 'Cancelled before dispatch'], ['return_inspected', 'Returned and inspected']], 'cancel_before_dispatch'),
    rsOutcome = select([['saleable', 'Saleable: back into stock'], ['damaged', 'Damaged: record only, not saleable']], 'saleable'),
    rsCase = select([['', 'Return case (needed for returns)'], ...returnCases.map((c) => [c.id, `${c.number} · ${c.status.replace(/_/g, ' ')}`])], ''), rsReason = input();
  const profit = h('div', {});
  const sentQty = {}; for (const sh of ships) for (const it of sh.items ?? []) sentQty[it.sku] = (sentQty[it.sku] ?? 0) + it.quantity;
  const boxes = d.items.map((i) => [i, input({ type: 'number', min: 0, max: i.quantity - (sentQty[i.sku] ?? 0), value: 0 })]);
  const sCarrier = input(), sTrack = input(), sNote = input(), evStatus = select([['label_created', 'Label created'], ['in_transit', 'In transit'], ['out_for_delivery', 'Out for delivery'], ['delivered', 'Delivered'], ['delivery_problem', 'Delivery problem'], ['returned_to_sender', 'Returned to sender']], 'in_transit');
  const FL = { loss: 'LOSS', no_cost_data: 'no cost data', no_fx_rate: 'no exchange rate', no_fee_config: 'no payment fee set', fee_unconfirmed: 'fee unconfirmed', shipping_rate_missing: 'no shipping rate', shipping_unconfirmed: 'shipping rate unconfirmed', mapping_provisional: 'cost mapping provisional', shipping_class_unset: 'no shipping class', parcel_capacity_unset: 'parcel capacity not set', mixed_classes_separate_parcels: 'mixed products: separate parcels' };
  const m = (n) => money(n, o.currency, o.currency_exponent);
  const carrier = input(), tracking = input(), reason = input(), tReason = input(), rAmount = input(), rReason = input(), rConfirm = input();
  draw(button('← All orders', act(() => orders()), true), h('h1', {}, `${o.number} · ${o.status.replace(/_/g, ' ')}`),
    o.review_reason && h('p', { class: 'tag' }, 'Review reason: ' + o.review_reason + '. Do not dispatch.'),
    h('section', {}, h('h2', {}, 'Customer and delivery'), h('p', {}, `${o.full_name} · ${o.email}${o.phone ? ' · ' + o.phone : ''}`), h('p', {}, [o.ship_to.line1, o.ship_to.line2, o.ship_to.city, o.ship_to.region, o.ship_to.postcode, o.country].filter(Boolean).join(', '))),
    h('section', {}, h('h2', {}, 'Items'), table(['SKU', 'Item', 'Qty', 'Line'], d.items.map((i) => [i.sku, `${i.title} (${i.option_label})${i.preorder ? ' · pre-order' : ''}`, String(i.quantity), m(i.line_minor)])), h('p', {}, `Subtotal ${m(o.subtotal_minor)} · discount ${m(o.discount_minor)} · total ${m(o.total_minor)}`)),
    h('section', {}, h('h2', {}, 'Payments'), d.transactions.length ? table(['Reference', 'Type', 'Amount'], d.transactions.map((t) => [t.transaction_id, t.kind, money(t.amount_minor, t.currency, o.currency_exponent)])) : h('p', { class: 'muted' }, 'No payment received.')),
    h('section', {}, h('h2', {}, 'Messages'), d.notifications.length ? d.notifications.map((n) => h('div', { class: 'row' }, h('span', {}, `${n.kind.replace(/_/g, ' ')} · ${n.status} · attempts ${n.attempts}${n.last_error ? ' · ' + n.last_error : ''}${n.log.length ? ' · ' + (n.log.at(-1).detail ?? '') : ''}`), n.status === 'dead' && button('Retry', act(async () => { await call('notifications.retry', { p_id: n.id }); await reload(); }), true))) : h('p', { class: 'muted' }, 'None.')),
    can('owner') && h('section', {}, h('h2', {}, 'Profit on this order (private)'), profit, button('Calculate profit', act(async () => {
      const r = await call('orders.margin', { p_order: id });
      profit.replaceChildren(r.assessable ? h('p', {}, `Revenue ${m(r.revenue_minor)} − cost ${m(r.cost_minor)} − delivery ${m(r.shipping_minor)} − payment fee ${m(r.fee_minor)} = profit ${m(r.profit_minor)} (${r.margin_percent}%)`) : h('p', {}, 'Cannot be worked out yet.'),
        h('p', { class: 'muted' }, (r.flags ?? []).map((f) => FL[f] ?? f).join(', ')));
    }), true)),
    ships.length > 0 && h('section', {}, h('h2', {}, 'Shipments'), ships.map((sh) => h('div', { class: 'card' }, h('p', {}, `${[sh.carrier, sh.tracking_number].filter(Boolean).join(' · ') || 'No tracking'} · ${String(sh.shipped_at).slice(0, 16).replace('T', ' ')}`),
      h('p', { class: 'muted' }, (sh.items ?? []).map((i) => `${i.quantity} × ${i.sku}`).join(', ')),
      (sh.events ?? []).length > 0 && h('ul', {}, sh.events.map((e) => h('li', {}, `${String(e.at).slice(0, 16).replace('T', ' ')} · ${e.status.replace(/_/g, ' ')}${e.note ? ' · ' + e.note : ''}`))),
      h('div', { class: 'row' }, evStatus, button('Add tracking update', act(async () => { await call('tracking.add', { p_shipment: sh.id, p_status: evStatus.value, p_note: null }); await reload(); }, 'Added.'), true))))),
    ['paid', 'fulfilled'].includes(o.status) && boxes.some(([i, b]) => Number(b.max) > 0) && h('form', { class: 'card', onsubmit: act(async () => {
      const items = boxes.filter(([, b]) => Number(b.value) > 0).map(([i, b]) => ({ order_item_id: i.id, quantity: Number(b.value) }));
      await call('shipments.create', { p_order: id, p_items: items, p_carrier: sCarrier.value, p_tracking: sTrack.value, p_note: sNote.value }); await reload();
    }, 'Shipment recorded.', 'Record this shipment? The customer gets a dispatch email.') }, h('h2', {}, 'Dispatch part or all of this order'),
      boxes.filter(([, b]) => Number(b.max) > 0).map(([i, b]) => h('div', { class: 'row' }, h('span', {}, `${i.sku} (${Number(b.max)} not yet sent)`), b)),
      h('div', { class: 'row' }, field('Carrier', sCarrier), field('Tracking number', sTrack), field('Note', sNote), h('button', {}, 'Record shipment'))),
    canRestock && ['paid', 'refunded'].includes(o.status) && h('form', { class: 'card', onsubmit: act(async () => {
      await call('stock.restock', { p_order: id, p_item: Number(rsItem.value), p_qty: Number(rsQty.value), p_kind: rsKind.value, p_outcome: rsOutcome.value, p_reason: rsReason.value, p_case: rsKind.value === 'return_inspected' ? (rsCase.value || null) : null }); await reload();
    }, 'Stock restoration recorded.', 'Record this stock restoration? It cannot be undone.') }, h('h2', {}, 'Restore stock (controlled)'),
      h('p', { class: 'muted' }, 'Refunds never put stock back by themselves. Use this only for an order cancelled before dispatch, or for a returned item that has been inspected. A damaged item is recorded but never goes back on sale. Needs a recent second-factor sign-in.'),
      h('div', { class: 'row' }, field('Item', rsItem), field('Quantity', rsQty), field('Reason for restoring', rsKind), field('Condition', rsOutcome)),
      h('div', { class: 'row' }, field('Return case', rsCase), field('Written reason (10+ characters)', rsReason), h('button', {}, 'Record restoration')),
      restored.length > 0 && table(['When', 'Type', 'Condition', 'Qty', 'Reason'], restored.map((x) => [String(x.created_at).slice(0, 16).replace('T', ' '), x.kind.replace(/_/g, ' '), x.outcome, String(x.quantity), x.reason]))),
    can('owner') && ['pending_payment', 'payment_review'].includes(o.status) && h('form', { class: 'card', onsubmit: act(async () => { await call('orders.cancel', { p_order: id, p_reason: reason.value }); await reload(); }, 'Order cancelled. Any refund must be made in PayPal.', 'Cancel this order?') }, h('h2', {}, 'Cancel'), h('div', { class: 'row' }, field('Reason', reason), h('button', {}, 'Cancel order'))),
    can('owner', 'admin', 'staff_orders') && (o.tracking_epoch === undefined ? h('div', { class: 'card' }, h('h2', {}, 'Tracking links'), h('p', { class: 'muted' }, 'Not available yet: the database update that adds this control has not been installed.')) : h('form', { class: 'card', onsubmit: act(async () => { await call('orders.revoketracking', { p_order: id, p_reason: tReason.value }); tReason.value = ''; await reload(); }, 'Earlier tracking links for this order no longer work. New confirmation and dispatch emails carry a new link.', 'Stop all earlier tracking links for this order working? The customer\'s checkout code and other orders are not affected.') }, h('h2', {}, 'Tracking links'),
      h('p', { class: 'muted' }, 'Use this if a tracking link has been shared by mistake. It ends the signed links in earlier emails for this order only; it is recorded in the activity log. Needs a recent second-factor sign-in.'),
      h('div', { class: 'row' }, field('Written reason (5+ characters)', tReason), h('button', {}, 'Revoke earlier links')), h('p', { class: 'muted' }, 'Revoked so far for this order: ' + o.tracking_epoch + ' time(s).'))),
    can('owner') && ['paid', 'fulfilled', 'partially_refunded'].includes(o.status) && h('form', { class: 'card', onsubmit: act(async () => {
      const part = rAmount.value.trim();
      await call('orders.refund', { p_order: id, p_amount_minor: part ? parseMoney(part, o.currency_exponent) : null, p_reason: rReason.value, p_confirm: rConfirm.value.trim() }); await reload();
    }, 'Refund sent to PayPal and recorded.', 'Send this refund through PayPal? It cannot be undone here.') }, h('h2', {}, 'Refund through PayPal'),
      h('p', { class: 'muted' }, `Order total ${money(o.total_minor, o.currency, o.currency_exponent)}. Leave the amount empty to refund everything that has not been refunded yet. Needs a recent second-factor sign-in.`),
      h('div', { class: 'row' }, field('Amount (optional, e.g. 10.00)', rAmount), field('Reason (10+ characters)', rReason), field(`Type the order number (${o.number}) to confirm`, rConfirm), h('button', {}, 'Refund'))),
    can('owner') && refundReqs.length > 0 && h('div', { class: 'card' }, h('h2', {}, 'Refund requests'),
      h('p', { class: 'muted' }, 'Each refund is reserved first, then sent to PayPal. A request still marked requested or submitted holds its amount. If PayPal confirms it later the webhook completes it. Close one here only after you have checked PayPal and no refund was made.'),
      ...refundReqs.map((r) => {
        const note = input({ placeholder: 'What you checked in PayPal (10+ characters)' });
        return h('div', { class: 'row' }, h('span', {}, `${money(r.amount_minor, r.currency, o.currency_exponent)} · ${r.state}${r.error ? ' · ' + r.error : ''}${r.reason ? ' · ' + r.reason : ''}`),
          ['requested', 'submitted'].includes(r.state) && h('form', { class: 'row', onsubmit: act(async () => { await call('refunds.resolve', { p_id: r.id, p_note: note.value }); await reload(); }, 'Request closed as failed. Its amount is free again.', 'Close this refund request as failed? Only do this if PayPal shows no refund was made.') }, field('Note', note), h('button', {}, 'Close as failed')));
      })));
}

async function files() {
  const kind = select([['catalogue', 'Catalogue'], ['prices', 'Prices (saved as drafts)'], ['stock', 'Stock counts']]), file = input({ type: 'file', accept: '.csv,text/csv' });
  const result = h('div'), apply = h('button', { type: 'button', disabled: true }, 'Apply these changes');
  let pending = null;
  const show = (r) => result.replaceChildren(h('p', {}, `${r.applied ? 'Applied' : 'Preview only, nothing saved'}: ${r.rows} rows, ${r.created} new, ${r.updated} changed, ${r.errors.length} errors.`), ...(r.errors.length ? [table(['Row', 'Problem'], r.errors.slice(0, 100).map((e) => [String(e.row), e.message]))] : []));
  const reset = () => { pending = null; apply.disabled = true; result.replaceChildren(); };
  kind.addEventListener('change', reset); file.addEventListener('change', reset);
  apply.addEventListener('click', act(async () => { const r = await request('admin/import', { ...pending, apply: true }); show(r); apply.disabled = true; }, null, 'Apply this file?'));
  draw(h('h1', {}, 'Import / export'), h('section', {}, h('h2', {}, 'Import a CSV'), field('Type', kind), field('File', file),
      h('div', { class: 'row' }, button('Preview', act(async () => { if (!file.files[0]) throw new Error('Choose a file first'); pending = { kind: kind.value, csv: await file.files[0].text() }; const r = await request('admin/import', pending); show(r); apply.disabled = r.errors.length > 0; }), true), apply), result),
    h('section', {}, h('h2', {}, 'Export'), h('div', { class: 'row' }, ['catalogue', 'prices', 'stock'].map((k) => h('a', { href: '/api/v1/admin/export?kind=' + k }, `Download ${k}.csv`)))));
}

async function activity(before = null) {
  const rows = await call('audit', { p_limit: 50, p_before: before });
  draw(h('h1', {}, 'Activity log'), h('section', {}, rows.length === 0 ? h('p', { class: 'muted' }, 'Nothing recorded.') : table(['When (UTC)', 'What', 'Who'], rows.map((e) => [e.at.slice(0, 19).replace('T', ' '), h('details', {}, h('summary', {}, `${e.action} ${e.entity} ${e.entity_id ?? ''}`), h('pre', {}, JSON.stringify(e.detail, null, 1))), e.actor ? e.actor.slice(-8) : 'system'])), rows.length === 50 && button('Older', act(() => activity(rows.at(-1).id)), true)));
}

async function team() {
  const email = input({ type: 'email', required: true }), role = select([['admin', 'Administrator'], ['staff_catalogue', 'Catalogue staff'], ['staff_orders', 'Orders and stock staff']]);
  const grant = select([['true', 'Give role'], ['false', 'Remove role']]);
  draw(h('h1', {}, 'Team access'), h('p', { class: 'muted' }, 'Create the sign-in in Supabase first. The person must set up two-step verification at first sign-in.'),
    h('form', { class: 'card', onsubmit: act(async () => { await call('roles.set', { p_email: email.value, p_role: role.value, p_grant: grant.value === 'true' }); }, 'Saved.', 'Change this person\'s access?') }, field('Email', email), field('Role', role), field('Action', grant), h('div', { class: 'row' }, h('button', {}, 'Save'))));
}

async function start() {
  me = await request('auth/me'); sessionEnds = me.session_ends ?? 0; lastRefresh = Date.now();
  if (!me.mfa) { me = null; return showLogin(); }
  const screens = [['Overview', overview], ['Products', products], ...catalogueScreens({ h, call, act, field, input, select, button, table, draw, can, openProduct: (id) => product(id) }), ['Prices', prices, ['owner', 'admin']], ['Stock', stock, ['owner', 'admin', 'staff_orders']],
    ['Orders', orders, ['owner', 'admin', 'staff_orders']], ...businessScreens({ h, call, act, field, input, select, button, table, draw, money, parseMoney, isoExp, exponentFor, lookups, say, can }), ...operationsScreens({ h, call, act, field, input, select, button, table, draw, money, parseMoney, isoExp, exponentFor, lookups, say, can }), ['Import / export', files], ['Activity', activity, ['owner', 'admin']], ['Team', team, ['owner']]];
  tabs.replaceChildren(...screens.filter(([, , roles]) => !roles || can(...roles)).map(([name, fn]) => {
    const b = h('button', { type: 'button' }, name);
    b.addEventListener('click', act(async () => { if (dirty && !window.confirm('Leave this screen? What you typed has not been saved.')) return; dirty = false; for (const x of tabs.children) x.removeAttribute('aria-current'); b.setAttribute('aria-current', 'true'); await fn(); }));
    return b;
  }));
  tabs.hidden = false; signout.hidden = false;
  tabs.firstChild.click();
}
signout.addEventListener('click', act(async () => { await request('auth/logout', {}); me = null; showLogin(); }));
start().catch(() => showLogin());
