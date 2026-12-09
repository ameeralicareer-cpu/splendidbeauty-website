-- Random values the server needs, created inside the database so that nobody has to invent,
-- copy or paste them. Setting the matching environment variable still takes priority.
create table public.server_secrets (
  name text primary key,
  value text not null check (length(value) >= 32),
  created_at timestamptz not null default now()
);
alter table public.server_secrets enable row level security;
revoke all on public.server_secrets from public, anon, authenticated, service_role;

-- gen_random_uuid() uses the database's cryptographic random source; two give 244 random bits.
insert into public.server_secrets (name, value)
select n, replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '')
from unnest(array['order_token_secret', 'outbox_cron_secret']) as n;

-- Only the server key can read a value, and only one at a time.
create function public.server_secret(p_name text) returns text
language sql stable security definer set search_path = ''
as $$ select value from public.server_secrets where name = p_name $$;
revoke execute on function public.server_secret(text) from public, anon, authenticated;
grant execute on function public.server_secret(text) to service_role;
