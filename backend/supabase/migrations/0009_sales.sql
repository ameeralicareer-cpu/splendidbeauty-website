-- CRM, enquiries, trade accounts and prices, quotations, samples, bulk and private-label orders, mail queue.
-- Every table here is closed to direct access: only the functions below read or write, and each checks the caller.

create function app.can_sell() returns boolean language sql stable set search_path = '' as
  $$ select app.mfa() and app.has_role('owner', 'admin', 'staff_orders') $$;

-- ---------- CRM ----------
create table public.accounts (
  id uuid primary key default gen_random_uuid(),
  kind text not null default 'trade' check (kind in ('retail', 'trade', 'distributor', 'academy', 'private_label', 'rep', 'ambassador', 'affiliate', 'other')),
  name text not null check (length(btrim(name)) between 2 and 200),
  contact_name text check (length(contact_name) <= 200),
  email text not null check (email = lower(email) and length(email) <= 200),
  phone text check (length(phone) <= 40),
  country char(2) check (country ~ '^[A-Z]{2}$'),
  website text check (length(website) <= 300),
  stage text not null default 'new' check (stage in ('new', 'contacted', 'qualified', 'quoted', 'negotiating', 'won', 'repeat', 'lost')),
  business_id uuid unique references public.businesses (id),
  created_at timestamptz not null default now(), updated_at timestamptz not null default now()
);
create unique index accounts_email on public.accounts (email);
create table public.account_activities (
  id bigint generated always as identity primary key,
  account_id uuid not null references public.accounts (id),
  type text not null check (type in ('note', 'call', 'email', 'meeting', 'negotiation', 'sample', 'system')),
  body text not null check (length(body) between 1 and 4000),
  actor uuid, at timestamptz not null default now()
);
create index on public.account_activities (account_id, id desc);
create trigger activities_append_only before update or delete on public.account_activities for each row execute function app.append_only();
create table public.follow_ups (
  id uuid primary key default gen_random_uuid(),
  account_id uuid not null references public.accounts (id),
  due_on date not null, note text not null check (length(note) between 1 and 1000),
  done_at timestamptz, created_by uuid default auth.uid(), created_at timestamptz not null default now()
);
create index on public.follow_ups (due_on) where done_at is null;

create sequence public.enquiry_number_seq start 1001;
create table public.enquiries (
  id uuid primary key default gen_random_uuid(),
  number text not null unique default 'SBE-' || nextval('public.enquiry_number_seq'),
  kind text not null check (kind in ('general', 'wholesale', 'quote', 'oem', 'sample', 'academy', 'distributor', 'rep', 'ambassador', 'affiliate')),
  account_id uuid not null references public.accounts (id),
  country char(2), message text check (length(message) <= 4000),
  details jsonb not null default '{}' check (length(details::text) <= 6000),
  items jsonb not null default '[]' check (jsonb_typeof(items) = 'array' and jsonb_array_length(items) <= 100),
  status text not null default 'new' check (status in ('new', 'in_progress', 'quoted', 'converted', 'closed')),
  created_at timestamptz not null default now()
);
create index on public.enquiries (status, created_at desc);

-- ---------- queued messages that are not tied to a retail order ----------
create table public.mail_queue (
  id bigint generated always as identity primary key,
  dedupe_key text not null unique,
  kind text not null,
  to_email text,                       -- null means the shop owner
  payload jsonb not null default '{}',
  status text not null default 'pending' check (status in ('pending', 'sending', 'sent', 'dead')),
  attempts int not null default 0,
  next_attempt_at timestamptz not null default now(),
  locked_until timestamptz, last_error text,
  created_at timestamptz not null default now(), sent_at timestamptz
);
create index on public.mail_queue (next_attempt_at) where status in ('pending', 'sending');
create function app.mail(p_kind text, p_key text, p_to text, p_payload jsonb) returns void language sql security definer set search_path = '' as $$
  insert into public.mail_queue (kind, dedupe_key, to_email, payload) values (p_kind, p_key, p_to, p_payload) on conflict (dedupe_key) do nothing
$$;

-- ---------- customer-specific prices ----------
create table public.business_prices (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses (id),
  variant_id uuid not null references public.variants (id),
  country char(2) not null, currency char(3) not null,
  min_qty int not null default 1 check (min_qty between 1 and 100000),
  amount_minor bigint not null check (amount_minor > 0),
  state text not null default 'draft' check (state in ('draft', 'approved', 'retired')),
  approved_by uuid, approved_at timestamptz, created_at timestamptz not null default now(),
  foreign key (country, currency) references public.markets (country, currency)
);
create unique index one_approved_business_price on public.business_prices (business_id, variant_id, country, min_qty) where state = 'approved';
create trigger audit_business_prices after insert or update or delete on public.business_prices for each row execute function app.audit();

-- The price a particular trade customer pays: their own approved price, else the approved trade price. Never guessed.
create function app.trade_unit(p_variant uuid, p_country text, p_qty int, p_business uuid)
returns table (amount_minor bigint, source text) language sql stable security definer set search_path = '' as $$
  select x.amount_minor, x.source from (
    select b.amount_minor, 'customer'::text as source, 1 as rank, b.min_qty
      from public.business_prices b join public.markets m on m.country = b.country and m.currency = b.currency and m.supported
      where b.business_id = p_business and b.variant_id = p_variant and b.country = p_country and b.state = 'approved' and b.min_qty <= p_qty
    union all
    select mp.amount_minor, 'trade', 2, mp.min_qty
      from public.market_prices mp join public.markets m on m.country = mp.country and m.currency = mp.currency and m.supported
      where mp.variant_id = p_variant and mp.country = p_country and mp.tier = 'trade' and mp.state = 'approved' and mp.min_qty <= p_qty
        and mp.valid_from <= now() and (mp.valid_to is null or mp.valid_to > now())
  ) x order by x.rank, x.min_qty desc limit 1
