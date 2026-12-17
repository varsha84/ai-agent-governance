#!/usr/bin/env bash
# Throwaway local Postgres for API and e2e tests (architecture.md, "Databases for tests").
#   scripts/db-test.sh start   -> starts Postgres on port 54329, applies migrations, prints env lines
#   scripts/db-test.sh stop    -> stops it and deletes the data directory
# If TEST_DATABASE_ADMIN_URL is set (e.g. a CI service container), it applies migrations there instead.
# Never point this at the deployed Supabase project.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
PORT="${DB_TEST_PORT:-54329}"
DATA_DIR="${DB_TEST_DIR:-${TMPDIR:-/tmp}/trappetarn-pgdata}"
APP_PASSWORD="app-test-password"

pg_bin() {
  if command -v pg_ctl >/dev/null 2>&1; then dirname "$(command -v pg_ctl)"; return; fi
  for d in /usr/lib/postgresql/*/bin /opt/homebrew/opt/postgresql@*/bin /usr/local/opt/postgresql@*/bin; do
    if [ -x "$d/pg_ctl" ]; then echo "$d"; return; fi
  done
  echo "No local Postgres found. Install Postgres 16, or set TEST_DATABASE_ADMIN_URL." >&2
  exit 1
}

# Postgres refuses to run as root; in root containers, run the server as the postgres user.
as_pg() {
  if [ "$(id -u)" = "0" ] && id postgres >/dev/null 2>&1; then runuser -u postgres -- "$@"; else "$@"; fi
}

apply_migrations() {
  local admin_url="$1"
  PGOPTIONS="-c client_min_messages=warning" psql "$admin_url" -v ON_ERROR_STOP=1 -q -c "drop schema public cascade; create schema public;"
  for f in "$ROOT"/supabase/migrations/*.sql; do
    psql "$admin_url" -v ON_ERROR_STOP=1 -q -f "$f"
  done
  psql "$admin_url" -v ON_ERROR_STOP=1 -q -c "alter role trappetarn_app with login password '$APP_PASSWORD';"
}

case "${1:-start}" in
  start)
    if [ -n "${TEST_DATABASE_ADMIN_URL:-}" ]; then
      ADMIN_URL="$TEST_DATABASE_ADMIN_URL"
      HOSTPART="${ADMIN_URL#*@}"
    else
      BIN="$(pg_bin)"
      if [ ! -d "$DATA_DIR" ]; then
        mkdir -p "$DATA_DIR"
        if [ "$(id -u)" = "0" ]; then chown postgres "$DATA_DIR"; fi
        as_pg "$BIN/initdb" -D "$DATA_DIR" -U postgres --auth=trust -E UTF8 >/dev/null
      fi
      if ! as_pg "$BIN/pg_ctl" -D "$DATA_DIR" status >/dev/null 2>&1; then
        as_pg "$BIN/pg_ctl" -D "$DATA_DIR" -o "-p $PORT -k /tmp -c listen_addresses=localhost" -l "$DATA_DIR/log" -w start >/dev/null
      fi
      ADMIN_URL="postgres://postgres@localhost:$PORT/postgres"
      HOSTPART="localhost:$PORT/postgres"
    fi
    apply_migrations "$ADMIN_URL"
    echo "DATABASE_MIGRATION_URL=$ADMIN_URL"
    echo "DATABASE_URL=postgres://trappetarn_app:$APP_PASSWORD@$HOSTPART"
    ;;
  stop)
    BIN="$(pg_bin)"
    as_pg "$BIN/pg_ctl" -D "$DATA_DIR" stop -m fast >/dev/null 2>&1 || true
    rm -rf "$DATA_DIR"
    ;;
  *)
    echo "usage: $0 start|stop" >&2; exit 2 ;;
esac
