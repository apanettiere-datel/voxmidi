# VoxMIDI — Status v0.2.0

## What's working

### Auth (Clerk)
- **Dev mode** (`DEV_MODE=true`, no `VITE_CLERK_PUBLISHABLE_KEY`): app loads with no auth, all APIs use a `dev` user
- **Prod mode**: Clerk gates all routes; users sign in at `/sign-in`; sidebar shows avatar + usage badge
- JWT verified via Clerk JWKS endpoint (cached 1 hour)
- New users auto-created in SQLite on first sign-in

### Backend APIs
| Endpoint | Status | Notes |
|---|---|---|
| `POST /api/generate` | **Real** | text/voice modes; tracks usage |
| `POST /api/source` | **Real** | yt-dlp + Replicate Demucs (~$0.02/run) |
| `POST /api/transform` | **Real** | mock MIDI-LLM |
| `POST /api/transcribe` | **Real** | basic-pitch ONNX, CPU-only |
| `GET /api/usage` | **Real** | monthly count/limit/reset |
| `GET /api/library` | **Real** | SQLite, per-user |
| `GET /api/presets` | **Real** | 9 genre presets |
| `GET /api/download/{job_id}/{file}` | **Real** | serves MIDI files |

### MIDI Generation
- **Provider**: `MIDI_GEN_PROVIDER=mock` (no text-to-MIDI model on Replicate as of 2026-04)
- Genre-aware mock: EDM, Trap, Lo-fi, Synthwave, Jazz, Ambient, Pop/Rock
- Structure-aware: intro → build → drop sections per genre
- Sets correct GM program numbers and channel 9 for drums

### Stem Separation
- **Provider**: `SEPARATOR_PROVIDER=api` (Replicate Demucs)
- Falls back to mock when provider=mock (for local dev)
- YouTube download via yt-dlp (from venv), no system PATH dependency

### Frontend
- Clerk auth with `SignedIn`/`SignedOut` guards — dev mode bypasses entirely
- Library page pulls from server (`/api/library`) instead of localStorage
- Settings shows account info (Clerk), usage stats (/api/usage), export preferences
- Usage badge in sidebar: "X/50" updates on each page load
- Builds clean: `✓ 2054 modules` zero errors

### Database
- SQLite at `backend/data/voxmidi.db`
- `User`: id (Clerk sub), email, name, usage_count, usage_limit (50), usage_reset_month
- `Generation`: per-request record with mode, genre, tempo, key, cost, duration
- Monthly usage auto-resets when month changes

---

## Environment variables

### `backend/.env`
```
TRANSCRIBER_PROVIDER=local          # basic-pitch ONNX on CPU
SEPARATOR_PROVIDER=api              # Replicate Demucs ($0.02/run)
MIDI_GEN_PROVIDER=mock              # no MIDI-LLM on Replicate yet
REPLICATE_API_TOKEN=r8_...          # your Replicate token
VLLM_URL=http://localhost:8000      # for future MIDI-LLM self-hosting
CLERK_SECRET_KEY=sk_live_...        # from Clerk dashboard → API Keys
DEV_MODE=true                       # set false in production
DRUMS_PROVIDER=auto                 # AI drums: fal when FAL_KEY is set, else a free local preview (mock)
FAL_DRUMS_MODEL=fal-ai/stable-audio-25/audio-to-audio  # model used for AI drums (about $0.20 per render)
```

### `frontend/.env`
```
VITE_CLERK_PUBLISHABLE_KEY=pk_live_...  # from Clerk dashboard → API Keys
```
Leave blank for dev mode (no auth required).

---

## Home PC (current host)

VoxMIDI runs on the home PC (ap-wsl) behind the voxmidi Cloudflare tunnel,
with `docker-compose.workstation.yml`:

- nginx on `127.0.0.1:8081` serves `frontend/dist` and proxies `/api` to the backend
- backend on `127.0.0.1:3002`, data in `backend/data` (live database: `backend/data/voxmidi-live.db`, not in git)
- ACE-Step and Demucs run on the host and are reached from the backend at `172.28.0.1`
- the tunnel (cloudflared) points at `http://localhost:8081`

Deploy after `git pull`:
```bash
bash scripts/deploy-workstation.sh
```
It saves the old container's database first, backs up the live one, builds the
frontend, rebuilds the containers and checks `/api/health`.

Env files: copy `backend/.env.example` to `backend/.env` and `frontend/.env.example`
to `frontend/.env`, then fill in the keys you want live.

Tests: `cd backend && ./run_tests.sh`, `cd frontend && npm test`, and the browser flows with `cd frontend && npx playwright install chromium && npm run e2e` (desktop, iPhone and Android sizes, stand-ins for every paid AI service).

The Lightsail workflow (`.github/workflows/deploy.yml`) is kept but only runs by hand.

### Going live on the home PC