$$;

-- ---------- quotations ----------
create sequence public.quotation_number_seq start 1;
create table public.quotations (
  id uuid primary key default gen_random_uuid(),
  number text not null unique default 'SBQ-' || to_char(now(), 'YYYY') || '-' || lpad(nextval('public.quotation_number_seq')::text, 4, '0'),
  account_id uuid not null references public.accounts (id),
  business_id uuid references public.businesses (id),
  enquiry_id uuid references public.enquiries (id),
  country char(2) not null, currency char(3) not null, currency_exponent smallint not null,
  status text not null default 'draft' check (status in ('draft', 'approved', 'sent', 'accepted', 'declined', 'expired', 'cancelled')),
  discount_minor bigint not null default 0 check (discount_minor >= 0),
  total_minor bigint not null default 0 check (total_minor >= 0),
  notes text check (length(notes) <= 2000),
  valid_until date not null default current_date + 30,
  created_by uuid default auth.uid(), created_at timestamptz not null default now(),
  approved_by uuid, approved_at timestamptz, sent_at timestamptz, decided_at timestamptz,
  foreign key (country, currency) references public.markets (country, currency)
);
create index on public.quotations (account_id, created_at desc);
create table public.quotation_lines (
  id bigint generated always as identity primary key,
  quotation_id uuid not null references public.quotations (id),
  position int not null,
  variant_id uuid references public.variants (id),
  sku text, description text not null check (length(description) between 2 and 300),
  specification text check (length(specification) <= 1000),
  image_path text check (image_path ~ '^/(images|media)/[A-Za-z0-9_./ -]+$' and image_path not like '%..%'),
  quantity int not null check (quantity between 1 and 100000),
  unit_minor bigint check (unit_minor > 0),
  price_source text not null default 'manual' check (price_source in ('customer', 'trade', 'manual', 'missing'))
);
create index on public.quotation_lines (quotation_id, position);
create trigger audit_quotations after insert or update or delete on public.quotations for each row execute function app.audit();
-- Once a quotation leaves draft, its figures cannot change.
create function app.protect_quote_lines() returns trigger language plpgsql set search_path = '' as $$
begin
  if (select status from public.quotations where id = coalesce(new.quotation_id, old.quotation_id)) <> 'draft'
    then raise exception 'quotation_locked'; end if;
  return coalesce(new, old);
end $$;
create trigger protect_quote_lines before insert or update or delete on public.quotation_lines for each row execute function app.protect_quote_lines();
create function app.protect_quote() returns trigger language plpgsql set search_path = '' as $$
begin
  if tg_op = 'DELETE' then raise exception 'quotations are never deleted'; end if;
  if old.status <> 'draft' and (new.number, new.currency, new.total_minor, new.discount_minor, new.country, new.account_id, new.valid_until)
     is distinct from (old.number, old.currency, old.total_minor, old.discount_minor, old.country, old.account_id, old.valid_until)
  then raise exception 'quotation_locked'; end if;
  return new;
end $$;
create trigger protect_quote before update or delete on public.quotations for each row execute function app.protect_quote();

create function app.retotal(p_quote uuid) returns void language plpgsql security definer set search_path = '' as $$
declare sub bigint;
begin
  select coalesce(sum(unit_minor * quantity), 0) into sub from public.quotation_lines where quotation_id = p_quote;
  update public.quotations set discount_minor = least(discount_minor, sub), total_minor = sub - least(discount_minor, sub) where id = p_quote;
end $$;

-- Adds catalogue or free-text lines to a draft. A catalogue line takes the customer's approved price, or stays unpriced.
create function app.add_quote_lines(p_quote uuid, p_lines jsonb) returns void language plpgsql security definer set search_path = '' as $$
declare q public.quotations; l jsonb; v record; unit record; qty int; n int := 0; manual bigint;
begin
  select * into q from public.quotations where id = p_quote;
  if jsonb_typeof(p_lines) is distinct from 'array' or jsonb_array_length(p_lines) > 100 then raise exception 'bad_items'; end if;
  for l in select * from jsonb_array_elements(p_lines) loop
    n := n + 1;
    if coalesce(l ->> 'quantity', '') !~ '^[0-9]{1,6}$' then raise exception 'bad_quantity'; end if;
    qty := (l ->> 'quantity')::int;
    manual := case when coalesce(l ->> 'unit_minor', '') ~ '^[0-9]{1,12}$' then (l ->> 'unit_minor')::bigint end;
    v := null; unit := null;
    if nullif(l ->> 'sku', '') is not null then
      select va.id, va.sku, va.option_label, va.size, p.title,
             (select path from public.product_media where product_id = p.id and path ~ '\.(jpg|jpeg|png|webp)$' order by position limit 1) as image
        into v from public.variants va join public.products p on p.id = va.product_id where va.sku = l ->> 'sku' and va.status = 'active';
      if v.id is null then raise exception 'unknown_item'; end if;
      select * into unit from app.trade_unit(v.id, q.country, qty, q.business_id);
    end if;
    insert into public.quotation_lines (quotation_id, position, variant_id, sku, description, specification, image_path, quantity, unit_minor, price_source)
    values (p_quote, n, v.id, v.sku,
      left(coalesce(nullif(btrim(l ->> 'description'), ''), v.title), 300),
      left(coalesce(nullif(btrim(l ->> 'specification'), ''), concat_ws(', ', v.option_label, v.size)), 1000),
      v.image, qty, coalesce(manual, unit.amount_minor),
      case when manual is not null then 'manual' when unit.amount_minor is not null then unit.source else 'missing' end);
  end loop;
  perform app.retotal(p_quote);
end $$;

