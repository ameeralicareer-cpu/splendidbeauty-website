-- 0035: test activity stays visible and checkable, test contacts stay out of marketing counts, and the exclusion cannot hide a genuine problem.
-- NOT APPLIED to staging or production. Prepared locally; needs separate owner approval.

-- A person can be marked as a test contact by the owner (for example a test mailbox). Marked contacts leave the customer counts and segments.
create table public.test_contacts (
  email text primary key check (email = lower(btrim(email)) and position('@' in email) > 1),
  note text not null check (length(btrim(note)) between 3 and 200),
  marked_by uuid default auth.uid(),
  marked_at timestamptz not null default now());
alter table public.test_contacts enable row level security;
revoke all on public.test_contacts from public, anon, authenticated;
create trigger audit_test_contacts after insert or update or delete on public.test_contacts for each row execute function app.audit();

create function app.is_test_contact(p_email text) returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.test_contacts t where t.email = lower(btrim(p_email)))
$$;
revoke execute on function app.is_test_contact(text) from public, anon, authenticated;

-- Owner only, fresh second factor not required (it only removes a person from marketing counts and never touches money or stock).
create function public.admin_test_contact_set(p_email text, p_note text, p_mark boolean) returns jsonb language plpgsql security definer set search_path = '' as $$
declare e text := lower(btrim(p_email));
begin
  perform app.require(app.is_owner());
  if p_mark then
    insert into public.test_contacts (email, note) values (e, coalesce(p_note, '')) on conflict (email) do update set note = excluded.note;
  else
    delete from public.test_contacts where email = e;
  end if;
  return jsonb_build_object('email', e, 'test', p_mark);
end $$;

-- Customer lists and segments leave test contacts out.
do $$
declare def text; new text;
begin
  def := pg_get_functiondef('app.customers()'::regprocedure);
  new := replace(def, 'left join public.contact_preferences p on p.email = m.email', 'left join public.contact_preferences p on p.email = m.email where not app.is_test_contact(m.email)');
  if new = def then raise exception 'customers() was not changed'; end if;
  execute new;
end $$;

-- Test activity, in one place: every test order with what was captured, refunded and left over, and the commissions and stock it touched.
-- Admins only. This is how test money is checked now that it no longer appears in the business reports.
create function public.admin_test_reconciliation() returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  perform app.require(app.is_admin());
  return jsonb_build_object(
    'orders', coalesce((select jsonb_agg(x order by x->>'number') from (
      select jsonb_build_object('number', o.number, 'status', o.status, 'currency', o.currency, 'total_minor', o.total_minor,
        'captured_minor', coalesce(sum(t.amount_minor) filter (where t.kind = 'capture'), 0),
        'refunded_minor', coalesce(sum(t.amount_minor) filter (where t.kind in ('refund', 'reversal')), 0),
        'net_minor', coalesce(sum(t.amount_minor) filter (where t.kind = 'capture'), 0) - coalesce(sum(t.amount_minor) filter (where t.kind in ('refund', 'reversal')), 0),
        'has_genuine_line', exists (select 1 from public.order_items i where i.order_id = o.id and not app.is_test_sku(i.sku)),
        'commission_minor', (select coalesce(sum(c.amount_minor), 0) from public.commissions c where c.order_id = o.id and c.status <> 'void')) as x
      from public.orders o left join public.payment_transactions t on t.order_id = o.id
      where o.is_test group by o.id, o.number, o.status, o.currency, o.total_minor) q), '[]'),
    'note', 'Test orders only. They are kept out of revenue, profit, analytics, segments and commissions. A line with has_genuine_line true is an order that mixes a test item with a real one and needs a look.');
end $$;

-- The exclusion must not be able to hide anything: two new alerts in the operations list.
do $$
declare def text; new text;
begin
  def := pg_get_functiondef('public.admin_ops_exceptions()'::regprocedure);
  new := replace(def, 'return jsonb_build_object(', 'return jsonb_build_object(
    ''test_orders_with_genuine_lines'', (select count(distinct o.id) from public.orders o join public.order_items i on i.order_id = o.id where o.is_test and not app.is_test_sku(i.sku)),
    ''test_orders_with_unsettled_money'', (select count(*) from (select o.id from public.orders o join public.payment_transactions t on t.order_id = o.id where o.is_test and o.status in (''cancelled'', ''expired'', ''refunded'') group by o.id
        having coalesce(sum(t.amount_minor) filter (where t.kind = ''capture''), 0) <> coalesce(sum(t.amount_minor) filter (where t.kind in (''refund'', ''reversal'')), 0)) z),');
  if new = def then raise exception 'ops exceptions was not changed'; end if;
  execute new;
end $$;

revoke execute on function public.admin_test_contact_set(text, text, boolean), public.admin_test_reconciliation() from public, anon;
grant execute on function public.admin_test_contact_set(text, text, boolean), public.admin_test_reconciliation() to authenticated;
