-- 0019: parcel-level shipping rules. Delivery cost is a cost per PARCEL, and how many pieces fit in a parcel depends on the kind of product.
-- Mixed orders are costed class by class; a quantity that no rule covers is reported as "rate missing", never guessed.
-- No commercial figures are stored in this file: classes, capacities and rates are entered by the owner in the admin dashboard.
create table public.shipping_classes (
  key text primary key check (key ~ '^[a-z0-9_]{2,40}$'),
  label text not null check (length(label) between 1 and 80),
  parcel_capacity int check (parcel_capacity is null or parcel_capacity >= 1)
);
create table public.shipping_methods (
  country char(2) not null references public.markets (country),
  method_key text not null check (method_key ~ '^[a-z0-9_]{2,40}$'),
  label text not null check (length(label) between 1 and 80),
  is_default boolean not null default false,
  active boolean not null default true,
  primary key (country, method_key)
);
create unique index shipping_methods_one_default on public.shipping_methods (country) where is_default and active;
create table public.shipping_rates (
  id uuid primary key default gen_random_uuid(),
  country char(2) not null, method_key text not null,
  class_key text references public.shipping_classes (key),
  min_qty int not null default 1 check (min_qty >= 1),
  max_qty int check (max_qty is null or max_qty >= min_qty),
  basis text not null check (basis in ('per_parcel', 'per_order', 'per_item')),
  parcel_capacity int check (parcel_capacity is null or parcel_capacity >= 1),
  max_parcels int check (max_parcels is null or max_parcels >= 1),
  amount_minor bigint not null check (amount_minor >= 0),
  confirmed boolean not null default false,
  active boolean not null default true,
  note text check (note is null or length(note) <= 200),
  foreign key (country, method_key) references public.shipping_methods (country, method_key)
);
create index on public.shipping_rates (country, method_key);
alter table public.shipping_classes enable row level security;
alter table public.shipping_methods enable row level security;
alter table public.shipping_rates enable row level security;
revoke all on public.shipping_classes, public.shipping_methods, public.shipping_rates from public, anon, authenticated, service_role;
alter table public.cost_line_map add column shipping_class text references public.shipping_classes (key);

-- Shipping cost of a basket. p_lines: [{"class": "...", "qty": n}]. Returns total, parcels, per-class breakdown and flags.
create function app.ship_cost(p_country text, p_lines jsonb, p_method text) returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  mth text; g record; r record; o record; cap int; n int; c bigint; total bigint := 0; parcels int := 0; qtot int; classes int := 0;
  ok boolean := true; flags text[] := '{}'; parts jsonb := '[]';
