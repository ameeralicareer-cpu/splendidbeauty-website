-- Rolls back 0018. Re-run the app.price_margin and admin_pricing_config_* definitions from migration 0017 afterwards to restore the earlier behaviour.
drop table if exists public.pricing_targets;
alter table public.delivery_cost drop column if exists basis, drop column if exists items_per_parcel, drop column if exists confirmed;
