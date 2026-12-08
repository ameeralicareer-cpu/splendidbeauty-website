-- Orders, payment verification and the notification outbox. Only the server and the functions below write here.
create table public.discount_codes (
  code text primary key check (code ~ '^[A-Z0-9]{3,20}$'),
  percent smallint not null check (percent between 1 and 50),
  country char(2) references public.markets (country),
  active boolean not null default false,
  valid_from timestamptz not null default now(), valid_to timestamptz
);
insert into public.discount_codes (code, percent, country, active) values ('GAVIN15', 15, 'GB', true); -- as on the current shop

create sequence public.order_number_seq start 100001;
create table public.orders (
  id uuid primary key default gen_random_uuid(),
  number text not null unique default 'SB-' || nextval('public.order_number_seq'),
  status text not null default 'pending_payment' check (status in
    ('pending_payment', 'paid', 'payment_review', 'fulfilled', 'cancelled', 'expired', 'partially_refunded', 'refunded')),
  review_reason text,
  email text not null, full_name text not null, phone text,
  ship_to jsonb not null, country char(2) not null references public.markets (country),
  currency char(3) not null, currency_exponent smallint not null,
  subtotal_minor bigint not null check (subtotal_minor > 0),
  discount_minor bigint not null default 0 check (discount_minor >= 0),
  total_minor bigint not null check (total_minor > 0 and total_minor = subtotal_minor - discount_minor),
  discount_code text,
  provider text not null default 'paypal',
  provider_order_id text unique,
  idempotency_key text not null unique, request_hash text not null,
  access_token_hash text not null,
  has_preorder boolean not null default false,
  carrier text, tracking_number text,
  created_at timestamptz not null default now(), paid_at timestamptz, fulfilled_at timestamptz
);
create index on public.orders (status, created_at desc);
create table public.order_items (
  id bigint generated always as identity primary key,
  order_id uuid not null references public.orders (id),
  variant_id uuid not null references public.variants (id),
  sku text not null, title text not null, option_label text not null, steel_code text,
  quantity int not null check (quantity between 1 and 10),
  unit_minor bigint not null check (unit_minor > 0), line_minor bigint not null,
  price_id uuid not null references public.market_prices (id),
  preorder boolean not null default false, preorder_working_days smallint,
  reservation_id uuid references public.reservations (id),
  check (line_minor = unit_minor * quantity)
);
create index on public.order_items (order_id);
create table public.payment_transactions (
  transaction_id text primary key,
  provider text not null default 'paypal',
  order_id uuid not null references public.orders (id),
  kind text not null check (kind in ('capture', 'refund', 'reversal')),
  amount_minor bigint not null, currency char(3) not null,
  status text not null, recorded_at timestamptz not null default now()
);
create table public.payment_events (
  provider text not null, event_id text not null,
  event_type text not null, result text not null,
  received_at timestamptz not null default now(),
  primary key (provider, event_id)
);
create table public.notification_outbox (
  id bigint generated always as identity primary key,
  dedupe_key text not null unique,
  kind text not null check (kind in ('customer_confirmation', 'owner_paid', 'owner_alert', 'customer_dispatch')),
  order_id uuid not null references public.orders (id),
  status text not null default 'pending' check (status in ('pending', 'sending', 'sent', 'dead')),
  note text,
  attempts int not null default 0,
  next_attempt_at timestamptz not null default now(),
  locked_until timestamptz, last_error text,
  created_at timestamptz not null default now(), sent_at timestamptz
);
create index on public.notification_outbox (next_attempt_at) where status in ('pending', 'sending');
create table public.delivery_attempts (
  id bigint generated always as identity primary key,
  outbox_id bigint not null references public.notification_outbox (id),
  at timestamptz not null default now(), ok boolean not null, detail text
);

create function app.protect_order() returns trigger language plpgsql set search_path = '' as $$
begin
  if tg_op = 'DELETE' then raise exception 'orders are never deleted'; end if;
  if (new.number, new.currency, new.subtotal_minor, new.discount_minor, new.total_minor, new.country, new.ship_to, new.email)
     is distinct from (old.number, old.currency, old.subtotal_minor, old.discount_minor, old.total_minor, old.country, old.ship_to, old.email)
  then raise exception 'order snapshot is immutable'; end if;
  return new;
