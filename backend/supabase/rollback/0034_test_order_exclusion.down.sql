-- Rollback for 0034: points the reporting functions back at the tables, removes the views, trigger and column.
do $$
declare f regprocedure; def text; new text;
begin
  for f in select unnest(array[
      'public.admin_analytics(date,date)', 'public.admin_profit_report(date,date,text)', 'public.admin_orders_profit(date,date)',
      'public.admin_campaign_report(date,date)', 'public.admin_discount_report(date,date)', 'public.admin_retention_report(date,date)',
      'app.customers()',
      'public.admin_ops_exceptions()', 'public.admin_reconciliation(integer)', 'public.admin_partner_list()', 'public.admin_payout_create(uuid,text)']::regprocedure[]) loop
    def := pg_get_functiondef(f);
    new := replace(replace(replace(replace(def, 'app.real_orders', 'public.orders'), 'app.real_commissions', 'public.commissions'),
                           'app.real_transactions', 'public.payment_transactions'), 'app.real_notifications', 'public.notification_outbox');
    new := replace(new, ' where not app.is_test_sku(v.sku) group by v.id', ' group by v.id');
    new := replace(new, 'group by o.id, o.number, o.status, o.currency, o.total_minor', 'group by o.id');
    execute new;
  end loop;
end $$;
drop view app.real_notifications, app.real_transactions, app.real_commissions, app.real_orders;
drop trigger orders_keep_test_flag on public.orders;
drop trigger order_items_mark_test on public.order_items;
drop function app.keep_test_flag(), app.mark_test_order(), app.is_test_sku(text);
alter table public.orders drop column is_test;
