# Backup and recovery (staging)

No secret is stored in this repository. Backups are encrypted files kept outside it.

## What is protected
| Data | How | Where |
|---|---|---|
| Database: catalogue, prices, stock, customers, orders, quotations, agreements, audit (schemas `public` and `app`) | `tools/backup-interactive.sh` (pg_dump through the Supabase Session pooler, AES-256 with PBKDF2) | `~/splendid-backups` on the owner's computer (mode 700, refused inside a git folder) |
| Private files (warranty photos, OEM attachments, product media buckets) | Same script, optional step; downloads each bucket and encrypts one tar file | Same folder |
| Login accounts (Supabase `auth` schema) | Managed by Supabase; not in the dump. Staff and customers re-register or reset passwords if ever lost | n/a |
| Cloudflare Pages variables | Owner keeps a copy of the variable names in a password manager (values are secrets) | Password manager |
| Code and migrations | GitHub | Repository |

Supabase Free keeps no automatic backups ("No backups" in the dashboard). Daily backups and point-in-time recovery are paid features and are not enabled without approval.

## Take a backup (about 2 minutes, weekly, and before any migration)
1. Supabase > staging project > Connect > Direct > Connection method **Session pooler**. The script already knows the host (`aws-1-eu-west-2.pooler.supabase.com`), port 5432 and user (`postgres.<project ref>`). You only need the database password (Project Settings > Database; if forgotten, "Reset database password" changes it, which needs an approval first).
2. In a terminal on your own computer (macOS, Linux, WSL or Git Bash), inside a clone of the repository: `bash backend/tools/backup-interactive.sh`
3. Type the database password and a new passphrase (16 or more characters) at the hidden prompts. Answer `y` to the private-files question and paste the staging secret key at the hidden prompt.
4. Save the passphrase in your password manager. Without it the files cannot be opened.
5. Check: `bash backend/tools/backup-interactive.sh --verify ~/splendid-backups/<file>.sql.enc`

The script keeps the newest 14 backups of each kind (`BACKUP_KEEP` changes it) and deletes older ones. Copy the folder to a second private place (an encrypted external drive or private cloud folder) after each run.

## Automatic backups
Free and safe automation needs the password on a computer that is switched on, so it is a reminder plus one command, not a server job:
- Put a weekly calendar reminder "Run staging backup".
- Do not put backups or the password in GitHub Actions on this public repository: artifacts and logs of a public repository are readable by anyone.
- When production exists, enable Supabase daily backups (paid; needs approval) in addition.

## Recover
Never restore over the staging or production database as a test.
1. Test a file in a disposable local PostgreSQL: `bash backend/tools/restore-test.sh ~/splendid-backups/<file>.sql.enc` (hidden passphrase prompt). It checks the checksum, decrypts, restores, and prints tables, row-level-security policies, tables without RLS (must be 0) and row totals.
2. Real recovery (only after the owner approves): create a NEW empty Supabase project, apply the migrations (`supabase/migrations`), `psql` the decrypted dump into it, copy the private-file tar into the same bucket names, point the Cloudflare Preview variables at the new project, run `/api/v1/health` and the test suites. Keep the old project until the new one is verified.
3. Extensions are not in the dump: enable `btree_gist` first (the restore test does).

## Evidence
`tools/restore-drill.sh` (synthetic rows) passes; `tools/restore-test.sh` passed against an encrypted dump of the full migrated schema (72 tables, 52 policies, 0 tables without RLS).
