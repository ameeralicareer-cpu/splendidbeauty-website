#!/usr/bin/env bash
# Guided, encrypted backup of the STAGING project. Run on the owner's own computer (macOS, Linux, WSL or Git Bash).
# Nothing secret is taken from the command line or from files: the database password, the encryption passphrase and
# (optionally) the storage key are typed at hidden prompts and live only in this process.
#   bash backend/tools/backup-interactive.sh              back up the database (and private files if you choose)
#   bash backend/tools/backup-interactive.sh --verify F   check a backup file: checksum, decrypt, structure
# Backups are written OUTSIDE the repository (default ~/splendid-backups, mode 700); the script refuses a git folder.
set -euo pipefail
. "$(dirname "$0")/lib-backup.sh"
REF=utjykzrxngazwftpqvby                      # staging project reference (not a secret)
HOST=aws-1-eu-west-2.pooler.supabase.com       # Session pooler (IPv4), shown in Supabase > Connect > Direct > Session pooler
SSL="sslmode=require"   # always encrypted in transit; set SB_SSLROOTCERT=/path/to/supabase-ca.crt (Supabase > Database settings > SSL certificate) to also verify the server (verify-full)
if [ -n "${SB_SSLROOTCERT:-}" ]; then [ -f "$SB_SSLROOTCERT" ] || { echo "Certificate file not found: $SB_SSLROOTCERT" >&2; exit 1; }; SSL="sslmode=verify-full sslrootcert=$SB_SSLROOTCERT"
elif [ "${SB_ALLOW_UNVERIFIED_TLS:-}" != 1 ]; then echo "Certificate-verified TLS is required. Download the Supabase SSL certificate (Project Settings > Database > SSL Configuration) and set SB_SSLROOTCERT=<file>." >&2; exit 1; fi
PORT=5432; USERNAME="postgres.$REF"; DB=postgres
DIR=${BACKUP_DIR:-$HOME/splendid-backups}
KEEP=${BACKUP_KEEP:-14}                        # how many newest backups to keep
mkdir -p "$DIR"; chmod 700 "$DIR"
if git -C "$DIR" rev-parse --is-inside-work-tree >/dev/null 2>&1; then echo "Refusing: $DIR is inside a git repository." >&2; exit 1; fi
ask() { local v; read -r -s -p "$1: " v; echo >&2; printf '%s' "$v"; }
need() { command -v "$1" >/dev/null 2>&1 || { echo "Missing tool: $1. $2" >&2; exit 1; }; }
need openssl "Install OpenSSL."
dec() { openssl enc -d -aes-256-cbc -pbkdf2 -iter 200000 -pass env:BACKUP_PASSPHRASE -in "$1"; }

if [ "${1:-}" = "--verify" ]; then
  F=${2:?give the .enc file}; BACKUP_PASSPHRASE=$(ask "Backup passphrase"); export BACKUP_PASSPHRASE
  (cd "$(dirname "$F")" && sha256sum -c "$(basename "$F").sha256")
  dec "$F" > /dev/null || { echo "Wrong passphrase or damaged file." >&2; exit 1; }
  echo "Decrypts correctly. Tables in the dump: $(dec "$F" | grep -c '^CREATE TABLE')"
  if dec "$F" | sb_complete; then echo "Complete: application section and sign-in section both present."; dec "$F" | sb_auth_counts
  else sb_incomplete_help; exit 1; fi
  exit 0
fi

PGPASSWORD=$(ask "Staging database password (hidden)"); export PGPASSWORD
BACKUP_PASSPHRASE=$(ask "New backup passphrase (hidden, keep it in your password manager)"); P2=$(ask "Repeat the passphrase")
[ "$BACKUP_PASSPHRASE" = "$P2" ] || { echo "Passphrases differ." >&2; exit 1; }; export BACKUP_PASSPHRASE
[ "${#BACKUP_PASSPHRASE}" -ge 16 ] || { echo "Use at least 16 characters." >&2; exit 1; }
STAMP=$(date -u +%Y%m%dT%H%M%SZ); OUT="$DIR/sb-staging-$STAMP.sql.enc"; PART="$OUT.partial"; trap 'rm -f "$PART"' EXIT   # a failed run leaves nothing that could count as a backup
if command -v pg_dump >/dev/null 2>&1; then
  sb_dump pg_dump "host=$HOST port=$PORT dbname=$DB user=$USERNAME $SSL" | openssl enc -aes-256-cbc -pbkdf2 -iter 200000 -salt -pass env:BACKUP_PASSPHRASE -out "$PART"
