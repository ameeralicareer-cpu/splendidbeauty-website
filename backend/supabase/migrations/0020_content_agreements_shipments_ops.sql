-- 0020: content and translations, distributor agreements, price history and rollback, shipments with partial dispatch,
-- warranty replacement orders, product evidence, OEM configurator requests, operations exceptions, fresh sign-in check.
-- No commercial figures here. Everything is additive; nothing is published or approved by this migration.

-- A sign-in is "fresh" when the second factor was completed in the last 15 minutes (the amr claim carries the time).
create function app.fresh_mfa() returns boolean language sql stable set search_path = '' as $$
  select app.mfa() and coalesce((select max((e ->> 'timestamp')::bigint) from jsonb_array_elements(coalesce(auth.jwt() -> 'amr', '[]')) e), 0) >= extract(epoch from now())::bigint - 900
$$;
create function app.require_fresh() returns void language plpgsql stable set search_path = '' as $$
begin if not app.fresh_mfa() then raise exception 'recent_sign_in_required'; end if; end $$;

-- 1. Content and translations. Drafts never go live by themselves: only the owner publishes, and a machine draft cannot be published.
create table public.locales (code text primary key check (code ~ '^[a-z]{2}(-[A-Z]{2})?$'), label text not null, enabled boolean not null default false);
insert into public.locales (code, label, enabled) values ('en', 'English', true), ('de', 'Deutsch', false), ('fr', 'Français', false), ('it', 'Italiano', false), ('es', 'Español', false), ('nl', 'Nederlands', false), ('ar', 'العربية', false);
create table public.content_pages (
  id uuid primary key default gen_random_uuid(),
  key text not null check (key ~ '^[a-z0-9][a-z0-9/_-]{1,80}$'),
  locale text not null references public.locales (code),
  title text not null check (length(title) between 1 and 200), body text not null default '' check (length(body) <= 60000),
  translation_status text not null default 'original' check (translation_status in ('original', 'machine_draft', 'needs_review', 'reviewed')),
  published_title text, published_body text, published_at timestamptz, published_by uuid,
  updated_by uuid, updated_at timestamptz not null default now(),
  unique (key, locale)
);
create table public.content_versions (
  id bigint generated always as identity primary key, page_id uuid not null references public.content_pages (id),
  title text not null, body text not null, translation_status text not null, saved_by uuid, saved_at timestamptz not null default now()
);
alter table public.locales enable row level security; alter table public.content_pages enable row level security; alter table public.content_versions enable row level security;
revoke all on public.locales, public.content_pages, public.content_versions from public, anon, authenticated, service_role;

create function public.admin_content_save(p jsonb) returns uuid language plpgsql security definer set search_path = '' as $$
declare pid uuid; st text := coalesce(p ->> 'translation_status', 'original');
begin
  perform app.require(app.can_edit_catalogue());
  insert into public.content_pages (key, locale, title, body, translation_status, updated_by)
  values (p ->> 'key', p ->> 'locale', p ->> 'title', coalesce(p ->> 'body', ''), st, auth.uid())
  on conflict (key, locale) do update set title = excluded.title, body = excluded.body, translation_status = excluded.translation_status, updated_by = auth.uid(), updated_at = now()
  returning id into pid;
  insert into public.content_versions (page_id, title, body, translation_status, saved_by) values (pid, p ->> 'title', coalesce(p ->> 'body', ''), st, auth.uid());
  return pid;
end $$;
create function public.admin_content_list(p_locale text default null) returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  perform app.require(app.can_edit_catalogue());
  return coalesce((select jsonb_agg(jsonb_build_object('id', id, 'key', key, 'locale', locale, 'title', title, 'body', body, 'translation_status', translation_status,
    'live', published_at is not null, 'live_differs', published_body is distinct from body or published_title is distinct from title, 'published_at', published_at) order by key, locale)
    from public.content_pages where p_locale is null or locale = p_locale), '[]');
end $$;
create function public.admin_content_publish(p_id uuid, p_publish boolean) returns void language plpgsql security definer set search_path = '' as $$
declare c public.content_pages;
begin
  perform app.require(app.is_owner()); perform app.require_fresh();
  select * into c from public.content_pages where id = p_id for update;
  if not found then raise exception 'unknown_item'; end if;
  if p_publish then
    if c.translation_status not in ('original', 'reviewed') then raise exception 'translation_not_reviewed'; end if;
    if not (select enabled from public.locales where code = c.locale) then raise exception 'locale_not_enabled'; end if;
    update public.content_pages set published_title = title, published_body = body, published_at = now(), published_by = auth.uid() where id = p_id;
  else
    update public.content_pages set published_title = null, published_body = null, published_at = null, published_by = null where id = p_id;
  end if;
  insert into public.audit_events (actor, action, entity, detail) values (auth.uid(), case when p_publish then 'content_published' else 'content_unpublished' end, 'content_pages', jsonb_build_object('id', p_id, 'key', c.key, 'locale', c.locale));
