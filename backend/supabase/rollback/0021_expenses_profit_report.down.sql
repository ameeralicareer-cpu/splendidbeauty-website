drop function if exists public.admin_profit_report(date, date), public.admin_expense_list(date, date, int, int), public.admin_expense_void(uuid, text), public.admin_expense_save(jsonb);
drop table if exists public.expenses;