create function app.new_quote(p_account uuid, p_business uuid, p_enquiry uuid, p_country text, p_lines jsonb) returns uuid
language plpgsql security definer set search_path = '' as $$
declare m public.markets; q uuid;
begin
  select * into m from public.markets where country = upper(p_country) and supported;
  if not found then raise exception 'country_not_supported'; end if;
  insert into public.quotations (account_id, business_id, enquiry_id, country, currency, currency_exponent)
    values (p_account, p_business, p_enquiry, m.country, m.currency, m.currency_exponent) returning id into q;
  perform app.add_quote_lines(q, p_lines);
  return q;
end $$;

create function app.quote_json(p_quote uuid) returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('id', q.id, 'number', q.number, 'status', q.status, 'country', q.country, 'currency', q.currency,
    'exponent', q.currency_exponent, 'discount_minor', q.discount_minor, 'total_minor', q.total_minor, 'notes', q.notes,
    'valid_until', q.valid_until, 'created_at', q.created_at, 'account_id', q.account_id,
    'customer', jsonb_build_object('name', a.name, 'contact_name', a.contact_name, 'email', a.email, 'country', a.country),
    'lines', coalesce((select jsonb_agg(jsonb_build_object('sku', sku, 'description', description, 'specification', specification, 'image_path', image_path,
        'quantity', quantity, 'unit_minor', unit_minor, 'price_source', price_source) order by position, id) from public.quotation_lines where quotation_id = q.id), '[]'))
  from public.quotations q join public.accounts a on a.id = q.account_id where q.id = p_quote
$$;

-- ---------- samples, bulk and private-label orders ----------
create sequence public.trade_order_number_seq start 1001;
create table public.trade_orders (
  id uuid primary key default gen_random_uuid(),
  number text not null unique default 'SBW-' || nextval('public.trade_order_number_seq'),
  kind text not null check (kind in ('sample', 'bulk', 'private_label')),
  account_id uuid not null references public.accounts (id),
  business_id uuid references public.businesses (id),
  quotation_id uuid unique references public.quotations (id),
  title text not null check (length(title) between 2 and 200),
  spec jsonb not null default '{}' check (length(spec::text) <= 6000),
  currency char(3), currency_exponent smallint not null default 2,
  total_minor bigint not null default 0 check (total_minor >= 0),
  advance_percent smallint not null default 50 check (advance_percent between 0 and 100),
  stage text not null,
  due_on date, carrier text, tracking_number text,
  partner_id uuid,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  check (kind = 'sample' or (currency is not null and total_minor > 0))
);
create index on public.trade_orders (account_id, created_at desc);
create table public.trade_payments (
  id bigint generated always as identity primary key,
  trade_order_id uuid not null references public.trade_orders (id),
  amount_minor bigint not null check (amount_minor <> 0),
  reference text not null check (length(reference) between 2 and 200),
  received_on date not null default current_date,
  recorded_by uuid default auth.uid(), recorded_at timestamptz not null default now(),
  unique (trade_order_id, reference)
);
create trigger trade_payments_append_only before update or delete on public.trade_payments for each row execute function app.append_only();
create trigger audit_trade_orders after insert or update or delete on public.trade_orders for each row execute function app.audit();
create trigger audit_trade_payments after insert on public.trade_payments for each row execute function app.audit();

create function app.stages(p_kind text) returns text[] language sql immutable set search_path = '' as $$
  select case p_kind
    when 'sample' then array['requested', 'preparing', 'dispatched', 'closed']
    when 'bulk' then array['awaiting_advance', 'in_production', 'ready_to_ship', 'shipped', 'completed']
    else array['specification', 'sample_preparing', 'sample_dispatched', 'sample_approved', 'awaiting_advance', 'in_production', 'ready_to_ship', 'shipped', 'completed']
  end
$$;
create function app.trade_paid(p_order uuid) returns bigint language sql stable security definer set search_path = '' as
  $$ select coalesce(sum(amount_minor), 0)::bigint from public.trade_payments where trade_order_id = p_order $$;
create function app.trade_json(p_order uuid) returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('id', o.id, 'number', o.number, 'kind', o.kind, 'title', o.title, 'stage', o.stage, 'stages', app.stages(o.kind),
    'currency', o.currency, 'exponent', o.currency_exponent, 'total_minor', o.total_minor,
    'advance_due_minor', round(o.total_minor * o.advance_percent / 100.0)::bigint, 'paid_minor', app.trade_paid(o.id),
    'due_on', o.due_on, 'carrier', o.carrier, 'tracking_number', o.tracking_number, 'spec', o.spec, 'created_at', o.created_at,
    'account_id', o.account_id, 'customer', (select name from public.accounts where id = o.account_id))
  from public.trade_orders o where o.id = p_order
$$;

-- An accepted quotation becomes a bulk or private-label order.
create function app.accept_quote(p_quote uuid, p_kind text) returns uuid language plpgsql security definer set search_path = '' as $$
declare q public.quotations; o uuid;
begin
  select * into q from public.quotations where id = p_quote for update;
  if not found then raise exception 'not_found'; end if;
  if q.status <> 'sent' then raise exception 'quotation_not_open'; end if;
  if q.valid_until < current_date then raise exception 'quotation_expired'; end if;
  if p_kind not in ('bulk', 'private_label') then raise exception 'bad_request'; end if;
  update public.quotations set status = 'accepted', decided_at = now() where id = p_quote;
  insert into public.trade_orders (kind, account_id, business_id, quotation_id, title, currency, currency_exponent, total_minor, stage)
    values (p_kind, q.account_id, q.business_id, q.id, 'Order from ' || q.number, q.currency, q.currency_exponent, q.total_minor, (app.stages(p_kind))[1])
    returning id into o;
  update public.accounts set stage = case when stage in ('won', 'repeat') then 'repeat' else 'won' end, updated_at = now() where id = q.account_id;
  update public.enquiries set status = 'converted' where id = q.enquiry_id;
  return o;
