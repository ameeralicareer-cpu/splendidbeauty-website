-- Identity, roles, businesses, trade applications, audit. Deny by default.
create schema app;
grant usage on schema app to anon, authenticated, service_role;

create table public.profiles (
  user_id uuid primary key references auth.users (id) on delete cascade,
  full_name text, phone text,
  status text not null default 'active' check (status in ('active', 'suspended')),
  created_at timestamptz not null default now(), updated_at timestamptz not null default now()
);
create table public.role_assignments (
  user_id uuid not null references auth.users (id) on delete cascade,
  role text not null check (role in ('owner', 'admin', 'staff_catalogue', 'staff_orders', 'sales_rep', 'affiliate')),
  granted_by uuid references auth.users (id),
  created_at timestamptz not null default now(),
  primary key (user_id, role)
);
create table public.businesses (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(btrim(name)) between 2 and 200),
  kind text not null check (kind in ('trade', 'distributor', 'academy', 'private_label')),
  status text not null default 'pending' check (status in ('pending', 'verified', 'approved', 'rejected', 'suspended')),
  created_by uuid not null references auth.users (id),
  created_at timestamptz not null default now(), updated_at timestamptz not null default now()
);
create table public.business_memberships (
  business_id uuid not null references public.businesses (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  member_role text not null default 'member' check (member_role in ('manager', 'member')),
  created_at timestamptz not null default now(),
  primary key (business_id, user_id)
);
create index on public.business_memberships (user_id);
create table public.trade_applications (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses (id),
  applicant uuid not null references auth.users (id),
  status text not null default 'submitted' check (status in ('submitted', 'verified', 'approved', 'rejected')),
  message text check (length(message) <= 2000),
  reviewer uuid references auth.users (id), reviewed_at timestamptz,
  created_at timestamptz not null default now()
);
create index on public.trade_applications (business_id);
create table public.audit_events (
  id bigint generated always as identity primary key,
  at timestamptz not null default now(),
  actor uuid, action text not null, entity text not null, entity_id text, detail jsonb
);

-- Helpers. security definer + empty search_path so policies cannot be hijacked.
create function app.mfa() returns boolean language sql stable set search_path = '' as
  $$ select coalesce(auth.jwt() ->> 'aal', '') = 'aal2' $$;
create function app.has_role(variadic wanted text[]) returns boolean language sql stable security definer set search_path = '' as
  $$ select exists (select 1 from public.role_assignments r
       left join public.profiles p on p.user_id = r.user_id
       where r.user_id = auth.uid() and r.role = any (wanted) and coalesce(p.status, 'active') = 'active') $$;
-- Every privileged read or write needs a second factor.
create function app.is_admin() returns boolean language sql stable set search_path = '' as
  $$ select app.mfa() and app.has_role('owner', 'admin') $$;
create function app.is_owner() returns boolean language sql stable set search_path = '' as
  $$ select app.mfa() and app.has_role('owner') $$;
create function app.is_member(b uuid) returns boolean language sql stable security definer set search_path = '' as
  $$ select exists (select 1 from public.business_memberships m where m.business_id = b and m.user_id = auth.uid()) $$;
create function app.is_approved_member(b uuid) returns boolean language sql stable security definer set search_path = '' as
  $$ select exists (select 1 from public.business_memberships m join public.businesses x on x.id = m.business_id
       where m.business_id = b and m.user_id = auth.uid() and x.status = 'approved') $$;
create function app.has_approved_business() returns boolean language sql stable security definer set search_path = '' as
  $$ select exists (select 1 from public.business_memberships m join public.businesses x on x.id = m.business_id
       where m.user_id = auth.uid() and x.status = 'approved') $$;

create function app.audit() returns trigger language plpgsql security definer set search_path = '' as $$
declare row_data jsonb := to_jsonb(case when tg_op = 'DELETE' then old else new end);
begin
  insert into public.audit_events (actor, action, entity, entity_id, detail)
  values (auth.uid(), lower(tg_op), tg_table_name,
          coalesce(row_data ->> 'id', row_data ->> 'user_id', row_data ->> 'country'),
          jsonb_build_object('old', case when tg_op <> 'INSERT' then to_jsonb(old) end,
                             'new', case when tg_op <> 'DELETE' then to_jsonb(new) end));
  return null;
end $$;
create function app.append_only() returns trigger language plpgsql as
  $$ begin raise exception '% is append-only', tg_table_name; end $$;
create trigger audit_events_append_only before update or delete on public.audit_events
  for each row execute function app.append_only();
create trigger audit_roles after insert or update or delete on public.role_assignments for each row execute function app.audit();
create trigger audit_businesses after insert or update or delete on public.businesses for each row execute function app.audit();

-- A signed-in user starts a business application; it is always pending.
create function public.create_business(p_name text, p_kind text, p_message text default null)
returns uuid language plpgsql security definer set search_path = '' as $$
declare b uuid;
begin
  if auth.uid() is null then raise exception 'sign_in_required'; end if;
  if (select count(*) from public.businesses where created_by = auth.uid()) >= 3 then raise exception 'too_many_applications'; end if;
  insert into public.businesses (name, kind, created_by) values (p_name, p_kind, auth.uid()) returning id into b;
  insert into public.business_memberships (business_id, user_id, member_role) values (b, auth.uid(), 'manager');
  insert into public.trade_applications (business_id, applicant, message) values (b, auth.uid(), p_message);
  return b;
end $$;

create function public.review_business(p_business uuid, p_status text)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not app.is_admin() then raise exception 'not_authorised'; end if;
  if p_status not in ('verified', 'approved', 'rejected', 'suspended') then raise exception 'bad_status'; end if;
  if app.is_member(p_business) then raise exception 'cannot_review_own_business'; end if;
  update public.businesses set status = p_status, updated_at = now() where id = p_business;
  if not found then raise exception 'unknown_business'; end if;
  update public.trade_applications set status = case when p_status = 'suspended' then status else p_status end,
         reviewer = auth.uid(), reviewed_at = now() where business_id = p_business;
end $$;

alter table public.profiles enable row level security;
alter table public.role_assignments enable row level security;
alter table public.businesses enable row level security;
alter table public.business_memberships enable row level security;
alter table public.trade_applications enable row level security;
alter table public.audit_events enable row level security;

revoke all on public.profiles, public.role_assignments, public.businesses, public.business_memberships,
  public.trade_applications, public.audit_events from anon, authenticated;
grant select, insert on public.profiles to authenticated;
grant update (full_name, phone, updated_at) on public.profiles to authenticated;
grant select, insert, delete on public.role_assignments to authenticated;
grant select on public.businesses, public.business_memberships, public.trade_applications, public.audit_events to authenticated;

create policy own_profile_read on public.profiles for select to authenticated using (user_id = auth.uid() or app.is_admin());
create policy own_profile_insert on public.profiles for insert to authenticated with check (user_id = auth.uid() and status = 'active');
create policy own_profile_update on public.profiles for update to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());
create policy roles_read on public.role_assignments for select to authenticated using (user_id = auth.uid() or app.is_admin());
-- Only the owner (with MFA) changes permissions, and nobody can create another owner through the API.
create policy roles_grant on public.role_assignments for insert to authenticated with check (app.is_owner() and role <> 'owner' and granted_by = auth.uid());
create policy roles_revoke on public.role_assignments for delete to authenticated using (app.is_owner() and role <> 'owner');
create policy business_read on public.businesses for select to authenticated using (app.is_member(id) or app.is_admin());
create policy membership_read on public.business_memberships for select to authenticated using (app.is_member(business_id) or app.is_admin());
create policy application_read on public.trade_applications for select to authenticated using (app.is_member(business_id) or app.is_admin());
create policy audit_read on public.audit_events for select to authenticated using (app.is_admin());

revoke execute on function public.create_business(text, text, text), public.review_business(uuid, text) from public, anon;
grant execute on function public.create_business(text, text, text), public.review_business(uuid, text) to authenticated;
