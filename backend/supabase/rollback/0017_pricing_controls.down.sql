-- Rolls back 0017. Restores the 0006 checkout and 0008 catalogue functions and the one-argument approve_price.
-- Run only after restoring those function bodies from migrations 0006 and 0008 (create or replace). Data in the dropped tables is lost.
drop function if exists public.storefront_qty_discounts(text), public.admin_confirm_zero_stock(uuid, uuid), public.admin_qty_rule_list(boolean),
  public.admin_qty_rule_retire(uuid), public.admin_qty_rule_approve(uuid, text), public.admin_qty_rule_save(jsonb), public.admin_margin_report(text, text, text, boolean, int, int),
  public.admin_cost_map_list(), public.admin_cost_map_save(jsonb), public.admin_pricing_config_save(jsonb), public.admin_pricing_config_get();
drop function if exists public.approve_price(uuid, text);
create function public.approve_price(p_price uuid) returns void language plpgsql security definer set search_path = '' as $$
declare p public.market_prices;
begin
  if not app.is_owner() then raise exception 'not_authorised'; end if;
  select * into p from public.market_prices where id = p_price and state = 'draft' for update;
  if not found then raise exception 'no_draft_price'; end if;
  update public.market_prices set state = case when valid_from >= p.valid_from then 'retired' else state end,
      valid_to = case when valid_from >= p.valid_from then valid_to else p.valid_from end
    where state = 'approved' and variant_id = p.variant_id and country = p.country and tier = p.tier and min_qty = p.min_qty and coalesce(valid_to, 'infinity') > p.valid_from;
  update public.market_prices set state = 'approved', approved_by = auth.uid(), approved_at = now() where id = p_price;
end $$;
revoke execute on function public.approve_price(uuid) from public, anon;
grant execute on function public.approve_price(uuid) to authenticated;
drop function if exists app.qty_rule_issues(uuid), app.price_margin(uuid, text, int, bigint), app.qty_discount_pct(uuid, text, int);
drop table if exists public.qty_discount_rules, public.cost_line_map, public.cost_country_market, public.delivery_cost, public.fx_rates, public.payment_fees, public.pricing_settings;
alter table public.orders drop column if exists discount_basis;
