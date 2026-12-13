-- 0024: finance reporting. Additive. More expense categories; each is either an OVERHEAD (deducted in the report) or ORDER-LEVEL
-- (manufacturing, shipping, payment fees: already inside each order's cost basis, so they are shown but NEVER deducted again).
-- Partner commissions are read from the commission ledger, never typed as expenses, so they cannot be counted twice.
-- Reports are per currency; no exchange rate is used anywhere.

alter table public.expenses drop constraint expenses_category_check;
alter table public.expenses add constraint expenses_category_check check (category in
  ('advertising', 'software', 'shipping_supplies', 'packaging', 'samples', 'travel', 'professional_fees', 'payment_fees', 'platform_fees', 'staff', 'other',
   'marketplace_fees', 'operations', 'manufacturing', 'shipping'));
create function app.expense_is_order_level(c text) returns boolean language sql immutable set search_path = '' as $$ select c in ('manufacturing', 'shipping', 'payment_fees') $$;

drop function public.admin_profit_report(date, date);
create function public.admin_profit_report(p_from date default null, p_to date default null, p_group text default null) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare a timestamptz := coalesce(p_from, current_date - 89); b timestamptz := coalesce(p_to, current_date) + 1; g text := coalesce(p_group, 'all'); cur record; per record; res jsonb := '[]'; rows jsonb; tot jsonb;
begin
  perform app.require(app.is_owner());
  if g not in ('all', 'month', 'quarter', 'year') then raise exception 'invalid_value'; end if;
  for cur in select currency, currency_exponent from public.orders where paid_at >= a and paid_at < b
    union select currency, currency_exponent from public.expenses where incurred_on >= a::date and incurred_on < b::date and status = 'recorded'
    union select currency, currency_exponent from public.commissions where created_at >= a and created_at < b loop
    with o as (select x.id, x.total_minor, x.paid_at, m as m,
        (select coalesce(sum(t.amount_minor), 0) from public.payment_transactions t where t.order_id = x.id and t.kind in ('refund', 'reversal')) as refunded
      from public.orders x cross join lateral public.admin_order_margin(x.id) m
      where x.currency = cur.currency and x.paid_at >= a and x.paid_at < b and x.status in ('paid', 'fulfilled', 'partially_refunded', 'refunded')),
    op as (select app.period_key(paid_at, g) as period, count(*) as orders, sum(total_minor) as revenue, sum(refunded) as refunded,
        count(*) filter (where (m ->> 'assessable')::boolean) as assessed, count(*) filter (where not (m ->> 'assessable')::boolean) as unassessed,
        coalesce(sum((m ->> 'profit_minor')::bigint) filter (where (m ->> 'assessable')::boolean), 0) as est_profit,
        coalesce(sum(refunded) filter (where (m ->> 'assessable')::boolean), 0) as refunded_assessed from o group by 1),
    ex as (select app.period_key(incurred_on::timestamptz, g) as period,
        coalesce(sum(amount_minor) filter (where not app.expense_is_order_level(category)), 0) as overhead,
        coalesce(sum(amount_minor) filter (where app.expense_is_order_level(category)), 0) as order_level from public.expenses
        where currency = cur.currency and status = 'recorded' and incurred_on >= a::date and incurred_on < b::date group by 1),
    exc as (select period, jsonb_object_agg(category, s) as by_cat from (select app.period_key(incurred_on::timestamptz, g) as period, category, sum(amount_minor) as s from public.expenses
        where currency = cur.currency and status = 'recorded' and incurred_on >= a::date and incurred_on < b::date group by 1, 2) q group by period),
    cm as (select app.period_key(coalesce(x.paid_at, c.created_at), g) as period, sum(c.amount_minor) as commission from public.commissions c left join public.orders x on x.id = c.order_id
        where c.currency = cur.currency and c.status <> 'void' and coalesce(x.paid_at, c.created_at) >= a and coalesce(x.paid_at, c.created_at) < b group by 1),
    keys as (select period from op union select period from ex union select period from cm)
    select coalesce(jsonb_agg(jsonb_build_object('period', k.period, 'orders', coalesce(op.orders, 0), 'revenue_minor', coalesce(op.revenue, 0), 'refunded_minor', coalesce(op.refunded, 0),
        'net_revenue_minor', coalesce(op.revenue, 0) - coalesce(op.refunded, 0), 'orders_with_cost_basis', coalesce(op.assessed, 0), 'orders_without_cost_basis', coalesce(op.unassessed, 0),
        'estimated_order_profit_minor', coalesce(op.est_profit, 0), 'refunds_on_assessed_orders_minor', coalesce(op.refunded_assessed, 0),
        'overhead_expenses_minor', coalesce(ex.overhead, 0), 'order_level_expenses_not_deducted_minor', coalesce(ex.order_level, 0), 'expenses_by_category', coalesce(exc.by_cat, '{}'),
        'commissions_minor', coalesce(cm.commission, 0),
        'estimated_profit_after_costs_minor', coalesce(op.est_profit, 0) - coalesce(op.refunded_assessed, 0) - coalesce(ex.overhead, 0) - coalesce(cm.commission, 0),
        'complete', coalesce(op.unassessed, 0) = 0) order by k.period), '[]') into rows
    from keys k left join op on op.period = k.period left join ex on ex.period = k.period left join exc on exc.period = k.period left join cm on cm.period = k.period;
    res := res || jsonb_build_object('currency', cur.currency, 'exponent', cur.currency_exponent, 'periods', rows);
  end loop;
  return jsonb_build_object('from', a::date, 'to', (b - interval '1 day')::date, 'group', g, 'currencies', res,
    'note', 'Per currency, no exchange rates. Orders are counted in the period they were paid, with every refund on them to date. Profit counts only orders with a complete cost basis, minus refunds on those orders, overhead expenses and partner commissions. Manufacturing, shipping and payment-fee expenses are already inside order costs and are shown but not deducted again. An estimate, not accounts.');
end $$;

create function app.period_key(ts timestamptz, g text) returns text language sql immutable set search_path = '' as $$
  select case g when 'month' then to_char(ts at time zone 'UTC', 'YYYY-MM') when 'quarter' then to_char(ts at time zone 'UTC', 'YYYY-"Q"Q') when 'year' then to_char(ts at time zone 'UTC', 'YYYY') else 'all' end
$$;

-- One row per paid order, for the owner's own spreadsheet. Same cost basis as the report; nothing is guessed when it is incomplete.
create function public.admin_orders_profit(p_from date default null, p_to date default null) returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare a timestamptz := coalesce(p_from, current_date - 89); b timestamptz := coalesce(p_to, current_date) + 1;
begin
  perform app.require(app.is_owner());
  return coalesce((select jsonb_agg(jsonb_build_object('order', x.number, 'paid_at', x.paid_at, 'country', x.country, 'currency', x.currency, 'exponent', x.currency_exponent, 'status', x.status,
      'revenue_minor', x.total_minor, 'refunded_minor', (select coalesce(sum(t.amount_minor), 0) from public.payment_transactions t where t.order_id = x.id and t.kind in ('refund', 'reversal')),
      'assessable', (m ->> 'assessable')::boolean, 'cost_minor', m -> 'cost_minor', 'shipping_minor', m -> 'shipping_minor', 'fee_minor', m -> 'fee_minor', 'profit_minor', m -> 'profit_minor', 'flags', m -> 'flags') order by x.paid_at)
    from public.orders x cross join lateral public.admin_order_margin(x.id) m
    where x.paid_at >= a and x.paid_at < b and x.status in ('paid', 'fulfilled', 'partially_refunded', 'refunded')), '[]');
end $$;

revoke execute on function public.admin_profit_report(date, date, text), public.admin_orders_profit(date, date) from public, anon;
grant execute on function public.admin_profit_report(date, date, text), public.admin_orders_profit(date, date) to authenticated;
revoke execute on function app.expense_is_order_level(text), app.period_key(timestamptz, text) from public, anon;
