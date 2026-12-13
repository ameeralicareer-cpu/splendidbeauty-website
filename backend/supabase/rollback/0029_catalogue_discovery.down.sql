-- Rolls back 0029: removes the discovery functions, attributes table, category tree columns, saved-cart token model additions and attribution additions.
-- Saved carts that have no email (anonymous carts) are deleted because the earlier design required one; nothing else is lost except new columns and rows in product_attributes.
drop function if exists public.storefront_search(jsonb), public.storefront_facets(text), public.storefront_compare(text, text[]), public.storefront_product(text, text),
  public.admin_category_save(jsonb), public.admin_categories(), public.admin_product_attribute_set(uuid, text, text, boolean, text), public.admin_product_attributes(uuid),
  public.delete_cart(uuid), public.purge_saved_carts();
drop function if exists app.product_card(app.storefront_row), app.storefront_products(text), app.listed_sizes(jsonb), app.clean_tag(text, int);
drop type if exists app.storefront_row;
drop table if exists public.product_attributes;
drop trigger if exists categories_tree_guard on public.categories;
drop function if exists app.categories_tree_guard();
drop index if exists public.campaigns_promo_code_key;
update public.campaigns set promo_code = null;
alter table public.campaigns drop column promo_code;
drop index if exists public.categories_parent_id_idx, public.collection_products_product_id_idx, public.variants_product_id_idx, public.products_status_category_id_idx, public.saved_carts_email_idx, public.saved_carts_updated_at_idx;
alter table public.categories drop constraint if exists categories_not_own_parent;
alter table public.categories drop column parent_id, drop column kind, drop column position;
delete from public.saved_carts where email is null;
alter table public.saved_carts alter column email set not null, add constraint saved_carts_email_key unique (email);

-- Older definitions, as installed by 0026.
create or replace function public.save_cart(p jsonb) returns jsonb language plpgsql security definer set search_path = '' as $$
declare e text := lower(btrim(coalesce(p ->> 'email', ''))); c text := nullif(upper(btrim(coalesce(p ->> 'country', ''))), ''); it jsonb; clean jsonb := '[]'; want boolean := (p -> 'reminders_requested') = 'true'::jsonb; tok uuid;
begin
  if e !~ '^[^@\s]{1,100}@[^@\s]{1,100}\.[^@\s]{2,30}$' then raise exception 'bad_email'; end if;
  if jsonb_typeof(p -> 'items') <> 'array' or jsonb_array_length(p -> 'items') not between 1 and 31 then raise exception 'bad_items'; end if;
  for it in select * from jsonb_array_elements(p -> 'items') loop
    if (it ->> 'quantity') !~ '^\d{1,2}$' or (it ->> 'quantity')::int not between 1 and 10 then raise exception 'bad_quantity'; end if;
    if not exists (select 1 from public.variants v join public.products pr on pr.id = v.product_id where v.sku = it ->> 'sku' and v.status = 'active' and pr.status = 'published') then raise exception 'unknown_item'; end if;
    clean := clean || jsonb_build_object('sku', it ->> 'sku', 'quantity', (it ->> 'quantity')::int);
  end loop;
  insert into public.saved_carts (email, country, items, reminders_requested) values (e, c, clean, want)
    on conflict (email) do update set country = excluded.country, items = excluded.items, reminders_requested = excluded.reminders_requested, updated_at = now(), reminder_sent_at = null
    returning recovery_token into tok;
  -- Ticking the reminder box starts the same double opt-in as the newsletter; it does not subscribe anyone by itself.
  if want then perform public.record_consent(e, 'saved cart reminder box'); end if;
  return jsonb_build_object('recovery_token', tok);
end $$;
create or replace function public.recover_cart(p_token uuid) returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('country', country, 'items', items) from public.saved_carts where recovery_token = p_token and updated_at > now() - interval '30 days'
$$;
create or replace function public.queue_cart_reminders() returns jsonb language plpgsql security definer set search_path = '' as $$
declare r record; n int := 0;
begin
  if coalesce((select value from public.marketing_settings where key = 'cart_reminders_enabled'), 'false') <> 'true' then return jsonb_build_object('enabled', false, 'queued', 0); end if;
  for r in select c.id, c.email, c.recovery_token, p.token as unsub from public.saved_carts c join public.contact_preferences p on p.email = c.email and p.marketing and p.state = 'confirmed'
      where c.reminders_requested and c.reminder_sent_at is null and c.updated_at < now() - interval '2 hours' and c.updated_at > now() - interval '7 days'
        and not exists (select 1 from public.orders o where lower(o.email) = c.email and o.created_at > c.updated_at and o.status <> 'expired') order by c.updated_at limit 50 loop
    perform app.mail('cart_reminder', 'cart:' || r.id || ':' || to_char(now(), 'YYYYMMDD'), r.email, jsonb_build_object('recovery', r.recovery_token, 'token', r.unsub));
    update public.saved_carts set reminder_sent_at = now() where id = r.id;
    n := n + 1;
  end loop;
  return jsonb_build_object('enabled', true, 'queued', n);
end $$;
create or replace function public.set_order_attribution(p_number text, p jsonb) returns void language plpgsql security definer set search_path = '' as $$
declare oid uuid; clean jsonb;
begin
  select id into oid from public.orders where number = upper(btrim(p_number));
  if oid is null then raise exception 'unknown_item'; end if;
  insert into public.order_attribution (order_id, source, medium, campaign, content, term, landing_path, referrer_host, click_network)
  values (oid, lower(left(p ->> 'source', 60)), lower(left(p ->> 'medium', 60)), lower(left(p ->> 'campaign', 80)), lower(left(p ->> 'content', 80)), lower(left(p ->> 'term', 80)),
    left(p ->> 'landing_path', 200), lower(left(p ->> 'referrer_host', 100)), case when p ->> 'click_network' in ('google', 'meta', 'tiktok', 'other') then p ->> 'click_network' end)
  on conflict (order_id) do nothing;
end $$;
create or replace function public.admin_campaign_save(p jsonb) returns uuid language plpgsql security definer set search_path = '' as $$
declare cid uuid := nullif(p ->> 'id', '')::uuid; pid uuid := nullif(p ->> 'partner_id', '')::uuid;
begin
  perform app.require(app.is_admin());
  if cid is null then
    insert into public.campaigns (key, name, channel, partner_id, starts_on, ends_on, note) values (lower(btrim(p ->> 'key')), p ->> 'name', p ->> 'channel', pid, nullif(p ->> 'starts_on', '')::date, nullif(p ->> 'ends_on', '')::date, nullif(btrim(p ->> 'note'), '')) returning id into cid;
  else
    update public.campaigns set name = coalesce(p ->> 'name', name), channel = coalesce(p ->> 'channel', channel), partner_id = pid, starts_on = nullif(p ->> 'starts_on', '')::date, ends_on = nullif(p ->> 'ends_on', '')::date,
      status = coalesce(p ->> 'status', status), note = nullif(btrim(p ->> 'note'), '') where id = cid;
    if not found then raise exception 'unknown_item'; end if;
  end if;
  return cid;
exception when check_violation or unique_violation or invalid_datetime_format or invalid_text_representation then raise exception 'invalid_value';
end $$;
grant execute on function public.set_order_attribution(text, jsonb) to service_role;
-- Internal helper functions go back to their earlier (broader) default privileges.
do $$ declare f record; begin
  for f in select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace
           where n.nspname = 'app' and p.proname in ('price_margin', 'qty_rule_issues', 'ship_cost', 'qty_discount_pct') loop
    execute format('grant execute on function %s to public', f.sig);
  end loop;
end $$;
