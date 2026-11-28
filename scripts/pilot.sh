#!/usr/bin/env bash
# Starts the app so real people can play it.
#
# A pilot needs three things that are easy to forget: the database up, the API
# reachable from the LAN (it binds to localhost by default, which a phone on the
# same Wi-Fi cannot see), and the web app served on that same LAN so a phone can
# open it without installing anything.
#
# It also needs the database to *stay* up. This machine is a laptop and it
# suspends, and when it does the database dies silently — the API then cannot
# connect and every screen in the app shows its honest empty state, which looks
# exactly like a bug in the app. So this script watches the database and brings
# it back, and says so when it does.
#
# Usage: npm run pilot
# Then open the printed URL from a phone on the same network.
set -euo pipefail

APP_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
ENV_FILE="${XDG_CONFIG_HOME:-$HOME/.config}/challex/api.local.env"

if [[ ! -f "$ENV_FILE" ]]; then
  printf 'Missing private API config %s; run npm run db:start first.\n' "$ENV_FILE" >&2
  exit 1
fi

# The API has to be reachable from the LAN, not just from this machine.
export API_HOST="${API_HOST:-0.0.0.0}"
export API_PORT="${API_PORT:-3001}"

# Here, and only here, the app's own server on 8081 is the one proxying to the
# API. Telling the API to trust `X-Forwarded-For` is what lets the auth limiter
# tell one person from another: without it every phone looks like `127.0.0.1` and
# the pilot shares a single budget of twenty login attempts. It is not set
# unconditionally anywhere, because the API listens on 0.0.0.0 here and anyone on
# the network could otherwise write that header themselves.
export TRUST_PROXY="${TRUST_PROXY:-1}"

LAN_IP="$(hostname -I 2>/dev/null | awk '{print $1}')"
if [[ -z "$LAN_IP" ]]; then
  LAN_IP="this machine's IP"
fi

# --- The watchdog -----------------------------------------------------------
#
# Checks the database and restarts it when it has gone. Runs in the background
# and writes to the pilot log, so a death is visible rather than silent.
DB_LOG="${CHALLEX_PILOT_LOG:-/tmp/challex-pilot.log}"
DB_READY_COMMAND=(pg_isready -h 127.0.0.1 -p 5433)

watch_database() {
  while true; do
    if ! "${DB_READY_COMMAND[@]}" >/dev/null 2>&1; then
      {
        printf '%s — the database was down; restarting it\n' "$(date -Is)"
        npm --prefix "$APP_ROOT" run db:start 2>&1 || true
      } >>"$DB_LOG" 2>&1
      sleep 5
    fi
    sleep 20
  done
}

cat <<EOF

  CHALLEX — piloto

  API:        http://${LAN_IP}:${API_PORT}/api/health
  App:        se abre desde el teléfono con la URL que Expo imprime abajo
              (buscá la línea que dice "On your network" o el QR)

  Cuentas de demostración (contraseña: test-only-password-2026):

    Ana Ferrero     demo-seed-ana@demo.challex
    Bruno Salas     demo-seed-bruno@demo.challex
    Ciro Paz        demo-seed-ciro@demo.challex
    Dora Iriarte    demo-seed-dora@demo.challex
    Elena Vázquez   demo-seed-elena@demo.challex
    Fabio Núñez     demo-seed-fabio@demo.challex

  Para reconstruir el mundo de demostración:
    node scripts/seed-demo.mjs

  Si la máquina se duerme, la base se cae: este script la levanta sola.
  Un watchdog lo revisa cada 20 s y lo anota en $DB_LOG.

  Ctrl-C para apagar.

EOF

# Start the watcher first, so it is already looking after the database when the
# app comes up.
watch_database &
WATCHER_PID=$!
trap 'kill "$WATCHER_PID" 2>/dev/null || true' EXIT

# --- The API ---------------------------------------------------------------
#
# It has to be started here, not just configured. Setting API_HOST without
# running anything leaves the pilot serving an app that cannot reach its own
# backend, which looks exactly like a broken app rather than a missing process.
#
# It is started in the background with watch mode so that a code change does not
# need the pilot to be restarted by hand.
( cd "$APP_ROOT" && exec node --watch --env-file="$ENV_FILE" server/index.mjs ) \
  >>"$DB_LOG" 2>&1 &
API_PID=$!
trap 'kill "$WATCHER_PID" "$API_PID" 2>/dev/null || true' EXIT

# Wait for the API before the app, so the first request the app makes is not a
# failed one — which is what a person sees as "failed to fetch".
for _ in $(seq 1 30); do
  if curl -fsS -m 2 "http://127.0.0.1:${API_PORT}/api/health" >/dev/null 2>&1; then
    break
  fi
  sleep 1
done

# --lan serves the app on the local network, which is what a phone needs. The
# tunnel would work from anywhere but is slower and needs an Expo account.
cd "$APP_ROOT"
exec npx expo start --lan --port 8081
