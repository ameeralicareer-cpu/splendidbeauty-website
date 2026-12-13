-- 0029: catalogue discovery (categories tree, attributes, search, filters, comparison, product detail), saved carts without an email,
-- order attribution that also reads promotion codes and referral links, and a privilege tidy-up. Additive; no price, stock, market or product is changed.
-- Nothing is invented: steel is "verified" only when a certificate is on file for the grade assigned to the variant; handedness and handle type
-- stay empty until the owner records them; sizes are read only from the size wording already on the product listing.

-- 1. Internal helper functions are not callable by browser roles (they hold cost and discount rules).
do $$ declare f record; begin
  for f in select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace
           where n.nspname = 'app' and p.proname in ('price_margin', 'qty_rule_issues', 'ship_cost', 'qty_discount_pct') loop
    execute format('revoke execute on function %s from public, anon, authenticated', f.sig);
    execute format('grant execute on function %s to service_role', f.sig);
  end loop;
end $$;

-- 2. Categories: sub-categories (two levels at most) and a kind used for "cutting" and "thinning" filters.
alter table public.categories add column parent_id uuid references public.categories (id), add column kind text check (kind in ('cutting', 'thinning', 'set', 'kit', 'razor', 'other')),
  add column position int not null default 100, add constraint categories_not_own_parent check (parent_id is null or parent_id <> id);
create function app.categories_tree_guard() returns trigger language plpgsql set search_path = '' as $$
begin
  if new.parent_id is not null and exists (select 1 from public.categories c where c.id = new.parent_id and c.parent_id is not null) then raise exception 'category_too_deep'; end if;
  if tg_op = 'UPDATE' and exists (select 1 from public.categories c where c.parent_id = new.id) and new.parent_id is not null then raise exception 'category_too_deep'; end if;
  return new;
end $$;
create trigger categories_tree_guard before insert or update of parent_id on public.categories for each row execute function app.categories_tree_guard();
-- Existing category names, read at face value: scissors for cutting, the texturising scissor for thinning, sets, kits and razors.
update public.categories set kind = case slug
  when 'hair-cutting-scissors' then 'cutting' when 'texturising-scissor' then 'thinning' when '2-piece-scissor-set' then 'set' when '8-piece-scissor-set' then 'set'
  when '4-piece-kit' then 'kit' when '5-piece-kit' then 'kit' when 'shavette-razor' then 'razor' end
  where kind is null and slug in ('hair-cutting-scissors', 'texturising-scissor', '2-piece-scissor-set', '8-piece-scissor-set', '4-piece-kit', '5-piece-kit', 'shavette-razor');
create index on public.categories (parent_id);
create index on public.collection_products (product_id);
create index on public.variants (product_id) where status = 'active';
create index on public.products (status, category_id);

-- 3. Product attributes that cannot be read from existing data. Empty until the owner records them; only verified ones are ever shown.
create table public.product_attributes (
  product_id uuid not null references public.products (id) on delete cascade,
  key text not null check (key in ('handedness', 'handle_type')),
  value text not null check (value ~ '^[a-z][a-z0-9 -]{1,40}$'),
  verified boolean not null default false,
  source text check (source is null or length(source) <= 200),
  updated_by uuid default auth.uid(), updated_at timestamptz not null default now(),
  primary key (product_id, key),
  check (key <> 'handedness' or value in ('right', 'left', 'ambidextrous', 'both')),
  check (not verified or length(btrim(coalesce(source, ''))) >= 5)
);
alter table public.product_attributes enable row level security;
revoke all on public.product_attributes from public, anon, authenticated, service_role;
create trigger audit_product_attributes after insert or update or delete on public.product_attributes for each row execute function app.audit();

