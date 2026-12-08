do $$ declare f record; begin
  for f in select p.oid::regprocedure as sig from pg_proc p where p.pronamespace = 'public'::regnamespace and (p.proname like 'admin\_%' or p.proname = 'end_price') loop
    execute format('drop function %s', f.sig);
  end loop;
end $$;
drop trigger audit_movements on public.stock_movements;
drop trigger audit_media on public.product_media;
drop trigger audit_categories on public.categories;
drop trigger audit_markets_insert on public.markets;
drop policy markets_insert on public.markets;
revoke insert on public.markets from authenticated;
drop table public.collection_products, public.collections;
alter table public.variants drop constraint variants_steel_code_fk, drop constraint variants_sku_format,
  drop column steel_review_note, drop column preorder_enabled, drop column preorder_working_days;
drop table public.materials;
drop function app.require(boolean), app.is_staff();
