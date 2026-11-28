#!/usr/bin/env bash
set -euo pipefail
DATA_HOME="${CHALLEX_PG_HOME:-${XDG_DATA_HOME:-$HOME/.local/share}/challex/postgresql}"
PGDATA="$DATA_HOME/data"
PG_BINDIR="$(pg_config --bindir)"
if "$PG_BINDIR/pg_ctl" -D "$PGDATA" status >/dev/null 2>&1; then
  "$PG_BINDIR/pg_ctl" -D "$PGDATA" -m fast -w stop
else
  printf 'CHALLEX local PostgreSQL is not running.\n'
fi
