"""
The service checker reads each service's free key-check answer correctly,
without any real network call. Run from backend/ with:
    .venv/bin/python test_check_services.py
"""

import os
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent / "app"))
os.environ["DEV_MODE"] = "true"

import check_services as cs  # noqa: E402


class R:
    def __init__(self, code, body=None, text=""):
        self.status_code, self._body, self.text = code, body or {}, text

    def json(self):
        return self._body


routes = {}
cs.get = lambda url, headers=None: routes[url.split("?")[0]](headers or {})
cs.httpx.post = lambda url, headers=None, timeout=None, json=None: routes[url](headers or {})


def run(fn, *a, **env):
    for k in ["FAL_KEY", "ELEVENLABS_API_KEY", "REPLICATE_API_TOKEN", "ACESTEP_API_URL", "DEMUCS_API_URL"]:
        os.environ.pop(k, None)
    os.environ.update(env)
    cs.results.clear()
    fn(*a)
    return cs.results[-1]


def check(name, cond):
    print(("PASS " if cond else "FAIL ") + name)
    if not cond:
        sys.exit(1)


routes["https://api.fal.ai/v1/account/billing"] = lambda h: R(200, {"credits": {"current_balance": 4.2, "currency": "USD"}}) if h["Authorization"] == "Key good" else R(401)
check("no key is a skip", run(cs.check_fal) == "SKIP")
check("fal good key passes", run(cs.check_fal, FAL_KEY="good") == "OK")
check("fal bad key fails", run(cs.check_fal, FAL_KEY="bad") == "FAIL")

routes["https://api.elevenlabs.io/v1/user/subscription"] = lambda h: R(200, {"tier": "creator", "character_count": 10, "character_limit": 100}) if h["xi-api-key"] == "good" else R(401)
check("ElevenLabs good key passes", run(cs.check_eleven, ELEVENLABS_API_KEY="good") == "OK")
check("ElevenLabs bad key fails", run(cs.check_eleven, ELEVENLABS_API_KEY="bad") == "FAIL")

from pipelines.separator import REPLICATE_DEMUCS  # noqa: E402
owner, version = REPLICATE_DEMUCS.split(":")
routes["https://api.replicate.com/v1/account"] = lambda h: R(200) if h["Authorization"] == "Bearer good" else R(401)
routes[f"https://api.replicate.com/v1/models/{owner}/versions/{version}"] = lambda h: R(200)
check("Replicate good token and published model passes", run(cs.check_replicate, REPLICATE_API_TOKEN="good") == "OK")
routes[f"https://api.replicate.com/v1/models/{owner}/versions/{version}"] = lambda h: R(404)
check("Replicate model version gone fails", run(cs.check_replicate, REPLICATE_API_TOKEN="good") == "FAIL")

routes["http://pc:8001/health"] = lambda h: R(200)
check("ACE-Step health passes", run(cs.check_local, "ACE", "ACESTEP_API_URL", "ACESTEP_API_KEY", ACESTEP_API_URL="http://pc:8001") == "OK")
routes["http://pc:8002/health"] = lambda h: R(404)
check("Demucs without a health page still counts as reachable",
      run(cs.check_local, "Demucs", "DEMUCS_API_URL", "DEMUCS_API_KEY", False, DEMUCS_API_URL="http://pc:8002") == "OK")
check("Sign-in is a skip in dev mode", run(cs.check_clerk) == "SKIP")

# Claude: one key, the composer model and the Haiku writer
import asyncio  # noqa: E402
import anthropic  # noqa: E402
from pipelines.claude_composer import MODEL as COMPOSER  # noqa: E402
from pipelines.claude_text import MODEL as WRITER  # noqa: E402


class FakeModels:
    def __init__(self, ids):
        self.ids = ids

    async def _gen(self):
        for i in self.ids:
            yield type("M", (), {"id": i})

    def list(self):
        return self._gen()


class FakeClaude:
    ids = []

    def __init__(self, **kw):
        self.models = FakeModels(FakeClaude.ids)


real = anthropic.AsyncAnthropic
anthropic.AsyncAnthropic = FakeClaude
os.environ["ANTHROPIC_API_KEY"] = "x"
FakeClaude.ids = [COMPOSER, WRITER]
cs.results.clear(); asyncio.run(cs.check_claude(False))
check("Claude key with both models passes for both", cs.results == ["OK", "OK"])
FakeClaude.ids = [COMPOSER]
cs.results.clear(); asyncio.run(cs.check_claude(False))
check("a missing Haiku model fails that line only", cs.results == ["OK", "FAIL"])
os.environ.pop("ANTHROPIC_API_KEY")
cs.results.clear(); asyncio.run(cs.check_claude(False))
check("no Claude key is a skip", cs.results == ["SKIP"])
anthropic.AsyncAnthropic = real
print("All service checker checks passed")
