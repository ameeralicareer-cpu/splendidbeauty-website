-- 0023: customer accounts. A signed-in person (any confirmed email, no staff role needed) sees ONLY orders placed with that confirmed email.
-- Every function derives identity from the session (auth.uid()), never from an argument, so one customer can never name another.
-- No invoice function: orders carry no VAT or registration data yet (owner data), so nothing is presented as a tax invoice.

create function app.account_email() returns text language sql stable security definer set search_path = '' as $$
  select lower(u.email) from auth.users u where u.id = auth.uid() and u.email is not null
    and (not (to_jsonb(u) ? 'email_confirmed_at') or (to_jsonb(u) ->> 'email_confirmed_at') is not null)
$$;
create function app.require_account() returns text language plpgsql stable security definer set search_path = '' as $$
declare e text := app.account_email();
begin if e is null then raise exception 'sign_in_required'; end if; return e; end $$;
revoke execute on function app.account_email(), app.require_account() from public, anon;
grant execute on function app.account_email(), app.require_account() to authenticated;

create table public.customer_addresses (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  label text check (length(label) <= 60),
  full_name text not null check (length(btrim(full_name)) between 1 and 200),
  line1 text not null check (length(btrim(line1)) between 1 and 200), line2 text check (length(line2) <= 200),
  city text not null check (length(btrim(city)) between 1 and 100), region text check (length(region) <= 100),
  postcode text check (length(postcode) <= 20), country char(2) not null check (country ~ '^[A-Z]{2}$'),
  phone text check (length(phone) <= 40), is_default boolean not null default false,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now()
);
create index on public.customer_addresses (user_id);
alter table public.customer_addresses enable row level security;
revoke all on public.customer_addresses from public, anon, authenticated, service_role;

create function public.account_overview() returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare e text := app.require_account();
begin
  return jsonb_build_object('email', e,
    'full_name', (select full_name from public.profiles where user_id = auth.uid()), 'phone', (select phone from public.profiles where user_id = auth.uid()),
    'marketing', coalesce((select marketing from public.contact_preferences where email = e), false),
    'orders', (select count(*) from public.orders where lower(email) = e and status <> 'pending_payment'),
    'addresses', (select count(*) from public.customer_addresses where user_id = auth.uid()));
end $$;

create function public.account_profile_save(p jsonb) returns void language plpgsql security definer set search_path = '' as $$
declare n text := nullif(btrim(coalesce(p ->> 'full_name', '')), ''); ph text := nullif(btrim(coalesce(p ->> 'phone', '')), '');
begin
  perform app.require_account();
  if length(n) > 200 or length(ph) > 40 then raise exception 'invalid_value'; end if;
  insert into public.profiles (user_id, full_name, phone) values (auth.uid(), n, ph)
    on conflict (user_id) do update set full_name = excluded.full_name, phone = excluded.phone, updated_at = now();
end $$;

-- Marketing is opt-in only; this records the person's own choice for their own address.
create function public.account_marketing_set(p_marketing boolean) returns void language plpgsql security definer set search_path = '' as $$
begin
  if p_marketing is null then raise exception 'invalid_value'; end if;
  perform app.set_consent(app.require_account(), p_marketing, 'account');
end $$;

create function public.account_orders() returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare e text := app.require_account();
begin
  return coalesce((select jsonb_agg(jsonb_build_object('number', o.number, 'status', o.status, 'created_at', o.created_at, 'paid_at', o.paid_at,
      'total_minor', o.total_minor, 'currency', o.currency, 'exponent', o.currency_exponent,
      'items', (select coalesce(sum(quantity), 0) from public.order_items i where i.order_id = o.id),
      'tracking', (select jsonb_agg(jsonb_build_object('carrier', s.carrier, 'tracking_number', s.tracking_number) order by s.shipped_at) from public.shipments s where s.order_id = o.id)) order by o.created_at desc)
    from public.orders o where lower(o.email) = e and o.status <> 'pending_payment'), '[]');
end $$;

