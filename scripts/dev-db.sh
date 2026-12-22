#!/usr/bin/env bash
# Local throwaway Postgres for development and tests.
#
# Why this exists: tour checkout needs a real Postgres for migrations, the
# overbooking (concurrency) test and the Playwright end-to-end tests, and those
# must NEVER run against the production Neon database. This script runs a
# private Postgres cluster in ./.devdb (git-ignored) on a non-default port,
# plus a tiny WebSocket proxy so the Neon serverless driver can reach it.
#
#   scripts/dev-db.sh start    start Postgres + proxy, create the database
#   scripts/dev-db.sh stop     stop both
#   scripts/dev-db.sh reset    drop and recreate the database (keeps the cluster)
#   scripts/dev-db.sh env      print the env vars to use (DATABASE_URL etc.)
#
# Requires Homebrew Postgres (`brew install postgresql@17`) for initdb/pg_ctl.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
DATA="$ROOT/.devdb/pgdata"
LOG="$ROOT/.devdb/postgres.log"
PROXY_LOG="$ROOT/.devdb/ws-proxy.log"
PROXY_PID="$ROOT/.devdb/ws-proxy.pid"
PG_PORT="${DEV_PG_PORT:-54329}"
WS_PORT="${DEV_WS_PORT:-54330}"
DB_NAME="tnt_dev"
DB_USER="tnt"

print_env() {
  echo "DATABASE_URL=postgres://$DB_USER@localhost:$PG_PORT/$DB_NAME"
  echo "NEON_LOCAL_WS_PROXY=localhost:$WS_PORT/v1"
}

start() {
  mkdir -p "$ROOT/.devdb"
  if [ ! -d "$DATA" ]; then
    initdb -D "$DATA" -U "$DB_USER" --auth=trust --encoding=UTF8 >/dev/null
  fi
  if ! pg_ctl -D "$DATA" status >/dev/null 2>&1; then
    pg_ctl -D "$DATA" -l "$LOG" -o "-p $PG_PORT -c listen_addresses=localhost" -w start >/dev/null
  fi
  if ! psql -h localhost -p "$PG_PORT" -U "$DB_USER" -d postgres -Atc "select 1 from pg_database where datname='$DB_NAME'" | grep -q 1; then
    createdb -h localhost -p "$PG_PORT" -U "$DB_USER" "$DB_NAME"
  fi
  if [ -f "$PROXY_PID" ] && kill -0 "$(cat "$PROXY_PID")" 2>/dev/null; then
    :
  else
    DEV_WS_PORT="$WS_PORT" nohup node "$ROOT/scripts/dev-ws-proxy.mjs" >"$PROXY_LOG" 2>&1 &
    echo $! >"$PROXY_PID"
  fi
  echo "Local dev database is up."
  print_env
}

stop() {
  if [ -f "$PROXY_PID" ]; then
    kill "$(cat "$PROXY_PID")" 2>/dev/null || true
    rm -f "$PROXY_PID"
  fi
  if [ -d "$DATA" ] && pg_ctl -D "$DATA" status >/dev/null 2>&1; then
    pg_ctl -D "$DATA" -m fast -w stop >/dev/null
  fi
  echo "Local dev database stopped."
}

reset() {
  start >/dev/null
  dropdb -h localhost -p "$PG_PORT" -U "$DB_USER" --if-exists --force "$DB_NAME"
  createdb -h localhost -p "$PG_PORT" -U "$DB_USER" "$DB_NAME"
  echo "Database $DB_NAME recreated (empty). Run: npm run devdb:migrate"
}

case "${1:-}" in
  start) start ;;
  stop) stop ;;
  reset) reset ;;
  env) print_env ;;
  *) echo "usage: $0 start|stop|reset|env" >&2; exit 1 ;;
esac
