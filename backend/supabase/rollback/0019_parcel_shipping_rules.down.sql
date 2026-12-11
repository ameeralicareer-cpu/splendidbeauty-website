-- Rolls back 0019. Re-run app.price_margin from migration 0018 and admin_cost_map_save from 0017 afterwards.
drop function if exists public.admin_order_margin(uuid), public.admin_ship_quote(text, jsonb, text), public.admin_cost_map_summary(), public.admin_cost_map_confirm(text, boolean, text),
  public.admin_cost_line_class_set(text, text), public.admin_shipping_save(jsonb), public.admin_shipping_get();
alter table public.cost_line_map drop column if exists shipping_class;
drop function if exists app.ship_cost(text, jsonb, text);
drop table if exists public.shipping_rates, public.shipping_methods, public.shipping_classes;
