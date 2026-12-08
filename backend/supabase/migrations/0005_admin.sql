-- Admin management: reference materials, collections, pre-orders, media, price lifecycle, CSV import.
-- All admin RPCs run as the caller (security invoker) so row level security still decides.

create table public.materials (
  code text primary key check (code ~ '^[A-Z0-9_]{2,20}$'),
  name text not null,
  hrc_min smallint not null, hrc_max smallint not null check (hrc_max >= hrc_min),
  certificate_on_file boolean not null default false
);
-- Owner-supplied reference. Assigning one to a variant is a deliberate, confirmed action.
insert into public.materials (code, name, hrc_min, hrc_max) values
  ('STAINLESS', 'Stainless steel', 50, 52),
  ('JP_C420', 'Japanese stainless steel C420', 55, 56),
  ('JP_C440', 'Japanese stainless steel C440', 59, 60);

alter table public.variants
  add column steel_review_note text,
  add column preorder_enabled boolean not null default false,
  add column preorder_working_days smallint not null default 20 check (preorder_working_days between 1 and 120),
  add constraint variants_steel_code_fk foreign key (steel_code) references public.materials (code),
  add constraint variants_sku_format check (sku ~ '^[A-Za-z0-9][A-Za-z0-9_-]{2,49}$');

create table public.collections (
  id uuid primary key default gen_random_uuid(),
  slug text not null unique check (slug ~ '^[a-z0-9-]{2,60}$'),
  name text not null,
  status text not null default 'draft' check (status in ('draft', 'published', 'archived'))
);
create table public.collection_products (
  collection_id uuid not null references public.collections (id) on delete cascade,
  product_id uuid not null references public.products (id),
  position int not null default 1,
  primary key (collection_id, product_id)
);
alter table public.materials enable row level security;
alter table public.collections enable row level security;
alter table public.collection_products enable row level security;
revoke all on public.materials, public.collections, public.collection_products from anon, authenticated;
grant select on public.materials, public.collections, public.collection_products to anon, authenticated;
grant update (certificate_on_file) on public.materials to authenticated;
grant insert, update on public.collections to authenticated;
grant insert, update, delete on public.collection_products to authenticated;
create policy materials_read on public.materials for select using (true);
create policy materials_update on public.materials for update to authenticated using (app.is_owner()) with check (app.is_owner());
create policy collections_read on public.collections for select using (status = 'published' or app.can_edit_catalogue());
create policy collections_insert on public.collections for insert to authenticated with check (app.can_edit_catalogue());
create policy collections_update on public.collections for update to authenticated using (app.can_edit_catalogue());
create policy collection_products_read on public.collection_products for select using (
  app.can_edit_catalogue() or exists (select 1 from public.collections c where c.id = collection_id and c.status = 'published'));
create policy collection_products_write on public.collection_products for all to authenticated
  using (app.can_edit_catalogue()) with check (app.can_edit_catalogue());

grant insert on public.markets to authenticated;
create policy markets_insert on public.markets for insert to authenticated with check (app.is_owner() and not supported);
create trigger audit_markets_insert after insert on public.markets for each row execute function app.audit();
create trigger audit_categories after insert or update on public.categories for each row execute function app.audit();
create trigger audit_collections after insert or update on public.collections for each row execute function app.audit();
create trigger audit_collection_products after insert or update or delete on public.collection_products for each row execute function app.audit();
create trigger audit_media after insert or update or delete on public.product_media for each row execute function app.audit();
create trigger audit_materials after update on public.materials for each row execute function app.audit();
create trigger audit_movements after insert on public.stock_movements for each row execute function app.audit();

create function app.require(ok boolean) returns void language plpgsql set search_path = '' as
  $$ begin if not coalesce(ok, false) then raise exception 'not_authorised'; end if; end $$;
create function app.is_staff() returns boolean language sql stable set search_path = '' as
  $$ select app.mfa() and app.has_role('owner', 'admin', 'staff_catalogue', 'staff_orders') $$;

create function public.admin_me() returns jsonb language sql stable set search_path = '' as $$
  select jsonb_build_object('user_id', auth.uid(), 'mfa', app.mfa(),
    'roles', coalesce((select jsonb_agg(role order by role) from public.role_assignments where user_id = auth.uid()), '[]'))
$$;

