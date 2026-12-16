// Operations screens: content and translations, distributor agreements, price history, warranty replacements,
// product evidence, OEM configurator requests, and operational alerts.
// Everything is inserted as text. Every rule (roles, fresh sign-in, locked states) is enforced again on the server.
export default function operationsScreens(ui) {
  const { h, call, act, field, input, select, button, table, draw, money, parseMoney, say, can } = ui;
  const exp = ui.isoExp;
  const words = (s) => String(s ?? '').replace(/_/g, ' ');
  const tag = (s) => h('span', { class: 'tag' }, words(s));
  const area = (props = {}) => h('textarea', { rows: 4, ...props });
  const section = (title, ...kids) => h('section', {}, h('h2', {}, title), ...kids);
  const empty = (text) => h('p', { class: 'muted' }, text);
  const opts = (list) => list.map((v) => [v, words(v)]);
  const when = (t) => (t ? String(t).slice(0, 16).replace('T', ' ') : '—');
  const FRESH = 'This needs a recent second-factor sign-in. If asked, sign out, sign in again and retry.';

  /* ---------- content and translations ---------- */
  async function content(locale = '') {
    const [pages, locales] = await Promise.all([call('content.list', { p_locale: locale || null }), call('locales.list')]);
    const key = input({ required: true, placeholder: 'e.g. about/our-story' }), loc = select(locales.map((l) => [l.code, `${l.code}${l.enabled ? '' : ' (off)'}`]), 'en'),
      title = input({ required: true }), body = area(), st = select(opts(['original', 'machine_draft', 'needs_review', 'reviewed']));
    const pick = select([['', 'All languages'], ...locales.map((l) => [l.code, l.code])], locale);
    pick.addEventListener('change', act(() => content(pick.value)));
    draw(h('h1', {}, 'Content and translations'),
      h('p', { class: 'muted' }, 'Pages stay private until you publish them. A translation made by machine or still waiting for review cannot be published; mark it "reviewed" after a person has checked it. Customers see English if a page is not published in their language.'),
      section('Languages', table(['Code', 'Name', 'Shown to customers'], locales.map((l) => [l.code, l.label, can('owner') ? button(l.enabled ? 'Turn off' : 'Turn on', act(async () => { await call('locales.set', { p_code: l.code, p_enabled: !l.enabled }); await content(locale); }, 'Saved.'), true) : (l.enabled ? 'yes' : 'no')]))),
      field('Show', pick),
      section('Pages', pages.length ? table(['Page', 'Language', 'Title', 'Translation', 'Live', ''], pages.map((p) => [p.key, p.locale, p.title, tag(p.translation_status), p.live ? (p.live_differs ? tag('live, edited since') : tag('live')) : 'no',
        h('span', { class: 'row' }, button('Edit', act(async () => { key.value = p.key; loc.value = p.locale; title.value = p.title; body.value = p.body; st.value = p.translation_status; scrollTo(0, document.body.scrollHeight); }), true),
          can('owner') && button(p.live ? (p.live_differs ? 'Publish changes' : 'Unpublish') : 'Publish', act(async () => { await call('content.publish', { p_id: p.id, p_publish: !p.live || p.live_differs }); await content(locale); }, 'Saved.', `${!p.live || p.live_differs ? 'Publish' : 'Unpublish'} this page?`), true))])) : empty('No pages yet.')),
      section('Write or edit a page', h('form', { onsubmit: act(async () => { await call('content.save', { p: { key: key.value, locale: loc.value, title: title.value, body: body.value, translation_status: st.value } }); await content(locale); }, 'Saved as a private draft.') },
        field('Page key', key), field('Language', loc), field('Title', title), field('Text', body), field('Translation status', st), h('div', { class: 'row' }, h('button', {}, 'Save draft')))));
  }

  /* ---------- distributor agreements ---------- */
  async function agreements() {
    const list = await call('agreements.list', {});
    const biz = input({ required: true, placeholder: 'trade account id (from the customer page)' }), kind = select(opts(['non_exclusive', 'exclusive'])), terr = input({ required: true, placeholder: 'e.g. GB or North West England' }),
      commit = input({ placeholder: 'yearly purchase commitment, e.g. 20000.00' }), cur = input({ maxlength: 3, value: 'GBP' }), from = input({ type: 'date' }), to = input({ type: 'date' }), ref = input({ placeholder: 'contract reference' }), perf = area({ rows: 2, placeholder: 'How performance is judged (needed for exclusive deals)' });
    const NEXT = { draft: ['proposed'], proposed: ['approved', 'draft'], approved: ['active'], active: ['ended', 'terminated'] };
    const note = input({ placeholder: 'note (10+ characters for owner approval of exclusive)' });
    draw(h('h1', {}, 'Distributor agreements'),
      h('p', { class: 'muted' }, 'Exclusive deals need a yearly commitment and a performance note. Only the owner can approve, activate, end or terminate. Every change is kept in the history. Nothing here changes any price.'),
      section('Agreements', list.length ? list.map((a) => h('div', { class: 'card' },
        h('p', {}, `${a.business} · ${words(a.kind)} · ${a.territory} · `, tag(a.state)),
        h('p', { class: 'muted' }, `Commitment ${a.annual_commitment_minor === null ? 'none' : money(a.annual_commitment_minor, a.currency ?? 'GBP')} · ${a.starts_on ?? '?'} to ${a.ends_on ?? '?'} · ref ${a.contract_ref ?? '—'}`),
        a.performance_note && h('p', { class: 'muted' }, a.performance_note),
        h('details', {}, h('summary', {}, `History (${a.history.length})`), h('ul', {}, a.history.map((e) => h('li', {}, `${when(e.at)} · ${words(e.event)}${e.note ? ' · ' + e.note : ''}`)))),
        (NEXT[a.state] ?? []).length > 0 && can('owner') && h('div', { class: 'row' }, (NEXT[a.state]).map((s) => button(words(s), act(async () => { await call('agreements.advance', { p_id: a.id, p_state: s, p_note: note.value || null }); await agreements(); }, 'Saved. ' , `Move this agreement to "${words(s)}"?`), s === 'ended' || s === 'terminated' || s === 'draft'))))) : empty('No agreements yet.'),
        can('owner') && h('p', { class: 'muted' }, FRESH), can('owner') && field('Note for the next change', note)),
      section('New agreement', h('form', { onsubmit: act(async () => { await call('agreements.save', { p: { business_id: biz.value, kind: kind.value, territory: terr.value, annual_commitment_minor: commit.value ? parseMoney(commit.value, exp(cur.value)) : '', currency: cur.value, starts_on: from.value, ends_on: to.value, contract_ref: ref.value, performance_note: perf.value } }); await agreements(); }, 'Saved as draft.') },
        field('Trade account id', biz), field('Type', kind), field('Territory', terr), field('Yearly commitment', commit), field('Currency', cur), field('Starts', from), field('Ends', to), field('Contract reference', ref), field('Performance note', perf), h('div', { class: 'row' }, h('button', {}, 'Save draft')))));
  }

  /* ---------- price history ---------- */
  async function priceHistory() {
    const sku = input({ required: true, placeholder: 'SKU' }), country = input({ maxlength: 2, value: 'GB' }), out = h('div', {}), why = input({ placeholder: 'reason (10+ characters)' });
    const show = async () => {
      const found = await call('prices.list', { p_country: country.value.toUpperCase(), p_search: sku.value, p_limit: 5, p_offset: 0 });
      const v = found.items.find((i) => i.sku.toLowerCase() === sku.value.trim().toLowerCase()) ?? found.items[0];
      if (!v) return out.replaceChildren(empty('No such SKU.'));
      const hist = await call('prices.history', { p_variant: v.variant_id, p_country: country.value.toUpperCase(), p_tier: null });
      out.replaceChildren(h('h2', {}, `${v.sku} · ${country.value.toUpperCase()}`), hist.length ? table(['Created', 'Tier', 'From qty', 'Price', 'Change', 'State', ''], hist.map((p) => [when(p.created_at), p.tier, String(p.min_qty), money(p.amount_minor, p.currency),
        p.change_minor === null ? '—' : `${p.change_minor > 0 ? '+' : ''}${money(p.change_minor, p.currency)} (${p.change_percent ?? '—'}%)`, tag(p.state),
        can('owner') && p.state !== 'draft' && button('Restore as draft', act(async () => { await call('prices.rollback', { p_price: p.id, p_reason: why.value }); await show(); }, 'A new DRAFT was created. Approve it in Pricing when ready.', 'Create a new draft with this older price? Nothing goes live until you approve it.'), true)])) : empty('No prices recorded.'));
    };
    draw(h('h1', {}, 'Price history'), h('p', { class: 'muted' }, 'Compare every price a product has had. Restoring never changes the live price: it only creates a draft, which you approve separately. ' + FRESH),
      h('form', { class: 'row', onsubmit: act(show) }, field('SKU', sku), field('Country', country), field('Reason for restoring', why), h('button', {}, 'Show history')), out);
  }

  /* ---------- warranty replacements ---------- */
  async function replacements() {
    const list = await call('replacements.list', {});
    const num = input({ required: true, placeholder: 'case id (from Returns)' }), sku = input({ required: true }), qty = input({ type: 'number', min: 1, value: 1 }), note = input();
    const loc = input({ placeholder: 'stock location id' }), carrier = input(), track = input();
    draw(h('h1', {}, 'Warranty replacements'), h('p', { class: 'muted' }, 'A replacement is requested from a warranty case, approved by the owner, then dispatched. Dispatch takes one item out of stock and keeps a record. ' + FRESH),
      section('Replacements', list.length ? table(['Case', 'SKU', 'Qty', 'State', 'Tracking', ''], list.map((r) => [r.case, r.sku, String(r.quantity), tag(r.state), [r.carrier, r.tracking_number].filter(Boolean).join(' ') || '—',
        h('span', { class: 'row' }, r.state === 'requested' && can('owner') && button('Approve', act(async () => { await call('replacements.advance', { p_id: r.id, p_state: 'approved' }); await replacements(); }, 'Approved.', 'Approve this replacement?'), true),
          r.state === 'approved' && button('Dispatch', act(async () => { await call('replacements.advance', { p_id: r.id, p_state: 'dispatched', p_location: loc.value || null, p_carrier: carrier.value, p_tracking: track.value }); await replacements(); }, 'Dispatched and stock reduced.', 'Dispatch this replacement and reduce stock?'), true),
          ['requested', 'approved'].includes(r.state) && button('Cancel', act(async () => { await call('replacements.advance', { p_id: r.id, p_state: 'cancelled' }); await replacements(); }, 'Cancelled.'), true))])) : empty('None yet.'),
        h('div', { class: 'row' }, field('Stock location id (to dispatch)', loc), field('Carrier', carrier), field('Tracking', track))),
      section('Request a replacement', h('form', { onsubmit: act(async () => { await call('replacements.request', { p_case: num.value, p_sku: sku.value, p_qty: Number(qty.value), p_note: note.value }); await replacements(); }, 'Requested.') },
        field('Warranty case id', num), field('SKU', sku), field('Quantity', qty), field('Note', note), h('div', { class: 'row' }, h('button', {}, 'Request')))));
  }

  /* ---------- product evidence ---------- */
  async function evidence(code = '') {
    const list = await call('evidence.list', { p_product_code: code || null });
    const q = input({ value: code, placeholder: 'product code, e.g. SB-DS-001' });
    const pc = input({ required: true }), kind = select(opts(['specification', 'packaging', 'quality_check', 'certificate', 'test_report'])), title = input({ required: true }), detail = area(), source = input({ placeholder: 'where this comes from (supplier document, lab, photo)' });
    draw(h('h1', {}, 'Product evidence'), h('p', { class: 'muted' }, 'Record specifications, packaging details, quality checks and certificates. Customers only ever see an item after the owner has verified it, and editing an item removes its verification.'),
      h('form', { class: 'row', onsubmit: act(() => evidence(q.value.trim().toUpperCase())) }, field('Filter by product', q), h('button', {}, 'Show')),
      section('Records', list.length ? table(['Product', 'Type', 'Title', 'Verified', ''], list.map((e) => [e.product_code, words(e.kind), h('span', {}, e.title, h('br'), h('span', { class: 'muted' }, e.detail.slice(0, 120))), e.verified ? tag('verified') : 'no',
        h('span', { class: 'row' }, button('Edit', act(async () => { pc.value = e.product_code; kind.value = e.kind; title.value = e.title; detail.value = e.detail; source.value = e.source ?? ''; window.__evId = e.id; scrollTo(0, document.body.scrollHeight); }), true),
          can('owner') && button(e.verified ? 'Withdraw' : 'Verify', act(async () => { await call('evidence.verify', { p_id: e.id, p_verified: !e.verified }); await evidence(code); }, 'Saved.', e.verified ? 'Stop showing this to customers?' : 'Confirm this is accurate and show it to customers?'), true))])) : empty('Nothing recorded yet.')),
      section('Add or change a record', h('form', { onsubmit: act(async () => { await call('evidence.save', { p: { id: window.__evId || '', product_code: pc.value, kind: kind.value, title: title.value, detail: detail.value, source: source.value } }); window.__evId = ''; await evidence(code); }, 'Saved. It stays hidden until verified.') },
        field('Product code', pc), field('Type', kind), field('Title', title), field('Detail', detail), field('Source', source), h('div', { class: 'row' }, h('button', {}, 'Save')))));
  }

  /* ---------- OEM configurator requests ---------- */
  async function oem(state = '') {
    const list = await call('configurator.list', { p_state: state || null });
    const pick = select([['', 'All'], ...opts(['new', 'feasibility', 'quote_prepared', 'declined', 'closed'])], state);
    pick.addEventListener('change', act(() => oem(pick.value)));
    const note = input({ placeholder: 'feasibility note' });
    draw(h('h1', {}, 'OEM and custom requests'), field('Show', pick), h('p', { class: 'muted' }, 'Requests sent from the configurator, with their attachments. Nothing here is a quotation or a promise of price or lead time.'),
      list.length ? list.map((r) => h('div', { class: 'card' }, h('p', {}, `${r.number} · ${r.who} (${r.email}) · `, tag(r.state)),
        h('p', { class: 'muted' }, Object.entries(r).filter(([k, v]) => v && !['id', 'number', 'who', 'email', 'state', 'files', 'created_at', 'feasibility_note'].includes(k) && typeof v !== 'object').map(([k, v]) => `${words(k)}: ${v}`).join(' · ')),
        r.feasibility_note && h('p', {}, 'Note: ' + r.feasibility_note),
        (r.files ?? []).length > 0 && h('p', {}, 'Files: ', (r.files).map((f, i) => h('a', { href: `/api/v1/admin/configurator.file?id=${f.id}`, target: '_blank', rel: 'noopener' }, `${i + 1} (${f.type.split('/')[1]}) `))),
        h('div', { class: 'row' }, ['feasibility', 'quote_prepared', 'declined', 'closed'].filter((s) => s !== r.state).map((s) => button(words(s), act(async () => { await call('configurator.advance', { p_id: r.id, p_state: s, p_note: note.value || null }); await oem(state); }, 'Saved.'), true))))) : empty('No requests.'),
      field('Note for the next change', note));
  }

  /* ---------- operational alerts ---------- */
  const ALERTS = { test_orders_with_genuine_lines: 'Test orders that also contain a real item (check them)', test_orders_with_unsettled_money: 'Test orders with money not refunded', orders_in_payment_review: 'Orders in payment review', unpaid_older_than_2h: 'Unpaid orders older than 2 hours', paid_without_customer_email: 'Paid orders with no customer email queued', notifications_dead: 'Notifications that failed for good', notifications_stuck: 'Notifications stuck waiting', mail_dead: 'Emails that failed for good', mail_stuck: 'Emails stuck waiting', paid_unshipped_older_than_3_days: 'Paid orders not dispatched after 3 days', refunds_or_reversals_last_7_days: 'Refunds or reversals in the last 7 days', replacements_awaiting_approval: 'Replacements waiting for approval', configurator_new: 'New OEM requests' };
  async function alerts(days = 30) {
    const [x, rec] = await Promise.all([call('ops.exceptions'), call('ops.reconciliation', { p_days: days })]);
    const d = input({ type: 'number', min: 1, max: 365, value: days });
    draw(h('h1', {}, 'Alerts and reconciliation'), h('p', { class: 'muted' }, 'Anything above zero needs a look. This page is read-only.'),
      section('Needs attention', table(['Check', 'Count'], Object.entries(ALERTS).map(([k, label]) => [label, x[k] > 0 ? h('strong', {}, String(x[k])) : '0']))),
      section('Payment reconciliation', h('p', { class: 'muted' }, 'Paid orders where the money received does not equal the order total.'),
        h('form', { class: 'row', onsubmit: act(() => alerts(Number(d.value))) }, field('Days to look back', d), h('button', {}, 'Check')),
        rec.length ? table(['Order', 'Status', 'Total', 'Received', 'Refunded'], rec.map((r) => [r.order, tag(r.status), money(r.total_minor, r.currency), money(r.captured_minor, r.currency), money(r.refunded_minor, r.currency)])) : empty('Every paid order matches its payments.')));
  }


  /* ---------- setup guide (owner) ---------- */
  async function setup() {
    const r = await fetch('/api/v1/admin/setup.status', { credentials: 'same-origin' });
    const st = r.ok ? await r.json() : null;
    const yn = (v) => (v ? '✓ set' : '✗ not set');
    const steps = (title, status, list) => h('div', { class: 'card' }, h('h3', {}, title), h('p', {}, status), h('ol', {}, list.map((t) => h('li', {}, t))));
    draw(h('h1', {}, 'Setup and configuration'),
      h('p', { class: 'muted' }, 'These checks show only whether a setting exists, never its value. Secrets are always pasted by you into the provider\'s own screen, never into chat or into this dashboard.'),
      st ? table(['Setting', 'State'], [['Environment', st.environment], ['Notification mode', st.notify_mode + (st.notify_mode === 'sink' ? ' (no real email leaves the system)' : st.notify_mode === 'allowlist' ? ` (real email only to ${st.notify_allowlist} listed test address${st.notify_allowlist === 1 ? '' : 'es'})` : '')], ['Database connection', yn(st.database)], ['Bot check (Turnstile)', yn(st.turnstile)],
        ['Owner email sender (Resend key and sender)', yn(st.owner_email)], ['RESEND_API_KEY set', yn(st.resend_key)], ['NOTIFY_FROM set', yn(st.notify_from)], ['PayPal mode', st.paypal.env], ['PayPal app keys', yn(st.paypal.client)], ['PayPal webhook id', yn(st.paypal.webhook)]]) : empty('Could not load the status.'),
      steps('1. Sign-in emails (Supabase SMTP with Resend)', 'This is set inside Supabase, so it cannot be checked from here. Test by using "Forgot password" with a test address.', [
        'Resend: API Keys → Create API key → permission "Sending access" → name it "staging only". Copy it once.',
        'Resend: Domains → confirm the sending domain shows Verified.',
        'Supabase (staging project) → Authentication → Emails → SMTP Settings → turn on Custom SMTP.',
        'Sender email: an address on the verified domain. Host smtp.resend.com, port 465, username resend, password = the key you copied. Save.',
        'Never reuse the production key. Delete the staging key in Resend when testing ends.']),
      steps('2. Bot check (Turnstile)', st ? yn(st.turnstile) : '', [
        'Cloudflare → Turnstile → open the staging widget → copy Site key and Secret key.',
        'Cloudflare → Workers & Pages → splendidbeauty-website → Settings → Variables and Secrets → Preview.',
        'TURNSTILE_SITE_KEY as plain text; TURNSTILE_SECRET_KEY as Secret. Redeploy the preview.']),
      steps('3. PayPal sandbox', st ? `Mode: ${st.paypal.env}. Keys: ${yn(st.paypal.client)}. Webhook: ${yn(st.paypal.webhook)}` : '', [
        'developer.paypal.com → Apps & Credentials → Sandbox → Create App (name "Splendid Beauty staging").',
        'Copy the Client ID and Secret. In Cloudflare Preview variables set PAYPAL_ENV = sandbox, PAYPAL_CLIENT_ID (text), PAYPAL_CLIENT_SECRET (Secret).',
        'In the same sandbox app add a webhook to https://luxury-redesign-preview.splendidbeauty-website.pages.dev/api/v1/payments/paypal/webhook, tick the payment capture and refund events, then copy the Webhook ID into PAYPAL_WEBHOOK_ID (text).',
        'Use only sandbox buyer accounts from the PayPal developer dashboard. No real money moves. Redeploy the preview and tell Claude.',
        'Apple Pay and Google Pay stay unverified until tested on eligible devices.']),
      steps('4. Encrypted backups (free, on your computer)', 'Runs on your own computer; this dashboard cannot see it.', [
        'Supabase → Project Settings → Database → SSL Configuration → Download certificate. Keep the file outside the repository.',
        'Windows PowerShell, in a clone of the repository: cd backend\\tools, then .\\backup-windows.ps1 -SslRootCert "path to the downloaded .crt". It asks for the database password and a backup passphrase in hidden prompts; nothing is typed in chat or on the command line.',
        'Without the certificate the backup refuses to run: the server identity must be verified. If the connection fails, do not switch verification off; send Claude the error text.',
        'Check the result with .\\backup-windows.ps1 -Verify "backup file", then practise a restore with .\\restore-test-windows.ps1 (throw-away local database only, never the staging or live database).',
        'Keep the passphrase in your password manager; without it the backup cannot be opened. Never commit, email or upload a backup.']),
      steps('4b. Real test emails (allowlist mode)', st ? `Mode now: ${st.notify_mode}` : '', [
        'Resend: use the separate staging key and a verified sender address.',
        'Cloudflare → Workers & Pages → splendidbeauty-website → Settings → Variables and Secrets → Preview: RESEND_API_KEY (Secret), NOTIFY_FROM (text, a sender on the verified domain), NOTIFY_MODE = allowlist, NOTIFY_ALLOWLIST = your one authorised test address (text, exact address, up to five, comma separated, no wildcards).',
        'Redeploy the preview. Any other recipient is recorded but never sent. Set NOTIFY_MODE back to sink when testing ends.']),
      steps('4c. Staging test pages and the second trade account', 'Staging only. Bot check is completed by you.', [
        'Second trade account: open /portal/trade in a different browser profile (or a private window), use Create login with a new plus-tagged address of your test mailbox, set your own password and confirm the email link. Then tell Claude.',
        'Back in stock: /portal/notify. Warranty and returns: /portal/service. OEM request with attachment: /portal/oem.',
        'ZZ test products stay in draft; Claude publishes them only during a test and hides them again.']),
      steps('5. Admin sign-in and second factor', 'You are signed in with a second factor now, so this part works.', [
        'Sensitive actions (publish prices, approve agreements, change roles, restore a price) ask for a second-factor sign-in within the last 15 minutes. If you see "recent sign-in required", sign out, sign in with the authenticator code, and repeat the action.']));
  }

  /* ---------- finance: expenses and profit report (owner) ---------- */
  const CATS = ['advertising', 'marketplace_fees', 'platform_fees', 'software', 'packaging', 'shipping_supplies', 'samples', 'travel', 'professional_fees', 'staff', 'operations', 'other', 'manufacturing', 'shipping', 'payment_fees'];
  const ORDER_LEVEL = new Set(['manufacturing', 'shipping', 'payment_fees']);
  async function finance(from = '', to = '', group = 'month') {
    const [rep, list] = await Promise.all([call('profit.report', { p_from: from || null, p_to: to || null, p_group: group }), call('expenses.list', { p_from: from || null, p_to: to || null })]);
    const f = input({ type: 'date', value: from }), t = input({ type: 'date', value: to }), grp = select([['all', 'Whole period'], ['month', 'By month'], ['quarter', 'By quarter'], ['year', 'By year']], group);
    const date = input({ type: 'date', required: true }), cat = select(CATS.map((c) => [c, words(c) + (ORDER_LEVEL.has(c) ? ' (already in order costs)' : '')])), amount = input({ required: true, placeholder: 'e.g. 45.00' }), cur = input({ maxlength: 3, value: 'GBP' }), sup = input({ placeholder: 'supplier (optional)' }), note = input({ placeholder: 'note (optional)' });
    const why = input({ placeholder: 'reason for voiding (5+ characters)' });
    const q = `from=${encodeURIComponent(f.value)}&to=${encodeURIComponent(t.value)}&group=${encodeURIComponent(group)}`;
    draw(h('h1', {}, 'Finance'), h('p', { class: 'muted' }, `Period ${rep.from} to ${rep.to}. Each currency is shown on its own and nothing is converted. Orders count in the period they were paid. Profit counts only orders whose cost basis is complete. Manufacturing, shipping and payment-fee entries are shown but not deducted again, because order costs already include them. Partner commissions come from the commission ledger. This is an estimate, not accounts.`),
      h('form', { class: 'row', onsubmit: act(() => finance(f.value, t.value, grp.value)) }, field('From', f), field('To', t), field('Group', grp), h('button', {}, 'Show')),
      h('p', {}, h('a', { href: `/api/v1/admin/finance.csv?kind=profit&${q}` }, 'Download profit report (CSV)'), ' · ', h('a', { href: `/api/v1/admin/finance.csv?kind=orders&${q}` }, 'Order profitability (CSV)'), ' · ', h('a', { href: `/api/v1/admin/finance.csv?kind=expenses&${q}` }, 'Expenses (CSV)')),
      section('Profit and loss', rep.currencies.length ? rep.currencies.map((c) => h('div', { class: 'card' }, h('h3', {}, c.currency),
        table(['Period', 'Orders', 'Revenue', 'Refunded', 'Est. order profit', 'Overhead', 'Commissions', 'Profit after costs', 'Orders lacking cost basis'], c.periods.map((p) => [p.period, String(p.orders), money(p.revenue_minor, c.currency, c.exponent), money(p.refunded_minor, c.currency, c.exponent),
          money(p.estimated_order_profit_minor, c.currency, c.exponent), money(p.overhead_expenses_minor, c.currency, c.exponent), money(p.commissions_minor, c.currency, c.exponent), money(p.estimated_profit_after_costs_minor, c.currency, c.exponent), String(p.orders_without_cost_basis)])),
        c.periods.some((p) => !p.complete) && h('p', { class: 'muted' }, 'Some orders have no complete cost basis yet, so profit for those periods is incomplete.'))) : empty('No paid orders or expenses in this period.')),
      section('Record an expense', h('form', { onsubmit: act(async () => { await call('expenses.save', { p: { incurred_on: date.value, category: cat.value, currency: cur.value, amount_minor: parseMoney(amount.value, exp(cur.value)), supplier: sup.value, note: note.value } }); await finance(f.value, t.value, grp.value); }) },
        field('Date', date), field('Category', cat), field('Amount', amount), field('Currency', cur), field('Supplier', sup), field('Note', note), h('div', { class: 'row' }, h('button', {}, 'Save expense')))),
      section('Expenses', list.length ? [field('Reason to void', why), table(['Date', 'Category', 'Supplier', 'Amount', 'Status', ''], list.map((x) => [x.incurred_on, words(x.category), x.supplier ?? '', money(x.amount_minor, x.currency, x.exponent), tag(x.status),
        x.status === 'recorded' && button('Void', act(async () => { try { await call('expenses.void', { p_id: x.id, p_reason: why.value }); } catch (e) { say(String(e.message).includes('recent_sign_in') ? FRESH : 'Void needs a reason of 5 or more characters.', true); return; } await finance(f.value, t.value, grp.value); }))]))] : empty('No expenses recorded in this period.')));
  }


  /* ---------- marketing: campaigns, attribution, segments, retention, consent (admin; spend and reminder switch are owner-only) ---------- */
  const CHANNELS = ['google_ads', 'meta_ads', 'influencer', 'ambassador', 'email', 'organic_social', 'seo', 'wholesale', 'other'];
  const SEGMENTS = ['never_bought', 'one_time_buyers', 'repeat_buyers', 'lapsed_90_days', 'trade_or_professional', 'marketing_confirmed', 'pending_confirmation', 'unsubscribed', 'enquirers_never_bought', 'saved_cart_no_order'];
  async function marketing(from = '', to = '', seg = '') {
    const range = { p_from: from || null, p_to: to || null };
    const [camp, list, disc, ret, segs, consent, set] = await Promise.all([call('campaigns.report', range), call('campaigns.list'), call('discounts.report', range), call('retention.report', range), call('segments.summary', {}), call('consent.summary'), call('marketing.settings')]);
    const segRows = seg ? await call('segments.list', { p_segment: seg, p_limit: 100, p_offset: 0 }) : [];
    const f = input({ type: 'date', value: from }), t = input({ type: 'date', value: to });
    const again = () => marketing(f.value, t.value, seg);
    const key = input({ required: true, placeholder: 'utm_campaign value, e.g. meta-spring' }), name = input({ required: true }), chan = select(CHANNELS.map((c) => [c, words(c)]));
    const sc = select(list.map((c) => [c.id, `${c.name} (${c.key})`])), sd = input({ type: 'date', required: true }), sa = input({ required: true, placeholder: 'e.g. 50.00' }), scur = input({ maxlength: 3, value: 'GBP' });
    const on = set.cart_reminders_enabled === 'true';
    const checks = ['consent_flow_verified', 'sender_configured', 'privacy_notice_updated', 'legal_review_done'].map((k) => [k, h('input', { type: 'checkbox' })]);
    const segPick = select([['', 'Choose a segment'], ...SEGMENTS.map((x) => [x, words(x)])], seg); segPick.addEventListener('change', act(() => marketing(f.value, t.value, segPick.value)));
    const m = (v, c, e) => (v == null ? '—' : money(v, c, e));
    draw(h('h1', {}, 'Marketing'),
      h('p', { class: 'muted' }, 'Per-currency figures, nothing converted. Orders are attributed to the first campaign seen at checkout. ROAS needs recorded ad spend. Marketing email is sent only to people who confirmed by email; nothing here sends email.'),
      h('form', { class: 'row', onsubmit: act(again) }, field('From', f), field('To', t), h('button', {}, 'Show')),
      section('Campaign results', camp.rows.length ? table(['Campaign', 'Channel', 'Currency', 'Orders', 'New customers', 'Net revenue', 'Spend', 'ROAS'], camp.rows.map((r) => [r.campaign, words(r.channel), r.currency, String(r.orders), String(r.new_customers), m(r.net_revenue_minor, r.currency, r.exponent ?? 2), m(r.spend_minor, r.currency, r.exponent ?? 2), r.roas == null ? '—' : String(r.roas)])) : empty('No attributed orders or spend in this period.')),
      section('Campaigns', list.length ? table(['Key', 'Name', 'Channel', 'Status'], list.map((c) => [c.key, c.name, words(c.channel), tag(c.status)])) : empty('No campaigns yet.'),
        h('form', { onsubmit: act(async () => { await call('campaigns.save', { p: { key: key.value, name: name.value, channel: chan.value } }); await again(); }) }, field('Tracking key', key), field('Name', name), field('Channel', chan), h('div', { class: 'row' }, h('button', {}, 'Add campaign')))),
      can('owner') && list.length > 0 && section('Record ad spend', h('p', { class: 'muted' }, 'Entered once: it is also written to the expense ledger as advertising, so profit and ROAS never count it twice.'),
        h('form', { onsubmit: act(async () => { await call('campaigns.spend', { p_campaign: sc.value, p_spent_on: sd.value, p_currency: scur.value, p_amount_minor: parseMoney(sa.value, exp(scur.value)) }); await again(); }) }, field('Campaign', sc), field('Date', sd), field('Amount', sa), field('Currency', scur), h('div', { class: 'row' }, h('button', {}, 'Record spend')))),
      section('Promotional codes', disc.length ? table(['Code', 'Currency', 'Orders', 'Customers', 'Revenue', 'Discount given', 'Refunded'], disc.map((d) => [d.code, d.currency, String(d.orders), String(d.customers), money(d.revenue_minor, d.currency, d.exponent), money(d.discount_given_minor, d.currency, d.exponent), money(d.refunded_minor, d.currency, d.exponent)])) : empty('No paid orders used a code in this period.')),
      section('Repeat purchases', h('p', {}, `Customers ${ret.summary.customers ?? 0}, repeat ${ret.summary.repeat_customers ?? 0}${ret.summary.repeat_rate_percent == null ? '' : ` (${ret.summary.repeat_rate_percent}%)`}. A repeat is a second paid order by the same email.`),
        ret.cohorts.length ? table(['First order month', 'Currency', 'Customers', 'Repeat within 90 days', 'Rate %', 'Avg days to 2nd order'], ret.cohorts.map((c) => [c.cohort, c.currency, String(c.customers), String(c.repeat_within_90_days), String(c.repeat_rate_percent ?? '—'), String(c.avg_days_to_second_order ?? '—')])) : empty('No first orders in this period.')),
      section('Customer segments', table(['Segment', 'People'], Object.entries(segs.segments).filter(([, v]) => typeof v === 'number').map(([k, v]) => [words(k), String(v)])), field('Show people in', segPick),
        seg && (segRows.length ? table(['Email', 'Name', 'Country', 'Orders', 'Type', 'Marketing confirmed'], segRows.map((r) => [r.email, r.full_name ?? '', r.country ?? '', String(r.orders), words(r.kind), r.marketing_confirmed ? 'yes' : 'no'])) : empty('Nobody in this segment.')),
        h('p', { class: 'muted' }, 'Send promotional email only to people marked "Marketing confirmed: yes".')),
      section('Consent', h('p', {}, Object.entries(consent.states).map(([k, v]) => `${words(k)}: ${v}`).join(' · ') || 'No records yet.'),
        consent.recent.length ? table(['When', 'Email', 'Marketing', 'Source'], consent.recent.slice(0, 15).map((c) => [when(c.at), c.email, c.marketing ? 'on' : 'off', c.source])) : empty('No consent history yet.')),
      section('Cart reminder emails', h('p', {}, on ? 'Switched ON.' : 'Switched OFF (default). No reminder email is queued while this is off.'),
        can('owner') && h('form', { onsubmit: act(async () => { const c = Object.fromEntries(checks.map(([k, b]) => [k, b.checked ? 'true' : 'false'])); try { await call('marketing.setting', { p_key: 'cart_reminders_enabled', p_value: on ? 'false' : 'true', p_checks: c }); } catch (e) { say(String(e.message).includes('recent_sign_in') ? FRESH : 'Tick every check before switching on.', true); return; } await again(); }) },
          on ? h('p', { class: 'muted' }, 'Switch off at any time.') : [h('p', { class: 'muted' }, 'Tick each only when it is really done:'), ...checks.map(([k, b]) => h('label', { class: 'row' }, b, ' ' + words(k)))], h('div', { class: 'row' }, h('button', {}, on ? 'Switch off' : 'Switch on')))));
  }

  const CONTENT_ROLES = ['owner', 'admin'];
  return [['Content', content, CONTENT_ROLES], ['Agreements', agreements, ['owner', 'admin']], ['Price history', priceHistory, ['owner', 'admin']], ['Replacements', replacements, ['owner', 'admin', 'staff_orders']],
    ['Evidence', evidence, CONTENT_ROLES], ['OEM requests', oem, ['owner', 'admin', 'staff_orders']], ['Alerts', alerts, ['owner', 'admin']], ['Finance', finance, ['owner']], ['Marketing', marketing, ['owner', 'admin']], ['Setup', setup, ['owner']]];
}
