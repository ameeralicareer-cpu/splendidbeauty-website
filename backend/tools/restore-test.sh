#!/usr/bin/env bash
# Restore an encrypted backup into a DISPOSABLE local PostgreSQL (never Supabase) and check it.
#   bash backend/tools/restore-test.sh /path/to/sb-staging-....sql.enc
# Prompts (hidden) for the backup passphrase. Prints table count, total rows, row-level-security policy count and any table without RLS.
set -euo pipefail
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
$P -d restored -f supabase/test-support/supabase_shim.sql
$P -d restored -c "create extension if not exists btree_gist"
openssl enc -d -aes-256-cbc -pbkdf2 -iter 200000 -pass env:BACKUP_PASSPHRASE -in "$F" | grep -v '^CREATE SCHEMA public;' | $P -d restored -f - >/dev/null
echo "tables: $($P -d restored -c "select count(*) from pg_tables where schemaname in ('public','app')")"
echo "policies: $($P -d restored -c "select count(*) from pg_policies where schemaname='public'")"
echo "public tables without RLS: $($P -d restored -c "select count(*) from pg_tables where schemaname='public' and not rowsecurity")"
echo "rows (public): $($P -d restored -c "select sum((xpath('/row/n/text()', query_to_xml('select count(*) as n from public.'||quote_ident(tablename), false, true, '')))[1]::text::int) from pg_tables where schemaname='public'")"
echo "RESTORE TEST PASSED (disposable database only)"
