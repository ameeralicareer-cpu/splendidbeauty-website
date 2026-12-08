-- Independent price per country. No currency conversion and no silent fallback.
create extension if not exists btree_gist;

create table public.markets (
  country char(2) primary key check (country ~ '^[A-Z]{2}$'),
  currency char(3) not null check (currency ~ '^[A-Z]{3}$'),
  currency_exponent smallint not null default 2 check (currency_exponent between 0 and 3),
  supported boolean not null default false,
  updated_at timestamptz not null default now(),
  unique (country, currency)
);
-- All switched off until currency, tax, courier and payment coverage are confirmed.
insert into public.markets (country, currency) values
  ('GB','GBP'), ('US','USD'), ('DE','EUR'), ('FR','EUR'), ('IT','EUR'), ('CA','CAD'), ('AU','AUD');

create table public.market_prices (
  id uuid primary key default gen_random_uuid(),
  variant_id uuid not null references public.variants (id),
  country char(2) not null,
  currency char(3) not null,
  tier text not null default 'retail' check (tier in ('retail', 'trade')),
  min_qty int not null default 1 check (min_qty >= 1),
  amount_minor bigint not null check (amount_minor > 0),
  state text not null default 'draft' check (state in ('draft', 'approved', 'retired')),
  valid_from timestamptz not null default now(),
  valid_to timestamptz check (valid_to is null or valid_to > valid_from),
  created_by uuid default auth.uid(),
  approved_by uuid, approved_at timestamptz,
  created_at timestamptz not null default now(),
  foreign key (country, currency) references public.markets (country, currency),
  constraint one_approved_price exclude using gist (
    variant_id with =, country with =, tier with =, min_qty with =,
    tstzrange(valid_from, coalesce(valid_to, 'infinity')) with &&
  ) where (state = 'approved')
);
create index on public.market_prices (variant_id, country);

create function app.protect_price() returns trigger language plpgsql set search_path = '' as $$
begin
  if tg_op = 'DELETE' then
    if old.state <> 'draft' then raise exception 'published prices are kept as history'; end if;
    return old;
  end if;
  if old.state = 'retired' then raise exception 'retired prices cannot change'; end if;
  if old.state = 'approved' and (new.variant_id, new.country, new.currency, new.tier, new.min_qty, new.amount_minor, new.valid_from)
       is distinct from (old.variant_id, old.country, old.currency, old.tier, old.min_qty, old.amount_minor, old.valid_from)
  then raise exception 'approved prices are immutable; end this one and add a new draft'; end if;
  if old.state = 'approved' and new.state = 'draft' then raise exception 'approved prices cannot return to draft'; end if;
  return new;
end $$;
create trigger protect_price before update or delete on public.market_prices for each row execute function app.protect_price();
create trigger audit_prices after insert or update or delete on public.market_prices for each row execute function app.audit();
create trigger audit_markets after update on public.markets for each row execute function app.audit();

-- Publishing a price is an owner action with MFA.
create function public.approve_price(p_price uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare p public.market_prices;
begin
  if not app.is_owner() then raise exception 'not_authorised'; end if;
  select * into p from public.market_prices where id = p_price and state = 'draft' for update;
  if not found then raise exception 'no_draft_price'; end if;
  -- End the price it replaces at the moment the new one starts.
  update public.market_prices set
      state = case when valid_from >= p.valid_from then 'retired' else state end,
      valid_to = case when valid_from >= p.valid_from then valid_to else p.valid_from end
    where state = 'approved' and variant_id = p.variant_id and country = p.country and tier = p.tier and min_qty = p.min_qty
      and coalesce(valid_to, 'infinity') > p.valid_from;
  update public.market_prices set state = 'approved', approved_by = auth.uid(), approved_at = now() where id = p_price;
end $$;

-- The only price the checkout may use. No row means: do not sell, offer an enquiry.
create function public.resolve_price(p_variant uuid, p_country text, p_qty int default 1, p_business uuid default null)
returns table (price_id uuid, amount_minor bigint, currency char(3), currency_exponent smallint, tier text)
language sql stable security definer set search_path = '' as $$
  select mp.id, mp.amount_minor, mp.currency, m.currency_exponent, mp.tier
  from public.market_prices mp
  join public.markets m on m.country = mp.country and m.supported
  join public.variants v on v.id = mp.variant_id and v.status = 'active'
  join public.products pr on pr.id = v.product_id and pr.status = 'published'
  where mp.variant_id = p_variant and mp.country = upper(p_country) and mp.state = 'approved'
    and mp.valid_from <= now() and (mp.valid_to is null or mp.valid_to > now())
    and p_qty >= 1 and mp.min_qty <= p_qty
    and (mp.tier = 'retail' or (p_business is not null and app.is_approved_member(p_business)))
  order by (mp.tier = 'trade') desc, mp.min_qty desc
  limit 1
$$;

alter table public.markets enable row level security;
alter table public.market_prices enable row level security;
revoke all on public.markets, public.market_prices from anon, authenticated;
grant select on public.markets, public.market_prices to anon, authenticated;
grant update (supported, updated_at) on public.markets to authenticated;
grant insert, update, delete on public.market_prices to authenticated;

create policy markets_read on public.markets for select using (true);
create policy markets_update on public.markets for update to authenticated using (app.is_owner()) with check (app.is_owner());
create policy price_read_public on public.market_prices for select using (
  tier = 'retail' and state = 'approved' and valid_from <= now() and (valid_to is null or valid_to > now()));
create policy price_read_trade on public.market_prices for select to authenticated using (
  tier = 'trade' and state = 'approved' and valid_from <= now() and (valid_to is null or valid_to > now()) and app.has_approved_business());
create policy price_read_admin on public.market_prices for select to authenticated using (app.is_admin());
create policy price_insert on public.market_prices for insert to authenticated with check (app.is_admin() and state = 'draft' and approved_by is null);
create policy price_update on public.market_prices for update to authenticated using (app.is_admin() and state = 'draft') with check (app.is_admin() and state = 'draft' and approved_by is null);
create policy price_delete on public.market_prices for delete to authenticated using (app.is_admin() and state = 'draft');

revoke execute on function public.approve_price(uuid) from public, anon;
grant execute on function public.approve_price(uuid) to authenticated;
grant execute on function public.resolve_price(uuid, text, int, uuid) to anon, authenticated, service_role;
