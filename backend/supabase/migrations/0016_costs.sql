-- Private cost reference: manufacturing and shipping cost lines used for margin checks.
-- Owner only. No role can read the table directly; two owner functions are the only way in or out.
-- Costs are never part of the product, price, quotation, export or storefront data.
create table public.cost_reference (
  market text not null check (market ~ '^[A-Z]{2}$' or market in ('UK', 'USA', 'EUROPE', 'AUSTRALIA')),
  line_key text not null check (line_key ~ '^[a-z0-9_]{3,40}$'),
  min_qty int not null check (min_qty >= 1),
  unit_cost numeric(12,2) not null check (unit_cost >= 0),
  shipping_cost numeric(12,2) not null check (shipping_cost >= 0),
  cost_currency char(3) not null default 'PKR',
  source text not null default 'owner workbook',
  updated_at timestamptz not null default now(),
  primary key (market, line_key, min_qty)
);
alter table public.cost_reference enable row level security;
revoke all on public.cost_reference from public, anon, authenticated, service_role;

create function public.admin_cost_save(p jsonb) returns int language plpgsql security definer set search_path = '' as $$
declare r jsonb; n int := 0;
begin
  perform app.require(app.is_owner());
  if jsonb_typeof(p -> 'rows') is distinct from 'array' or jsonb_array_length(p -> 'rows') > 1000 then raise exception 'bad_request'; end if;
  for r in select * from jsonb_array_elements(p -> 'rows') loop
    insert into public.cost_reference (market, line_key, min_qty, unit_cost, shipping_cost, cost_currency, source)
    values (upper(r ->> 'market'), r ->> 'line_key', (r ->> 'min_qty')::int, (r ->> 'unit_cost')::numeric, (r ->> 'shipping_cost')::numeric,
            upper(coalesce(r ->> 'cost_currency', 'PKR')), coalesce(r ->> 'source', 'owner workbook'))
    on conflict (market, line_key, min_qty) do update set unit_cost = excluded.unit_cost, shipping_cost = excluded.shipping_cost,
      cost_currency = excluded.cost_currency, source = excluded.source, updated_at = now();
    n := n + 1;
  end loop;
  insert into public.audit_events (actor, action, entity, detail) values (auth.uid(), 'cost_reference_saved', 'cost_reference', jsonb_build_object('rows', n));
  return n;
end $$;
create function public.admin_cost_list() returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  perform app.require(app.is_owner());
  return coalesce((select jsonb_agg(to_jsonb(c) order by c.market, c.line_key, c.min_qty) from public.cost_reference c), '[]');
end $$;
revoke execute on function public.admin_cost_save(jsonb), public.admin_cost_list() from public, anon;
grant execute on function public.admin_cost_save(jsonb), public.admin_cost_list() to authenticated;
