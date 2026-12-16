-- 0032: controlled stock restoration after cancellation or an inspected return.
-- NOT APPLIED to staging or production. Prepared locally; needs separate owner approval.
--
-- Owner-approved design (16 Dec 2026):
--  * Refunds (partial or full) never restock automatically; nothing in this file is called by the refund path.
--  * A cancellation before dispatch may restore stock, through this controlled function only.
--  * A returned product is restocked only after the case has an inspection record, and only if marked saleable.
--  * A damaged return is recorded but never enters saleable inventory.
--  * The same unit can never be restored twice: restorations per order line are capped at the quantity sold,
--    and the order row is locked while the check and the write happen.
-- Owner or admin only, with a fresh second-factor sign-in, a written reason, and full audit history.

create table public.stock_restorations (
  id bigint generated always as identity primary key,
  order_id uuid not null references public.orders (id),
  order_item_id bigint not null references public.order_items (id),
  variant_id uuid not null references public.variants (id),
  location_id uuid not null references public.stock_locations (id),
  kind text not null check (kind in ('cancel_before_dispatch', 'return_inspected')),
  outcome text not null check (outcome in ('saleable', 'damaged')),
  quantity int not null check (quantity > 0),
  case_id uuid references public.service_cases (id),
  reason text not null check (length(reason) between 10 and 300),
  created_by uuid default auth.uid(),
  created_at timestamptz not null default now(),
  check ((kind = 'return_inspected') = (case_id is not null)),
  check (kind = 'return_inspected' or outcome = 'saleable')
);
create index on public.stock_restorations (order_item_id);
create trigger restorations_append_only before update or delete on public.stock_restorations for each row execute function app.append_only();
create trigger audit_restorations after insert on public.stock_restorations for each row execute function app.audit();
alter table public.stock_restorations enable row level security;
revoke all on public.stock_restorations from public, anon, authenticated, service_role;
grant select on public.stock_restorations to authenticated;
create policy stock_restorations_read on public.stock_restorations for select to authenticated using (app.can_see_orders());

create function public.admin_restock_order_item(p_order uuid, p_item bigint, p_qty int, p_kind text, p_outcome text, p_reason text, p_case uuid default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare o public.orders; it public.order_items; r public.reservations; c public.service_cases; done int; rid bigint;
begin
  if not (app.mfa() and app.has_role('owner', 'admin')) then raise exception 'not_authorised'; end if;
  perform app.require_fresh();
  if p_kind not in ('cancel_before_dispatch', 'return_inspected') or p_outcome not in ('saleable', 'damaged')
     or p_qty is null or p_qty < 1 or p_reason is null or length(trim(p_reason)) < 10 or length(p_reason) > 300 then raise exception 'bad_request'; end if;
  select * into o from public.orders where id = p_order for update;
  if not found then raise exception 'not_found'; end if;
  if o.status not in ('paid', 'refunded') then raise exception 'order_not_paid'; end if;
  select * into it from public.order_items where id = p_item and order_id = p_order;
  if not found then raise exception 'not_found'; end if;
  select * into r from public.reservations where id = it.reservation_id and state = 'committed';
  if not found then raise exception 'not_sold'; end if;

  if p_kind = 'cancel_before_dispatch' then
    if p_outcome <> 'saleable' or p_case is not null then raise exception 'bad_request'; end if;
    if o.fulfilled_at is not null or o.carrier is not null or o.tracking_number is not null
       or exists (select 1 from public.shipments where order_id = p_order) then raise exception 'already_dispatched'; end if;
  else
    if p_case is null then raise exception 'case_required'; end if;
    select * into c from public.service_cases where id = p_case and order_id = p_order and kind = 'return';
    if not found then raise exception 'case_mismatch'; end if;
    if c.status not in ('inspected', 'refund_approved', 'replacement_approved', 'refund_recorded', 'replacement_sent', 'closed')
       or not exists (select 1 from public.case_events where case_id = c.id and type = 'inspection') then raise exception 'inspection_required'; end if;
  end if;

  select coalesce(sum(quantity), 0) into done from public.stock_restorations where order_item_id = p_item;
  if done + p_qty > it.quantity then raise exception 'exceeds_quantity_sold'; end if;

  insert into public.stock_restorations (order_id, order_item_id, variant_id, location_id, kind, outcome, quantity, case_id, reason)
    values (p_order, p_item, it.variant_id, r.location_id, p_kind, p_outcome, p_qty, p_case, trim(p_reason)) returning id into rid;
  if p_outcome = 'saleable' then
    insert into public.stock_movements (variant_id, location_id, delta, reason, reference)
      values (it.variant_id, r.location_id, p_qty, 'return', 'restore:' || rid);
    update public.inventory_balances set on_hand = on_hand + p_qty, updated_at = now()
      where variant_id = it.variant_id and location_id = r.location_id;
  end if;
  return jsonb_build_object('restoration', rid, 'outcome', p_outcome, 'quantity', p_qty, 'remaining_restorable', it.quantity - done - p_qty);
end $$;

create function public.admin_restock_list(p_order uuid) returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  perform app.require(app.can_see_orders());
  return coalesce((select jsonb_agg(to_jsonb(x) order by x.id) from (
    select id, order_item_id, kind, outcome, quantity, case_id, reason, created_at from public.stock_restorations where order_id = p_order) x), '[]'::jsonb);
end $$;
revoke all on function public.admin_restock_order_item(uuid, bigint, int, text, text, text, uuid), public.admin_restock_list(uuid) from public, anon;
grant execute on function public.admin_restock_order_item(uuid, bigint, int, text, text, text, uuid), public.admin_restock_list(uuid) to authenticated;

-- The generic stock adjustment can no longer record a return: that must go through the controlled function above.
create or replace function public.adjust_stock(p_variant uuid, p_location uuid, p_delta int, p_reason text, p_reference text)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not (app.mfa() and app.has_role('owner', 'admin', 'staff_orders')) then raise exception 'not_authorised'; end if;
  if p_reason = 'sale' then raise exception 'sales are recorded by checkout only'; end if;
  if p_reason = 'return' then raise exception 'use_restock_workflow'; end if;
  insert into public.inventory_balances (variant_id, location_id) values (p_variant, p_location) on conflict do nothing;
  insert into public.stock_movements (variant_id, location_id, delta, reason, reference)
    values (p_variant, p_location, p_delta, p_reason, p_reference);
  update public.inventory_balances set on_hand = on_hand + p_delta, updated_at = now()
    where variant_id = p_variant and location_id = p_location;
end $$;
