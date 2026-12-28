"""Shared job state with a concurrency queue.

Jobs live in memory for fast polling, and every status change is also written
to the database, so after a restart a poll gets a clear answer instead of a
404 that leaves the page waiting forever.
"""

import json
import threading
from datetime import datetime, timedelta, timezone
from collections import deque
from typing import Callable, Any

import os

# Two lines of work, so a slow job on the home PC's graphics card never holds
# up quick cloud calls, and two GPU jobs never fight over its memory:
#   gpu   ACE-Step (Band, Cover) and Demucs on the PC, one at a time by default
#   cloud everything else (AI services, transcription), three at a time
LANES = {
    "cloud": int(os.environ.get("CLOUD_JOBS", "3")),
    "gpu": int(os.environ.get("GPU_JOBS", "1")),
}
MAX_CONCURRENT = LANES["cloud"]  # kept for older callers

_jobs: dict = {}
_lock = threading.Lock()
_running = {lane: 0 for lane in LANES}
_queues = {lane: deque() for lane in LANES}  # lane -> deque of (job_id, fn, args)
_queue = _queues["cloud"]


TERMINAL = ("complete", "error", "cancelled")
RESTART_MESSAGE = "The server restarted while this was running, so it stopped. Please try again."
KEEP_DAYS = 7


def _persist(job_id: str, data: dict) -> None:
    try:
        from database import SessionLocal, JobRecord
        db = SessionLocal()
        try:
            db.merge(JobRecord(id=job_id, status=str(data.get("status", "processing")),
                               data=json.dumps(data, default=str), updated_at=datetime.now(timezone.utc)))
            db.commit()
        finally:
            db.close()
    except Exception as e:  # never let bookkeeping break a job
        print(f"[jobs] could not save job {job_id}: {e}")


def set_job(job_id: str, data: dict) -> None:
    with _lock:
        _jobs[job_id] = dict(data)
        snapshot = dict(_jobs[job_id])
    _persist(job_id, snapshot)


def update_job(job_id: str, data: dict) -> None:
    with _lock:
        before = _jobs.get(job_id, {}).get("status")
        if job_id in _jobs:
            _jobs[job_id].update(data)
        else:
            _jobs[job_id] = dict(data)
        snapshot = dict(_jobs[job_id])
    # Progress ticks stay in memory; status changes, results and errors are saved
    if snapshot.get("status") != before or "result" in data or "error" in data or "message" in data:
        _persist(job_id, snapshot)


def get_job(job_id: str) -> dict | None:
    with _lock:
        if job_id in _jobs:
            return dict(_jobs[job_id])
    try:
        from database import SessionLocal, JobRecord
        db = SessionLocal()
        try:
            row = db.query(JobRecord).filter(JobRecord.id == job_id).first()
        finally:
            db.close()
    except Exception:
        return None
    if not row:
        return None
    data = json.loads(row.data or "{}")
    with _lock:
        _jobs.setdefault(job_id, data)
    return dict(data)


def recover_jobs() -> int:
    """At startup: jobs that were running when the server stopped become errors,
    and records older than a week are dropped. Returns how many were marked."""
    try:
        from database import SessionLocal, JobRecord
        db = SessionLocal()
        try:
            cutoff = datetime.now(timezone.utc) - timedelta(days=KEEP_DAYS)
            db.query(JobRecord).filter(JobRecord.updated_at < cutoff).delete()
            marked = 0
            for row in db.query(JobRecord).filter(~JobRecord.status.in_(TERMINAL)).all():
                data = json.loads(row.data or "{}")
                data.update({"status": "error", "message": RESTART_MESSAGE, "error": RESTART_MESSAGE})
                row.status, row.data = "error", json.dumps(data, default=str)
                marked += 1
            db.commit()
            return marked
        finally:
            db.close()
    except Exception as e:
        print(f"[jobs] recovery skipped: {e}")
        return 0


def queue_position(job_id: str) -> int:
    """1-based queue position; 0 if not in queue."""
    with _lock:
        for q in _queues.values():
            for i, (jid, _, _) in enumerate(q):
                if jid == job_id:
                    return i + 1
        return 0


def try_start(job_id: str, fn: Callable, args: tuple, lane: str = "cloud") -> bool:
    """
    Attempt to run fn(*args) immediately in a daemon thread.
    If the lane is full, enqueue instead.
    Returns True if started immediately, False if queued.
    """
    lane = lane if lane in LANES else "cloud"
    with _lock:
        if _running[lane] < LANES[lane]:
            _running[lane] += 1
            started = True
        else:
            _queues[lane].append((job_id, fn, args))
            started = False

    if started:
        t = threading.Thread(target=_wrap(job_id, fn, lane), args=args, daemon=True)
        t.start()
    return started


def lane_status() -> dict:
    with _lock:
        return {lane: {"running": _running[lane], "waiting": len(_queues[lane]), "max": LANES[lane]} for lane in LANES}


def _wrap(job_id: str, fn: Callable, lane: str = "cloud") -> Callable:
    """Wrap fn so that when it finishes, the next queued job in its lane is started."""
    def wrapper(*args):
        try:
            fn(*args)
        finally:
            _on_job_done(lane)
    return wrapper


def cancel_job(job_id: str) -> bool:
    """Mark job as cancelled; remove from queue if not yet started. Returns True if cancelled."""
    with _lock:
        if job_id not in _jobs:
            return False
        if _jobs[job_id].get("status") in ("complete", "error", "cancelled"):
            return False
        # Remove from pending queue if it's there (not yet started)
        for q in _queues.values():
            kept = deque(item for item in q if item[0] != job_id)
            q.clear()
            q.extend(kept)
        _jobs[job_id]["status"] = "cancelled"
        snapshot = dict(_jobs[job_id])
    _persist(job_id, snapshot)
    return True


def _on_job_done(lane: str = "cloud") -> None:
    next_job = None
    with _lock:
        _running[lane] -= 1
        if _queues[lane]:
            next_job = _queues[lane].popleft()
            _running[lane] += 1

    if next_job:
        job_id, fn, args = next_job
        update_job(job_id, {"status": "processing", "progress": 0, "queue_position": None})
        t = threading.Thread(target=_wrap(job_id, fn, lane), args=args, daemon=True)
        t.start()