Two ways to keep strangers from spending your AI credits. Pick one before
voxmidi.com points at the PC.

1. **Private, just you (fastest):** Cloudflare Access in front of voxmidi.com,
   allowing only your email. The app can stay in `DEV_MODE=true` behind it.
   Deploy with `--behind-access`.
2. **Public with sign-in:** a Clerk production instance (`pk_live_` and
   `sk_live_` keys), `DEV_MODE=false`. Clerk's dashboard lists DNS records to
   add for voxmidi.com (on its Domains page), and social logins need your own
   OAuth app for each provider. A Clerk development key (`pk_test_`) also works
   for a first try, with Clerk's development banner and shared Google login.

Steps:

```bash
# 1. on your computer: merge the branch (main is an ancestor, so no conflicts)
git checkout main && git pull
git merge --ff-only origin/fix/get-working
git push origin main

# 2. on the home PC
cd ~/code/voxmidi && git checkout main && git pull
cp -n backend/.env.example backend/.env      # then fill in your keys
cp -n frontend/.env.example frontend/.env    # Clerk publishable key, if using Clerk
bash scripts/deploy-workstation.sh --behind-access   # option 1
# or: bash scripts/deploy-workstation.sh             # option 2, refuses without the Clerk keys

# 3. check every key for free (add --spend for one tiny request to each Claude model)
docker compose -f docker-compose.workstation.yml exec backend python check_services.py

# 4. try it on the PC before the world sees it
open http://127.0.0.1:8081
```

5. **Cloudflare Access (option 1):** Zero Trust, Access, Applications, add a
   self-hosted application for `voxmidi.com` (and `www`), with a policy that
   allows only your email. Do this before step 6 so the site is never open.
6. **Point voxmidi.com at the tunnel:** in Zero Trust, Networks, Tunnels, open
   the voxmidi tunnel and add a public hostname `voxmidi.com` with service
   `http://localhost:8081`. If voxmidi.com still has an A record for the old
   Lightsail server, delete it in DNS first, since Cloudflare can't add the
   tunnel's CNAME next to it. (Locally managed tunnel instead: add the hostname
   to `~/.cloudflared/config.yml` and run
   `cloudflared tunnel route dns voxmidi voxmidi.com`.)
7. **Check from your phone on cellular:** voxmidi.com should show the Access
   login (option 1) or the Clerk sign-in (option 2), then the app.
8. **Rollback:** put the old A record back. Keep the Lightsail server until
   the PC has run well for a while, then stop it so it stops billing.

### Front end on Cloudflare Pages (optional)

With this, voxmidi.com loads from Cloudflare even while the PC is off or
asleep, and the app shows a notice that the studio computer is offline instead
of a Cloudflare error page. Only `/api` goes through the tunnel, passed on by
the Pages Function in `frontend/functions/api/[[path]].js`. It needs sign-in
through Clerk (option 2): with Access in front (option 1), keep the
tunnel-only setup above.

1. **Tunnel hostname for the API:** on the voxmidi tunnel, add the public
   hostname `api.voxmidi.com` with service `http://localhost:8081`.
2. **Proxy key:** make a secret with `openssl rand -hex 32`. Put it in
   `backend/.env` on the PC as `PAGES_PROXY_KEY=...`, then run
   `bash scripts/deploy-workstation.sh` again. Without it, nginx counts every
   visitor as one, so request limits would hit everyone at once.
3. **Pages project:** Workers & Pages, Create, Pages, Connect to Git, pick
   the voxmidi repo. Production branch `main`, root directory `frontend`,
   build command `npm run build`, output directory `dist`.
4. **Pages settings, Variables and secrets:** `VITE_CLERK_PUBLISHABLE_KEY`
   (your Clerk publishable key), `API_ORIGIN` = `https://api.voxmidi.com`,
   and `PROXY_KEY` (as a secret) = the value from step 2. Then deploy again.
5. **Try the pages.dev address** Cloudflare gives the project, then move
   voxmidi.com over: take the `voxmidi.com` public hostname off the tunnel,
   and add `voxmidi.com` (and `www`) under the Pages project's Custom domains.
6. **Check:** turn the backend off (`docker compose -f docker-compose.workstation.yml stop backend`)
   and the site should still open with the offline notice.

Limits on the free plan: 100,000 `/api` requests a day through the Pages
Function, and 100 MB per upload (the same as through the tunnel).

### Keeping it running

- **After a reboot:** `bash scripts/pc-autostart.sh` reports what still needs
  setting up for the PC to bring VoxMIDI back by itself (systemd in WSL, Docker,
  the tunnel as a service, ACE-Step and Demucs as services from
  `scripts/systemd/`), and `--apply` makes the changes. On Windows, run
  `scripts\windows\start-wsl-at-boot.ps1` once in an admin PowerShell.