end $$;
create function public.admin_locale_set(p_code text, p_enabled boolean) returns void language plpgsql security definer set search_path = '' as $$
begin
  perform app.require(app.is_owner());
  if p_code = 'en' and not p_enabled then raise exception 'bad_request'; end if;
  update public.locales set enabled = p_enabled where code = p_code;
  if not found then raise exception 'unknown_item'; end if;
  insert into public.audit_events (actor, action, entity, detail) values (auth.uid(), 'locale_set', 'locales', jsonb_build_object('code', p_code, 'enabled', p_enabled));
end $$;
create function public.admin_locale_list() returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin perform app.require(app.can_edit_catalogue()); return coalesce((select jsonb_agg(to_jsonb(l) order by code) from public.locales l), '[]'); end $$;
-- Public: only what the owner published, in the visitor's language, falling back to English (and saying so).
create function public.storefront_content(p_key text, p_locale text) returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce((select jsonb_build_object('key', c.key, 'locale', c.locale, 'title', c.published_title, 'body', c.published_body, 'fallback', c.locale <> p_locale)
    from public.content_pages c join public.locales l on l.code = c.locale and l.enabled
    where c.key = p_key and c.published_at is not null and c.locale in (p_locale, 'en') order by (c.locale = p_locale) desc limit 1), 'null'::jsonb)
$$;

-- 2. Distributor agreements: contract history is an append-only event log; exclusive terms need a commitment, a performance note and a contract reference.
create table public.distributor_agreements (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses (id),
  kind text not null default 'non_exclusive' check (kind in ('non_exclusive', 'exclusive')),
  territory text not null check (length(territory) between 2 and 200),
  annual_commitment_minor bigint check (annual_commitment_minor is null or annual_commitment_minor >= 0), currency char(3),
  starts_on date, ends_on date, contract_ref text check (length(contract_ref) <= 100), performance_note text check (length(performance_note) <= 2000),
  state text not null default 'draft' check (state in ('draft', 'proposed', 'approved', 'active', 'ended', 'terminated')),
  approved_by uuid, approved_at timestamptz, created_by uuid default auth.uid(), created_at timestamptz not null default now(),
  check (ends_on is null or starts_on is null or ends_on > starts_on),
  check (annual_commitment_minor is null or currency is not null),
  check (kind = 'non_exclusive' or state in ('draft', 'proposed', 'ended', 'terminated')
         or (coalesce(annual_commitment_minor, 0) > 0 and length(coalesce(performance_note, '')) >= 20 and coalesce(contract_ref, '') <> ''))
);
create unique index one_exclusive_per_territory on public.distributor_agreements (lower(territory)) where kind = 'exclusive' and state in ('approved', 'active');
create table public.agreement_events (
  id bigint generated always as identity primary key, agreement_id uuid not null references public.distributor_agreements (id),
  event text not null, snapshot jsonb not null, note text, actor uuid default auth.uid(), at timestamptz not null default now()
);
alter table public.distributor_agreements enable row level security; alter table public.agreement_events enable row level security;
revoke all on public.distributor_agreements, public.agreement_events from public, anon, authenticated, service_role;

create function public.admin_agreement_save(p jsonb) returns uuid language plpgsql security definer set search_path = '' as $$
declare aid uuid := nullif(p ->> 'id', '')::uuid; a public.distributor_agreements;
begin
  perform app.require(app.is_admin());
  if aid is null then
    insert into public.distributor_agreements (business_id, kind, territory, annual_commitment_minor, currency, starts_on, ends_on, contract_ref, performance_note)
    values ((p ->> 'business_id')::uuid, coalesce(p ->> 'kind', 'non_exclusive'), p ->> 'territory', nullif(p ->> 'annual_commitment_minor', '')::bigint, upper(nullif(p ->> 'currency', '')),
      nullif(p ->> 'starts_on', '')::date, nullif(p ->> 'ends_on', '')::date, nullif(p ->> 'contract_ref', ''), nullif(p ->> 'performance_note', ''))
    returning * into a;
    aid := a.id;
    insert into public.agreement_events (agreement_id, event, snapshot) values (aid, 'created', to_jsonb(a));
  else
    update public.distributor_agreements set kind = coalesce(p ->> 'kind', kind), territory = coalesce(p ->> 'territory', territory), annual_commitment_minor = nullif(p ->> 'annual_commitment_minor', '')::bigint,
      currency = upper(nullif(p ->> 'currency', '')), starts_on = nullif(p ->> 'starts_on', '')::date, ends_on = nullif(p ->> 'ends_on', '')::date,
      contract_ref = nullif(p ->> 'contract_ref', ''), performance_note = nullif(p ->> 'performance_note', '')
    where id = aid and state in ('draft', 'proposed') returning * into a;
    if not found then raise exception 'agreement_locked'; end if;
    insert into public.agreement_events (agreement_id, event, snapshot) values (aid, 'edited', to_jsonb(a));
  end if;
  return aid;
