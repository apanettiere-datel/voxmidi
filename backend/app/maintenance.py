"""Housekeeping that runs inside the backend: nightly database backups (kept on
the PC and, if set up, copied to cloud storage), cleanup of old scratch files,
and a heartbeat ping so you hear about it when the PC goes quiet.

Run by hand from the backend container:
    python maintenance.py backup        # back up now (and upload if set up)
    python maintenance.py cleanup       # delete old scratch files now
    python maintenance.py restore FILE  # print how to restore a backup

Settings (backend/.env), all optional:
  BACKUP_HOUR_UTC=8          hour of the nightly backup (8 UTC = 3 AM Eastern)
  BACKUP_KEEP=14             backups kept on the PC
  BACKUP_S3_BUCKET=          set these four to also copy each backup to
  BACKUP_S3_ENDPOINT=        S3-compatible storage, e.g. Cloudflare R2:
  BACKUP_S3_ACCESS_KEY_ID=   https://<account id>.r2.cloudflarestorage.com
  BACKUP_S3_SECRET_ACCESS_KEY=
  BACKUP_S3_PREFIX=voxmidi/
  UPLOAD_KEEP_DAYS=7         scratch job folders older than this are deleted
  RESULT_KEEP_DAYS=0         0 keeps saved results forever; otherwise results
                             nobody saved (no Library item, no studio song) go
  HEARTBEAT_URL=             e.g. a healthchecks.io ping URL; pinged every 5 min
  MIN_FREE_GB=2              below this the heartbeat reports a failure
  MAINTENANCE=on             off stops the background loop (tests, dev)
"""

import gzip
import json
import os
import re
import shutil
import sqlite3
import sys
import threading
import time
from datetime import datetime, timedelta, timezone
from pathlib import Path

import httpx

from database import DATA_DIR, DB_PATH, SessionLocal, Generation, StudioProject

UPLOAD_DIR = Path(os.environ.get("VOXMIDI_UPLOAD_DIR", "/tmp/voxmidi"))
MIDI_STORE = DATA_DIR / "midi"
BACKUP_DIR = DATA_DIR / "backups"
JOB_ID = re.compile(r"/api/(?:download|preview)/([A-Za-z0-9_][A-Za-z0-9_.-]{0,127})")

state = {"last_backup": None, "last_backup_error": None, "last_upload": None, "last_cleanup": None}


def _int(name, default):
    try:
        return int(os.environ.get(name, default))
    except ValueError:
        return default


# ─── Backups ─────────────────────────────────────────────────────────────────

def backup_now(db_path: Path = DB_PATH, dest_dir: Path = BACKUP_DIR) -> Path:
    """A consistent copy of the live database (SQLite's online backup, safe
    while the app runs), gzipped, with the oldest beyond BACKUP_KEEP removed."""
    dest_dir.mkdir(parents=True, exist_ok=True)
    stamp = datetime.now(timezone.utc).strftime("%Y%m%d-%H%M%S")
    raw = dest_dir / f"voxmidi-{stamp}.db"
    src = sqlite3.connect(str(db_path))
    dst = sqlite3.connect(str(raw))
    try:
        src.backup(dst)
    finally:
        dst.close()
        src.close()
    out = raw.with_suffix(".db.gz")
    with open(raw, "rb") as f, gzip.open(out, "wb") as g:
        shutil.copyfileobj(f, g)
    raw.unlink()
    keep = max(1, _int("BACKUP_KEEP", 14))
    olds = sorted(dest_dir.glob("voxmidi-*.db.gz"))[:-keep]
    for p in olds:
        p.unlink(missing_ok=True)
    state["last_backup"] = datetime.now(timezone.utc).isoformat()
    state["last_backup_error"] = None
    return out


def upload_backup(path: Path) -> str | None:
    """Copy a backup to S3-compatible storage when BACKUP_S3_BUCKET is set."""
    bucket = os.environ.get("BACKUP_S3_BUCKET", "").strip()
    if not bucket:
        return None
    import boto3
    s3 = boto3.client(
        "s3",
        endpoint_url=os.environ.get("BACKUP_S3_ENDPOINT") or None,
        aws_access_key_id=os.environ.get("BACKUP_S3_ACCESS_KEY_ID"),
        aws_secret_access_key=os.environ.get("BACKUP_S3_SECRET_ACCESS_KEY"),
        region_name=os.environ.get("BACKUP_S3_REGION", "auto"),
    )
    key = os.environ.get("BACKUP_S3_PREFIX", "voxmidi/") + path.name
    s3.upload_file(str(path), bucket, key)
    state["last_upload"] = datetime.now(timezone.utc).isoformat()
    return key


def nightly_backup() -> None:
    try:
        p = backup_now()
        key = upload_backup(p)
        print(f"[maintenance] backup {p.name}" + (f" uploaded as {key}" if key else " (kept on the PC only)"))
    except Exception as e:
        state["last_backup_error"] = str(e)
        print(f"[maintenance] backup failed: {e}")


def backup_age_hours() -> float | None:
    files = sorted(BACKUP_DIR.glob("voxmidi-*.db.gz"))
    if not files:
        return None
    return (time.time() - files[-1].stat().st_mtime) / 3600


