-- 0041: revoke the signed tracking links of ONE order, without touching any other order or any checkout token.
-- Each order gets a counter, tracking_epoch (starts at 0). Signed email-link tokens from now on carry the counter in their signature (v2 tokens).
-- Revoking raises the counter, so every older link for that order stops working at once. Other orders are unaffected. The checkout token is a different
-- proof (its SHA-256 is stored in access_token_hash) and is NOT affected by this counter: see the limitation in PREVIEW-04-HANDOVER.md.
-- Existing v1 links (issued before this migration, no counter) keep working while the counter is 0 and stop working the first time it is raised.
-- Staff action: owner, admin or staff_orders with a completed second factor completed in the last 15 minutes; a written reason is required; the change is recorded in audit_events.
-- No data is removed. NOT APPLIED to staging or production. Needs separate owner approval.
alter table public.orders add column tracking_epoch integer not null default 0 check (tracking_epoch between 0 and 999999999); -- the largest counter a link can carry (9 digits); the staff action refuses to go past it

-- For the server only: the counter for one order number, or null when there is no such order.
create function public.order_tracking_epoch(p_number text) returns integer
language sql stable security definer set search_path = '' as $$
  select tracking_epoch from public.orders where number = upper(btrim(p_number));
$$;
revoke execute on function public.order_tracking_epoch(text) from public, anon, authenticated;
grant execute on function public.order_tracking_epoch(text) to service_role;

-- For the server only: the order, but only if the link's counter is still the order's counter. Read in one snapshot, so a revocation that lands at the same moment wins.
create function public.track_order_by_link(p_number text, p_epoch integer) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare e integer;
begin
  select tracking_epoch into e from public.orders where number = upper(btrim(p_number));
  if e is null or p_epoch is null or e <> p_epoch then return null; end if;
  return public.track_order_details(p_number, null, true);
end $$;
revoke execute on function public.track_order_by_link(text, integer) from public, anon, authenticated;
grant execute on function public.track_order_by_link(text, integer) to service_role;

create function public.admin_revoke_tracking_links(p_order uuid, p_reason text) returns integer
language plpgsql security definer set search_path = '' as $$
declare cur integer; n integer; num text;
begin
  perform app.require(app.can_see_orders());
  perform app.require_fresh();
  if p_reason is null or char_length(btrim(p_reason)) < 5 then raise exception 'reason_required'; end if;
  select tracking_epoch, number into cur, num from public.orders where id = p_order for update;
  if cur is null then raise exception 'not_found'; end if;
  if cur >= 999999999 then raise exception 'revocation_limit'; end if;
  n := cur + 1;
  update public.orders set tracking_epoch = n where id = p_order;
  insert into public.audit_events (actor, action, entity, entity_id, detail)
  values (auth.uid(), 'tracking_links_revoked', 'orders', p_order::text, jsonb_build_object('order_number', num, 'new_epoch', n, 'reason', left(btrim(p_reason), 500)));
  return n;
end $$;
revoke execute on function public.admin_revoke_tracking_links(uuid, text) from public, anon;
grant execute on function public.admin_revoke_tracking_links(uuid, text) to authenticated;
