-- 0037: the overview's stock total counted sandbox test stock (SB-ZZ-*) as sellable units.
-- Genuine units are now reported alone, and test units on a separate line. No stock quantity is changed.
-- Works whether or not 0036 is applied: it edits the current definition and keeps its security setting.
-- NOT APPLIED to staging or production. Needs separate owner approval.
do $$
declare def text; new text;
begin
  def := pg_get_functiondef('public.admin_overview()'::regprocedure);
  new := replace(def, '''units_on_hand'', (select coalesce(sum(on_hand), 0) from public.inventory_balances));',
    '''units_on_hand'', (select coalesce(sum(b.on_hand), 0) from public.inventory_balances b join public.variants v on v.id = b.variant_id where not app.is_test_sku(v.sku)),
    ''test_units_on_hand'', (select coalesce(sum(b.on_hand), 0) from public.inventory_balances b join public.variants v on v.id = b.variant_id where app.is_test_sku(v.sku)));');
  if new = def then raise exception 'overview stock line was not changed'; end if;
  execute new;
end $$;
