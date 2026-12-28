#!/usr/bin/env bash
# Restarts any VoxMIDI container that Docker's health check marks unhealthy
# (the backend stopped answering /api/health, or nginx stopped answering).
# Docker on its own only restarts a container that exits, not one that hangs.
# Run every 2 minutes by scripts/systemd/voxmidi-autoheal.timer, or by hand:
#     bash scripts/restart-unhealthy.sh
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"
COMPOSE=(docker compose -f docker-compose.workstation.yml)

for id in $("${COMPOSE[@]}" ps -q 2>/dev/null); do
  state="$(docker inspect -f '{{if .State.Health}}{{.State.Health.Status}}{{end}}' "$id" 2>/dev/null || true)"
  if [ "$state" = "unhealthy" ]; then
    name="$(docker inspect -f '{{.Name}}' "$id" | sed 's#^/##')"
    echo "$(date -Is) restarting $name (unhealthy)"
    docker restart "$id" >/dev/null
  fi
done