-- Sizes: only inch figures that already appear in the listing's own Size wording (for example 6" to 7").
create function app.listed_sizes(p_specs jsonb) returns numeric[] language sql immutable set search_path = '' as $$
  select case when count(*) = 0 then null else array[min(n), max(n)] end
  from (select (m[1])::numeric as n from regexp_matches(coalesce(p_specs ->> 'Size', ''), '(\d+(?:\.\d+)?)\s*(?:"|”|in\M|inch)', 'g') m) s where n between 3 and 12
$$;
revoke execute on function app.listed_sizes(jsonb) from public, anon, authenticated;

-- 4. One internal view of what the shop can show for a country. Prices come only from approved prices in a market that is switched on.
create type app.storefront_row as (
  id uuid, code text, title text, series text, description text, url text, image text, created_at timestamptz,
  category_slug text, category_name text, parent_slug text, parent_name text, kind text,
  specs jsonb, specs_verified boolean, size_min numeric, size_max numeric,
  from_minor bigint, currency char(3), exponent smallint, availability text, avail_rank int,
  collections text[], steel_verified text[], steel_listed text[], handedness text, handle_type text, skus text);
create function app.storefront_products(p_country text) returns setof app.storefront_row
language sql stable security definer set search_path = '' as $$
  select p.id, p.code, p.title, p.series, p.description, p.legacy_url,
    (select m.path from public.product_media m where m.product_id = p.id order by m.position limit 1), p.created_at,
    c.slug, c.name, pc.slug, pc.name, c.kind,
    p.specs, p.specs_verified, (app.listed_sizes(p.specs))[1], (app.listed_sizes(p.specs))[2],
    pr.amount, pr.currency, pr.exponent, av.availability, av.rank,
    coalesce((select array_agg(distinct co.slug order by co.slug) from public.collection_products cp join public.collections co on co.id = cp.collection_id and co.status = 'published' where cp.product_id = p.id), '{}'),
    coalesce((select array_agg(distinct v.steel_code order by v.steel_code) from public.variants v join public.materials mt on mt.code = v.steel_code and mt.certificate_on_file where v.product_id = p.id and v.status = 'active'), '{}'),
    coalesce((select array_agg(distinct v.option_label order by v.option_label) from public.variants v where v.product_id = p.id and v.status = 'active'), '{}'),
    (select a.value from public.product_attributes a where a.product_id = p.id and a.key = 'handedness' and a.verified),
    (select a.value from public.product_attributes a where a.product_id = p.id and a.key = 'handle_type' and a.verified),
    lower((select string_agg(v.sku, ' ') from public.variants v where v.product_id = p.id and v.status = 'active'))
  from public.products p
  left join public.categories c on c.id = p.category_id left join public.categories pc on pc.id = c.parent_id
  left join lateral (
    select min(r.amount_minor) as amount, (array_agg(r.currency))[1] as currency, (array_agg(r.currency_exponent))[1] as exponent
    from public.variants v, lateral public.resolve_price(v.id, p_country, 1, null) r where v.product_id = p.id and v.status = 'active' and r.price_id is not null) pr on true
  left join lateral (
    select case when min(x.rank) = 1 then 'in_stock' when min(x.rank) = 2 then 'preorder' when min(x.rank) = 3 then 'unconfirmed' when min(x.rank) = 4 then 'out_of_stock' else 'enquire' end as availability, coalesce(min(x.rank), 5) as rank
    from (select case
        when r.price_id is null then 5
        when exists (select 1 from public.inventory_balances b where b.variant_id = v.id and b.on_hand > b.reserved) then 1
        when v.preorder_enabled then 2
        when exists (select 1 from public.inventory_balances b where b.variant_id = v.id) then 4
        else 3 end as rank
      from public.variants v left join lateral public.resolve_price(v.id, p_country, 1, null) r on true where v.product_id = p.id and v.status = 'active') x) av on true
  where p.status = 'published'
$$;
revoke execute on function app.storefront_products(text) from public, anon, authenticated;
revoke usage on type app.storefront_row from public, anon, authenticated;
grant execute on function app.storefront_products(text) to service_role;

