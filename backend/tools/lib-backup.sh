# Shared by backup.sh, backup-interactive.sh, restore-test.sh and restore-drill.sh (sourced, not run).
# A backup is ONE encrypted plain-SQL stream in two sections:
#   1. the application schemas (public, app), which hold foreign keys pointing at auth.users;
#   2. a marker line, then the minimum sign-in records those keys need: auth.users, auth.identities, auth.mfa_factors.
# The application section is taken first, so every user it refers to is also in the sign-in section taken moments later.
# Sessions, refresh tokens and one-time tokens are deliberately left out: after a recovery everyone signs in again.
# The sign-in section holds password hashes and authenticator secrets. It exists only inside the encrypted file and the
# temporary folder of a restore drill, which is deleted afterwards. Never print, log or email it.
SB_MARK='-- SB-SECTION: auth-data (users, identities, mfa_factors)'
SB_APP_ARGS=(--no-owner --no-privileges --schema=public --schema=app --format=plain)
SB_AUTH_ARGS=(--no-owner --no-privileges --table=auth.users --table=auth.identities --table=auth.mfa_factors --format=plain)

# sb_dump <pg_dump command and connection words...>   writes both sections to stdout; fails if either dump fails
sb_dump() { "$@" "${SB_APP_ARGS[@]}"; printf '\n%s\n' "$SB_MARK"; "$@" "${SB_AUTH_ARGS[@]}"; }

# sb_complete < decrypted-dump   succeeds only for a full two-section dump: both completion markers, the marker line and the users table
sb_complete() { awk -v mark="$SB_MARK" '/^-- PostgreSQL database dump complete/{c++} $0==mark{m=1} /^COPY auth\.users /{u=1} END{exit !(c==2 && m && u)}'; }

# sb_split <decrypted-dump> <application-out> <auth-out>
sb_split() { awk -v mark="$SB_MARK" -v a="$2" -v b="$3" 'BEGIN{o=a} $0==mark{o=b; next} o==a && $0=="CREATE SCHEMA public;"{next} {print > o}' "$1"; }

# sb_auth_counts < decrypted-dump   prints how many rows each sign-in table holds (counts only, never contents)
sb_auth_counts() { awk '/^COPY auth\.[a-z_]+ /{split($2,p,"."); t=p[2]; n=0; i=1; next} i && $0=="\\."{print "auth." t ": " n " rows"; i=0; next} i{n++}'; }

# Why a backup cannot be used, in plain words.
sb_incomplete_help() { echo "This file is not a complete two-section backup (an older backup without sign-in records, or an interrupted one). It cannot be restored with its foreign keys intact. Take a new backup. Older files are never changed." >&2; }
