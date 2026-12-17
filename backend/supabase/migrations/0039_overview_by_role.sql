-- 0039: least privilege for the admin overview. It runs as its owner since 0036 (for speed), so it now decides itself what each role may see.
--   Catalogue staff: product, published and variant counts and steel grades to review. No stock, price or market figures.
--   Order staff: stock figures only (genuine and sandbox). No catalogue, price or market figures.
--   Owner and admin: everything, as before.
-- Same security setting as 0036 (definer, empty search_path, staff check first). Execute rights are not changed. No data is changed.
-- NOT APPLIED to staging or production. Needs separate owner approval.
create or replace function public.admin_overview() returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare r jsonb := '{}'::jsonb;
begin
  perform app.require(app.is_staff());
  if app.can_edit_catalogue() then
    r := r || jsonb_build_object(
      'products', (select count(*) from public.products),
      'published', (select count(*) from public.products where status = 'published'),
      'variants', (select count(*) from public.variants),
      'steel_to_review', (select count(*) from public.variants where steel_review_note is not null and steel_code is null));
  end if;
  if app.is_admin() then
    r := r || jsonb_build_object(
      'draft_prices', (select count(*) from public.market_prices where state = 'draft'),
      'markets_on', (select count(*) from public.markets where supported));
  end if;
  if app.can_see_stock() then
    r := r || jsonb_build_object(
      'units_on_hand', (select coalesce(sum(b.on_hand), 0) from public.inventory_balances b join public.variants v on v.id = b.variant_id where not app.is_test_sku(v.sku)),
      'test_units_on_hand', (select coalesce(sum(b.on_hand), 0) from public.inventory_balances b join public.variants v on v.id = b.variant_id where app.is_test_sku(v.sku)));
  end if;
  return r;
end $$;