begin
  select method_key into mth from public.shipping_methods
   where country = upper(p_country) and active and ((p_method is null and is_default) or method_key = p_method) order by is_default desc limit 1;
  if mth is null then return jsonb_build_object('assessable', false, 'flags', jsonb_build_array('no_shipping_method')); end if;
  select coalesce(sum((l ->> 'qty')::int), 0) into qtot from jsonb_array_elements(p_lines) l;
  if qtot < 1 then return jsonb_build_object('assessable', false, 'flags', jsonb_build_array('empty_basket')); end if;
  -- A whole-order rule (for example an agreed bulk rate) replaces the parcel arithmetic.
  select * into o from public.shipping_rates where country = upper(p_country) and method_key = mth and active and basis = 'per_order' and class_key is null
    and min_qty <= qtot and (max_qty is null or qtot <= max_qty) order by min_qty desc limit 1;
  if found then
    if not o.confirmed then flags := array_append(flags, 'shipping_unconfirmed'); end if;
    return jsonb_build_object('assessable', true, 'method', mth, 'total_minor', o.amount_minor, 'parcels', null, 'flags', to_jsonb(flags),
      'breakdown', jsonb_build_array(jsonb_build_object('rule', 'whole_order', 'qty', qtot, 'cost_minor', o.amount_minor)));
  end if;
  for g in select nullif(l ->> 'class', '') as class_key, sum((l ->> 'qty')::int) as qty from jsonb_array_elements(p_lines) l group by 1 order by 1 loop
    classes := classes + 1;
    if g.class_key is null then flags := array_append(flags, 'shipping_class_unset'); end if;
    select * into r from public.shipping_rates sr where sr.country = upper(p_country) and sr.method_key = mth and sr.active and sr.basis <> 'per_order'
      and (sr.class_key is null or sr.class_key = g.class_key) and sr.min_qty <= g.qty and (sr.max_qty is null or g.qty <= sr.max_qty)
      order by (sr.class_key is not null) desc, sr.min_qty desc limit 1;
    if not found then
      flags := array_append(flags, 'shipping_rate_missing'); ok := false;
      parts := parts || jsonb_build_object('class', g.class_key, 'qty', g.qty, 'missing', true); continue;
    end if;
    if r.basis = 'per_item' then c := r.amount_minor * g.qty; n := null;
    else
      select coalesce(r.parcel_capacity, sc.parcel_capacity) into cap from (select 1) d left join public.shipping_classes sc on sc.key = g.class_key;
      if cap is null then flags := array_append(flags, 'parcel_capacity_unset'); ok := false; continue; end if;
      n := ceil(g.qty::numeric / cap);
      if r.max_parcels is not null and n > r.max_parcels then
        flags := array_append(flags, 'shipping_rate_missing'); ok := false;
        parts := parts || jsonb_build_object('class', g.class_key, 'qty', g.qty, 'parcels', n, 'missing', true); continue;
      end if;
      c := r.amount_minor * n;
    end if;
    if not r.confirmed then flags := array_append(flags, 'shipping_unconfirmed'); end if;
    total := total + c; parcels := parcels + coalesce(n, 0);
    parts := parts || jsonb_build_object('class', g.class_key, 'qty', g.qty, 'parcels', n, 'cost_minor', c);
  end loop;
  if classes > 1 then flags := array_append(flags, 'mixed_classes_separate_parcels'); end if;
  return jsonb_build_object('assessable', ok, 'method', mth, 'total_minor', total, 'parcels', parcels, 'breakdown', parts, 'flags', to_jsonb(array(select distinct f from unnest(flags) f)));
end $$;

create or replace function app.price_margin(p_variant uuid, p_country text, p_min_qty int, p_amount bigint) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  cur char(3); ex smallint; dc record; q int := greatest(p_min_qty, 1); target numeric; lm record; mk text; cr record; fx numeric; dl int; fee record; st record; sc jsonb;
  flags text[] := '{}'; cost bigint; fee_minor bigint; profit bigint; margin numeric; suggested bigint; denom numeric;