# ─── Cleanup ─────────────────────────────────────────────────────────────────

def referenced_jobs() -> set:
    """Job folders something still points at: Library items and saved studio songs."""
    keep = set()
    db = SessionLocal()
    try:
        for (gid, parent) in db.query(Generation.id, Generation.parent_job_id):
            keep.add(gid)
            if parent:
                keep.add(parent)
        for (data,) in db.query(StudioProject.data):
            keep.update(JOB_ID.findall(data or ""))
    finally:
        db.close()
    return keep


def _age_days(p: Path) -> float:
    newest = max([p.stat().st_mtime] + [c.stat().st_mtime for c in p.rglob("*")])
    return (time.time() - newest) / 86400


def cleanup(upload_dir: Path = UPLOAD_DIR, store: Path = MIDI_STORE) -> dict:
    """Delete scratch job folders older than UPLOAD_KEEP_DAYS. A folder that
    something still points at is kept unless its files were already copied to
    the results store. Old results nobody saved go only if RESULT_KEEP_DAYS > 0."""
    keep = referenced_jobs()
    removed = {"scratch": 0, "results": 0, "bytes": 0}
    up_days = _int("UPLOAD_KEEP_DAYS", 7)
    if upload_dir.exists():
        for d in upload_dir.iterdir():
            if not d.is_dir() or _age_days(d) < up_days:
                continue
            if d.name in keep and not (store / d.name).exists():
                continue
            removed["bytes"] += sum(f.stat().st_size for f in d.rglob("*") if f.is_file())
            shutil.rmtree(d, ignore_errors=True)
            removed["scratch"] += 1
    res_days = _int("RESULT_KEEP_DAYS", 0)
    if res_days > 0 and store.exists():
        for d in store.iterdir():
            if d.is_dir() and d.name not in keep and _age_days(d) >= res_days:
                removed["bytes"] += sum(f.stat().st_size for f in d.rglob("*") if f.is_file())
                shutil.rmtree(d, ignore_errors=True)
                removed["results"] += 1
    state["last_cleanup"] = datetime.now(timezone.utc).isoformat()
    return removed


# ─── Health and heartbeat ────────────────────────────────────────────────────

def free_gb(path: Path = DATA_DIR) -> float:
    return shutil.disk_usage(path).free / 1e9


def problems() -> list:
    """Things that need you, for /api/health/deep and the heartbeat."""
    out = []
    try:
        con = sqlite3.connect(str(DB_PATH), timeout=5)
        con.execute("select 1").fetchone()
        con.close()
    except Exception as e:
        out.append(f"database: {e}")
    gb = free_gb()
    if gb < float(os.environ.get("MIN_FREE_GB", "2")):
        out.append(f"disk: only {gb:.1f} GB free")
    age = backup_age_hours()
    if age is not None and age > 48:
        out.append(f"backup: the newest is {age:.0f} hours old")
    if state["last_backup_error"]:
        out.append(f"backup: last run failed ({state['last_backup_error']})")
    return out


def heartbeat() -> None:
    url = os.environ.get("HEARTBEAT_URL", "").strip()
    if not url:
        return
    issues = problems()
    try:
        if issues:
            httpx.post(url.rstrip("/") + "/fail", content="\n".join(issues), timeout=10)
        else:
            httpx.get(url, timeout=10)
    except httpx.HTTPError as e:
        print(f"[maintenance] heartbeat failed: {e}")


# ─── Background loop ─────────────────────────────────────────────────────────

def _loop() -> None:
    last_day = None
    last_beat = 0.0
    while True:
        try:
            now = datetime.now(timezone.utc)
            if now.hour == _int("BACKUP_HOUR_UTC", 8) and last_day != now.date():
                last_day = now.date()
                nightly_backup()
                print(f"[maintenance] cleanup {cleanup()}")
            if time.time() - last_beat >= 300:
                last_beat = time.time()
                heartbeat()
        except Exception as e:  # the loop must never die
            print(f"[maintenance] {e}")
        time.sleep(30)


_started = False


def start() -> None:
    global _started
    if _started or os.environ.get("MAINTENANCE", "on").lower() == "off":
        return
    _started = True
    threading.Thread(target=_loop, name="maintenance", daemon=True).start()


if __name__ == "__main__":
    cmd = sys.argv[1] if len(sys.argv) > 1 else ""
    if cmd == "backup":
        p = backup_now()
        print(f"Backed up to {p}")
        key = upload_backup(p)
        print(f"Uploaded as {key}" if key else "Not uploaded: BACKUP_S3_BUCKET isn't set")
    elif cmd == "cleanup":
        print(json.dumps(cleanup()))
    elif cmd == "restore" and len(sys.argv) > 2:
        print(f"""To restore {sys.argv[2]}:
  1. docker compose -f docker-compose.workstation.yml stop backend
  2. gunzip -c {sys.argv[2]} > backend/data/voxmidi-live.db
  3. docker compose -f docker-compose.workstation.yml start backend""")
    else:
        print(__doc__)