create function public.admin_overview() returns jsonb language plpgsql stable set search_path = '' as $$
begin
  perform app.require(app.is_staff());
  return jsonb_build_object(
    'products', (select count(*) from public.products),
    'published', (select count(*) from public.products where status = 'published'),
    'variants', (select count(*) from public.variants),
    'steel_to_review', (select count(*) from public.variants where steel_review_note is not null and steel_code is null),
    'draft_prices', (select count(*) from public.market_prices where state = 'draft'),
    'markets_on', (select count(*) from public.markets where supported),
    'units_on_hand', (select coalesce(sum(on_hand), 0) from public.inventory_balances));
end $$;

create function public.admin_list_products(p_search text default '', p_limit int default 25, p_offset int default 0)
returns jsonb language plpgsql stable set search_path = '' as $$
declare q text := '%' || replace(replace(replace(coalesce(p_search, ''), '\', '\\'), '%', '\%'), '_', '\_') || '%';
begin
  perform app.require(app.is_staff());
  return (with m as (
      select p.id, p.code, p.title, p.series, p.status,
             (select count(*) from public.variants v where v.product_id = p.id) as variants
      from public.products p
      where p.code ilike q or p.title ilike q or coalesce(p.series, '') ilike q)
    select jsonb_build_object('total', (select count(*) from m), 'items', coalesce(
      (select jsonb_agg(to_jsonb(x)) from (select * from m order by code limit least(greatest(p_limit, 1), 100) offset greatest(p_offset, 0)) x), '[]')));
end $$;

create function public.admin_get_product(p_id uuid) returns jsonb language plpgsql stable set search_path = '' as $$
begin
  perform app.require(app.is_staff());
  return (select jsonb_build_object(
    'product', to_jsonb(p),
    'variants', coalesce((select jsonb_agg(to_jsonb(v) order by v.sku) from public.variants v where v.product_id = p.id), '[]'),
    'media', coalesce((select jsonb_agg(jsonb_build_object('position', position, 'path', path, 'alt', alt) order by position) from public.product_media where product_id = p.id), '[]'),
    'collections', coalesce((select jsonb_agg(collection_id) from public.collection_products where product_id = p.id), '[]'))
    from public.products p where p.id = p_id);
end $$;

create function public.admin_save_product(p jsonb) returns uuid language plpgsql set search_path = '' as $$
declare pid uuid := (p ->> 'id')::uuid;
begin
  perform app.require(app.can_edit_catalogue());
  if pid is null then
    insert into public.products (code, slug, legacy_url, title, series, description, category_id, specs, status)
    values (upper(p ->> 'code'), lower(p ->> 'code'), '/products/' || lower(p ->> 'code'), p ->> 'title',
            nullif(p ->> 'series', ''), nullif(p ->> 'description', ''), nullif(p ->> 'category_id', '')::uuid,
            coalesce(p -> 'specs', '{}'), coalesce(nullif(p ->> 'status', ''), 'draft'))
    returning id into pid;
  else
    -- code, slug and legacy_url are never edited here: existing URLs must not change.
    update public.products set
      title = coalesce(p ->> 'title', title),
      series = case when p ? 'series' then nullif(p ->> 'series', '') else series end,
      description = case when p ? 'description' then nullif(p ->> 'description', '') else description end,
      category_id = case when p ? 'category_id' then nullif(p ->> 'category_id', '')::uuid else category_id end,
      specs = coalesce(p -> 'specs', specs),
      status = coalesce(nullif(p ->> 'status', ''), status),
      updated_at = now()
    where id = pid;
    if not found then raise exception 'not_found'; end if;
  end if;
  return pid;
end $$;

create function public.admin_save_variant(p jsonb) returns uuid language plpgsql set search_path = '' as $$
declare vid uuid := (p ->> 'id')::uuid; current_steel text; wanted text := nullif(p ->> 'steel_code', '');
begin
  perform app.require(app.can_edit_catalogue());
  if vid is not null then
    select steel_code into current_steel from public.variants where id = vid;
    if not found then raise exception 'not_found'; end if;
  end if;
  if p ? 'steel_code' and wanted is distinct from current_steel and wanted is not null
     and coalesce(p ->> 'steel_confirmed', '') <> 'true' then raise exception 'steel_confirmation_required'; end if;
  if vid is null then
    insert into public.variants (product_id, sku, option_label, steel_code, size, colour, preorder_enabled, preorder_working_days)
    values ((p ->> 'product_id')::uuid, p ->> 'sku', p ->> 'option_label', wanted, nullif(p ->> 'size', ''), nullif(p ->> 'colour', ''),
            coalesce((p ->> 'preorder_enabled')::boolean, false), coalesce((p ->> 'preorder_working_days')::smallint, 20))
    returning id into vid;
  else
    update public.variants set
      option_label = coalesce(p ->> 'option_label', option_label),
      steel_code = case when p ? 'steel_code' then wanted else steel_code end,
      size = case when p ? 'size' then nullif(p ->> 'size', '') else size end,
      colour = case when p ? 'colour' then nullif(p ->> 'colour', '') else colour end,
      status = coalesce(nullif(p ->> 'status', ''), status),
      preorder_enabled = coalesce((p ->> 'preorder_enabled')::boolean, preorder_enabled),
      preorder_working_days = coalesce((p ->> 'preorder_working_days')::smallint, preorder_working_days)
    where id = vid;
  end if;
  return vid;
end $$;

create function public.admin_set_media(p_product uuid, p_media jsonb) returns int language plpgsql set search_path = '' as $$
declare n int;
begin
  perform app.require(app.can_edit_catalogue());
  if jsonb_array_length(p_media) > 20 then raise exception 'too_many_images'; end if;
  if exists (select 1 from jsonb_array_elements(p_media) e where coalesce(e ->> 'path', '') !~ '^/images/[A-Za-z0-9_./ -]+\.(jpg|jpeg|png|webp|mp4)$' or e ->> 'path' like '%..%')
    then raise exception 'bad_media_path'; end if;
  delete from public.product_media where product_id = p_product;
  insert into public.product_media (product_id, position, path, alt)
    select p_product, ord, e ->> 'path', nullif(e ->> 'alt', '') from jsonb_array_elements(p_media) with ordinality t(e, ord);
  get diagnostics n = row_count;
  return n;
end $$;

create function public.admin_lookups() returns jsonb language plpgsql stable set search_path = '' as $$
begin
  perform app.require(app.is_staff());
  return jsonb_build_object(
    'categories', coalesce((select jsonb_agg(to_jsonb(c) order by c.name) from public.categories c), '[]'),
    'collections', coalesce((select jsonb_agg(to_jsonb(c) order by c.name) from public.collections c), '[]'),
    'materials', (select jsonb_agg(to_jsonb(m) order by m.hrc_min) from public.materials m),
    'markets', (select jsonb_agg(to_jsonb(m) order by m.country) from public.markets m),
    'locations', case when app.can_see_stock() then coalesce((select jsonb_agg(to_jsonb(l) order by l.code) from public.stock_locations l), '[]') else '[]'::jsonb end);
end $$;

create function public.admin_save_group(p_kind text, p jsonb) returns uuid language plpgsql set search_path = '' as $$
declare gid uuid := (p ->> 'id')::uuid;
begin
  perform app.require(app.can_edit_catalogue());
  if p_kind = 'category' then
    if gid is null then insert into public.categories (slug, name) values (p ->> 'slug', p ->> 'name') returning id into gid;
    else update public.categories set name = p ->> 'name' where id = gid; end if;
  elsif p_kind = 'collection' then
    if gid is null then insert into public.collections (slug, name) values (p ->> 'slug', p ->> 'name') returning id into gid;
    else update public.collections set name = coalesce(p ->> 'name', name), status = coalesce(p ->> 'status', status) where id = gid; end if;
  else raise exception 'bad_request'; end if;
  return gid;
end $$;

create function public.admin_set_collections(p_product uuid, p_collections uuid[]) returns void language plpgsql set search_path = '' as $$
begin
  perform app.require(app.can_edit_catalogue());
  delete from public.collection_products where product_id = p_product and not collection_id = any (p_collections);
  insert into public.collection_products (collection_id, product_id) select unnest(p_collections), p_product on conflict do nothing;
end $$;

create function public.admin_list_prices(p_country text, p_search text default '', p_limit int default 50, p_offset int default 0)
returns jsonb language plpgsql stable set search_path = '' as $$
declare q text := '%' || replace(replace(coalesce(p_search, ''), '%', ''), '_', '\_') || '%';
begin
  perform app.require(app.is_admin());
  return (with m as (select v.id as variant_id, v.sku, v.option_label, p.title from public.variants v join public.products p on p.id = v.product_id
                     where v.sku ilike q or p.title ilike q)
    select jsonb_build_object('total', (select count(*) from m), 'items', coalesce((select jsonb_agg(to_jsonb(x) || jsonb_build_object('prices',
        coalesce((select jsonb_agg(jsonb_build_object('id', mp.id, 'amount_minor', mp.amount_minor, 'currency', mp.currency, 'tier', mp.tier,
                    'min_qty', mp.min_qty, 'state', mp.state, 'valid_from', mp.valid_from, 'valid_to', mp.valid_to) order by mp.tier, mp.min_qty, mp.created_at)
                  from public.market_prices mp where mp.variant_id = x.variant_id and mp.country = upper(p_country) and mp.state <> 'retired'
                    and (mp.valid_to is null or mp.valid_to > now())), '[]')))
      from (select * from m order by sku limit least(greatest(p_limit, 1), 200) offset greatest(p_offset, 0)) x), '[]')));
end $$;

-- One draft per variant, country, tier and quantity: saving again replaces it.
create function public.admin_save_price_draft(p_variant uuid, p_country text, p_amount bigint, p_tier text default 'retail', p_min_qty int default 1)
returns uuid language plpgsql set search_path = '' as $$
declare cur char(3); pid uuid;
begin
  perform app.require(app.is_admin());
  select currency into cur from public.markets where country = upper(p_country);
  if cur is null then raise exception 'unknown_market'; end if;
  delete from public.market_prices where variant_id = p_variant and country = upper(p_country) and tier = p_tier and min_qty = p_min_qty and state = 'draft';
  insert into public.market_prices (variant_id, country, currency, amount_minor, tier, min_qty)
    values (p_variant, upper(p_country), cur, p_amount, p_tier, p_min_qty) returning id into pid;
  return pid;
end $$;

create function public.admin_delete_price_draft(p_price uuid) returns void language plpgsql set search_path = '' as $$
begin
  perform app.require(app.is_admin());
  delete from public.market_prices where id = p_price and state = 'draft';
  if not found then raise exception 'not_found'; end if;
end $$;

create function public.end_price(p_price uuid) returns void language plpgsql security definer set search_path = '' as $$
begin
  perform app.require(app.is_owner());
  update public.market_prices set
    state = case when valid_from >= now() then 'retired' else state end,
    valid_to = case when valid_from >= now() then valid_to else now() end
  where id = p_price and state = 'approved' and (valid_to is null or valid_to > now());
  if not found then raise exception 'not_found'; end if;
end $$;

create function public.admin_set_market(p_country text, p_supported boolean, p_currency text default null) returns void language plpgsql set search_path = '' as $$
begin
  perform app.require(app.is_owner());
  update public.markets set supported = p_supported, updated_at = now() where country = upper(p_country);
  if not found then
    if p_currency is null then raise exception 'currency_required'; end if;
    insert into public.markets (country, currency, currency_exponent)
      values (upper(p_country), upper(p_currency), case when upper(p_currency) in ('JPY','KRW','CLP','ISK') then 0 when upper(p_currency) in ('KWD','BHD','OMR','JOD') then 3 else 2 end);
  end if;
end $$;

create function public.admin_list_stock(p_location uuid, p_search text default '', p_limit int default 50, p_offset int default 0)
returns jsonb language plpgsql stable set search_path = '' as $$
declare q text := '%' || replace(replace(coalesce(p_search, ''), '%', ''), '_', '\_') || '%';
begin
  perform app.require(app.can_see_stock());
  return (with m as (select v.id as variant_id, v.sku, v.option_label, p.title, v.preorder_enabled, v.preorder_working_days,
                       coalesce(b.on_hand, 0) as on_hand, coalesce(b.reserved, 0) as reserved
                     from public.variants v join public.products p on p.id = v.product_id
                     left join public.inventory_balances b on b.variant_id = v.id and b.location_id = p_location
                     where v.sku ilike q or p.title ilike q)
    select jsonb_build_object('total', (select count(*) from m), 'items', coalesce((select jsonb_agg(to_jsonb(x)) from
      (select * from m order by sku limit least(greatest(p_limit, 1), 200) offset greatest(p_offset, 0)) x), '[]')));
end $$;

create function public.admin_save_location(p_code text, p_name text, p_country text) returns uuid language plpgsql set search_path = '' as $$
declare lid uuid;
begin
  perform app.require(app.is_admin());
  insert into public.stock_locations (code, name, country) values (upper(p_code), p_name, upper(p_country)) returning id into lid;
  return lid;
end $$;

create function public.admin_audit(p_limit int default 50, p_before bigint default null) returns jsonb language plpgsql stable set search_path = '' as $$
begin
  perform app.require(app.is_admin());
  return coalesce((select jsonb_agg(to_jsonb(x)) from (select id, at, actor, action, entity, entity_id, detail from public.audit_events
    where p_before is null or id < p_before order by id desc limit least(greatest(p_limit, 1), 200)) x), '[]');
end $$;

-- Owner grants a role to someone who already has a sign-in. Needs auth.users, hence definer.
create function public.admin_set_role(p_email text, p_role text, p_grant boolean) returns void language plpgsql security definer set search_path = '' as $$
declare uid uuid;
begin
  perform app.require(app.is_owner());
  if p_role = 'owner' then raise exception 'not_authorised'; end if;
  select id into uid from auth.users where lower(email) = lower(p_email);
  if uid is null then raise exception 'unknown_user'; end if;
  if p_grant then insert into public.role_assignments (user_id, role, granted_by) values (uid, p_role, auth.uid()) on conflict do nothing;
  else delete from public.role_assignments where user_id = uid and role = p_role; end if;
end $$;

-- CSV import. The API parses the file; this validates every row and applies all or nothing.
-- p_apply = false is a preview: same checks, nothing kept.
create function public.admin_import(p_kind text, p_rows jsonb, p_apply boolean default false)
returns jsonb language plpgsql set search_path = '' as $$
declare r jsonb; n int := 0; created int := 0; updated int := 0; errors jsonb := '[]';
        pid uuid; vid uuid; loc uuid; cur char(3); exp smallint; amount bigint; have int; want int; cat uuid;
begin
  perform app.require(case p_kind when 'catalogue' then app.can_edit_catalogue() when 'prices' then app.is_admin() when 'stock' then app.can_see_stock() else false end);
  if jsonb_typeof(p_rows) <> 'array' or jsonb_array_length(p_rows) > 2000 then raise exception 'bad_request'; end if;
  begin
    for r in select value from jsonb_array_elements(p_rows) loop
      n := n + 1;
      begin
        if p_kind = 'catalogue' then
          if coalesce(r ->> 'product_code', '') = '' or coalesce(r ->> 'sku', '') = '' or coalesce(r ->> 'title', '') = '' or coalesce(r ->> 'option_label', '') = ''
            then raise exception 'product_code, sku, title and option_label are required'; end if;
          cat := null;
          if coalesce(r ->> 'category', '') <> '' then
            insert into public.categories (slug, name) values (trim(both '-' from regexp_replace(lower(r ->> 'category'), '[^a-z0-9]+', '-', 'g')), r ->> 'category')
              on conflict (slug) do nothing;
            select id into cat from public.categories where slug = trim(both '-' from regexp_replace(lower(r ->> 'category'), '[^a-z0-9]+', '-', 'g'));
          end if;
          select id into pid from public.products where code = upper(r ->> 'product_code');
          if pid is null then
            insert into public.products (code, slug, legacy_url, title, series, category_id)
              values (upper(r ->> 'product_code'), lower(r ->> 'product_code'), '/products/' || lower(r ->> 'product_code'), r ->> 'title', nullif(r ->> 'series', ''), cat)
              returning id into pid;
          else
            update public.products set title = r ->> 'title', series = coalesce(nullif(r ->> 'series', ''), series), category_id = coalesce(cat, category_id), updated_at = now()
              where id = pid and (title, series, category_id) is distinct from (r ->> 'title', coalesce(nullif(r ->> 'series', ''), series), coalesce(cat, category_id));
          end if;
          -- Specifications and images only fill gaps, so a repeated import never undoes later edits.
          if coalesce(r ->> 'specs', '') <> '' then
            if jsonb_typeof((r ->> 'specs')::jsonb) <> 'object' then raise exception 'specs must be a JSON object'; end if;
            update public.products set specs = (r ->> 'specs')::jsonb where id = pid and specs = '{}'::jsonb;
          end if;
          if coalesce(r ->> 'images', '') <> '' and not exists (select 1 from public.product_media where product_id = pid) then
            perform public.admin_set_media(pid, (select jsonb_agg(jsonb_build_object('path', x) order by o) from unnest(string_to_array(r ->> 'images', '|')) with ordinality t(x, o)));
          end if;
          select id into vid from public.variants where sku = r ->> 'sku';
          if vid is null then
            -- Steel grade is never assigned by import.
            insert into public.variants (product_id, sku, option_label, steel_review_note)
              values (pid, r ->> 'sku', r ->> 'option_label', nullif(r ->> 'steel_review_note', ''));
            created := created + 1;
          else
            if not exists (select 1 from public.variants where id = vid and product_id = pid) then raise exception 'sku belongs to another product'; end if;
            update public.variants set option_label = r ->> 'option_label' where id = vid and option_label <> r ->> 'option_label';
            updated := updated + 1;
          end if;
        else
          select id into vid from public.variants where sku = r ->> 'sku';
          if vid is null then raise exception 'unknown sku'; end if;
          if p_kind = 'prices' then
            select currency, currency_exponent into cur, exp from public.markets where country = upper(r ->> 'country');
            if cur is null then raise exception 'unknown country'; end if;
            if upper(coalesce(r ->> 'currency', '')) <> cur then raise exception 'currency must be %', cur; end if;
            if coalesce(r ->> 'amount', '') !~ '^\d{1,9}(\.\d{1,3})?$' or scale((r ->> 'amount')::numeric) > exp then raise exception 'bad amount'; end if;
            amount := ((r ->> 'amount')::numeric * power(10, exp))::bigint;
            perform public.admin_save_price_draft(vid, r ->> 'country', amount, coalesce(nullif(r ->> 'tier', ''), 'retail'), coalesce(nullif(r ->> 'min_qty', '')::int, 1));
            created := created + 1;
          else
            select id into loc from public.stock_locations where code = upper(r ->> 'location');
            if loc is null then raise exception 'unknown location'; end if;
            if coalesce(r ->> 'on_hand', '') !~ '^\d{1,6}$' then raise exception 'on_hand must be a whole number'; end if;
            want := (r ->> 'on_hand')::int;
            select coalesce(max(on_hand), 0) into have from public.inventory_balances where variant_id = vid and location_id = loc;
            if want <> have then
              perform public.adjust_stock(vid, loc, want - have, 'count', 'csv ' || clock_timestamp()::text || ' row ' || n);
              updated := updated + 1;
            end if;
          end if;
        end if;
      exception when others then
        errors := errors || jsonb_build_object('row', n, 'message', sqlerrm);
      end;
    end loop;
    if not p_apply or jsonb_array_length(errors) > 0 then raise exception using errcode = 'P0099', message = 'rollback_preview'; end if;
  exception when sqlstate 'P0099' then
    return jsonb_build_object('applied', false, 'rows', n, 'created', created, 'updated', updated, 'errors', errors);
  end;
  return jsonb_build_object('applied', true, 'rows', n, 'created', created, 'updated', updated, 'errors', errors);
end $$;

create function public.admin_export(p_kind text) returns jsonb language plpgsql stable set search_path = '' as $$
begin
  if p_kind = 'catalogue' then
    perform app.require(app.can_edit_catalogue());
    return coalesce((select jsonb_agg(jsonb_build_object('product_code', p.code, 'title', p.title, 'series', p.series, 'category', c.name,
      'sku', v.sku, 'option_label', v.option_label, 'steel_review_note', v.steel_review_note, 'status', p.status) order by p.code, v.sku)
      from public.products p join public.variants v on v.product_id = p.id left join public.categories c on c.id = p.category_id), '[]');
  elsif p_kind = 'prices' then
    perform app.require(app.is_admin());
    return coalesce((select jsonb_agg(jsonb_build_object('sku', v.sku, 'country', mp.country, 'currency', mp.currency, 'tier', mp.tier, 'min_qty', mp.min_qty,
      'amount', round(mp.amount_minor / power(10, m.currency_exponent)::numeric, m.currency_exponent), 'state', mp.state) order by v.sku, mp.country, mp.tier, mp.min_qty)
      from public.market_prices mp join public.variants v on v.id = mp.variant_id join public.markets m on m.country = mp.country
      where mp.state <> 'retired' and (mp.valid_to is null or mp.valid_to > now())), '[]');
  elsif p_kind = 'stock' then
    perform app.require(app.can_see_stock());
    return coalesce((select jsonb_agg(jsonb_build_object('sku', v.sku, 'location', l.code, 'on_hand', b.on_hand, 'reserved', b.reserved) order by v.sku, l.code)
      from public.inventory_balances b join public.variants v on v.id = b.variant_id join public.stock_locations l on l.id = b.location_id), '[]');
  end if;
  raise exception 'bad_request';
end $$;

do $$ declare f record; begin
  for f in select p.oid::regprocedure as sig from pg_proc p where p.pronamespace = 'public'::regnamespace and (p.proname like 'admin\_%' or p.proname = 'end_price') loop
    execute format('revoke execute on function %s from public, anon', f.sig);
    execute format('grant execute on function %s to authenticated', f.sig);
  end loop;
end $$;