create function app.product_card(r app.storefront_row) returns jsonb language sql immutable set search_path = '' as $$
  select jsonb_build_object(
    'code', r.code, 'title', r.title, 'series', r.series, 'url', r.url, 'image', r.image,
    'category', case when r.category_slug is null then null else jsonb_build_object('slug', r.category_slug, 'name', r.category_name, 'parent', case when r.parent_slug is null then null else jsonb_build_object('slug', r.parent_slug, 'name', r.parent_name) end) end,
    'kind', r.kind,
    'from_price', case when r.from_minor is null then null else jsonb_build_object('amount_minor', r.from_minor, 'currency', r.currency, 'exponent', r.exponent) end,
    'availability', r.availability,
    'size_listed', case when r.size_min is null then null else jsonb_build_object('min_inches', r.size_min, 'max_inches', r.size_max, 'source', 'product listing wording') end,
    'steel', jsonb_build_object('verified', to_jsonb(r.steel_verified), 'listed', to_jsonb(r.steel_listed)),
    'attributes', jsonb_strip_nulls(jsonb_build_object('handedness', r.handedness, 'handle_type', r.handle_type)),
    'collections', to_jsonb(r.collections))
$$;
revoke execute on function app.product_card(app.storefront_row) from public, anon, authenticated;
grant execute on function app.product_card(app.storefront_row) to service_role;

-- 5. Search, filters, sorting and pages. Every filter is optional; anything not understood is refused rather than ignored.
create function public.storefront_search(p jsonb) returns jsonb language plpgsql stable security definer set search_path = '' as $$
#variable_conflict use_variable
declare
  country text := upper(coalesce(nullif(p ->> 'country', ''), 'GB'));
  q text := lower(btrim(coalesce(p ->> 'q', ''))); tokens text[];
  cat text := nullif(p ->> 'category', ''); col text := nullif(p ->> 'collection', ''); kd text := nullif(p ->> 'kind', '');
  steel text := nullif(upper(p ->> 'steel'), ''); lsteel text := nullif(lower(btrim(coalesce(p ->> 'listed_steel', ''))), '');
  hand text := nullif(p ->> 'handedness', ''); handle text := nullif(p ->> 'handle_type', '');
  size numeric; pmin bigint; pmax bigint; avail text := nullif(p ->> 'availability', '');
  sort text := coalesce(nullif(p ->> 'sort', ''), case when q <> '' then 'relevance' else 'name' end);
  lim int; off int; total int; items jsonb; supported boolean;
