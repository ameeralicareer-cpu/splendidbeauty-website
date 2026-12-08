-- Run once per Supabase project, AFTER the migrations. Not a migration: it needs pg_cron and pg_net,
-- and a secret that must never be written into this repository.
--
-- Step 1 (owner, in the SQL editor): store the same value you put in OUTBOX_CRON_SECRET, and the site address.
--   select vault.create_secret('PASTE-THE-OUTBOX-SECRET-HERE', 'outbox_cron_secret');
--   select vault.create_secret('https://luxury-redesign-preview.splendidbeauty-website.pages.dev', 'site_url');
-- Step 2: run the rest of this file.
create extension if not exists pg_cron;
create extension if not exists pg_net;

-- Releases stock held by abandoned checkouts.
select cron.schedule('sb-expire-orders', '*/5 * * * *', $$ select public.expire_orders() $$);

-- Retries emails that have not been delivered.
select cron.schedule('sb-email-retry', '*/5 * * * *', $$
  select net.http_post(
    url := (select decrypted_secret from vault.decrypted_secrets where name = 'site_url') || '/api/v1/internal/outbox',
    headers := jsonb_build_object('Authorization', 'Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = 'outbox_cron_secret')),
    body := '{}'::jsonb)
$$);

-- Check:   select jobname, schedule, active from cron.job;
-- Undo:    select cron.unschedule('sb-expire-orders'); select cron.unschedule('sb-email-retry');