- **A stuck container:** Docker's health checks mark the backend or nginx
  unhealthy when it stops answering, and `scripts/restart-unhealthy.sh`
  restarts it. `pc-autostart.sh --apply` installs a timer that runs it every
  2 minutes (`scripts/systemd/voxmidi-autoheal.*`).
- **Sleep:** a sleeping PC takes the site down. In PowerShell,
  `scripts\windows\keep-awake.ps1` shows the settings and `-Apply` turns
  sleep and hibernate off while it's plugged in.
- **Tunnel down email:** in the Cloudflare dashboard, Notifications, Add,
  pick the tunnel health alert and your email. It's free and fires when the
  tunnel loses its connection to the PC.
- **Backups:** every night at `BACKUP_HOUR_UTC` the database is copied to
  `backend/data/backups` (and to R2 when the `BACKUP_S3_*` keys are set).
  By hand: `docker compose -f docker-compose.workstation.yml exec backend python maintenance.py backup`.
  To restore: `... python maintenance.py restore <file>` prints the steps.
- **Alerts:** set `HEARTBEAT_URL` (healthchecks.io) to hear when the PC goes
  quiet, the disk fills up or a backup is missed, and `SENTRY_DSN` for errors.
  For an outside check of the site itself, point a free UptimeRobot monitor at
  `https://voxmidi.com/api/health/deep`; with Cloudflare Access on, add a
  Bypass policy for the path `/api/health*` so the monitor can reach it.
- **Spend:** `PAID_AI_ENABLED=false` turns every paid AI feature off at once.
  Daily caps are `DAILY_AI_UNITS_PER_USER` and `DAILY_AI_UNITS_TOTAL`.

`backend/data/voxmidi.db` is still in git only because older setups mounted
it as the live database. Once the PC runs on `backend/data/voxmidi-live.db`
(the deploy script sets that up), it can be removed from git.

## Deploy to Hetzner (old)

### One-time server setup
```bash
# On fresh Ubuntu 22.04/24.04 VPS:
bash scripts/server-setup.sh
```

### Copy env files from Mac
```bash
scp backend/.env root@YOUR_IP:/opt/voxmidi/backend/.env
scp frontend/.env root@YOUR_IP:/opt/voxmidi/frontend/.env
```

### Edit production env values on server
```bash
# backend/.env:
DEV_MODE=false
CLERK_SECRET_KEY=sk_live_...   # production key from Clerk

# frontend/.env:
VITE_CLERK_PUBLISHABLE_KEY=pk_live_...
```

### Deploy
```bash
cd /opt/voxmidi
git clone https://github.com/YOURUSER/voxmidi.git .  # or git pull
bash scripts/deploy.sh
```

`deploy.sh` does:
1. `npm install && npm run build` in `frontend/`
2. `docker compose -f docker-compose.prod.yml build`
3. `docker compose -f docker-compose.prod.yml up -d`

### Add DNS
In Cloudflare (or your DNS provider):
- `A` record: `voxmidi.yourdomain.com` → `YOUR_SERVER_IP`
- Enable Cloudflare proxy (orange cloud) for DDoS protection + real IP headers

### Test
```bash
curl https://voxmidi.yourdomain.com/api/health
# → {"status":"ok","version":"0.2.0","dev_mode":"false"}
```

---

## Adding users
- Clerk dashboard → Users → Invite or share sign-up URL
- To restrict to allowlist: Clerk dashboard → User Management → Restrictions → Enable email allowlist

## Checking usage and costs
```bash
# Usage per user (dev mode):
curl http://localhost:8080/api/usage

# Replicate costs:
# Each /api/source call with SEPARATOR_PROVIDER=api costs ~$0.02 (Demucs)
# Tracked in Generation.replicate_cost column in voxmidi.db
sqlite3 backend/data/voxmidi.db \
  "SELECT user_id, SUM(replicate_cost), COUNT(*) FROM generations GROUP BY user_id;"
```

---

## Roadmap

### MIDI-LLM (real text-to-MIDI)
No public Replicate model exists. Options:
1. **Self-host via vLLM**: Get a GPU server, run `slseanwu/MIDI-LLM_Llama-3.2-1B` via vLLM, set `MIDI_GEN_PROVIDER=local` + `VLLM_URL=http://your-gpu-server:8000`
2. **Deploy to Replicate**: Requires building a Cog model from [github.com/slSeanWU/MIDI-LLM](https://github.com/slSeanWU/MIDI-LLM) on a GPU machine

### Audio preview
- `preview_url` returns `null` — wire up FluidSynth rendering to generate MP3 previews

### HTTPS / TLS
- nginx.prod.conf serves HTTP only — Cloudflare handles TLS termination
- If not using Cloudflare: add certbot + Let's Encrypt to server-setup.sh

### Piano roll in library
- Server library currently shows metadata only (no note-level data stored)
- To add: store track JSON in Generation table, return in /api/library response