end $$;

-- ---------- public submission (server key only, after rate limiting) ----------
create function app.account_for(p_email text, p_name text, p_contact text, p_phone text, p_country text, p_website text, p_kind text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare a uuid;
begin
  select id into a from public.accounts where email = lower(p_email);
  if a is null then
    insert into public.accounts (kind, name, contact_name, email, phone, country, website)
      values (p_kind, left(p_name, 200), nullif(left(p_contact, 200), ''), lower(p_email), nullif(left(p_phone, 40), ''),
              case when upper(p_country) ~ '^[A-Z]{2}$' then upper(p_country) end, nullif(left(p_website, 300), ''))
      on conflict (email) do update set updated_at = now() returning id into a;
  end if;  -- an existing profile is never overwritten by a public form
  return a;
end $$;

create function public.submit_enquiry(p jsonb) returns jsonb language plpgsql security definer set search_path = '' as $$
declare a uuid; e public.enquiries; k text := coalesce(p ->> 'kind', ''); mail text := lower(btrim(coalesce(p ->> 'email', '')));
  who text := btrim(coalesce(p ->> 'name', '')); items jsonb := coalesce(p -> 'items', '[]');
begin
  if mail !~ '^[^@\s]{1,100}@[^@\s]{1,100}\.[^@\s]{2,30}$' then raise exception 'bad_email'; end if;
  if length(who) not between 2 and 200 or k not in ('general', 'wholesale', 'quote', 'oem', 'sample', 'academy', 'distributor', 'rep', 'ambassador', 'affiliate')
    then raise exception 'bad_request'; end if;
  a := app.account_for(mail, coalesce(nullif(btrim(p ->> 'company'), ''), who), who, p ->> 'phone', p ->> 'country', p ->> 'website',
         case k when 'oem' then 'private_label' when 'academy' then 'academy' when 'distributor' then 'distributor' when 'rep' then 'rep'
                when 'ambassador' then 'ambassador' when 'affiliate' then 'affiliate' when 'general' then 'retail' else 'trade' end);
  insert into public.enquiries (kind, account_id, country, message, details, items)
    values (k, a, case when upper(p ->> 'country') ~ '^[A-Z]{2}$' then upper(p ->> 'country') end, left(p ->> 'message', 4000), coalesce(p -> 'details', '{}'), items)
    returning * into e;
  insert into public.account_activities (account_id, type, body) values (a, 'system', 'Enquiry ' || e.number || ' received (' || k || ')');
  perform app.mail('enquiry_owner', 'enq-owner:' || e.id, null, jsonb_build_object('number', e.number, 'kind', k, 'name', who, 'email', mail,
    'company', p ->> 'company', 'country', e.country, 'message', e.message));
  perform app.mail('enquiry_ack', 'enq-ack:' || e.id, mail, jsonb_build_object('number', e.number, 'name', who));
  return jsonb_build_object('number', e.number);
end $$;

-- ---------- trade portal (signed-in customer) ----------
create function app.my_business() returns uuid language sql stable security definer set search_path = '' as $$
  select m.business_id from public.business_memberships m join public.businesses b on b.id = m.business_id
  where m.user_id = auth.uid() and b.status = 'approved' order by b.created_at limit 1
$$;

create function public.trade_apply(p jsonb) returns jsonb language plpgsql security definer set search_path = '' as $$
declare b uuid; a uuid; mail text; k text := coalesce(p ->> 'kind', 'trade');
begin
  if auth.uid() is null then raise exception 'sign_in_required'; end if;
  select lower(email) into mail from auth.users where id = auth.uid();
  if exists (select 1 from public.business_memberships where user_id = auth.uid()) then raise exception 'already_applied'; end if;
  if k not in ('trade', 'distributor', 'academy', 'private_label') then raise exception 'bad_request'; end if;
  b := public.create_business(btrim(coalesce(p ->> 'company', '')), k, left(p ->> 'message', 2000));
  a := app.account_for(mail, p ->> 'company', p ->> 'name', p ->> 'phone', p ->> 'country', p ->> 'website', k);
  update public.accounts set business_id = b, updated_at = now() where id = a and business_id is null;
  insert into public.account_activities (account_id, type, body) values (a, 'system', 'Trade account application received');
  perform app.mail('enquiry_owner', 'trade-app:' || b, null, jsonb_build_object('number', 'trade application', 'kind', k, 'name', p ->> 'name',
    'email', mail, 'company', p ->> 'company', 'country', p ->> 'country', 'message', p ->> 'message'));
  return jsonb_build_object('status', 'pending');
end $$;

create function public.trade_me() returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  if auth.uid() is null then raise exception 'sign_in_required'; end if;
  return jsonb_build_object('business', (select jsonb_build_object('name', b.name, 'kind', b.kind, 'status', b.status)
      from public.business_memberships m join public.businesses b on b.id = m.business_id where m.user_id = auth.uid() order by (b.status = 'approved') desc, b.created_at limit 1),
    'markets', (select coalesce(jsonb_agg(jsonb_build_object('country', country, 'currency', currency, 'exponent', currency_exponent) order by country), '[]') from public.markets where supported));
end $$;

create function public.trade_catalogue(p_country text) returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare b uuid := app.my_business(); c text := upper(p_country);
begin
  if b is null then raise exception 'trade_account_required'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('sku', v.sku, 'title', p.title, 'option_label', v.option_label,
      'tiers', (select coalesce(jsonb_agg(jsonb_build_object('min_qty', q.min_qty, 'unit_minor', u.amount_minor) order by q.min_qty), '[]')
                from (select min_qty from public.market_prices where variant_id = v.id and country = c and tier = 'trade' and state = 'approved'
                      union select min_qty from public.business_prices where business_id = b and variant_id = v.id and country = c and state = 'approved') q,
                lateral app.trade_unit(v.id, c, q.min_qty, b) u)) order by p.code, v.sku)
    from public.variants v join public.products p on p.id = v.product_id where v.status = 'active' and p.status = 'published'), '[]');
