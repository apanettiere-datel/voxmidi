"""Render a MIDI file to a short audio preview for the browser.

Uses FluidSynth with the General MIDI soundfont when it is installed (the
Docker images install both), otherwise a plain built-in synth so a preview
always plays. Output is a mono MP3 when ffmpeg is available, else a WAV.
"""
import shutil
import subprocess
import tempfile
from pathlib import Path

import numpy as np
import pretty_midi
import soundfile as sf

from pipelines.part_render import soundfont_path

SR = 22050
MAX_SECONDS = 240


def _synth(pm: pretty_midi.PrettyMIDI) -> np.ndarray:
    end = min(pm.get_end_time(), MAX_SECONDS) + 1.0
    y = np.zeros(int(end * SR), np.float32)
    rng = np.random.default_rng(0)
    for inst in pm.instruments:
        for n in inst.notes:
            if n.start >= end - 1.0:
                continue
            a = int(n.start * SR)
            if inst.is_drum:
                d = 0.12 if n.pitch in (35, 36) else 0.08
                t = np.arange(int(d * SR)) / SR
                if n.pitch in (35, 36):  # kick
                    tone = np.sin(2 * np.pi * (60 + 60 * np.exp(-t * 40)) * t)
                else:
                    tone = rng.normal(0, 0.4, len(t))
                tone *= np.exp(-t * 30) * (n.velocity / 127) * 0.5
            else:
                d = min(4.0, max(0.05, n.end - n.start))
                t = np.arange(int(d * SR)) / SR
                f = 440 * 2 ** ((n.pitch - 69) / 12)
                tone = sum((0.5 ** h) * np.sin(2 * np.pi * f * (h + 1) * t) for h in range(3))
                tone *= np.minimum(1, t / 0.005) * np.exp(-t * 1.5) * (n.velocity / 127) * 0.25
            b = min(len(y), a + len(tone))
            if a < len(y):
                y[a:b] += tone[: b - a].astype(np.float32)
    return y


def render_preview(midi_path: str, out_dir: str) -> Path:
    """Render midi_path and return the preview file path (preview.mp3 or preview.wav)."""
    out = Path(out_dir)
    out.mkdir(parents=True, exist_ok=True)
    pm = pretty_midi.PrettyMIDI(str(midi_path))
    if not pm.instruments or pm.get_end_time() <= 0:
        raise ValueError("This MIDI file has no notes to play.")
    with tempfile.TemporaryDirectory() as tmp:
        wav = Path(tmp) / "preview.wav"
        sf2 = soundfont_path()
        if sf2 and shutil.which("fluidsynth"):
            subprocess.run(["fluidsynth", "-ni", "-q", "-g", "0.7", "-r", str(SR), "-F", str(wav), sf2, str(midi_path)],
                           check=True, capture_output=True, timeout=300)
            y, _ = sf.read(str(wav), dtype="float32", always_2d=True)
            y = y.mean(axis=1)[: MAX_SECONDS * SR]
        else:
            y = _synth(pm)
        peak = float(np.max(np.abs(y))) or 1.0
        y = (y / peak * 0.89).astype(np.float32)
        sf.write(str(wav), y, SR, subtype="PCM_16")
        if shutil.which("ffmpeg"):
            mp3 = out / "preview.mp3"
            subprocess.run(["ffmpeg", "-y", "-loglevel", "error", "-i", str(wav), "-ac", "1", "-b:a", "96k", str(mp3)],
                           check=True, capture_output=True, timeout=120)
            return mp3
        dest = out / "preview.wav"
        shutil.copy(wav, dest)
        return dest
