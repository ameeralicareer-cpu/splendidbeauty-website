#!/usr/bin/env bash
# Restore an encrypted backup into a DISPOSABLE local PostgreSQL (never Supabase) and check it.
#   bash backend/tools/restore-test.sh /path/to/sb-staging-....sql.enc
# Prompts (hidden) for the backup passphrase. Prints table count, total rows, row-level-security policy count and any table without RLS.
set -euo pipefail
. "$(dirname "$0")/lib-backup.sh"
cd "$(dirname "$0")/.."
F=${1:?give the .enc backup file}
read -r -s -p "Backup passphrase: " BACKUP_PASSPHRASE; echo; export BACKUP_PASSPHRASE
(cd "$(dirname "$F")" && sha256sum -c "$(basename "$F").sha256")
BIN=${PG_BIN:-$(ls -d /usr/lib/postgresql/*/bin 2>/dev/null | sort -V | tail -1)}
[ -n "$BIN" ] || { echo "Install PostgreSQL server tools (initdb, pg_ctl, psql)." >&2; exit 1; }
DIR=$(mktemp -d)
run() { if [ "$(id -u)" = 0 ]; then su postgres -c "$*"; else bash -c "$*"; fi; }
[ "$(id -u)" = 0 ] && chown postgres "$DIR"
trap 'run "$BIN/pg_ctl -D $DIR/data -m immediate stop" >/dev/null 2>&1 || true; rm -rf "$DIR"' EXIT
run "$BIN/initdb -D $DIR/data -U postgres -A trust" >/dev/null
run "$BIN/pg_ctl -D $DIR/data -l $DIR/log -o '-k $DIR -p 55434 -c listen_addresses=' -w start" >/dev/null
export PGHOST=$DIR PGPORT=55434 PGUSER=postgres
P="psql -X -q -t -A -v ON_ERROR_STOP=1"
$P -d postgres -c "create database restored"
$P -d restored -f supabase/test-support/supabase_restore_shim.sql
$P -d restored -c "create extension if not exists btree_gist"
# Decrypt into the (mode 700, deleted-on-exit) temporary folder, check it is complete, then load the sign-in section first so every foreign key has its target.
openssl enc -d -aes-256-cbc -pbkdf2 -iter 200000 -pass env:BACKUP_PASSPHRASE -in "$F" > "$DIR/dump.sql" || { echo "Wrong passphrase or damaged file." >&2; exit 1; }
sb_complete < "$DIR/dump.sql" || { sb_incomplete_help; exit 1; }
sb_split "$DIR/dump.sql" "$DIR/app.sql" "$DIR/auth.sql"; rm -f "$DIR/dump.sql"
$P -d restored -f "$DIR/auth.sql" >/dev/null || { echo "RESTORE FAILED while loading the sign-in records" >&2; exit 1; }
$P -d restored -f "$DIR/app.sql" >/dev/null || { echo "RESTORE FAILED while loading the application data (foreign keys are enforced, nothing is bypassed)" >&2; exit 1; }
rm -f "$DIR/app.sql" "$DIR/auth.sql"
echo "tables: $($P -d restored -c "select count(*) from pg_tables where schemaname in ('public','app')")"
echo "policies: $($P -d restored -c "select count(*) from pg_policies where schemaname='public'")"
echo "public tables without RLS: $($P -d restored -c "select count(*) from pg_tables where schemaname='public' and not rowsecurity")"
echo "rows (public): $($P -d restored -c "select sum((xpath('/row/n/text()', query_to_xml('select count(*) as n from public.'||quote_ident(tablename), false, true, '')))[1]::text::int) from pg_tables where schemaname='public'")"
for t in users identities mfa_factors; do echo "auth.$t: $($P -d restored -c "select count(*) from auth.$t") rows"; done
echo "foreign keys not validated: $($P -d restored -c "select count(*) from pg_constraint where contype='f' and not convalidated")"
echo "application rows referring to a missing user: $($P -d restored -c "select count(*) from public.business_memberships m where not exists (select 1 from auth.users u where u.id = m.user_id)")"
echo "RESTORE TEST PASSED (disposable database only)"
