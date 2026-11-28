#!/usr/bin/env bash
set -euo pipefail
APP_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
ENV_FILE="${XDG_CONFIG_HOME:-$HOME/.config}/challex/api.local.env"
if [[ ! -f "$ENV_FILE" ]]; then
  printf 'Missing private API config %s; run npm run db:start first.\n' "$ENV_FILE" >&2
  exit 1
fi
exec node --watch --env-file="$ENV_FILE" "$APP_ROOT/server/index.mjs"
