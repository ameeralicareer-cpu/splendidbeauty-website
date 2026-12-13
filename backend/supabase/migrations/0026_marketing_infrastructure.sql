-- 0026: marketing infrastructure. Additive. Consent is double opt-in, never preselected, and every change is kept in the append-only history.
-- Nothing here sends a promotional email. The only messages are (a) the transactional "please confirm" mail the person asked for, and
-- (b) cart reminders, which stay OFF until the owner records that the consent flow, sender and legal wording were checked (marketing_settings).

-- 1. Consent states. `marketing` stays the single switch every sender checks; it becomes true only after confirmation (or a signed-in person's own choice).
alter table public.contact_preferences add column state text not null default 'none' check (state in ('none', 'pending', 'confirmed', 'unsubscribed')),
  add column confirm_token uuid not null default gen_random_uuid(), add column confirmed_at timestamptz, add column pending_at timestamptz;
update public.contact_preferences set state = case when marketing then 'confirmed' else 'none' end, confirmed_at = case when marketing then updated_at end;

create or replace function app.set_consent(p_email text, p_marketing boolean, p_source text) returns uuid language plpgsql security definer set search_path = '' as $$
declare t uuid;
begin
  insert into public.contact_preferences (email, marketing, state, confirmed_at) values (lower(p_email), p_marketing, case when p_marketing then 'confirmed' else 'unsubscribed' end, case when p_marketing then now() end)
    on conflict (email) do update set marketing = excluded.marketing, state = excluded.state, confirmed_at = case when excluded.marketing then now() else public.contact_preferences.confirmed_at end,
      confirm_token = gen_random_uuid(), updated_at = now() returning token into t;
  insert into public.consent_events (email, marketing, source) values (lower(p_email), p_marketing, left(p_source, 60));
  return t;
end $$;

-- A tick on a public form only starts a request. Nothing is subscribed until the owner of the address confirms from their inbox.
create or replace function public.record_consent(p_email text, p_source text) returns void language plpgsql security definer set search_path = '' as $$
declare e text := lower(btrim(coalesce(p_email, ''))); cp public.contact_preferences;
begin
  if e !~ '^[^@\s]{1,100}@[^@\s]{1,100}\.[^@\s]{2,30}$' then raise exception 'bad_email'; end if;
  insert into public.contact_preferences (email) values (e) on conflict do nothing;
  select * into cp from public.contact_preferences where email = e for update;
  if cp.state = 'confirmed' then return; end if;
  update public.contact_preferences set state = 'pending', pending_at = now(), confirm_token = gen_random_uuid(), updated_at = now() where email = e returning * into cp;
  insert into public.consent_events (email, marketing, source) values (e, false, left('requested (not yet confirmed): ' || coalesce(p_source, 'form'), 60));
  perform app.mail('marketing_confirm', 'mconfirm:' || e || ':' || current_date, e, jsonb_build_object('confirm', cp.confirm_token));
end $$;

create function public.marketing_confirm(p_token uuid) returns boolean language plpgsql security definer set search_path = '' as $$
declare e text;
begin
  select email into e from public.contact_preferences where confirm_token = p_token and state = 'pending' and pending_at > now() - interval '7 days';
  if e is null then return false; end if;
  perform app.set_consent(e, true, 'double opt-in confirmed');
  return true;
end $$;

-- 2. Saved carts. A cart can be saved so a person can come back to it. Reminder emails need their own confirmed consent AND the global switch.
create table public.marketing_settings (key text primary key check (key ~ '^[a-z_]{3,60}$'), value text not null check (length(value) <= 200), updated_by uuid, updated_at timestamptz not null default now());
insert into public.marketing_settings (key, value) values ('cart_reminders_enabled', 'false');
create table public.saved_carts (
  id uuid primary key default gen_random_uuid(),
  email text not null unique check (email = lower(email) and length(email) <= 200),
  country char(2) check (country ~ '^[A-Z]{2}$'),
  items jsonb not null check (jsonb_typeof(items) = 'array' and jsonb_array_length(items) between 1 and 31),
  recovery_token uuid not null unique default gen_random_uuid(),
  reminders_requested boolean not null default false,
  reminder_sent_at timestamptz,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now()
);
alter table public.marketing_settings enable row level security; alter table public.saved_carts enable row level security;
revoke all on public.marketing_settings, public.saved_carts from public, anon, authenticated, service_role;
create trigger audit_marketing_settings after insert or update on public.marketing_settings for each row execute function app.audit();

create function public.save_cart(p jsonb) returns jsonb language plpgsql security definer set search_path = '' as $$
declare e text := lower(btrim(coalesce(p ->> 'email', ''))); c text := nullif(upper(btrim(coalesce(p ->> 'country', ''))), ''); it jsonb; clean jsonb := '[]'; want boolean := (p -> 'reminders_requested') = 'true'::jsonb; tok uuid;
begin
  if e !~ '^[^@\s]{1,100}@[^@\s]{1,100}\.[^@\s]{2,30}$' then raise exception 'bad_email'; end if;
  if jsonb_typeof(p -> 'items') <> 'array' or jsonb_array_length(p -> 'items') not between 1 and 31 then raise exception 'bad_items'; end if;
  for it in select * from jsonb_array_elements(p -> 'items') loop
    if (it ->> 'quantity') !~ '^\d{1,2}$' or (it ->> 'quantity')::int not between 1 and 10 then raise exception 'bad_quantity'; end if;
    if not exists (select 1 from public.variants v join public.products pr on pr.id = v.product_id where v.sku = it ->> 'sku' and v.status = 'active' and pr.status = 'published') then raise exception 'unknown_item'; end if;
    clean := clean || jsonb_build_object('sku', it ->> 'sku', 'quantity', (it ->> 'quantity')::int);
  end loop;
  insert into public.saved_carts (email, country, items, reminders_requested) values (e, c, clean, want)
    on conflict (email) do update set country = excluded.country, items = excluded.items, reminders_requested = excluded.reminders_requested, updated_at = now(), reminder_sent_at = null
    returning recovery_token into tok;
  -- Ticking the reminder box starts the same double opt-in as the newsletter; it does not subscribe anyone by itself.
  if want then perform public.record_consent(e, 'saved cart reminder box'); end if;
  return jsonb_build_object('recovery_token', tok);
end $$;

create function public.recover_cart(p_token uuid) returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('country', country, 'items', items) from public.saved_carts where recovery_token = p_token and updated_at > now() - interval '30 days'
$$;

-- Queues at most one reminder per saved cart, only for a confirmed subscriber who asked for reminders, who has not ordered since,
-- and only while the owner has switched reminders on. With the switch off (the default) it does nothing at all.
create function public.queue_cart_reminders() returns jsonb language plpgsql security definer set search_path = '' as $$
declare r record; n int := 0;
begin
  if coalesce((select value from public.marketing_settings where key = 'cart_reminders_enabled'), 'false') <> 'true' then return jsonb_build_object('enabled', false, 'queued', 0); end if;
  for r in select c.id, c.email, c.recovery_token, p.token as unsub from public.saved_carts c join public.contact_preferences p on p.email = c.email and p.marketing and p.state = 'confirmed'
      where c.reminders_requested and c.reminder_sent_at is null and c.updated_at < now() - interval '2 hours' and c.updated_at > now() - interval '7 days'
        and not exists (select 1 from public.orders o where lower(o.email) = c.email and o.created_at > c.updated_at and o.status <> 'expired') order by c.updated_at limit 50 loop
    perform app.mail('cart_reminder', 'cart:' || r.id || ':' || to_char(now(), 'YYYYMMDD'), r.email, jsonb_build_object('recovery', r.recovery_token, 'token', r.unsub));
    update public.saved_carts set reminder_sent_at = now() where id = r.id;
    n := n + 1;
  end loop;
  return jsonb_build_object('enabled', true, 'queued', n);
end $$;

create function public.admin_marketing_setting_set(p_key text, p_value text, p_checks jsonb default null) returns void language plpgsql security definer set search_path = '' as $$
begin
  perform app.require(app.is_owner()); perform app.require_fresh();
  if p_key <> 'cart_reminders_enabled' or p_value not in ('true', 'false') then raise exception 'invalid_value'; end if;
  -- Switching ON needs the owner to state, in writing, that each precondition was verified. Recorded in the activity log.
  if p_value = 'true' and not (coalesce(p_checks ->> 'consent_flow_verified', '') = 'true' and coalesce(p_checks ->> 'sender_configured', '') = 'true'
      and coalesce(p_checks ->> 'privacy_notice_updated', '') = 'true' and coalesce(p_checks ->> 'legal_review_done', '') = 'true') then raise exception 'preconditions_not_confirmed'; end if;
  insert into public.marketing_settings (key, value, updated_by) values (p_key, p_value, auth.uid()) on conflict (key) do update set value = excluded.value, updated_by = excluded.updated_by, updated_at = now();
  insert into public.audit_events (actor, action, entity, detail) values (auth.uid(), 'marketing_setting', 'marketing_settings', jsonb_build_object('key', p_key, 'value', p_value, 'checks', p_checks));
end $$;
create function public.admin_marketing_settings() returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin perform app.require(app.is_admin()); return coalesce((select jsonb_object_agg(key, value) from public.marketing_settings), '{}'); end $$;

-- 3. Campaign and UTM attribution, first touch, stored beside the order (never inside the price or payment path).
create table public.campaigns (
  id uuid primary key default gen_random_uuid(),
  key text not null unique check (key ~ '^[a-z0-9][a-z0-9_-]{1,60}$'),
  name text not null check (length(btrim(name)) between 2 and 120),
  channel text not null check (channel in ('google_ads', 'meta_ads', 'influencer', 'ambassador', 'email', 'organic_social', 'seo', 'wholesale', 'other')),
  partner_id uuid references public.partners (id),
  starts_on date, ends_on date, status text not null default 'active' check (status in ('active', 'archived')),
  note text check (length(note) <= 500), created_at timestamptz not null default now()
);
create table public.order_attribution (
  order_id uuid primary key references public.orders (id),
  source text, medium text, campaign text, content text, term text, landing_path text, referrer_host text,
  click_network text check (click_network in ('google', 'meta', 'tiktok', 'other')), created_at timestamptz not null default now()
);
create index on public.order_attribution (campaign);
create table public.campaign_spend (
  id uuid primary key default gen_random_uuid(), campaign_id uuid not null references public.campaigns (id), expense_id uuid not null references public.expenses (id),
  spent_on date not null, currency char(3) not null, amount_minor bigint not null check (amount_minor > 0), note text check (length(note) <= 300), created_at timestamptz not null default now()
);
alter table public.campaigns enable row level security; alter table public.order_attribution enable row level security; alter table public.campaign_spend enable row level security;
revoke all on public.campaigns, public.order_attribution, public.campaign_spend from public, anon, authenticated, service_role;
create trigger audit_campaigns after insert or update on public.campaigns for each row execute function app.audit();

create function public.set_order_attribution(p_number text, p jsonb) returns void language plpgsql security definer set search_path = '' as $$
declare oid uuid; clean jsonb;
begin
  select id into oid from public.orders where number = upper(btrim(p_number));
  if oid is null then raise exception 'unknown_item'; end if;
  insert into public.order_attribution (order_id, source, medium, campaign, content, term, landing_path, referrer_host, click_network)
  values (oid, lower(left(p ->> 'source', 60)), lower(left(p ->> 'medium', 60)), lower(left(p ->> 'campaign', 80)), lower(left(p ->> 'content', 80)), lower(left(p ->> 'term', 80)),
    left(p ->> 'landing_path', 200), lower(left(p ->> 'referrer_host', 100)), case when p ->> 'click_network' in ('google', 'meta', 'tiktok', 'other') then p ->> 'click_network' end)
  on conflict (order_id) do nothing;
end $$;

create function public.admin_campaign_save(p jsonb) returns uuid language plpgsql security definer set search_path = '' as $$
declare cid uuid := nullif(p ->> 'id', '')::uuid; pid uuid := nullif(p ->> 'partner_id', '')::uuid;
begin
  perform app.require(app.is_admin());
  if cid is null then
    insert into public.campaigns (key, name, channel, partner_id, starts_on, ends_on, note) values (lower(btrim(p ->> 'key')), p ->> 'name', p ->> 'channel', pid, nullif(p ->> 'starts_on', '')::date, nullif(p ->> 'ends_on', '')::date, nullif(btrim(p ->> 'note'), '')) returning id into cid;
  else
    update public.campaigns set name = coalesce(p ->> 'name', name), channel = coalesce(p ->> 'channel', channel), partner_id = pid, starts_on = nullif(p ->> 'starts_on', '')::date, ends_on = nullif(p ->> 'ends_on', '')::date,
      status = coalesce(p ->> 'status', status), note = nullif(btrim(p ->> 'note'), '') where id = cid;
    if not found then raise exception 'unknown_item'; end if;
  end if;
  return cid;
exception when check_violation or unique_violation or invalid_datetime_format or invalid_text_representation then raise exception 'invalid_value';
end $$;

-- Ad spend is entered ONCE: it writes the expense-ledger row (advertising) and the campaign link together, so profit reports and ROAS never disagree or double count.
create function public.admin_campaign_spend_add(p_campaign uuid, p_spent_on date, p_currency text, p_amount_minor bigint, p_note text default null) returns uuid language plpgsql security definer set search_path = '' as $$
declare c public.campaigns; eid uuid; sid uuid;
begin
  perform app.require(app.is_owner());
  select * into c from public.campaigns where id = p_campaign;
  if not found then raise exception 'unknown_item'; end if;
  eid := public.admin_expense_save(jsonb_build_object('incurred_on', p_spent_on, 'category', 'advertising', 'currency', p_currency, 'amount_minor', p_amount_minor, 'supplier', c.channel, 'note', 'campaign ' || c.key));
  insert into public.campaign_spend (campaign_id, expense_id, spent_on, currency, amount_minor, note) values (p_campaign, eid, p_spent_on, upper(p_currency), p_amount_minor, left(p_note, 300)) returning id into sid;
  return sid;
end $$;

create function public.admin_campaign_list() returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  perform app.require(app.is_admin());
  return coalesce((select jsonb_agg(jsonb_build_object('id', c.id, 'key', c.key, 'name', c.name, 'channel', c.channel, 'partner_id', c.partner_id, 'status', c.status, 'starts_on', c.starts_on, 'ends_on', c.ends_on, 'note', c.note) order by c.created_at desc) from public.campaigns c), '[]');
end $$;

-- Per campaign and currency. Only paid orders count. Spend counts only entries whose ledger row is still recorded (not voided).
create function public.admin_campaign_report(p_from date default null, p_to date default null) returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare a timestamptz := coalesce(p_from, current_date - 89); b timestamptz := coalesce(p_to, current_date) + 1;
begin
  perform app.require(app.is_admin());
  return jsonb_build_object('from', a::date, 'to', (b - interval '1 day')::date, 'note', 'Per currency, no exchange rates. Orders are attributed to the first campaign seen at checkout. ROAS = net revenue / spend; empty when no spend is recorded.',
    'rows', coalesce((select jsonb_agg(to_jsonb(r) order by r.currency, r.campaign) from (
      with o as (select x.id, x.currency, x.currency_exponent, x.total_minor, coalesce(nullif(at.campaign, ''), '(none)') as campaign, coalesce(c.channel, case when at.campaign is null then 'unattributed' else 'unregistered' end) as channel,
          (select coalesce(sum(t.amount_minor), 0) from public.payment_transactions t where t.order_id = x.id and t.kind in ('refund', 'reversal')) as refunded,
          not exists (select 1 from public.orders y where lower(y.email) = lower(x.email) and y.paid_at < x.paid_at and y.status in ('paid', 'fulfilled', 'partially_refunded', 'refunded')) as first_order
        from public.orders x left join public.order_attribution at on at.order_id = x.id left join public.campaigns c on c.key = at.campaign
        where x.paid_at >= a and x.paid_at < b and x.status in ('paid', 'fulfilled', 'partially_refunded', 'refunded')),
      s as (select ca.key as campaign, cs.currency, sum(cs.amount_minor) as spend from public.campaign_spend cs join public.campaigns ca on ca.id = cs.campaign_id join public.expenses e on e.id = cs.expense_id
          where e.status = 'recorded' and cs.spent_on >= a::date and cs.spent_on < b::date group by 1, 2),
      g as (select campaign, max(channel) as channel, currency, max(currency_exponent) as exponent, count(*) as orders, sum(total_minor) as revenue, sum(refunded) as refunded, count(*) filter (where first_order) as new_customers from o group by campaign, currency)
      select coalesce(g.campaign, s.campaign) as campaign, g.channel, coalesce(g.currency, s.currency) as currency, g.exponent, coalesce(g.orders, 0) as orders, coalesce(g.revenue, 0) as revenue_minor, coalesce(g.refunded, 0) as refunded_minor,
        coalesce(g.revenue, 0) - coalesce(g.refunded, 0) as net_revenue_minor, coalesce(g.new_customers, 0) as new_customers, coalesce(s.spend, 0) as spend_minor,
        case when coalesce(s.spend, 0) > 0 then round((coalesce(g.revenue, 0) - coalesce(g.refunded, 0))::numeric / s.spend, 2) end as roas
      from g full join s on s.campaign = g.campaign and s.currency = g.currency) r), '[]'));
end $$;

-- 4. Promotional code performance.
create function public.admin_discount_report(p_from date default null, p_to date default null) returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare a timestamptz := coalesce(p_from, current_date - 89); b timestamptz := coalesce(p_to, current_date) + 1;
begin
  perform app.require(app.is_admin());
  return coalesce((select jsonb_agg(to_jsonb(r) order by r.currency, r.orders desc) from (
    select upper(x.discount_code) as code, x.currency, max(x.currency_exponent) as exponent, count(*) as orders, sum(x.total_minor) as revenue_minor, sum(x.discount_minor) as discount_given_minor,
      sum((select coalesce(sum(t.amount_minor), 0) from public.payment_transactions t where t.order_id = x.id and t.kind in ('refund', 'reversal'))) as refunded_minor,
      count(distinct lower(x.email)) as customers
    from public.orders x where x.discount_code is not null and x.paid_at >= a and x.paid_at < b and x.status in ('paid', 'fulfilled', 'partially_refunded', 'refunded') group by upper(x.discount_code), x.currency) r), '[]');
end $$;

-- 5. Customers, segments and repeat purchase. A "customer" is a lower-cased order email; accounts add type and professional category.
create function app.customers() returns table (email text, full_name text, country char(2), orders bigint, last_order_at timestamptz, first_order_at timestamptz, kind text, marketing boolean, state text, enquiries bigint, has_cart boolean)
language sql stable security definer set search_path = '' as $$
  with o as (select lower(email) as email, (array_agg(full_name order by paid_at desc))[1] as full_name, (array_agg(country order by paid_at desc))[1] as country, count(*) as orders, max(paid_at) as last_order_at, min(paid_at) as first_order_at
      from public.orders where status in ('paid', 'fulfilled', 'partially_refunded', 'refunded') group by 1),
    e as (select a.email, count(*) as n, (array_agg(a.kind))[1] as kind, (array_agg(a.country))[1] as country, (array_agg(a.contact_name))[1] as nm from public.accounts a left join public.enquiries q on q.account_id = a.id group by a.email),
    allm as (select email from o union select email from e union select email from public.saved_carts)
  select m.email, coalesce(o.full_name, e.nm), coalesce(o.country, e.country), coalesce(o.orders, 0), o.last_order_at, o.first_order_at, coalesce(e.kind, 'retail'), coalesce(p.marketing, false), coalesce(p.state, 'none'), coalesce(e.n, 0),
    exists (select 1 from public.saved_carts c where c.email = m.email)
  from allm m left join o on o.email = m.email left join e on e.email = m.email left join public.contact_preferences p on p.email = m.email
$$;
revoke execute on function app.customers() from public, anon, authenticated;

create function public.admin_segments(p_country text default null) returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare c text := nullif(upper(btrim(p_country)), '');
begin
  perform app.require(app.is_admin());
  return jsonb_build_object('country', c, 'segments', (select jsonb_build_object(
    'all_known_contacts', count(*), 'never_bought', count(*) filter (where orders = 0), 'one_time_buyers', count(*) filter (where orders = 1), 'repeat_buyers', count(*) filter (where orders >= 2),
    'lapsed_90_days', count(*) filter (where orders >= 1 and last_order_at < now() - interval '90 days'), 'trade_or_professional', count(*) filter (where kind <> 'retail'),
    'marketing_confirmed', count(*) filter (where marketing and state = 'confirmed'), 'pending_confirmation', count(*) filter (where state = 'pending'), 'unsubscribed', count(*) filter (where state = 'unsubscribed'),
    'enquirers_never_bought', count(*) filter (where enquiries > 0 and orders = 0), 'saved_cart_no_order', count(*) filter (where has_cart and orders = 0),
    'by_professional_category', coalesce((select jsonb_object_agg(k, n) from (select kind as k, count(*) as n from app.customers() where c is null or country = c group by kind) q), '{}'),
    'by_country', coalesce((select jsonb_object_agg(k, n) from (select coalesce(country::text, '??') as k, count(*) as n from app.customers() group by 1) q2), '{}'))
    from app.customers() where c is null or country = c));
end $$;

-- Lists people for the owner's own use. Each row says whether the person has confirmed marketing consent; the owner must send nothing promotional to anyone else.
create function public.admin_segment_list(p_segment text, p_country text default null, p_limit int default 100, p_offset int default 0) returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare c text := nullif(upper(btrim(p_country)), '');
begin
  perform app.require(app.is_admin());
  if p_segment not in ('never_bought', 'one_time_buyers', 'repeat_buyers', 'lapsed_90_days', 'trade_or_professional', 'marketing_confirmed', 'pending_confirmation', 'unsubscribed', 'enquirers_never_bought', 'saved_cart_no_order') then raise exception 'invalid_value'; end if;
  return coalesce((select jsonb_agg(to_jsonb(r)) from (select email, full_name, country, orders, last_order_at, kind, (marketing and state = 'confirmed') as marketing_confirmed, state as consent_state from app.customers() k
    where (c is null or k.country = c) and case p_segment when 'never_bought' then orders = 0 when 'one_time_buyers' then orders = 1 when 'repeat_buyers' then orders >= 2 when 'lapsed_90_days' then orders >= 1 and last_order_at < now() - interval '90 days'
      when 'trade_or_professional' then kind <> 'retail' when 'marketing_confirmed' then marketing and state = 'confirmed' when 'pending_confirmation' then state = 'pending' when 'unsubscribed' then state = 'unsubscribed'
      when 'enquirers_never_bought' then enquiries > 0 and orders = 0 else has_cart and orders = 0 end
    order by last_order_at desc nulls last, email limit least(greatest(coalesce(p_limit, 100), 1), 500) offset greatest(coalesce(p_offset, 0), 0)) r), '[]');
end $$;

-- Repeat purchase by first-order month and currency of the first order. A repeat means a second paid order within 90 days of the first.
create function public.admin_retention_report(p_from date default null, p_to date default null) returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare a timestamptz := coalesce(p_from, current_date - 365); b timestamptz := coalesce(p_to, current_date) + 1;
begin
  perform app.require(app.is_admin());
  return jsonb_build_object('from', a::date, 'to', (b - interval '1 day')::date, 'note', 'Customers are identified by order email. Per currency of the first order; no exchange rates.',
   'cohorts', coalesce((select jsonb_agg(to_jsonb(r) order by r.currency, r.cohort) from (
    with p as (select lower(email) as em, paid_at, currency, row_number() over (partition by lower(email) order by paid_at) as rn from public.orders where status in ('paid', 'fulfilled', 'partially_refunded', 'refunded')),
      f as (select em, paid_at as first_at, currency from p where rn = 1 and paid_at >= a and paid_at < b),
      s as (select em, paid_at as second_at from p where rn = 2)
    select to_char(f.first_at at time zone 'UTC', 'YYYY-MM') as cohort, f.currency, count(*) as customers, count(s.em) as with_second_order, count(s.em) filter (where s.second_at <= f.first_at + interval '90 days') as repeat_within_90_days,
      round(100.0 * count(s.em) filter (where s.second_at <= f.first_at + interval '90 days') / count(*), 1) as repeat_rate_percent,
      round(avg(extract(epoch from (s.second_at - f.first_at)) / 86400)::numeric, 1) as avg_days_to_second_order
    from f left join s on s.em = f.em group by 1, 2) r), '[]'),
   'summary', (select jsonb_build_object('customers', count(*), 'repeat_customers', count(*) filter (where n >= 2), 'repeat_rate_percent', round(100.0 * count(*) filter (where n >= 2) / nullif(count(*), 0), 1))
       from (select lower(email) as em, count(*) as n from public.orders where status in ('paid', 'fulfilled', 'partially_refunded', 'refunded') and paid_at >= a and paid_at < b group by 1) t));
end $$;

-- 6. Consent management for staff: counts, recent history, and the confirmed-only list.
create function public.admin_consent_summary() returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  perform app.require(app.is_admin());
  return jsonb_build_object('states', coalesce((select jsonb_object_agg(state, n) from (select state, count(*) as n from public.contact_preferences group by state) s), '{}'),
    'recent', coalesce((select jsonb_agg(jsonb_build_object('email', email, 'marketing', marketing, 'source', source, 'at', at) order by id desc) from (select * from public.consent_events order by id desc limit 50) e), '[]'));
end $$;

do $$ declare f record; begin
  for f in select p.oid::regprocedure as sig, p.proname from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname in
    ('marketing_confirm', 'save_cart', 'recover_cart', 'queue_cart_reminders', 'set_order_attribution', 'record_consent') loop
    execute format('revoke execute on function %s from public, anon, authenticated', f.sig);
    execute format('grant execute on function %s to service_role', f.sig);
  end loop;
  for f in select p.oid::regprocedure as sig from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname in
    ('admin_marketing_setting_set', 'admin_marketing_settings', 'admin_campaign_save', 'admin_campaign_spend_add', 'admin_campaign_list', 'admin_campaign_report', 'admin_discount_report', 'admin_segments', 'admin_segment_list', 'admin_retention_report', 'admin_consent_summary') loop
    execute format('revoke execute on function %s from public, anon', f.sig);
    execute format('grant execute on function %s to authenticated', f.sig);
  end loop;
end $$;
