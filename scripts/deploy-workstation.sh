#!/usr/bin/env bash
# Deploy VoxMIDI on the home PC (ap-wsl) that sits behind the voxmidi
# Cloudflare tunnel. Run from the repo root after `git pull`:
#     bash scripts/deploy-workstation.sh
#
# It refuses to go live with DEV_MODE=true, because then anyone who opens the
# site uses your AI keys with no sign-in. Turn on Clerk (DEV_MODE=false plus the
# Clerk keys) or put Cloudflare Access in front of voxmidi.com first. If Access
# is already in front, pass --behind-access to skip the check.
#
# What it does:
#   1. Stops the backend and saves the database the old container held at
#      /data/voxmidi.db (older images kept it there, and a rebuild wipes it).
#   2. On the first run, creates backend/data/voxmidi-live.db from that copy
#      (or from the committed voxmidi.db if there was none). That file is the
#      live database from then on, and git never touches it.
#   3. Backs up the live database, builds the frontend, rebuilds and starts
#      nginx (127.0.0.1:8081) and the backend (127.0.0.1:3002).
#   4. Checks /api/health through nginx, which is what the tunnel points at.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"
COMPOSE=(docker compose -f docker-compose.workstation.yml)
DATA=backend/data
LIVE="$DATA/voxmidi-live.db"
BACKUPS="$DATA/backups"
TS="$(date +%Y%m%d-%H%M%S)"

if [ ! -f backend/.env ]; then
  echo "backend/.env is missing. Copy backend/.env.example to backend/.env and fill in your keys." >&2
  exit 1
fi
BEHIND_ACCESS=false
for a in "$@"; do [ "$a" = "--behind-access" ] && BEHIND_ACCESS=true; done
if grep -Eiq '^[[:space:]]*DEV_MODE[[:space:]]*=[[:space:]]*"?true' backend/.env && [ "$BEHIND_ACCESS" != true ]; then
  cat >&2 <<'MSG'
Stopped: backend/.env has DEV_MODE=true, so anyone who opens voxmidi.com could
use your AI keys with no sign-in. Either:
  - set DEV_MODE=false and fill CLERK_SECRET_KEY (and VITE_CLERK_PUBLISHABLE_KEY
    in frontend/.env), or
  - put Cloudflare Access in front of voxmidi.com, then run this again with
    --behind-access
MSG
  exit 1
fi
# With sign-in on, both halves need the Clerk key or every request fails
envval() { grep -E "^[[:space:]]*$2[[:space:]]*=" "$1" 2>/dev/null | tail -1 | cut -d= -f2- | tr -d ' "'"'"; }
if [ "$(envval backend/.env DEV_MODE | tr A-Z a-z)" != "true" ]; then
  if [ -z "$(envval backend/.env CLERK_PUBLISHABLE_KEY)" ] && [ -z "$(envval backend/.env CLERK_ISSUER)" ]; then
    echo "Stopped: sign-in is on (DEV_MODE is not true) but backend/.env has no CLERK_PUBLISHABLE_KEY, so nobody could sign in." >&2
    exit 1
  fi
  if [ -z "$(envval frontend/.env VITE_CLERK_PUBLISHABLE_KEY)" ]; then
    echo "Stopped: sign-in is on but frontend/.env has no VITE_CLERK_PUBLISHABLE_KEY, so the site would show no sign-in page." >&2
    exit 1
  fi
fi
mkdir -p "$BACKUPS"

echo "== 1. Saving the running container's database"
CID="$("${COMPOSE[@]}" ps -aq backend 2>/dev/null || true)"
OLD_COPY=""
if [ -n "$CID" ]; then
  "${COMPOSE[@]}" stop backend >/dev/null || true
  if docker cp "$CID:/data/voxmidi.db" "$BACKUPS/voxmidi-container-$TS.db" 2>/dev/null; then
    OLD_COPY="$BACKUPS/voxmidi-container-$TS.db"
    echo "   saved /data/voxmidi.db to $OLD_COPY"
  else
    echo "   no /data/voxmidi.db in the old container (fine on the new layout)"
  fi
else
  echo "   no backend container yet"
fi

echo "== 2. Live database"
if [ ! -f "$LIVE" ]; then
  if [ -n "$OLD_COPY" ]; then
    cp "$OLD_COPY" "$LIVE"; echo "   created $LIVE from the old container's database"
  else
    cp "$DATA/voxmidi.db" "$LIVE"; echo "   created $LIVE from the committed voxmidi.db"
  fi
else
  cp "$LIVE" "$BACKUPS/voxmidi-live-$TS.db"; echo "   backed up $LIVE"
fi

echo "== 3. Building the frontend"
(cd frontend && npm ci && npm run build)

echo "== 4. Rebuilding and starting nginx and the backend"
# Key for the Cloudflare Pages proxy: with it, nginx trusts the visitor address
# the proxy passes on, so request limits stay per visitor. Same value as
# PROXY_KEY in the Pages project.
mkdir -p nginx/keys
PAGES_KEY="$(envval backend/.env PAGES_PROXY_KEY)"
if [ -n "$PAGES_KEY" ]; then
  case "$PAGES_KEY" in *[!A-Za-z0-9_-]*) echo "Stopped: PAGES_PROXY_KEY may only use letters, digits, - and _." >&2; exit 1;; esac
  printf '"%s" 1;\n' "$PAGES_KEY" > nginx/keys/pages.map
  chmod 600 nginx/keys/pages.map
  echo "   Cloudflare Pages proxy key set"
else
  rm -f nginx/keys/pages.map
fi
"${COMPOSE[@]}" up -d --build
"${COMPOSE[@]}" restart nginx >/dev/null   # picks up a changed key

echo "== 5. Health check through nginx (the tunnel's target)"
for i in $(seq 1 30); do
  if out="$(curl -fsS http://127.0.0.1:8081/api/health 2>/dev/null)"; then
    echo "   $out"
    echo "Done. If the site still fails from outside, check that cloudflared is running and its"
    echo "tunnel points at http://localhost:8081 (see STATUS.md, Home PC)."
    exit 0
  fi
  sleep 2
done
echo "The backend did not answer on 127.0.0.1:8081. Logs: ${COMPOSE[*]} logs --tail 100 backend" >&2
exit 1
