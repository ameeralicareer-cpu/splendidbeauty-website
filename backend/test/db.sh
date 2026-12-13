#!/usr/bin/env bash
# Runs the database tests against a disposable PostgreSQL.
# With PGHOST already set (CI service container) it uses that server; otherwise it starts a temporary one.
set -euo pipefail
cd "$(dirname "$0")/.."
if [ -z "${PGHOST:-}" ]; then
  BIN=${PG_BIN:-$(ls -d /usr/lib/postgresql/*/bin | sort -V | tail -1)}
  DIR=$(mktemp -d)
  run() { if [ "$(id -u)" = 0 ]; then su postgres -c "$*"; else bash -c "$*"; fi; }
  if [ "$(id -u)" = 0 ]; then chown postgres "$DIR"; fi
  trap 'run "$BIN/pg_ctl -D $DIR/data -m immediate stop" >/dev/null 2>&1 || true; rm -rf "$DIR"' EXIT
  run "$BIN/initdb -D $DIR/data -U postgres -A trust" >/dev/null
  run "$BIN/pg_ctl -D $DIR/data -l $DIR/log -o '-k $DIR -p 55432 -c listen_addresses=' -w start" >/dev/null
  export PGHOST=$DIR PGPORT=55432 PGUSER=postgres
fi
if [ -n "${E2E:-}" ]; then node test/e2e/admin.e2e.mjs && node test/e2e/audit.e2e.mjs && node test/e2e/shop.e2e.mjs && node test/e2e/business.e2e.mjs; else node --test --test-concurrency=1 ${DBTEST:-test/db/*.test.mjs}; fi