begin
  select currency, currency_exponent into cur, ex from public.markets where country = upper(p_country);
  if cur is null then return jsonb_build_object('assessable', false, 'flags', jsonb_build_array('no_market')); end if;
  select * into lm from public.cost_line_map where variant_id = p_variant;
  select market into mk from public.cost_country_market where country = upper(p_country);
  if lm.line_key is null then return jsonb_build_object('assessable', false, 'flags', jsonb_build_array('no_cost_mapping')); end if;
  if not lm.confirmed then flags := array_append(flags, 'mapping_provisional'); end if;
  select * into cr from public.cost_reference where market = mk and line_key = lm.line_key and min_qty <= p_min_qty order by min_qty desc limit 1;
  if cr.line_key is null then return jsonb_build_object('assessable', false, 'flags', array_append(flags, 'no_cost_data')); end if;
  if cr.cost_currency = 'PKR' then
    select pkr_per_unit into fx from public.fx_rates where currency = cur;
    if fx is null then return jsonb_build_object('assessable', false, 'flags', array_append(flags, 'no_fx_rate')); end if;
    cost := round((cr.unit_cost + cr.shipping_cost) / fx * power(10, ex));
  elsif cr.cost_currency = cur then cost := round((cr.unit_cost + cr.shipping_cost) * power(10, ex));
  else return jsonb_build_object('assessable', false, 'flags', array_append(flags, 'no_fx_rate')); end if;
  if exists (select 1 from public.shipping_rates where country = upper(p_country) and active) then
    -- Parcel rules: the cost of the parcels this quantity needs, divided over the pieces. No rule for this quantity means no guess.
    sc := app.ship_cost(upper(p_country), jsonb_build_array(jsonb_build_object('class', lm.shipping_class, 'qty', q)), null);
    flags := flags || array(select jsonb_array_elements_text(sc -> 'flags'));
    if not (sc ->> 'assessable')::boolean then return jsonb_build_object('assessable', false, 'flags', to_jsonb(flags)); end if;
    dl := ceil((sc ->> 'total_minor')::numeric / q);
  else
    select * into dc from public.delivery_cost where country = upper(p_country);
    if dc.country is null then flags := array_append(flags, 'no_delivery_cost'); dl := 0;
    else
      -- Delivery cost per unit at this quantity. Until the owner sets the basis, assume the dearest reading (per item) and say so.
      if dc.basis is null then flags := array_append(flags, 'delivery_basis_unconfirmed'); dl := dc.amount_minor;
      elsif dc.basis = 'per_item' then dl := dc.amount_minor;
      elsif dc.basis = 'per_order' then dl := ceil(dc.amount_minor::numeric / q);
      else dl := ceil(dc.amount_minor::numeric * ceil(q::numeric / coalesce(dc.items_per_parcel, 1)) / q);
      end if;
      if dc.basis is not null and not dc.confirmed then flags := array_append(flags, 'delivery_unconfirmed'); end if;
    end if;
  end if;
  select * into fee from public.payment_fees where currency = cur;
  if fee.currency is null then flags := array_append(flags, 'no_fee_config'); fee_minor := 0; else fee_minor := round(p_amount * fee.percent / 100.0) + fee.fixed_minor;
    if not fee.confirmed then flags := array_append(flags, 'fee_unconfirmed'); end if; end if;
  select * into st from public.pricing_settings;
  select coalesce((select t.min_margin_percent from public.pricing_targets t where t.country = upper(p_country)), st.min_margin_percent) into target;
  profit := p_amount - cost - dl - fee_minor;
  margin := round(profit * 100.0 / p_amount, 2);
  if profit < 0 then flags := array_append(flags, 'loss'); elsif margin < target then flags := array_append(flags, 'low_margin'); end if;
  denom := 1 - coalesce(fee.percent, 0) / 100.0 - target / 100.0;
  if denom > 0 then suggested := ceil((cost + dl + coalesce(fee.fixed_minor, 0)) / denom / 100.0)::bigint * 100 - 1; end if;
  return jsonb_build_object('assessable', true, 'cost_minor', cost, 'delivery_minor', dl, 'fee_minor', fee_minor, 'profit_minor', profit,
    'margin_percent', margin, 'suggested_minor', suggested, 'flags', to_jsonb(flags));
end $$;

-- Owner configuration.
create function public.admin_shipping_get() returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  perform app.require(app.is_owner());
  return jsonb_build_object(
    'classes', coalesce((select jsonb_agg(to_jsonb(c) order by c.key) from public.shipping_classes c), '[]'),
    'methods', coalesce((select jsonb_agg(to_jsonb(m) order by m.country, m.method_key) from public.shipping_methods m), '[]'),
    'rates', coalesce((select jsonb_agg(to_jsonb(r) order by r.country, r.method_key, r.class_key nulls first, r.min_qty) from public.shipping_rates r), '[]'));
