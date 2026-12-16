-- 0034: synthetic test orders are excluded from every business report by the database itself.
-- NOT APPLIED to staging or production. Prepared locally; needs separate owner approval.
-- An order is a test order when any of its lines is a test instrument (SKU starting SB-ZZ-). The flag is set automatically
-- when the line is added, cannot be switched off, and existing test orders are marked below. Test orders still work end to
-- end (payment, refund, stock, commission accrual) so the journey can be tested; they just never reach revenue, profit,
-- analytics, segments, attribution, partner balances, payouts, reconciliation or operational alerts.

alter table public.orders add column is_test boolean not null default false;

create function app.is_test_sku(p_sku text) returns boolean language sql immutable set search_path = '' as $$
  select coalesce(p_sku, '') like 'SB-ZZ-%'
$$;

create function app.mark_test_order() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if app.is_test_sku(new.sku) then update public.orders set is_test = true where id = new.order_id and not is_test; end if;
  return new;
end $$;
create trigger order_items_mark_test after insert on public.order_items for each row execute function app.mark_test_order();

create function app.keep_test_flag() returns trigger language plpgsql set search_path = '' as $$
begin
  if old.is_test and not new.is_test then raise exception 'test_flag_is_permanent'; end if;
  return new;
end $$;
create trigger orders_keep_test_flag before update of is_test on public.orders for each row execute function app.keep_test_flag();

update public.orders o set is_test = true where not is_test and exists (select 1 from public.order_items i where i.order_id = o.id and app.is_test_sku(i.sku));

-- Views of the real business only. Reporting functions below read these instead of the raw tables.
create view app.real_orders as select * from public.orders where not is_test;
create view app.real_commissions as select c.* from public.commissions c where not exists (select 1 from public.orders o where o.id = c.order_id and o.is_test);
create view app.real_transactions as select t.* from public.payment_transactions t where not exists (select 1 from public.orders o where o.id = t.order_id and o.is_test);
create view app.real_notifications as select n.* from public.notification_outbox n where not exists (select 1 from public.orders o where o.id = n.order_id and o.is_test);
revoke all on app.real_orders, app.real_commissions, app.real_transactions, app.real_notifications from public, anon, authenticated;

-- Regenerate each reporting function from its current definition, pointing it at the views. Fails loudly if a function does not change.
do $$
declare f regprocedure; def text; new text;
begin
  for f in select unnest(array[
      'public.admin_analytics(date,date)', 'public.admin_profit_report(date,date,text)', 'public.admin_orders_profit(date,date)',
      'public.admin_campaign_report(date,date)', 'public.admin_discount_report(date,date)', 'public.admin_retention_report(date,date)',
      'app.customers()',
      'public.admin_ops_exceptions()', 'public.admin_reconciliation(integer)', 'public.admin_partner_list()', 'public.admin_payout_create(uuid,text)']::regprocedure[]) loop
    def := pg_get_functiondef(f);
    new := replace(replace(replace(replace(def, 'public.orders', 'app.real_orders'), 'public.commissions', 'app.real_commissions'),
                           'public.payment_transactions', 'app.real_transactions'), 'public.notification_outbox', 'app.real_notifications');
    if f = 'public.admin_analytics(date,date)'::regprocedure then
      -- Stock analytics also leave out the test instruments.
      new := replace(new, 'from public.inventory_balances bal join public.variants v on v.id = bal.variant_id group by v.id',
                          'from public.inventory_balances bal join public.variants v on v.id = bal.variant_id where not app.is_test_sku(v.sku) group by v.id');
      if position('app.is_test_sku(v.sku)' in new) = 0 then raise exception 'analytics stock section not found'; end if;
    end if;
    if f = 'public.admin_reconciliation(integer)'::regprocedure then
      -- A view has no primary key, so the grouping must name the order columns it returns.
      new := replace(new, 'group by o.id', 'group by o.id, o.number, o.status, o.currency, o.total_minor');
    end if;
    if new = def then raise exception 'nothing to change in %', f; end if;
    execute new;
  end loop;
end $$;
