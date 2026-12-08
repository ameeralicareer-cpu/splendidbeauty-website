create table public.categories (
  id uuid primary key default gen_random_uuid(),
  slug text not null unique, name text not null,
  created_at timestamptz not null default now()
);
create table public.products (
  id uuid primary key default gen_random_uuid(),
  code text not null unique check (code ~ '^SB-[A-Z0-9-]{3,20}$'),
  slug text not null unique,
  legacy_url text not null unique,
  title text not null, series text, description text,
  category_id uuid references public.categories (id),
  specs jsonb not null default '{}'::jsonb,
  specs_verified boolean not null default false,
  status text not null default 'draft' check (status in ('draft', 'published', 'archived')),
  created_at timestamptz not null default now(), updated_at timestamptz not null default now()
);
create table public.variants (
  id uuid primary key default gen_random_uuid(),
  product_id uuid not null references public.products (id),
  sku text not null unique,
  option_label text not null,          -- wording from the current site, unchanged
  steel_code text,                     -- stays null until certificates confirm the grade
  size text, colour text,
  status text not null default 'active' check (status in ('active', 'archived')),
  created_at timestamptz not null default now(),
  unique (product_id, option_label)
);
create table public.product_media (
  product_id uuid not null references public.products (id) on delete cascade,
  position int not null check (position > 0),
  path text not null check (path like '/images/%'),
  alt text,
  primary key (product_id, position)
);

create function app.can_edit_catalogue() returns boolean language sql stable set search_path = '' as
  $$ select app.mfa() and app.has_role('owner', 'admin', 'staff_catalogue') $$;

alter table public.categories enable row level security;
alter table public.products enable row level security;
alter table public.variants enable row level security;
alter table public.product_media enable row level security;
revoke all on public.categories, public.products, public.variants, public.product_media from anon, authenticated;
grant select on public.categories, public.products, public.variants, public.product_media to anon, authenticated;
grant insert, update on public.categories, public.products, public.variants to authenticated;
grant insert, update, delete on public.product_media to authenticated;

create policy categories_read on public.categories for select using (true);
create policy products_read on public.products for select using (status = 'published' or app.can_edit_catalogue());
create policy variants_read on public.variants for select using (
  app.can_edit_catalogue() or (status = 'active' and exists (select 1 from public.products p where p.id = product_id and p.status = 'published')));
create policy media_read on public.product_media for select using (
  app.can_edit_catalogue() or exists (select 1 from public.products p where p.id = product_id and p.status = 'published'));
create policy categories_insert on public.categories for insert to authenticated with check (app.can_edit_catalogue());
create policy categories_update on public.categories for update to authenticated using (app.can_edit_catalogue());
create policy products_insert on public.products for insert to authenticated with check (app.can_edit_catalogue());
create policy products_update on public.products for update to authenticated using (app.can_edit_catalogue());
create policy variants_insert on public.variants for insert to authenticated with check (app.can_edit_catalogue());
create policy variants_update on public.variants for update to authenticated using (app.can_edit_catalogue());
create policy media_write on public.product_media for all to authenticated using (app.can_edit_catalogue()) with check (app.can_edit_catalogue());

create trigger audit_products after insert or update on public.products for each row execute function app.audit();
create trigger audit_variants after insert or update on public.variants for each row execute function app.audit();
