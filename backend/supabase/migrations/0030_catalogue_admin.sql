-- 0030: catalogue administration. Search-engine titles and descriptions for categories and collections, collection descriptions, a record of the steel
-- certificates the owner has checked (a grade counts as verified only while an unrevoked record exists), and staff tools for them.
-- Additive. Nothing is invented: no certificate, grade, size or handedness is created by this migration.

alter table public.categories add column seo_title text check (seo_title is null or length(seo_title) <= 70), add column seo_description text check (seo_description is null or length(seo_description) <= 160);
alter table public.collections add column description text check (description is null or length(description) <= 600), add column seo_title text check (seo_title is null or length(seo_title) <= 70),
  add column seo_description text check (seo_description is null or length(seo_description) <= 160), add column position int not null default 100;

create table public.material_certificates (
  id uuid primary key default gen_random_uuid(),
  material_code text not null references public.materials (code),
  reference text not null check (length(btrim(reference)) between 3 and 120),
  issuer text not null check (length(btrim(issuer)) between 2 and 120),
  issued_on date,
  note text check (note is null or length(note) <= 300),
  checked_by uuid not null default auth.uid(),
  created_at timestamptz not null default now(),
  revoked_at timestamptz, revoked_reason text check (revoked_reason is null or length(revoked_reason) between 3 and 300),
  check ((revoked_at is null) = (revoked_reason is null))
);
create index on public.material_certificates (material_code) where revoked_at is null;
alter table public.material_certificates enable row level security;
revoke all on public.material_certificates from public, anon, authenticated, service_role;
create trigger audit_material_certificates after insert or update or delete on public.material_certificates for each row execute function app.audit();
-- The flag can no longer be flipped by hand; it follows the records.
revoke update (certificate_on_file) on public.materials from authenticated;
create function app.sync_certificate_flag(p_code text) returns void language sql security definer set search_path = '' as $$
  update public.materials set certificate_on_file = exists (select 1 from public.material_certificates c where c.material_code = p_code and c.revoked_at is null) where code = p_code
$$;
revoke execute on function app.sync_certificate_flag(text) from public, anon, authenticated;

create function public.admin_certificate_add(p jsonb) returns uuid language plpgsql security definer set search_path = '' as $$
declare cid uuid;
begin
  perform app.require(app.is_owner()); perform app.require_fresh();
  insert into public.material_certificates (material_code, reference, issuer, issued_on, note)
    values (p ->> 'material', btrim(p ->> 'reference'), btrim(p ->> 'issuer'), nullif(p ->> 'issued_on', '')::date, nullif(btrim(p ->> 'note'), '')) returning id into cid;
  perform app.sync_certificate_flag(p ->> 'material');
  return cid;
exception when check_violation or foreign_key_violation or not_null_violation or invalid_datetime_format or invalid_text_representation then raise exception 'invalid_value';
end $$;
create function public.admin_certificate_revoke(p_id uuid, p_reason text) returns void language plpgsql security definer set search_path = '' as $$
declare m text;
begin
  perform app.require(app.is_owner()); perform app.require_fresh();
  update public.material_certificates set revoked_at = now(), revoked_reason = btrim(p_reason) where id = p_id and revoked_at is null returning material_code into m;
  if m is null then raise exception 'unknown_item'; end if;
  perform app.sync_certificate_flag(m);
exception when check_violation then raise exception 'invalid_value';
end $$;
create function public.admin_certificates() returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  perform app.require(app.can_edit_catalogue());
  return jsonb_build_object(
    'materials', coalesce((select jsonb_agg(jsonb_build_object('code', m.code, 'name', m.name, 'hrc_min', m.hrc_min, 'hrc_max', m.hrc_max, 'verified', m.certificate_on_file,
        'variants', (select count(*) from public.variants v where v.steel_code = m.code)) order by m.hrc_min) from public.materials m), '[]'),
    'certificates', coalesce((select jsonb_agg(jsonb_build_object('id', c.id, 'material', c.material_code, 'reference', c.reference, 'issuer', c.issuer, 'issued_on', c.issued_on, 'note', c.note,
        'created_at', c.created_at, 'revoked_at', c.revoked_at, 'revoked_reason', c.revoked_reason) order by c.created_at desc) from public.material_certificates c), '[]'));
end $$;
revoke execute on function public.admin_certificate_add(jsonb), public.admin_certificate_revoke(uuid, text), public.admin_certificates() from public, anon;
grant execute on function public.admin_certificate_add(jsonb), public.admin_certificate_revoke(uuid, text), public.admin_certificates() to authenticated;

