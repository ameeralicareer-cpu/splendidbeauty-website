-- 0017: flexible quantity discounts, discount stacking rule, private margin checks, availability states.
-- Prices stay draft until the owner approves them. Costs, margins and wholesale prices are never readable by the public.

-- 1. Settings and private lookup tables (no direct access for any role; owner functions only).
create table public.pricing_settings (
  id boolean primary key default true check (id),
  min_margin_percent numeric(5,2) not null default 20 check (min_margin_percent between 0 and 90),
  discount_stacking text not null default 'best_of' check (discount_stacking in ('best_of', 'refuse_code')),
  updated_at timestamptz not null default now()
);
insert into public.pricing_settings default values;
create table public.payment_fees (
  currency char(3) primary key, percent numeric(6,3) not null check (percent between 0 and 20),
  fixed_minor int not null default 0 check (fixed_minor >= 0), confirmed boolean not null default false, note text
);
create table public.fx_rates (
  currency char(3) primary key, pkr_per_unit numeric(12,4) not null check (pkr_per_unit > 0), source text
);
create table public.delivery_cost (
  country char(2) primary key references public.markets (country), amount_minor int not null check (amount_minor >= 0), source text
);
create table public.cost_country_market (
  country char(2) primary key references public.markets (country), market text not null check (market in ('UK', 'USA', 'EUROPE', 'AUSTRALIA'))
);
create table public.cost_line_map (
  variant_id uuid primary key references public.variants (id), line_key text not null check (line_key ~ '^[a-z0-9_]{3,40}$'),
  confirmed boolean not null default false, note text, updated_at timestamptz not null default now()
);
alter table public.pricing_settings enable row level security;
alter table public.payment_fees enable row level security;
alter table public.fx_rates enable row level security;
alter table public.delivery_cost enable row level security;
alter table public.cost_country_market enable row level security;
alter table public.cost_line_map enable row level security;
revoke all on public.pricing_settings, public.payment_fees, public.fx_rates, public.delivery_cost, public.cost_country_market, public.cost_line_map
  from public, anon, authenticated, service_role;

-- No cost figures are stored in this file (the repository is public). The owner enters exchange rates and delivery costs in the admin Pricing screen.
insert into public.payment_fees (currency, percent, fixed_minor, confirmed, note) values ('GBP', 2.9, 30, false, 'PayPal published standard UK rate; owner to confirm the real rate');
insert into public.cost_country_market (country, market)
  select c, m from (values ('GB', 'UK'), ('US', 'USA'), ('DE', 'EUROPE'), ('FR', 'EUROPE'), ('IT', 'EUROPE'), ('AU', 'AUSTRALIA')) v (c, m)
  where exists (select 1 from public.markets where country = v.c);

-- 2. Retail quantity discounts: owner-editable per country and per product. Draft until approved.
alter table public.orders add column discount_basis text check (discount_basis in ('quantity', 'code'));
create table public.qty_discount_rules (
  id uuid primary key default gen_random_uuid(),
  country char(2) references public.markets (country),
  product_id uuid references public.products (id),
  min_qty int not null check (min_qty between 2 and 1000),
  max_qty int check (max_qty is null or max_qty >= min_qty),
  percent numeric(5,2) not null check (percent > 0 and percent <= 50),
  state text not null default 'draft' check (state in ('draft', 'approved', 'retired')),
  created_at timestamptz not null default now(), approved_by uuid, approved_at timestamptz, override_reason text,
  constraint no_overlapping_rules exclude using gist (
    coalesce(country, '**') with =, coalesce(product_id, '00000000-0000-0000-0000-000000000000'::uuid) with =,
    int4range(min_qty, coalesce(max_qty, 2147483646) + 1) with &&) where (state = 'approved')
);
alter table public.qty_discount_rules enable row level security;
revoke all on public.qty_discount_rules from public, anon, authenticated, service_role;
insert into public.qty_discount_rules (min_qty, max_qty, percent) values (2, 4, 10), (5, 15, 15);

