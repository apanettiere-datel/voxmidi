"""Parse a MIDI file and return structured track data as JSON-serializable dicts."""

import pretty_midi
from typing import List, Dict, Any


def analyze_midi(midi_path: str) -> Dict[str, Any]:
    """
    Parse a MIDI file and return structured data for the frontend.

    Returns:
    {
        "tempo": 128,
        "duration": 32.5,
        "time_signature": "4/4",
        "key": "Am",
        "tracks": [
            {
                "name": "Melody",
                "program": 0,
                "channel": 0,
                "is_drum": false,
                "note_count": 64,
                "notes": [
                    {"pitch": 60, "start": 0.0, "end": 0.5, "velocity": 80},
                    ...
                ]
            }
        ]
    }
    """
    pm = pretty_midi.PrettyMIDI(midi_path)

    # Tempo
    tempos = pm.get_tempo_changes()
    tempo = int(round(float(tempos[1][0]))) if len(tempos[1]) > 0 else 120

    # Time signature
    ts = pm.time_signature_changes
    time_sig = f"{ts[0].numerator}/{ts[0].denominator}" if ts else "4/4"

    # Key estimation (PrettyMIDI has no key finder, so this always said Unknown)
    try:
        key_est = estimate_key(pm)
    except Exception:
        key_est = "Unknown"

    # Duration
    duration = pm.get_end_time()

    # Tracks
    tracks = []
    for instrument in pm.instruments:
        if len(instrument.notes) == 0:
            continue

        notes = [
            {
                "pitch": int(note.pitch),
                "start": round(float(note.start), 4),
                "end": round(float(note.end), 4),
                "velocity": int(note.velocity),
            }
            for note in sorted(instrument.notes, key=lambda n: n.start)
        ]

        tracks.append({
            "name": instrument.name or f"Track {len(tracks) + 1}",
            "program": int(instrument.program),
            "channel": 9 if instrument.is_drum else len(tracks),
            "is_drum": bool(instrument.is_drum),
            "note_count": len(notes),
            "notes": notes,
        })

    return {
        "tempo": tempo,
        "duration": round(duration, 2),
        "time_signature": time_sig,
        "key": key_est,
        "tracks": tracks,
    }


_NAMES = ["C", "C#", "D", "Eb", "E", "F", "F#", "G", "Ab", "A", "Bb", "B"]
# Krumhansl-Kessler key profiles
_MAJOR = [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88]
_MINOR = [6.33, 2.68, 3.52, 5.38, 2.60, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17]


def estimate_key(pm) -> str:
    """Best-matching major or minor key for the pitched notes, e.g. "Am" or "C"."""
    hist = [0.0] * 12
    for inst in pm.instruments:
        if inst.is_drum:
            continue
        for n in inst.notes:
            hist[n.pitch % 12] += max(0.05, n.end - n.start)
    if sum(hist) == 0:
        return "Unknown"

    def corr(a, b):
        ma, mb = sum(a) / 12, sum(b) / 12
        num = sum((x - ma) * (y - mb) for x, y in zip(a, b))
        den = (sum((x - ma) ** 2 for x in a) * sum((y - mb) ** 2 for y in b)) ** 0.5
        return num / den if den else 0.0

    best, name = -2.0, "Unknown"
    for tonic in range(12):
        rotated = hist[tonic:] + hist[:tonic]
        for profile, suffix in ((_MAJOR, ""), (_MINOR, "m")):
            c = corr(rotated, profile)
            if c > best:
                best, name = c, _NAMES[tonic] + suffix
    return name