elif command -v docker >/dev/null 2>&1; then
  sb_dump docker run --rm -e PGPASSWORD postgres:17 pg_dump "host=$HOST port=$PORT dbname=$DB user=$USERNAME $SSL" | openssl enc -aes-256-cbc -pbkdf2 -iter 200000 -salt -pass env:BACKUP_PASSPHRASE -out "$PART"
else echo "Install PostgreSQL client tools (pg_dump) or Docker, then run again." >&2; exit 1; fi
# The file counts as a backup only if it decrypts and both sections are complete.
dec "$PART" | sb_complete || { echo "Backup incomplete: kept nothing, older backups untouched." >&2; exit 1; }
mv "$PART" "$OUT"; chmod 600 "$OUT"; (cd "$DIR" && sha256sum "$(basename "$OUT")" > "$(basename "$OUT").sha256")
echo "Database backup written: $OUT"

echo "The file holds the application data and the sign-in records (users, identities, authenticator factors) that it depends on."
read -r -p "Also copy private files (warranty photos, OEM attachments)? Needs the staging secret key [y/N] " yn
if [ "${yn:-N}" = "y" ]; then
  need curl "Install curl."; need tar "Install tar."
  KEY=$(ask "Staging secret key (hidden)"); T=$(mktemp -d); trap 'rm -rf "$T"; rm -f "$PART"' EXIT
  HDR="$T/.h"; umask 077; printf 'apikey: %s\nAuthorization: Bearer %s\n' "$KEY" "$KEY" > "$HDR"   # headers come from a private file, so the key never appears in the process list
  for B in $(curl -fsS -H "@$HDR" "https://$REF.supabase.co/storage/v1/bucket" | tr ',' '\n' | sed -n 's/.*"name":"\([^"]*\)".*/\1/p'); do
    mkdir -p "$T/$B"
    # list one level of folders recursively
    walk() { local p="$1"; curl -fsS -X POST -H "@$HDR" -H 'Content-Type: application/json' -d "{\"prefix\":\"$p\",\"limit\":1000}" "https://$REF.supabase.co/storage/v1/object/list/$B" | tr '{' '\n' | grep '"name"' | while read -r l; do n=$(echo "$l" | sed -n 's/.*"name":"\([^"]*\)".*/\1/p'); if echo "$l" | grep -q '"id":null'; then walk "$p$n/"; else mkdir -p "$T/$B/$(dirname "$p$n")"; curl -fsS -H "@$HDR" "https://$REF.supabase.co/storage/v1/object/$B/$p$n" -o "$T/$B/$p$n"; fi; done; }
    walk ""
  done
  tar -C "$T" -cf - . | openssl enc -aes-256-cbc -pbkdf2 -iter 200000 -salt -pass env:BACKUP_PASSPHRASE -out "$DIR/sb-staging-files-$STAMP.tar.enc"
  chmod 600 "$DIR/sb-staging-files-$STAMP.tar.enc"; (cd "$DIR" && sha256sum "sb-staging-files-$STAMP.tar.enc" > "sb-staging-files-$STAMP.tar.enc.sha256"); echo "Files backup written."
fi
# Retention: keep the newest $KEEP of each kind
for pat in 'sb-staging-2*.sql.enc' 'sb-staging-files-*.tar.enc'; do ls -1t "$DIR"/$pat 2>/dev/null | tail -n +$((KEEP+1)) | while read -r f; do rm -f "$f" "$f.sha256"; done; done
echo "Done. Verify with: bash backend/tools/backup-interactive.sh --verify \"$OUT\""
