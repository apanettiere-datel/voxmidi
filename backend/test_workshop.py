"""
MIDI Workshop and analysis tests: the reference converter transcribes the
user's real audio when no stem separator is set up, keeps the detected tempo,
and the MIDI analyzer names a key instead of always saying Unknown.

Run from backend/ with:
    .venv/bin/python test_workshop.py
"""

import os
import sys
import tempfile
from pathlib import Path

os.environ["DEV_MODE"] = "true"
os.environ["SEPARATOR_PROVIDER"] = "mock"
sys.path.insert(0, str(Path(__file__).parent / "app"))

import numpy as np  # noqa: E402
import pretty_midi  # noqa: E402
import soundfile as sf  # noqa: E402

from pipelines.anticipatory_generator import reference_to_midi  # noqa: E402
from pipelines.midi_analyzer import estimate_key  # noqa: E402

SR = 22050
BPM = 100
CHORDS = [[57, 60, 64], [53, 57, 60], [48, 52, 55], [55, 59, 62]]  # Am F C G


def _riff_wav(path):
    spb = 60 / BPM
    out = np.zeros(int(SR * spb * 16) + SR)
    for bar, chord in enumerate(CHORDS):
        for beat in range(4):
            t0 = int((bar * 4 + beat) * spb * SR)
            n = int(spb * SR * 0.9)
            t = np.arange(n) / SR
            for p in chord:
                f = 440 * 2 ** ((p - 69) / 12)
                out[t0:t0 + n] += 0.15 * np.sin(2 * np.pi * f * t) * np.exp(-3 * t)
    sf.write(path, out, SR)


def test_reference_transcribes_real_audio():
    with tempfile.TemporaryDirectory() as tmp:
        wav = Path(tmp) / "riff.wav"
        _riff_wav(wav)
        pm = pretty_midi.PrettyMIDI(reference_to_midi(str(wav), tmp))
        notes = [n for i in pm.instruments for n in i.notes]
        assert notes, "reference gave no notes"
        played = {p % 12 for c in CHORDS for p in c}
        found = {n.pitch % 12 for n in notes}
        assert found <= played | {(p + 12) % 12 for p in played}, f"pitches not from the riff: {sorted(found - played)}"
        assert played <= found, f"missed pitches: {sorted(played - found)}"
        tempo = pm.get_tempo_changes()[1][0]
        assert abs(tempo - BPM) < 4, f"tempo {tempo} is not about {BPM}"
    print("  PASS: reference converts the real audio, every chord tone found, tempo kept")


def test_estimate_key():
    def song(pitches):
        pm = pretty_midi.PrettyMIDI()
        inst = pretty_midi.Instrument(0)
        for k, p in enumerate(pitches):
            inst.notes.append(pretty_midi.Note(80, p, k * 0.5, k * 0.5 + 0.5))
        pm.instruments.append(inst)
        return pm
    c_major = [60, 62, 64, 65, 67, 69, 71, 72, 67, 64, 60, 60]
    assert estimate_key(song(c_major)) == "C", estimate_key(song(c_major))
    a_minor = [57, 60, 64, 57, 59, 60, 62, 64, 57, 52, 57, 57]
    assert estimate_key(song(a_minor)) == "Am", estimate_key(song(a_minor))
    assert estimate_key(pretty_midi.PrettyMIDI()) == "Unknown"
    print("  PASS: key estimate names C major and A minor, Unknown when there are no notes")


if __name__ == "__main__":
    test_reference_transcribes_real_audio()
    test_estimate_key()
    print("=" * 55)
    print("All workshop tests passed.")
