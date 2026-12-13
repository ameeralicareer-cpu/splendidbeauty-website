-- Restores the 0011 consent behaviour and removes the marketing objects. Consent history (consent_events) is kept.
drop function if exists public.admin_consent_summary(), public.admin_retention_report(date, date), public.admin_segment_list(text, text, int, int), public.admin_segments(text), app.customers(),
  public.admin_discount_report(date, date), public.admin_campaign_report(date, date), public.admin_campaign_list(), public.admin_campaign_spend_add(uuid, date, text, bigint, text), public.admin_campaign_save(jsonb),
  public.set_order_attribution(text, jsonb), public.admin_marketing_settings(), public.admin_marketing_setting_set(text, text, jsonb), public.queue_cart_reminders(), public.recover_cart(uuid), public.save_cart(jsonb), public.marketing_confirm(uuid);
drop table if exists public.campaign_spend, public.order_attribution, public.campaigns, public.saved_carts, public.marketing_settings;
create or replace function public.record_consent(p_email text, p_source text) returns void language plpgsql security definer set search_path = '' as $$
begin
  if coalesce(p_email, '') !~ '^[^@\s]{1,100}@[^@\s]{1,100}\.[^@\s]{2,30}$' then raise exception 'bad_email'; end if;
  perform app.set_consent(p_email, true, p_source);
end $$;
create or replace function app.set_consent(p_email text, p_marketing boolean, p_source text) returns uuid language plpgsql security definer set search_path = '' as $$
declare t uuid;
begin
  insert into public.contact_preferences (email, marketing) values (lower(p_email), p_marketing)
    on conflict (email) do update set marketing = excluded.marketing, updated_at = now() returning token into t;
  insert into public.consent_events (email, marketing, source) values (lower(p_email), p_marketing, left(p_source, 60));
  return t;
end $$;
alter table public.contact_preferences drop column state, drop column confirm_token, drop column confirmed_at, drop column pending_at;