begin
  if country !~ '^[A-Z]{2}$' or length(q) > 60 or sort not in ('relevance', 'name', 'price_asc', 'price_desc', 'newest', 'size') then raise exception 'bad_filter'; end if;
  if cat is not null and cat !~ '^[a-z0-9-]{2,80}$' or col is not null and col !~ '^[a-z0-9-]{2,60}$' or kd is not null and kd not in ('cutting', 'thinning', 'set', 'kit', 'razor', 'other')
     or steel is not null and steel !~ '^[A-Z0-9_]{2,20}$' or lsteel is not null and length(lsteel) > 60
     or hand is not null and hand not in ('right', 'left', 'ambidextrous', 'both') or handle is not null and handle !~ '^[a-z][a-z0-9 -]{1,40}$'
     or avail is not null and avail not in ('in_stock', 'available') then raise exception 'bad_filter'; end if;
  begin
    size := nullif(p ->> 'size', '')::numeric; pmin := nullif(p ->> 'min_price_minor', '')::bigint; pmax := nullif(p ->> 'max_price_minor', '')::bigint;
    lim := coalesce(nullif(p ->> 'limit', '')::int, 24); off := coalesce(nullif(p ->> 'offset', '')::int, 0);
  exception when invalid_text_representation or numeric_value_out_of_range then raise exception 'bad_filter'; end;
  if lim not between 1 and 48 or off not between 0 and 10000 or size is not null and size not between 3 and 12 or pmin < 0 or pmax < 0 or pmin > pmax then raise exception 'bad_filter'; end if;
  tokens := (select coalesce(array_agg(t), '{}') from (select t from regexp_split_to_table(q, '\s+') t where t <> '' limit 5) s);
  select coalesce((select m.supported from public.markets m where m.country = country), false) into supported;

  with f as (
    select sp as r, (select count(*) from unnest(tokens) t where position(t in lower(sp.code || ' ' || sp.title || ' ' || coalesce(sp.series, '') || ' ' || coalesce(sp.category_name, '') || ' ' || coalesce(sp.skus, '') || ' ' ||
        (select coalesce(string_agg(value, ' '), '') from jsonb_each_text(sp.specs)))) > 0) as hits
    from app.storefront_products(country) sp
  ), m as (
    select r, case when lower((r).code) = q then -1 when position(q in lower((r).title)) > 0 then 0 else 1 end as rel from f
    where hits = cardinality(tokens)
      and (cat is null or (r).category_slug = cat or (r).parent_slug = cat) and (col is null or col = any ((r).collections)) and (kd is null or (r).kind = kd)
      and (steel is null or steel = any ((r).steel_verified)) and (lsteel is null or exists (select 1 from unnest((r).steel_listed) l where lower(l) = lsteel))
      and (hand is null or (r).handedness = hand or (r).handedness in ('ambidextrous', 'both')) and (handle is null or (r).handle_type = handle)
      and (size is null or ((r).size_min <= size and size <= (r).size_max))
      and (pmin is null or (r).from_minor >= pmin) and (pmax is null or (r).from_minor <= pmax)
      and (avail is null or (avail = 'in_stock' and (r).availability = 'in_stock') or (avail = 'available' and (r).availability in ('in_stock', 'preorder')))
  ), pg as (
    select r, row_number() over (order by
      case when sort = 'price_asc' then (r).from_minor end asc nulls last, case when sort = 'price_desc' then (r).from_minor end desc nulls last,
      case when sort = 'newest' then (r).created_at end desc, case when sort = 'size' then (r).size_min end asc nulls last,
      case when sort = 'relevance' then rel end asc, lower((r).title), (r).code) as ord
    from m order by ord limit lim offset off
  )
  select (select count(*) from m), coalesce((select jsonb_agg(app.product_card(r) order by ord) from pg), '[]') into total, items;
  return jsonb_build_object('country', country, 'market_supported', supported, 'total', total, 'limit', lim, 'offset', off, 'has_more', off + lim < total, 'sort', sort, 'items', items,
    'reason', case when total > 0 then null when not supported then 'country_not_supported' else 'no_matches' end);
end $$;

-- 6. Filter choices for a country, with how many products each has. Unverified things (steel certificates, handedness, handle type) show zero.
create function public.storefront_facets(p_country text) returns jsonb language plpgsql stable security definer set search_path = '' as $$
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

-- 7. Comparison of two to four products, side by side. Specification values are the listing's own wording and are flagged as such.
create function public.storefront_compare(p_country text, p_codes text[]) returns jsonb language plpgsql stable security definer set search_path = '' as $$
#variable_conflict use_variable
declare country text := upper(coalesce(nullif(p_country, ''), 'GB')); codes text[]; found jsonb; missing jsonb;
begin
  if country !~ '^[A-Z]{2}$' or p_codes is null then raise exception 'bad_filter'; end if;
  codes := (select coalesce(array_agg(distinct upper(btrim(c))), '{}') from unnest(p_codes) c where btrim(c) <> '');
  if cardinality(codes) not between 2 and 4 or exists (select 1 from unnest(codes) c where c !~ '^SB-[A-Z0-9-]{2,30}$') then raise exception 'bad_filter'; end if;
  select coalesce(jsonb_agg(app.product_card(sp) || jsonb_build_object('specs', sp.specs, 'specs_verified', sp.specs_verified,
      'variants', (select coalesce(jsonb_agg(jsonb_build_object('sku', v.sku, 'option_label', v.option_label, 'steel_verified', mt.name,
          'price', case when r.price_id is null then null else jsonb_build_object('amount_minor', r.amount_minor, 'currency', r.currency, 'exponent', r.currency_exponent) end) order by v.sku), '[]')
        from public.variants v left join public.materials mt on mt.code = v.steel_code and mt.certificate_on_file left join lateral public.resolve_price(v.id, country, 1, null) r on true
        where v.product_id = sp.id and v.status = 'active')) order by array_position(codes, sp.code)), '[]')
    into found from app.storefront_products(country) sp where sp.code = any (codes);
  select coalesce(jsonb_agg(c), '[]') into missing from unnest(codes) c where c not in (select x ->> 'code' from jsonb_array_elements(found) x);
  return jsonb_build_object('country', country, 'market_supported', coalesce((select m.supported from public.markets m where m.country = country), false), 'products', found, 'missing', missing,
    'note', 'Specification text is the product listing wording; only steel marked verified has a certificate on file.');
