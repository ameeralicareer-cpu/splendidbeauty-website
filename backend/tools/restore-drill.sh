#!/usr/bin/env bash
# Restore drill on a disposable local PostgreSQL: build a database from the migrations with synthetic rows, back it up with the
# same encryption as backup.sh, restore into an empty database and compare. Proves the procedure, never touches a real project.
set -euo pipefail
. "$(dirname "$0")/lib-backup.sh"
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
# Replace the stub auth.users by tables shaped like Supabase's (generated column, enum-typed factors), holding SYNTHETIC users only.
$P -d src -f - <<'SQL'
drop table auth.users;
create type auth.factor_type as enum ('totp', 'webauthn', 'phone');
create type auth.factor_status as enum ('unverified', 'verified');
create table auth.users (instance_id uuid, id uuid primary key default gen_random_uuid(), aud varchar(255), role varchar(255), email varchar(255),
  encrypted_password varchar(255), email_confirmed_at timestamptz, phone text unique default null, phone_confirmed_at timestamptz,
  confirmed_at timestamptz generated always as (least(email_confirmed_at, phone_confirmed_at)) stored,
  raw_app_meta_data jsonb, raw_user_meta_data jsonb, is_sso_user boolean not null default false, is_anonymous boolean not null default false,
  created_at timestamptz, updated_at timestamptz, deleted_at timestamptz);
create unique index users_email_partial_key on auth.users (email) where (is_sso_user = false);
alter table auth.users enable row level security;
create table auth.identities (provider_id text not null, user_id uuid not null references auth.users (id) on delete cascade, identity_data jsonb not null,
  provider text not null, email text generated always as (lower(identity_data ->> 'email')) stored, id uuid primary key default gen_random_uuid(), unique (provider_id, provider));
create table auth.mfa_factors (id uuid primary key, user_id uuid not null references auth.users (id) on delete cascade, friendly_name text, factor_type auth.factor_type not null,
  status auth.factor_status not null, created_at timestamptz not null, updated_at timestamptz not null, secret text);
create table auth.sessions (id uuid primary key, user_id uuid not null references auth.users (id) on delete cascade);   -- NOT in the backup, on purpose
insert into auth.users (id, aud, role, email, encrypted_password, email_confirmed_at, raw_app_meta_data, created_at) values
  ('00000000-0000-4000-8000-000000000001', 'authenticated', 'authenticated', 'owner@example.test', 'DRILL-NOT-A-REAL-HASH', now(), '{}', now()),
  ('00000000-0000-4000-8000-000000000002', 'authenticated', 'authenticated', 'buyer@example.test', 'DRILL-NOT-A-REAL-HASH', now(), '{}', now());
insert into auth.identities (provider_id, user_id, identity_data, provider) select id::text, id, jsonb_build_object('email', email), 'email' from auth.users;
insert into auth.mfa_factors (id, user_id, friendly_name, factor_type, status, created_at, updated_at, secret)
  values ('00000000-0000-4000-8000-0000000000f1', '00000000-0000-4000-8000-000000000001', 'drill', 'totp', 'verified', now(), now(), 'DRILL-NOT-A-REAL-SECRET');
