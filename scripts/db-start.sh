#!/usr/bin/env bash
set -euo pipefail

APP_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
DATA_HOME="${CHALLEX_PG_HOME:-${XDG_DATA_HOME:-$HOME/.local/share}/challex/postgresql}"
PGDATA="$DATA_HOME/data"
SOCKET_DIR="$DATA_HOME/socket"
LOG_FILE="$DATA_HOME/postgresql.log"
PORT=5433
DB_NAME=challex_dev
DB_ROLE=challex_app
ENV_FILE="${XDG_CONFIG_HOME:-$HOME/.config}/challex/api.local.env"
PG_BINDIR="$(pg_config --bindir)"

mkdir -p "$DATA_HOME" "$SOCKET_DIR" "$(dirname "$ENV_FILE")"
chmod 700 "$(dirname "$ENV_FILE")"
chmod 700 "$DATA_HOME" "$SOCKET_DIR"

if [[ -f "$ENV_FILE" ]]; then
  # This generated private user config contains only local development settings.
  # shellcheck disable=SC1090
  source "$ENV_FILE"
else
  CHALLEX_DB_PASSWORD="$(python3 -c 'import secrets; print(secrets.token_urlsafe(36))')"
  {
    printf 'CHALLEX_DB_PASSWORD=%s\n' "$CHALLEX_DB_PASSWORD"
    printf 'DATABASE_URL=postgresql://%s:%s@127.0.0.1:%s/%s\n' "$DB_ROLE" "$CHALLEX_DB_PASSWORD" "$PORT" "$DB_NAME"
  } > "$ENV_FILE"
  chmod 600 "$ENV_FILE"
fi

if [[ ! -f "$PGDATA/PG_VERSION" ]]; then
  "$PG_BINDIR/initdb" -D "$PGDATA" --username="$(id -un)" --auth-local=peer --auth-host=scram-sha-256 --no-instructions
fi

if ! "$PG_BINDIR/pg_ctl" -D "$PGDATA" status >/dev/null 2>&1; then
  "$PG_BINDIR/pg_ctl" -D "$PGDATA" -l "$LOG_FILE" -o "-h 127.0.0.1 -p $PORT -k $SOCKET_DIR" -w start
fi

ADMIN_USER="$(id -un)"
PSQL=("$PG_BINDIR/psql" -X -v ON_ERROR_STOP=1 -h "$SOCKET_DIR" -p "$PORT" -U "$ADMIN_USER" -d postgres)
if "${PSQL[@]}" -Atqc "SELECT 1 FROM pg_roles WHERE rolname = '$DB_ROLE'" | grep -q '^1$'; then
  "${PSQL[@]}" -c "ALTER ROLE $DB_ROLE LOGIN PASSWORD '$CHALLEX_DB_PASSWORD'" >/dev/null
else
  "${PSQL[@]}" -c "CREATE ROLE $DB_ROLE LOGIN PASSWORD '$CHALLEX_DB_PASSWORD'" >/dev/null
fi
if ! "${PSQL[@]}" -Atqc "SELECT 1 FROM pg_database WHERE datname = '$DB_NAME'" | grep -q '^1$'; then
  "$PG_BINDIR/createdb" -h "$SOCKET_DIR" -p "$PORT" -U "$ADMIN_USER" -O "$DB_ROLE" "$DB_NAME"
fi

printf 'Local PostgreSQL ready: 127.0.0.1:%s/%s (role %s)\n' "$PORT" "$DB_NAME" "$DB_ROLE"
printf 'Server connection settings stored in private user config: %s\n' "$ENV_FILE"
