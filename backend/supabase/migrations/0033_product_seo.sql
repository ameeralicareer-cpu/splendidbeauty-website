-- 0033: product-level SEO title and description, managed by staff.
-- NOT APPLIED to staging or production. Prepared locally; needs separate owner approval.
-- Empty values mean "use the product name and description". Nothing changes on any page until staff fill them in,
-- and staging stays noindex either way.

alter table public.products
  add column seo_title text check (seo_title is null or length(seo_title) <= 70),
  add column seo_description text check (seo_description is null or length(seo_description) <= 160);

create or replace function public.admin_save_product(p jsonb) returns uuid language plpgsql set search_path = '' as $$
declare pid uuid := (p ->> 'id')::uuid;
begin
  perform app.require(app.can_edit_catalogue());
  if pid is null then
    insert into public.products (code, slug, legacy_url, title, series, description, category_id, specs, status, seo_title, seo_description)
    values (upper(p ->> 'code'), lower(p ->> 'code'), '/products/' || lower(p ->> 'code'), p ->> 'title',
            nullif(p ->> 'series', ''), nullif(p ->> 'description', ''), nullif(p ->> 'category_id', '')::uuid,
            coalesce(p -> 'specs', '{}'), coalesce(nullif(p ->> 'status', ''), 'draft'),
            nullif(btrim(p ->> 'seo_title'), ''), nullif(btrim(p ->> 'seo_description'), ''))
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
      seo_title = case when p ? 'seo_title' then nullif(btrim(p ->> 'seo_title'), '') else seo_title end,
      seo_description = case when p ? 'seo_description' then nullif(btrim(p ->> 'seo_description'), '') else seo_description end,
      updated_at = now()
    where id = pid;
    if not found then raise exception 'not_found'; end if;
  end if;
  return pid;
exception when check_violation then raise exception 'invalid_value';
end $$;

create or replace function public.storefront_product(p_country text, p_code text) returns jsonb language plpgsql stable security definer set search_path = '' as $$
#variable_conflict use_variable
declare country text := upper(coalesce(nullif(p_country, ''), 'GB')); sp app.storefront_row;
begin
  if country !~ '^[A-Z]{2}$' or upper(coalesce(p_code, '')) !~ '^SB-[A-Z0-9-]{2,30}$' then raise exception 'bad_filter'; end if;
  select * into sp from app.storefront_products(country) x where x.code = upper(p_code);
  if sp.id is null then return null; end if;
  return app.product_card(sp) || jsonb_build_object(
    'description', sp.description, 'seo_title', (select p0.seo_title from public.products p0 where p0.id = sp.id), 'seo_description', (select p0.seo_description from public.products p0 where p0.id = sp.id), 'specs', sp.specs, 'specs_verified', sp.specs_verified,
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
grant execute on function public.storefront_product(text, text) to anon, authenticated, service_role;