end $$;
create function public.admin_shipping_save(p jsonb) returns void language plpgsql security definer set search_path = '' as $$
declare x jsonb; rid uuid;
begin
  perform app.require(app.is_owner());
  for x in select * from jsonb_array_elements(coalesce(p -> 'classes', '[]')) loop
    insert into public.shipping_classes (key, label, parcel_capacity) values (x ->> 'key', x ->> 'label', nullif(x ->> 'parcel_capacity', '')::int)
    on conflict (key) do update set label = excluded.label, parcel_capacity = excluded.parcel_capacity;
  end loop;
  for x in select * from jsonb_array_elements(coalesce(p -> 'methods', '[]')) loop
    if coalesce((x ->> 'is_default')::boolean, false) then
      update public.shipping_methods set is_default = false where country = upper(x ->> 'country') and method_key <> x ->> 'method_key';
    end if;
    insert into public.shipping_methods (country, method_key, label, is_default, active)
    values (upper(x ->> 'country'), x ->> 'method_key', x ->> 'label', coalesce((x ->> 'is_default')::boolean, false), coalesce((x ->> 'active')::boolean, true))
    on conflict (country, method_key) do update set label = excluded.label, is_default = excluded.is_default, active = excluded.active;
  end loop;
  for x in select * from jsonb_array_elements(coalesce(p -> 'rates', '[]')) loop
    rid := nullif(x ->> 'id', '')::uuid;
    if rid is not null and coalesce((x ->> 'delete')::boolean, false) then delete from public.shipping_rates where id = rid; continue; end if;
    if rid is null then
      insert into public.shipping_rates (country, method_key, class_key, min_qty, max_qty, basis, parcel_capacity, max_parcels, amount_minor, confirmed, active, note)
      values (upper(x ->> 'country'), x ->> 'method_key', nullif(x ->> 'class_key', ''), coalesce(nullif(x ->> 'min_qty', '')::int, 1), nullif(x ->> 'max_qty', '')::int,
        x ->> 'basis', nullif(x ->> 'parcel_capacity', '')::int, nullif(x ->> 'max_parcels', '')::int, (x ->> 'amount_minor')::bigint,
        coalesce((x ->> 'confirmed')::boolean, false), coalesce((x ->> 'active')::boolean, true), left(x ->> 'note', 200));
    else
      update public.shipping_rates set class_key = nullif(x ->> 'class_key', ''), min_qty = coalesce(nullif(x ->> 'min_qty', '')::int, 1), max_qty = nullif(x ->> 'max_qty', '')::int,
        basis = x ->> 'basis', parcel_capacity = nullif(x ->> 'parcel_capacity', '')::int, max_parcels = nullif(x ->> 'max_parcels', '')::int,
        amount_minor = (x ->> 'amount_minor')::bigint, confirmed = coalesce((x ->> 'confirmed')::boolean, false), active = coalesce((x ->> 'active')::boolean, true), note = left(x ->> 'note', 200)
      where id = rid;
    end if;
  end loop;
  insert into public.audit_events (actor, action, entity, detail) values (auth.uid(), 'shipping_config_saved', 'shipping_rates', '{}');
end $$;

-- Cost mapping with the shipping class, replacing the 0017 save and list.
create or replace function public.admin_cost_map_save(p jsonb) returns int language plpgsql security definer set search_path = '' as $$
declare r jsonb; n int := 0; vid uuid;
begin
  perform app.require(app.is_owner());
  if jsonb_typeof(p -> 'rows') is distinct from 'array' or jsonb_array_length(p -> 'rows') > 500 then raise exception 'bad_request'; end if;
  for r in select * from jsonb_array_elements(p -> 'rows') loop
    select id into vid from public.variants where sku = r ->> 'sku';
    if vid is null then raise exception 'unknown_item'; end if;
    insert into public.cost_line_map (variant_id, line_key, confirmed, note, shipping_class)
    values (vid, r ->> 'line_key', coalesce((r ->> 'confirmed')::boolean, false), left(r ->> 'note', 200), nullif(r ->> 'shipping_class', ''))
    on conflict (variant_id) do update set line_key = excluded.line_key, confirmed = excluded.confirmed, note = excluded.note,
      shipping_class = excluded.shipping_class, updated_at = now();
    n := n + 1;
  end loop;
  insert into public.audit_events (actor, action, entity, detail) values (auth.uid(), 'cost_map_saved', 'cost_line_map', jsonb_build_object('rows', n));
  return n;
