drop function if exists public.account_address_delete(uuid), public.account_address_save(jsonb), public.account_addresses(), public.account_cases(), public.account_case_open(text, text, text),
  public.account_order(text), public.account_orders(), public.account_marketing_set(boolean), public.account_profile_save(jsonb), public.account_overview();
drop table if exists public.customer_addresses;
drop function if exists app.require_account(), app.account_email();
