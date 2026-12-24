"""
Audio previews of MIDI results, and the download guards.

Run from backend/ with:
    .venv/bin/python test_preview.py
"""

import io
import os
import sys
import tempfile
from pathlib import Path

os.environ["DEV_MODE"] = "true"
os.environ.setdefault("VOXMIDI_DATA_DIR", tempfile.mkdtemp())
sys.path.insert(0, str(Path(__file__).parent / "app"))

import pretty_midi  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402

from main import app  # noqa: E402
from routers.generate import MIDI_STORE  # noqa: E402
from database import DATA_DIR  # noqa: E402
from pipelines.preview import render_preview  # noqa: E402

client = TestClient(app)


def _midi_bytes():
    pm = pretty_midi.PrettyMIDI(initial_tempo=100)
    keys = pretty_midi.Instrument(0)
    drums = pretty_midi.Instrument(0, is_drum=True)
    for i in range(8):
        keys.notes.append(pretty_midi.Note(90, 60 + (i % 3) * 4, i * 0.5, i * 0.5 + 0.45))
        drums.notes.append(pretty_midi.Note(100, 36 if i % 2 == 0 else 38, i * 0.5, i * 0.5 + 0.1))
    pm.instruments += [keys, drums]
    buf = io.BytesIO()
    pm.write(buf)
    return buf.getvalue()


def test_render_preview():
    with tempfile.TemporaryDirectory() as tmp:
        mid = Path(tmp) / "a.mid"
        mid.write_bytes(_midi_bytes())
        out = render_preview(str(mid), tmp)
        assert out.exists() and out.stat().st_size > 5000, out
    print("  PASS: a MIDI file renders to an audio preview")


def test_preview_endpoints():
    r = client.post("/api/preview", files={"midi": ("a.mid", _midi_bytes(), "audio/midi")})
    assert r.status_code == 200 and r.headers["content-type"] in ("audio/mpeg", "audio/wav"), r.text[:200]
    r = client.post("/api/preview", files={"midi": ("a.mid", b"not midi", "audio/midi")})
    assert r.status_code == 400, r.status_code
    job = "pv123456"
    (MIDI_STORE / job).mkdir(parents=True, exist_ok=True)
    (MIDI_STORE / job / "final.mid").write_bytes(_midi_bytes())
    r = client.get(f"/api/preview/{job}")
    assert r.status_code == 200 and len(r.content) > 5000, r.status_code
    assert any((MIDI_STORE / job / n).exists() for n in ("preview.mp3", "preview.wav")), "preview not cached"
    assert client.get("/api/preview/nosuchjob").status_code == 404
    print("  PASS: /api/preview renders an upload, a saved job (cached), and 404s unknown jobs")


def test_download_cannot_leave_the_job_folder():
    (DATA_DIR / "secret.txt").write_text("database stand-in")
    MIDI_STORE.mkdir(parents=True, exist_ok=True)
    for url in ["/api/download/%2E%2E/secret.txt", "/api/download/..%2F..%2Fsecret.txt/x", "/api/download/abc/..%2Fsecret.txt",
                "/api/preview/%2E%2E", "/api/workshop/download/x/%2E%2E"]:
        r = client.get(url)
        assert r.status_code == 404 and "database stand-in" not in r.text, (url, r.status_code)
    job = "dl123456"
    (MIDI_STORE / job).mkdir(parents=True, exist_ok=True)
    (MIDI_STORE / job / "final.mid").write_bytes(_midi_bytes())
    assert client.get(f"/api/download/{job}/final.mid").status_code == 200
    print("  PASS: download URLs cannot walk out of the job folder; normal downloads still work")


if __name__ == "__main__":
    test_render_preview()
    test_preview_endpoints()
    test_download_cannot_leave_the_job_folder()
    print("=" * 55)
    print("All preview tests passed.")