end $$;
-- Bulk: set the shipping class of every variant on one cost line (for example all single scissors), without touching confirmation.
create function public.admin_cost_line_class_set(p_line_key text, p_class text) returns int language plpgsql security definer set search_path = '' as $$
declare n int;
begin
  perform app.require(app.is_owner());
  update public.cost_line_map set shipping_class = nullif(p_class, ''), updated_at = now() where line_key = p_line_key;
  get diagnostics n = row_count;
  insert into public.audit_events (actor, action, entity, detail) values (auth.uid(), 'cost_line_class_set', 'cost_line_map', jsonb_build_object('line', p_line_key, 'class', p_class, 'rows', n));
  return n;
end $$;
-- Confirm (or un-confirm) mappings. Mappings are reviewed one cost line at a time because many products share a line.
create function public.admin_cost_map_confirm(p_line_key text, p_confirmed boolean, p_note text default null) returns int language plpgsql security definer set search_path = '' as $$
declare n int;
begin
  perform app.require(app.is_owner());
  update public.cost_line_map set confirmed = p_confirmed, note = coalesce(left(p_note, 200), note), updated_at = now() where line_key = p_line_key;
  get diagnostics n = row_count;
  insert into public.audit_events (actor, action, entity, detail) values (auth.uid(), 'cost_map_confirmed', 'cost_line_map', jsonb_build_object('line', p_line_key, 'confirmed', p_confirmed, 'rows', n));
  return n;
end $$;
-- One row per cost line: how many variants use it, whether all are confirmed, its class and notes, and sample SKUs to check by eye.
create function public.admin_cost_map_summary() returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  perform app.require(app.is_owner());
  return coalesce((select jsonb_agg(x order by x ->> 'line_key') from (
    select jsonb_build_object('line_key', m.line_key, 'variants', count(*), 'confirmed', count(*) filter (where m.confirmed),
      'shipping_classes', coalesce(jsonb_agg(distinct m.shipping_class) filter (where m.shipping_class is not null), '[]'),
      'notes', coalesce(jsonb_agg(distinct m.note) filter (where m.note is not null), '[]'),
      'sample_skus', (select jsonb_agg(s) from (select v2.sku s from public.cost_line_map m2 join public.variants v2 on v2.id = m2.variant_id where m2.line_key = m.line_key order by v2.sku limit 4) q)) as x
    from public.cost_line_map m group by m.line_key) t), '[]');
end $$;

-- Mixed basket quote for the owner: SKUs and quantities in, parcels and shipping out.
create function public.admin_ship_quote(p_country text, p_lines jsonb, p_method text default null) returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare l jsonb; cls text; mapped jsonb := '[]'; unknown text[] := '{}'; res jsonb;
begin
  perform app.require(app.is_owner());
  if jsonb_typeof(p_lines) is distinct from 'array' or jsonb_array_length(p_lines) not between 1 and 50 then raise exception 'bad_request'; end if;
  for l in select * from jsonb_array_elements(p_lines) loop
    select m.shipping_class into cls from public.cost_line_map m join public.variants v on v.id = m.variant_id where v.sku = l ->> 'sku';
    if not found then unknown := array_append(unknown, l ->> 'sku'); end if;
    mapped := mapped || jsonb_build_object('class', cls, 'qty', (l ->> 'qty')::int);
  end loop;
  res := app.ship_cost(upper(p_country), mapped, p_method);
  return res || jsonb_build_object('unmapped_skus', to_jsonb(unknown));
