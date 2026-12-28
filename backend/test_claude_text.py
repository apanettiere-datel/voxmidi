"""
Enhance prompt, AI lyrics and the MIDI Workshop plan run on Claude Haiku.
A stand-in replaces the Anthropic client, so no real call is made.

Run from backend/ with:
    .venv/bin/python test_claude_text.py
"""

import json
import os
import sys
import tempfile
from pathlib import Path
from types import SimpleNamespace

os.environ["DEV_MODE"] = "true"
os.environ.setdefault("VOXMIDI_DATA_DIR", tempfile.mkdtemp())
sys.path.insert(0, str(Path(__file__).parent / "app"))
os.chdir(Path(__file__).parent / "app")

from fastapi.testclient import TestClient  # noqa: E402

from pipelines import claude_text  # noqa: E402
from pipelines import anticipatory_generator as gen  # noqa: E402
from database import init_db  # noqa: E402
from main import app  # noqa: E402

init_db()
calls = []
reply = {"text": "", "stop": "end_turn"}


class FakeMessages:
    def create(self, **kw):
        calls.append(kw)
        return SimpleNamespace(
            stop_reason=reply["stop"],
            content=[SimpleNamespace(type="thinking", thinking=""), SimpleNamespace(type="text", text=reply["text"])],
            usage=SimpleNamespace(input_tokens=10, output_tokens=5),
        )


claude_text._client = lambda: SimpleNamespace(messages=FakeMessages())
client = TestClient(app)


def check(name, cond):
    print(("PASS " if cond else "FAIL ") + name)
    if not cond:
        sys.exit(1)


# Without a key the features say so clearly
os.environ.pop("ANTHROPIC_API_KEY", None)
r = client.post("/api/enhance-prompt", data={"rough_prompt": "sad piano"})
check("no key: Enhance prompt answers 503 with a clear message", r.status_code == 503 and "ANTHROPIC_API_KEY" in r.json()["detail"])
check("no key: the Workshop plan falls back to a genre default", gen._get_composition_plan("x", "pop") == gen._default_plan("pop"))
check("no key: nothing was sent", calls == [])

os.environ["ANTHROPIC_API_KEY"] = "test"

reply["text"] = "  A slow, aching piano ballad.  "
r = client.post("/api/enhance-prompt", data={"rough_prompt": "sad piano", "genre": "ballad"})
check("Enhance prompt returns Claude's text, trimmed", r.status_code == 200 and r.json() == {"enhanced_prompt": "A slow, aching piano ballad."})
c = calls[-1]
check("it uses Claude Haiku at low effort", c["model"] == "claude-haiku-5-5" and c["output_config"] == {"effort": "low"})
check("no temperature or other sampling settings are sent", not any(k in c for k in ("temperature", "top_p", "top_k")))
check("the genre reaches the instructions", "ballad" in c["system"] and c["messages"][0]["content"] == "sad piano")

reply["text"] = "[Verse 1]\nLine one\n[Chorus]\nLine two"
r = client.post("/api/ai-generate-lyrics", data={"theme": "rain", "genre": "rock", "mood": "hopeful"})
check("AI lyrics returns Claude's lyrics", r.status_code == 200 and r.json()["lyrics"].startswith("[Verse 1]"))
check("theme, genre and mood are all used", "rock" in calls[-1]["messages"][0]["content"] and "rain" in calls[-1]["messages"][0]["content"] and "hopeful" in calls[-1]["system"])

reply["stop"] = "refusal"
r = client.post("/api/ai-generate-lyrics", data={"theme": "rain"})
check("a refusal becomes a readable 502", r.status_code == 502 and "didn't write" in r.json()["detail"])
reply["stop"] = "max_tokens"
r = client.post("/api/enhance-prompt", data={"rough_prompt": "x"})
check("an incomplete reply becomes a readable 502", r.status_code == 502)
reply["stop"] = "end_turn"

# Workshop plan: schema enforced by the API, ranges enforced here
plan = {"tempo": 999, "key": "Am", "time_signature": "4/4", "bars": 2, "chord_progression": ["Am", "F", "C", "G"],
        "drum_pattern": "lo-fi", "bass_style": "syncopated", "piano_style": "arpeggiated",
        "instruments": ["drums", "bass", "piano", "piano"], "density": "sparse", "mood": "dreamy"}
reply["text"] = json.dumps(plan)
got = gen._get_composition_plan("late night lo-fi", "lo-fi")
check("the plan asks for the JSON schema", calls[-1]["output_config"]["format"]["type"] == "json_schema")
check("tempo and bars are pulled into range", got["tempo"] == 200 and got["bars"] == 4)
check("the rest of the plan is kept, duplicates dropped", got["key"] == "Am" and got["instruments"] == ["drums", "bass", "piano"] and got["mood"] == "dreamy")

reply["text"] = "not json"
check("an unreadable plan falls back to the default", gen._get_composition_plan("x", "pop") == gen._default_plan("pop"))

# And the whole Workshop text-to-MIDI path still makes a MIDI file
reply["text"] = json.dumps({**plan, "tempo": 90, "bars": 8})
with tempfile.TemporaryDirectory() as d:
    midi = gen.generate_midi("late night lo-fi", "lo-fi", job_dir=d)
    import pretty_midi
    pm = pretty_midi.PrettyMIDI(midi)
    notes = sum(len(i.notes) for i in pm.instruments)
    check("a Workshop MIDI file is written from Claude's plan", notes > 0 and round(pm.get_tempo_changes()[1][0]) == 90)

print("All Claude writing checks passed")
