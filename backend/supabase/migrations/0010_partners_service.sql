-- Partners (distributors, representatives, academies, ambassadors, affiliates), referrals, commissions,
-- payouts, and warranty / return cases. Nothing here moves money: it records decisions and references.

create table public.partners (
  id uuid primary key default gen_random_uuid(),
  kind text not null check (kind in ('distributor', 'rep', 'academy', 'ambassador', 'affiliate')),
  account_id uuid not null references public.accounts (id),
  code text unique check (code ~ '^[A-Z0-9]{3,20}$'),
  countries text[] not null default '{}',
  exclusive boolean not null default false,
  commission_percent numeric(4,1) check (commission_percent between 0 and 50),
  terms_note text check (length(terms_note) <= 2000),
  status text not null default 'applied' check (status in ('applied', 'approved', 'suspended', 'rejected')),
  approved_by uuid, approved_at timestamptz,
  created_at timestamptz not null default now(),
  unique (account_id, kind)      -- approval without agreed commission terms is refused by admin_partner_save
);
create trigger audit_partners after insert or update or delete on public.partners for each row execute function app.audit();
alter table public.discount_codes add column partner_id uuid references public.partners (id);
alter table public.orders add column referral_code text, add column partner_id uuid references public.partners (id);
alter table public.accounts add column referred_by uuid references public.partners (id);
alter table public.trade_orders add constraint trade_orders_partner foreign key (partner_id) references public.partners (id);

create table public.payouts (
  id uuid primary key default gen_random_uuid(),
  partner_id uuid not null references public.partners (id),
  currency char(3) not null, amount_minor bigint not null check (amount_minor > 0),
  status text not null default 'approved' check (status in ('approved', 'paid')),
  reference text, approved_by uuid default auth.uid(), approved_at timestamptz not null default now(), paid_at timestamptz
);
create table public.commissions (
  id bigint generated always as identity primary key,
  partner_id uuid not null references public.partners (id),
  source_key text not null unique,
  order_id uuid references public.orders (id),
  trade_order_id uuid references public.trade_orders (id),
  currency char(3) not null, currency_exponent smallint not null,
  base_minor bigint not null, percent numeric(4,1) not null,
  amount_minor bigint not null,
  status text not null default 'accrued' check (status in ('accrued', 'approved', 'void')),
  payout_id uuid references public.payouts (id),
  created_at timestamptz not null default now()
);
create index on public.commissions (partner_id, status);
create trigger audit_payouts after insert or update or delete on public.payouts for each row execute function app.audit();
create trigger audit_commissions after update on public.commissions for each row execute function app.audit();

-- Sales attribution: the referral link used at checkout, else the partner's own discount code.
create function app.accrue_order() returns trigger language plpgsql security definer set search_path = '' as $$
declare p public.partners;
begin
  if new.status = 'paid' and old.status is distinct from 'paid' and old.status <> 'partially_refunded' then
    select x.* into p from public.partners x where x.status = 'approved' and x.commission_percent > 0
      and x.id = coalesce((select d.partner_id from public.discount_codes d where d.code = new.discount_code),
                          (select y.id from public.partners y where y.code = new.referral_code))
      and not exists (select 1 from public.accounts a where a.id = x.account_id and a.email = new.email);  -- no commission on your own purchase
    if p.id is not null then
      update public.orders set partner_id = p.id where id = new.id;
      insert into public.commissions (partner_id, source_key, order_id, currency, currency_exponent, base_minor, percent, amount_minor)
        values (p.id, 'order:' || new.id, new.id, new.currency, new.currency_exponent, new.total_minor, p.commission_percent,
                round(new.total_minor * p.commission_percent / 100)::bigint) on conflict (source_key) do nothing;
    end if;
  end if;
  return null;
end $$;
create trigger accrue_order after update of status on public.orders for each row execute function app.accrue_order();

-- A refund or reversal takes back the matching share of the commission.
create function app.adjust_commission() returns trigger language plpgsql security definer set search_path = '' as $$
declare c public.commissions; so_far bigint; back bigint;
begin
  if new.kind in ('refund', 'reversal') then
    select * into c from public.commissions where source_key = 'order:' || new.order_id;
    if found then
      select coalesce(sum(amount_minor), 0) into so_far from public.commissions where order_id = new.order_id;
      back := least(so_far, round(new.amount_minor * c.percent / 100)::bigint);
      if back > 0 then
        insert into public.commissions (partner_id, source_key, order_id, currency, currency_exponent, base_minor, percent, amount_minor)
          values (c.partner_id, 'refund:' || new.transaction_id, new.order_id, c.currency, c.currency_exponent, -new.amount_minor, c.percent, -back)
          on conflict (source_key) do nothing;
      end if;
    end if;
  end if;
  return null;
