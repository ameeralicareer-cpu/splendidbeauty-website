-- 0031: configurable voluntary returns policy.
-- NOT APPLIED to staging or production. Prepared locally; needs separate owner approval.
--
-- Statutory consumer rights are separate from any voluntary commercial returns period and are never limited here.
-- The voluntary period is configured by the owner, counts from CONFIRMED delivery only, and a request is never
-- rejected because of a calculated date: outside-period and unknown cases go to manual review.

create table public.return_policy (
  id smallint primary key default 1 check (id = 1),
  voluntary_days smallint check (voluntary_days is null or voluntary_days between 0 and 365),
  updated_at timestamptz not null default now(),
  updated_by uuid default auth.uid()
);
insert into public.return_policy (id, voluntary_days) values (1, null);
alter table public.return_policy enable row level security;
revoke all on public.return_policy from public, anon, authenticated, service_role;
create trigger audit_return_policy after insert or update on public.return_policy for each row execute function app.audit();

-- How a case was classified. within_window stays for compatibility and is false only when the order is
-- outside a configured voluntary period; it never blocks a request.
alter table public.service_cases add column window_basis text not null default 'manual_review'
  check (window_basis in ('warranty', 'inside_voluntary_period', 'outside_voluntary_period', 'manual_review'));

create function public.admin_return_policy_get() returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  perform app.require(app.is_staff());
  return (select jsonb_build_object('voluntary_days', voluntary_days, 'updated_at', updated_at) from public.return_policy where id = 1);
end $$;

create function public.admin_return_policy_set(p_days int) returns void language plpgsql security definer set search_path = '' as $$
begin
  perform app.require(app.is_owner());
  if p_days is not null and p_days not between 0 and 365 then raise exception 'bad_request'; end if;
  update public.return_policy set voluntary_days = p_days, updated_at = now() where id = 1;
end $$;
revoke all on function public.admin_return_policy_get(), public.admin_return_policy_set(int) from public, anon;
grant execute on function public.admin_return_policy_get(), public.admin_return_policy_set(int) to authenticated;

create or replace function public.open_case(p jsonb) returns jsonb language plpgsql security definer set search_path = '' as $$
declare o public.orders; c public.service_cases; k text := p ->> 'kind'; vd int; delivered timestamptz; basis text;
begin
  -- Order number and email must both match; the answer never says which was wrong.
  select * into o from public.orders where number = upper(btrim(p ->> 'order_number')) and email = lower(btrim(p ->> 'email'))
    and status in ('paid', 'fulfilled', 'partially_refunded');
  if not found then raise exception 'not_found'; end if;
  if k not in ('return', 'warranty') or length(btrim(coalesce(p ->> 'reason', ''))) < 5 then raise exception 'bad_request'; end if;
  select * into c from public.service_cases where order_id = o.id and kind = k and status not in ('closed', 'rejected', 'replacement_sent', 'refund_recorded');
  if found then return jsonb_build_object('number', c.number, 'status', c.status, 'within_window', c.within_window, 'window_basis', c.window_basis); end if;

  select voluntary_days into vd from public.return_policy where id = 1;
  select max(t.at) into delivered from public.tracking_events t join public.shipments s on s.id = t.shipment_id
    where s.order_id = o.id and t.status = 'delivered';
  basis := case
    when k = 'warranty' then 'warranty'
    when vd is null or delivered is null then 'manual_review'
    when now() <= delivered + make_interval(days => vd) then 'inside_voluntary_period'
    else 'outside_voluntary_period' end;

  insert into public.service_cases (kind, order_id, reason, within_window, window_basis)
    values (k, o.id, left(btrim(p ->> 'reason'), 4000), basis <> 'outside_voluntary_period', basis) returning * into c;
  insert into public.case_events (case_id, type, body) values (c.id, 'status', 'requested by customer');
  perform app.mail('case_owner', 'case-owner:' || c.id, null, jsonb_build_object('number', c.number, 'kind', k, 'order', o.number, 'within_window', c.within_window, 'window_basis', basis, 'reason', c.reason));
  perform app.mail('case_update', 'case:' || c.id || ':requested', o.email, jsonb_build_object('number', c.number, 'kind', k, 'status', 'requested'));
  return jsonb_build_object('number', c.number, 'status', c.status, 'within_window', c.within_window, 'window_basis', basis);
end $$;
