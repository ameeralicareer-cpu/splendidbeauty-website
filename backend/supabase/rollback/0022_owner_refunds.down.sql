-- Restore the migration 0006 version of record_reversal first (the 0022 version refers to refund_requests), then drop the new objects.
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
  select sum(amount_minor) into total_back from public.payment_transactions where order_id = o.id and kind in ('refund', 'reversal');
  update public.orders set status = case when total_back >= o.total_minor then 'refunded' else 'partially_refunded' end where id = o.id;
  perform app.notify(o.id, 'owner_alert', 'alert:' || p_reversal_id, p_kind);
  return jsonb_build_object('result', 'recorded', 'number', o.number);
end $$;
drop function if exists public.admin_refund_list(uuid), public.admin_refund_resolve(uuid, text), public.refund_finish(uuid, text, text, text), public.admin_refund_prepare(uuid, bigint, text, text);
drop table if exists public.refund_requests;
