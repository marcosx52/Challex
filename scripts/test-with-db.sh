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
# Test files share challex_test. Run in parallel, their cleanups (which disable
# the ledger triggers, an ACCESS EXCLUSIVE lock) deadlocked other files, and
# some files delete fixtures that match another file's names. One file at a
# time keeps each file's setup and cleanup isolated. A clone per file was
# tried and is slower on a spinning disk (cloning ~27 databases).
# --test-force-exit: a file whose `after` throws before pool.end() no longer
# leaves the whole suite hanging.
exec node --test --test-concurrency=1 --test-force-exit "$SCRIPT_DIR/../test"/*.test.mjs