end $$;

create function public.trade_request_quote(p jsonb) returns jsonb language plpgsql security definer set search_path = '' as $$
declare b uuid := app.my_business(); a public.accounts; q uuid; lines jsonb;
begin
  if b is null then raise exception 'trade_account_required'; end if;
  select * into a from public.accounts where business_id = b;
  if not found then raise exception 'not_found'; end if;
  if (select count(*) from public.quotations where business_id = b and status = 'draft') >= 10 then raise exception 'too_many_applications'; end if;
  -- Only product and quantity are taken from the customer; never a price.
  select coalesce(jsonb_agg(jsonb_build_object('sku', x ->> 'sku', 'quantity', x ->> 'quantity')), '[]') into lines
    from jsonb_array_elements(coalesce(p -> 'items', '[]')) x where coalesce(x ->> 'sku', '') <> '';
  if jsonb_array_length(lines) = 0 then raise exception 'bad_items'; end if;
  q := app.new_quote(a.id, b, null, p ->> 'country', lines);
  update public.accounts set stage = case when stage in ('won', 'repeat') then stage else 'quoted' end, updated_at = now() where id = a.id;
  perform app.mail('enquiry_owner', 'quote-req:' || q, null, jsonb_build_object('number', (select number from public.quotations where id = q),
    'kind', 'quotation request', 'name', a.name, 'email', a.email));
  return jsonb_build_object('number', (select number from public.quotations where id = q), 'status', 'draft');
end $$;

-- A customer sees a quotation's figures only after the owner has sent it.
create function public.trade_history() returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare b uuid := app.my_business();
begin
  if b is null then raise exception 'trade_account_required'; end if;
  return jsonb_build_object(
    'quotations', coalesce((select jsonb_agg(jsonb_build_object('id', id, 'number', number, 'status', case when status = 'approved' then 'draft' else status end,
        'currency', currency, 'exponent', currency_exponent, 'total_minor', case when status in ('sent', 'accepted', 'declined', 'expired') then total_minor end,
        'valid_until', valid_until, 'created_at', created_at) order by created_at desc) from public.quotations where business_id = b), '[]'),
    'orders', coalesce((select jsonb_agg(app.trade_json(id) - 'spec' - 'account_id' order by created_at desc) from public.trade_orders where business_id = b), '[]'));
end $$;

create function public.trade_get_quote(p_id uuid) returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  if not exists (select 1 from public.quotations where id = p_id and business_id = app.my_business() and status in ('sent', 'accepted', 'declined', 'expired'))
    then raise exception 'not_found'; end if;
  return app.quote_json(p_id);
end $$;

create function public.trade_decide_quote(p_id uuid, p_accept boolean) returns jsonb language plpgsql security definer set search_path = '' as $$
declare o uuid;
begin
  if not exists (select 1 from public.quotations where id = p_id and business_id = app.my_business()) then raise exception 'not_found'; end if;
  if p_accept then
    o := app.accept_quote(p_id, 'bulk');
    perform app.mail('enquiry_owner', 'quote-yes:' || p_id, null, jsonb_build_object('number', (select number from public.quotations where id = p_id), 'kind', 'quotation accepted'));
    return jsonb_build_object('status', 'accepted', 'order_number', (select number from public.trade_orders where id = o));
  end if;
  update public.quotations set status = 'declined', decided_at = now() where id = p_id and status = 'sent';
  if not found then raise exception 'quotation_not_open'; end if;
  return jsonb_build_object('status', 'declined');
end $$;

-- ---------- admin ----------
create function public.admin_crm_list(p_search text default null, p_stage text default null) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  perform app.require(app.can_sell());
  return jsonb_build_object(
    'accounts', coalesce((select jsonb_agg(to_jsonb(x)) from (select a.id, a.kind, a.name, a.email, a.country, a.stage, b.status as trade_status,
        (select min(due_on) from public.follow_ups f where f.account_id = a.id and f.done_at is null) as next_follow_up,
        (select count(*) from public.trade_orders t where t.account_id = a.id and t.kind <> 'sample') as orders
      from public.accounts a left join public.businesses b on b.id = a.business_id
      where (p_stage is null or a.stage = p_stage) and (p_search is null or a.name ilike '%' || p_search || '%' or a.email ilike '%' || p_search || '%')
      order by a.updated_at desc limit 100) x), '[]'),
    'pipeline', coalesce((select jsonb_object_agg(stage, n) from (select stage, count(*) as n from public.accounts group by stage) s), '{}'),
    'due', coalesce((select jsonb_agg(to_jsonb(y)) from (select f.id, f.due_on, f.note, a.id as account_id, a.name from public.follow_ups f
        join public.accounts a on a.id = f.account_id where f.done_at is null and f.due_on <= current_date order by f.due_on limit 50) y), '[]'),
    'enquiries', coalesce((select jsonb_agg(to_jsonb(z)) from (select e.id, e.number, e.kind, e.status, e.country, e.created_at, a.id as account_id, a.name
        from public.enquiries e join public.accounts a on a.id = e.account_id order by (e.status = 'new') desc, e.created_at desc limit 50) z), '[]'));
end $$;

