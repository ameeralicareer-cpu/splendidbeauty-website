#!/usr/bin/env bash
# Encrypted logical backup of the database (schema + data). Run by the owner on a trusted computer.
#   SB_DB_URL        database connection string (secret: keep in your shell, never in chat or in git)
#   BACKUP_PASSPHRASE passphrase used to encrypt the file (store it in your password manager)
#   BACKUP_DIR       where to write (default ~/splendid-backups); refused if inside a git repository
set -euo pipefail
. "$(dirname "$0")/lib-backup.sh"
: "${SB_DB_URL:?set SB_DB_URL}" "${BACKUP_PASSPHRASE:?set BACKUP_PASSPHRASE}"
DIR=${BACKUP_DIR:-$HOME/splendid-backups}
mkdir -p "$DIR"; chmod 700 "$DIR"
if git -C "$DIR" rev-parse --is-inside-work-tree >/dev/null 2>&1; then echo "Refusing: $DIR is inside a git repository." >&2; exit 1; fi
OUT="$DIR/sb-$(date -u +%Y%m%dT%H%M%SZ).sql.enc"; PART="$OUT.partial"; trap 'rm -f "$PART"' EXIT
# Application schemas plus the sign-in records they depend on (see lib-backup.sh). Written to a partial file and kept only if complete.
sb_dump pg_dump "$SB_DB_URL" | openssl enc -aes-256-cbc -pbkdf2 -iter 200000 -salt -pass env:BACKUP_PASSPHRASE -out "$PART"
openssl enc -d -aes-256-cbc -pbkdf2 -iter 200000 -pass env:BACKUP_PASSPHRASE -in "$PART" | sb_complete || { echo "Backup incomplete: kept nothing." >&2; exit 1; }
mv "$PART" "$OUT"; chmod 600 "$OUT"
sha256sum "$OUT" > "$OUT.sha256"
echo "Wrote $OUT"
