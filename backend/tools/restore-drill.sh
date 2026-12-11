#!/usr/bin/env bash
# Restore drill on a disposable local PostgreSQL: build a database from the migrations with synthetic rows, back it up with the
# same encryption as backup.sh, restore into an empty database and compare. Proves the procedure, never touches a real project.
set -euo pipefail
cd "$(dirname "$0")/.."
BIN=${PG_BIN:-$(ls -d /usr/lib/postgresql/*/bin | sort -V | tail -1)}
DIR=$(mktemp -d); OUT=$(mktemp -d)
run() { if [ "$(id -u)" = 0 ]; then su postgres -c "$*"; else bash -c "$*"; fi; }
[ "$(id -u)" = 0 ] && chown postgres "$DIR"
trap 'run "$BIN/pg_ctl -D $DIR/data -m immediate stop" >/dev/null 2>&1 || true; rm -rf "$DIR" "$OUT"' EXIT
run "$BIN/initdb -D $DIR/data -U postgres -A trust" >/dev/null
run "$BIN/pg_ctl -D $DIR/data -l $DIR/log -o '-k $DIR -p 55433 -c listen_addresses=' -w start" >/dev/null
export PGHOST=$DIR PGPORT=55433 PGUSER=postgres BACKUP_PASSPHRASE=drill-passphrase-not-secret
P="psql -X -q -t -A -v ON_ERROR_STOP=1"
$P -d postgres -c "create database src" -c "create database restored"
$P -d src -f supabase/test-support/supabase_shim.sql
for f in supabase/migrations/*.sql; do $P -1 -d src -f "$f"; done
$P -d src -c "insert into products (code, slug, legacy_url, title, status) values ('SB-DR-1','dr-1','/products/dr-1','Drill product','published');
  insert into variants (product_id, sku, option_label) select id, 'SB-DR-1-A', 'One' from products where code='SB-DR-1';
  insert into audit_events (actor, action, entity, detail) values (null, 'drill', 'x', '{}');"
pg_dump -d src --no-owner --no-privileges --schema=public --schema=app --format=plain | openssl enc -aes-256-cbc -pbkdf2 -iter 200000 -salt -pass env:BACKUP_PASSPHRASE -out "$OUT/b.enc"
if openssl enc -d -aes-256-cbc -pbkdf2 -iter 200000 -pass pass:wrong -in "$OUT/b.enc" 2>/dev/null | head -c 200 | grep -q "PostgreSQL database dump"; then echo "FAIL: wrong passphrase opened the file"; exit 1; fi
echo "wrong passphrase rejected"
$P -d restored -f supabase/test-support/supabase_shim.sql
$P -d restored -c "create extension if not exists btree_gist"  # extensions are not part of the dump: enable them first
openssl enc -d -aes-256-cbc -pbkdf2 -iter 200000 -pass env:BACKUP_PASSPHRASE -in "$OUT/b.enc" | grep -v '^CREATE SCHEMA public;' | $P -d restored -f - >/dev/null
count() { $P -d "$1" -c "select string_agg(relname || '=' || n, ',' order by relname) from (select c.relname, (xpath('/row/n/text()', query_to_xml('select count(*) as n from public.' || quote_ident(c.relname), false, true, '')))[1]::text::int n from pg_class c join pg_namespace s on s.oid = c.relnamespace where s.nspname = 'public' and c.relkind = 'r') t"; }
A=$(count src); B=$(count restored)
[ "$A" = "$B" ] && echo "RESTORE DRILL PASSED: every public table has the same row count ($(echo "$A" | tr ',' '\n' | wc -l) tables)" || { echo "FAIL: row counts differ"; exit 1; }
$P -d restored -c "select count(*) from public.variants where sku='SB-DR-1-A'" | grep -qx 1 && echo "restored data readable"
$P -d restored -c "select count(*) from pg_policies where schemaname='public'" > "$OUT/pol_r"; $P -d src -c "select count(*) from pg_policies where schemaname='public'" > "$OUT/pol_s"
cmp "$OUT/pol_r" "$OUT/pol_s" && echo "row-level security policies restored: $(cat $OUT/pol_r)"
