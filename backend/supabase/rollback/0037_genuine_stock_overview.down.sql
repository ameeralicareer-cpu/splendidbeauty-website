-- Rollback for 0037: restores the original single stock total (genuine and test together).
do $$
declare def text; new text;
begin
  def := pg_get_functiondef('public.admin_overview()'::regprocedure);
  new := replace(def, '''units_on_hand'', (select coalesce(sum(b.on_hand), 0) from public.inventory_balances b join public.variants v on v.id = b.variant_id where not app.is_test_sku(v.sku)),
    ''test_units_on_hand'', (select coalesce(sum(b.on_hand), 0) from public.inventory_balances b join public.variants v on v.id = b.variant_id where app.is_test_sku(v.sku)));',
    '''units_on_hand'', (select coalesce(sum(on_hand), 0) from public.inventory_balances));');
  if new = def then raise exception 'overview stock line was not changed'; end if;
  execute new;
end $$;
