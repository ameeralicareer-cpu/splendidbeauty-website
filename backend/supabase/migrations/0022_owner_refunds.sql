-- 0022: owner-controlled refunds. Additive. A refund is prepared in the database first (reserving the amount so it can never be refunded twice),
-- then sent to PayPal by the server with the request id as the idempotency key, then recorded by the same path the PayPal webhook uses.
-- Nothing here issues money by itself: the API route requires the owner, a fresh second factor, a reason and the order number typed again.

create table public.refund_requests (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.orders (id),
  capture_id text not null,
  currency char(3) not null, amount_minor bigint not null check (amount_minor > 0),
  reason text not null check (length(reason) between 10 and 1000),
  state text not null default 'requested' check (state in ('requested', 'submitted', 'completed', 'failed')),
  provider_refund_id text unique, error text check (length(error) <= 300),
  requested_by uuid default auth.uid(), created_at timestamptz not null default now(), updated_at timestamptz not null default now()
);
create index on public.refund_requests (order_id);
alter table public.refund_requests enable row level security;
revoke all on public.refund_requests from public, anon, authenticated, service_role;
create trigger audit_refund_requests after insert or update on public.refund_requests for each row execute function app.audit();

-- Amount null means "the whole remaining balance". Amounts already refunded, and amounts held by unfinished requests, are deducted.
create function public.admin_refund_prepare(p_order uuid, p_amount_minor bigint, p_reason text, p_confirm text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare o public.orders; cap public.payment_transactions; done bigint; held bigint; remaining bigint; amt bigint; rid uuid;
begin
  perform app.require(app.is_owner()); perform app.require_fresh();
  if p_reason is null or length(btrim(p_reason)) < 10 then raise exception 'reason_required'; end if;
  select * into o from public.orders where id = p_order for update;
  if not found then raise exception 'unknown_item'; end if;
  if p_confirm is distinct from o.number then raise exception 'confirmation_mismatch'; end if;
  if o.status not in ('paid', 'fulfilled', 'partially_refunded') then raise exception 'order_not_refundable'; end if;
  select * into cap from public.payment_transactions where order_id = o.id and kind = 'capture' order by recorded_at limit 1;
  if cap.transaction_id is null then raise exception 'order_not_refundable'; end if;
  select coalesce(sum(amount_minor), 0) into done from public.payment_transactions where order_id = o.id and kind in ('refund', 'reversal');
  select coalesce(sum(amount_minor), 0) into held from public.refund_requests where order_id = o.id and state in ('requested', 'submitted');
  remaining := cap.amount_minor - done - held;
  amt := coalesce(p_amount_minor, remaining);
  if amt <= 0 or amt > remaining then raise exception 'refund_exceeds_balance'; end if;
  insert into public.refund_requests (order_id, capture_id, currency, amount_minor, reason) values (o.id, cap.transaction_id, o.currency, amt, left(btrim(p_reason), 1000)) returning id into rid;
  return jsonb_build_object('id', rid, 'order', o.number, 'capture_id', cap.transaction_id, 'currency', o.currency, 'exponent', o.currency_exponent, 'amount_minor', amt, 'reason', left(btrim(p_reason), 1000));
end $$;

create function public.refund_finish(p_id uuid, p_state text, p_provider_refund_id text, p_error text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if p_state not in ('submitted', 'completed', 'failed') then raise exception 'bad_request'; end if;
  update public.refund_requests set state = p_state, provider_refund_id = coalesce(p_provider_refund_id, provider_refund_id), error = left(p_error, 300), updated_at = now()
    where id = p_id and state not in ('completed', 'failed');
end $$;

-- Owner only: closes a request whose result is unknown (for example the network dropped) after checking PayPal. Frees the held amount.
create function public.admin_refund_resolve(p_id uuid, p_note text) returns void language plpgsql security definer set search_path = '' as $$
begin
  perform app.require(app.is_owner()); perform app.require_fresh();
  if p_note is null or length(btrim(p_note)) < 10 then raise exception 'reason_required'; end if;
  update public.refund_requests set state = 'failed', error = left('closed by owner: ' || btrim(p_note), 300), updated_at = now() where id = p_id and state in ('requested', 'submitted');
  if not found then raise exception 'unknown_item'; end if;
end $$;

create function public.admin_refund_list(p_order uuid default null) returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  perform app.require(app.is_owner());
  return coalesce((select jsonb_agg(jsonb_build_object('id', r.id, 'order', o.number, 'amount_minor', r.amount_minor, 'currency', r.currency, 'state', r.state, 'reason', r.reason,
      'error', r.error, 'provider_refund_id', r.provider_refund_id, 'created_at', r.created_at) order by r.created_at desc)
    from public.refund_requests r join public.orders o on o.id = r.order_id where p_order is null or r.order_id = p_order), '[]');
end $$;

-- The webhook path completes a request whose refund PayPal confirmed later. Same body as 0006 plus the request update.
create or replace function public.record_reversal(p_capture_id text, p_reversal_id text, p_kind text, p_amount_minor bigint, p_currency text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare o public.orders; total_back bigint;
begin
  if p_kind not in ('refund', 'reversal') then raise exception 'bad_request'; end if;
  select x.* into o from public.orders x join public.payment_transactions t on t.order_id = x.id
    where t.transaction_id = p_capture_id and t.kind = 'capture' for update of x;
  if not found then raise exception 'capture_not_recorded'; end if;
  insert into public.payment_transactions (transaction_id, order_id, kind, amount_minor, currency, status)
    values (p_reversal_id, o.id, p_kind, p_amount_minor, upper(p_currency), 'COMPLETED') on conflict do nothing;
  if not found then return jsonb_build_object('result', 'duplicate', 'number', o.number); end if;
  update public.refund_requests set state = 'completed', updated_at = now() where provider_refund_id = p_reversal_id and state <> 'completed';
  select sum(amount_minor) into total_back from public.payment_transactions where order_id = o.id and kind in ('refund', 'reversal');
  update public.orders set status = case when total_back >= o.total_minor then 'refunded' else 'partially_refunded' end where id = o.id;
  perform app.notify(o.id, 'owner_alert', 'alert:' || p_reversal_id, p_kind);
  return jsonb_build_object('result', 'recorded', 'number', o.number);
end $$;

revoke execute on function public.admin_refund_prepare(uuid, bigint, text, text), public.admin_refund_resolve(uuid, text), public.admin_refund_list(uuid) from public, anon;
grant execute on function public.admin_refund_prepare(uuid, bigint, text, text), public.admin_refund_resolve(uuid, text), public.admin_refund_list(uuid) to authenticated;
revoke execute on function public.refund_finish(uuid, text, text, text) from public, anon, authenticated;
grant execute on function public.refund_finish(uuid, text, text, text) to service_role;
