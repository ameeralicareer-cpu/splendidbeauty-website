-- Rollback for 0041, in two steps so that revocations are never undone silently.
-- STEP 1 (always safe, the usual rollback): the staff action stops, but the counter and the checks stay, so every revoked link stays revoked.
drop function if exists public.admin_revoke_tracking_links(uuid, text);
-- STEP 2 (full removal) happens only if no order has ever been revoked, or if the person running it says plainly that revoked links may work again:
--   set sb.allow_unrevoke = 'yes';   -- only after reading the list: select number from public.orders where tracking_epoch > 0;
do $$ begin
  if exists (select 1 from public.orders where tracking_epoch > 0) and coalesce(current_setting('sb.allow_unrevoke', true), '') <> 'yes' then
    raise notice 'Step 2 skipped: % order(s) have revoked links. The counter and its checks are kept so those links stay revoked.', (select count(*) from public.orders where tracking_epoch > 0);
  else
    drop function if exists public.track_order_by_link(text, integer);
    drop function if exists public.order_tracking_epoch(text);
    alter table public.orders drop column if exists tracking_epoch;
  end if;
end $$;