end $$;
create function public.admin_agreement_advance(p_id uuid, p_state text, p_note text default null) returns void language plpgsql security definer set search_path = '' as $$
declare a public.distributor_agreements; ok boolean;
begin
  perform app.require(app.is_admin());
  select * into a from public.distributor_agreements where id = p_id for update;
  if not found then raise exception 'unknown_item'; end if;
  ok := (a.state, p_state) in (('draft', 'proposed'), ('proposed', 'draft'), ('proposed', 'approved'), ('approved', 'active'), ('active', 'ended'), ('active', 'terminated'), ('approved', 'terminated'));
  if not ok then raise exception 'bad_transition'; end if;
  if p_state in ('approved', 'active', 'ended', 'terminated') then
    perform app.require(app.is_owner()); perform app.require_fresh();
    if a.kind = 'exclusive' and p_state = 'approved' and length(btrim(coalesce(p_note, ''))) < 10 then raise exception 'reason_required'; end if;
  end if;
  update public.distributor_agreements set state = p_state, approved_by = case when p_state = 'approved' then auth.uid() else approved_by end,
    approved_at = case when p_state = 'approved' then now() else approved_at end where id = p_id returning * into a;
  insert into public.agreement_events (agreement_id, event, snapshot, note) values (p_id, p_state, to_jsonb(a), left(p_note, 500));
  insert into public.audit_events (actor, action, entity, detail) values (auth.uid(), 'agreement_' || p_state, 'distributor_agreements', jsonb_build_object('id', p_id, 'kind', a.kind));
end $$;
create function public.admin_agreement_list(p_business uuid default null) returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  perform app.require(app.is_admin());
  return coalesce((select jsonb_agg(to_jsonb(x) || jsonb_build_object('business', b.name, 'history', coalesce((select jsonb_agg(jsonb_build_object('event', e.event, 'at', e.at, 'note', e.note) order by e.id)
      from public.agreement_events e where e.agreement_id = x.id), '[]')) order by x.created_at desc)
    from public.distributor_agreements x join public.businesses b on b.id = x.business_id where p_business is null or x.business_id = p_business), '[]');
end $$;

-- 3. Price history, comparison and audited rollback (rollback only ever makes a new DRAFT; approval stays a separate owner step).
create function public.admin_price_history(p_variant uuid, p_country text, p_tier text default null) returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  perform app.require(app.is_admin());
  return coalesce((select jsonb_agg(x order by x ->> 'created_at' desc) from (
    select jsonb_build_object('id', id, 'tier', tier, 'min_qty', min_qty, 'amount_minor', amount_minor, 'currency', currency, 'state', state, 'valid_from', valid_from, 'valid_to', valid_to,
      'created_at', created_at, 'approved_at', approved_at,
      'change_minor', amount_minor - lag(amount_minor) over (partition by tier, min_qty order by created_at),
      'change_percent', round((amount_minor - lag(amount_minor) over (partition by tier, min_qty order by created_at)) * 100.0 / nullif(lag(amount_minor) over (partition by tier, min_qty order by created_at), 0), 2)) as x
    from public.market_prices where variant_id = p_variant and country = upper(p_country) and (p_tier is null or tier = p_tier)) t), '[]');
end $$;
create function public.admin_price_rollback(p_price uuid, p_reason text) returns uuid language plpgsql security definer set search_path = '' as $$
declare s public.market_prices; nid uuid;
begin
  perform app.require(app.is_owner()); perform app.require_fresh();
  if length(btrim(coalesce(p_reason, ''))) < 10 then raise exception 'reason_required'; end if;
  select * into s from public.market_prices where id = p_price;
  if not found or s.state not in ('retired', 'approved') then raise exception 'unknown_item'; end if;
  if exists (select 1 from public.market_prices where variant_id = s.variant_id and country = s.country and tier = s.tier and min_qty = s.min_qty and state = 'draft') then raise exception 'draft_exists'; end if;
  insert into public.market_prices (variant_id, country, currency, tier, min_qty, amount_minor, state) values (s.variant_id, s.country, s.currency, s.tier, s.min_qty, s.amount_minor, 'draft') returning id into nid;
  insert into public.audit_events (actor, action, entity, detail) values (auth.uid(), 'price_rollback_drafted', 'market_prices', jsonb_build_object('from', p_price, 'draft', nid, 'reason', left(p_reason, 300)));
  return nid;
