"""
Database changes: an older database (missing columns, old usage months) is
brought up to date at startup, with a backup first, and only once.
Run from backend/ with:
    .venv/bin/python test_migrations.py
"""

import os
import sqlite3
import subprocess
import sys
import tempfile
from pathlib import Path

APP = Path(__file__).parent / "app"


def check(name, cond):
    print(("PASS " if cond else "FAIL ") + name)
    if not cond:
        sys.exit(1)


d = Path(tempfile.mkdtemp())
db = d / "old.db"
con = sqlite3.connect(str(db))
# The September schema: generations without the Library columns added later
con.executescript("""
CREATE TABLE users (id VARCHAR PRIMARY KEY, email VARCHAR, name VARCHAR, created_at DATETIME,
  usage_count INTEGER, usage_limit INTEGER, usage_reset_month INTEGER);
CREATE TABLE generations (id VARCHAR PRIMARY KEY, user_id VARCHAR NOT NULL, created_at DATETIME, mode VARCHAR,
  genre VARCHAR, tempo INTEGER, key VARCHAR, prompt TEXT, midi_filename VARCHAR, tracks_count INTEGER,
  replicate_cost FLOAT, duration FLOAT, time_signature VARCHAR);
INSERT INTO users VALUES ('u1', '', '', '2026-09-01 00:00:00', 3, 50, 9);
INSERT INTO generations (id, user_id, genre, tempo) VALUES ('g1', 'u1', 'lofi', 85);
""")
con.commit()
con.close()

env = {**os.environ, "VOXMIDI_DB_PATH": str(db), "VOXMIDI_DATA_DIR": str(d), "DEV_MODE": "true", "MAINTENANCE": "off"}
probe = """
from database import init_db, SessionLocal, Generation, User
init_db()
s = SessionLocal()
g = s.query(Generation).first()
u = s.query(User).first()
print("ROW", g.id, g.is_favorite, g.remix_count, u.usage_reset_month)
"""


def start():
    r = subprocess.run([sys.executable, "-c", probe], cwd=APP, env=env, capture_output=True, text=True)
    if r.returncode:
        print(r.stderr[-1500:])
    return r


r = start()
check("an old database starts without errors", r.returncode == 0)
check("its missing columns are added with their defaults", "ROW g1 False 0" in r.stdout)
check("old usage months get their year", r.stdout.strip().split()[-1].endswith("09") and len(r.stdout.strip().split()[-1]) == 6)
check("a backup was made first", len(list((d / "backups").glob("voxmidi-*.db.gz"))) == 1)
r2 = start()
check("the second start changes nothing", r2.returncode == 0 and "[migrations]" not in r2.stdout)
check("and makes no new backup", len(list((d / "backups").glob("voxmidi-*.db.gz"))) == 1)

fresh = Path(tempfile.mkdtemp())
env.update(VOXMIDI_DB_PATH=str(fresh / "new.db"), VOXMIDI_DATA_DIR=str(fresh))
r3 = subprocess.run([sys.executable, "-c", "from database import init_db; init_db(); print('ok')"], cwd=APP, env=env, capture_output=True, text=True)
check("a new database starts clean, with no backup", r3.returncode == 0 and not (fresh / "backups").exists())
con = sqlite3.connect(str(fresh / "new.db"))
check("and records every step as done", con.execute("select count(*) from schema_migrations").fetchone()[0] >= 1)
print("All database change checks passed")
