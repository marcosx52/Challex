#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ENV_FILE="${XDG_CONFIG_HOME:-$HOME/.config}/challex/api.local.env"
if [[ ! -f "$ENV_FILE" ]]; then
  printf 'Missing private config %s; run npm run db:start first.\n' "$ENV_FILE" >&2
  exit 1
fi
# shellcheck disable=SC1090
source "$ENV_FILE"
export TEST_DATABASE_URL="${TEST_DATABASE_URL:-}"
export DATABASE_URL="$TEST_DATABASE_URL"
bash "$SCRIPT_DIR/db-test-prepare.sh"
bash "$SCRIPT_DIR/db-test-migrate.sh"
exec node --test "$SCRIPT_DIR/../test"/*.test.mjs
