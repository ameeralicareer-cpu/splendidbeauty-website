drop trigger if exists order_tax on public.orders;
drop function if exists app.order_tax();
alter table public.orders drop column if exists tax_minor, drop column if exists tax_label, drop column if exists tax_rate_bp;
drop function if exists public.admin_tax_state(uuid, text);
drop function if exists public.admin_tax_save(jsonb);
drop function if exists public.admin_tax_list();
drop table if exists public.tax_rules;