end $$;
create trigger adjust_commission after insert on public.payment_transactions for each row execute function app.adjust_commission();

-- Trade orders earn commission only when paid in full.
create function app.accrue_trade() returns trigger language plpgsql security definer set search_path = '' as $$
declare o public.trade_orders; p public.partners;
begin
  select * into o from public.trade_orders where id = new.trade_order_id;
  select x.* into p from public.partners x where x.status = 'approved' and x.commission_percent > 0
    and x.id = coalesce(o.partner_id, (select referred_by from public.accounts where id = o.account_id)) and x.account_id <> o.account_id;
  if p.id is not null and app.trade_paid(o.id) >= o.total_minor and o.total_minor > 0 then
    insert into public.commissions (partner_id, source_key, trade_order_id, currency, currency_exponent, base_minor, percent, amount_minor)
      values (p.id, 'trade:' || o.id, o.id, o.currency, o.currency_exponent, o.total_minor, p.commission_percent,
              round(o.total_minor * p.commission_percent / 100)::bigint) on conflict (source_key) do nothing;
  end if;
  return null;
end $$;
create trigger accrue_trade after insert on public.trade_payments for each row execute function app.accrue_trade();

-- Called by the server right after checkout creates an order.
create function public.attach_referral(p_order uuid, p_code text) returns void language sql security definer set search_path = '' as $$
  update public.orders set referral_code = upper(p_code)
  where id = p_order and status = 'pending_payment' and referral_code is null
    and exists (select 1 from public.partners where code = upper(p_code) and status = 'approved')
$$;

create function public.admin_partner_list() returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  perform app.require(app.is_admin());
  return coalesce((select jsonb_agg(to_jsonb(x)) from (
    select p.id, p.kind, p.code, p.countries, p.exclusive, p.commission_percent, p.terms_note, p.status, p.account_id, a.name, a.email,
      (select count(*) from public.orders o where o.partner_id = p.id) as retail_sales,
      (select count(*) from public.accounts r where r.referred_by = p.id) as referred_customers,
      coalesce((select jsonb_agg(jsonb_build_object('currency', currency, 'exponent', exp, 'accrued_minor', accrued, 'approved_unpaid_minor', unpaid, 'paid_out_minor', paid))
        from (select c.currency, max(c.currency_exponent) as exp,
                coalesce(sum(c.amount_minor) filter (where c.status = 'accrued'), 0) as accrued,
                coalesce(sum(c.amount_minor) filter (where c.status = 'approved' and c.payout_id is null), 0) as unpaid,
                coalesce(sum(c.amount_minor) filter (where c.payout_id is not null), 0) as paid
              from public.commissions c where c.partner_id = p.id group by c.currency) t), '[]') as balances
    from public.partners p join public.accounts a on a.id = p.account_id order by (p.status = 'applied') desc, a.name) x), '[]');
end $$;

create function public.admin_partner_save(p jsonb) returns uuid language plpgsql security definer set search_path = '' as $$
declare i uuid := nullif(p ->> 'id', '')::uuid; r public.partners;
begin
  perform app.require(app.is_owner());
  if i is null then
    insert into public.partners (kind, account_id) values (p ->> 'kind', (p ->> 'account_id')::uuid) returning id into i;
  end if;
  update public.partners set
    code = case when p ? 'code' then nullif(upper(btrim(p ->> 'code')), '') else code end,
    countries = case when p ? 'countries' then array(select upper(value) from jsonb_array_elements_text(p -> 'countries') where upper(value) ~ '^[A-Z]{2}$') else countries end,
    exclusive = coalesce((p ->> 'exclusive')::boolean, exclusive),
    commission_percent = coalesce((p ->> 'commission_percent')::numeric, commission_percent),
    terms_note = coalesce(p ->> 'terms_note', terms_note),
    status = coalesce(p ->> 'status', status)
    where id = i returning * into r;
  if not found then raise exception 'not_found'; end if;
  if r.status = 'approved' then
    if r.commission_percent is null then raise exception 'commission_required'; end if;
    -- Two partners cannot both hold the same territory exclusively, or overlap an exclusive one.
    if exists (select 1 from public.partners o where o.id <> r.id and o.kind = r.kind and o.status = 'approved'
               and (o.exclusive or r.exclusive) and o.countries && r.countries) then raise exception 'territory_taken'; end if;
    update public.partners set approved_by = coalesce(approved_by, auth.uid()), approved_at = coalesce(approved_at, now()) where id = i;
  end if;
  return i;
