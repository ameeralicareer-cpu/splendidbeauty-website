-- Rolls back 0031. The configurable voluntary returns policy and the per-case classification are discarded; open_case returns to the fixed 0010 calculation.
drop function if exists public.admin_return_policy_get(), public.admin_return_policy_set(int);
create or replace function public.open_case(p jsonb) returns jsonb language plpgsql security definer set search_path = '' as $$
declare o public.orders; c public.service_cases; k text := p ->> 'kind'; days int; inside boolean;
begin
  -- Order number and email must both match; the answer never says which was wrong.
  select * into o from public.orders where number = upper(btrim(p ->> 'order_number')) and email = lower(btrim(p ->> 'email'))
    and status in ('paid', 'fulfilled', 'partially_refunded');
  if not found then raise exception 'not_found'; end if;
  if k not in ('return', 'warranty') or length(btrim(coalesce(p ->> 'reason', ''))) < 5 then raise exception 'bad_request'; end if;
  select * into c from public.service_cases where order_id = o.id and kind = k and status not in ('closed', 'rejected', 'replacement_sent', 'refund_recorded');
  if found then return jsonb_build_object('number', c.number, 'status', c.status, 'within_window', c.within_window); end if;
  -- 30 days to return, counted from dispatch plus the longest delivery estimate so nobody is shut out early.
  days := 30 + case when o.country = 'GB' then 7 else 14 end;
  inside := k = 'warranty' or o.fulfilled_at is null or now() <= o.fulfilled_at + make_interval(days => days);
  insert into public.service_cases (kind, order_id, reason, within_window) values (k, o.id, left(btrim(p ->> 'reason'), 4000), inside) returning * into c;
  insert into public.case_events (case_id, type, body) values (c.id, 'status', 'requested by customer');
  perform app.mail('case_owner', 'case-owner:' || c.id, null, jsonb_build_object('number', c.number, 'kind', k, 'order', o.number, 'within_window', inside, 'reason', c.reason));
  perform app.mail('case_update', 'case:' || c.id || ':requested', o.email, jsonb_build_object('number', c.number, 'kind', k, 'status', 'requested'));
  return jsonb_build_object('number', c.number, 'status', c.status, 'within_window', inside);
end $$;
alter table public.service_cases drop column window_basis;
drop table public.return_policy;
