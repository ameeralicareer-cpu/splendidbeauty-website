-- 0027: one verified rule for currency minor units (ISO 4217). Additive; no market is enabled or changed.
-- Currencies with 0 or 3 decimals are listed; every other three-letter code is two-decimal. Funds, special units and
-- four-decimal codes are refused because this system cannot price or pay in them.
create function app.iso_minor_units(p_currency text) returns smallint language sql immutable set search_path = '' as $$
  select case
    when upper(p_currency) in ('BIF','CLP','DJF','GNF','ISK','JPY','KMF','KRW','PYG','RWF','UGX','UYI','VND','VUV','XAF','XOF','XPF') then 0
    when upper(p_currency) in ('BHD','IQD','JOD','KWD','LYD','OMR','TND') then 3
    when upper(p_currency) in ('CLF','UYW','XAU','XAG','XPT','XPD','XDR','XTS','XXX','XBA','XBB','XBC','XBD') then null
    when upper(p_currency) ~ '^[A-Z]{3}$' then 2
  end::smallint
$$;
revoke execute on function app.iso_minor_units(text) from public, anon, authenticated;

-- Markets can only hold the exponent ISO 4217 gives for their currency (rows already present are not rewritten).
create function app.markets_exponent_guard() returns trigger language plpgsql set search_path = '' as $$
begin
  if app.iso_minor_units(new.currency) is null or new.currency_exponent is distinct from app.iso_minor_units(new.currency) then raise exception 'bad_currency_exponent'; end if;
  return new;
end $$;
create trigger markets_exponent_guard before insert or update of currency, currency_exponent on public.markets for each row execute function app.markets_exponent_guard();

create or replace function public.admin_set_market(p_country text, p_supported boolean, p_currency text default null) returns void language plpgsql set search_path = '' as $$
begin
  perform app.require(app.is_owner());
  update public.markets set supported = p_supported, updated_at = now() where country = upper(p_country);
  if not found then
    if p_currency is null then raise exception 'currency_required'; end if;
    if app.iso_minor_units(p_currency) is null then raise exception 'bad_currency_exponent'; end if;
    insert into public.markets (country, currency, currency_exponent) values (upper(p_country), upper(p_currency), app.iso_minor_units(p_currency));
  end if;
end $$;

-- Which currency and exponent a captured payment was made in. Used by the webhook so a refund amount is read with the order's own exponent.
create function public.capture_currency(p_capture_id text) returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('currency', o.currency, 'exponent', o.currency_exponent) from public.orders o join public.payment_transactions t on t.order_id = o.id
  where t.transaction_id = p_capture_id and t.kind = 'capture'
$$;
revoke execute on function public.capture_currency(text) from public, anon, authenticated;
grant execute on function public.capture_currency(text) to service_role;
