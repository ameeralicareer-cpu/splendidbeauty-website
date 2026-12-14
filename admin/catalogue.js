// Catalogue administration: categories, collections, steel certificate register, and where each product sits.
// Data is always inserted as text. Every rule is enforced again on the server; nothing here invents a specification or certificate.
export default function catalogueScreens(ui) {
  const { h, call, act, field, input, select, button, table, draw, can, openProduct } = ui;
  const section = (title, ...kids) => h('section', {}, h('h2', {}, title), ...kids);
  const empty = (text) => h('p', { class: 'muted' }, text);
  const area = (props = {}) => h('textarea', { rows: 3, ...props });
  const KINDS = [['', 'Not set'], ['cutting', 'Cutting scissors'], ['thinning', 'Thinning and texturising scissors'], ['set', 'Scissor set'], ['kit', 'Kit'], ['razor', 'Razor'], ['other', 'Other']];
  const kindName = (k) => KINDS.find(([v]) => v === (k ?? ''))?.[1] ?? 'Not set';
  const counter = (el, max) => { const t = h('span', { class: 'hint' }, `0 of ${max} characters`); const f = () => { t.textContent = `${el.value.length} of ${max} characters`; }; el.addEventListener('input', f); f(); return t; };

  async function catalogue(edit = {}) {
    const [cats, colls, certs, assign] = await Promise.all([call('categories.list'), call('collections.list'), call('certificates.list'), call('assignments.list', { p_search: edit.search ?? '', p_limit: 25, p_offset: edit.offset ?? 0 })]);
    draw(h('h1', {}, 'Catalogue'),
      h('p', { class: 'muted' }, 'Sizes and steel are shown to customers exactly as listed. A steel grade is shown as verified only while an unrevoked certificate record exists. Handedness and handle type appear only after you record and verify them.'),
      categoriesSection(cats, edit.category), collectionsSection(colls, edit.collection), certificatesSection(certs), assignmentsSection(cats, assign, edit));
  }

  function categoriesSection(cats, editing) {
    const cur = cats.find((c) => c.id === editing) ?? null;
    const name = input({ value: cur?.name ?? '', required: true, maxlength: 80 }), slug = input({ value: cur?.slug ?? '', disabled: Boolean(cur), placeholder: 'hair-cutting-scissors' });
    const parent = select([['', 'Top level'], ...cats.filter((c) => !c.parent_id && c.id !== cur?.id).map((c) => [c.id, c.name])], cur?.parent_id ?? '');
    const kind = select(KINDS, cur?.kind ?? ''), position = input({ type: 'number', min: 1, max: 9999, value: cur?.position ?? 100 });
    const st = input({ value: cur?.seo_title ?? '', maxlength: 70 }), sd = area({ maxlength: 160 }); sd.value = cur?.seo_description ?? '';
    return section('Categories and subcategories',
      cats.length ? table(['Name', 'Parent', 'Type', 'Order', 'Products', ''], cats.map((c) => [c.name, cats.find((x) => x.id === c.parent_id)?.name ?? 'Top level', kindName(c.kind), String(c.position), String(c.products), button('Edit', act(() => catalogue({ category: c.id })), true)])) : empty('No categories yet.'),
      h('form', { class: 'card', onsubmit: act(async () => { await call('categories.save', { p: { id: cur?.id, name: name.value, slug: slug.value, parent_id: parent.value, kind: kind.value, position: position.value, seo_title: st.value, seo_description: sd.value } }); await catalogue(); }, 'Category saved.') },
        h('h3', {}, cur ? `Edit ${cur.name}` : 'New category'),
        h('div', { class: 'row' }, field('Name', name), field('Short name for links', slug), field('Parent category', parent), field('Type', kind), field('Order', position)),
        field('Page title (SEO)', st), counter(st, 70), field('Page description (SEO)', sd), counter(sd, 160),
        h('div', { class: 'row' }, h('button', {}, cur ? 'Save category' : 'Add category'), cur && button('Cancel', act(() => catalogue()), true))));
  }

  function collectionsSection(colls, editing) {
    const cur = colls.find((c) => c.id === editing) ?? null;
    const name = input({ value: cur?.name ?? '', required: true, maxlength: 80 }), slug = input({ value: cur?.slug ?? '', disabled: Boolean(cur), placeholder: 'winter-edit' });
    const status = select([['draft', 'Draft, hidden'], ['published', 'Published'], ['archived', 'Archived']], cur?.status ?? 'draft'), position = input({ type: 'number', min: 1, max: 9999, value: cur?.position ?? 100 });
    const desc = area({ maxlength: 600 }); desc.value = cur?.description ?? '';
    const st = input({ value: cur?.seo_title ?? '', maxlength: 70 }), sd = area({ maxlength: 160 }); sd.value = cur?.seo_description ?? '';
    return section('Collections',
      colls.length ? table(['Name', 'Status', 'Order', 'Products', ''], colls.map((c) => [c.name, h('span', { class: 'tag' }, c.status), String(c.position), String(c.products),
        h('div', { class: 'row' }, button('Edit', act(() => catalogue({ collection: c.id })), true), button(c.status === 'published' ? 'Unpublish' : 'Publish', act(async () => { await call('collections.save', { p: { ...c, status: c.status === 'published' ? 'draft' : 'published' } }); await catalogue(); }, c.status === 'published' ? 'Collection hidden.' : 'Collection is live.', c.status === 'published' ? `Hide ${c.name} from the shop?` : `Show ${c.name} in the shop?`), true))])) : empty('No collections yet.'),
      h('form', { class: 'card', onsubmit: act(async () => { await call('collections.save', { p: { id: cur?.id, name: name.value, slug: slug.value, status: status.value, position: position.value, description: desc.value, seo_title: st.value, seo_description: sd.value } }); await catalogue(); }, 'Collection saved.') },
        h('h3', {}, cur ? `Edit ${cur.name}` : 'New collection'),
        h('div', { class: 'row' }, field('Name', name), field('Short name for links', slug), field('Status', status), field('Order', position)),
        field('Description shown on the collection page', desc), counter(desc, 600), field('Page title (SEO)', st), counter(st, 70), field('Page description (SEO)', sd), counter(sd, 160),
        h('div', { class: 'row' }, h('button', {}, cur ? 'Save collection' : 'Add collection'), cur && button('Cancel', act(() => catalogue()), true))));
  }

  function certificatesSection(data) {
    const owner = can('owner');
    const material = select(data.materials.map((m) => [m.code, m.name]), data.materials[0]?.code), reference = input({ required: true, maxlength: 120 }), issuer = input({ required: true, maxlength: 120 });
    const issued = input({ type: 'date' }), note = input({ maxlength: 300 });
    return section('Steel grades and certificates',
      h('p', { class: 'muted' }, 'Record a certificate only when you hold the document. Without a current record a grade is never shown as verified, and it is never assigned to a product by guesswork.'),
      table(['Grade', 'Hardness', 'Verified', 'Variants using it'], data.materials.map((m) => [m.name, `${m.hrc_min}–${m.hrc_max} HRC`, h('span', { class: 'tag' }, m.verified ? 'Verified' : 'Not verified'), String(m.variants)])),
      data.certificates.length ? table(['Grade', 'Reference', 'Issued by', 'Issued', 'Status', ''], data.certificates.map((c) => {
        const why = input({ 'aria-label': `Reason for withdrawing certificate ${c.reference}`, placeholder: 'Reason for withdrawing', maxlength: 300 });
        return [data.materials.find((m) => m.code === c.material)?.name ?? c.material, c.reference, c.issuer, c.issued_on ?? '—', h('span', { class: 'tag' }, c.revoked_at ? 'Withdrawn: ' + c.revoked_reason : 'Current'),
          !c.revoked_at && owner ? h('div', { class: 'row' }, why, button('Withdraw', act(async () => { await call('certificates.revoke', { p_id: c.id, p_reason: why.value }); await catalogue(); }, 'Certificate withdrawn.', `Withdraw certificate ${c.reference}? The grade stops showing as verified.`), true)) : ''];
      })) : empty('No certificates recorded.'),
      owner ? h('form', { class: 'card', onsubmit: act(async () => { await call('certificates.add', { p: { material: material.value, reference: reference.value, issuer: issuer.value, issued_on: issued.value, note: note.value } }); await catalogue(); }, 'Certificate recorded.', 'Record this certificate? The grade will show as verified.') },
        h('h3', {}, 'Record a certificate'), h('div', { class: 'row' }, field('Steel grade', material), field('Certificate reference', reference), field('Issued by', issuer), field('Issue date', issued)), field('Note', note), h('div', { class: 'row' }, h('button', {}, 'Record certificate')))
        : empty('Only the owner can record or withdraw certificates.'));
  }

  function assignmentsSection(cats, a, edit) {
    const q = input({ type: 'search', value: edit.search ?? '' }), offset = edit.offset ?? 0;
    const catSelect = (p) => { const s = select([['', 'None'], ...cats.map((c) => [c.id, c.parent_id ? '— ' + c.name : c.name])], p.category_id ?? ''); s.setAttribute('aria-label', `Category for ${p.code}`);
      s.addEventListener('change', act(async () => { await call('products.save', { p: { id: p.id, category_id: s.value } }); await catalogue({ search: edit.search, offset }); }, 'Category updated.')); return s; };
    const attr = (p, key) => { const v = p.attributes[key]; return v ? `${v.value}${v.verified ? ' (verified)' : ' (not verified)'}` : '—'; };
    return section('Where each product sits',
      h('form', { class: 'row', onsubmit: act(() => catalogue({ search: q.value })) }, field('Find by code or name', q), h('button', {}, 'Search')),
      a.items.length ? table(['Code', 'Name', 'Status', 'Category', 'Handedness', 'Handle type', 'Pictures', ''], a.items.map((p) => [p.code, p.title, h('span', { class: 'tag' }, p.status), catSelect(p), attr(p, 'handedness'), attr(p, 'handle_type'),
        `${p.images}${p.images_without_text ? ` (${p.images_without_text} without a description)` : ''}`, button('Open product', act(() => openProduct(p.id)), true)])) : empty('No products match.'),
      h('p', { class: 'muted' }, `${a.total} products. Open a product to set collections, pictures and their order, attributes and variants.`),
      a.total > 25 && h('div', { class: 'row' }, offset > 0 && button('Previous', act(() => catalogue({ search: edit.search, offset: offset - 25 })), true), offset + 25 < a.total && button('Next', act(() => catalogue({ search: edit.search, offset: offset + 25 })), true)));
  }

  return [['Catalogue', () => catalogue(), ['owner', 'admin', 'staff_catalogue']]];
}
