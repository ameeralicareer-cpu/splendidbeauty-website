-- Country and region tax rules. There are NO built-in rates: nothing is taxed until the owner enters a rate
-- that his accountant has confirmed, and approves it. Prices are tax-inclusive; the order records how much of
-- the total is tax so invoices and reports can show it. Adding tax on top of a price is not supported.
create table public.tax_rules (
  id uuid primary key default gen_random_uuid(),
  country char(2) not null references public.markets (country),
  region text check (region is null or region = upper(btrim(region)) and length(region) between 1 and 40),
  label text not null check (length(btrim(label)) between 1 and 40),          -- for example "VAT" or "Sales tax"
  rate_bp int not null check (rate_bp between 0 and 10000),                     -- basis points: 2000 = 20%
  prices_include_tax boolean not null default true check (prices_include_tax),
  registration_ref text check (length(registration_ref) <= 60),                 -- entered by the owner, never invented
  state text not null default 'draft' check (state in ('draft', 'approved', 'retired')),
  approved_at timestamptz, created_at timestamptz not null default now(), updated_at timestamptz not null default now()
);
create unique index one_live_tax_rule on public.tax_rules (country, coalesce(region, '')) where state = 'approved';
create trigger audit_tax after insert or update or delete on public.tax_rules for each row execute function app.audit();
alter table public.tax_rules enable row level security;
revoke all on public.tax_rules from anon, authenticated;
grant select, insert, update, delete on public.tax_rules to service_role;

alter table public.orders add column tax_minor bigint not null default 0 check (tax_minor >= 0),
  add column tax_label text, add column tax_rate_bp int;

-- The order's own country and region pick the rule; a region rule beats a country rule. Browsers send no tax.
create function app.order_tax() returns trigger language plpgsql security definer set search_path = '' as $$
declare r public.tax_rules;
begin
  select * into r from public.tax_rules where state = 'approved' and country = new.country
    and (region is null or region = upper(btrim(coalesce(new.ship_to ->> 'region', ''))))
  order by region is null limit 1;
  if found then
    new.tax_rate_bp := r.rate_bp; new.tax_label := r.label;
    new.tax_minor := round(new.total_minor::numeric * r.rate_bp / (10000 + r.rate_bp));
  else
    new.tax_minor := 0; new.tax_label := null; new.tax_rate_bp := null;
  end if;
  return new;
end $$;
create trigger order_tax before insert on public.orders for each row execute function app.order_tax();
revoke execute on function app.order_tax() from public, anon, authenticated;

create function public.admin_tax_list() returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  perform app.require(app.is_admin());
  return coalesce((select jsonb_agg(to_jsonb(t) order by t.country, t.region nulls first, t.created_at) from public.tax_rules t), '[]');
end $$;
create function public.admin_tax_save(p jsonb) returns uuid language plpgsql security definer set search_path = '' as $$
declare i uuid := nullif(p ->> 'id', '')::uuid; rate int;
begin
  perform app.require(app.is_owner());
  if p ->> 'rate_percent' !~ '^\d{1,2}(\.\d{1,2})?$|^100(\.0{1,2})?$' then raise exception 'bad_request'; end if;
  rate := round((p ->> 'rate_percent')::numeric * 100);
  if coalesce((p ->> 'prices_include_tax')::boolean, true) is not true then raise exception 'exclusive_tax_not_supported'; end if;
  if i is null then
    insert into public.tax_rules (country, region, label, rate_bp, registration_ref)
    values (upper(p ->> 'country'), nullif(upper(btrim(p ->> 'region')), ''), btrim(p ->> 'label'), rate, nullif(btrim(p ->> 'registration_ref'), '')) returning id into i;
  else
    if (select state from public.tax_rules where id = i) <> 'draft' then raise exception 'tax_rule_locked'; end if; -- retire it and add a new one
    update public.tax_rules set label = btrim(p ->> 'label'), rate_bp = rate, registration_ref = nullif(btrim(p ->> 'registration_ref'), ''), updated_at = now() where id = i;
  end if;
  return i;
end $$;
create function public.admin_tax_state(p_id uuid, p_state text) returns void language plpgsql security definer set search_path = '' as $$
begin
  perform app.require(app.is_owner());
  if p_state not in ('approved', 'retired') then raise exception 'bad_request'; end if;
  update public.tax_rules set state = p_state, updated_at = now(), approved_at = case when p_state = 'approved' then now() else approved_at end
    where id = p_id and (state = 'draft' and p_state = 'approved' or state = 'approved' and p_state = 'retired');
  if not found then raise exception 'not_found'; end if;
end $$;
revoke execute on function public.admin_tax_list(), public.admin_tax_save(jsonb), public.admin_tax_state(uuid, text) from public, anon;
grant execute on function public.admin_tax_list(), public.admin_tax_save(jsonb), public.admin_tax_state(uuid, text) to authenticated;