create function app.qty_discount_pct(p_product uuid, p_country text, p_qty int) returns numeric
language sql stable security definer set search_path = '' as $$
  select coalesce((select r.percent from public.qty_discount_rules r
    where r.state = 'approved' and r.min_qty <= p_qty and (r.max_qty is null or p_qty <= r.max_qty)
      and (r.country is null or r.country = upper(p_country)) and (r.product_id is null or r.product_id = p_product)
    order by (r.product_id is not null) desc, (r.country is not null) desc limit 1), 0)
$$;

-- 3. Margin estimate for one price. Private: owner functions only. Never invents a missing input: it flags it.
create function app.price_margin(p_variant uuid, p_country text, p_min_qty int, p_amount bigint) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  cur char(3); ex smallint; lm record; mk text; cr record; fx numeric; dl int; fee record; st record;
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
  select amount_minor into dl from public.delivery_cost where country = upper(p_country);
  if dl is null then flags := array_append(flags, 'no_delivery_cost'); dl := 0; end if;
  select * into fee from public.payment_fees where currency = cur;
  if fee.currency is null then flags := array_append(flags, 'no_fee_config'); fee_minor := 0; else fee_minor := round(p_amount * fee.percent / 100.0) + fee.fixed_minor;
    if not fee.confirmed then flags := array_append(flags, 'fee_unconfirmed'); end if; end if;
  select * into st from public.pricing_settings;
  profit := p_amount - cost - dl - fee_minor;
  margin := round(profit * 100.0 / p_amount, 2);
  if profit < 0 then flags := array_append(flags, 'loss'); elsif margin < st.min_margin_percent then flags := array_append(flags, 'low_margin'); end if;
  denom := 1 - coalesce(fee.percent, 0) / 100.0 - st.min_margin_percent / 100.0;
  if denom > 0 then suggested := ceil((cost + dl + coalesce(fee.fixed_minor, 0)) / denom / 100.0)::bigint * 100 - 1; end if;
  return jsonb_build_object('assessable', true, 'cost_minor', cost, 'delivery_minor', dl, 'fee_minor', fee_minor, 'profit_minor', profit,
    'margin_percent', margin, 'suggested_minor', suggested, 'flags', to_jsonb(flags));
end $$;

-- A price that is a loss, or below the owner's margin threshold, cannot be approved without a written reason (kept in the audit log).
drop function public.approve_price(uuid);
create function public.approve_price(p_price uuid, p_override_reason text default null)
returns void language plpgsql security definer set search_path = '' as $$
declare p public.market_prices; r jsonb;
begin
  if not app.is_owner() then raise exception 'not_authorised'; end if;
  select * into p from public.market_prices where id = p_price and state = 'draft' for update;
  if not found then raise exception 'no_draft_price'; end if;
  r := app.price_margin(p.variant_id, p.country, p.min_qty, p.amount_minor);
  if (r -> 'flags') ?| array['loss', 'low_margin'] then
    if length(btrim(coalesce(p_override_reason, ''))) < 10 then raise exception 'below_margin_threshold'; end if;
    insert into public.audit_events (actor, action, entity, detail)
      values (auth.uid(), 'price_approved_below_margin', 'market_prices', jsonb_build_object('price', p_price, 'reason', left(p_override_reason, 300), 'flags', r -> 'flags'));
  end if;
  update public.market_prices set
      state = case when valid_from >= p.valid_from then 'retired' else state end,
      valid_to = case when valid_from >= p.valid_from then valid_to else p.valid_from end
    where state = 'approved' and variant_id = p.variant_id and country = p.country and tier = p.tier and min_qty = p.min_qty
      and coalesce(valid_to, 'infinity') > p.valid_from;
  update public.market_prices set state = 'approved', approved_by = auth.uid(), approved_at = now() where id = p_price;
end $$;
revoke execute on function public.approve_price(uuid, text) from public, anon;
grant execute on function public.approve_price(uuid, text) to authenticated;

-- 4. Owner functions.
create function public.admin_pricing_config_get() returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  perform app.require(app.is_owner());
  return jsonb_build_object('settings', (select to_jsonb(s) - 'id' from public.pricing_settings s),
    'fees', coalesce((select jsonb_agg(to_jsonb(f) order by currency) from public.payment_fees f), '[]'),
    'fx', coalesce((select jsonb_agg(to_jsonb(f) order by currency) from public.fx_rates f), '[]'),
    'delivery', coalesce((select jsonb_agg(to_jsonb(d) order by country) from public.delivery_cost d), '[]'),
    'markets', coalesce((select jsonb_agg(to_jsonb(c) order by country) from public.cost_country_market c), '[]'));
