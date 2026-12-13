drop function if exists public.capture_currency(text);
drop trigger if exists markets_exponent_guard on public.markets;
drop function if exists app.markets_exponent_guard();
create or replace function public.admin_set_market(p_country text, p_supported boolean, p_currency text default null) returns void language plpgsql set search_path = '' as $$
begin
  perform app.require(app.is_owner());
  update public.markets set supported = p_supported, updated_at = now() where country = upper(p_country);
  if not found then
    if p_currency is null then raise exception 'currency_required'; end if;
    insert into public.markets (country, currency, currency_exponent)
      values (upper(p_country), upper(p_currency), case when upper(p_currency) in ('JPY','KRW','CLP','ISK') then 0 when upper(p_currency) in ('KWD','BHD','OMR','JOD') then 3 else 2 end);
  end if;
end $$;
drop function if exists app.iso_minor_units(text);
