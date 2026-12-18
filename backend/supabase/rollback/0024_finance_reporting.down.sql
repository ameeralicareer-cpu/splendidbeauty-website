-- Rollback for 0024 (finance reporting). Roll back 0034 first: it replaces the same two reports, and this file refuses to run while 0034 is installed.
-- It also refuses if any expense already uses a category that 0024 added, because removing the category would delete or orphan that record.
-- Restores the 0021 constraint and the 0021 two-argument profit report. Nothing else is touched. Data is not changed.
do $$ begin
  if exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'app' and p.proname = 'is_test_sku') then
    raise exception 'roll back 0034 first';
  end if;
  if exists (select 1 from public.expenses where category in ('marketplace_fees', 'operations', 'manufacturing', 'shipping')) then
    raise exception 'expenses use categories added by 0024; void or recategorise them first';
  end if;
end $$;
drop function if exists public.admin_orders_profit(date, date);
drop function if exists public.admin_profit_report(date, date, text);
drop function if exists app.period_key(timestamptz, text);
drop function if exists app.expense_is_order_level(text);
alter table public.expenses drop constraint expenses_category_check;
alter table public.expenses add constraint expenses_category_check check (category in
  ('advertising', 'software', 'shipping_supplies', 'packaging', 'samples', 'travel', 'professional_fees', 'payment_fees', 'platform_fees', 'staff', 'other'));
create function public.admin_profit_report(p_from date default null, p_to date default null) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare a timestamptz := coalesce(p_from, current_date - 89); b timestamptz := coalesce(p_to, current_date) + 1; cur record; o record; m jsonb; res jsonb := '[]';
  rev bigint; back bigint; n int; assessed int; unassessed int; est bigint; exp_total bigint; by_cat jsonb;
begin
  perform app.require(app.is_owner());
  for cur in select distinct currency, currency_exponent from public.orders where paid_at >= a and paid_at < b
    union select distinct currency, currency_exponent from public.expenses where incurred_on >= a::date and incurred_on < b::date and status = 'recorded' loop
    select coalesce(sum(total_minor), 0), count(*) into rev, n from public.orders
      where currency = cur.currency and paid_at >= a and paid_at < b and status in ('paid', 'fulfilled', 'partially_refunded', 'refunded');
    select coalesce(sum(t.amount_minor), 0) into back from public.payment_transactions t join public.orders x on x.id = t.order_id
      where x.currency = cur.currency and x.paid_at >= a and x.paid_at < b and t.kind in ('refund', 'reversal');
    assessed := 0; unassessed := 0; est := 0;
    for o in select id from public.orders where currency = cur.currency and paid_at >= a and paid_at < b and status in ('paid', 'fulfilled', 'partially_refunded', 'refunded') loop
      m := public.admin_order_margin(o.id);
      if (m ->> 'assessable')::boolean then assessed := assessed + 1; est := est + (m ->> 'profit_minor')::bigint; else unassessed := unassessed + 1; end if;
    end loop;
    select coalesce(sum(amount_minor), 0) into exp_total from public.expenses where currency = cur.currency and status = 'recorded' and incurred_on >= a::date and incurred_on < b::date;
    select coalesce(jsonb_object_agg(category, s), '{}') into by_cat from (select category, sum(amount_minor) as s from public.expenses
      where currency = cur.currency and status = 'recorded' and incurred_on >= a::date and incurred_on < b::date group by category) c;
    res := res || jsonb_build_object('currency', cur.currency, 'exponent', cur.currency_exponent, 'orders', n, 'revenue_minor', rev, 'refunded_minor', back, 'net_revenue_minor', rev - back,
      'orders_with_cost_basis', assessed, 'orders_without_cost_basis', unassessed, 'estimated_order_profit_minor', est,
      'expenses_minor', exp_total, 'expenses_by_category', by_cat,
      'estimated_profit_after_expenses_minor', est - exp_total,
      'complete', unassessed = 0,
      'note', 'Order profit counts only orders with a complete cost basis and is before refunds; it is an estimate, not accounts.');
  end loop;
  return jsonb_build_object('from', a::date, 'to', (b - interval '1 day')::date, 'currencies', res);
end $$;
revoke execute on function public.admin_profit_report(date, date) from public, anon;
grant execute on function public.admin_profit_report(date, date) to authenticated;
