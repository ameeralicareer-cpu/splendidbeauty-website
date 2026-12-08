create table public.stock_locations (
  id uuid primary key default gen_random_uuid(),
  code text not null unique, name text not null, country char(2) not null,
  created_at timestamptz not null default now()
);
create table public.inventory_balances (
  variant_id uuid not null references public.variants (id),
  location_id uuid not null references public.stock_locations (id),
  on_hand int not null default 0 check (on_hand >= 0),
  reserved int not null default 0 check (reserved >= 0),
  updated_at timestamptz not null default now(),
  primary key (variant_id, location_id),
  check (reserved <= on_hand)
);
create table public.stock_movements (
  id bigint generated always as identity primary key,
  variant_id uuid not null references public.variants (id),
  location_id uuid not null references public.stock_locations (id),
  delta int not null check (delta <> 0),
  reason text not null check (reason in ('count', 'purchase', 'sale', 'return', 'damage', 'correction', 'sample')),
  reference text not null,
  actor uuid default auth.uid(),
  at timestamptz not null default now(),
  unique (variant_id, location_id, reason, reference)
);
create table public.reservations (
  id uuid primary key default gen_random_uuid(),
  variant_id uuid not null, location_id uuid not null,
  quantity int not null check (quantity > 0),
  state text not null default 'active' check (state in ('active', 'committed', 'released', 'expired')),
  idempotency_key text not null unique check (length(idempotency_key) between 8 and 200),
  expires_at timestamptz not null,
  created_at timestamptz not null default now(),
  foreign key (variant_id, location_id) references public.inventory_balances (variant_id, location_id)
);
create index on public.reservations (expires_at) where state = 'active';
create trigger movements_append_only before update or delete on public.stock_movements for each row execute function app.append_only();

create function public.adjust_stock(p_variant uuid, p_location uuid, p_delta int, p_reason text, p_reference text)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not (app.mfa() and app.has_role('owner', 'admin', 'staff_orders')) then raise exception 'not_authorised'; end if;
  if p_reason = 'sale' then raise exception 'sales are recorded by checkout only'; end if;
  insert into public.inventory_balances (variant_id, location_id) values (p_variant, p_location) on conflict do nothing;
  insert into public.stock_movements (variant_id, location_id, delta, reason, reference)
    values (p_variant, p_location, p_delta, p_reason, p_reference);
  update public.inventory_balances set on_hand = on_hand + p_delta, updated_at = now()
    where variant_id = p_variant and location_id = p_location;
end $$;

-- Checkout functions: server (service_role) only. The balance row lock serialises competing buyers.
create function public.reserve_stock(p_variant uuid, p_location uuid, p_qty int, p_ttl interval, p_key text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare b public.inventory_balances; r public.reservations; new_id uuid;
begin
  if p_qty is null or p_qty < 1 or p_ttl is null or p_ttl <= interval '0' or p_ttl > interval '1 hour' then raise exception 'bad_request'; end if;
  select * into b from public.inventory_balances where variant_id = p_variant and location_id = p_location for update;
  if not found then raise exception 'insufficient_stock'; end if;
  select * into r from public.reservations where idempotency_key = p_key;
  if found then
    if (r.variant_id, r.location_id, r.quantity) is distinct from (p_variant, p_location, p_qty) then raise exception 'idempotency_conflict'; end if;
    return r.id;
  end if;
  if b.on_hand - b.reserved < p_qty then raise exception 'insufficient_stock'; end if;
  update public.inventory_balances set reserved = reserved + p_qty, updated_at = now()
    where variant_id = p_variant and location_id = p_location;
  insert into public.reservations (variant_id, location_id, quantity, idempotency_key, expires_at)
    values (p_variant, p_location, p_qty, p_key, now() + p_ttl) returning id into new_id;
  return new_id;
end $$;

-- Turns a paid reservation into exactly one stock movement. Repeat calls do nothing.
create function public.commit_reservation(p_reservation uuid)
returns text language plpgsql security definer set search_path = '' as $$
declare r public.reservations;
begin
  select * into r from public.reservations where id = p_reservation for update;
  if not found then raise exception 'unknown_reservation'; end if;
  if r.state = 'committed' then return 'already_committed'; end if;
  -- Paid too late: report it for manual reconciliation, never oversell silently.
  if r.state <> 'active' or r.expires_at <= now() then return 'needs_review'; end if;
  update public.inventory_balances set on_hand = on_hand - r.quantity, reserved = reserved - r.quantity, updated_at = now()
    where variant_id = r.variant_id and location_id = r.location_id;
  insert into public.stock_movements (variant_id, location_id, delta, reason, reference)
    values (r.variant_id, r.location_id, -r.quantity, 'sale', r.id::text);
  update public.reservations set state = 'committed' where id = r.id;
  return 'committed';
end $$;

create function app.close_reservation(p_reservation uuid, p_state text) returns boolean
language plpgsql security definer set search_path = '' as $$
declare r public.reservations;
begin
  select * into r from public.reservations where id = p_reservation for update;
  if not found or r.state <> 'active' then return false; end if;
  update public.inventory_balances set reserved = reserved - r.quantity, updated_at = now()
    where variant_id = r.variant_id and location_id = r.location_id;
  update public.reservations set state = p_state where id = r.id;
  return true;
end $$;
create function public.release_reservation(p_reservation uuid) returns boolean language sql security definer set search_path = '' as
  $$ select app.close_reservation(p_reservation, 'released') $$;
create function public.expire_reservations() returns int language plpgsql security definer set search_path = '' as $$
declare x record; n int := 0;
begin
  for x in select id from public.reservations where state = 'active' and expires_at <= now() order by variant_id, location_id, id for update skip locked loop
    if app.close_reservation(x.id, 'expired') then n := n + 1; end if;
  end loop;
  return n;
end $$;

alter table public.stock_locations enable row level security;
alter table public.inventory_balances enable row level security;
alter table public.stock_movements enable row level security;
alter table public.reservations enable row level security;
revoke all on public.stock_locations, public.inventory_balances, public.stock_movements, public.reservations from anon, authenticated;
grant select on public.stock_locations, public.inventory_balances, public.stock_movements, public.reservations to authenticated;
grant insert, update on public.stock_locations to authenticated;
create function app.can_see_stock() returns boolean language sql stable set search_path = '' as
  $$ select app.mfa() and app.has_role('owner', 'admin', 'staff_orders') $$;
create policy locations_read on public.stock_locations for select to authenticated using (app.can_see_stock());
create policy locations_insert on public.stock_locations for insert to authenticated with check (app.is_admin());
create policy locations_update on public.stock_locations for update to authenticated using (app.is_admin());
create policy balances_read on public.inventory_balances for select to authenticated using (app.can_see_stock());
create policy movements_read on public.stock_movements for select to authenticated using (app.can_see_stock());
create policy reservations_read on public.reservations for select to authenticated using (app.can_see_stock());

revoke execute on function public.reserve_stock(uuid, uuid, int, interval, text), public.commit_reservation(uuid),
  public.release_reservation(uuid), public.expire_reservations() from public, anon, authenticated;
grant execute on function public.reserve_stock(uuid, uuid, int, interval, text), public.commit_reservation(uuid),
  public.release_reservation(uuid), public.expire_reservations() to service_role;
revoke execute on function app.close_reservation(uuid, text), app.audit() from public;
revoke execute on function public.adjust_stock(uuid, uuid, int, text, text) from public, anon;
grant execute on function public.adjust_stock(uuid, uuid, int, text, text) to authenticated;
