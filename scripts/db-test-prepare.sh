#!/usr/bin/env bash
set -euo pipefail

ENV_FILE="${XDG_CONFIG_HOME:-$HOME/.config}/challex/api.local.env"
DATA_HOME="${CHALLEX_PG_HOME:-${XDG_DATA_HOME:-$HOME/.local/share}/challex/postgresql}"
SOCKET_DIR="$DATA_HOME/socket"
PORT=5433
DB_ROLE=challex_app
DB_NAME=challex_test
PG_BINDIR="$(pg_config --bindir)"

if [[ ! -f "$ENV_FILE" ]]; then
  printf 'Missing private config %s; run npm run db:start first.\n' "$ENV_FILE" >&2
  exit 1
fi
# shellcheck disable=SC1090
source "$ENV_FILE"

EXPECTED_TEST_URL="$(DATABASE_URL="$DATABASE_URL" node --input-type=module -e 'const url = new URL(process.env.DATABASE_URL); url.pathname = "/challex_test"; process.stdout.write(url.toString())')"
if [[ -n "${TEST_DATABASE_URL:-}" && "$TEST_DATABASE_URL" != "$EXPECTED_TEST_URL" ]]; then
  printf 'Existing TEST_DATABASE_URL does not point to this local challex_test database; refusing to overwrite it.\n' >&2
  exit 1
fi

ADMIN_USER="$(id -un)"
PSQL=("$PG_BINDIR/psql" -X -v ON_ERROR_STOP=1 -h "$SOCKET_DIR" -p "$PORT" -U "$ADMIN_USER" -d postgres)
if ! "${PSQL[@]}" -Atqc "SELECT 1 FROM pg_database WHERE datname = '$DB_NAME'" | grep -q '^1$'; then
  "$PG_BINDIR/createdb" -h "$SOCKET_DIR" -p "$PORT" -U "$ADMIN_USER" -O "$DB_ROLE" "$DB_NAME"
else
  OWNER="$("${PSQL[@]}" -Atqc "SELECT pg_get_userbyid(datdba) FROM pg_database WHERE datname = '$DB_NAME'")"
  if [[ "$OWNER" != "$DB_ROLE" ]]; then
    printf 'Existing challex_test database is not owned by %s; refusing to use it.\n' "$DB_ROLE" >&2
    exit 1
  fi
fi

if [[ -z "${TEST_DATABASE_URL:-}" ]]; then
  printf '\nTEST_DATABASE_URL=%s\n' "$EXPECTED_TEST_URL" >> "$ENV_FILE"
fi
chmod 600 "$ENV_FILE"

printf 'Isolated local test database ready: 127.0.0.1:%s/%s\n' "$PORT" "$DB_NAME"