-- Collections: staff list and save (the earlier group tool only knew name and status).
create function public.admin_collection_save(p jsonb) returns uuid language plpgsql security definer set search_path = '' as $$
declare cid uuid := nullif(p ->> 'id', '')::uuid; nm text := btrim(coalesce(p ->> 'name', '')); st text := coalesce(nullif(p ->> 'status', ''), 'draft');
begin
  perform app.require(app.can_edit_catalogue());
  if length(nm) < 2 or length(nm) > 80 or st not in ('draft', 'published', 'archived') then raise exception 'invalid_value'; end if;
  if cid is null then
    insert into public.collections (slug, name, status, description, seo_title, seo_description, position)
      values (trim(both '-' from regexp_replace(lower(coalesce(nullif(p ->> 'slug', ''), nm)), '[^a-z0-9]+', '-', 'g')), nm, st, nullif(btrim(p ->> 'description'), ''), nullif(btrim(p ->> 'seo_title'), ''), nullif(btrim(p ->> 'seo_description'), ''), coalesce(nullif(p ->> 'position', '')::int, 100)) returning id into cid;
  else
    update public.collections set name = nm, status = st, description = nullif(btrim(p ->> 'description'), ''), seo_title = nullif(btrim(p ->> 'seo_title'), ''), seo_description = nullif(btrim(p ->> 'seo_description'), ''),
      position = coalesce(nullif(p ->> 'position', '')::int, position) where id = cid;
    if not found then raise exception 'unknown_item'; end if;
  end if;
  return cid;
exception when check_violation or unique_violation or invalid_text_representation then raise exception 'invalid_value';
end $$;
create function public.admin_collections() returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  perform app.require(app.can_edit_catalogue());
  return coalesce((select jsonb_agg(jsonb_build_object('id', c.id, 'slug', c.slug, 'name', c.name, 'status', c.status, 'description', c.description, 'seo_title', c.seo_title, 'seo_description', c.seo_description,
    'position', c.position, 'products', (select count(*) from public.collection_products cp where cp.collection_id = c.id)) order by c.position, c.name) from public.collections c), '[]');
end $$;
revoke execute on function public.admin_collection_save(jsonb), public.admin_collections() from public, anon;
grant execute on function public.admin_collection_save(jsonb), public.admin_collections() to authenticated;

