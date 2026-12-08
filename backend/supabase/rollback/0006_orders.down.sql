do $$ declare f record; begin
  for f in select p.oid::regprocedure as sig from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname in
    ('create_order','attach_provider_order','begin_capture','record_capture','record_reversal','record_payment_event','expire_orders',
     'claim_notifications','finish_notification','track_order','admin_list_orders','admin_get_order','admin_mark_fulfilled',
     'admin_cancel_order','admin_retry_notification','storefront_prices') loop
    execute format('drop function %s', f.sig);
  end loop;
end $$;
drop table public.delivery_attempts, public.notification_outbox, public.payment_events, public.payment_transactions,
  public.order_items, public.orders, public.discount_codes;
drop sequence public.order_number_seq;
drop function app.protect_order(), app.audit_order(), app.notify(uuid, text, text, text), app.order_summary(uuid), app.can_see_orders();
