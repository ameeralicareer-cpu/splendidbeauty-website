-- Reporting, low-stock notices, consent and preferences, back-in-stock, review requests and the scheduled sweep.

alter table public.variants add column low_stock_at int not null default 2 check (low_stock_at between 0 and 100000);

-- Marketing consent: current choice per email plus a permanent history of every change.
create table public.contact_preferences (
  email text primary key check (email = lower(email)),
  marketing boolean not null default false,
  token uuid not null unique default gen_random_uuid(),
  updated_at timestamptz not null default now()
);
create table public.consent_events (
  id bigint generated always as identity primary key,
  email text not null, marketing boolean not null, source text not null, at timestamptz not null default now()
);
create trigger consent_append_only before update or delete on public.consent_events for each row execute function app.append_only();

create table public.back_in_stock (
  id bigint generated always as identity primary key,
  email text not null, variant_id uuid not null references public.variants (id),
  requested_at timestamptz not null default now(), notified_at timestamptz
);
create unique index one_waiting on public.back_in_stock (email, variant_id) where notified_at is null;

create function app.set_consent(p_email text, p_marketing boolean, p_source text) returns uuid language plpgsql security definer set search_path = '' as $$
declare t uuid;
begin
  insert into public.contact_preferences (email, marketing) values (lower(p_email), p_marketing)
    on conflict (email) do update set marketing = excluded.marketing, updated_at = now() returning token into t;
  insert into public.consent_events (email, marketing, source) values (lower(p_email), p_marketing, left(p_source, 60));
  return t;
end $$;

-- Only ever switches marketing ON from a form where the person ticked the box themselves.
create function public.record_consent(p_email text, p_source text) returns void language plpgsql security definer set search_path = '' as $$
begin
  if coalesce(p_email, '') !~ '^[^@\s]{1,100}@[^@\s]{1,100}\.[^@\s]{2,30}$' then raise exception 'bad_email'; end if;
  perform app.set_consent(p_email, true, p_source);
end $$;
create function public.unsubscribe(p_token uuid) returns boolean language plpgsql security definer set search_path = '' as $$
declare e text;
begin
  select email into e from public.contact_preferences where token = p_token;
  if e is null then return false; end if;
  perform app.set_consent(e, false, 'unsubscribe link');
  update public.back_in_stock set notified_at = now() where email = e and notified_at is null;
  return true;
end $$;

create function public.request_back_in_stock(p_email text, p_sku text) returns void language plpgsql security definer set search_path = '' as $$
declare v uuid; e text := lower(btrim(p_email));
begin
  if coalesce(e, '') !~ '^[^@\s]{1,100}@[^@\s]{1,100}\.[^@\s]{2,30}$' then raise exception 'bad_email'; end if;
  select va.id into v from public.variants va join public.products p on p.id = va.product_id where va.sku = p_sku and va.status = 'active' and p.status = 'published';
  if v is null then raise exception 'unknown_item'; end if;
  insert into public.contact_preferences (email) values (e) on conflict do nothing;
  insert into public.back_in_stock (email, variant_id) values (e, v) on conflict do nothing;
end $$;

