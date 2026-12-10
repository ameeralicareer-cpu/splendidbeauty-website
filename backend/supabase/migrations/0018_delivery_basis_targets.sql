-- 0018: delivery cost basis (per order, per parcel or per item) and destination-specific profit targets.
-- The delivery cost is never assumed to apply to every instrument: until the owner sets and confirms the basis, margins are
-- calculated on the dearest reading and flagged as unconfirmed. No commercial figures are stored in this file.
alter table public.delivery_cost
  add column basis text check (basis in ('per_order', 'per_parcel', 'per_item')),
  add column items_per_parcel int check (items_per_parcel is null or items_per_parcel >= 1),
  add column confirmed boolean not null default false;
create table public.pricing_targets (
  country char(2) primary key references public.markets (country),
  min_margin_percent numeric(5,2) not null check (min_margin_percent between 0 and 90)
);
alter table public.pricing_targets enable row level security;
revoke all on public.pricing_targets from public, anon, authenticated, service_role;

create or replace function app.price_margin(p_variant uuid, p_country text, p_min_qty int, p_amount bigint) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  cur char(3); ex smallint; dc record; q int := greatest(p_min_qty, 1); target numeric; lm record; mk text; cr record; fx numeric; dl int; fee record; st record;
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


create or replace function public.admin_pricing_config_get() returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  perform app.require(app.is_owner());
  return jsonb_build_object('settings', (select to_jsonb(s) - 'id' from public.pricing_settings s),
    'fees', coalesce((select jsonb_agg(to_jsonb(f) order by currency) from public.payment_fees f), '[]'),
    'fx', coalesce((select jsonb_agg(to_jsonb(f) order by currency) from public.fx_rates f), '[]'),
    'delivery', coalesce((select jsonb_agg(to_jsonb(d) order by country) from public.delivery_cost d), '[]'),
    'targets', coalesce((select jsonb_agg(to_jsonb(t) order by country) from public.pricing_targets t), '[]'),
    'markets', coalesce((select jsonb_agg(to_jsonb(c) order by country) from public.cost_country_market c), '[]'));
end $$;

create or replace function public.admin_pricing_config_save(p jsonb) returns void language plpgsql security definer set search_path = '' as $$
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
    insert into public.delivery_cost (country, amount_minor, basis, items_per_parcel, confirmed, source)
    values (upper(r ->> 'country'), (r ->> 'amount_minor')::int, nullif(r ->> 'basis', ''), nullif(r ->> 'items_per_parcel', '')::int,
            coalesce((r ->> 'confirmed')::boolean, false), left(r ->> 'source', 200))
    on conflict (country) do update set amount_minor = excluded.amount_minor, basis = excluded.basis, items_per_parcel = excluded.items_per_parcel,
      confirmed = excluded.confirmed, source = excluded.source;
  end loop;
  for r in select * from jsonb_array_elements(coalesce(p -> 'targets', '[]')) loop
    if nullif(r ->> 'min_margin_percent', '') is null then delete from public.pricing_targets where country = upper(r ->> 'country');
    else insert into public.pricing_targets (country, min_margin_percent) values (upper(r ->> 'country'), (r ->> 'min_margin_percent')::numeric)
      on conflict (country) do update set min_margin_percent = excluded.min_margin_percent; end if;
  end loop;
  for r in select * from jsonb_array_elements(coalesce(p -> 'markets', '[]')) loop
    insert into public.cost_country_market (country, market) values (upper(r ->> 'country'), upper(r ->> 'market'))
    on conflict (country) do update set market = excluded.market;
  end loop;
  insert into public.audit_events (actor, action, entity, detail) values (auth.uid(), 'pricing_config_saved', 'pricing_settings', '{}');
end $$;