insert into auth.sessions values ('00000000-0000-4000-8000-0000000000a1', '00000000-0000-4000-8000-000000000001');
SQL
for f in supabase/migrations/*.sql; do $P -1 -d src -f "$f"; done
$P -d src -c "insert into products (code, slug, legacy_url, title, status) values ('SB-DR-1','dr-1','/products/dr-1','Drill product','published');
  insert into variants (product_id, sku, option_label) select id, 'SB-DR-1-A', 'One' from products where code='SB-DR-1';
  insert into audit_events (actor, action, entity, detail) values (null, 'drill', 'x', '{}');
  insert into profiles (user_id, full_name) select id, 'Drill user' from auth.users;
  insert into role_assignments (user_id, role, granted_by) values ('00000000-0000-4000-8000-000000000002', 'owner', '00000000-0000-4000-8000-000000000001');"
sb_dump pg_dump -d src | openssl enc -aes-256-cbc -pbkdf2 -iter 200000 -salt -pass env:BACKUP_PASSPHRASE -out "$OUT/b.enc"
dec() { openssl enc -d -aes-256-cbc -pbkdf2 -iter 200000 -pass env:BACKUP_PASSPHRASE -in "$1"; }
if openssl enc -d -aes-256-cbc -pbkdf2 -iter 200000 -pass pass:wrong -in "$OUT/b.enc" 2>/dev/null | head -c 200 | grep -q "PostgreSQL database dump"; then echo "FAIL: wrong passphrase opened the file"; exit 1; fi
echo "wrong passphrase rejected"
dec "$OUT/b.enc" | sb_complete && echo "backup is a complete two-section file"
dec "$OUT/b.enc" | sb_auth_counts | tr '\n' ';'; echo
if dec "$OUT/b.enc" | grep -qi "auth.sessions"; then echo "FAIL: sessions are in the backup"; exit 1; else echo "sessions and tokens are not in the backup"; fi
# An old-style backup (application schemas only) must be refused, not half restored.
pg_dump -d src --no-owner --no-privileges --schema=public --schema=app --format=plain > "$OUT/old.sql"
if sb_complete < "$OUT/old.sql"; then echo "FAIL: old-style backup accepted"; exit 1; else echo "old-style backup without sign-in records refused"; fi
restore_into() {  # $1 database, $2 decrypted dump file
  $P -d "$1" -f supabase/test-support/supabase_restore_shim.sql
  $P -d "$1" -c "create extension if not exists btree_gist"  # extensions are not part of the dump: enable them first
  sb_split "$2" "$OUT/app.sql" "$OUT/auth.sql"
  $P -d "$1" -f "$OUT/auth.sql" >/dev/null && $P -d "$1" -f "$OUT/app.sql" >/dev/null
}
dec "$OUT/b.enc" > "$OUT/full.sql"
restore_into restored "$OUT/full.sql" && echo "restored with sign-in records first"
count() { $P -d "$1" -c "select string_agg(relname || '=' || n, ',' order by relname) from (select c.relname, (xpath('/row/n/text()', query_to_xml('select count(*) as n from public.' || quote_ident(c.relname), false, true, '')))[1]::text::int n from pg_class c join pg_namespace s on s.oid = c.relnamespace where s.nspname = 'public' and c.relkind = 'r') t"; }
A=$(count src); B=$(count restored)
acount() { $P -d "$1" -c "select (select count(*) from auth.users)||'/'||(select count(*) from auth.identities)||'/'||(select count(*) from auth.mfa_factors)"; }
[ "$(acount src)" = "$(acount restored)" ] && echo "sign-in records match: users/identities/factors = $(acount restored)" || { echo "FAIL: sign-in record counts differ"; exit 1; }
[ "$($P -d restored -c "select count(*) from auth.users where encrypted_password = 'DRILL-NOT-A-REAL-HASH'")" = 2 ] && echo "restored sign-in rows are complete (hashes preserved)"
[ "$($P -d restored -c "select count(*) from pg_constraint where contype='f' and not convalidated")" = 0 ] && echo "all foreign keys valid"
[ "$($P -d restored -c "select count(*) from profiles p where not exists (select 1 from auth.users u where u.id=p.user_id)")" = 0 ] && echo "no application row refers to a missing user"
[ "$A" = "$B" ] && echo "RESTORE DRILL PASSED: every public table has the same row count ($(echo "$A" | tr ',' '\n' | wc -l) tables)" || { echo "FAIL: row counts differ"; exit 1; }
$P -d restored -c "select count(*) from public.variants where sku='SB-DR-1-A'" | grep -qx 1 && echo "restored data readable"
$P -d restored -c "select count(*) from pg_policies where schemaname='public'" > "$OUT/pol_r"; $P -d src -c "select count(*) from pg_policies where schemaname='public'" > "$OUT/pol_s"
cmp "$OUT/pol_r" "$OUT/pol_s" && echo "row-level security policies restored: $(cat $OUT/pol_r)"

# Integrity is never bypassed: a sign-in section that lacks a referenced user must make the restore FAIL.
$P -d postgres -c "create database tampered"
grep -vP '^\\N\t00000000-0000-4000-8000-000000000002\t' "$OUT/full.sql" > "$OUT/tampered.sql"   # drops the buyer row from COPY auth.users only
if restore_into tampered "$OUT/tampered.sql" 2>/dev/null; then echo "FAIL: a restore with a missing user succeeded"; exit 1; else echo "restore with a missing user FAILS, as it must (foreign keys are enforced)"; fi

# The owner-facing restore script must pass on the same backup.
(cd "$OUT" && sha256sum b.enc > b.enc.sha256)
printf '%s\n' "$BACKUP_PASSPHRASE" | bash tools/restore-test.sh "$OUT/b.enc" 2>&1 | grep -E "^(tables|policies|auth\.|foreign keys|application rows|RESTORE)" 
