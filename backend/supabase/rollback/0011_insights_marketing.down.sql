-- Removes reporting and marketing functions. Take a backup first: consent history is deleted.
drop function public.record_consent(text, text), public.unsubscribe(uuid), public.request_back_in_stock(text, text), public.run_automations(),
  public.claim_mail(int), public.finish_mail(bigint, boolean, text), public.admin_mail_list(), public.admin_mail_retry(bigint),
  public.admin_low_stock_level(text, int), public.admin_analytics(date, date);
drop function app.set_consent(text, boolean, text);
drop table public.back_in_stock, public.consent_events, public.contact_preferences;
alter table public.variants drop column low_stock_at;