end $$;
create function public.admin_pricing_config_save(p jsonb) returns void language plpgsql security definer set search_path = '' as $$
declare r jsonb;
begin
  perform app.require(app.is_owner());
  if p ? 'settings' then
    update public.pricing_settings set min_margin_percent = coalesce((p -> 'settings' ->> 'min_margin_percent')::numeric, min_margin_percent),
      discount_stacking = coalesce(p -> 'settings' ->> 'discount_stacking', discount_stacking), updated_at = now();
  end if;
  for r in select * from jsonb_array_elements(coalesce(p -> 'fees', '[]')) loop
    insert into public.payment_fees (currency, percent, fixed_minor, confirmed, note) values (upper(r ->> 'currency'), (r ->> 'percent')::numeric,
      coalesce((r ->> 'fixed_minor')::int, 0), coalesce((r ->> 'confirmed')::boolean, false), left(r ->> 'note', 200))
    on conflict (currency) do update set percent = excluded.percent, fixed_minor = excluded.fixed_minor, confirmed = excluded.confirmed, note = excluded.note;
  end loop;
  for r in select * from jsonb_array_elements(coalesce(p -> 'fx', '[]')) loop
    insert into public.fx_rates (currency, pkr_per_unit, source) values (upper(r ->> 'currency'), (r ->> 'pkr_per_unit')::numeric, left(r ->> 'source', 200))
    on conflict (currency) do update set pkr_per_unit = excluded.pkr_per_unit, source = excluded.source;
  end loop;
  for r in select * from jsonb_array_elements(coalesce(p -> 'delivery', '[]')) loop
    insert into public.delivery_cost (country, amount_minor, source) values (upper(r ->> 'country'), (r ->> 'amount_minor')::int, left(r ->> 'source', 200))
    on conflict (country) do update set amount_minor = excluded.amount_minor, source = excluded.source;
  end loop;
  for r in select * from jsonb_array_elements(coalesce(p -> 'markets', '[]')) loop
    insert into public.cost_country_market (country, market) values (upper(r ->> 'country'), upper(r ->> 'market'))
    on conflict (country) do update set market = excluded.market;
  end loop;
  insert into public.audit_events (actor, action, entity, detail) values (auth.uid(), 'pricing_config_saved', 'pricing_settings', '{}');
end $$;

create function public.admin_cost_map_save(p jsonb) returns int language plpgsql security definer set search_path = '' as $$
declare r jsonb; n int := 0; vid uuid;
begin
  perform app.require(app.is_owner());
  if jsonb_typeof(p -> 'rows') is distinct from 'array' or jsonb_array_length(p -> 'rows') > 500 then raise exception 'bad_request'; end if;
  for r in select * from jsonb_array_elements(p -> 'rows') loop
    select id into vid from public.variants where sku = r ->> 'sku';
    if vid is null then raise exception 'unknown_item'; end if;
    insert into public.cost_line_map (variant_id, line_key, confirmed, note) values (vid, r ->> 'line_key', coalesce((r ->> 'confirmed')::boolean, false), left(r ->> 'note', 200))
    on conflict (variant_id) do update set line_key = excluded.line_key, confirmed = excluded.confirmed, note = excluded.note, updated_at = now();
    n := n + 1;
  end loop;
  insert into public.audit_events (actor, action, entity, detail) values (auth.uid(), 'cost_map_saved', 'cost_line_map', jsonb_build_object('rows', n));
  return n;
end $$;
create function public.admin_cost_map_list() returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  perform app.require(app.is_owner());
  return coalesce((select jsonb_agg(jsonb_build_object('sku', v.sku, 'line_key', m.line_key, 'confirmed', m.confirmed, 'note', m.note) order by v.sku)
    from public.cost_line_map m join public.variants v on v.id = m.variant_id), '[]');
end $$;