end $$;

-- 4. Shipments with partial dispatch and tracking history.
create table public.shipments (
  id uuid primary key default gen_random_uuid(), order_id uuid not null references public.orders (id),
  carrier text check (length(carrier) <= 80), tracking_number text check (length(tracking_number) <= 120), note text check (length(note) <= 300),
  shipped_at timestamptz not null default now(), created_by uuid default auth.uid()
);
create table public.shipment_items (shipment_id uuid not null references public.shipments (id), order_item_id bigint not null references public.order_items (id), quantity int not null check (quantity between 1 and 10), primary key (shipment_id, order_item_id));
create table public.tracking_events (
  id bigint generated always as identity primary key, shipment_id uuid not null references public.shipments (id),
  status text not null check (status in ('label_created', 'in_transit', 'out_for_delivery', 'delivered', 'delivery_problem', 'returned_to_sender')),
  note text check (length(note) <= 300), at timestamptz not null default now(), created_by uuid default auth.uid()
);
alter table public.shipments enable row level security; alter table public.shipment_items enable row level security; alter table public.tracking_events enable row level security;
revoke all on public.shipments, public.shipment_items, public.tracking_events from public, anon, authenticated, service_role;

create function public.admin_shipment_create(p_order uuid, p_items jsonb, p_carrier text, p_tracking text, p_note text default null) returns uuid language plpgsql security definer set search_path = '' as $$
declare o public.orders; sid uuid; it jsonb; oi public.order_items; sent int; qty int; remaining int;
begin
  perform app.require(app.can_see_orders());
  select * into o from public.orders where id = p_order for update;
  if not found or o.status <> 'paid' then raise exception 'order_not_paid'; end if;
  if jsonb_typeof(p_items) is distinct from 'array' or jsonb_array_length(p_items) not between 1 and 50 then raise exception 'bad_request'; end if;
  insert into public.shipments (order_id, carrier, tracking_number, note) values (p_order, nullif(left(p_carrier, 80), ''), nullif(left(p_tracking, 120), ''), left(p_note, 300)) returning id into sid;
  for it in select * from jsonb_array_elements(p_items) loop
    select * into oi from public.order_items where id = (it ->> 'order_item_id')::bigint and order_id = p_order;
    if not found then raise exception 'unknown_item'; end if;
    qty := (it ->> 'quantity')::int;
    select coalesce(sum(si.quantity), 0) into sent from public.shipment_items si where si.order_item_id = oi.id;
    if qty < 1 or qty > oi.quantity - sent then raise exception 'too_many_shipped'; end if;
    insert into public.shipment_items (shipment_id, order_item_id, quantity) values (sid, oi.id, qty);
  end loop;
  insert into public.tracking_events (shipment_id, status, note) values (sid, 'label_created', null);
  update public.orders set carrier = nullif(left(p_carrier, 80), ''), tracking_number = nullif(left(p_tracking, 120), '') where id = p_order;
  select coalesce(sum(quantity), 0) into remaining from public.order_items where order_id = p_order;
  select remaining - coalesce(sum(si.quantity), 0) into remaining from public.shipment_items si join public.shipments s on s.id = si.shipment_id where s.order_id = p_order;
  perform app.notify(p_order, 'customer_dispatch', 'dispatch:' || sid);
  if remaining = 0 then update public.orders set status = 'fulfilled', fulfilled_at = now() where id = p_order; end if;
  return sid;
end $$;
create function public.admin_tracking_add(p_shipment uuid, p_status text, p_note text default null) returns void language plpgsql security definer set search_path = '' as $$
begin
  perform app.require(app.can_see_orders());
  insert into public.tracking_events (shipment_id, status, note) values (p_shipment, p_status, left(p_note, 300));
end $$;
create function public.admin_shipments_for_order(p_order uuid) returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  perform app.require(app.can_see_orders());
  return coalesce((select jsonb_agg(jsonb_build_object('id', s.id, 'carrier', s.carrier, 'tracking_number', s.tracking_number, 'shipped_at', s.shipped_at,
    'items', (select jsonb_agg(jsonb_build_object('sku', i.sku, 'title', i.title, 'quantity', si.quantity)) from public.shipment_items si join public.order_items i on i.id = si.order_item_id where si.shipment_id = s.id),
    'events', (select jsonb_agg(jsonb_build_object('status', e.status, 'note', e.note, 'at', e.at) order by e.id) from public.tracking_events e where e.shipment_id = s.id)) order by s.shipped_at)
    from public.shipments s where s.order_id = p_order), '[]');
