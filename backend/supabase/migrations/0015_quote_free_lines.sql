-- Fix: free-text quotation lines (no SKU) failed because an unassigned record variable was read.
-- Plain variables are used instead. Behaviour for catalogue lines is unchanged.
create or replace function app.add_quote_lines(p_quote uuid, p_lines jsonb) returns void language plpgsql security definer set search_path = '' as $$
declare q public.quotations; l jsonb; v_id uuid; v_sku text; v_label text; v_size text; v_title text; v_image text;
  u_amount bigint; u_source text; qty int; n int := 0; manual bigint;
begin
  select * into q from public.quotations where id = p_quote;
  if jsonb_typeof(p_lines) is distinct from 'array' or jsonb_array_length(p_lines) > 100 then raise exception 'bad_items'; end if;
  for l in select * from jsonb_array_elements(p_lines) loop
    n := n + 1;
    if coalesce(l ->> 'quantity', '') !~ '^[0-9]{1,6}$' then raise exception 'bad_quantity'; end if;
    qty := (l ->> 'quantity')::int;
    manual := case when coalesce(l ->> 'unit_minor', '') ~ '^[0-9]{1,12}$' then (l ->> 'unit_minor')::bigint end;
    v_id := null; v_sku := null; v_label := null; v_size := null; v_title := null; v_image := null; u_amount := null; u_source := null;
    if nullif(l ->> 'sku', '') is not null then
      select va.id, va.sku, va.option_label, va.size, p.title,
             (select path from public.product_media where product_id = p.id and path ~ '\.(jpg|jpeg|png|webp)$' order by position limit 1) as image
        into v_id, v_sku, v_label, v_size, v_title, v_image from public.variants va join public.products p on p.id = va.product_id where va.sku = l ->> 'sku' and va.status = 'active';
      if v_id is null then raise exception 'unknown_item'; end if;
      select t.amount_minor, t.source into u_amount, u_source from app.trade_unit(v_id, q.country, qty, q.business_id) t;
    end if;
    insert into public.quotation_lines (quotation_id, position, variant_id, sku, description, specification, image_path, quantity, unit_minor, price_source)
    values (p_quote, n, v_id, v_sku,
      left(coalesce(nullif(btrim(l ->> 'description'), ''), v_title), 300),
      left(coalesce(nullif(btrim(l ->> 'specification'), ''), concat_ws(', ', v_label, v_size)), 1000),
      v_image, qty, coalesce(manual, u_amount),
      case when manual is not null then 'manual' when u_amount is not null then u_source else 'missing' end);
  end loop;
  perform app.retotal(p_quote);
end $$;
