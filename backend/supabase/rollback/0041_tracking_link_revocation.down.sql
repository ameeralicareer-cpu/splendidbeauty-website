-- Rollback for 0041. WARNING: dropping the counter makes every previously revoked v1 link for any order valid again (until it expires).
-- Before running this, list orders with tracking_epoch > 0 (select number from public.orders where tracking_epoch > 0) and, if any exist, either rotate ORDER_TOKEN_SECRET
-- (this also ends every checkout token) or accept that those links work again. v2 links stop working after the rollback because the API no longer reads the counter; the next email carries a v1 link.
drop function if exists public.admin_revoke_tracking_links(uuid, text);
drop function if exists public.order_tracking_epoch(text);
alter table public.orders drop column if exists tracking_epoch;
