-- Rolls back 0030. Certificate records and search-engine text are discarded; the certificate flags on materials are left as they are (the owner may edit them directly again).
drop function if exists public.admin_certificate_add(jsonb), public.admin_certificate_revoke(uuid, text), public.admin_certificates(), public.admin_collection_save(jsonb), public.admin_collections(), public.admin_catalogue_assignments(text, int, int), app.sync_certificate_flag(text);
drop table if exists public.material_certificates;
grant update (certificate_on_file) on public.materials to authenticated;
alter table public.collections drop column description, drop column seo_title, drop column seo_description, drop column position;
alter table public.categories drop column seo_title, drop column seo_description;

create or replace function public.storefront_facets(p_country text) returns jsonb language plpgsql stable security definer set search_path = '' as $$
#variable_conflict use_variable
declare country text := upper(coalesce(nullif(p_country, ''), 'GB'));
begin
  if country !~ '^[A-Z]{2}$' then raise exception 'bad_filter'; end if;
  return (with sp as (select * from app.storefront_products(country)) select jsonb_build_object(
    'country', country, 'market_supported', coalesce((select m.supported from public.markets m where m.country = country), false), 'products', (select count(*) from sp),
    'categories', coalesce((select jsonb_agg(jsonb_build_object('slug', c.slug, 'name', c.name, 'kind', c.kind, 'parent', pc.slug, 'products', (select count(*) from sp where sp.category_slug = c.slug or sp.parent_slug = c.slug)) order by c.position, c.name)
        from public.categories c left join public.categories pc on pc.id = c.parent_id where exists (select 1 from sp where sp.category_slug = c.slug or sp.parent_slug = c.slug)), '[]'),
    'collections', coalesce((select jsonb_agg(jsonb_build_object('slug', co.slug, 'name', co.name, 'products', (select count(*) from sp where co.slug = any (sp.collections))) order by co.name)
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
  if p ->> 'kind' is not null and p ->> 'kind' not in ('cutting', 'thinning', 'set', 'kit', 'razor', 'other') then raise exception 'invalid_value'; end if;
  if cid is null then
    insert into public.categories (slug, name, parent_id, kind, position) values (trim(both '-' from regexp_replace(lower(coalesce(nullif(p ->> 'slug', ''), nm)), '[^a-z0-9]+', '-', 'g')), nm, par, nullif(p ->> 'kind', ''), coalesce(nullif(p ->> 'position', '')::int, 100)) returning id into cid;
  else
    update public.categories set name = nm, parent_id = par, kind = nullif(p ->> 'kind', ''), position = coalesce(nullif(p ->> 'position', '')::int, position) where id = cid;
    if not found then raise exception 'unknown_item'; end if;
  end if;
  return cid;
exception when check_violation or unique_violation or invalid_text_representation then raise exception 'invalid_value';
end $$;