end $$;

-- Profit of one real order, using its own lines, discount, payment fee and parcel-based shipping. Private to the owner.
create function public.admin_order_margin(p_order uuid) returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  o public.orders; it record; lm record; cr record; mk text; fx numeric; cost bigint := 0; lines jsonb := '[]'; flags text[] := '{}'; sc jsonb; fee record;
  fee_minor bigint := 0; ship bigint := 0; profit bigint; ok boolean := true; unit bigint;
begin
  perform app.require(app.is_owner());
  select * into o from public.orders where id = p_order;
  if not found then raise exception 'unknown_item'; end if;
  select market into mk from public.cost_country_market where country = o.country;
  select pkr_per_unit into fx from public.fx_rates where currency = o.currency;
  for it in select * from public.order_items where order_id = p_order loop
    select * into lm from public.cost_line_map where variant_id = it.variant_id;
    lines := lines || jsonb_build_object('class', lm.shipping_class, 'qty', it.quantity);
    select * into cr from public.cost_reference where market = mk and line_key = lm.line_key and min_qty <= it.quantity order by min_qty desc limit 1;
    if lm.line_key is null or cr.line_key is null then ok := false; flags := array_append(flags, 'no_cost_data'); continue; end if;
    if not lm.confirmed then flags := array_append(flags, 'mapping_provisional'); end if;
    if cr.cost_currency = 'PKR' then
      if fx is null then ok := false; flags := array_append(flags, 'no_fx_rate'); continue; end if;
      unit := round((cr.unit_cost + cr.shipping_cost) / fx * power(10, o.currency_exponent));
    elsif cr.cost_currency = o.currency then unit := round((cr.unit_cost + cr.shipping_cost) * power(10, o.currency_exponent));
    else ok := false; flags := array_append(flags, 'no_fx_rate'); continue; end if;
    cost := cost + unit * it.quantity;
  end loop;
  sc := app.ship_cost(o.country, lines, null);
  flags := flags || array(select jsonb_array_elements_text(sc -> 'flags'));
  if (sc ->> 'assessable')::boolean then ship := (sc ->> 'total_minor')::bigint; else ok := false; end if;
  select * into fee from public.payment_fees where currency = o.currency;
  if fee.currency is null then flags := array_append(flags, 'no_fee_config'); else
    fee_minor := round(o.total_minor * fee.percent / 100.0) + fee.fixed_minor; if not fee.confirmed then flags := array_append(flags, 'fee_unconfirmed'); end if; end if;
  if not ok then return jsonb_build_object('assessable', false, 'order', o.number, 'flags', to_jsonb(array(select distinct f from unnest(flags) f))); end if;
  profit := o.total_minor - cost - ship - fee_minor;
  if profit < 0 then flags := array_append(flags, 'loss'); end if;
  return jsonb_build_object('assessable', true, 'order', o.number, 'currency', o.currency, 'revenue_minor', o.total_minor, 'cost_minor', cost, 'shipping_minor', ship,
    'fee_minor', fee_minor, 'profit_minor', profit, 'margin_percent', round(profit * 100.0 / o.total_minor, 2), 'shipping', sc, 'flags', to_jsonb(array(select distinct f from unnest(flags) f)));
end $$;

revoke execute on function public.admin_shipping_get(), public.admin_shipping_save(jsonb), public.admin_cost_line_class_set(text, text), public.admin_cost_map_confirm(text, boolean, text),
  public.admin_cost_map_summary(), public.admin_ship_quote(text, jsonb, text), public.admin_order_margin(uuid) from public, anon;
grant execute on function public.admin_shipping_get(), public.admin_shipping_save(jsonb), public.admin_cost_line_class_set(text, text), public.admin_cost_map_confirm(text, boolean, text),
  public.admin_cost_map_summary(), public.admin_ship_quote(text, jsonb, text), public.admin_order_margin(uuid) to authenticated;
