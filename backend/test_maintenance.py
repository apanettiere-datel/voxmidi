"""
Backups, cleanup of old files, the deep health check and the heartbeat.
Run from backend/ with:
    .venv/bin/python test_maintenance.py
"""

import gzip
import json
import os
import sqlite3
import sys
import tempfile
import time
from pathlib import Path

os.environ["DEV_MODE"] = "true"
os.environ["MAINTENANCE"] = "off"
os.environ.setdefault("VOXMIDI_DATA_DIR", tempfile.mkdtemp())
sys.path.insert(0, str(Path(__file__).parent / "app"))
os.chdir(Path(__file__).parent / "app")

from fastapi.testclient import TestClient  # noqa: E402

import maintenance as m  # noqa: E402
from database import init_db, SessionLocal, User, Generation, StudioProject  # noqa: E402
from main import app  # noqa: E402

init_db()


def check(name, cond):
    print(("PASS " if cond else "FAIL ") + name)
    if not cond:
        sys.exit(1)


db = SessionLocal()
db.merge(User(id="u1", email="", name=""))
db.merge(Generation(id="libjob", user_id="u1"))
db.merge(StudioProject(id="p1", user_id="u1", data=json.dumps({"clips": [{"url": "/api/download/songjob/ai_song.wav"}]})))
db.commit()
db.close()

# Backups
dest = Path(tempfile.mkdtemp())
os.environ["BACKUP_KEEP"] = "3"
for i in range(5):
    p = m.backup_now(dest_dir=dest)
    os.utime(p, (time.time() + i, time.time() + i))
    time.sleep(1.05)
files = sorted(dest.glob("voxmidi-*.db.gz"))
check("only the newest BACKUP_KEEP backups are kept", len(files) == 3)
raw = dest / "check.db"
raw.write_bytes(gzip.decompress(files[-1].read_bytes()))
con = sqlite3.connect(str(raw))
tables = {r[0] for r in con.execute("select name from sqlite_master where type='table'")}
gens = con.execute("select count(*) from generations").fetchone()[0]
con.close()
check("a backup is a working copy of the database", {"users", "generations", "studio_projects"} <= tables and gens >= 1)

uploaded = []


class FakeS3:
    def upload_file(self, path, bucket, key):
        uploaded.append((Path(path).name, bucket, key))


import boto3  # noqa: E402
boto3.client = lambda *a, **k: FakeS3()
check("no upload without BACKUP_S3_BUCKET", m.upload_backup(files[-1]) is None and uploaded == [])
os.environ.update(BACKUP_S3_BUCKET="vox-backups", BACKUP_S3_PREFIX="voxmidi/")
key = m.upload_backup(files[-1])
check("with a bucket, the backup is copied to it", uploaded == [(files[-1].name, "vox-backups", f"voxmidi/{files[-1].name}")] and key.startswith("voxmidi/"))

# Cleanup
up, store = Path(tempfile.mkdtemp()), Path(tempfile.mkdtemp())
old = time.time() - 30 * 86400


def make(base, name, age=old):
    d = base / name
    d.mkdir()
    f = d / "a.wav"
    f.write_bytes(b"x" * 1000)
    os.utime(f, (age, age))
    os.utime(d, (age, age))
    return d


make(up, "oldscratch")
make(up, "newscratch", time.time())
make(up, "libjob")                 # in the Library, not copied to the store yet
make(up, "songjob")                # used by a saved studio song...
make(store, "songjob")             # ...and already copied to the store
make(store, "oldresult")
os.environ.pop("RESULT_KEEP_DAYS", None)
out = m.cleanup(upload_dir=up, store=store)
check("old scratch folders go", not (up / "oldscratch").exists())
check("new scratch folders stay", (up / "newscratch").exists())
check("a Library item's only copy stays", (up / "libjob").exists())
check("a duplicate of a stored result goes", not (up / "songjob").exists() and (store / "songjob").exists())
check("saved results stay by default", (store / "oldresult").exists() and out["results"] == 0)
os.environ["RESULT_KEEP_DAYS"] = "7"
m.cleanup(upload_dir=up, store=store)
check("with RESULT_KEEP_DAYS, old results nobody saved go", not (store / "oldresult").exists())
check("but a result a studio song uses stays", (store / "songjob").exists())

# Health and heartbeat
client = TestClient(app)
m.state["last_backup_error"] = None
r = client.get("/api/health/deep")
check("deep health is ok when all is well", r.status_code == 200 and r.json()["problems"] == [])
real_free = m.free_gb
m.free_gb = lambda path=None: 0.5
r = client.get("/api/health/deep")
check("deep health answers 503 when the disk is nearly full", r.status_code == 503 and "disk" in r.json()["problems"][0])

sent = []
m.httpx.get = lambda url, timeout=None: sent.append(("ok", url))
m.httpx.post = lambda url, content=None, timeout=None: sent.append(("fail", url, content))
os.environ.pop("HEARTBEAT_URL", None)
m.heartbeat()
check("no heartbeat without HEARTBEAT_URL", sent == [])
os.environ["HEARTBEAT_URL"] = "https://hc-ping.com/abc"
m.heartbeat()
check("a problem is reported as a failure ping", sent[-1][0] == "fail" and sent[-1][1].endswith("/abc/fail") and "disk" in sent[-1][2])
m.free_gb = real_free
m.heartbeat()
check("all well sends the normal ping", sent[-1] == ("ok", "https://hc-ping.com/abc"))

r = client.post("/api/client-errors", json={"message": "TypeError: x is undefined", "where": "/song"})
check("browser errors are accepted", r.status_code == 200)
codes = [client.post("/api/client-errors", json={"message": "x"}).status_code for _ in range(40)]
check("and limited to 30 a minute", codes.count(429) >= 10)
print("All maintenance checks passed")
