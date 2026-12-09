-- Removes partners, commissions and warranty cases. Take a backup first: this deletes that data.
do $$ declare f record; begin
  for f in select p.oid::regprocedure as sig from pg_proc p where p.pronamespace = 'public'::regnamespace
      and (p.proname like 'admin\_partner%' or p.proname like 'admin\_discount%' or p.proname like 'admin\_commission%' or p.proname like 'admin\_payout%'
        or p.proname like 'admin\_case%' or p.proname in ('admin_referral_set', 'attach_referral', 'open_case')) loop
    execute format('drop function %s', f.sig);
  end loop;
end $$;
drop trigger accrue_order on public.orders;
drop trigger adjust_commission on public.payment_transactions;
drop trigger accrue_trade on public.trade_payments;
drop function app.accrue_order(), app.adjust_commission(), app.accrue_trade();
drop table public.case_events, public.service_cases, public.commissions, public.payouts;
drop sequence public.case_number_seq;
alter table public.discount_codes drop column partner_id;
alter table public.orders drop column referral_code, drop column partner_id;
alter table public.accounts drop column referred_by;
alter table public.trade_orders drop constraint trade_orders_partner;
drop table public.partners;
