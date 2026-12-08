# Migrations, rollback, backup and incidents

## Applying
Apply `supabase/migrations` in number order, one transaction each. Never edit an applied file; add a new one.
Staging first. Production only at an approved release gate, after a backup.

## Rollback
`supabase/rollback` reverses each file, newest first. **These drop tables and their data.** Use them only
on an empty or disposable database; once real records exist, roll forward or restore a backup.
The owner role is assigned once by SQL in the Supabase dashboard; the API cannot create an owner.

## Code rollback
Revert the commit on `luxury-redesign-preview`. In Cloudflare Pages a previous deployment can be restored.

## Backup
The test suite proves a `pg_dump` restores with matching rows on a test database. A real schedule,
retention and recovery time and point targets are **not set**; the owner needs to approve them.

## Incident basics
1. Stop the harm (disable the endpoint or roll back the deployment).
2. Rotate any exposed key in the provider dashboard.
3. Preserve logs and the audit table; record times in UTC.
4. Assess whether personal data was affected and any reporting duty, with advice.