end $$;
-- Whole-order dispatch keeps working and now leaves a shipment record too.
create or replace function public.admin_mark_fulfilled(p_order uuid, p_carrier text, p_tracking text) returns void language plpgsql security definer set search_path = '' as $$
declare sid uuid; oi record; sent int;
begin
  perform app.require(app.can_see_orders());
  update public.orders set status = 'fulfilled', fulfilled_at = now(), carrier = nullif(left(p_carrier, 80), ''), tracking_number = nullif(left(p_tracking, 120), '')
    where id = p_order and status = 'paid';
  if not found then raise exception 'order_not_paid'; end if;
  insert into public.shipments (order_id, carrier, tracking_number) values (p_order, nullif(left(p_carrier, 80), ''), nullif(left(p_tracking, 120), '')) returning id into sid;
  for oi in select * from public.order_items where order_id = p_order loop
    select coalesce(sum(quantity), 0) into sent from public.shipment_items where order_item_id = oi.id;
    if oi.quantity - sent > 0 then insert into public.shipment_items (shipment_id, order_item_id, quantity) values (sid, oi.id, oi.quantity - sent); end if;
  end loop;
  insert into public.tracking_events (shipment_id, status) values (sid, 'label_created');
  perform app.notify(p_order, 'customer_dispatch', 'dispatch:' || p_order);
end $$;

-- 5. Warranty replacement orders: requested by staff, approved by the owner, stock leaves only when dispatched.
create table public.replacement_orders (
  id uuid primary key default gen_random_uuid(), case_id uuid not null references public.service_cases (id), variant_id uuid not null references public.variants (id),
  quantity int not null default 1 check (quantity between 1 and 10), state text not null default 'requested' check (state in ('requested', 'approved', 'dispatched', 'cancelled')),
  carrier text check (length(carrier) <= 80), tracking_number text check (length(tracking_number) <= 120), note text check (length(note) <= 300),
  approved_by uuid, created_by uuid default auth.uid(), created_at timestamptz not null default now(), dispatched_at timestamptz
);
alter table public.replacement_orders enable row level security; revoke all on public.replacement_orders from public, anon, authenticated, service_role;
create function public.admin_replacement_request(p_case uuid, p_sku text, p_qty int, p_note text default null) returns uuid language plpgsql security definer set search_path = '' as $$
declare vid uuid; rid uuid; c public.service_cases;
begin
  perform app.require(app.can_sell());
  select * into c from public.service_cases where id = p_case;
  if not found or c.kind <> 'warranty' then raise exception 'unknown_item'; end if;
  select id into vid from public.variants where sku = p_sku;
  if vid is null then raise exception 'unknown_item'; end if;
  insert into public.replacement_orders (case_id, variant_id, quantity, note) values (p_case, vid, p_qty, left(p_note, 300)) returning id into rid;
  return rid;
end $$;
create function public.admin_replacement_advance(p_id uuid, p_state text, p_location uuid default null, p_carrier text default null, p_tracking text default null) returns void language plpgsql security definer set search_path = '' as $$
declare r public.replacement_orders;
begin
  select * into r from public.replacement_orders where id = p_id for update;
  if not found then raise exception 'unknown_item'; end if;
  if p_state = 'approved' and r.state = 'requested' then perform app.require(app.is_owner()); perform app.require_fresh();
    update public.replacement_orders set state = 'approved', approved_by = auth.uid() where id = p_id;
  elsif p_state = 'dispatched' and r.state = 'approved' then perform app.require(app.can_see_orders());
    if p_location is null then raise exception 'bad_request'; end if;
    perform public.adjust_stock(r.variant_id, p_location, -r.quantity, 'correction', 'replacement:' || p_id);
    update public.replacement_orders set state = 'dispatched', dispatched_at = now(), carrier = left(p_carrier, 80), tracking_number = left(p_tracking, 120) where id = p_id;
  elsif p_state = 'cancelled' and r.state in ('requested', 'approved') then perform app.require(app.can_sell());
    update public.replacement_orders set state = 'cancelled' where id = p_id;
  else raise exception 'bad_transition'; end if;
  insert into public.audit_events (actor, action, entity, detail) values (auth.uid(), 'replacement_' || p_state, 'replacement_orders', jsonb_build_object('id', p_id));
end $$;
create function public.admin_replacement_list(p_case uuid default null) returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  perform app.require(app.can_sell());
  return coalesce((select jsonb_agg(jsonb_build_object('id', r.id, 'case', c.number, 'sku', v.sku, 'quantity', r.quantity, 'state', r.state, 'carrier', r.carrier, 'tracking_number', r.tracking_number, 'created_at', r.created_at) order by r.created_at desc)
    from public.replacement_orders r join public.service_cases c on c.id = r.case_id join public.variants v on v.id = r.variant_id where p_case is null or r.case_id = p_case), '[]');
