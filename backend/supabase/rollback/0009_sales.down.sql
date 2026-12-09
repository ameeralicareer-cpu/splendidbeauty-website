-- Removes CRM, quotations and trade orders. Take a backup first: this deletes that data.
do $$ declare f record; begin
  for f in select p.oid::regprocedure as sig from pg_proc p where p.pronamespace = 'public'::regnamespace
      and (p.proname like 'admin\_crm%' or p.proname like 'admin\_quote%' or p.proname like 'admin\_trade%' or p.proname like 'admin\_business%'
        or p.proname in ('admin_follow_up_done', 'admin_enquiry_status', 'admin_review_trade', 'submit_enquiry') or p.proname like 'trade\_%') loop
    execute format('drop function %s', f.sig);
  end loop;
end $$;
drop table public.trade_payments, public.trade_orders, public.quotation_lines, public.quotations, public.business_prices,
  public.mail_queue, public.enquiries, public.follow_ups, public.account_activities, public.accounts;
drop sequence public.enquiry_number_seq, public.quotation_number_seq, public.trade_order_number_seq;
do $$ declare f record; begin
  for f in select p.oid::regprocedure as sig from pg_proc p where p.pronamespace = 'app'::regnamespace and p.proname in
      ('mail','trade_unit','retotal','add_quote_lines','new_quote','quote_json','trade_paid','trade_json','accept_quote','account_for','my_business',
       'protect_quote','protect_quote_lines','stages','can_sell') loop
    execute format('drop function %s', f.sig);
  end loop;
end $$;