-- The private profit table: one row per price with cost, delivery, payment fee, profit and a suggested price.
create function public.admin_margin_report(p_country text default null, p_tier text default null, p_state text default null,
  p_only_issues boolean default false, p_limit int default 300, p_offset int default 0) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare out jsonb;
begin
  perform app.require(app.is_owner());
  select coalesce(jsonb_agg(x order by x ->> 'sku', x ->> 'country', (x ->> 'min_qty')::int), '[]') into out from (
    select jsonb_build_object('sku', v.sku, 'country', mp.country, 'currency', mp.currency, 'exponent', m.currency_exponent, 'tier', mp.tier,
      'min_qty', mp.min_qty, 'state', mp.state, 'amount_minor', mp.amount_minor, 'price_id', mp.id, 'line_key', lm.line_key) || app.price_margin(v.id, mp.country, mp.min_qty, mp.amount_minor) as x
    from public.market_prices mp join public.variants v on v.id = mp.variant_id join public.markets m on m.country = mp.country
    left join public.cost_line_map lm on lm.variant_id = v.id
    where mp.state <> 'retired' and (p_country is null or mp.country = upper(p_country)) and (p_tier is null or mp.tier = p_tier) and (p_state is null or mp.state = p_state)
    order by v.sku, mp.country, mp.min_qty limit least(greatest(p_limit, 1), 1000) offset greatest(p_offset, 0)) t
  where not p_only_issues or (x -> 'flags') ?| array['loss', 'low_margin'];
  return out;
end $$;

create function public.admin_qty_rule_save(p jsonb) returns uuid language plpgsql security definer set search_path = '' as $$
declare rid uuid := nullif(p ->> 'id', '')::uuid; cid char(2) := nullif(upper(p ->> 'country'), ''); pid uuid;
begin
  perform app.require(app.is_admin());
  if nullif(p ->> 'product_code', '') is not null then
    select id into pid from public.products where code = p ->> 'product_code';
    if pid is null then raise exception 'unknown_item'; end if;
  end if;
  if rid is null then
    insert into public.qty_discount_rules (country, product_id, min_qty, max_qty, percent)
      values (cid, pid, (p ->> 'min_qty')::int, nullif(p ->> 'max_qty', '')::int, (p ->> 'percent')::numeric) returning id into rid;
  else
    update public.qty_discount_rules set country = cid, product_id = pid, min_qty = (p ->> 'min_qty')::int, max_qty = nullif(p ->> 'max_qty', '')::int,
      percent = (p ->> 'percent')::numeric where id = rid and state = 'draft';
    if not found then raise exception 'no_draft_rule'; end if;
  end if;
  return rid;
end $$;
-- Prices in the rule's scope that would fall below the margin threshold once the discount is taken off.
create function app.qty_rule_issues(p_rule uuid) returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('sku', v.sku, 'country', mp.country, 'margin', app.price_margin(v.id, mp.country, r.min_qty, round(mp.amount_minor * (100 - r.percent) / 100.0)::bigint))), '[]')
  from public.qty_discount_rules r join public.market_prices mp on mp.tier = 'retail' and mp.min_qty = 1 and mp.state in ('draft', 'approved')
    and (r.country is null or r.country = mp.country)
  join public.variants v on v.id = mp.variant_id and (r.product_id is null or r.product_id = v.product_id)
  where r.id = p_rule
    and (app.price_margin(v.id, mp.country, r.min_qty, round(mp.amount_minor * (100 - r.percent) / 100.0)::bigint) -> 'flags') ?| array['loss', 'low_margin']
$$;
create function public.admin_qty_rule_approve(p_id uuid, p_override_reason text default null) returns void
language plpgsql security definer set search_path = '' as $$
declare issues jsonb;
begin
  perform app.require(app.is_owner());
  perform 1 from public.qty_discount_rules where id = p_id and state = 'draft' for update;
  if not found then raise exception 'no_draft_rule'; end if;
  issues := app.qty_rule_issues(p_id);
  if jsonb_array_length(issues) > 0 then
    if length(btrim(coalesce(p_override_reason, ''))) < 10 then raise exception 'below_margin_threshold'; end if;
    insert into public.audit_events (actor, action, entity, detail) values (auth.uid(), 'discount_rule_approved_below_margin', 'qty_discount_rules',
      jsonb_build_object('rule', p_id, 'reason', left(p_override_reason, 300), 'prices_affected', jsonb_array_length(issues)));
  end if;
  update public.qty_discount_rules set state = 'approved', approved_by = auth.uid(), approved_at = now(),
    override_reason = case when jsonb_array_length(issues) > 0 then left(p_override_reason, 300) end where id = p_id;
