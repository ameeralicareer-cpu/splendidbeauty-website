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

## Encrypted backups and restore drill (11 December 2026)
- `tools/backup.sh`: run by the owner on a trusted computer. Needs `SB_DB_URL` (database connection string) and `BACKUP_PASSPHRASE` in the shell only. Writes an AES-256 encrypted dump of the `public` and `app` schemas to `~/splendid-backups` (refuses a folder inside a git repository) with a SHA-256 file. Never commit or upload dumps to the public repository.
- Not in the dump and handled separately: Supabase-managed schemas (auth users: export from the dashboard when needed), Storage files (product photos in the public bucket, warranty evidence in the private bucket: copy with the dashboard or the Storage API using a service key kept off the repository), and Cloudflare variables (names are in `.env.example`; values live in the owner's password manager).
- Restore: create a NEW empty Supabase project, enable the `btree_gist` extension, decrypt, drop the line `CREATE SCHEMA public;`, load with `psql`, then re-apply storage buckets and policies from the migrations. Check row counts and policies against the source.
- `tools/restore-drill.sh`: builds a disposable local database from the migrations with synthetic rows, backs it up, proves a wrong passphrase fails, restores into an empty database and compares every table's row count and the row-level-security policy count. Last run: passed (59 tables, 52 policies).
- Free Supabase plan: no automatic downloadable backups and no point-in-time recovery. Until a paid plan is approved, the owner runs `backup.sh` on a schedule (for example weekly from a personal computer or a private server). No paid service has been activated.
