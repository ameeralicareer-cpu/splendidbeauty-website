-- Rollback for 0039: every staff role sees all overview figures again (the state after 0037).
create or replace function public.admin_overview() returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  perform app.require(app.is_staff());
  return jsonb_build_object(
    'products', (select count(*) from public.products),
    'published', (select count(*) from public.products where status = 'published'),
    'variants', (select count(*) from public.variants),
    'steel_to_review', (select count(*) from public.variants where steel_review_note is not null and steel_code is null),
    'draft_prices', (select count(*) from public.market_prices where state = 'draft'),
    'markets_on', (select count(*) from public.markets where supported),
    'units_on_hand', (select coalesce(sum(b.on_hand), 0) from public.inventory_balances b join public.variants v on v.id = b.variant_id where not app.is_test_sku(v.sku)),
    'test_units_on_hand', (select coalesce(sum(b.on_hand), 0) from public.inventory_balances b join public.variants v on v.id = b.variant_id where app.is_test_sku(v.sku)));
end $$;
