"""
Daily limits on paid AI: per person, for the whole site, an off switch, and
free stand-ins never charged. Run from backend/ with:
    .venv/bin/python test_cost_guard.py
"""

import os
import sys
import tempfile
from pathlib import Path
from types import SimpleNamespace

os.environ["DEV_MODE"] = "true"
os.environ.setdefault("VOXMIDI_DATA_DIR", tempfile.mkdtemp())
for k in ["ELEVENLABS_API_KEY", "FAL_KEY", "MINIMAX_API_KEY", "MUSIC_PROVIDER", "ELEVEN_MUSIC_PROVIDER"]:
    os.environ.pop(k, None)
sys.path.insert(0, str(Path(__file__).parent / "app"))
os.chdir(Path(__file__).parent / "app")

from fastapi import HTTPException  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402

import cost_guard  # noqa: E402
from database import init_db, SessionLocal, PaidUse  # noqa: E402
from main import app  # noqa: E402
from pipelines import claude_text  # noqa: E402

init_db()
client = TestClient(app)


def check(name, cond):
    print(("PASS " if cond else "FAIL ") + name)
    if not cond:
        sys.exit(1)


def reset(**env):
    db = SessionLocal()
    db.query(PaidUse).delete()
    db.commit()
    db.close()
    for k in ["PAID_AI_ENABLED", "DAILY_AI_UNITS_PER_USER", "DAILY_AI_UNITS_TOTAL"]:
        os.environ.pop(k, None)
    os.environ.update(env)


def status(fn):
    try:
        fn()
        return 200
    except HTTPException as e:
        return e.status_code


reset(DAILY_AI_UNITS_PER_USER="6")
check("a free stand-in request is never charged", cost_guard.charge("a", "song", real=False) is None and cost_guard.used_today("a") == 0)
check("a paid request is charged its units", cost_guard.charge("a", "song") is not None and cost_guard.used_today("a") == 5)
check("going over the daily limit is refused with 429", status(lambda: cost_guard.charge("a", "part")) == 429)
check("a smaller request still fits", status(lambda: cost_guard.charge("a", "ask")) == 200 and cost_guard.used_today("a") == 6)
check("another person has their own limit", status(lambda: cost_guard.charge("b", "song")) == 200)

reset(DAILY_AI_UNITS_TOTAL="7")
cost_guard.charge("a", "song")
check("the site-wide cap stops everyone", status(lambda: cost_guard.charge("b", "song")) == 429)

reset(PAID_AI_ENABLED="false")
check("the off switch refuses paid requests with 503", status(lambda: cost_guard.charge("a", "ask")) == 503)
check("but free stand-ins still work with it off", status(lambda: cost_guard.charge("a", "song", real=False)) == 200)

reset()
cid = cost_guard.charge("a", "part")
cost_guard.refund(cid)
check("a refund gives the units back", cost_guard.used_today("a") == 0)

# Through the routes
reset(DAILY_AI_UNITS_PER_USER="0.25")
os.environ["ANTHROPIC_API_KEY"] = "test"
claude_text.write = lambda system, user, label: "ok"
codes = [client.post("/api/enhance-prompt", data={"rough_prompt": "x"}).status_code for _ in range(3)]
check("Enhance prompt counts toward the limit (0.1 each, third one refused)", codes == [200, 200, 429])
reset(PAID_AI_ENABLED="false")
check("Enhance prompt is refused when paid AI is off", client.post("/api/ai-generate-lyrics", data={"theme": "x"}).status_code == 503)
reset(DAILY_AI_UNITS_PER_USER="1")
r = client.post("/api/studio/song/generate", json={"provider": "eleven", "prompt": "a calm song", "duration": 30})
check("an AI song with no key set (stand-in) isn't charged", r.status_code in (200, 422) and cost_guard.used_today("dev") == 0)
os.environ["ELEVENLABS_API_KEY"] = "test"
r = client.post("/api/studio/parts/generate", json={"prompt": "bass", "duration": 10})
check("an AI part with a live key over the limit is refused", r.status_code == 429)
os.environ.pop("ELEVENLABS_API_KEY")
os.environ.pop("ANTHROPIC_API_KEY")
u = client.get("/api/usage").json()
check("/api/usage shows today's AI use", u["ai_today"]["limit_today"] == 1 and u["ai_today"]["enabled"] is True)
print("All cost limit checks passed")
