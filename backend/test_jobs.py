"""
Jobs survive a backend restart: status changes are saved, a poll after a
restart still answers, and jobs that were running are marked as stopped.

Run from backend/ with:
    .venv/bin/python test_jobs.py
"""

import os
import sys
import tempfile
from pathlib import Path

os.environ["DEV_MODE"] = "true"
os.environ.setdefault("VOXMIDI_DATA_DIR", tempfile.mkdtemp())
sys.path.insert(0, str(Path(__file__).parent / "app"))

from fastapi.testclient import TestClient  # noqa: E402

from database import init_db  # noqa: E402
from routers import jobs  # noqa: E402

init_db()


def _restart():
    """Forget everything in memory, as a process restart would."""
    with jobs._lock:
        jobs._jobs.clear()


def test_finished_job_still_answers_after_restart():
    jobs.set_job("done0001", {"status": "processing", "progress": 0})
    jobs.update_job("done0001", {"progress": 50})
    jobs.update_job("done0001", {"status": "complete", "progress": 100, "result": {"midi_url": "/api/download/done0001/final.mid"}})
    _restart()
    j = jobs.get_job("done0001")
    assert j and j["status"] == "complete" and j["result"]["midi_url"].endswith("final.mid"), j
    print("  PASS: a finished job's result is still there after a restart")


def test_running_job_marked_stopped_on_startup():
    jobs.set_job("run00001", {"status": "generating_audio", "progress": 40})
    _restart()
    assert jobs.recover_jobs() >= 1
    j = jobs.get_job("run00001")
    assert j["status"] == "error" and "restarted" in j["message"], j
    from main import app
    with TestClient(app) as client:  # startup runs recovery again; harmless
        r = client.get("/api/status/run00001")
        assert r.status_code == 200 and r.json()["status"] == "error", r.text
        assert client.get("/api/status/nosuch00").status_code == 404
    print("  PASS: a job cut off by a restart reports a clear error instead of waiting forever")


def test_progress_ticks_stay_in_memory():
    from database import SessionLocal, JobRecord
    jobs.set_job("tick0001", {"status": "processing", "progress": 0})
    for p in range(1, 20):
        jobs.update_job("tick0001", {"progress": p})
    db = SessionLocal()
    try:
        row = db.query(JobRecord).filter(JobRecord.id == "tick0001").first()
        assert row is not None and '"progress": 0' in row.data, row.data
    finally:
        db.close()
    assert jobs.get_job("tick0001")["progress"] == 19
    print("  PASS: progress ticks are not written to the database on every update")


if __name__ == "__main__":
    test_finished_job_still_answers_after_restart()
    test_running_job_marked_stopped_on_startup()
    test_progress_ticks_stay_in_memory()
    print("=" * 55)
    print("All job tests passed.")