end $$;
create trigger protect_order before update or delete on public.orders for each row execute function app.protect_order();
create trigger items_append_only before update or delete on public.order_items for each row execute function app.append_only();
create trigger transactions_append_only before update or delete on public.payment_transactions for each row execute function app.append_only();
create function app.audit_order() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'INSERT' or old.status is distinct from new.status then
    insert into public.audit_events (actor, action, entity, entity_id, detail)
    values (auth.uid(), lower(tg_op), 'orders', new.number, jsonb_build_object('status', new.status, 'reason', new.review_reason));
  end if;
  return null;
end $$;
create trigger audit_orders after insert or update on public.orders for each row execute function app.audit_order();
create trigger audit_discounts after insert or update or delete on public.discount_codes for each row execute function app.audit();

create function app.notify(p_order uuid, p_kind text, p_key text, p_note text default null) returns void
language sql security definer set search_path = '' as $$
  insert into public.notification_outbox (order_id, kind, dedupe_key, note) values (p_order, p_kind, p_key, p_note)
  on conflict (dedupe_key) do nothing
$$;

create function app.order_summary(p_order uuid) returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('order_id', o.id, 'number', o.number, 'status', o.status, 'country', o.country, 'currency', o.currency,
    'exponent', o.currency_exponent, 'subtotal_minor', o.subtotal_minor, 'discount_minor', o.discount_minor, 'total_minor', o.total_minor,
    'discount_code', o.discount_code, 'has_preorder', o.has_preorder, 'provider_order_id', o.provider_order_id,
    'items', (select jsonb_agg(jsonb_build_object('sku', sku, 'title', title, 'option_label', option_label, 'quantity', quantity,
                'unit_minor', unit_minor, 'line_minor', line_minor, 'preorder', preorder, 'preorder_working_days', preorder_working_days) order by id)
              from public.order_items where order_id = o.id))
  from public.orders o where o.id = p_order
$$;

-- Everything money-related is decided here from the database. Amounts sent by a browser are never read.
create function public.create_order(p jsonb) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  k text := p ->> 'idempotency_key'; ctry text := upper(coalesce(p ->> 'country', ''));
  h text; existing public.orders; m public.markets; it jsonb; v record; price record; qty int; loc uuid; res uuid;
  lines jsonb := '[]'; sub bigint := 0; disc bigint := 0; promo text := nullif(upper(btrim(coalesce(p ->> 'discount_code', ''))), '');
  pct smallint; oid uuid; any_pre boolean := false; is_pre boolean; s jsonb := p -> 'shipping';