create function public.account_order(p_number text) returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare e text := app.require_account(); o public.orders;
begin
  select * into o from public.orders where number = upper(btrim(p_number)) and lower(email) = e and status <> 'pending_payment';
  if not found then raise exception 'not_found'; end if;
  return jsonb_build_object('number', o.number, 'status', o.status, 'created_at', o.created_at, 'paid_at', o.paid_at, 'fulfilled_at', o.fulfilled_at,
    'ship_to', o.ship_to, 'country', o.country, 'currency', o.currency, 'exponent', o.currency_exponent,
    'subtotal_minor', o.subtotal_minor, 'discount_minor', o.discount_minor, 'total_minor', o.total_minor, 'discount_code', o.discount_code,
    'items', coalesce((select jsonb_agg(jsonb_build_object('sku', i.sku, 'title', i.title, 'option', i.option_label, 'quantity', i.quantity, 'unit_minor', i.unit_minor, 'line_minor', i.line_minor, 'preorder', i.preorder) order by i.id) from public.order_items i where i.order_id = o.id), '[]'),
    'shipments', coalesce((select jsonb_agg(jsonb_build_object('carrier', s.carrier, 'tracking_number', s.tracking_number, 'shipped_at', s.shipped_at,
        'items', (select coalesce(jsonb_agg(jsonb_build_object('sku', oi.sku, 'quantity', si.quantity)), '[]') from public.shipment_items si join public.order_items oi on oi.id = si.order_item_id where si.shipment_id = s.id),
        'events', (select coalesce(jsonb_agg(jsonb_build_object('status', t.status, 'at', t.at, 'note', t.note) order by t.at), '[]') from public.tracking_events t where t.shipment_id = s.id)) order by s.shipped_at) from public.shipments s where s.order_id = o.id), '[]'),
    'refunds', coalesce((select jsonb_agg(jsonb_build_object('amount_minor', t.amount_minor, 'currency', t.currency, 'kind', t.kind, 'at', t.recorded_at) order by t.recorded_at) from public.payment_transactions t where t.order_id = o.id and t.kind in ('refund', 'reversal')), '[]'),
    'cases', coalesce((select jsonb_agg(jsonb_build_object('number', c.number, 'kind', c.kind, 'status', c.status, 'created_at', c.created_at) order by c.created_at) from public.service_cases c where c.order_id = o.id), '[]'));
end $$;

-- Returns and warranty for one of the person's own orders; the same rules as the public form, but no email needs typing.
create function public.account_case_open(p_number text, p_kind text, p_reason text) returns jsonb language plpgsql security definer set search_path = '' as $$
declare e text := app.require_account();
begin
  return public.open_case(jsonb_build_object('order_number', p_number, 'email', e, 'kind', p_kind, 'reason', p_reason));
end $$;

create function public.account_cases() returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare e text := app.require_account();
begin
  return coalesce((select jsonb_agg(jsonb_build_object('number', c.number, 'kind', c.kind, 'status', c.status, 'order', o.number, 'created_at', c.created_at, 'updated_at', c.updated_at) order by c.created_at desc)
    from public.service_cases c join public.orders o on o.id = c.order_id where lower(o.email) = e), '[]');
end $$;

create function public.account_addresses() returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  perform app.require_account();
  return coalesce((select jsonb_agg(to_jsonb(a) - 'user_id' order by a.is_default desc, a.created_at) from public.customer_addresses a where a.user_id = auth.uid()), '[]');
end $$;

create function public.account_address_save(p jsonb) returns uuid language plpgsql security definer set search_path = '' as $$
declare aid uuid := nullif(p ->> 'id', '')::uuid; def boolean := coalesce((p ->> 'is_default')::boolean, false); c text := upper(btrim(coalesce(p ->> 'country', '')));
begin
  perform app.require_account();
  if c !~ '^[A-Z]{2}$' then raise exception 'invalid_value'; end if;
  if aid is null then
    if (select count(*) from public.customer_addresses where user_id = auth.uid()) >= 10 then raise exception 'too_many_addresses'; end if;
    insert into public.customer_addresses (user_id, label, full_name, line1, line2, city, region, postcode, country, phone)
      values (auth.uid(), nullif(btrim(p ->> 'label'), ''), p ->> 'full_name', p ->> 'line1', nullif(btrim(p ->> 'line2'), ''), p ->> 'city', nullif(btrim(p ->> 'region'), ''), nullif(btrim(p ->> 'postcode'), ''), c, nullif(btrim(p ->> 'phone'), ''))
      returning id into aid;
  else
    update public.customer_addresses set label = nullif(btrim(p ->> 'label'), ''), full_name = p ->> 'full_name', line1 = p ->> 'line1', line2 = nullif(btrim(p ->> 'line2'), ''), city = p ->> 'city',
      region = nullif(btrim(p ->> 'region'), ''), postcode = nullif(btrim(p ->> 'postcode'), ''), country = c, phone = nullif(btrim(p ->> 'phone'), ''), updated_at = now()
      where id = aid and user_id = auth.uid();
    if not found then raise exception 'not_found'; end if;
  end if;
  if def then update public.customer_addresses set is_default = (id = aid) where user_id = auth.uid(); end if;
  return aid;
exception when check_violation or not_null_violation or invalid_text_representation then raise exception 'invalid_value';
end $$;

create function public.account_address_delete(p_id uuid) returns void language plpgsql security definer set search_path = '' as $$
begin
  perform app.require_account();
  delete from public.customer_addresses where id = p_id and user_id = auth.uid();
  if not found then raise exception 'not_found'; end if;
end $$;

do $$ declare f record; begin
  for f in select p.oid::regprocedure as sig from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname like 'account\_%' loop
    execute format('revoke execute on function %s from public, anon', f.sig);
    execute format('grant execute on function %s to authenticated', f.sig);
  end loop;
end $$;
