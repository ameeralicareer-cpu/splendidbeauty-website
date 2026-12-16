-- 0038: the low-stock email counted sandbox test items (SB-ZZ-*) as real shortages.
-- Genuine shortages are reported on their own; sandbox items get a separate, clearly named alert so the technical test of the alert path still works.
-- No stock quantity, setting or past message is changed.
-- NOT APPLIED to staging or production. Needs separate owner approval.
do $$
declare def text; new text;
begin
  def := pg_get_functiondef('public.run_automations()'::regprocedure);
  new := replace(def, 'where v.status = ''active'' group by v.sku, v.low_stock_at having',
                      'where v.status = ''active'' and not app.is_test_sku(v.sku) group by v.sku, v.low_stock_at having');
  if new = def then raise exception 'low stock query was not changed'; end if;
  def := new;
  new := replace(def, 'if low is not null then perform app.mail(''low_stock'', ''lowstock:'' || current_date, null, jsonb_build_object(''items'', low)); end if;',
    'if low is not null then perform app.mail(''low_stock'', ''lowstock:'' || current_date, null, jsonb_build_object(''items'', low)); end if;
  perform app.mail(''low_stock_test'', ''lowstocktest:'' || current_date, null, jsonb_build_object(''items'', t.items))
    from (select jsonb_agg(jsonb_build_object(''sku'', s.sku, ''available'', s.available) order by s.sku) as items from (
      select v.sku, sum(b.on_hand - b.reserved) as available from public.inventory_balances b join public.variants v on v.id = b.variant_id
      where v.status = ''active'' and app.is_test_sku(v.sku) group by v.sku, v.low_stock_at having sum(b.on_hand - b.reserved) <= v.low_stock_at limit 100) s) t
    where t.items is not null;');
  if new = def then raise exception 'low stock alert was not added'; end if;
  execute new;
end $$;
