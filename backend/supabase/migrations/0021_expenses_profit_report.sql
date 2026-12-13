-- 0021: owner-only expense ledger and profit-and-loss report. Additive. No figures are seeded.
-- Amounts are integer minor units in one currency per row; currencies are never mixed or converted here.

create table public.expenses (
  id uuid primary key default gen_random_uuid(),
  incurred_on date not null,
  category text not null check (category in ('advertising', 'software', 'shipping_supplies', 'packaging', 'samples', 'travel', 'professional_fees', 'payment_fees', 'platform_fees', 'staff', 'other')),
  supplier text check (length(supplier) <= 200),
  note text check (length(note) <= 1000),
  currency char(3) not null check (currency ~ '^[A-Z]{3}$'),
  currency_exponent smallint not null check (currency_exponent between 0 and 3),
  amount_minor bigint not null check (amount_minor > 0),
  status text not null default 'recorded' check (status in ('recorded', 'void')),
  void_reason text check (length(void_reason) <= 500),
  created_by uuid default auth.uid(), created_at timestamptz not null default now()
);
create index on public.expenses (incurred_on);
alter table public.expenses enable row level security;
revoke all on public.expenses from public, anon, authenticated, service_role;
create trigger audit_expenses after insert or update or delete on public.expenses for each row execute function app.audit();

create function public.admin_expense_save(p jsonb) returns uuid language plpgsql security definer set search_path = '' as $$
declare cur text := upper(coalesce(p ->> 'currency', '')); mk record; amt bigint; eid uuid;
begin
  perform app.require(app.is_owner());
  select currency, currency_exponent into mk from public.markets where currency = cur limit 1;
  if mk.currency is null then raise exception 'invalid_value'; end if;
  begin amt := (p ->> 'amount_minor')::bigint; exception when others then raise exception 'invalid_value'; end;
  if amt is null or amt <= 0 then raise exception 'invalid_value'; end if;
  insert into public.expenses (incurred_on, category, supplier, note, currency, currency_exponent, amount_minor)
  values ((p ->> 'incurred_on')::date, p ->> 'category', nullif(btrim(p ->> 'supplier'), ''), nullif(btrim(p ->> 'note'), ''), cur, mk.currency_exponent, amt)
  returning id into eid;
  return eid;
exception when check_violation or invalid_datetime_format or datetime_field_overflow or invalid_text_representation then raise exception 'invalid_value';
end $$;

create function public.admin_expense_void(p_id uuid, p_reason text) returns void language plpgsql security definer set search_path = '' as $$
begin
  perform app.require(app.is_owner()); perform app.require_fresh();
  if p_reason is null or length(btrim(p_reason)) < 5 then raise exception 'reason_required'; end if;
  update public.expenses set status = 'void', void_reason = left(btrim(p_reason), 500) where id = p_id and status = 'recorded';
  if not found then raise exception 'unknown_item'; end if;
end $$;

create function public.admin_expense_list(p_from date default null, p_to date default null, p_limit int default 100, p_offset int default 0)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  perform app.require(app.is_owner());
  return coalesce((select jsonb_agg(to_jsonb(x)) from (
    select id, incurred_on, category, supplier, note, currency, currency_exponent as exponent, amount_minor, status, void_reason
    from public.expenses where (p_from is null or incurred_on >= p_from) and (p_to is null or incurred_on <= p_to)
    order by incurred_on desc, created_at desc limit least(greatest(coalesce(p_limit, 100), 1), 500) offset greatest(coalesce(p_offset, 0), 0)) x), '[]');
end $$;

-- Profit and loss per currency. Revenue and refunds are actual recorded money; product cost, delivery and fees come from
-- admin_order_margin, so an order whose cost basis is incomplete is COUNTED but not guessed.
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

revoke execute on function public.admin_expense_save(jsonb), public.admin_expense_void(uuid, text), public.admin_expense_list(date, date, int, int), public.admin_profit_report(date, date) from public, anon;
grant execute on function public.admin_expense_save(jsonb), public.admin_expense_void(uuid, text), public.admin_expense_list(date, date, int, int), public.admin_profit_report(date, date) to authenticated;