-- Run by the scheduler. Each message has a fixed key, so running it twice never sends twice.
create function public.run_automations() returns jsonb language plpgsql security definer set search_path = '' as $$
declare due jsonb; low jsonb; r record; waiting int := 0; reviews int := 0; expired int;
begin
  update public.quotations set status = 'expired' where status = 'sent' and valid_until < current_date;
  get diagnostics expired = row_count;

  select jsonb_agg(jsonb_build_object('name', a.name, 'due_on', f.due_on, 'note', f.note) order by f.due_on) into due
    from public.follow_ups f join public.accounts a on a.id = f.account_id where f.done_at is null and f.due_on <= current_date;
  if due is not null then perform app.mail('followup_digest', 'followups:' || current_date, null, jsonb_build_object('items', due)); end if;

  select jsonb_agg(jsonb_build_object('sku', sku, 'available', available) order by sku) into low from (
    select v.sku, sum(b.on_hand - b.reserved) as available from public.inventory_balances b join public.variants v on v.id = b.variant_id
    where v.status = 'active' group by v.sku, v.low_stock_at having sum(b.on_hand - b.reserved) <= v.low_stock_at limit 100) s;
  if low is not null then perform app.mail('low_stock', 'lowstock:' || current_date, null, jsonb_build_object('items', low)); end if;

  for r in select w.id, w.email, p.title, v.option_label, p.legacy_url, c.token from public.back_in_stock w
      join public.variants v on v.id = w.variant_id join public.products p on p.id = v.product_id join public.contact_preferences c on c.email = w.email
      where w.notified_at is null and exists (select 1 from public.inventory_balances b where b.variant_id = w.variant_id and b.on_hand - b.reserved > 0)
      order by w.id limit 50 for update of w skip locked loop
    perform app.mail('back_in_stock', 'stock:' || r.id, r.email, jsonb_build_object('title', r.title, 'option_label', r.option_label, 'url', r.legacy_url, 'token', r.token));
    update public.back_in_stock set notified_at = now() where id = r.id;
    waiting := waiting + 1;
  end loop;

  -- Review requests go only to people who agreed to hear from us.
  for r in select o.id, o.email, o.number, o.full_name, c.token from public.orders o join public.contact_preferences c on c.email = o.email and c.marketing
      where o.status = 'fulfilled' and o.fulfilled_at between now() - interval '60 days' and now() - interval '14 days'
        and not exists (select 1 from public.mail_queue q where q.dedupe_key = 'review:' || o.id) limit 50 loop
    perform app.mail('review_request', 'review:' || r.id, r.email, jsonb_build_object('number', r.number, 'name', r.full_name, 'token', r.token));
    reviews := reviews + 1;
  end loop;
  return jsonb_build_object('expired_quotations', expired, 'back_in_stock', waiting, 'review_requests', reviews);
end $$;

create function public.claim_mail(p_limit int default 10) returns jsonb language plpgsql security definer set search_path = '' as $$
declare result jsonb;
begin
  with due as (
    select id from public.mail_queue where (status = 'pending' and next_attempt_at <= now()) or (status = 'sending' and locked_until <= now())
    order by id limit least(greatest(p_limit, 1), 25) for update skip locked),
  claimed as (
    update public.mail_queue m set status = 'sending', attempts = attempts + 1, locked_until = now() + interval '5 minutes'
    from due where m.id = due.id returning m.*)
  select coalesce(jsonb_agg(jsonb_build_object('id', c.id, 'kind', c.kind, 'to', c.to_email, 'dedupe_key', c.dedupe_key,
      'payload', c.payload || case when c.kind = 'quotation' then jsonb_build_object('quotation', app.quote_json((c.payload ->> 'quotation_id')::uuid)) else '{}' end) order by c.id), '[]')
    into result from claimed c;
  return result;
end $$;
create function public.finish_mail(p_id bigint, p_ok boolean, p_detail text default null) returns text language plpgsql security definer set search_path = '' as $$
declare s text;
begin
  update public.mail_queue set
    status = case when p_ok then 'sent' when attempts >= 8 then 'dead' else 'pending' end,
    sent_at = case when p_ok then now() end,
    next_attempt_at = now() + interval '1 minute' * power(2, least(attempts, 8)),
    locked_until = null, last_error = case when p_ok then null else left(p_detail, 300) end
  where id = p_id and status = 'sending' returning status into s;
  return coalesce(s, 'ignored');
end $$;

create function public.admin_mail_list() returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  perform app.require(app.can_sell());
  return coalesce((select jsonb_agg(to_jsonb(x)) from (select id, kind, to_email, status, attempts, last_error, created_at, sent_at
    from public.mail_queue order by (status = 'dead') desc, id desc limit 100) x), '[]');
end $$;
create function public.admin_mail_retry(p_id bigint) returns void language plpgsql security definer set search_path = '' as $$
begin
  perform app.require(app.can_sell());
  update public.mail_queue set status = 'pending', attempts = 0, next_attempt_at = now() where id = p_id and status = 'dead';
  if not found then raise exception 'not_found'; end if;
end $$;

create function public.admin_low_stock_level(p_sku text, p_level int) returns void language plpgsql security definer set search_path = '' as $$
begin
  perform app.require(app.can_sell());
  update public.variants set low_stock_at = p_level where sku = p_sku;
  if not found then raise exception 'unknown_item'; end if;
end $$;

