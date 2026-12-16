-- Rollback for 0035.
do $$
declare def text; new text;
begin
  def := pg_get_functiondef('app.customers()'::regprocedure);
  new := replace(def, ' where not app.is_test_contact(m.email)', '');
  execute new;
  def := pg_get_functiondef('public.admin_ops_exceptions()'::regprocedure);
  new := regexp_replace(def, E'return jsonb_build_object\\(\\s*''test_orders_with_genuine_lines''.*?z\\),', 'return jsonb_build_object(', 's');
  execute new;
end $$;
drop function public.admin_test_reconciliation();
drop function public.admin_test_contact_set(text, text, boolean);
drop function app.is_test_contact(text);
drop table public.test_contacts;
