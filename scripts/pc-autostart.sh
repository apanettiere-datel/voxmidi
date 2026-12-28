#!/usr/bin/env bash
# Check (and with --apply, set up) everything VoxMIDI needs to come back by
# itself after the home PC reboots or Windows installs an update:
#   1. WSL runs systemd, so services start when WSL starts
#   2. Docker starts with WSL; the containers then come back by themselves
#      (docker-compose.workstation.yml has restart: unless-stopped)
#   3. cloudflared (the tunnel) runs as a service
#   4. ACE-Step and Demucs on the GPU run as services (templates provided)
# Windows also has to start WSL at boot: run scripts/windows/start-wsl-at-boot.ps1
# once in an admin PowerShell.
#
#   bash scripts/pc-autostart.sh            # report only, changes nothing
#   bash scripts/pc-autostart.sh --apply    # make the changes (asks for sudo)
set -uo pipefail
APPLY=false; [ "${1:-}" = "--apply" ] && APPLY=true
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
ok()   { echo "  OK    $*"; }
todo() { echo "  TODO  $*"; }
run()  { if $APPLY; then echo "  doing: $*"; eval "$@"; else echo "  would run: $*"; fi; }

echo "== 1. systemd in WSL"
if grep -qsE '^\s*systemd\s*=\s*true' /etc/wsl.conf; then
  ok "/etc/wsl.conf has systemd=true"
else
  todo "turn on systemd for this WSL distro"
  run "printf '[boot]\nsystemd=true\n' | sudo tee -a /etc/wsl.conf >/dev/null"
  echo "        then, in Windows: wsl --shutdown, and open WSL again"
fi
has_systemd=false; [ "$(ps -p 1 -o comm= 2>/dev/null)" = "systemd" ] && has_systemd=true

echo "== 2. Docker"
if command -v docker >/dev/null && docker info >/dev/null 2>&1 && docker info 2>/dev/null | grep -qi "Docker Desktop"; then
  todo "Docker Desktop: in its Settings, General, tick 'Start Docker Desktop when you sign in to your computer'"
elif $has_systemd && systemctl list-unit-files docker.service >/dev/null 2>&1; then
  if systemctl is-enabled docker >/dev/null 2>&1; then ok "docker service starts at boot"; else todo "start Docker at boot"; run "sudo systemctl enable --now docker"; fi
else
  todo "couldn't tell how Docker runs here; make sure it starts when WSL starts"
fi
for c in $(cd "$ROOT" && docker compose -f docker-compose.workstation.yml ps -q 2>/dev/null); do
  p=$(docker inspect -f '{{.HostConfig.RestartPolicy.Name}}' "$c" 2>/dev/null)
  [ "$p" = "unless-stopped" ] || [ "$p" = "always" ] && ok "container $(docker inspect -f '{{.Name}}' "$c") restarts by itself" || todo "container $c has restart policy '$p'"
done

echo "== 3. The Cloudflare tunnel"
if $has_systemd && systemctl is-enabled cloudflared >/dev/null 2>&1; then
  ok "cloudflared service starts at boot"
elif command -v cloudflared >/dev/null; then
  todo "cloudflared isn't a service yet. For a tunnel made in the Zero Trust dashboard, copy its install command there (Networks, Tunnels, your tunnel, Configure): it is 'sudo cloudflared service install <token>'. For a tunnel set up with ~/.cloudflared/config.yml:"
  run "sudo mkdir -p /etc/cloudflared && sudo cp ~/.cloudflared/config.yml ~/.cloudflared/*.json /etc/cloudflared/ && sudo cloudflared service install"
else
  todo "cloudflared isn't installed in this WSL distro (it may run on Windows instead: then 'cloudflared service install' there)"
fi

echo "== 4. ACE-Step and Demucs on the GPU"
for svc in voxmidi-acestep voxmidi-demucs; do
  if $has_systemd && systemctl is-enabled "$svc" >/dev/null 2>&1; then
    ok "$svc starts at boot"
  else
    todo "$svc: copy scripts/systemd/$svc.service to /etc/systemd/system/, set its start command and folder, then 'sudo systemctl enable --now $svc'"
  fi
done

echo "== 5. Restart a stuck container"
if $has_systemd && systemctl is-enabled voxmidi-autoheal.timer >/dev/null 2>&1; then
  ok "voxmidi-autoheal.timer restarts an unhealthy container"
else
  todo "the restart timer isn't on yet (Docker only restarts a container that exits, not one that hangs)"
  run "sed \"s#CHANGE_ME_REPO#$ROOT#\" $ROOT/scripts/systemd/voxmidi-autoheal.service | sudo tee /etc/systemd/system/voxmidi-autoheal.service >/dev/null && sudo cp $ROOT/scripts/systemd/voxmidi-autoheal.timer /etc/systemd/system/ && sudo systemctl daemon-reload && sudo systemctl enable --now voxmidi-autoheal.timer"
fi

echo "== 6. Windows"
echo "  TODO  once, in an admin PowerShell: scripts\\windows\\start-wsl-at-boot.ps1 (starts WSL at boot and keeps it running)"
echo "  TODO  keep the PC from sleeping when plugged in, in PowerShell: scripts\\windows\\keep-awake.ps1 -Apply (without -Apply it only shows the settings)"
echo
$APPLY || echo "Nothing was changed. Run with --apply to make the changes marked 'would run'."
