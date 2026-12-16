-- Rollback for 0038: restores the single low-stock alert that counts every active item.
do $$
declare def text; new text; a int; b int;
begin
  def := pg_get_functiondef('public.run_automations()'::regprocedure);
  a := position('  perform app.mail(''low_stock_test''' in def);
  if a = 0 then raise exception 'test alert not found'; end if;
  b := position('where t.items is not null;' in def) + length('where t.items is not null;');
  new := substr(def, 1, a - 1) || substr(def, b + 1);
  new := replace(new, 'and not app.is_test_sku(v.sku) group by v.sku, v.low_stock_at having', 'group by v.sku, v.low_stock_at having');
  execute new;
end $$;
