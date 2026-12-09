-- Photographs sent with a return or warranty request. Private: only the server stores and reads the files.
create table public.case_photos (
  id uuid primary key default gen_random_uuid(),
  case_id uuid not null references public.service_cases (id),
  path text not null unique check (path ~ '^SBR-[0-9]+/[0-9a-f-]{36}\.(jpg|png|webp)$'),
  content_type text not null check (content_type in ('image/jpeg', 'image/png', 'image/webp')),
  at timestamptz not null default now()
);
alter table public.case_photos enable row level security;
revoke all on public.case_photos from anon, authenticated;
grant select, insert, delete on public.case_photos to service_role;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
  values ('case-evidence', 'case-evidence', false, 5242880, array['image/jpeg', 'image/png', 'image/webp'])
  on conflict (id) do nothing;

create function public.case_photo_add(p_number text, p_path text, p_type text) returns void
language plpgsql security definer set search_path = '' as $$
declare c public.service_cases;
begin
  select * into c from public.service_cases where number = p_number for update;
  if not found or c.status in ('closed', 'rejected', 'replacement_sent', 'refund_recorded') then raise exception 'not_found'; end if;
  if p_path not like c.number || '/%' then raise exception 'bad_request'; end if;
  if (select count(*) from public.case_photos where case_id = c.id) >= 4 then raise exception 'too_many_images'; end if;
  insert into public.case_photos (case_id, path, content_type) values (c.id, p_path, p_type);
end $$;
create function public.case_photo_remove(p_path text) returns void
language sql security definer set search_path = '' as $$ delete from public.case_photos where path = p_path $$;

create function public.admin_case_photos(p_id uuid) returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  perform app.require(app.can_sell());
  return coalesce((select jsonb_agg(jsonb_build_object('id', id, 'at', at) order by at) from public.case_photos where case_id = p_id), '[]');
end $$;
create function public.admin_case_photo(p_id uuid) returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  perform app.require(app.can_sell());
  return (select jsonb_build_object('path', path, 'type', content_type) from public.case_photos where id = p_id);
end $$;

revoke execute on function public.case_photo_add(text, text, text), public.case_photo_remove(text),
  public.admin_case_photos(uuid), public.admin_case_photo(uuid) from public, anon, authenticated;
grant execute on function public.case_photo_add(text, text, text), public.case_photo_remove(text) to service_role;
grant execute on function public.admin_case_photos(uuid), public.admin_case_photo(uuid) to authenticated;
