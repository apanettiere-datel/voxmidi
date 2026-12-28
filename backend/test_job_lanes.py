"""
Two lines of background work: GPU jobs on the home PC run one at a time and
never hold up cloud jobs. Run from backend/ with:
    .venv/bin/python test_job_lanes.py
"""

import os
import sys
import tempfile
import threading
import time
from pathlib import Path

os.environ["DEV_MODE"] = "true"
os.environ.setdefault("VOXMIDI_DATA_DIR", tempfile.mkdtemp())
sys.path.insert(0, str(Path(__file__).parent / "app"))

from database import init_db  # noqa: E402
from routers import jobs  # noqa: E402

init_db()


def check(name, cond):
    print(("PASS " if cond else "FAIL ") + name)
    if not cond:
        sys.exit(1)


gates = {}
ran = []


def work(job_id):
    ran.append(job_id)
    gates[job_id].wait(5)
    jobs.update_job(job_id, {"status": "complete"})


def start(job_id, lane):
    gates[job_id] = threading.Event()
    jobs.set_job(job_id, {"status": "queued"})
    return jobs.try_start(job_id, work, (job_id,), lane=lane)


check("the first GPU job starts", start("g1", "gpu"))
check("a second GPU job waits its turn", not start("g2", "gpu") and jobs.queue_position("g2") == 1)
check("cloud jobs still start while the GPU is busy", start("c1", "cloud") and start("c2", "cloud") and start("c3", "cloud"))
check("the fourth cloud job waits", not start("c4", "cloud"))
st = jobs.lane_status()
check("each line reports its own load", st["gpu"] == {"running": 1, "waiting": 1, "max": 1} and st["cloud"]["running"] == 3)

gates["g1"].set()
for _ in range(50):
    if "g2" in ran:
        break
    time.sleep(0.05)
check("when the GPU job ends, the next GPU job starts", "g2" in ran and "c4" not in ran)

check("a waiting job can be cancelled out of its line", jobs.cancel_job("c4") and jobs.queue_position("c4") == 0)
for g in gates.values():
    g.set()
time.sleep(0.3)
check("an unknown line falls back to cloud", start("x1", "nope") and jobs.lane_status()["cloud"]["running"] >= 1)
gates["x1"].set()
print("All job line checks passed")