end $$;

-- 8. One product with its gallery in order, variants, listing specification and verified attributes.
create function public.storefront_product(p_country text, p_code text) returns jsonb language plpgsql stable security definer set search_path = '' as $$
#variable_conflict use_variable
declare country text := upper(coalesce(nullif(p_country, ''), 'GB')); sp app.storefront_row;
begin
  if country !~ '^[A-Z]{2}$' or upper(coalesce(p_code, '')) !~ '^SB-[A-Z0-9-]{2,30}$' then raise exception 'bad_filter'; end if;
  select * into sp from app.storefront_products(country) x where x.code = upper(p_code);
  if sp.id is null then return null; end if;
  return app.product_card(sp) || jsonb_build_object(
    'description', sp.description, 'specs', sp.specs, 'specs_verified', sp.specs_verified,
    'gallery', coalesce((select jsonb_agg(jsonb_build_object('position', m.position, 'path', m.path, 'alt', coalesce(nullif(btrim(m.alt), ''), sp.title || ', image ' || m.position),
        'alt_source', case when nullif(btrim(m.alt), '') is null then 'generated from the product name' else 'written by staff' end) order by m.position) from public.product_media m where m.product_id = sp.id), '[]'),
    'variants', (select coalesce(jsonb_agg(jsonb_build_object('sku', v.sku, 'option_label', v.option_label, 'steel_verified', mt.name,
        'price', case when r.price_id is null then null else jsonb_build_object('amount_minor', r.amount_minor, 'currency', r.currency, 'exponent', r.currency_exponent) end,
        'availability', case when r.price_id is null then 'enquire'
            when exists (select 1 from public.inventory_balances b where b.variant_id = v.id and b.on_hand > b.reserved) then 'in_stock' when v.preorder_enabled then 'preorder'
            when exists (select 1 from public.inventory_balances b where b.variant_id = v.id) then 'out_of_stock' else 'unconfirmed' end,
        'preorder_working_days', case when v.preorder_enabled then v.preorder_working_days end) order by v.sku), '[]')
      from public.variants v left join public.materials mt on mt.code = v.steel_code and mt.certificate_on_file left join lateral public.resolve_price(v.id, country, 1, null) r on true
      where v.product_id = sp.id and v.status = 'active'),
    'market_supported', coalesce((select m.supported from public.markets m where m.country = country), false));
end $$;
grant execute on function public.storefront_search(jsonb), public.storefront_facets(text), public.storefront_compare(text, text[]), public.storefront_product(text, text) to anon, authenticated, service_role;

-- 9. Staff tools for the new fields.
create function public.admin_category_save(p jsonb) returns uuid language plpgsql security definer set search_path = '' as $$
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
create function public.admin_categories() returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  perform app.require(app.can_edit_catalogue());
  return coalesce((select jsonb_agg(jsonb_build_object('id', c.id, 'slug', c.slug, 'name', c.name, 'parent_id', c.parent_id, 'kind', c.kind, 'position', c.position, 'products', (select count(*) from public.products p where p.category_id = c.id)) order by c.position, c.name) from public.categories c), '[]');