begin
  if k is null or length(k) not between 16 and 100 then raise exception 'bad_idempotency_key'; end if;
  if coalesce(p ->> 'access_token_hash', '') !~ '^[a-f0-9]{64}$' then raise exception 'bad_request'; end if;
  perform pg_advisory_xact_lock(hashtextextended(k, 0));
  h := md5((p - 'access_token_hash')::text);
  select * into existing from public.orders where idempotency_key = k;
  if found then
    if existing.request_hash <> h then raise exception 'idempotency_conflict'; end if;
    return app.order_summary(existing.id) || '{"replayed": true}';
  end if;

  if coalesce(p ->> 'email', '') !~ '^[^@\s]{1,100}@[^@\s]{1,100}\.[^@\s]{2,30}$' then raise exception 'bad_email'; end if;
  if length(btrim(coalesce(p ->> 'full_name', ''))) not between 2 and 200
     or length(btrim(coalesce(s ->> 'line1', ''))) not between 2 and 200
     or length(btrim(coalesce(s ->> 'city', ''))) not between 1 and 120
     or length(coalesce(s ->> 'postcode', '')) > 20 or length(coalesce(s ->> 'line2', '')) > 200 then raise exception 'bad_address'; end if;
  select * into m from public.markets where country = ctry and supported;
  if not found then raise exception 'country_not_supported'; end if;
  if jsonb_typeof(p -> 'items') <> 'array' or jsonb_array_length(p -> 'items') not between 1 and 30 then raise exception 'bad_items'; end if;
  if (select count(distinct e ->> 'sku') from jsonb_array_elements(p -> 'items') e) <> jsonb_array_length(p -> 'items') then raise exception 'duplicate_sku'; end if;

  -- Fixed order of locking prevents two baskets deadlocking each other.
  for it in select value from jsonb_array_elements(p -> 'items') order by value ->> 'sku' loop
    if coalesce(it ->> 'quantity', '') !~ '^\d{1,2}$' then raise exception 'bad_quantity'; end if;
    qty := (it ->> 'quantity')::int;
    if qty not between 1 and 10 then raise exception 'bad_quantity'; end if;
    select x.id, x.sku, x.option_label, x.steel_code, x.preorder_enabled, x.preorder_working_days, pr.title into v
      from public.variants x join public.products pr on pr.id = x.product_id
      where x.sku = it ->> 'sku' and x.status = 'active' and pr.status = 'published';
    if not found then raise exception 'unknown_item'; end if;
    if it ? 'option_label' and it ->> 'option_label' <> v.option_label then raise exception 'option_mismatch'; end if;
    select * into price from public.resolve_price(v.id, ctry, qty, null);
    if price.price_id is null then raise exception 'not_for_sale_in_country'; end if;

    select b.location_id into loc from public.inventory_balances b
      where b.variant_id = v.id and b.on_hand - b.reserved >= qty order by b.on_hand - b.reserved desc limit 1;
    res := null; is_pre := false;
    if loc is not null then
      res := public.reserve_stock(v.id, loc, qty, interval '30 minutes', k || ':' || v.sku);
    elsif v.preorder_enabled then
      is_pre := true; any_pre := true;
    else
      raise exception 'insufficient_stock';
    end if;
    sub := sub + price.amount_minor * qty;
    lines := lines || jsonb_build_object('variant_id', v.id, 'sku', v.sku, 'title', v.title, 'option_label', v.option_label, 'steel_code', v.steel_code,
      'quantity', qty, 'unit_minor', price.amount_minor, 'price_id', price.price_id, 'preorder', is_pre,
      'days', case when is_pre then v.preorder_working_days end, 'reservation_id', res);
  end loop;

  if promo is not null then
    select percent into pct from public.discount_codes d where d.code = promo and d.active
      and (d.country is null or d.country = ctry) and d.valid_from <= now() and (d.valid_to is null or d.valid_to > now());
    if pct is null then raise exception 'bad_discount_code'; end if;
    disc := round(sub * pct / 100.0);
  end if;

  insert into public.orders (email, full_name, phone, ship_to, country, currency, currency_exponent, subtotal_minor, discount_minor, total_minor,
                             discount_code, idempotency_key, request_hash, access_token_hash, has_preorder)
  values (lower(p ->> 'email'), btrim(p ->> 'full_name'), nullif(left(p ->> 'phone', 40), ''),
          jsonb_build_object('line1', s ->> 'line1', 'line2', s ->> 'line2', 'city', s ->> 'city', 'region', left(s ->> 'region', 120), 'postcode', s ->> 'postcode'),
          ctry, m.currency, m.currency_exponent, sub, disc, sub - disc, promo, k, h, p ->> 'access_token_hash', any_pre)
  returning id into oid;
  insert into public.order_items (order_id, variant_id, sku, title, option_label, steel_code, quantity, unit_minor, line_minor, price_id, preorder, preorder_working_days, reservation_id)
    select oid, (l ->> 'variant_id')::uuid, l ->> 'sku', l ->> 'title', l ->> 'option_label', l ->> 'steel_code', (l ->> 'quantity')::int,
           (l ->> 'unit_minor')::bigint, (l ->> 'unit_minor')::bigint * (l ->> 'quantity')::int, (l ->> 'price_id')::uuid,
           (l ->> 'preorder')::boolean, (l ->> 'days')::smallint, (l ->> 'reservation_id')::uuid
    from jsonb_array_elements(lines) l;
  return app.order_summary(oid) || '{"replayed": false}';
end $$;

