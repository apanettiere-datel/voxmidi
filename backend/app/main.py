import os
from pathlib import Path
from dotenv import load_dotenv

# Load .env for local development.
# In Docker, env vars are injected via docker-compose env_file — dotenv is a no-op there
# because the .env file path resolves to /.env (doesn't exist inside container).
# Use override=False so any env vars already set by Docker take precedence.
_env_file = Path(__file__).parent.parent / '.env'
if _env_file.exists():
    load_dotenv(_env_file, override=False)

# Error tracking: with SENTRY_DSN set (sentry.io has a free plan), crashes and
# errors are reported there. Nothing is sent without it, and never user data.
if os.environ.get("SENTRY_DSN"):
    import sentry_sdk
    _sentry = dict(dsn=os.environ["SENTRY_DSN"], environment=os.environ.get("SENTRY_ENVIRONMENT", "home-pc"),
                   traces_sample_rate=None)
    try:  # sentry-sdk 2 needs this to keep user data out; 3 does it by default and has no such option
        sentry_sdk.init(send_default_pii=False, **_sentry)
    except TypeError:
        sentry_sdk.init(**_sentry)

import time
from collections import deque

from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse

from database import init_db
from routers import transcribe, generate, source, transform, preview, status as status_router
from routers import user as user_router
from routers import lyrics as lyrics_router
from routers import ai_assist as ai_assist_router
from routers import midi_workshop as midi_workshop_router
from routers import jam as jam_router
from routers import drums as drums_router
from routers import studio as studio_router
from routers import studio_projects as studio_projects_router

UPLOAD_DIR = Path("/tmp/voxmidi")
UPLOAD_DIR.mkdir(parents=True, exist_ok=True)

app = FastAPI(
    title="VoxMIDI API",
    description="Voice & Audio Source → Editable MIDI",
    version="0.2.0",
)

# The app and its API share one address, so other sites need no access. Sign-in
# uses a Bearer token, not cookies, so credentials are never allowed across
# sites. CORS_ORIGINS (comma separated) opens it to named sites if ever needed.
_origins = [o.strip() for o in os.environ.get("CORS_ORIGINS", "").split(",") if o.strip()]
app.add_middleware(
    CORSMiddleware,
    allow_origins=_origins,
    allow_credentials=False,
    allow_methods=["*"],
    allow_headers=["*"],
)

@app.on_event("startup")
async def startup():
    init_db()
    import maintenance
    maintenance.start()
    from routers.jobs import recover_jobs
    n = recover_jobs()
    if n:
        print(f"[startup] marked {n} interrupted job(s) as stopped by the restart")

app.include_router(transcribe.router, prefix="/api")
app.include_router(generate.router, prefix="/api")
app.include_router(source.router, prefix="/api")
app.include_router(status_router.router, prefix="/api")
app.include_router(transform.router, prefix="/api")
app.include_router(preview.router, prefix="/api")
app.include_router(user_router.router, prefix="/api")
app.include_router(lyrics_router.router, prefix="/api")
app.include_router(ai_assist_router.router, prefix="/api")
app.include_router(midi_workshop_router.router, prefix="/api")
app.include_router(jam_router.router, prefix="/api")
app.include_router(drums_router.router, prefix="/api")
app.include_router(studio_router.router, prefix="/api")
app.include_router(studio_projects_router.router, prefix="/api")


@app.get("/api/health")
async def health():
    return {"status": "ok", "version": "0.2.0", "dev_mode": os.environ.get("DEV_MODE", "false")}


@app.get("/api/health/deep")
async def health_deep():
    """For an uptime monitor: 503 when the database, disk space or backups need you."""
    import maintenance
    issues = maintenance.problems()
    body = {
        "status": "ok" if not issues else "problem",
        "problems": issues,
        "free_gb": round(maintenance.free_gb(), 1),
        "backup_age_hours": maintenance.backup_age_hours(),
    }
    return JSONResponse(body, status_code=503 if issues else 200)


_client_errors: deque = deque(maxlen=200)


@app.post("/api/client-errors")
async def client_error(request: Request):
    """The browser reports its crashes here (at most 30 a minute site-wide)."""
    now = time.time()
    while _client_errors and now - _client_errors[0] > 60:
        _client_errors.popleft()
    if len(_client_errors) >= 30:
        return JSONResponse({"ok": False}, status_code=429)
    _client_errors.append(now)
    try:
        body = await request.json()
    except Exception:
        body = {}
    msg = str(body.get("message", ""))[:500]
    where = str(body.get("where", ""))[:200]
    stack = str(body.get("stack", ""))[:2000]
    print(f"[client-error] {where}: {msg}")
    if os.environ.get("SENTRY_DSN"):
        import sentry_sdk
        with sentry_sdk.new_scope() as scope:
            scope.set_tag("source", "browser")
            scope.set_extra("where", where)
            scope.set_extra("stack", stack)
            sentry_sdk.capture_message(f"Browser: {msg}", level="error")
    return {"ok": True}