end $$;
-- Records handedness or handle type. A verified value needs a written source (for example "measured from stock on 14 Dec"). An empty value removes it.
create function public.admin_product_attribute_set(p_product uuid, p_key text, p_value text, p_verified boolean default false, p_source text default null) returns void language plpgsql security definer set search_path = '' as $$
begin
  perform app.require(app.can_edit_catalogue());
  if p_key not in ('handedness', 'handle_type') or not exists (select 1 from public.products where id = p_product) then raise exception 'invalid_value'; end if;
  if nullif(btrim(coalesce(p_value, '')), '') is null then delete from public.product_attributes where product_id = p_product and key = p_key; return; end if;
  insert into public.product_attributes (product_id, key, value, verified, source) values (p_product, p_key, lower(btrim(p_value)), coalesce(p_verified, false), nullif(btrim(coalesce(p_source, '')), ''))
    on conflict (product_id, key) do update set value = excluded.value, verified = excluded.verified, source = excluded.source, updated_by = auth.uid(), updated_at = now();
exception when check_violation then raise exception 'invalid_value';
end $$;
create function public.admin_product_attributes(p_product uuid) returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  perform app.require(app.can_edit_catalogue());
  return coalesce((select jsonb_agg(jsonb_build_object('key', a.key, 'value', a.value, 'verified', a.verified, 'source', a.source, 'updated_at', a.updated_at) order by a.key) from public.product_attributes a where a.product_id = p_product), '[]');
end $$;
revoke execute on function public.admin_category_save(jsonb), public.admin_categories(), public.admin_product_attribute_set(uuid, text, text, boolean, text), public.admin_product_attributes(uuid) from public, anon;
grant execute on function public.admin_category_save(jsonb), public.admin_categories(), public.admin_product_attribute_set(uuid, text, text, boolean, text), public.admin_product_attributes(uuid) to authenticated;

-- 10. Saved carts. A cart is saved against a secret link, not an email. An email is kept only when the person asks for reminders, and reminders stay
-- off until the owner's four written checks. Carts expire after 30 days and are deleted by the daily job.
alter table public.saved_carts alter column email drop not null;
alter table public.saved_carts drop constraint saved_carts_email_key;
create index on public.saved_carts (email) where email is not null;
create index on public.saved_carts (updated_at);
create or replace function public.save_cart(p jsonb) returns jsonb language plpgsql security definer set search_path = '' as $$
declare e text := nullif(lower(btrim(coalesce(p ->> 'email', ''))), ''); c text := nullif(upper(btrim(coalesce(p ->> 'country', ''))), ''); it jsonb; clean jsonb := '[]';
        want boolean := coalesce((p -> 'reminders_requested') = 'true'::jsonb, false); tok uuid := nullif(p ->> 'token', '')::uuid; n int;
begin
  if c is not null and c !~ '^[A-Z]{2}$' then raise exception 'bad_request'; end if;
  if want and (e is null or e !~ '^[^@\s]{1,100}@[^@\s]{1,100}\.[^@\s]{2,30}$') then raise exception 'bad_email'; end if;
  if not want then e := null; end if; -- no reminders asked for: the email is not kept
  if jsonb_typeof(p -> 'items') <> 'array' or jsonb_array_length(p -> 'items') not between 1 and 31 then raise exception 'bad_items'; end if;
  for it in select * from jsonb_array_elements(p -> 'items') loop
    if (it ->> 'quantity') !~ '^\d{1,2}$' or (it ->> 'quantity')::int not between 1 and 10 then raise exception 'bad_quantity'; end if;
    if not exists (select 1 from public.variants v join public.products pr on pr.id = v.product_id where v.sku = it ->> 'sku' and v.status = 'active' and pr.status = 'published') then raise exception 'unknown_item'; end if;
    clean := clean || jsonb_build_object('sku', it ->> 'sku', 'quantity', (it ->> 'quantity')::int);
  end loop;
  if tok is not null then
    update public.saved_carts set country = c, items = clean, email = e, reminders_requested = want, updated_at = now(), reminder_sent_at = null
      where recovery_token = tok and updated_at > now() - interval '30 days';
    get diagnostics n = row_count;
    if n = 0 then tok := null; end if; -- an unknown or expired link never revives anything: a new cart is made instead
  end if;
  if tok is null then
    insert into public.saved_carts (email, country, items, reminders_requested) values (e, c, clean, want) returning recovery_token into tok;
  end if;
  -- Ticking the reminder box starts the same double opt-in as the newsletter; it does not subscribe anyone by itself.
  if want then perform public.record_consent(e, 'saved cart reminder box'); end if;
  return jsonb_build_object('recovery_token', tok, 'expires_in_days', 30, 'reminders_requested', want);
