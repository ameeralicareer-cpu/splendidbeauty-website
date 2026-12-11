#!/usr/bin/env bash
# Encrypted logical backup of the database (schema + data). Run by the owner on a trusted computer.
#   SB_DB_URL        database connection string (secret: keep in your shell, never in chat or in git)
#   BACKUP_PASSPHRASE passphrase used to encrypt the file (store it in your password manager)
#   BACKUP_DIR       where to write (default ~/splendid-backups); refused if inside a git repository
set -euo pipefail
: "${SB_DB_URL:?set SB_DB_URL}" "${BACKUP_PASSPHRASE:?set BACKUP_PASSPHRASE}"
DIR=${BACKUP_DIR:-$HOME/splendid-backups}
mkdir -p "$DIR"; chmod 700 "$DIR"
if git -C "$DIR" rev-parse --is-inside-work-tree >/dev/null 2>&1; then echo "Refusing: $DIR is inside a git repository." >&2; exit 1; fi
OUT="$DIR/sb-$(date -u +%Y%m%dT%H%M%SZ).sql.enc"
# Application schemas only; Supabase-managed schemas (auth, storage, realtime...) are rebuilt by Supabase itself. Auth users are exported separately by the dashboard if needed.
pg_dump "$SB_DB_URL" --no-owner --no-privileges --schema=public --schema=app --format=plain \
  | openssl enc -aes-256-cbc -pbkdf2 -iter 200000 -salt -pass env:BACKUP_PASSPHRASE -out "$OUT"
chmod 600 "$OUT"
sha256sum "$OUT" > "$OUT.sha256"
echo "Wrote $OUT"
