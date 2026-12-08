-- Uploaded product images, request limits and the storefront catalogue read used by the shop pages.

-- 1. Product media may also live in uploaded storage, served by the site under /media/.
alter table public.product_media drop constraint product_media_path_check;
alter table public.product_media add constraint product_media_path_check check (path like '/images/%' or path like '/media/%');

create or replace function public.admin_set_media(p_product uuid, p_media jsonb) returns int language plpgsql set search_path = '' as $$
declare n int;
begin
  if not app.can_edit_catalogue() then raise exception 'not_authorised'; end if;
  if not exists (select 1 from public.products where id = p_product) then raise exception 'not_found'; end if;
  if jsonb_array_length(p_media) > 20 then raise exception 'too_many_images'; end if;
  if exists (select 1 from jsonb_array_elements(p_media) e where coalesce(e ->> 'path', '') !~ '^/(images|media)/[A-Za-z0-9_./ -]+\.(jpg|jpeg|png|webp|mp4)$' or e ->> 'path' like '%..%')
    then raise exception 'bad_media_path'; end if;
  delete from public.product_media where product_id = p_product;
  insert into public.product_media (product_id, position, path, alt)
    select p_product, ord, e ->> 'path', nullif(e ->> 'alt', '') from jsonb_array_elements(p_media) with ordinality t(e, ord);
  get diagnostics n = row_count;
  return n;
end $$;

-- Public bucket for catalogue photographs only. Only catalogue staff with 2FA can add files; nobody can replace one.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
  values ('product-media', 'product-media', true, 5242880, array['image/jpeg', 'image/png', 'image/webp'])
  on conflict (id) do nothing;
create policy product_media_upload on storage.objects for insert to authenticated
  with check (bucket_id = 'product-media' and app.can_edit_catalogue());

-- 2. Fixed-window request limits. Keys are salted hashes, so no address or email is stored.
create table app.rate_limits (key text primary key, window_start timestamptz not null, hits int not null);

create function public.rate_hit(p_key text, p_limit int, p_window_seconds int) returns boolean
language plpgsql security definer set search_path = '' as $$
declare n int;
begin
  insert into app.rate_limits as r (key, window_start, hits) values (p_key, now(), 1)
  on conflict (key) do update set
    window_start = case when r.window_start < now() - make_interval(secs => p_window_seconds) then now() else r.window_start end,
    hits = case when r.window_start < now() - make_interval(secs => p_window_seconds) then 1 else r.hits + 1 end
  returning hits into n;
  if random() < 0.01 then delete from app.rate_limits where window_start < now() - interval '1 day'; end if;
  return n <= p_limit;
end $$;
revoke execute on function public.rate_hit(text, int, int) from public, anon, authenticated;
grant execute on function public.rate_hit(text, int, int) to service_role;

-- 3. What the shop may show for one country: published products, approved prices and availability only.
create function public.storefront_markets() returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('country', country, 'currency', currency, 'exponent', currency_exponent) order by country), '[]')
  from public.markets where supported
$$;
create function public.storefront_catalogue(p_country text, p_codes text[] default null) returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object(
      'code', p.code, 'title', p.title, 'series', p.series, 'description', p.description, 'url', p.legacy_url,
      'image', (select m.path from public.product_media m where m.product_id = p.id order by m.position limit 1),
      'countries', coalesce((select jsonb_agg(distinct mp.country) from public.market_prices mp
          join public.markets mk on mk.country = mp.country and mk.supported
          join public.variants vv on vv.id = mp.variant_id and vv.product_id = p.id and vv.status = 'active'
          where mp.state = 'approved' and mp.tier = 'retail' and mp.valid_from <= now() and (mp.valid_to is null or mp.valid_to > now())), '[]'),
      'variants', coalesce((select jsonb_agg(jsonb_build_object('sku', v.sku, 'option_label', v.option_label,
            'price', case when r.price_id is not null then jsonb_build_object('amount_minor', r.amount_minor, 'currency', r.currency, 'exponent', r.currency_exponent) end,
            'availability', case
                when r.price_id is null then 'enquire'
                when exists (select 1 from public.inventory_balances b where b.variant_id = v.id and b.on_hand > b.reserved) then 'in_stock'
                when v.preorder_enabled then 'preorder'
                else 'out_of_stock' end,
            'preorder_working_days', case when v.preorder_enabled then v.preorder_working_days end) order by v.sku)
          from public.variants v left join lateral public.resolve_price(v.id, p_country, 1, null) r on true
          where v.product_id = p.id and v.status = 'active'), '[]')
    ) order by p.code), '[]')
  from public.products p
  where p.status = 'published' and (p_codes is null or p.code = any (p_codes[1:100]))
$$;
grant execute on function public.storefront_markets() to anon, authenticated, service_role;
grant execute on function public.storefront_catalogue(text, text[]) to anon, authenticated, service_role;