end $$;

-- 6. Specification, packaging and quality evidence. Only items the owner has verified can ever be shown to customers.
create table public.product_evidence (
  id uuid primary key default gen_random_uuid(), product_id uuid not null references public.products (id),
  kind text not null check (kind in ('specification', 'packaging', 'quality_check', 'certificate', 'test_report')),
  title text not null check (length(title) between 2 and 200), detail text not null check (length(detail) <= 4000), source text check (length(source) <= 300),
  verified boolean not null default false, verified_by uuid, verified_at timestamptz, created_by uuid default auth.uid(), created_at timestamptz not null default now(), updated_at timestamptz not null default now()
);
alter table public.product_evidence enable row level security; revoke all on public.product_evidence from public, anon, authenticated, service_role;
create function public.admin_evidence_save(p jsonb) returns uuid language plpgsql security definer set search_path = '' as $$
declare eid uuid := nullif(p ->> 'id', '')::uuid; pid uuid;
begin
  perform app.require(app.can_edit_catalogue());
  select id into pid from public.products where code = p ->> 'product_code';
  if pid is null then raise exception 'unknown_item'; end if;
  if eid is null then
    insert into public.product_evidence (product_id, kind, title, detail, source) values (pid, p ->> 'kind', p ->> 'title', coalesce(p ->> 'detail', ''), nullif(p ->> 'source', '')) returning id into eid;
  else
    -- Any edit takes the verification away: the owner checks the new wording.
    update public.product_evidence set kind = p ->> 'kind', title = p ->> 'title', detail = coalesce(p ->> 'detail', ''), source = nullif(p ->> 'source', ''),
      verified = false, verified_by = null, verified_at = null, updated_at = now() where id = eid and product_id = pid;
    if not found then raise exception 'unknown_item'; end if;
  end if;
  return eid;
end $$;
create function public.admin_evidence_verify(p_id uuid, p_verified boolean) returns void language plpgsql security definer set search_path = '' as $$
begin
  perform app.require(app.is_owner());
  update public.product_evidence set verified = p_verified, verified_by = case when p_verified then auth.uid() end, verified_at = case when p_verified then now() end where id = p_id;
  if not found then raise exception 'unknown_item'; end if;
  insert into public.audit_events (actor, action, entity, detail) values (auth.uid(), 'evidence_verified', 'product_evidence', jsonb_build_object('id', p_id, 'verified', p_verified));
end $$;
create function public.admin_evidence_list(p_product_code text default null) returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  perform app.require(app.can_edit_catalogue());
  return coalesce((select jsonb_agg(jsonb_build_object('id', e.id, 'product_code', p.code, 'kind', e.kind, 'title', e.title, 'detail', e.detail, 'source', e.source, 'verified', e.verified) order by p.code, e.kind, e.title)
    from public.product_evidence e join public.products p on p.id = e.product_id where p_product_code is null or p.code = p_product_code), '[]');
end $$;
create function public.storefront_product_evidence(p_product_code text) returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('kind', e.kind, 'title', e.title, 'detail', e.detail) order by e.kind, e.title), '[]')
  from public.product_evidence e join public.products p on p.id = e.product_id
  where p.code = p_product_code and p.status = 'published' and e.verified and e.kind in ('specification', 'packaging', 'quality_check')
$$;

-- 7. Structured OEM configurator requests with private attachments.
create sequence public.config_number_seq start 1001;
create table public.configurator_requests (
  id uuid primary key default gen_random_uuid(), number text not null unique default 'SBC-' || nextval('public.config_number_seq'),
  account_id uuid references public.accounts (id), model_ref text check (length(model_ref) <= 120), steel text check (length(steel) <= 80), size text check (length(size) <= 40),
  finish text check (length(finish) <= 120), logo_note text check (length(logo_note) <= 1000), packaging text check (length(packaging) <= 300),
  quantity int not null check (quantity between 1 and 1000000), notes text check (length(notes) <= 4000),
  state text not null default 'new' check (state in ('new', 'feasibility', 'quote_prepared', 'declined', 'closed')), feasibility_note text check (length(feasibility_note) <= 2000),
  created_at timestamptz not null default now()
);
create table public.configurator_files (
  id uuid primary key default gen_random_uuid(), request_id uuid not null references public.configurator_requests (id),
  path text not null unique check (path ~ '^SBC-[0-9]+/[0-9a-f-]{36}\.(jpg|png|webp|pdf)$'),
  content_type text not null check (content_type in ('image/jpeg', 'image/png', 'image/webp', 'application/pdf')), at timestamptz not null default now()
);
alter table public.configurator_requests enable row level security; alter table public.configurator_files enable row level security;
revoke all on public.configurator_requests, public.configurator_files from public, anon, authenticated, service_role;
grant select, insert, delete on public.configurator_files to service_role;
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
  values ('oem-attachments', 'oem-attachments', false, 8388608, array['image/jpeg', 'image/png', 'image/webp', 'application/pdf']) on conflict (id) do nothing;
