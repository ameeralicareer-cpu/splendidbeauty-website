// Business screens: customers, quotations, trade orders, partners, returns and reports.
// Data is always inserted as text. Every rule is enforced again on the server.
export default function businessScreens(ui) {
  const { h, call, act, field, input, select, button, table, draw, money, parseMoney, exponentFor, lookups, say, can } = ui;
  const words = (s) => String(s ?? '').replace(/_/g, ' ');
  const tag = (s) => h('span', { class: 'tag' }, words(s));
  const m = (minor, currency, exponent) => (minor === null || minor === undefined ? '—' : money(minor, currency, exponent));
  const area = (props = {}) => h('textarea', { rows: 3, ...props });
  const section = (title, ...kids) => h('section', {}, h('h2', {}, title), ...kids);
  const empty = (text) => h('p', { class: 'muted' }, text);
  const form = (label, onSubmit, ...fields) => h('form', { class: 'row', onsubmit: onSubmit }, ...fields, h('button', {}, label));
  const options = (list) => list.map((v) => [v, words(v)]);
  const lines = (text) => text.split('\n').map((l) => l.trim()).filter(Boolean);

  /* ---------- customers (CRM) ---------- */
  async function customers(search = '') {
    const r = await call('crm.list', { p_search: search || null });
    const q = input({ type: 'search', value: search });
    const name = input({ required: true }), email = input({ type: 'email', required: true }), kind = select(options(['trade', 'distributor', 'academy', 'private_label', 'rep', 'ambassador', 'affiliate', 'retail', 'other']));
    draw(h('h1', {}, 'Customers'),
      h('p', {}, Object.entries(r.pipeline).map(([s, n]) => `${words(s)}: ${n}`).join(' · ') || 'No customers yet.'),
      r.due.length > 0 && section('Follow-ups due', r.due.map((f) => h('div', { class: 'row' }, h('span', {}, `${f.due_on} · ${f.name}: ${f.note}`),
        button('Open', act(() => customer(f.account_id)), true), button('Done', act(async () => { await call('crm.followup.done', { p_id: f.id }); await customers(search); }), true)))),
      section('Enquiries', r.enquiries.length ? table(['Reference', 'Type', 'From', 'Status', ''], r.enquiries.map((e) => [e.number, words(e.kind), e.name, tag(e.status), button('Open', act(() => customer(e.account_id)), true)])) : empty('None yet.')),
      form('Search', act(() => customers(q.value)), field('Name or email', q)),
      section('All customers', r.accounts.length ? table(['Name', 'Type', 'Stage', 'Trade account', ''], r.accounts.map((a) => [`${a.name} (${a.country ?? '?'})`, words(a.kind), tag(a.stage), a.trade_status ? tag(a.trade_status) : '—', button('Open', act(() => customer(a.id)), true)])) : empty('None found.')),
      section('Add a customer', form('Add', act(async () => customer(await call('crm.save', { p: { name: name.value, email: email.value, kind: kind.value } }))), field('Company or name', name), field('Email', email), field('Type', kind))));
  }
  async function customer(id) {
    const d = (await lookups(), await call('crm.get', { p_id: id })), a = d.account, reload = () => customer(id);
    const stage = select(options(['new', 'contacted', 'qualified', 'quoted', 'negotiating', 'won', 'repeat', 'lost']), a.stage);
    const type = select(options(['note', 'call', 'email', 'meeting', 'negotiation', 'sample'])), note = area({ required: true }), due = input({ type: 'date' });
    const country = input({ value: a.country ?? 'GB', maxlength: 2 }), quoteLines = area({ placeholder: 'One per line: SKU, quantity' });
    const wKind = select([['sample', 'Sample'], ['private_label', 'Private label project']]), wTitle = input({ required: true }), wTotal = input({ placeholder: 'Agreed total, e.g. 450.00' });
    const spec = Object.fromEntries(['instrument', 'steel', 'size', 'finish', 'branding', 'packaging', 'quantity'].map((k) => [k, input()]));
    const partnerList = can('owner', 'admin') ? (await call('partners.list').catch(() => [])).filter((x) => x.status === 'approved' && x.account_id !== id) : [], refer = select([['', 'No referrer'], ...partnerList.map((x) => [x.id, x.name])], a.referred_by ?? '');
    const sku = input({ required: true }), pc = input({ value: a.country ?? 'GB', maxlength: 2 }), qty = input({ type: 'number', value: 1, min: 1 }), amount = input({ required: true, placeholder: '12.50' });
    draw(button('← All customers', act(() => customers()), true), h('h1', {}, a.name),
      section('Profile', h('p', {}, [a.contact_name, a.email, a.phone, a.country, a.website, words(a.kind)].filter(Boolean).join(' · ')),
        form('Save stage', act(async () => { await call('crm.save', { p: { id, stage: stage.value } }); await reload(); }, 'Saved.'), field('Pipeline stage', stage)),
        can('owner', 'admin') && form('Referred by (for commission)', act(async () => { await call('partners.refer', { p_account: id, p_partner: refer.value || null }); await reload(); }, 'Referral saved.', refer.value ? 'Attribute this customer to the chosen partner? Future commission follows this.' : 'Remove the referral from this customer?'), field('Approved partner', refer), h('p', { class: 'muted' }, 'Only approved partners can be chosen. A customer cannot be their own referrer. Existing commissions are not changed.'))),
      d.trade && section('Trade account', h('p', {}, `${words(d.trade.kind)} · `, tag(d.trade.status)),
        can('owner', 'admin') && h('div', { class: 'row' }, ['approved', 'rejected', 'suspended'].filter((s) => s !== d.trade.status).map((s) =>
          button(words(s === 'approved' ? 'approve' : s === 'rejected' ? 'reject' : 'suspend'), act(async () => { await call('trade.review', { p_business: d.trade.id, p_status: s }); await reload(); }, 'Saved.', `Set this trade account to ${s}?`), s !== 'approved')))),
      d.trade && section('Private prices',
        d.prices.length ? table(['SKU', 'Country', 'From qty', 'Price', 'State', ''], d.prices.map((p) => [p.sku, p.country, String(p.min_qty), m(p.amount_minor, p.currency), tag(p.state),
          can('owner') && h('div', { class: 'row' }, p.state === 'draft' && button('Approve', act(async () => { await call('trade.price.state', { p_id: p.id, p_state: 'approved' }); await reload(); }, 'Approved.', 'Approve this private price?'), true),
            button('Remove', act(async () => { await call('trade.price.state', { p_id: p.id, p_state: 'retired' }); await reload(); }), true))])) : empty('No customer-specific prices.'),
        can('owner', 'admin') && form('Add draft price', act(async () => { await call('trade.price', { p_account: id, p_sku: sku.value, p_country: pc.value, p_min_qty: Number(qty.value), p_amount: parseMoney(amount.value, exponentFor(pc.value)) }); await reload(); }, 'Saved as draft.'),
          field('SKU', sku), field('Country', pc), field('From quantity', qty), field('Unit price', amount))),
      d.enquiries.length > 0 && section('Enquiries', d.enquiries.map((e) => h('div', { class: 'card' }, h('p', {}, `${e.number} · ${words(e.kind)} · `, tag(e.status)), e.message && h('p', {}, e.message),
        Object.keys(e.details).length > 0 && h('p', { class: 'muted' }, Object.entries(e.details).map(([k, v]) => `${k}: ${v}`).join(' · ')),
        h('div', { class: 'row' }, button('Draft quotation', act(async () => quote(await call('quotes.create', { p: { enquiry_id: e.id } }))), true),
          e.status !== 'closed' && button('Close', act(async () => { await call('enquiry.status', { p_id: e.id, p_status: 'closed' }); await reload(); }), true))))),
      section('Quotations', d.quotations.length ? table(['Number', 'Total', 'Status', ''], d.quotations.map((x) => [x.number, m(x.total_minor, x.currency, x.exponent), tag(x.status), button('Open', act(() => quote(x.id)), true)])) : empty('None yet.'),
        h('form', { onsubmit: act(async () => {
          const rows = lines(quoteLines.value).map((l) => { const [s, n] = l.split(',').map((x) => x.trim()); return { sku: s, quantity: n }; });
          await quote(await call('quotes.create', { p: { account_id: id, country: country.value, lines: rows } }));
        }) }, field('Country', country), field('Items', quoteLines), h('div', { class: 'row' }, h('button', {}, 'Draft quotation')))),
      section('Orders and samples', d.orders.length ? table(['Number', 'What', 'Stage', ''], d.orders.map((o) => [o.number, o.title, tag(o.stage), button('Open', act(() => work(o.id)), true)])) : empty('None yet.'),
        h('form', { onsubmit: act(async () => { await call('work.create', { p: { account_id: id, kind: wKind.value, title: wTitle.value, total_minor: wTotal.value ? parseMoney(wTotal.value, exponentFor(a.country ?? 'GB')) : 0,
            spec: Object.fromEntries(Object.entries(spec).map(([k, el]) => [k, el.value]).filter(([, v]) => v)) } }); await reload(); }, 'Created.') },
          field('Type', wKind), field('Title', wTitle), field('Total (private label)', wTotal), Object.entries(spec).map(([k, el]) => field(k[0].toUpperCase() + k.slice(1), el)), h('div', { class: 'row' }, h('button', {}, 'Create')))),
      section('History and follow-up',
        h('form', { onsubmit: act(async () => { await call('crm.note', { p_account: id, p_type: type.value, p_body: note.value, p_follow_up: due.value || null }); await reload(); }, 'Saved.') },
          field('Type', type), field('Record', note), field('Remind me on (optional)', due), h('div', { class: 'row' }, h('button', {}, 'Add record'))),
        d.follow_ups.filter((f) => !f.done_at).map((f) => h('p', {}, `Follow up ${f.due_on}: ${f.note}`)),
        d.activities.length ? table(['When', 'Type', 'Record'], d.activities.map((x) => [x.at.slice(0, 10), words(x.type), x.body])) : empty('Nothing recorded.')));
  }

  /* ---------- quotations ---------- */
  async function quotes() {
    const r = await call('quotes.list');
    draw(h('h1', {}, 'Quotations'), section('Latest', r.length ? table(['Number', 'Customer', 'Total', 'Status', ''], r.map((x) => [x.number, x.customer, m(x.total_minor, x.currency, x.currency_exponent), h('span', {}, tag(x.status), x.needs_prices ? ' needs prices' : ''), button('Open', act(() => quote(x.id)), true)]))
      : empty('No quotations yet. Create one from a customer or an enquiry.')));
  }
  async function quote(id) {
    const q = await call('quotes.get', { p_id: id }), reload = () => quote(id), draft = q.status === 'draft';
    const rows = q.lines.map((l) => ({ l, qty: input({ type: 'number', min: 1, value: l.quantity }), unit: input({ value: l.unit_minor === null ? '' : (l.unit_minor / 10 ** q.exponent).toFixed(q.exponent) }), spec: input({ value: l.specification ?? '' }) }));
    const sku = input({ placeholder: 'SKU, or leave empty' }), desc = input({ placeholder: 'Description if no SKU' }), n = input({ type: 'number', min: 1, value: 1 });
    const discount = input({ value: (q.discount_minor / 10 ** q.exponent).toFixed(q.exponent) }), valid = input({ type: 'date', value: q.valid_until }), notes = area({ value: q.notes ?? '' });
    const kind = select([['bulk', 'Bulk order'], ['private_label', 'Private label']]);
    const keep = (r) => ({ sku: r.l.sku ?? '', description: r.l.description, specification: r.spec.value, quantity: r.qty.value, ...(r.unit.value.trim() ? { unit_minor: String(parseMoney(r.unit.value, q.exponent)) } : {}) });
    const save = async (extra) => call('quotes.save', { p: { id, discount_minor: parseMoney(discount.value || '0', q.exponent), valid_until: valid.value, notes: notes.value, lines: [...rows.map(keep), ...(extra ? [extra] : [])] } });
    draw(button('← All quotations', act(() => quotes()), true), h('h1', {}, `${q.number} · ${words(q.status)}`),
      h('p', {}, `${q.customer.name} · ${q.customer.email} · ${q.country} · `, button('Customer record', act(() => customer(q.account_id)), true)),
      h('p', {}, h('a', { href: '/api/v1/admin/quotation.pdf?id=' + id }, 'Download PDF')),
      section('Lines', rows.length === 0 && empty('No lines yet.'), rows.map((r) => h('div', { class: 'card' }, h('p', {}, `${r.l.sku ? r.l.sku + ' · ' : ''}${r.l.description}`, ' ', tag(r.l.price_source)),
        draft ? h('div', { class: 'row' }, field('Specification', r.spec), field('Quantity', r.qty), field(`Unit price (${q.currency})`, r.unit), button('Remove', act(async () => { rows.splice(rows.indexOf(r), 1); await save(); await reload(); }), true))
          : h('p', {}, `${r.l.quantity} × ${m(r.l.unit_minor, q.currency, q.exponent)}`))),
        h('p', {}, h('b', {}, `Total ${m(q.total_minor, q.currency, q.exponent)}`), q.discount_minor ? ` after discount ${m(q.discount_minor, q.currency, q.exponent)}` : '')),
      draft && h('form', { class: 'card', onsubmit: act(async () => { await save(sku.value || desc.value ? { sku: sku.value.trim(), description: desc.value, quantity: n.value } : null); await reload(); }, 'Saved.') },
        h('h2', {}, 'Edit'), h('div', { class: 'row' }, field('Add SKU', sku), field('or description', desc), field('Quantity', n)), field(`Discount (${q.currency})`, discount), field('Valid until', valid), field('Notes shown to customer', notes), h('div', { class: 'row' }, h('button', {}, 'Save changes'))),
      h('div', { class: 'row' },
        draft && can('owner') && button('Approve quotation', act(async () => { await call('quotes.approve', { p_id: id }); await reload(); }, 'Approved. It can now be sent.', 'Approve these figures? They cannot be edited afterwards.')),
        q.status === 'approved' && button('Email to customer', act(async () => { await call('quotes.send', { p_id: id }); await reload(); }, 'Queued to send.', `Email ${q.number} to ${q.customer.email}?`)),
        ['draft', 'approved', 'sent'].includes(q.status) && can('owner', 'admin') && button('Cancel', act(async () => { await call('quotes.decide', { p_id: id, p_decision: 'cancelled' }); await reload(); }, 'Cancelled.', 'Cancel this quotation?'), true)),
      q.status === 'sent' && can('owner', 'admin') && form('Record acceptance', act(async () => { await call('quotes.decide', { p_id: id, p_decision: 'accepted', p_kind: kind.value }); await works(); }, 'Order created.', 'Record that the customer accepted?'), field('Create as', kind)));
  }

  /* ---------- samples, bulk and private-label orders ---------- */
  async function works() {
    const r = await call('work.list');
    draw(h('h1', {}, 'Wholesale and private label'), section('Samples, bulk and private label', r.length ? table(['Number', 'Customer', 'Stage', 'Due', ''], r.map((o) => [`${o.number} · ${words(o.kind)}`, o.customer, tag(o.stage), o.due_on ?? '—', button('Open', act(() => work(o.id)), true)])) : empty('None yet.')));
  }
  async function work(id) {
    const o = (await call('work.list')).find((x) => x.id === id), reload = () => work(id);
    if (!o) return works();
    const next = o.stages[o.stages.indexOf(o.stage) + 1], closed = ['completed', 'closed', 'cancelled'].includes(o.stage);
    const specEdit = Object.fromEntries(['instrument', 'steel', 'size', 'finish', 'branding', 'packaging', 'quantity'].map((k) => [k, input({ value: o.spec[k] ?? '' })]));
    const carrier = input(), tracking = input(), amount = input({ placeholder: '0.00' }), reference = input({ required: true }), on = input({ type: 'date' });
    draw(button('← All wholesale orders', act(() => works()), true), h('h1', {}, `${o.number} · ${words(o.stage)}`),
      section(o.title, h('p', {}, `${o.customer} · ${words(o.kind)}${o.due_on ? ' · due ' + o.due_on : ''}${o.tracking_number ? ' · ' + [o.carrier, o.tracking_number].filter(Boolean).join(' ') : ''}`),
        Object.keys(o.spec).length > 0 && h('p', {}, Object.entries(o.spec).map(([k, v]) => `${k}: ${v}`).join(' · ')), h('p', { class: 'muted' }, 'Steps: ' + o.stages.map(words).join(' → '))),
      !closed && can('owner', 'admin', 'staff_orders') && form('Edit specification', act(async () => { const next = { ...o.spec }; for (const [k, el] of Object.entries(specEdit)) { if (el.value.trim()) next[k] = el.value.trim(); else delete next[k]; } await call('work.spec', { p_id: id, p: next }); await reload(); }, 'Specification saved.', 'Save this specification? It replaces the one shown above.'), Object.entries(specEdit).map(([k, el]) => field(k[0].toUpperCase() + k.slice(1), el))),
      o.total_minor > 0 && section('Money', h('p', {}, `Total ${m(o.total_minor, o.currency, o.exponent)} · advance due ${m(o.advance_due_minor, o.currency, o.exponent)} · received ${m(o.paid_minor, o.currency, o.exponent)}`),
        can('owner') && form('Record payment received', act(async () => { await call('work.payment', { p_id: id, p_amount: parseMoney(amount.value, o.exponent), p_reference: reference.value, p_received_on: on.value || null }); await reload(); }, 'Recorded.', 'Record that this money has arrived?'),
          field(`Amount (${o.currency})`, amount), field('Bank or PayPal reference', reference), field('Date received', on))),
      !closed && next && form(`Move to: ${words(next)}`, act(async () => { await call('work.advance', { p_id: id, p_stage: next, p_carrier: carrier.value || null, p_tracking: tracking.value || null }); await reload(); }, 'Updated.'), field('Carrier (when dispatching)', carrier), field('Tracking number', tracking)),
      !closed && can('owner') && button('Cancel order', act(async () => { await call('work.advance', { p_id: id, p_stage: 'cancelled' }); await reload(); }, 'Cancelled.', 'Cancel this order?'), true));
  }

  /* ---------- partners ---------- */
  async function partners() {
    const list = await call('partners.list'), codes = await call('discounts.list'), people = await call('crm.list');
    const who = select(people.accounts.map((a) => [a.id, `${a.name} (${a.email})`])), kind = select(options(['distributor', 'rep', 'academy', 'ambassador', 'affiliate']));
    const dc = input({ required: true }), dp = input({ type: 'number', min: 1, max: 50, required: true }), dpartner = select([['', 'No partner'], ...list.map((p) => [p.id, p.name])]), active = select([['false', 'Off'], ['true', 'On']]);
    draw(h('h1', {}, 'Partners'), list.length === 0 && empty('No partners yet.'),
      list.map((p) => section(`${p.name} · ${words(p.kind)}`, h('p', {}, tag(p.status), ` ${p.code ? 'code ' + p.code + ' · ' : ''}commission ${p.commission_percent ?? 'not agreed'}${p.commission_percent === null ? '' : '%'}${p.countries.length ? ' · ' + p.countries.join(', ') + (p.exclusive ? ' (exclusive)' : '') : ''} · ${p.retail_sales} sales · ${p.referred_customers} referred`),
        p.balances.map((b) => h('p', {}, `${b.currency}: waiting ${m(b.accrued_minor, b.currency, b.exponent)} · approved ${m(b.approved_unpaid_minor, b.currency, b.exponent)} · paid ${m(b.paid_out_minor, b.currency, b.exponent)}`)),
        h('div', { class: 'row' }, button('Open', act(() => partner(p)), true)))),
      can('owner') && section('Add a partner', form('Add', act(async () => { await call('partners.save', { p: { account_id: who.value, kind: kind.value } }); await partners(); }, 'Added. Agree terms, then approve.'), field('Customer record', who), field('Type', kind))),
      section('Discount codes', table(['Code', 'Percent', 'Country', 'Active'], codes.map((c) => [c.code, `${c.percent}%`, c.country ?? 'all', c.active ? 'yes' : 'no'])),
        can('owner') && form('Save code', act(async () => { await call('discounts.save', { p_code: dc.value, p_percent: Number(dp.value), p_country: null, p_partner: dpartner.value || null, p_active: active.value === 'true' }); await partners(); }, 'Saved.', 'Save this discount code?'), field('Code', dc), field('Percent off', dp), field('Credit to', dpartner), field('Switched', active))));
  }
  async function partner(p) {
    const d = await call('commissions.list', { p_partner: p.id }), reload = async () => partner((await call('partners.list')).find((x) => x.id === p.id));
    const code = input({ value: p.code ?? '' }), rate = input({ value: p.commission_percent ?? '' }), countries = input({ value: p.countries.join(', ') }), excl = select([['false', 'No'], ['true', 'Yes']], String(p.exclusive)), status = select(options(['applied', 'approved', 'suspended', 'rejected']), p.status), terms = area({ value: p.terms_note ?? '' });
    const currencies = [...new Set(d.commissions.filter((c) => c.status === 'approved' && !c.payout_id).map((c) => c.currency))];
    draw(button('← All partners', act(() => partners()), true), h('h1', {}, p.name),
      can('owner') && h('form', { class: 'card', onsubmit: act(async () => {
        await call('partners.save', { p: { id: p.id, code: code.value, ...(rate.value === '' ? {} : { commission_percent: rate.value }), countries: countries.value.split(',').map((x) => x.trim()).filter(Boolean), exclusive: excl.value === 'true', status: status.value, terms_note: terms.value } });
        await reload();
      }, 'Saved.', 'Save these partner terms?') }, h('h2', {}, 'Terms'), field('Referral code', code), field('Commission %', rate), field('Territory (country codes)', countries), field('Exclusive territory', excl), field('Status', status), field('Agreed terms (private)', terms), h('div', { class: 'row' }, h('button', {}, 'Save terms'))),
      p.code && h('p', { class: 'muted' }, `Referral link: ${location.origin}/products/…?ref=${p.code}`),
      section('Commissions', d.commissions.length ? table(['From', 'Sale', 'Commission', 'Status', ''], d.commissions.map((c) => [c.source, m(c.base_minor, c.currency, c.currency_exponent), m(c.amount_minor, c.currency, c.currency_exponent), h('span', {}, tag(c.payout_id ? 'in payout' : c.status), c.return_period_open ? ' return period open' : ''),
        can('owner') && c.status === 'accrued' && h('div', { class: 'row' }, button('Approve', act(async () => { await call('commissions.review', { p_id: c.id, p_status: 'approved' }); await reload(); }, 'Approved.', c.return_period_open ? 'The return period is still open. Approve anyway?' : null), true), button('Void', act(async () => { await call('commissions.review', { p_id: c.id, p_status: 'void' }); await reload(); }, 'Voided.', 'Void this commission?'), true))])) : empty('None yet.')),
      section('Payouts', empty('These records do not move money. Pay by bank or PayPal, then enter the reference.'),
        can('owner') && currencies.map((cur) => button(`Create ${cur} payout`, act(async () => { await call('payouts.create', { p_partner: p.id, p_currency: cur }); await reload(); }, 'Payout approved.', 'Approve a payout of all approved commissions?'))),
        d.payouts.map((x) => { const ref = input(); return h('div', { class: 'row' }, h('span', {}, `${m(x.amount_minor, x.currency)} · ${x.status}${x.reference ? ' · ' + x.reference : ''}`), x.status === 'approved' && can('owner') && field('Reference', ref), x.status === 'approved' && can('owner') && button('Mark paid', act(async () => { await call('payouts.paid', { p_id: x.id, p_reference: ref.value }); await reload(); }, 'Recorded.', 'Record this payout as paid?'), true)); })));
  }

  /* ---------- warranty and returns ---------- */
  async function cases() {
    const [r, pol] = await Promise.all([call('cases.list'), call('returnpolicy.get').catch(() => null)]);
    const days = input({ type: 'number', min: '0', max: '365', value: pol && pol.voluntary_days != null ? String(pol.voluntary_days) : '' });
    const policy = pol && section('Voluntary return period', h('p', { class: 'muted' }, pol.voluntary_days == null ? 'Not set yet. Customers see only their statutory rights until the owner decides a period.' : `Currently ${pol.voluntary_days} days. This is separate from statutory rights.`),
      can('owner') && h('form', { class: 'row', onsubmit: act(async () => { const v = days.value.trim(); await call('returnpolicy.set', { p_days: v === '' ? null : Number(v) }); await cases(); }, 'Return period saved.', 'Change the voluntary return period shown to customers?') }, field('Days (0 to 365; leave empty for not set)', days), h('button', {}, 'Save')));
    draw(h('h1', {}, 'Returns and warranty'), policy || '', section('Requests', r.length ? table(['Reference', 'Order', 'Type', 'Status', ''], r.map((c) => [c.number, `${c.order_number} · ${c.full_name}`, words(c.kind) + (c.within_window ? '' : ' (outside 30 days)'), tag(c.status), button('Open', act(() => caseView(c.id)), true)])) : empty('No requests.')));
  }
  async function caseView(id) {
    const photos = await call('cases.photos', { p_id: id });
    const d = await call('cases.get', { p_id: id }), c = d.case, o = d.order, reload = () => caseView(id);
    const type = select(options(['evidence', 'inspection', 'note'])), body = area({ required: true });
    const tracking = input(), carrier = input(), refund = input({ placeholder: '0.00' }), reference = input();
    const NEXT = { requested: ['authorised', 'rejected'], authorised: ['item_received', 'closed'], item_received: ['inspected'], inspected: ['replacement_approved', 'refund_approved', 'rejected'], replacement_approved: ['replacement_sent'], refund_approved: ['refund_recorded'] };
    const advance = (status) => act(async () => {
      await call('cases.advance', { p: { id, status, carrier: carrier.value, tracking: tracking.value, reference: reference.value, ...(status === 'refund_approved' ? { refund_minor: parseMoney(refund.value, o.exponent) } : {}) } });
      await reload();
    }, 'Updated.', `Set this case to "${words(status)}"?`);
    draw(button('← All requests', act(() => cases()), true), h('h1', {}, `${c.number} · ${words(c.status)}`),
      section('Request', h('p', {}, `${words(c.kind)} · order ${o.number} (${words(o.status)}) · ${o.full_name} · ${o.email}`), h('p', {}, (o.items ?? []).join('; ')), h('p', {}, c.reason), !c.within_window && h('p', { class: 'tag' }, 'Outside the 30-day return period'),
        c.refund_minor && h('p', {}, `Refund ${m(c.refund_minor, o.currency, o.exponent)}${c.refund_reference ? ' · ' + c.refund_reference : ''}`)),
      section('Evidence and inspection', photos.length ? h('p', {}, photos.map((p, n) => h('a', { href: '/api/v1/admin/case.photo?id=' + p.id, target: '_blank', rel: 'noopener' }, `Photo ${n + 1} `))) : h('p', { class: 'muted' }, 'No photographs sent.'), d.events.map((e) => h('p', {}, `${e.at.slice(0, 10)} · ${e.type}: ${e.body}`)),
        h('form', { onsubmit: act(async () => { await call('cases.note', { p_id: id, p_type: type.value, p_body: body.value }); await reload(); }, 'Saved.') }, field('Type', type), field('Details', body), h('div', { class: 'row' }, h('button', {}, 'Add')))),
      NEXT[c.status] && section('Next step', h('p', { class: 'muted' }, 'Refunds are made in PayPal. This only records the decision and reference.'),
        c.status === 'authorised' && h('div', { class: 'row' }, field('Return carrier', carrier), field('Return tracking', tracking)),
        c.status === 'replacement_approved' && field('Replacement tracking', tracking),
        c.status === 'inspected' && field(`Refund amount (${o.currency})`, refund),
        c.status === 'refund_approved' && field('PayPal refund reference', reference),
        h('div', { class: 'row' }, NEXT[c.status].map((s) => button(words(s), advance(s), s === 'rejected' || s === 'closed')))));
  }

  /* ---------- reports ---------- */
  async function reports(from = '', to = '') {
    const r = await call('analytics', { p_from: from || null, p_to: to || null }), mail = await call('mail.list');
    const f = input({ type: 'date', value: r.from }), t = input({ type: 'date', value: r.to });
    const list = (title, head, rows) => section(title, rows.length ? table(head, rows) : empty('No data for these dates.'));
    draw(h('h1', {}, 'Reports'), form('Show', act(() => reports(f.value, t.value)), field('From', f), field('To', t)),
      h('p', {}, `Open return or warranty cases: ${r.open_cases} · Marketing subscribers: ${r.marketing_subscribers}`),
      list('Sales by country', ['Country', 'Orders', 'Gross', 'Refunded', 'Net'], r.sales_by_country.map((x) => [x.country, String(x.orders), m(x.gross_minor, x.currency, x.exponent), m(x.refunded_minor, x.currency, x.exponent), m(x.net_minor, x.currency, x.exponent)])),
      list('Best sellers', ['SKU', 'Item', 'Units'], r.best_sellers.map((x) => [x.sku, `${x.title} (${x.option_label})`, String(x.units)])),
      list('Stock', ['SKU', 'Available', 'Reserved', 'Sold', ''], r.inventory.map((x) => [x.sku, String(x.available), String(x.reserved), String(x.sold), x.low ? tag('low stock') : ''])),
      list('Enquiry conversion', ['Type', 'Enquiries', 'Quoted', 'Converted'], r.enquiry_conversion.map((x) => [words(x.kind), String(x.enquiries), String(x.quoted), String(x.converted)])),
      list('Partners', ['Partner', 'Type', 'Sales', 'Commission'], r.partners.map((x) => [x.name, words(x.kind), m(x.attributed_sales_minor, x.currency, x.exponent), m(x.commission_minor, x.currency, x.exponent)])),
      list('Business emails', ['Type', 'To', 'Status', ''], mail.slice(0, 30).map((x) => [words(x.kind), x.to_email ?? 'owner', tag(x.status), x.status === 'dead' && button('Retry', act(async () => { await call('mail.retry', { p_id: x.id }); await reports(from, to); }), true)])));
  }

  const SELL = ['owner', 'admin', 'staff_orders'];
  async function tax() {
    const rules = await call('tax.list');
    const country = input({ maxlength: 2, placeholder: 'GB' }), region = input({ placeholder: 'optional, e.g. CA' }), label = input({ placeholder: 'VAT' }),
      rate = input({ placeholder: 'rate from your accountant, e.g. 20' }), ref = input({ placeholder: 'registration number (optional)' });
    draw(h('h1', {}, 'Tax'),
      section('How it works', h('p', { class: 'muted' }, 'No tax rates are built in. Nothing is recorded as tax until you add a rate confirmed by your accountant and approve it. Prices are treated as tax-inclusive, and each new order records the tax part of its total. Approved rules cannot be edited: retire one and add a new rule.')),
      section('Rules', rules.length ? table(['Country', 'Region', 'Label', 'Rate', 'Registration', 'State', ''], rules.map((r) => [r.country, r.region ?? 'whole country', r.label, `${r.rate_bp / 100}%`, r.registration_ref ?? '', tag(r.state),
        r.state === 'draft' ? button('Approve', act(async () => { await call('tax.state', { p_id: r.id, p_state: 'approved' }); await tax(); }, 'Approved.', `Apply ${r.label} ${r.rate_bp / 100}% to new ${r.country} orders?`), true)
          : r.state === 'approved' ? button('Retire', act(async () => { await call('tax.state', { p_id: r.id, p_state: 'retired' }); await tax(); }, 'Retired.', 'Stop applying this rule to new orders?'), true) : ''])) : empty('No tax rules. Orders record no tax.')),
      section('Add a rule (saved as a draft)', h('form', { onsubmit: act(async () => { await call('tax.save', { p: { country: country.value, region: region.value, label: label.value, rate_percent: rate.value, registration_ref: ref.value } }); await tax(); }, 'Saved as a draft.') },
        field('Country code', country), field('Region', region), field('Label', label), field('Rate (%)', rate), field('Registration reference', ref), h('div', { class: 'row' }, h('button', {}, 'Save draft')))));
  }

  /* ---------- pricing, discounts and margins (owner sees costs; nothing here is public) ---------- */
  const FLAGS = { loss: 'LOSS', low_margin: 'below target margin', no_cost_mapping: 'no cost line', no_cost_data: 'no cost data', no_fx_rate: 'no exchange rate', no_delivery_cost: 'no delivery cost', no_fee_config: 'no fee set', fee_unconfirmed: 'fee unconfirmed', delivery_basis_unconfirmed: 'delivery basis not set (worst case used)', delivery_unconfirmed: 'delivery cost unconfirmed', shipping_rate_missing: 'no shipping rate for this quantity', shipping_unconfirmed: 'shipping rate unconfirmed', shipping_class_unset: 'no shipping class', parcel_capacity_unset: 'parcel capacity not set', mixed_classes_separate_parcels: 'mixed products: separate parcels', no_shipping_method: 'no shipping method', mapping_provisional: 'mapping provisional' };
  async function pricing(country = '', onlyIssues = true) {
    const owner = can('owner');
    const [rules, cfg, report] = await Promise.all([call('qtyrules.list', { p_check: owner }), owner ? call('pricing.config') : null,
      owner ? call('margins.report', { p_country: country || null, p_only_issues: onlyIssues, p_limit: 300, p_offset: 0 }) : []]);
    const reason = input({ 'aria-label': 'Reason for approving below the margin target', placeholder: 'reason, only if you approve below the margin target (min 10 characters)' });
    const rc = input({ maxlength: 2, placeholder: 'all countries' }), rp = input({ placeholder: 'all products, or a product code' }), rmin = input({ type: 'number', min: 2, placeholder: 'from qty' }),
      rmax = input({ type: 'number', placeholder: 'to qty (optional)' }), rpct = input({ placeholder: 'discount %' });
    const fc = input({ value: country, maxlength: 2, placeholder: 'GB' }), only = input({ type: 'checkbox' });
    only.checked = onlyIssues;
    const cell = (r) => (r.assessable ? [m(r.cost_minor, r.currency, r.exponent), m(r.delivery_minor, r.currency, r.exponent), m(r.fee_minor, r.currency, r.exponent), m(r.profit_minor, r.currency, r.exponent), `${r.margin_percent}%`, m(r.suggested_minor, r.currency, r.exponent)] : ['—', '—', '—', '—', '—', '—']);
    const parts = [h('h1', {}, 'Pricing and margins'),
      section('Rules', h('p', { class: 'muted' }, 'Only one discount applies to a line: the better of the quantity discount and a code, never both (change this below). Quantity discounts here are public once approved. Larger quantity prices and wholesale prices stay private to approved trade accounts. Imported prices stay draft until you approve them. Nothing is approved automatically.')),
      section('Quantity discounts (public retail)', rules.length ? table(['Country', 'Product', 'Quantity', 'Discount', 'State', owner ? 'Below target margin' : '', ''], rules.map((r) => [r.country ?? 'all', r.product_code ?? 'all products', `${r.min_qty}${r.max_qty ? '–' + r.max_qty : '+'}`, `${r.percent}%`, tag(r.state), r.margin_issues ?? '',
        owner ? h('span', {}, r.state === 'draft' ? button('Approve', act(async () => { await call('qtyrules.approve', { p_id: r.id, p_override_reason: reason.value || null }); await pricing(country, onlyIssues); }, 'Approved.', `Make this ${r.percent}% discount live for customers?`), true) : '',
          button('Retire', act(async () => { await call('qtyrules.retire', { p_id: r.id }); await pricing(country, onlyIssues); }, 'Retired.', 'Stop using this rule?'), true)) : ''])) : empty('No rules: no quantity discount is given.'),
        h('form', { onsubmit: act(async () => { await call('qtyrules.save', { p: { country: rc.value, product_code: rp.value, min_qty: rmin.value, max_qty: rmax.value, percent: rpct.value } }); await pricing(country, onlyIssues); }, 'Saved as a draft.') },
          field('Country', rc), field('Product code', rp), field('From', rmin), field('To', rmax), field('Discount %', rpct), h('div', { class: 'row' }, h('button', {}, 'Add draft rule'))))];
    if (owner) {
      const fee = input({ placeholder: 'GBP' }), pc = input({ placeholder: '2.9' }), fx = input({ placeholder: '30 (pence)' }), fxc = input({ placeholder: 'GBP' }), fxr = input({ placeholder: 'PKR per 1 unit' }),
        dc = input({ placeholder: 'GB' }), da = input({ placeholder: 'minor units, e.g. pence' }), db = select([['per_order', 'per order'], ['per_parcel', 'per parcel'], ['per_item', 'per item']]), dp = input({ type: 'number', min: 1, placeholder: 'items per parcel (per parcel only)' }), dk = input({ type: 'checkbox' }), tc = input({ maxlength: 2, placeholder: 'GB' }), tm = input({ placeholder: 'target margin %, empty = use global' }), margin = input({ value: String(cfg.settings.min_margin_percent) }),
        stack = select([['best_of', 'Customer gets the better of quantity discount or code'], ['refuse_code', 'Refuse codes when a quantity discount applies']]);
      stack.value = cfg.settings.discount_stacking;
      parts.push(
        section('Settings', h('form', { onsubmit: act(async () => { await call('pricing.config.save', { p: { settings: { min_margin_percent: margin.value, discount_stacking: stack.value } } }); await pricing(country, onlyIssues); }, 'Saved.') },
          field('Minimum margin target (%)', margin), field('Discount stacking', stack), h('div', { class: 'row' }, h('button', {}, 'Save settings')))),
        section('Costs inputs', table(['Payment fee', 'Rate', 'Fixed', 'Confirmed'], cfg.fees.map((f) => [f.currency, `${f.percent}%`, String(f.fixed_minor), f.confirmed ? 'yes' : 'no'])),
          table(['Currency', 'PKR per unit'], cfg.fx.map((f) => [f.currency, String(f.pkr_per_unit)])), table(['Country', 'Delivery cost (minor units)', 'Charged', 'Items per parcel', 'Confirmed'], cfg.delivery.map((d) => [d.country, String(d.amount_minor), d.basis ? words(d.basis) : 'not set', d.items_per_parcel ? String(d.items_per_parcel) : '—', d.confirmed ? 'yes' : 'no'])),
          table(['Country', 'Own margin target'], cfg.targets.length ? cfg.targets.map((t) => [t.country, `${t.min_margin_percent}%`]) : [['all', 'global target']]),
          h('p', { class: 'muted' }, 'Prices in a currency with no exchange rate, fee or delivery cost cannot be assessed; they are flagged, never guessed.'),
          h('form', { onsubmit: act(async () => { await call('pricing.config.save', { p: { fees: [{ currency: fee.value, percent: pc.value, fixed_minor: fx.value || 0, confirmed: true }] } }); await pricing(country, onlyIssues); }, 'Fee saved as confirmed.') }, field('Currency', fee), field('Fee %', pc), field('Fixed fee', fx), h('div', { class: 'row' }, h('button', {}, 'Save confirmed fee'))),
          h('form', { onsubmit: act(async () => { await call('pricing.config.save', { p: { fx: [{ currency: fxc.value, pkr_per_unit: fxr.value, source: 'owner' }] } }); await pricing(country, onlyIssues); }, 'Saved.') }, field('Currency', fxc), field('PKR per unit', fxr), h('div', { class: 'row' }, h('button', {}, 'Save exchange rate'))),
          h('form', { onsubmit: act(async () => { await call('pricing.config.save', { p: { delivery: [{ country: dc.value, amount_minor: da.value, basis: db.value, items_per_parcel: dp.value, confirmed: dk.checked, source: 'owner' }] } }); await pricing(country, onlyIssues); }, 'Saved.') }, field('Country', dc), field('Delivery cost', da), field('Charged', db), field('Items per parcel', dp), h('label', {}, dk, ' confirmed'), h('div', { class: 'row' }, h('button', {}, 'Save delivery cost'))),
          h('form', { onsubmit: act(async () => { await call('pricing.config.save', { p: { targets: [{ country: tc.value, min_margin_percent: tm.value }] } }); await pricing(country, onlyIssues); }, 'Saved.') }, field('Country', tc), field('Margin target for this country', tm), h('div', { class: 'row' }, h('button', {}, 'Save country target')))),
        section('Reason for approving below target', reason),
        section('Profit check (private)', h('form', { class: 'row', onsubmit: act(async () => { await pricing(fc.value.toUpperCase(), only.checked); }) }, field('Country', fc), h('label', {}, only, ' only problems'), h('button', {}, 'Show')),
          report.length ? table(['SKU', 'Country', 'Tier', 'From qty', 'Price', 'State', 'Cost', 'Delivery', 'Payment fee', 'Profit', 'Margin', 'Suggested price', 'Notes'],
            report.map((r) => [r.sku, r.country, r.tier, String(r.min_qty), m(r.amount_minor, r.currency, r.exponent), tag(r.state), ...cell(r), (r.flags ?? []).map((f) => FLAGS[f] ?? f).join(', ')])) : empty('Nothing to show for these filters.')));
    }
    draw(...parts);
  }

  /* ---------- shipping rules and cost mapping (owner only; all private) ---------- */
  async function shipping() {
    if (!can('owner')) return draw(h('h1', {}, 'Shipping'), empty('Only the owner can see shipping costs.'));
    const [cfg, lines] = await Promise.all([call('shipping.get'), call('costs.summary')]);
    const again = () => shipping();
    const ck = input({ placeholder: 'key, e.g. single_scissors' }), cl = input({ placeholder: 'label' }), cc = input({ type: 'number', min: 1, placeholder: 'pieces per parcel' });
    const mc = input({ maxlength: 2, placeholder: 'GB' }), mk = input({ placeholder: 'key, e.g. standard' }), ml = input({ placeholder: 'label' }), md = input({ type: 'checkbox' });
    const rc = input({ maxlength: 2, placeholder: 'GB' }), rm = input({ placeholder: 'method key' }), rk = input({ placeholder: 'class key (empty = any)' }), rb = select([['per_parcel', 'per parcel'], ['per_order', 'whole order'], ['per_item', 'per item']]),
      rmin = input({ type: 'number', min: 1, placeholder: 'from qty' }), rmax = input({ type: 'number', placeholder: 'to qty (optional)' }), rcap = input({ type: 'number', min: 1, placeholder: 'pieces per parcel (optional)' }),
      rpar = input({ type: 'number', min: 1, placeholder: 'most parcels this rate covers' }), ra = input({ placeholder: 'cost in minor units, e.g. pence' }), rok = input({ type: 'checkbox' });
    const qc = input({ maxlength: 2, placeholder: 'GB' }), qm = input({ placeholder: 'method (optional)' }), ql = h('textarea', { rows: 4, placeholder: 'one per line: SKU, quantity' });
    const out = h('div', {});
    const ck2 = input({ placeholder: 'cost line key' }), cs2 = input({ placeholder: 'shipping class key' });
    draw(h('h1', {}, 'Shipping and cost mapping'),
      section('How it works', h('p', { class: 'muted' }, 'Delivery is a cost per parcel. Each product group (class) has a parcel capacity. A basket is split by class and each class is packed into its own parcels. A quantity that no rule covers is shown as "no rate", never guessed. Customer shipping stays free; this only feeds your profit checks.')),
      section('Parcel classes', cfg.classes.length ? table(['Key', 'Label', 'Pieces per parcel'], cfg.classes.map((c) => [c.key, c.label, c.parcel_capacity ? String(c.parcel_capacity) : 'not set'])) : empty('No classes yet.'),
        h('form', { onsubmit: act(async () => { await call('shipping.save', { p: { classes: [{ key: ck.value, label: cl.value, parcel_capacity: cc.value }] } }); await again(); }, 'Saved.') }, field('Key', ck), field('Label', cl), field('Pieces per parcel', cc), h('div', { class: 'row' }, h('button', {}, 'Save class')))),
      section('Shipping methods per country', cfg.methods.length ? table(['Country', 'Key', 'Label', 'Default', 'Active'], cfg.methods.map((x) => [x.country, x.method_key, x.label, x.is_default ? 'yes' : '', x.active ? 'yes' : 'no'])) : empty('No methods yet.'),
        h('form', { onsubmit: act(async () => { await call('shipping.save', { p: { methods: [{ country: mc.value, method_key: mk.value, label: ml.value, is_default: md.checked }] } }); await again(); }, 'Saved.') }, field('Country', mc), field('Key', mk), field('Label', ml), h('label', {}, md, ' default for this country'), h('div', { class: 'row' }, h('button', {}, 'Save method')))),
      section('Rates', cfg.rates.length ? table(['Country', 'Method', 'Class', 'Basis', 'Qty', 'Pieces per parcel', 'Most parcels', 'Cost', 'Confirmed', ''], cfg.rates.map((r) => [r.country, r.method_key, r.class_key ?? 'any', words(r.basis), `${r.min_qty}${r.max_qty ? '–' + r.max_qty : '+'}`, r.parcel_capacity ? String(r.parcel_capacity) : 'class', r.max_parcels ? String(r.max_parcels) : 'no limit', String(r.amount_minor), r.confirmed ? 'yes' : 'no',
        button('Delete', act(async () => { await call('shipping.save', { p: { rates: [{ id: r.id, delete: true }] } }); await again(); }, 'Deleted.', 'Delete this rate?'), true)])) : empty('No rates yet. Without rates, margins fall back to the single delivery cost in Pricing.'),
        h('form', { onsubmit: act(async () => { await call('shipping.save', { p: { rates: [{ country: rc.value, method_key: rm.value, class_key: rk.value, basis: rb.value, min_qty: rmin.value, max_qty: rmax.value, parcel_capacity: rcap.value, max_parcels: rpar.value, amount_minor: ra.value, confirmed: rok.checked }] } }); await again(); }, 'Saved.') },
          field('Country', rc), field('Method', rm), field('Class', rk), field('Charged', rb), field('From qty', rmin), field('To qty', rmax), field('Pieces per parcel', rcap), field('Most parcels', rpar), field('Cost', ra), h('label', {}, rok, ' confirmed with the courier'), h('div', { class: 'row' }, h('button', {}, 'Add rate')))),
      section('Try a basket', h('form', { onsubmit: act(async () => {
        const items = ql.value.split('\n').map((x) => x.trim()).filter(Boolean).map((x) => { const [sku, qty] = x.split(/[,\s]+/); return { sku, qty: Number(qty) }; });
        const r = await call('ship.quote', { p_country: qc.value.toUpperCase(), p_lines: items, p_method: qm.value || null });
        out.replaceChildren(h('p', {}, r.assessable ? `Shipping cost: ${r.total_minor} minor units in ${r.parcels ?? '—'} parcel(s)` : 'Cannot be priced yet.'), h('p', { class: 'muted' }, (r.flags ?? []).map((f) => FLAGS[f] ?? f).join(', ') + (r.unmapped_skus?.length ? ' · not mapped: ' + r.unmapped_skus.join(', ') : '')));
      }) }, field('Country', qc), field('Method', qm), field('Items', ql), h('div', { class: 'row' }, h('button', {}, 'Calculate'))), out),
      section('Cost mapping: which cost line each product uses', h('p', { class: 'muted' }, 'Check each line against the product photos and specification, then confirm it. A line stays provisional until you confirm it, and margins say so.'),
        lines.length ? table(['Cost line', 'Variants', 'Confirmed', 'Shipping class', 'Examples', 'Notes', ''], lines.map((l) => [l.line_key, String(l.variants), `${l.confirmed} of ${l.variants}`, l.shipping_classes.join(', ') || 'not set', l.sample_skus.join(', '), l.notes.join('; '),
          h('span', {}, button(l.confirmed === l.variants ? 'Un-confirm' : 'Confirm', act(async () => { await call('costs.confirm', { p_line_key: l.line_key, p_confirmed: l.confirmed !== l.variants }); await again(); }, 'Saved.', `${l.confirmed === l.variants ? 'Mark' : 'Confirm'} every product on "${l.line_key}" as ${l.confirmed === l.variants ? 'provisional' : 'checked'}?`), true))])) : empty('No cost mapping yet.'),
        h('form', { onsubmit: act(async () => { await call('costs.class', { p_line_key: ck2.value, p_class: cs2.value }); await again(); }, 'Saved.') }, field('Cost line', ck2), field('Shipping class (empty clears)', cs2), h('div', { class: 'row' }, h('button', {}, 'Set class for every product on this line')))));
  }
  return [['Customers', customers, SELL], ['Quotations', quotes, SELL], ['Wholesale', works, SELL], ['Partners', partners, ['owner', 'admin']], ['Returns', cases, SELL], ['Reports', reports, ['owner', 'admin']], ['Tax', tax, ['owner', 'admin']], ['Pricing', pricing, ['owner', 'admin']], ['Shipping', shipping, ['owner']]];
}
