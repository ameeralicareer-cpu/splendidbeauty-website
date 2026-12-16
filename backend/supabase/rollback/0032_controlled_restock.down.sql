-- Rollback for 0032. Restores the 0004 adjust_stock and removes the restock workflow.
-- Stock already restored stays in stock_movements (append only) and in on_hand; only the workflow and its register go.
create or replace function public.adjust_stock(p_variant uuid, p_location uuid, p_delta int, p_reason text, p_reference text)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not (app.mfa() and app.has_role('owner', 'admin', 'staff_orders')) then raise exception 'not_authorised'; end if;
  if p_reason = 'sale' then raise exception 'sales are recorded by checkout only'; end if;
  insert into public.inventory_balances (variant_id, location_id) values (p_variant, p_location) on conflict do nothing;
  insert into public.stock_movements (variant_id, location_id, delta, reason, reference)
    values (p_variant, p_location, p_delta, p_reason, p_reference);
  update public.inventory_balances set on_hand = on_hand + p_delta, updated_at = now()
    where variant_id = p_variant and location_id = p_location;
end $$;
drop function public.admin_restock_order_item(uuid, bigint, int, text, text, text, uuid);
drop function public.admin_restock_list(uuid);
drop table public.stock_restorations;