-- Staff list of which category and collections each product sits in, for the assignment screen.
create function public.admin_catalogue_assignments(p_search text default '', p_limit int default 25, p_offset int default 0) returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare q text := '%' || replace(replace(replace(coalesce(p_search, ''), '\', ''), '%', ''), '_', '\_') || '%';
begin
  perform app.require(app.can_edit_catalogue());
  return jsonb_build_object('total', (select count(*) from public.products p where p.code ilike q or p.title ilike q),
    'items', coalesce((select jsonb_agg(x) from (select jsonb_build_object('id', p.id, 'code', p.code, 'title', p.title, 'status', p.status, 'category_id', p.category_id,
        'collections', coalesce((select jsonb_agg(cp.collection_id) from public.collection_products cp where cp.product_id = p.id), '[]'),
        'attributes', coalesce((select jsonb_object_agg(a.key, jsonb_build_object('value', a.value, 'verified', a.verified)) from public.product_attributes a where a.product_id = p.id), '{}'),
        'images', (select count(*) from public.product_media m where m.product_id = p.id), 'images_without_text', (select count(*) from public.product_media m where m.product_id = p.id and nullif(btrim(m.alt), '') is null)) as x
      from public.products p where p.code ilike q or p.title ilike q order by p.code limit least(greatest(p_limit, 1), 100) offset greatest(p_offset, 0)) s), '[]'));
end $$;
revoke execute on function public.admin_catalogue_assignments(text, int, int) from public, anon;
grant execute on function public.admin_catalogue_assignments(text, int, int) to authenticated;

-- Public facets and the category save now carry the search-engine fields.
create or replace function public.storefront_facets(p_country text) returns jsonb language plpgsql stable security definer set search_path = '' as $$
#variable_conflict use_variable
declare country text := upper(coalesce(nullif(p_country, ''), 'GB'));
begin
  if country !~ '^[A-Z]{2}$' then raise exception 'bad_filter'; end if;
  return (with sp as (select * from app.storefront_products(country)) select jsonb_build_object(
    'country', country, 'market_supported', coalesce((select m.supported from public.markets m where m.country = country), false), 'products', (select count(*) from sp),
    'categories', coalesce((select jsonb_agg(jsonb_build_object('slug', c.slug, 'name', c.name, 'kind', c.kind, 'parent', pc.slug, 'seo_title', c.seo_title, 'seo_description', c.seo_description, 'products', (select count(*) from sp where sp.category_slug = c.slug or sp.parent_slug = c.slug)) order by c.position, c.name)
        from public.categories c left join public.categories pc on pc.id = c.parent_id where exists (select 1 from sp where sp.category_slug = c.slug or sp.parent_slug = c.slug)), '[]'),
    'collections', coalesce((select jsonb_agg(jsonb_build_object('slug', co.slug, 'name', co.name, 'description', co.description, 'seo_title', co.seo_title, 'seo_description', co.seo_description, 'products', (select count(*) from sp where co.slug = any (sp.collections))) order by co.name)
        from public.collections co where co.status = 'published' and exists (select 1 from sp where co.slug = any (sp.collections))), '[]'),
    'kinds', coalesce((select jsonb_agg(jsonb_build_object('kind', k, 'products', n) order by k) from (select kind as k, count(*) as n from sp where kind is not null group by kind) x), '[]'),
    'steel_verified', coalesce((select jsonb_agg(jsonb_build_object('code', mt.code, 'name', mt.name, 'products', (select count(*) from sp where mt.code = any (sp.steel_verified))) order by mt.code) from public.materials mt where mt.certificate_on_file), '[]'),
    'steel_listed', coalesce((select jsonb_agg(jsonb_build_object('label', l, 'products', n) order by l) from (select l, count(distinct sp.id) as n from sp, unnest(sp.steel_listed) l group by l) x), '[]'),
    'sizes_listed', jsonb_build_object('min_inches', (select min(size_min) from sp), 'max_inches', (select max(size_max) from sp), 'values', coalesce((select jsonb_agg(v order by v) from (select distinct size_min as v from sp where size_min is not null union select distinct size_max from sp where size_max is not null) y), '[]')),
    'handedness', coalesce((select jsonb_agg(jsonb_build_object('value', h, 'products', n) order by h) from (select handedness as h, count(*) as n from sp where handedness is not null group by handedness) x), '[]'),
    'handle_types', coalesce((select jsonb_agg(jsonb_build_object('value', h, 'products', n) order by h) from (select handle_type as h, count(*) as n from sp where handle_type is not null group by handle_type) x), '[]'),
    'price', (select case when count(from_minor) = 0 then null else jsonb_build_object('min_minor', min(from_minor), 'max_minor', max(from_minor), 'currency', (array_agg(currency))[1], 'exponent', (array_agg(exponent))[1]) end from sp),
    'availability', coalesce((select jsonb_object_agg(a, n) from (select availability as a, count(*) as n from sp group by availability) x), '{}')) );
end $$;

create or replace function public.admin_category_save(p jsonb) returns uuid language plpgsql security definer set search_path = '' as $$
declare cid uuid := nullif(p ->> 'id', '')::uuid; par uuid := nullif(p ->> 'parent_id', '')::uuid; nm text := btrim(coalesce(p ->> 'name', ''));
begin
  perform app.require(app.can_edit_catalogue());
  if length(nm) < 2 or length(nm) > 80 then raise exception 'invalid_value'; end if;
  if nullif(p ->> 'kind', '') is not null and p ->> 'kind' not in ('cutting', 'thinning', 'set', 'kit', 'razor', 'other') then raise exception 'invalid_value'; end if;
  if cid is null then
    insert into public.categories (slug, name, parent_id, kind, position, seo_title, seo_description) values (trim(both '-' from regexp_replace(lower(coalesce(nullif(p ->> 'slug', ''), nm)), '[^a-z0-9]+', '-', 'g')), nm, par, nullif(p ->> 'kind', ''), coalesce(nullif(p ->> 'position', '')::int, 100), nullif(btrim(p ->> 'seo_title'), ''), nullif(btrim(p ->> 'seo_description'), '')) returning id into cid;
  else
    update public.categories set name = nm, parent_id = par, kind = nullif(p ->> 'kind', ''), position = coalesce(nullif(p ->> 'position', '')::int, position), seo_title = nullif(btrim(p ->> 'seo_title'), ''), seo_description = nullif(btrim(p ->> 'seo_description'), '') where id = cid;
    if not found then raise exception 'unknown_item'; end if;
  end if;
  return cid;
exception when check_violation or unique_violation or invalid_text_representation then raise exception 'invalid_value';
end $$;

