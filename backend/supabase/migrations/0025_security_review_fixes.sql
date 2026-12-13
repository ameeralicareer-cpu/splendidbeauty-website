-- 0025: findings of the line-by-line security review. admin_replacement_advance looked up and LOCKED a row before checking who was asking,
-- so any signed-in customer could probe whether a replacement id exists and hold a row lock. The check now comes first. Behaviour for staff is unchanged.
create or replace function public.admin_replacement_advance(p_id uuid, p_state text, p_location uuid default null, p_carrier text default null, p_tracking text default null) returns void language plpgsql security definer set search_path = '' as $$
declare r public.replacement_orders;
begin
  perform app.require(app.is_staff() or app.can_sell()); -- before any lookup or row lock, so a customer session cannot probe or lock replacement rows
  select * into r from public.replacement_orders where id = p_id for update;
  if not found then raise exception 'unknown_item'; end if;
  if p_state = 'approved' and r.state = 'requested' then perform app.require(app.is_owner()); perform app.require_fresh();
    update public.replacement_orders set state = 'approved', approved_by = auth.uid() where id = p_id;
  elsif p_state = 'dispatched' and r.state = 'approved' then perform app.require(app.can_see_orders());
    if p_location is null then raise exception 'bad_request'; end if;
    perform public.adjust_stock(r.variant_id, p_location, -r.quantity, 'correction', 'replacement:' || p_id);
    update public.replacement_orders set state = 'dispatched', dispatched_at = now(), carrier = left(p_carrier, 80), tracking_number = left(p_tracking, 120) where id = p_id;
  elsif p_state = 'cancelled' and r.state in ('requested', 'approved') then perform app.require(app.can_sell());
    update public.replacement_orders set state = 'cancelled' where id = p_id;
  else raise exception 'bad_transition'; end if;
  insert into public.audit_events (actor, action, entity, detail) values (auth.uid(), 'replacement_' || p_state, 'replacement_orders', jsonb_build_object('id', p_id));
end $$;