end $$;

create function public.admin_referral_set(p_account uuid, p_partner uuid) returns void language plpgsql security definer set search_path = '' as $$
begin
  perform app.require(app.is_admin());
  update public.accounts set referred_by = p_partner, updated_at = now()
    where id = p_account and (p_partner is null or exists (select 1 from public.partners x where x.id = p_partner and x.status = 'approved' and x.account_id <> p_account));
  if not found then raise exception 'not_found'; end if;
end $$;

-- A discount code (for example an academy's). It stays off until switched on.
create function public.admin_discount_save(p_code text, p_percent int, p_country text default null, p_partner uuid default null, p_active boolean default false)
returns void language plpgsql security definer set search_path = '' as $$
begin
  perform app.require(app.is_owner());
  insert into public.discount_codes (code, percent, country, partner_id, active)
    values (upper(btrim(p_code)), p_percent, nullif(upper(p_country), ''), p_partner, p_active)
    on conflict (code) do update set percent = excluded.percent, country = excluded.country, partner_id = excluded.partner_id, active = excluded.active;
end $$;
create function public.admin_discount_list() returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  perform app.require(app.is_admin());
  return coalesce((select jsonb_agg(to_jsonb(d) order by d.code) from public.discount_codes d), '[]');
end $$;

create function public.admin_commission_list(p_partner uuid) returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  perform app.require(app.is_admin());
  return jsonb_build_object(
    'commissions', coalesce((select jsonb_agg(to_jsonb(x)) from (select c.id, c.status, c.currency, c.currency_exponent, c.base_minor, c.percent, c.amount_minor,
        c.payout_id, c.created_at, coalesce(o.number, t.number) as source,
        -- Shown so the owner can wait out the 30-day return period before approving.
        (o.id is not null and (o.fulfilled_at is null or o.fulfilled_at > now() - interval '35 days')) as return_period_open
      from public.commissions c left join public.orders o on o.id = c.order_id left join public.trade_orders t on t.id = c.trade_order_id
      where c.partner_id = p_partner order by c.id desc limit 200) x), '[]'),
    'payouts', coalesce((select jsonb_agg(to_jsonb(y) order by y.approved_at desc) from public.payouts y where y.partner_id = p_partner), '[]'));
end $$;
create function public.admin_commission_review(p_id bigint, p_status text) returns void language plpgsql security definer set search_path = '' as $$
begin
  perform app.require(app.is_owner());
  if p_status not in ('approved', 'void') then raise exception 'bad_request'; end if;
  update public.commissions set status = p_status where id = p_id and status = 'accrued' and payout_id is null;
  if not found then raise exception 'not_found'; end if;
end $$;
create function public.admin_payout_create(p_partner uuid, p_currency text) returns uuid language plpgsql security definer set search_path = '' as $$
declare total bigint; i uuid;
begin
  perform app.require(app.is_owner());
  perform 1 from public.partners where id = p_partner for update;
  select coalesce(sum(amount_minor), 0) into total from public.commissions where partner_id = p_partner and currency = upper(p_currency) and status = 'approved' and payout_id is null;
  if total <= 0 then raise exception 'nothing_to_pay'; end if;
  insert into public.payouts (partner_id, currency, amount_minor) values (p_partner, upper(p_currency), total) returning id into i;
  update public.commissions set payout_id = i where partner_id = p_partner and currency = upper(p_currency) and status = 'approved' and payout_id is null;
  return i;
end $$;
create function public.admin_payout_paid(p_id uuid, p_reference text) returns void language plpgsql security definer set search_path = '' as $$
begin
  perform app.require(app.is_owner());
  if length(btrim(coalesce(p_reference, ''))) < 3 then raise exception 'reference_required'; end if;
  update public.payouts set status = 'paid', paid_at = now(), reference = left(btrim(p_reference), 200) where id = p_id and status = 'approved';
  if not found then raise exception 'not_found'; end if;
end $$;

-- ---------- warranty and returns ----------
create sequence public.case_number_seq start 1001;
create table public.service_cases (
  id uuid primary key default gen_random_uuid(),
  number text not null unique default 'SBR-' || nextval('public.case_number_seq'),
  kind text not null check (kind in ('return', 'warranty')),
  order_id uuid not null references public.orders (id),
  reason text not null check (length(reason) between 5 and 4000),
  within_window boolean not null,
  status text not null default 'requested' check (status in
    ('requested', 'authorised', 'item_received', 'inspected', 'replacement_approved', 'refund_approved', 'rejected', 'replacement_sent', 'refund_recorded', 'closed')),
  return_carrier text, return_tracking text, replacement_tracking text,
  refund_minor bigint check (refund_minor > 0), refund_reference text,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now()
);
create unique index one_open_case on public.service_cases (order_id, kind) where status not in ('closed', 'rejected', 'replacement_sent', 'refund_recorded');
create table public.case_events (
  id bigint generated always as identity primary key,
  case_id uuid not null references public.service_cases (id),
  type text not null check (type in ('status', 'evidence', 'inspection', 'note')),
  body text not null check (length(body) between 1 and 4000),
  actor uuid, at timestamptz not null default now()
);
create trigger case_events_append_only before update or delete on public.case_events for each row execute function app.append_only();
create trigger audit_cases after insert or update on public.service_cases for each row execute function app.audit();

create function public.open_case(p jsonb) returns jsonb language plpgsql security definer set search_path = '' as $$
declare o public.orders; c public.service_cases; k text := p ->> 'kind'; days int; inside boolean;
begin
  -- Order number and email must both match; the answer never says which was wrong.
  select * into o from public.orders where number = upper(btrim(p ->> 'order_number')) and email = lower(btrim(p ->> 'email'))
    and status in ('paid', 'fulfilled', 'partially_refunded');
  if not found then raise exception 'not_found'; end if;
  if k not in ('return', 'warranty') or length(btrim(coalesce(p ->> 'reason', ''))) < 5 then raise exception 'bad_request'; end if;
  select * into c from public.service_cases where order_id = o.id and kind = k and status not in ('closed', 'rejected', 'replacement_sent', 'refund_recorded');
  if found then return jsonb_build_object('number', c.number, 'status', c.status, 'within_window', c.within_window); end if;
  -- 30 days to return, counted from dispatch plus the longest delivery estimate so nobody is shut out early.
  days := 30 + case when o.country = 'GB' then 7 else 14 end;
  inside := k = 'warranty' or o.fulfilled_at is null or now() <= o.fulfilled_at + make_interval(days => days);
  insert into public.service_cases (kind, order_id, reason, within_window) values (k, o.id, left(btrim(p ->> 'reason'), 4000), inside) returning * into c;
  insert into public.case_events (case_id, type, body) values (c.id, 'status', 'requested by customer');
  perform app.mail('case_owner', 'case-owner:' || c.id, null, jsonb_build_object('number', c.number, 'kind', k, 'order', o.number, 'within_window', inside, 'reason', c.reason));
  perform app.mail('case_update', 'case:' || c.id || ':requested', o.email, jsonb_build_object('number', c.number, 'kind', k, 'status', 'requested'));
  return jsonb_build_object('number', c.number, 'status', c.status, 'within_window', inside);
end $$;

create function public.admin_case_list(p_status text default null) returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  perform app.require(app.can_sell());
  return coalesce((select jsonb_agg(to_jsonb(x)) from (select c.id, c.number, c.kind, c.status, c.within_window, c.created_at, o.number as order_number, o.full_name
    from public.service_cases c join public.orders o on o.id = c.order_id where p_status is null or c.status = p_status order by c.created_at desc limit 100) x), '[]');
end $$;
create function public.admin_case_get(p_id uuid) returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  perform app.require(app.can_sell());
  return (select jsonb_build_object('case', to_jsonb(c), 'order', jsonb_build_object('number', o.number, 'status', o.status, 'email', o.email, 'full_name', o.full_name,
        'currency', o.currency, 'exponent', o.currency_exponent, 'total_minor', o.total_minor, 'fulfilled_at', o.fulfilled_at,
        'items', (select jsonb_agg(quantity || ' x ' || title || ' (' || option_label || ')' order by id) from public.order_items where order_id = o.id)),
      'events', coalesce((select jsonb_agg(jsonb_build_object('type', type, 'body', body, 'at', at) order by id) from public.case_events where case_id = c.id), '[]'))
    from public.service_cases c join public.orders o on o.id = c.order_id where c.id = p_id);
end $$;
create function public.admin_case_note(p_id uuid, p_type text, p_body text) returns void language plpgsql security definer set search_path = '' as $$
begin
  perform app.require(app.can_sell());
  if p_type not in ('evidence', 'inspection', 'note') then raise exception 'bad_request'; end if;
  insert into public.case_events (case_id, type, body, actor) values (p_id, p_type, p_body, auth.uid());
end $$;
create function public.admin_case_advance(p jsonb) returns void language plpgsql security definer set search_path = '' as $$
declare c public.service_cases; o public.orders; s text := p ->> 'status'; allowed text[]; refund bigint; used bigint;
begin
  perform app.require(app.can_sell());
  select * into c from public.service_cases where id = (p ->> 'id')::uuid for update;
  if not found then raise exception 'not_found'; end if;
  select * into o from public.orders where id = c.order_id for update;
  allowed := case c.status
    when 'requested' then array['authorised', 'rejected']
    when 'authorised' then array['item_received', 'closed']
    when 'item_received' then array['inspected']
    when 'inspected' then array['replacement_approved', 'refund_approved', 'rejected']
    when 'replacement_approved' then array['replacement_sent']
    when 'refund_approved' then array['refund_recorded']
    else array[]::text[] end;
  if s is null or not s = any (allowed) then raise exception 'wrong_stage_order'; end if;
  -- Money and stock decisions are the owner's.
  if s in ('replacement_approved', 'refund_approved', 'rejected', 'refund_recorded') then perform app.require(app.is_owner()); end if;
  if s = 'inspected' and not exists (select 1 from public.case_events where case_id = c.id and type = 'inspection') then raise exception 'inspection_required'; end if;
  if s = 'refund_approved' then
    refund := (p ->> 'refund_minor')::bigint;
    select coalesce(sum(refund_minor), 0) into used from public.service_cases where order_id = o.id and id <> c.id and status in ('refund_approved', 'refund_recorded');
    if refund is null or refund <= 0 or refund + used > o.total_minor then raise exception 'bad_refund_amount'; end if;
  end if;
  if s = 'replacement_sent' and length(btrim(coalesce(p ->> 'tracking', ''))) < 3 then raise exception 'tracking_required'; end if;
  if s = 'refund_recorded' and length(btrim(coalesce(p ->> 'reference', ''))) < 3 then raise exception 'reference_required'; end if;
  update public.service_cases set status = s, updated_at = now(),
    refund_minor = coalesce(refund, refund_minor),
    return_carrier = coalesce(nullif(left(p ->> 'carrier', 80), ''), return_carrier),
    return_tracking = case when s = 'item_received' then coalesce(nullif(left(p ->> 'tracking', 120), ''), return_tracking) else return_tracking end,
    replacement_tracking = case when s = 'replacement_sent' then left(p ->> 'tracking', 120) else replacement_tracking end,
    refund_reference = case when s = 'refund_recorded' then left(p ->> 'reference', 200) else refund_reference end
    where id = c.id;
  insert into public.case_events (case_id, type, body, actor) values (c.id, 'status', s || coalesce(': ' || nullif(p ->> 'note', ''), ''), auth.uid());
  if s in ('authorised', 'rejected', 'replacement_approved', 'replacement_sent', 'refund_approved', 'refund_recorded') then
    perform app.mail('case_update', 'case:' || c.id || ':' || s, o.email, jsonb_build_object('number', c.number, 'kind', c.kind, 'status', s, 'tracking', p ->> 'tracking'));
  end if;
end $$;

do $$ declare t text; begin
  foreach t in array array['partners','payouts','commissions','service_cases','case_events'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
    execute format('grant select, insert, update, delete on public.%I to service_role', t);
  end loop;
end $$;
revoke all on sequence public.case_number_seq from anon, authenticated;

do $$ declare f record; begin
  for f in select p.oid::regprocedure as sig, p.proname from pg_proc p where p.pronamespace = 'public'::regnamespace
      and (p.proname like 'admin\_partner%' or p.proname like 'admin\_discount%' or p.proname like 'admin\_commission%' or p.proname like 'admin\_payout%'
        or p.proname like 'admin\_case%' or p.proname in ('admin_referral_set', 'attach_referral', 'open_case')) loop
    execute format('revoke execute on function %s from public, anon, authenticated', f.sig);
    execute format('grant execute on function %s to %s', f.sig, case when f.proname in ('attach_referral', 'open_case') then 'service_role' else 'authenticated' end);
  end loop;
end $$;
revoke execute on function app.accrue_order(), app.adjust_commission(), app.accrue_trade() from public, anon, authenticated;