create function public.attach_provider_order(p_order uuid, p_provider_order_id text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  update public.orders set provider_order_id = p_provider_order_id
    where id = p_order and status = 'pending_payment' and (provider_order_id is null or provider_order_id = p_provider_order_id);
  if not found then raise exception 'order_not_open'; end if;
end $$;

-- Called just before capturing money: refuse if the stock hold has gone, so the buyer is not charged.
create function public.begin_capture(p_provider_order_id text) returns jsonb language plpgsql security definer set search_path = '' as $$
declare o public.orders;
begin
  select * into o from public.orders where provider_order_id = p_provider_order_id for update;
  if not found then raise exception 'unknown_order'; end if;
  if o.status <> 'pending_payment' then return app.order_summary(o.id) || '{"can_capture": false}'; end if;
  if exists (select 1 from public.order_items i join public.reservations r on r.id = i.reservation_id
             where i.order_id = o.id and (r.state <> 'active' or r.expires_at <= now())) then
    return app.order_summary(o.id) || '{"can_capture": false, "reason": "stock_hold_expired"}';
  end if;
  update public.reservations r set expires_at = greatest(r.expires_at, now() + interval '10 minutes')
    from public.order_items i where i.order_id = o.id and r.id = i.reservation_id;
  return app.order_summary(o.id) || '{"can_capture": true}';
end $$;

-- The single place where an order becomes paid. Safe to call any number of times.
create function public.record_capture(p_provider_order_id text, p_capture_id text, p_amount_minor bigint, p_currency text, p_status text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare o public.orders; i record; problem text; already public.payment_transactions;
begin
  if coalesce(p_capture_id, '') = '' or p_amount_minor is null or p_currency is null or p_status is null then raise exception 'bad_request'; end if;
  select * into o from public.orders where provider_order_id = p_provider_order_id for update;
  if not found then raise exception 'unknown_order'; end if;
  select * into already from public.payment_transactions where transaction_id = p_capture_id;
  if found then
    if already.order_id <> o.id then raise exception 'capture_belongs_to_another_order'; end if;
    return jsonb_build_object('result', 'duplicate', 'status', o.status, 'number', o.number);
  end if;
  if upper(p_status) <> 'COMPLETED' then
    return jsonb_build_object('result', 'not_completed', 'status', o.status, 'number', o.number);
  end if;
  insert into public.payment_transactions (transaction_id, order_id, kind, amount_minor, currency, status)
    values (p_capture_id, o.id, 'capture', p_amount_minor, upper(p_currency), 'COMPLETED');

  problem := case
    when upper(p_currency) <> o.currency then 'wrong_currency'
    when p_amount_minor <> o.total_minor then 'wrong_amount'
    when o.status in ('cancelled', 'expired') then 'paid_after_close'
    when o.status <> 'pending_payment' then 'second_payment'
  end;
  if problem is null then
    for i in select reservation_id from public.order_items where order_id = o.id and reservation_id is not null order by sku loop
      if public.commit_reservation(i.reservation_id) = 'needs_review' then problem := 'stock_hold_expired'; end if;
    end loop;
  end if;

  if problem is not null then
    -- A paid or fulfilled order keeps its history but is flagged; nothing is dispatched or confirmed automatically.
    update public.orders set status = case when status = 'fulfilled' then status else 'payment_review' end, review_reason = problem where id = o.id;
    perform app.notify(o.id, 'owner_alert', 'alert:' || p_capture_id, problem);
    return jsonb_build_object('result', 'review', 'reason', problem, 'status', 'payment_review', 'number', o.number);
  end if;
  update public.orders set status = 'paid', paid_at = now() where id = o.id;
  perform app.notify(o.id, 'customer_confirmation', 'confirm:' || o.id);
  perform app.notify(o.id, 'owner_paid', 'owner:' || o.id);
  return jsonb_build_object('result', 'paid', 'status', 'paid', 'number', o.number);
end $$;

create function public.record_reversal(p_capture_id text, p_reversal_id text, p_kind text, p_amount_minor bigint, p_currency text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare o public.orders; total_back bigint;
begin
  if p_kind not in ('refund', 'reversal') then raise exception 'bad_request'; end if;
  select x.* into o from public.orders x join public.payment_transactions t on t.order_id = x.id
    where t.transaction_id = p_capture_id and t.kind = 'capture' for update of x;
  -- Out of order: the capture is not recorded yet. Fail so PayPal sends the event again.
  if not found then raise exception 'capture_not_recorded'; end if;
  insert into public.payment_transactions (transaction_id, order_id, kind, amount_minor, currency, status)
    values (p_reversal_id, o.id, p_kind, p_amount_minor, upper(p_currency), 'COMPLETED') on conflict do nothing;
  if not found then return jsonb_build_object('result', 'duplicate', 'number', o.number); end if;
  select sum(amount_minor) into total_back from public.payment_transactions where order_id = o.id and kind in ('refund', 'reversal');
  update public.orders set status = case when total_back >= o.total_minor then 'refunded' else 'partially_refunded' end where id = o.id;
  perform app.notify(o.id, 'owner_alert', 'alert:' || p_reversal_id, p_kind);
  return jsonb_build_object('result', 'recorded', 'number', o.number);
end $$;

create function public.record_payment_event(p_provider text, p_event_id text, p_type text, p_result text) returns void
language sql security definer set search_path = '' as $$
  insert into public.payment_events (provider, event_id, event_type, result) values (p_provider, p_event_id, p_type, p_result)
  on conflict (provider, event_id) do nothing
$$;

create function public.expire_orders() returns int language plpgsql security definer set search_path = '' as $$
declare n int;
begin
  perform public.expire_reservations();
  update public.orders set status = 'expired' where status = 'pending_payment' and created_at < now() - interval '1 hour';
  get diagnostics n = row_count;
  return n;
end $$;

create function public.claim_notifications(p_limit int default 10) returns jsonb language plpgsql security definer set search_path = '' as $$
declare result jsonb;
begin
  with due as (
    select id from public.notification_outbox
    where (status = 'pending' and next_attempt_at <= now()) or (status = 'sending' and locked_until <= now())
    order by id limit least(greatest(p_limit, 1), 25) for update skip locked),
  claimed as (
    update public.notification_outbox n set status = 'sending', attempts = attempts + 1, locked_until = now() + interval '5 minutes'
    from due where n.id = due.id returning n.*)
  select coalesce(jsonb_agg(jsonb_build_object('id', c.id, 'kind', c.kind, 'note', c.note, 'dedupe_key', c.dedupe_key,
      'order', app.order_summary(o.id) || jsonb_build_object('email', o.email, 'full_name', o.full_name, 'phone', o.phone,
               'ship_to', o.ship_to, 'carrier', o.carrier, 'tracking_number', o.tracking_number)) order by c.id), '[]')
    into result from claimed c join public.orders o on o.id = c.order_id;
  return result;
end $$;

create function public.finish_notification(p_id bigint, p_ok boolean, p_detail text default null) returns text
language plpgsql security definer set search_path = '' as $$
declare s text;
begin
  update public.notification_outbox set
    status = case when p_ok then 'sent' when attempts >= 8 then 'dead' else 'pending' end,
    sent_at = case when p_ok then now() end,
    next_attempt_at = now() + interval '1 minute' * power(2, least(attempts, 8)),
    locked_until = null, last_error = case when p_ok then null else left(p_detail, 300) end
  where id = p_id and status = 'sending' returning status into s;
  if s is null then return 'ignored'; end if;
  insert into public.delivery_attempts (outbox_id, ok, detail) values (p_id, p_ok, left(p_detail, 300));
  return s;
end $$;

-- Guest order tracking: order number plus the secret token given at checkout.
create function public.track_order(p_number text, p_token_hash text) returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('number', number, 'status', status, 'created_at', created_at, 'carrier', carrier, 'tracking_number', tracking_number)
  from public.orders where number = p_number and access_token_hash = p_token_hash
$$;

create function app.can_see_orders() returns boolean language sql stable set search_path = '' as
  $$ select app.mfa() and app.has_role('owner', 'admin', 'staff_orders') $$;

create function public.admin_list_orders(p_status text default null, p_limit int default 25, p_offset int default 0)
returns jsonb language plpgsql stable set search_path = '' as $$
begin
  perform app.require(app.can_see_orders());
  return jsonb_build_object('total', (select count(*) from public.orders where p_status is null or status = p_status),
    'items', coalesce((select jsonb_agg(to_jsonb(x)) from (select id, number, status, review_reason, full_name, country, currency,
       currency_exponent, total_minor, has_preorder, created_at from public.orders where p_status is null or status = p_status
       order by created_at desc limit least(greatest(p_limit, 1), 100) offset greatest(p_offset, 0)) x), '[]'));
end $$;

create function public.admin_get_order(p_id uuid) returns jsonb language plpgsql stable set search_path = '' as $$
begin
  perform app.require(app.can_see_orders());
  return (select jsonb_build_object('order', to_jsonb(o) - 'access_token_hash' - 'request_hash' - 'idempotency_key',
      'items', (select jsonb_agg(to_jsonb(i) order by i.id) from public.order_items i where i.order_id = o.id),
      'transactions', coalesce((select jsonb_agg(to_jsonb(t) order by t.recorded_at) from public.payment_transactions t where t.order_id = o.id), '[]'),
      'notifications', coalesce((select jsonb_agg(jsonb_build_object('id', n.id, 'kind', n.kind, 'status', n.status, 'attempts', n.attempts,
          'last_error', n.last_error, 'sent_at', n.sent_at, 'log', coalesce((select jsonb_agg(jsonb_build_object('at', a.at, 'ok', a.ok, 'detail', a.detail) order by a.id)
             from public.delivery_attempts a where a.outbox_id = n.id), '[]')) order by n.id) from public.notification_outbox n where n.order_id = o.id), '[]'))
    from public.orders o where o.id = p_id);
end $$;

create function public.admin_mark_fulfilled(p_order uuid, p_carrier text, p_tracking text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform app.require(app.can_see_orders());
  -- Only a verified, exactly paid order can be dispatched.
  update public.orders set status = 'fulfilled', fulfilled_at = now(), carrier = nullif(left(p_carrier, 80), ''), tracking_number = nullif(left(p_tracking, 120), '')
    where id = p_order and status = 'paid';
  if not found then raise exception 'order_not_paid'; end if;
  perform app.notify(p_order, 'customer_dispatch', 'dispatch:' || p_order);
end $$;

create function public.admin_cancel_order(p_order uuid, p_reason text) returns void
language plpgsql security definer set search_path = '' as $$
declare i record;
begin
  perform app.require(app.is_owner());
  update public.orders set status = 'cancelled', review_reason = left(p_reason, 300) where id = p_order and status in ('pending_payment', 'payment_review');
  if not found then raise exception 'cannot_cancel'; end if;
  for i in select reservation_id from public.order_items where order_id = p_order and reservation_id is not null loop
    perform public.release_reservation(i.reservation_id);
  end loop;
end $$;

create function public.admin_retry_notification(p_id bigint) returns void language plpgsql security definer set search_path = '' as $$
begin
  perform app.require(app.can_see_orders());
  update public.notification_outbox set status = 'pending', attempts = 0, next_attempt_at = now() where id = p_id and status = 'dead';
  if not found then raise exception 'not_found'; end if;
end $$;

do $$ declare t text; begin
  foreach t in array array['discount_codes','orders','order_items','payment_transactions','payment_events','notification_outbox','delivery_attempts'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
    execute format('grant select on public.%I to authenticated', t);
    if t <> 'discount_codes' then
      execute format('create policy %I on public.%I for select to authenticated using (app.can_see_orders())', t || '_read', t);
    end if;
  end loop;
end $$;
revoke all on sequence public.order_number_seq from anon, authenticated;
grant insert, update on public.discount_codes to authenticated;
create policy discount_read on public.discount_codes for select to authenticated using (app.is_admin());
create policy discount_insert on public.discount_codes for insert to authenticated with check (app.is_owner());
create policy discount_update on public.discount_codes for update to authenticated using (app.is_owner()) with check (app.is_owner());

do $$ declare f record; begin
  for f in select p.oid::regprocedure as sig from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname in
    ('create_order','attach_provider_order','begin_capture','record_capture','record_reversal','record_payment_event','expire_orders',
     'claim_notifications','finish_notification','track_order') loop
    execute format('revoke execute on function %s from public, anon, authenticated', f.sig);
    execute format('grant execute on function %s to service_role', f.sig);
  end loop;
  for f in select p.oid::regprocedure as sig from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname in
    ('admin_list_orders','admin_get_order','admin_mark_fulfilled','admin_cancel_order','admin_retry_notification') loop
    execute format('revoke execute on function %s from public, anon', f.sig);
    execute format('grant execute on function %s to authenticated', f.sig);
  end loop;
end $$;
revoke execute on function app.notify(uuid, text, text, text), app.order_summary(uuid), app.audit_order() from public;

-- Public price and availability by SKU for one destination country. Stock quantities are not revealed.
create function public.storefront_prices(p_country text, p_skus text[]) returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('sku', v.sku,
      'price', case when r.price_id is not null then jsonb_build_object('amount_minor', r.amount_minor, 'currency', r.currency, 'exponent', r.currency_exponent) end,
      'availability', case
          when r.price_id is null then 'enquire'
          when exists (select 1 from public.inventory_balances b where b.variant_id = v.id and b.on_hand > b.reserved) then 'in_stock'
          when v.preorder_enabled then 'preorder'
          else 'out_of_stock' end,
      'preorder_working_days', case when v.preorder_enabled then v.preorder_working_days end) order by v.sku), '[]')
  from public.variants v
  join public.products p on p.id = v.product_id and p.status = 'published'
  left join lateral public.resolve_price(v.id, p_country, 1, null) r on true
  where v.status = 'active' and v.sku = any (p_skus[1:50])
$$;
grant execute on function public.storefront_prices(text, text[]) to anon, authenticated, service_role;