create function public.admin_crm_get(p_id uuid) returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  perform app.require(app.can_sell());
  return (select jsonb_build_object('account', to_jsonb(a),
      'trade', (select jsonb_build_object('id', id, 'status', status, 'kind', kind) from public.businesses where id = a.business_id),
      'activities', coalesce((select jsonb_agg(jsonb_build_object('type', type, 'body', body, 'at', at) order by id desc) from public.account_activities where account_id = a.id), '[]'),
      'follow_ups', coalesce((select jsonb_agg(jsonb_build_object('id', id, 'due_on', due_on, 'note', note, 'done_at', done_at) order by done_at nulls first, due_on) from public.follow_ups where account_id = a.id), '[]'),
      'enquiries', coalesce((select jsonb_agg(to_jsonb(e) order by e.created_at desc) from public.enquiries e where e.account_id = a.id), '[]'),
      'quotations', coalesce((select jsonb_agg(jsonb_build_object('id', id, 'number', number, 'status', status, 'currency', currency, 'exponent', currency_exponent, 'total_minor', total_minor) order by created_at desc) from public.quotations where account_id = a.id), '[]'),
      'orders', coalesce((select jsonb_agg(app.trade_json(t.id) order by t.created_at desc) from public.trade_orders t where t.account_id = a.id), '[]'),
      'prices', coalesce((select jsonb_agg(jsonb_build_object('id', bp.id, 'sku', v.sku, 'country', bp.country, 'currency', bp.currency, 'min_qty', bp.min_qty,
          'amount_minor', bp.amount_minor, 'state', bp.state) order by v.sku, bp.min_qty) from public.business_prices bp join public.variants v on v.id = bp.variant_id
          where bp.business_id = a.business_id and bp.state <> 'retired'), '[]'))
    from public.accounts a where a.id = p_id);
end $$;

create function public.admin_crm_save(p jsonb) returns uuid language plpgsql security definer set search_path = '' as $$
declare a uuid := nullif(p ->> 'id', '')::uuid;
begin
  perform app.require(app.can_sell());
  if a is null then
    insert into public.accounts (kind, name, contact_name, email, phone, country, website)
      values (coalesce(p ->> 'kind', 'trade'), p ->> 'name', p ->> 'contact_name', lower(p ->> 'email'), p ->> 'phone', nullif(upper(p ->> 'country'), ''), p ->> 'website')
      returning id into a;
  else
    update public.accounts set kind = coalesce(p ->> 'kind', kind), name = coalesce(p ->> 'name', name), contact_name = coalesce(p ->> 'contact_name', contact_name),
      phone = coalesce(p ->> 'phone', phone), country = coalesce(nullif(upper(p ->> 'country'), ''), country), website = coalesce(p ->> 'website', website),
      stage = coalesce(p ->> 'stage', stage), updated_at = now() where id = a;
    if not found then raise exception 'not_found'; end if;
  end if;
  return a;
end $$;

create function public.admin_crm_note(p_account uuid, p_type text, p_body text, p_follow_up date default null) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform app.require(app.can_sell());
  insert into public.account_activities (account_id, type, body, actor) values (p_account, p_type, p_body, auth.uid());
  if p_follow_up is not null then insert into public.follow_ups (account_id, due_on, note) values (p_account, p_follow_up, left(p_body, 1000)); end if;
  update public.accounts set updated_at = now(), stage = case when stage = 'new' and p_type in ('call', 'email', 'meeting') then 'contacted' else stage end where id = p_account;
end $$;

create function public.admin_follow_up_done(p_id uuid) returns void language plpgsql security definer set search_path = '' as $$
begin
  perform app.require(app.can_sell());
  update public.follow_ups set done_at = now() where id = p_id and done_at is null;
  if not found then raise exception 'not_found'; end if;
end $$;

create function public.admin_enquiry_status(p_id uuid, p_status text) returns void language plpgsql security definer set search_path = '' as $$
begin
  perform app.require(app.can_sell());
  update public.enquiries set status = p_status where id = p_id;
  if not found then raise exception 'not_found'; end if;
end $$;

create function public.admin_review_trade(p_business uuid, p_status text) returns void language plpgsql security definer set search_path = '' as $$
declare mail text;
begin
  perform app.require(app.is_admin());
  perform public.review_business(p_business, p_status);
  select email into mail from public.accounts where business_id = p_business;
  if mail is not null and p_status in ('approved', 'rejected') then
    perform app.mail('trade_decision', 'trade-' || p_status || ':' || p_business, mail, jsonb_build_object('status', p_status));
  end if;
end $$;

create function public.admin_business_price(p_account uuid, p_sku text, p_country text, p_min_qty int, p_amount bigint) returns uuid
language plpgsql security definer set search_path = '' as $$
declare b uuid; v uuid; m public.markets; i uuid;
begin
  perform app.require(app.is_admin());
  select business_id into b from public.accounts where id = p_account;
  if b is null then raise exception 'trade_account_required'; end if;
  select id into v from public.variants where sku = p_sku;
  if v is null then raise exception 'unknown_item'; end if;
  select * into m from public.markets where country = upper(p_country);
  if not found then raise exception 'unknown_market'; end if;
  insert into public.business_prices (business_id, variant_id, country, currency, min_qty, amount_minor)
    values (b, v, m.country, m.currency, p_min_qty, p_amount) returning id into i;
  return i;
end $$;

create function public.admin_business_price_state(p_id uuid, p_state text) returns void language plpgsql security definer set search_path = '' as $$
declare r public.business_prices;
begin
  perform app.require(app.is_owner());
  select * into r from public.business_prices where id = p_id for update;
  if not found then raise exception 'not_found'; end if;
  if p_state = 'approved' and r.state = 'draft' then
    update public.business_prices set state = 'retired' where business_id = r.business_id and variant_id = r.variant_id and country = r.country and min_qty = r.min_qty and state = 'approved';
    update public.business_prices set state = 'approved', approved_by = auth.uid(), approved_at = now() where id = p_id;
  elsif p_state = 'retired' then
    update public.business_prices set state = 'retired' where id = p_id;
  else raise exception 'bad_request';
  end if;