end $$;
create or replace function public.recover_cart(p_token uuid) returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('country', s.country, 'expires_at', s.updated_at + interval '30 days',
    'items', coalesce((select jsonb_agg(i) from jsonb_array_elements(s.items) i where exists (select 1 from public.variants v join public.products pr on pr.id = v.product_id where v.sku = i ->> 'sku' and v.status = 'active' and pr.status = 'published')), '[]'))
  from public.saved_carts s where s.recovery_token = p_token and s.updated_at > now() - interval '30 days'
$$;
create function public.delete_cart(p_token uuid) returns boolean language sql security definer set search_path = '' as $$
  with d as (delete from public.saved_carts where recovery_token = p_token returning 1) select exists (select 1 from d)
$$;
create function public.purge_saved_carts() returns int language sql security definer set search_path = '' as $$
  with d as (delete from public.saved_carts where updated_at < now() - interval '30 days' returning 1) select count(*)::int from d
$$;
revoke execute on function public.delete_cart(uuid), public.purge_saved_carts() from public, anon, authenticated;
grant execute on function public.delete_cart(uuid), public.purge_saved_carts() to service_role;
-- One reminder at most per address even if several carts exist, still only for confirmed subscribers, and still off unless the owner switches it on.
create or replace function public.queue_cart_reminders() returns jsonb language plpgsql security definer set search_path = '' as $$
declare r record; n int := 0;
begin
  if coalesce((select value from public.marketing_settings where key = 'cart_reminders_enabled'), 'false') <> 'true' then return jsonb_build_object('enabled', false, 'queued', 0); end if;
  for r in select distinct on (c.email) c.id, c.email, c.recovery_token, p.token as unsub from public.saved_carts c join public.contact_preferences p on p.email = c.email and p.marketing and p.state = 'confirmed'
      where c.email is not null and c.reminders_requested and c.reminder_sent_at is null and c.updated_at < now() - interval '2 hours' and c.updated_at > now() - interval '7 days'
        and not exists (select 1 from public.orders o where lower(o.email) = c.email and o.created_at > c.updated_at and o.status <> 'expired') order by c.email, c.updated_at desc limit 50 loop
    perform app.mail('cart_reminder', 'cart:' || r.id || ':' || to_char(now(), 'YYYYMMDD'), r.email, jsonb_build_object('recovery', r.recovery_token, 'token', r.unsub));
    update public.saved_carts set reminder_sent_at = now() where id = r.id;
    n := n + 1;
  end loop;
  return jsonb_build_object('enabled', true, 'queued', n);
end $$;

-- 11. Attribution. First touch wins. A campaign can own a promotion code; a partner's referral link maps to that partner's campaign.
alter table public.campaigns add column promo_code text check (promo_code is null or promo_code ~ '^[A-Z0-9]{3,20}$');
create unique index campaigns_promo_code_key on public.campaigns (promo_code) where promo_code is not null;
create function app.clean_tag(p_text text, p_len int) returns text language sql immutable set search_path = '' as $$
  select nullif(left(regexp_replace(lower(btrim(coalesce(p_text, ''))), '[^a-z0-9_.+ -]', '', 'g'), p_len), '')
