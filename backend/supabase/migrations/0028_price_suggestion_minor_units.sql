-- 0028: the suggested-price rounding ("end in .99") used a fixed 100; it now follows the currency's minor units.
-- Two-decimal currencies behave exactly as before; zero-decimal currencies round up to a whole unit. Advisory only; no price is changed.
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
  if denom > 0 then suggested := case when ex = 0 then ceil((cost + dl + coalesce(fee.fixed_minor, 0)) / denom)::bigint
      else ceil((cost + dl + coalesce(fee.fixed_minor, 0)) / denom / power(10, ex))::bigint * power(10, ex)::bigint - 1 end; end if;
  return jsonb_build_object('assessable', true, 'cost_minor', cost, 'delivery_minor', dl, 'fee_minor', fee_minor, 'profit_minor', profit,
    'margin_percent', margin, 'suggested_minor', suggested, 'flags', to_jsonb(flags));
end $$;