end $$;

create function public.admin_quote_list(p_status text default null) returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  perform app.require(app.can_sell());
  return coalesce((select jsonb_agg(to_jsonb(x)) from (select q.id, q.number, q.status, q.currency, q.currency_exponent, q.total_minor, q.valid_until, a.name as customer,
      exists (select 1 from public.quotation_lines l where l.quotation_id = q.id and l.unit_minor is null) as needs_prices
    from public.quotations q join public.accounts a on a.id = q.account_id where p_status is null or q.status = p_status order by q.created_at desc limit 100) x), '[]');
end $$;
create function public.admin_quote_get(p_id uuid) returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  perform app.require(app.can_sell());
  return app.quote_json(p_id);
end $$;
-- Draft from an enquiry (its items) or from lines given by staff.
create function public.admin_quote_create(p jsonb) returns uuid language plpgsql security definer set search_path = '' as $$
declare e public.enquiries; a public.accounts; q uuid; lines jsonb;
begin
  perform app.require(app.can_sell());
  if nullif(p ->> 'enquiry_id', '') is not null then
    select * into e from public.enquiries where id = (p ->> 'enquiry_id')::uuid;
    if not found then raise exception 'not_found'; end if;
  end if;
  select * into a from public.accounts where id = coalesce(e.account_id, (p ->> 'account_id')::uuid);
  if not found then raise exception 'not_found'; end if;
  lines := coalesce(p -> 'lines', (select coalesce(jsonb_agg(jsonb_build_object('sku', x ->> 'sku', 'quantity', x ->> 'quantity')), '[]')
             from jsonb_array_elements(e.items) x where exists (select 1 from public.variants v where v.sku = x ->> 'sku')), '[]');
  q := app.new_quote(a.id, a.business_id, e.id, coalesce(nullif(p ->> 'country', ''), e.country, a.country, 'GB'), lines);
  update public.enquiries set status = 'quoted' where id = e.id and status in ('new', 'in_progress');
  return q;
end $$;
create function public.admin_quote_save(p jsonb) returns void language plpgsql security definer set search_path = '' as $$
declare q uuid := (p ->> 'id')::uuid;
begin
  perform app.require(app.can_sell());
  perform 1 from public.quotations where id = q and status = 'draft' for update;
  if not found then raise exception 'quotation_locked'; end if;
  update public.quotations set notes = coalesce(p ->> 'notes', notes), valid_until = coalesce((p ->> 'valid_until')::date, valid_until),
    discount_minor = coalesce((p ->> 'discount_minor')::bigint, discount_minor) where id = q;
  if p ? 'lines' then
    delete from public.quotation_lines where quotation_id = q;
    perform app.add_quote_lines(q, p -> 'lines');
  else
    perform app.retotal(q);
  end if;
end $$;
create function public.admin_quote_approve(p_id uuid) returns void language plpgsql security definer set search_path = '' as $$
declare q public.quotations;
begin
  perform app.require(app.is_owner());
  select * into q from public.quotations where id = p_id and status = 'draft' for update;
  if not found then raise exception 'quotation_locked'; end if;
  if not exists (select 1 from public.quotation_lines where quotation_id = p_id)
     or exists (select 1 from public.quotation_lines where quotation_id = p_id and unit_minor is null) or q.total_minor <= 0
    then raise exception 'quotation_incomplete'; end if;
  if q.valid_until < current_date then raise exception 'quotation_expired'; end if;
  update public.quotations set status = 'approved', approved_by = auth.uid(), approved_at = now() where id = p_id;
end $$;
create function public.admin_quote_send(p_id uuid) returns void language plpgsql security definer set search_path = '' as $$
declare q public.quotations; mail text;
begin
  perform app.require(app.can_sell());
  update public.quotations set status = 'sent', sent_at = now() where id = p_id and status = 'approved' returning * into q;
  if not found then raise exception 'quotation_not_approved'; end if;
  select email into mail from public.accounts where id = q.account_id;
  perform app.mail('quotation', 'quote:' || p_id, mail, jsonb_build_object('quotation_id', p_id, 'number', q.number));
  insert into public.account_activities (account_id, type, body, actor) values (q.account_id, 'email', 'Quotation ' || q.number || ' queued to send', auth.uid());
end $$;
create function public.admin_quote_decide(p_id uuid, p_decision text, p_kind text default 'bulk') returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform app.require(app.is_admin());
  if p_decision = 'accepted' then perform app.accept_quote(p_id, p_kind);
  elsif p_decision in ('declined', 'cancelled') then
    update public.quotations set status = p_decision, decided_at = now() where id = p_id and status in ('draft', 'approved', 'sent');
    if not found then raise exception 'quotation_not_open'; end if;
  else raise exception 'bad_request'; end if;
end $$;

create function public.admin_trade_list(p_kind text default null) returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  perform app.require(app.can_sell());
  return coalesce((select jsonb_agg(app.trade_json(x.id)) from (select id from public.trade_orders where p_kind is null or kind = p_kind order by created_at desc limit 100) x), '[]');
end $$;
create function public.admin_trade_create(p jsonb) returns uuid language plpgsql security definer set search_path = '' as $$
declare a public.accounts; o uuid; k text := p ->> 'kind'; m public.markets;
begin
  perform app.require(app.can_sell());
  select * into a from public.accounts where id = (p ->> 'account_id')::uuid;
  if not found then raise exception 'not_found'; end if;
  if k not in ('sample', 'private_label') then raise exception 'bad_request'; end if;  -- bulk orders come from accepted quotations
  select * into m from public.markets where country = upper(coalesce(nullif(p ->> 'country', ''), a.country, 'GB'));
  insert into public.trade_orders (kind, account_id, business_id, title, spec, currency, currency_exponent, total_minor, stage)
    values (k, a.id, a.business_id, p ->> 'title', coalesce(p -> 'spec', '{}'), m.currency, coalesce(m.currency_exponent, 2),
            coalesce((p ->> 'total_minor')::bigint, 0), (app.stages(k))[1]) returning id into o;
  insert into public.account_activities (account_id, type, body, actor)
    values (a.id, case when k = 'sample' then 'sample' else 'system' end, (case when k = 'sample' then 'Sample request: ' else 'Private label project: ' end) || (p ->> 'title'), auth.uid());
  return o;
