-- 0040: guest order tracking page. One server-only function returns what a guest may see about one order:
-- order number, order status, dates, item titles and quantities, and shipments with carrier, tracking number and the delivery notes staff have recorded.
-- It never returns a name, email, address, phone, price, discount or payment detail.
-- The caller proves access in one of two ways: the secret token given at checkout (p_token_hash = its SHA-256), or, after the server has itself checked
-- a signed link from a confirmation or dispatch email, p_verified = true. Only the server role may call it, so a browser cannot pass p_verified.
-- The older public.track_order is left in place. No data is changed.
-- NOT APPLIED to staging or production. Needs separate owner approval.
create function public.track_order_details(p_number text, p_token_hash text default null, p_verified boolean default false) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare o public.orders;
begin
  select * into o from public.orders where number = upper(btrim(p_number));
  if not found then return null; end if;
  if not coalesce(p_verified, false) and (p_token_hash is null or p_token_hash is distinct from o.access_token_hash) then return null; end if;
  return jsonb_build_object('number', o.number, 'status', o.status, 'created_at', o.created_at, 'paid_at', o.paid_at, 'fulfilled_at', o.fulfilled_at,
    'has_preorder', o.has_preorder,
    'items', coalesce((select jsonb_agg(jsonb_build_object('title', i.title, 'option', i.option_label, 'quantity', i.quantity, 'preorder', i.preorder) order by i.id)
                       from public.order_items i where i.order_id = o.id), '[]'),
    'shipments', coalesce((select jsonb_agg(jsonb_build_object('carrier', s.carrier, 'tracking_number', s.tracking_number, 'shipped_at', s.shipped_at,
        'items', (select coalesce(jsonb_agg(jsonb_build_object('title', oi.title, 'quantity', si.quantity)), '[]') from public.shipment_items si join public.order_items oi on oi.id = si.order_item_id where si.shipment_id = s.id),
        'events', (select coalesce(jsonb_agg(jsonb_build_object('status', t.status, 'at', t.at) order by t.at), '[]') from public.tracking_events t where t.shipment_id = s.id)) order by s.shipped_at)
      from public.shipments s where s.order_id = o.id), '[]'));
end $$;
revoke execute on function public.track_order_details(text, text, boolean) from public, anon, authenticated;
grant execute on function public.track_order_details(text, text, boolean) to service_role;