$$;
revoke execute on function app.clean_tag(text, int) from public, anon, authenticated;
create or replace function public.set_order_attribution(p_number text, p jsonb) returns void language plpgsql security definer set search_path = '' as $$
declare o public.orders; src text := app.clean_tag(p ->> 'source', 60); med text := app.clean_tag(p ->> 'medium', 60); camp text := app.clean_tag(p ->> 'campaign', 80);
        cont text := app.clean_tag(p ->> 'content', 80); term text := app.clean_tag(p ->> 'term', 80); landing text; ref text; net text;
begin
  select * into o from public.orders where number = upper(btrim(p_number));
  if not found then raise exception 'unknown_item'; end if;
  landing := case when (p ->> 'landing_path') ~ '^/[A-Za-z0-9_./-]{0,150}' then substring(p ->> 'landing_path' from '^/[A-Za-z0-9_./-]{0,150}') end; -- a path only: no query string, no personal data
  ref := nullif(lower(substring(coalesce(p ->> 'referrer_host', '') from '^[a-z0-9.-]{3,100}$')), '');
  net := case when p ->> 'click_network' in ('google', 'meta', 'tiktok', 'other') then p ->> 'click_network' end;
  if camp is null and o.discount_code is not null then
    select c.key into camp from public.campaigns c where c.promo_code = upper(o.discount_code) and c.status = 'active';
    if camp is not null then src := coalesce(src, 'promo_code'); med := coalesce(med, 'promo_code'); end if;
  end if;
  if camp is null and o.referral_code is not null then
    select c.key into camp from public.campaigns c join public.partners pt on pt.id = c.partner_id where pt.code = o.referral_code and c.status = 'active' order by c.created_at desc limit 1;
    if camp is not null then src := coalesce(src, 'referral'); med := coalesce(med, 'referral'); end if;
  end if;
  if coalesce(src, med, camp, cont, term, landing, ref, net) is null then return; end if;
  insert into public.order_attribution (order_id, source, medium, campaign, content, term, landing_path, referrer_host, click_network)
  values (o.id, src, med, camp, cont, term, landing, ref, net) on conflict (order_id) do nothing;
end $$;

-- Campaign save now also takes the optional promotion code.
create or replace function public.admin_campaign_save(p jsonb) returns uuid language plpgsql security definer set search_path = '' as $$
declare cid uuid := nullif(p ->> 'id', '')::uuid; pid uuid := nullif(p ->> 'partner_id', '')::uuid;
begin
  perform app.require(app.is_admin());
  if cid is null then
    insert into public.campaigns (key, name, channel, partner_id, starts_on, ends_on, note, promo_code) values (lower(btrim(p ->> 'key')), p ->> 'name', p ->> 'channel', pid, nullif(p ->> 'starts_on', '')::date, nullif(p ->> 'ends_on', '')::date, nullif(btrim(p ->> 'note'), ''), nullif(upper(btrim(coalesce(p ->> 'promo_code', ''))), '')) returning id into cid;
  else
    update public.campaigns set name = coalesce(p ->> 'name', name), channel = coalesce(p ->> 'channel', channel), partner_id = pid, starts_on = nullif(p ->> 'starts_on', '')::date, ends_on = nullif(p ->> 'ends_on', '')::date,
      status = coalesce(p ->> 'status', status), note = nullif(btrim(p ->> 'note'), ''), promo_code = case when p ? 'promo_code' then nullif(upper(btrim(coalesce(p ->> 'promo_code', ''))), '') else promo_code end where id = cid;
    if not found then raise exception 'unknown_item'; end if;
  end if;
  return cid;
exception when check_violation or unique_violation or invalid_datetime_format or invalid_text_representation then raise exception 'invalid_value';
end $$;
grant execute on function public.set_order_attribution(text, jsonb) to service_role;
