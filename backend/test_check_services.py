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
    for k in ["OPENAI_API_KEY", "OPENAI_MODEL", "FAL_KEY", "ELEVENLABS_API_KEY", "REPLICATE_API_TOKEN", "ACESTEP_API_URL", "DEMUCS_API_URL"]:
        os.environ.pop(k, None)
    os.environ.update(env)
    cs.results.clear()
    fn(*a)
    return cs.results[-1]


def check(name, cond):
    print(("PASS " if cond else "FAIL ") + name)
    if not cond:
        sys.exit(1)


check("no key is a skip", run(cs.check_openai, False) == "SKIP")
routes["https://api.openai.com/v1/models"] = lambda h: R(200, {"data": [{"id": "gpt-4o-mini"}]}) if h["Authorization"] == "Bearer good" else R(401)
check("OpenAI good key with the model passes", run(cs.check_openai, False, OPENAI_API_KEY="good") == "OK")
check("OpenAI bad key fails", run(cs.check_openai, False, OPENAI_API_KEY="bad") == "FAIL")
check("OpenAI model that's gone fails", run(cs.check_openai, False, OPENAI_API_KEY="good", OPENAI_MODEL="gpt-gone") == "FAIL")
routes["https://api.openai.com/v1/chat/completions"] = lambda h: R(200)
check("OpenAI tiny request passes with --spend", run(cs.check_openai, True, OPENAI_API_KEY="good") == "OK")

routes["https://api.fal.ai/v1/account/billing"] = lambda h: R(200, {"credits": {"current_balance": 4.2, "currency": "USD"}}) if h["Authorization"] == "Key good" else R(401)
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
print("All service checker checks passed")
