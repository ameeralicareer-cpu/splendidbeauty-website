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

## Windows (the owner's computer)
One-time: install the free PostgreSQL tools: `winget install --id PostgreSQL.PostgreSQL.17 -e` (keep "Command Line Tools"; the local server password you choose there is unrelated to Supabase).
Then, in PowerShell inside the cloned repository:
1. `powershell -ExecutionPolicy Bypass -File backend\tools\backup-windows.ps1` (hidden prompts for the database password, a new passphrase, and optionally the storage key; output goes to `%USERPROFILE%\splendid-backups`).
2. `powershell -ExecutionPolicy Bypass -File backend\tools\backup-windows.ps1 -Verify <file>` checks checksum and passphrase.
3. `powershell -ExecutionPolicy Bypass -File backend\tools\restore-test-windows.ps1 -File <file>` restores into a disposable local database and prints tables, policies, tables without row security and row totals.
The Windows scripts are written to match the OpenSSL file format (the key derivation was checked against OpenSSL), but they have not yet been run on a real Windows computer by me; treat the first run as the test and send me the printed result (never the passphrase).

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

## Certificate-verified TLS (required)
Both backup scripts now refuse to connect unless a Supabase SSL certificate file is supplied, so the database server's identity is checked (verify-full), not only encrypted.
1. In Supabase: Project Settings > Database > SSL Configuration > Download certificate (a `.crt` file). Keep it outside the repository.
2. Windows: `.\backup-windows.ps1 -SslRootCert "$HOME\Downloads\prod-ca-2021.crt"` (use your file's actual name).
3. Bash: `SB_SSLROOTCERT=/path/to/file.crt bash backend/tools/backup-interactive.sh`.
An unverified connection needs the explicit `-AllowUnverifiedTls` / `SB_ALLOW_UNVERIFIED_TLS=1` override and is not used for the real staging backup.
Status: gate tested locally (bash refuses without the certificate); a verified connection to Supabase has not yet been made.


## Windows restore drill: how it behaves now (13 Dec 2026)
`restore-test-windows.ps1` was rewritten after a real run hung for over an hour after the passphrase prompt (most likely `pg_ctl start` piped to `Out-Null`, which waits for a pipe the database server keeps open). Changes: the passphrase is checked first (decryption and completion marker, before any database exists); the disposable server is started directly with its output going to log files; every external program has a time limit, exit codes are checked, and failures print the last log lines with the passphrase and user name redacted; progress lines carry elapsed seconds; a free local port is chosen; the temporary folder (database, logs, decrypted copy) is deleted in a `finally` block with retries, and the decrypted dump is deleted right after loading. It refuses to run in an Administrator window (PostgreSQL refuses to start there). It only ever talks to 127.0.0.1 and never to Supabase.
Status: written and reviewed, NOT yet run on Windows; verify with the owner's output.

### Windows restore drill: tool detection (13 Dec 2026, second revision)
The first rewrite stopped with "Install PostgreSQL first" although the owner's PostgreSQL 17 was installed and on PATH. The cause was not confirmed without a Windows run. The detection is now explicit: each of initdb, postgres, pg_ctl and psql is looked up on its own (PATH, PGBIN, the PostgreSQL service folder, then C:\Program Files\PostgreSQL\13 to 18), always returns a single plain path, prints `[ok]` with its path and version or `[MISSING]` with every place searched. It never suggests reinstalling. Cleanup is bounded (pg_ctl stop 30 s, process-tree kill 15 s, folder delete five tries), and PG* environment variables are removed for the run and restored afterwards so nothing can reach another server. Not yet run on Windows.


## What a backup contains (13 Dec 2026 revision)
**Why it changed.** The first Windows restore drill failed with a foreign-key error on `business_memberships.user_id`. Cause: the application tables point at `auth.users`, but backups only held `public` and `app`, so a real restore could never be consistent. Nothing was bypassed to hide this; the backup format was corrected instead.

**Contents (one encrypted file, two sections, same format on Windows and Linux).**
1. Application section: schemas `public` and `app` (tables, data, row-level-security policies, functions), taken first.
2. A marker line, then the sign-in records those keys depend on: `auth.users`, `auth.identities`, `auth.mfa_factors` (this includes password hashes and authenticator secrets, so the file must stay encrypted; restore drills handle it only in a temporary folder that is deleted afterwards and never print it).

**Left out on purpose:** sessions, refresh tokens and one-time tokens (everyone signs in again after a recovery); Supabase project settings (custom email settings, authentication providers, rate limits), Cloudflare variables and secrets, the PayPal and Resend dashboards (re-create from the Setup guides); private files (separate optional files backup, still not rehearsed).

**Consistency.** The application section is taken first and the sign-in section moments later, so every user an application row refers to is also in the file. A user deleted in that gap would make the restore fail loudly (never silently); take the backup again.

**A file counts as a backup only when** it decrypts, contains both completion markers, the marker line and `COPY auth.users`. Anything else is deleted (the `.partial` file) and older backups are never pruned on failure. Backups made before this revision (application section only, e.g. `sb-staging-20261212T231840Z.sql.enc`) are kept untouched but the restore scripts refuse them with a clear message: they cannot be restored with their foreign keys intact.

**Restore order (drill).** Disposable local PostgreSQL only: compatibility shim without any users table, then the sign-in section, then the application section. Foreign keys are validated by PostgreSQL itself; the drill reports zero unvalidated keys and zero application rows pointing at a missing user. A negative test removes one user from the sign-in section and confirms the restore fails on the foreign key.

**Real disaster recovery (not yet rehearsed).** New Supabase project, run the migrations, restore the application section, and load only the `COPY auth.*` blocks of the sign-in section into the project's existing auth tables (the section's `CREATE TABLE` statements are for the drill and would clash with Supabase's own tables). Then re-create Supabase email settings, Turnstile, PayPal and Resend configuration. Plan a rehearsal into a second throw-away Supabase project before relying on this.

**Permissions.** The database user used by the backup scripts must be able to read the three auth tables. If PostgreSQL answers "permission denied", the scripts stop and keep nothing; do not change permissions without asking.

Status of this revision: Linux scripts (`backup-interactive.sh`, `backup.sh`, `restore-test.sh`, `restore-drill.sh`) tested locally against a throw-away database with Supabase-shaped auth tables and synthetic users. The Windows scripts were changed to the same format but are NOT yet run on Windows, and no new staging backup has been taken in the new format.


## Verified on Windows (owner-reported, 13 Dec 2026)
Run by the owner on Windows (PowerShell 7.7.1, PostgreSQL 17.12) with the repository at commit 74fceec; reported to Claude, not run by Claude.
- Real staging backup taken with certificate-verified TLS: `sb-staging-20261213T013232Z.sql.enc`, 3516 KB. Checksum passed, decryption passed, 75 tables in the dump, application and authentication sections both present; auth.users 2, auth.identities 2, auth.mfa_factors 1.
- Restore drill from that file into a disposable local database: passed (public rows 8643, total 399 seconds), temporary folder deleted at 404 seconds, nothing sent to Supabase.
- Earlier old-format backup (`sb-staging-20261212T231840Z.sql.enc`) preserved; it is refused by the restore scripts by design.
Still pending, separately: private storage (files) backup, a secondary encrypted backup location, and a full Supabase disaster recovery rehearsal in a throw-away project.
