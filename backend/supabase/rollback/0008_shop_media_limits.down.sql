drop function public.storefront_catalogue(text, text[]);
drop function public.storefront_markets();
drop function public.rate_hit(text, int, int);
drop table app.rate_limits;
drop policy product_media_upload on storage.objects;
-- Uploaded files and the bucket are kept: delete them in the Storage screen only if they are no longer wanted.
delete from public.product_media where path like '/media/%';
alter table public.product_media drop constraint product_media_path_check;
alter table public.product_media add constraint product_media_path_check check (path like '/images/%');
