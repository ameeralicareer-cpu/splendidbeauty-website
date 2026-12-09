drop function if exists public.admin_case_photo(uuid);
drop function if exists public.admin_case_photos(uuid);
drop function if exists public.case_photo_remove(text);
drop function if exists public.case_photo_add(text, text, text);
drop table if exists public.case_photos;
-- The private bucket and its files are kept: delete them by hand only if the evidence is no longer needed.
