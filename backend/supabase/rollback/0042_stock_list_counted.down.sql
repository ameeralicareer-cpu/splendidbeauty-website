-- Rollback for 0042: restores the 0005 definition (same signature, no counted or low_stock_at fields). No data changes.
create or replace function public.admin_list_stock(p_location uuid, p_search text default '', p_limit int default 50, p_offset int default 0)
returns jsonb language plpgsql stable set search_path = '' as $$
declare q text := '%' || replace(replace(coalesce(p_search, ''), '%', ''), '_', '\_') || '%';
begin
  perform app.require(app.can_see_stock());
  return (with m as (select v.id as variant_id, v.sku, v.option_label, p.title, v.preorder_enabled, v.preorder_working_days,
                       coalesce(b.on_hand, 0) as on_hand, coalesce(b.reserved, 0) as reserved
                     from public.variants v join public.products p on p.id = v.product_id
                     left join public.inventory_balances b on b.variant_id = v.id and b.location_id = p_location
                     where v.sku ilike q or p.title ilike q)
    select jsonb_build_object('total', (select count(*) from m), 'items', coalesce((select jsonb_agg(to_jsonb(x)) from
      (select * from m order by sku limit least(greatest(p_limit, 1), 200) offset greatest(p_offset, 0)) x), '[]')));
end $$;