create function public.configurator_submit(p jsonb) returns jsonb language plpgsql security definer set search_path = '' as $$
declare mail text := lower(btrim(coalesce(p ->> 'email', ''))); who text := btrim(coalesce(p ->> 'name', '')); a uuid; r public.configurator_requests;
begin
  if mail !~ '^[^@\s]{1,100}@[^@\s]{1,100}\.[^@\s]{2,30}$' then raise exception 'bad_email'; end if;
  if length(who) not between 2 and 200 or coalesce((p ->> 'quantity')::int, 0) < 1 then raise exception 'bad_request'; end if;
  a := app.account_for(mail, coalesce(nullif(btrim(p ->> 'company'), ''), who), who, p ->> 'phone', p ->> 'country', p ->> 'website', 'private_label');
  insert into public.configurator_requests (account_id, model_ref, steel, size, finish, logo_note, packaging, quantity, notes)
  values (a, left(p ->> 'model_ref', 120), left(p ->> 'steel', 80), left(p ->> 'size', 40), left(p ->> 'finish', 120), left(p ->> 'logo_note', 1000), left(p ->> 'packaging', 300), (p ->> 'quantity')::int, left(p ->> 'notes', 4000))
  returning * into r;
  insert into public.account_activities (account_id, type, body) values (a, 'system', 'OEM configurator request ' || r.number || ' received');
  perform app.mail('enquiry_owner', 'cfg-owner:' || r.id, null, jsonb_build_object('number', r.number, 'kind', 'oem configurator', 'name', who, 'email', mail, 'message', left(p ->> 'notes', 500)));
  return jsonb_build_object('number', r.number);
end $$;
create function public.configurator_file_add(p_number text, p_path text, p_type text) returns void language plpgsql security definer set search_path = '' as $$
declare c public.configurator_requests;
begin
  select * into c from public.configurator_requests where number = p_number for update;
  if not found or c.state in ('declined', 'closed') then raise exception 'not_found'; end if;
  if p_path not like c.number || '/%' then raise exception 'bad_request'; end if;
  if (select count(*) from public.configurator_files where request_id = c.id) >= 6 then raise exception 'too_many_files'; end if;
  insert into public.configurator_files (request_id, path, content_type) values (c.id, p_path, p_type);
end $$;
create function public.configurator_file_remove(p_path text) returns void language sql security definer set search_path = '' as $$ delete from public.configurator_files where path = p_path $$;
create function public.admin_configurator_list(p_state text default null) returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  perform app.require(app.can_sell());
  return coalesce((select jsonb_agg(to_jsonb(r) - 'account_id' || jsonb_build_object('who', a.name, 'email', a.email, 'files', (select jsonb_agg(jsonb_build_object('id', f.id, 'type', f.content_type)) from public.configurator_files f where f.request_id = r.id)) order by r.created_at desc)
    from public.configurator_requests r join public.accounts a on a.id = r.account_id where p_state is null or r.state = p_state), '[]');
end $$;
create function public.admin_configurator_advance(p_id uuid, p_state text, p_note text default null) returns void language plpgsql security definer set search_path = '' as $$
begin
  perform app.require(app.can_sell());
  update public.configurator_requests set state = p_state, feasibility_note = coalesce(left(p_note, 2000), feasibility_note) where id = p_id;
  if not found then raise exception 'unknown_item'; end if;
end $$;
create function public.admin_configurator_file(p_id uuid) returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin perform app.require(app.can_sell()); return (select jsonb_build_object('path', path, 'type', content_type) from public.configurator_files where id = p_id); end $$;