-- Sales are reported per currency; amounts in different currencies are never added together.
create function public.admin_analytics(p_from date default null, p_to date default null) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare a timestamptz := coalesce(p_from, current_date - 89); b timestamptz := coalesce(p_to, current_date) + 1;
begin
  perform app.require(app.is_admin());
  return jsonb_build_object(
    'from', a::date, 'to', (b - interval '1 day')::date,
    'sales_by_country', coalesce((select jsonb_agg(to_jsonb(x)) from (
        select o.country, o.currency, o.currency_exponent as exponent, count(*) as orders, sum(o.total_minor) as gross_minor,
          coalesce(sum(t.back), 0) as refunded_minor, sum(o.total_minor) - coalesce(sum(t.back), 0) as net_minor
        from public.orders o left join lateral (select sum(amount_minor) as back from public.payment_transactions where order_id = o.id and kind in ('refund', 'reversal')) t on true
        where o.status in ('paid', 'fulfilled', 'partially_refunded', 'refunded') and o.paid_at >= a and o.paid_at < b
        group by o.country, o.currency, o.currency_exponent order by count(*) desc) x), '[]'),
    'best_sellers', coalesce((select jsonb_agg(to_jsonb(x)) from (
        select i.sku, max(i.title) as title, max(i.option_label) as option_label, sum(i.quantity) as units
        from public.order_items i join public.orders o on o.id = i.order_id
        where o.status in ('paid', 'fulfilled', 'partially_refunded') and o.paid_at >= a and o.paid_at < b group by i.sku order by sum(i.quantity) desc, i.sku limit 20) x), '[]'),
    'inventory', coalesce((select jsonb_agg(to_jsonb(x)) from (
        select v.sku, sum(bal.on_hand) as on_hand, sum(bal.reserved) as reserved, sum(bal.on_hand - bal.reserved) as available, v.low_stock_at,
          sum(bal.on_hand - bal.reserved) <= v.low_stock_at as low,
          coalesce((select sum(i.quantity) from public.order_items i join public.orders o on o.id = i.order_id
                    where i.variant_id = v.id and o.status in ('paid', 'fulfilled', 'partially_refunded') and o.paid_at >= a and o.paid_at < b), 0) as sold
        from public.inventory_balances bal join public.variants v on v.id = bal.variant_id group by v.id order by sum(bal.on_hand - bal.reserved) <= v.low_stock_at desc, v.sku limit 500) x), '[]'),
    'enquiry_conversion', coalesce((select jsonb_agg(to_jsonb(x)) from (
        select kind, count(*) as enquiries, count(*) filter (where exists (select 1 from public.quotations q where q.enquiry_id = e.id and q.status in ('sent', 'accepted', 'declined', 'expired'))) as quoted,
          count(*) filter (where status = 'converted') as converted
        from public.enquiries e where created_at >= a and created_at < b group by kind order by count(*) desc) x), '[]'),
    'partners', coalesce((select jsonb_agg(to_jsonb(x)) from (
        select acc.name, p.kind, c.currency, max(c.currency_exponent) as exponent, sum(c.base_minor) as attributed_sales_minor, sum(c.amount_minor) as commission_minor
        from public.commissions c join public.partners p on p.id = c.partner_id join public.accounts acc on acc.id = p.account_id
        where c.status <> 'void' and c.created_at >= a and c.created_at < b group by acc.name, p.kind, c.currency order by sum(c.base_minor) desc) x), '[]'),
    'open_cases', (select count(*) from public.service_cases where status not in ('closed', 'rejected', 'replacement_sent', 'refund_recorded')),
    'marketing_subscribers', (select count(*) from public.contact_preferences where marketing));
end $$;

do $$ declare t text; begin
  foreach t in array array['contact_preferences','consent_events','back_in_stock'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
    execute format('grant select, insert, update, delete on public.%I to service_role', t);
  end loop;
end $$;
do $$ declare f record; begin
  for f in select p.oid::regprocedure as sig, p.proname from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname in
      ('record_consent','unsubscribe','request_back_in_stock','run_automations','claim_mail','finish_mail','admin_mail_list','admin_mail_retry','admin_low_stock_level','admin_analytics') loop
    execute format('revoke execute on function %s from public, anon, authenticated', f.sig);
    execute format('grant execute on function %s to %s', f.sig, case when f.proname like 'admin%' then 'authenticated' else 'service_role' end);
  end loop;
end $$;
revoke execute on function app.set_consent(text, boolean, text) from public, anon, authenticated;