end $$;
create function public.admin_qty_rule_retire(p_id uuid) returns void language plpgsql security definer set search_path = '' as $$
begin
  perform app.require(app.is_owner());
  update public.qty_discount_rules set state = 'retired' where id = p_id and state in ('draft', 'approved');
  if not found then raise exception 'no_draft_rule'; end if;
end $$;
create function public.admin_qty_rule_list(p_check boolean default false) returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  perform app.require(app.is_admin());
  return coalesce((select jsonb_agg(jsonb_build_object('id', r.id, 'country', r.country, 'product_code', pr.code, 'min_qty', r.min_qty, 'max_qty', r.max_qty,
    'percent', r.percent, 'state', r.state, 'margin_issues', case when p_check and app.is_owner() and r.state <> 'retired' then jsonb_array_length(app.qty_rule_issues(r.id)) end)
    order by r.state, r.country nulls first, pr.code nulls first, r.min_qty)
    from public.qty_discount_rules r left join public.products pr on pr.id = r.product_id where r.state <> 'retired'), '[]');
end $$;
-- Public: only approved retail rules (these are public by design). No costs, no trade tiers.
create function public.storefront_qty_discounts(p_country text) returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('product_code', pr.code, 'min_qty', r.min_qty, 'max_qty', r.max_qty, 'percent', r.percent) order by pr.code nulls first, r.min_qty), '[]')
  from public.qty_discount_rules r left join public.products pr on pr.id = r.product_id
  where r.state = 'approved' and (r.country is null or r.country = upper(p_country))
$$;

-- Stock the owner has actually counted as zero is different from stock nobody has counted.
create function public.admin_confirm_zero_stock(p_variant uuid, p_location uuid) returns void language plpgsql security definer set search_path = '' as $$
begin
  if not (app.mfa() and app.has_role('owner', 'admin', 'staff_orders')) then raise exception 'not_authorised'; end if;
  insert into public.inventory_balances (variant_id, location_id) values (p_variant, p_location) on conflict do nothing;
  insert into public.audit_events (actor, action, entity, detail) values (auth.uid(), 'stock_confirmed_zero', 'inventory_balances', jsonb_build_object('variant', p_variant, 'location', p_location));
end $$;

revoke execute on function public.admin_pricing_config_get(), public.admin_pricing_config_save(jsonb), public.admin_cost_map_save(jsonb), public.admin_cost_map_list(),
  public.admin_margin_report(text, text, text, boolean, int, int), public.admin_qty_rule_save(jsonb), public.admin_qty_rule_approve(uuid, text), public.admin_qty_rule_retire(uuid),
  public.admin_qty_rule_list(boolean), public.admin_confirm_zero_stock(uuid, uuid), public.storefront_qty_discounts(text) from public, anon;
grant execute on function public.admin_pricing_config_get(), public.admin_pricing_config_save(jsonb), public.admin_cost_map_save(jsonb), public.admin_cost_map_list(),
  public.admin_margin_report(text, text, text, boolean, int, int), public.admin_qty_rule_save(jsonb), public.admin_qty_rule_approve(uuid, text), public.admin_qty_rule_retire(uuid),
  public.admin_qty_rule_list(boolean), public.admin_confirm_zero_stock(uuid, uuid) to authenticated;
grant execute on function public.storefront_qty_discounts(text) to anon, authenticated, service_role;

-- 5. Checkout: one discount at a time, decided in the database.
create or replace function public.create_order(p jsonb) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  k text := p ->> 'idempotency_key'; ctry text := upper(coalesce(p ->> 'country', ''));
  h text; existing public.orders; m public.markets; it jsonb; v record; price record; qty int; loc uuid; res uuid;
  lines jsonb := '[]'; sub bigint := 0; disc bigint := 0; promo text := nullif(upper(btrim(coalesce(p ->> 'discount_code', ''))), '');
  pct smallint; qpct numeric; qd bigint := 0; pc bigint; pol text; basis text; pid uuid; oid uuid; any_pre boolean := false; is_pre boolean; s jsonb := p -> 'shipping';