-- 8. Operations: what needs attention right now. Read-only, owner and admin.
create function public.admin_ops_exceptions() returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  perform app.require(app.is_admin());
  return jsonb_build_object(
    'orders_in_payment_review', (select count(*) from public.orders where status = 'payment_review'),
    'unpaid_older_than_2h', (select count(*) from public.orders where status = 'pending_payment' and created_at < now() - interval '2 hours'),
    'paid_without_customer_email', (select count(*) from public.orders o where o.status in ('paid', 'fulfilled', 'partially_refunded') and o.paid_at < now() - interval '10 minutes'
        and not exists (select 1 from public.notification_outbox n where n.order_id = o.id and n.kind = 'customer_confirmation')),
    'notifications_dead', (select count(*) from public.notification_outbox where status = 'dead'),
    'notifications_stuck', (select count(*) from public.notification_outbox where status in ('pending', 'sending') and next_attempt_at < now() - interval '30 minutes'),
    'mail_dead', (select count(*) from public.mail_queue where status = 'dead'),
    'mail_stuck', (select count(*) from public.mail_queue where status in ('pending', 'sending') and next_attempt_at < now() - interval '30 minutes'),
    'paid_unshipped_older_than_3_days', (select count(*) from public.orders where status = 'paid' and paid_at < now() - interval '3 days'),
    'refunds_or_reversals_last_7_days', (select count(*) from public.payment_transactions where kind in ('refund', 'reversal') and recorded_at > now() - interval '7 days'),
    'replacements_awaiting_approval', (select count(*) from public.replacement_orders where state = 'requested'),
    'configurator_new', (select count(*) from public.configurator_requests where state = 'new'));
end $$;
-- Reconciliation: for every paid order, captured amount (minus refunds) against the order total. Any difference is listed.
create function public.admin_reconciliation(p_days int default 30) returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  perform app.require(app.is_admin());
  return coalesce((select jsonb_agg(x) from (
    select jsonb_build_object('order', o.number, 'status', o.status, 'currency', o.currency, 'total_minor', o.total_minor,
      'captured_minor', coalesce(sum(t.amount_minor) filter (where t.kind = 'capture'), 0),
      'refunded_minor', coalesce(sum(t.amount_minor) filter (where t.kind in ('refund', 'reversal')), 0)) as x
    from public.orders o left join public.payment_transactions t on t.order_id = o.id
    where o.paid_at > now() - make_interval(days => least(greatest(p_days, 1), 365)) group by o.id
    having coalesce(sum(t.amount_minor) filter (where t.kind = 'capture'), 0) <> o.total_minor) q), '[]');
end $$;

revoke execute on function public.admin_content_save(jsonb), public.admin_content_list(text), public.admin_content_publish(uuid, boolean), public.admin_locale_set(text, boolean), public.admin_locale_list(),
  public.admin_agreement_save(jsonb), public.admin_agreement_advance(uuid, text, text), public.admin_agreement_list(uuid), public.admin_price_history(uuid, text, text), public.admin_price_rollback(uuid, text),
  public.admin_shipment_create(uuid, jsonb, text, text, text), public.admin_tracking_add(uuid, text, text), public.admin_shipments_for_order(uuid),
  public.admin_replacement_request(uuid, text, int, text), public.admin_replacement_advance(uuid, text, uuid, text, text), public.admin_replacement_list(uuid),
  public.admin_evidence_save(jsonb), public.admin_evidence_verify(uuid, boolean), public.admin_evidence_list(text), public.storefront_product_evidence(text), public.storefront_content(text, text),
  public.configurator_submit(jsonb), public.configurator_file_add(text, text, text), public.configurator_file_remove(text), public.admin_configurator_list(text), public.admin_configurator_advance(uuid, text, text),
  public.admin_configurator_file(uuid), public.admin_ops_exceptions(), public.admin_reconciliation(int), app.fresh_mfa(), app.require_fresh() from public, anon, authenticated;
grant execute on function public.admin_content_save(jsonb), public.admin_content_list(text), public.admin_content_publish(uuid, boolean), public.admin_locale_set(text, boolean), public.admin_locale_list(),
  public.admin_agreement_save(jsonb), public.admin_agreement_advance(uuid, text, text), public.admin_agreement_list(uuid), public.admin_price_history(uuid, text, text), public.admin_price_rollback(uuid, text),
  public.admin_shipment_create(uuid, jsonb, text, text, text), public.admin_tracking_add(uuid, text, text), public.admin_shipments_for_order(uuid),
  public.admin_replacement_request(uuid, text, int, text), public.admin_replacement_advance(uuid, text, uuid, text, text), public.admin_replacement_list(uuid),
  public.admin_evidence_save(jsonb), public.admin_evidence_verify(uuid, boolean), public.admin_evidence_list(text),
  public.admin_configurator_list(text), public.admin_configurator_advance(uuid, text, text), public.admin_configurator_file(uuid), public.admin_ops_exceptions(), public.admin_reconciliation(int) to authenticated;
grant execute on function public.storefront_product_evidence(text), public.storefront_content(text, text) to anon, authenticated, service_role;
grant execute on function public.configurator_submit(jsonb), public.configurator_file_add(text, text, text), public.configurator_file_remove(text) to service_role;
grant execute on function app.fresh_mfa(), app.require_fresh() to authenticated, service_role;
