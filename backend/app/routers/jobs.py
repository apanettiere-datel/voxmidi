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

MAX_CONCURRENT = 3

_jobs: dict = {}
_lock = threading.Lock()
_running = 0
_queue: deque = deque()  # (job_id, fn, args)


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
        for i, (jid, _, _) in enumerate(_queue):
            if jid == job_id:
                return i + 1
        return 0


def try_start(job_id: str, fn: Callable, args: tuple) -> bool:
    """
    Attempt to run fn(*args) immediately in a daemon thread.
    If MAX_CONCURRENT is reached, enqueue instead.
    Returns True if started immediately, False if queued.
    """
    global _running
    with _lock:
        if _running < MAX_CONCURRENT:
            _running += 1
            started = True
        else:
            _queue.append((job_id, fn, args))
            started = False

    if started:
        t = threading.Thread(target=_wrap(job_id, fn), args=args, daemon=True)
        t.start()
    return started


def _wrap(job_id: str, fn: Callable) -> Callable:
    """Wrap fn so that when it finishes, the next queued job is started."""
    def wrapper(*args):
        try:
            fn(*args)
        finally:
            _on_job_done()
    return wrapper


def cancel_job(job_id: str) -> bool:
    """Mark job as cancelled; remove from queue if not yet started. Returns True if cancelled."""
    with _lock:
        if job_id not in _jobs:
            return False
        if _jobs[job_id].get("status") in ("complete", "error", "cancelled"):
            return False
        # Remove from pending queue if it's there (not yet started)
        new_queue = deque(item for item in _queue if item[0] != job_id)
        removed_from_queue = len(new_queue) < len(_queue)
        _queue.clear()
        _queue.extend(new_queue)
        _jobs[job_id]["status"] = "cancelled"
        snapshot = dict(_jobs[job_id])
    _persist(job_id, snapshot)
    return True


def _on_job_done() -> None:
    global _running
    next_job = None
    with _lock:
        _running -= 1
        if _queue:
            next_job = _queue.popleft()
            _running += 1

    if next_job:
        job_id, fn, args = next_job
        update_job(job_id, {"status": "processing", "progress": 0, "queue_position": None})
        t = threading.Thread(target=_wrap(job_id, fn), args=args, daemon=True)
        t.start()