end $$;
create function public.admin_trade_spec(p_id uuid, p jsonb) returns void language plpgsql security definer set search_path = '' as $$
begin
  perform app.require(app.can_sell());
  update public.trade_orders set spec = p, updated_at = now() where id = p_id and stage not in ('completed', 'closed', 'cancelled');
  if not found then raise exception 'order_not_open'; end if;
end $$;
-- Moves one step forward (or cancels). Money rules are enforced here, not in the screen.
create function public.admin_trade_advance(p_id uuid, p_stage text, p_carrier text default null, p_tracking text default null) returns void
language plpgsql security definer set search_path = '' as $$
declare o public.trade_orders; s text[]; mail text;
begin
  perform app.require(app.can_sell());
  select * into o from public.trade_orders where id = p_id for update;
  if not found then raise exception 'not_found'; end if;
  s := app.stages(o.kind);
  if o.stage in ('completed', 'closed', 'cancelled') then raise exception 'order_not_open'; end if;
  if p_stage = 'cancelled' then
    perform app.require(app.is_owner());
  elsif array_position(s, p_stage) is distinct from array_position(s, o.stage) + 1 then
    raise exception 'wrong_stage_order';
  end if;
  if p_stage = 'in_production' and app.trade_paid(o.id) < round(o.total_minor * o.advance_percent / 100.0) then raise exception 'advance_not_received'; end if;
  if p_stage = 'shipped' and app.trade_paid(o.id) < o.total_minor then raise exception 'balance_not_received'; end if;
  if p_stage in ('shipped', 'dispatched', 'sample_dispatched') and nullif(btrim(coalesce(p_tracking, '')), '') is null then raise exception 'tracking_required'; end if;
  update public.trade_orders set stage = p_stage, updated_at = now(),
    carrier = coalesce(nullif(left(p_carrier, 80), ''), carrier), tracking_number = coalesce(nullif(left(p_tracking, 120), ''), tracking_number),
    -- Owner-approved timelines, counted to the latest promised date: sample 2 to 3 weeks, bulk 4 to 6 weeks.
    due_on = case when p_stage in ('preparing', 'sample_preparing') then current_date + 21 when p_stage = 'in_production' then current_date + 42 else null end
    where id = p_id;
  select email into mail from public.accounts where id = o.account_id;
  if p_stage in ('preparing', 'sample_preparing', 'dispatched', 'sample_dispatched', 'in_production', 'shipped') then
    perform app.mail('trade_stage', 'trade:' || p_id || ':' || p_stage, mail, jsonb_build_object('number', o.number, 'title', o.title, 'stage', p_stage,
      'carrier', p_carrier, 'tracking', p_tracking));
  end if;
  insert into public.account_activities (account_id, type, body, actor) values (o.account_id, 'system', o.number || ' moved to ' || p_stage, auth.uid());
end $$;
-- Records money already received by bank or PayPal. It does not move money.
create function public.admin_trade_payment(p_id uuid, p_amount bigint, p_reference text, p_received_on date default null) returns void
language plpgsql security definer set search_path = '' as $$
declare o public.trade_orders;
begin
  perform app.require(app.is_owner());
  select * into o from public.trade_orders where id = p_id for update;
  if not found then raise exception 'not_found'; end if;
  if app.trade_paid(o.id) + p_amount > o.total_minor or app.trade_paid(o.id) + p_amount < 0 then raise exception 'payment_exceeds_total'; end if;
  insert into public.trade_payments (trade_order_id, amount_minor, reference, received_on) values (p_id, p_amount, btrim(p_reference), coalesce(p_received_on, current_date));
end $$;

-- ---------- access ----------
do $$ declare t text; begin
  foreach t in array array['accounts','account_activities','follow_ups','enquiries','mail_queue','business_prices','quotations','quotation_lines','trade_orders','trade_payments'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
    execute format('grant select, insert, update, delete on public.%I to service_role', t);
  end loop;
end $$;
revoke all on sequence public.enquiry_number_seq, public.quotation_number_seq, public.trade_order_number_seq from anon, authenticated;

do $$ declare f record; begin
  for f in select p.oid::regprocedure as sig, p.proname from pg_proc p where p.pronamespace = 'public'::regnamespace
      and (p.proname like 'admin\_crm%' or p.proname like 'admin\_quote%' or p.proname like 'admin\_trade%' or p.proname like 'admin\_business%'
        or p.proname in ('admin_follow_up_done', 'admin_enquiry_status', 'admin_review_trade', 'submit_enquiry')
        or p.proname like 'trade\_%') loop
    execute format('revoke execute on function %s from public, anon, authenticated', f.sig);
    execute format('grant execute on function %s to %s', f.sig, case when f.proname = 'submit_enquiry' then 'service_role' else 'authenticated' end);
  end loop;
  for f in select p.oid::regprocedure as sig from pg_proc p where p.pronamespace = 'app'::regnamespace and p.proname in
      ('mail','trade_unit','retotal','add_quote_lines','new_quote','quote_json','trade_paid','trade_json','accept_quote','account_for','my_business') loop
    execute format('revoke execute on function %s from public, anon, authenticated', f.sig);
  end loop;
end $$;
grant execute on function app.can_sell() to anon, authenticated, service_role;