begin
  if k is null or length(k) not between 16 and 100 then raise exception 'bad_idempotency_key'; end if;
  if coalesce(p ->> 'access_token_hash', '') !~ '^[a-f0-9]{64}$' then raise exception 'bad_request'; end if;
  perform pg_advisory_xact_lock(hashtextextended(k, 0));
  h := md5((p - 'access_token_hash')::text);
  select * into existing from public.orders where idempotency_key = k;
  if found then
    if existing.request_hash <> h then raise exception 'idempotency_conflict'; end if;
    return app.order_summary(existing.id) || '{"replayed": true}';
  end if;

  if coalesce(p ->> 'email', '') !~ '^[^@\s]{1,100}@[^@\s]{1,100}\.[^@\s]{2,30}$' then raise exception 'bad_email'; end if;
  if length(btrim(coalesce(p ->> 'full_name', ''))) not between 2 and 200
     or length(btrim(coalesce(s ->> 'line1', ''))) not between 2 and 200
     or length(btrim(coalesce(s ->> 'city', ''))) not between 1 and 120
     or length(coalesce(s ->> 'postcode', '')) > 20 or length(coalesce(s ->> 'line2', '')) > 200 then raise exception 'bad_address'; end if;
  select * into m from public.markets where country = ctry and supported;
  if not found then raise exception 'country_not_supported'; end if;
  if jsonb_typeof(p -> 'items') <> 'array' or jsonb_array_length(p -> 'items') not between 1 and 30 then raise exception 'bad_items'; end if;
  if (select count(distinct e ->> 'sku') from jsonb_array_elements(p -> 'items') e) <> jsonb_array_length(p -> 'items') then raise exception 'duplicate_sku'; end if;

  -- Fixed order of locking prevents two baskets deadlocking each other.
  for it in select value from jsonb_array_elements(p -> 'items') order by value ->> 'sku' loop
    if coalesce(it ->> 'quantity', '') !~ '^\d{1,2}$' then raise exception 'bad_quantity'; end if;
    qty := (it ->> 'quantity')::int;
    if qty not between 1 and 10 then raise exception 'bad_quantity'; end if;
    select x.id, x.product_id, x.sku, x.option_label, x.steel_code, x.preorder_enabled, x.preorder_working_days, pr.title into v
      from public.variants x join public.products pr on pr.id = x.product_id
      where x.sku = it ->> 'sku' and x.status = 'active' and pr.status = 'published';
    if not found then raise exception 'unknown_item'; end if;
    if it ? 'option_label' and it ->> 'option_label' <> v.option_label then raise exception 'option_mismatch'; end if;
    select * into price from public.resolve_price(v.id, ctry, qty, null);
    if price.price_id is null then raise exception 'not_for_sale_in_country'; end if;

    select b.location_id into loc from public.inventory_balances b
      where b.variant_id = v.id and b.on_hand - b.reserved >= qty order by b.on_hand - b.reserved desc limit 1;
    res := null; is_pre := false;
    if loc is not null then
      res := public.reserve_stock(v.id, loc, qty, interval '30 minutes', k || ':' || v.sku);
    elsif v.preorder_enabled then
      is_pre := true; any_pre := true;
    else
      raise exception 'insufficient_stock';
    end if;
    sub := sub + price.amount_minor * qty;
    qd := qd + round(price.amount_minor * qty * app.qty_discount_pct(v.product_id, ctry, qty) / 100.0);
    lines := lines || jsonb_build_object('variant_id', v.id, 'sku', v.sku, 'title', v.title, 'option_label', v.option_label, 'steel_code', v.steel_code,
      'quantity', qty, 'unit_minor', price.amount_minor, 'price_id', price.price_id, 'preorder', is_pre,
      'days', case when is_pre then v.preorder_working_days end, 'reservation_id', res);
  end loop;

  -- One discount only: the better of the quantity discount and the code (or the code is refused, by the owner's setting).
  select discount_stacking into pol from public.pricing_settings;
  if promo is not null then
    select percent into pct from public.discount_codes d where d.code = promo and d.active
      and (d.country is null or d.country = ctry) and d.valid_from <= now() and (d.valid_to is null or d.valid_to > now());
    if pct is null then raise exception 'bad_discount_code'; end if;
    pc := round(sub * pct / 100.0);
    if qd > 0 and pol = 'refuse_code' then raise exception 'discount_not_combinable'; end if;
    if pc >= qd then disc := pc; basis := 'code'; else disc := qd; basis := 'quantity'; end if;
  elsif qd > 0 then
    disc := qd; basis := 'quantity';
  end if;

  insert into public.orders (email, full_name, phone, ship_to, country, currency, currency_exponent, subtotal_minor, discount_minor, total_minor,
                             discount_code, idempotency_key, request_hash, access_token_hash, has_preorder, discount_basis)
  values (lower(p ->> 'email'), btrim(p ->> 'full_name'), nullif(left(p ->> 'phone', 40), ''),
          jsonb_build_object('line1', s ->> 'line1', 'line2', s ->> 'line2', 'city', s ->> 'city', 'region', left(s ->> 'region', 120), 'postcode', s ->> 'postcode'),
          ctry, m.currency, m.currency_exponent, sub, disc, sub - disc, promo, k, h, p ->> 'access_token_hash', any_pre, basis)
  returning id into oid;
  insert into public.order_items (order_id, variant_id, sku, title, option_label, steel_code, quantity, unit_minor, line_minor, price_id, preorder, preorder_working_days, reservation_id)
    select oid, (l ->> 'variant_id')::uuid, l ->> 'sku', l ->> 'title', l ->> 'option_label', l ->> 'steel_code', (l ->> 'quantity')::int,
           (l ->> 'unit_minor')::bigint, (l ->> 'unit_minor')::bigint * (l ->> 'quantity')::int, (l ->> 'price_id')::uuid,
           (l ->> 'preorder')::boolean, (l ->> 'days')::smallint, (l ->> 'reservation_id')::uuid
    from jsonb_array_elements(lines) l;
  return app.order_summary(oid) || '{"replayed": false}';
end $$;

-- 6. Storefront availability: stock nobody has counted is 'unconfirmed', never 'in stock' or ready to dispatch.
create or replace function public.storefront_catalogue(p_country text, p_codes text[] default null) returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object(
      'code', p.code, 'title', p.title, 'series', p.series, 'description', p.description, 'url', p.legacy_url,
      'image', (select m.path from public.product_media m where m.product_id = p.id order by m.position limit 1),
      'countries', coalesce((select jsonb_agg(distinct mp.country) from public.market_prices mp
          join public.markets mk on mk.country = mp.country and mk.supported
          join public.variants vv on vv.id = mp.variant_id and vv.product_id = p.id and vv.status = 'active'
          where mp.state = 'approved' and mp.tier = 'retail' and mp.valid_from <= now() and (mp.valid_to is null or mp.valid_to > now())), '[]'),
      'variants', coalesce((select jsonb_agg(jsonb_build_object('sku', v.sku, 'option_label', v.option_label,
            'price', case when r.price_id is not null then jsonb_build_object('amount_minor', r.amount_minor, 'currency', r.currency, 'exponent', r.currency_exponent) end,
            'availability', case
                when r.price_id is null then 'enquire'
                when exists (select 1 from public.inventory_balances b where b.variant_id = v.id and b.on_hand > b.reserved) then 'in_stock'
                when v.preorder_enabled then 'preorder'
                when exists (select 1 from public.inventory_balances b where b.variant_id = v.id) then 'out_of_stock'
                else 'unconfirmed' end,
            'preorder_working_days', case when v.preorder_enabled then v.preorder_working_days end) order by v.sku)
          from public.variants v left join lateral public.resolve_price(v.id, p_country, 1, null) r on true
          where v.product_id = p.id and v.status = 'active'), '[]')
    ) order by p.code), '[]')
  from public.products p
  where p.status = 'published' and (p_codes is null or p.code = any (p_codes[1:100]))
$$;
grant execute on function public.storefront_markets() to anon, authenticated, service_role;
