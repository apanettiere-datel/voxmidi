"""Studio endpoints: write a project, rewrite one part, analyze a riff.

All three are synchronous: the composer runs in milliseconds and riff
analysis in a couple of seconds, so none of them go through the job store.

Bad input always comes back as 400 with a readable detail, never 422 or 500.
"""

import json
import random
import uuid
from pathlib import Path
from typing import List, Optional

from fastapi import APIRouter, Depends, HTTPException, Request, UploadFile, File, Form
from pydantic import BaseModel, Field, ValidationError, field_validator
from sqlalchemy import update
from sqlalchemy.orm import Session

from database import get_db, User
from middleware.auth import get_current_user
from pipelines.composer import (
    GENRES, FEELS, SECTION_KINDS, TRACK_IDS, BEATS_PER_BAR,
    compose, write_track, read_prompt, parse_key, parse_chord, normalize_groove,
)
from .generate import UPLOAD_DIR
import cost_guard

router = APIRouter()

MAX_TOTAL_BARS = 256
MAX_RIFF_BYTES = 25 * 1024 * 1024


def _check_key(v):
    if v is not None and parse_key(v) is None:
        raise ValueError(f"unknown key {v!r}")
    return v


def _check_chords(v):
    if v is None:
        return v
    bad = [c for c in v if parse_chord(c) is None]
    if bad:
        raise ValueError(f"unknown chords {bad[:3]}")
    return v


def _check_groove(v):
    if v is not None and any(not (0 <= x < BEATS_PER_BAR) for x in v):
        raise ValueError(f"kick positions must be beats inside one bar, 0 to under {BEATS_PER_BAR}")
    return v


class StructureSection(BaseModel):
    kind: str
    bars: int = Field(..., ge=1, le=64)

    @field_validator("kind")
    @classmethod
    def _kind(cls, v):
        if v not in SECTION_KINDS:
            raise ValueError(f"kind must be one of {list(SECTION_KINDS)}")
        return v


class ComposeRequest(BaseModel):
    prompt: str = Field("", max_length=500)
    genre: Optional[str] = None
    feel: Optional[str] = None
    tempo: Optional[int] = Field(None, ge=40, le=240)
    key: Optional[str] = Field(None, max_length=12)
    chords: Optional[List[str]] = Field(None, min_length=1, max_length=32)
    fills: bool = True
    groove: Optional[List[float]] = Field(None, min_length=1, max_length=16)
    structure: Optional[List[StructureSection]] = Field(None, min_length=1, max_length=32)

    @field_validator("groove")
    @classmethod
    def _groove(cls, v):
        return _check_groove(v)

    @field_validator("structure")
    @classmethod
    def _structure(cls, v):
        if v is not None and sum(s.bars for s in v) > MAX_TOTAL_BARS:
            raise ValueError(f"at most {MAX_TOTAL_BARS} bars in total")
        return v

    @field_validator("genre")
    @classmethod
    def _genre(cls, v):
        if v is not None and v not in GENRES:
            raise ValueError(f"genre must be one of {sorted(GENRES)}")
        return v

    @field_validator("feel")
    @classmethod
    def _feel(cls, v):
        if v is not None and v not in FEELS:
            raise ValueError(f"feel must be one of {list(FEELS)}")
        return v

    @field_validator("key")
    @classmethod
    def _key(cls, v):
        return _check_key(v)

    @field_validator("chords")
    @classmethod
    def _chords(cls, v):
        return _check_chords(v)


class SectionIn(BaseModel):
    id: str = Field(..., min_length=1, max_length=40)
    kind: str
    bars: int = Field(..., ge=1, le=64)
    chords: List[str] = Field(..., min_length=1, max_length=32)

    @field_validator("kind")
    @classmethod
    def _kind(cls, v):
        if v not in SECTION_KINDS:
            raise ValueError(f"kind must be one of {list(SECTION_KINDS)}")
        return v

    @field_validator("chords")
    @classmethod
    def _chords(cls, v):
        return _check_chords(v)


class RegenerateRequest(BaseModel):
    track: str
    key: str = Field(..., max_length=12)
    genre: str
    feel: Optional[str] = None
    sections: List[SectionIn] = Field(..., min_length=1, max_length=32)
    start_beat: Optional[float] = Field(None, ge=0)
    end_beat: Optional[float] = Field(None, gt=0)
    seed: int = Field(..., ge=0, le=2 ** 31 - 1)
    fills: bool = True
    groove: Optional[List[float]] = Field(None, min_length=1, max_length=16)

    @field_validator("groove")
    @classmethod
    def _groove(cls, v):
        return _check_groove(v)

    @field_validator("track")
    @classmethod
    def _track(cls, v):
        if v not in TRACK_IDS:
            raise ValueError(f"track must be one of {list(TRACK_IDS)}")
        return v

    @field_validator("genre")
    @classmethod
    def _genre(cls, v):
        if v not in GENRES:
            raise ValueError(f"genre must be one of {sorted(GENRES)}")
        return v

    @field_validator("feel")
    @classmethod
    def _feel(cls, v):
        if v is not None and v not in FEELS:
            raise ValueError(f"feel must be one of {list(FEELS)}")
        return v

    @field_validator("key")
    @classmethod
    def _key(cls, v):
        return _check_key(v)


async def _parse(request: Request, model):
    """Parse a JSON body into `model`, turning every failure into a 400."""
    try:
        body = await request.json()
    except (json.JSONDecodeError, UnicodeDecodeError):
        raise HTTPException(status_code=400, detail="Body must be JSON")
    if not isinstance(body, dict):
        raise HTTPException(status_code=400, detail="Body must be a JSON object")
    try:
        return model.model_validate(body)
    except ValidationError as exc:
        first = exc.errors()[0]
        where = ".".join(str(p) for p in first.get("loc", ())) or "body"
        msg = first.get("msg", "invalid").removeprefix("Value error, ")
        raise HTTPException(status_code=400, detail=f"{where}: {msg}")


@router.post("/studio/compose")
async def studio_compose(
    request: Request,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """Write a new project from a description. Counts as one song against the monthly limit."""
    req = await _parse(request, ComposeRequest)

    heard = read_prompt(req.prompt)
    seed = random.randint(0, 2 ** 31 - 1)
    project = compose(
        genre=req.genre or heard["genre"],
        feel=req.feel or heard["feel"],
        tempo=req.tempo or heard["tempo"],
        key=req.key or heard["key"],
        seed=seed,
        chords=req.chords,
        fills=req.fills,
        groove=req.groove,
        mode=heard["mode"],
        structure=[s.model_dump() for s in req.structure] if req.structure else None,
    )

    # Charge one song only if the user is under their limit, in one statement,
    # so two concurrent requests can't both slip under it.
    result = db.execute(
        update(User)
        .where(User.id == current_user.id, User.usage_count < User.usage_limit)
        .values(usage_count=User.usage_count + 1)
    )
    db.commit()
    if result.rowcount != 1:
        raise HTTPException(status_code=429, detail=f"Monthly limit of {current_user.usage_limit} songs reached")
    db.refresh(current_user)

    project["id"] = str(uuid.uuid4())[:8]
    project["prompt"] = req.prompt
    project["heard"] = heard
    project["usage"] = {"used": current_user.usage_count, "limit": current_user.usage_limit}
    print(f"[studio] compose user={current_user.id} genre={project['genre']} tempo={project['tempo']} key={project['key']}")
    return project


@router.post("/studio/regenerate")
async def studio_regenerate(
    request: Request,
    current_user: User = Depends(get_current_user),
):
    """Rewrite one part, optionally only inside [start_beat, end_beat). Free: no usage is counted."""
    req = await _parse(request, RegenerateRequest)

    sections = [s.model_dump() for s in req.sections]
    total_beats = sum(s["bars"] for s in sections) * BEATS_PER_BAR
    if total_beats > MAX_TOTAL_BARS * BEATS_PER_BAR:
        raise HTTPException(status_code=400, detail=f"sections: at most {MAX_TOTAL_BARS} bars in total")
    start = req.start_beat if req.start_beat is not None else 0.0
    end = req.end_beat if req.end_beat is not None else float(total_beats)
    if end <= start:
        raise HTTPException(status_code=400, detail="end_beat must be after start_beat")

    notes = write_track(req.track, sections, parse_key(req.key), req.genre, req.feel, req.seed, req.fills,
                        normalize_groove(req.groove))
    notes = [n for n in notes if start <= n["t"] < end]
    return {"track": req.track, "start_beat": start, "end_beat": end, "notes": notes}


@router.post("/studio/analyze-riff")
async def studio_analyze_riff(
    riff: Optional[UploadFile] = File(None),
    tempo: Optional[str] = Form(None),
    start: Optional[str] = Form(None),
    instrument: Optional[str] = Form(None),
    current_user: User = Depends(get_current_user),
):
    """Detect tempo, bar 1, key, per-bar chords and strum accents in a riff recording."""
    from pipelines.transcriber import _ensure_wav
    from pipelines.riff_analysis import analyze_riff

    if riff is None:
        raise HTTPException(status_code=400, detail="riff: an audio file is required")
    # What was recorded: a harmonic riff (guitar, keys), a bass line, a vocal or drums
    kind = (instrument or "harmonic").strip().lower()
    if kind not in ("harmonic", "bass", "vocals", "drums"):
        raise HTTPException(status_code=400, detail="instrument: must be harmonic, bass, vocals or drums")
    # Optional click grid for takes recorded to the app's metronome
    tempo_hint = start_hint = None
    try:
        if tempo not in (None, ""):
            tempo_hint = float(tempo)
        if start not in (None, ""):
            start_hint = float(start)
    except ValueError:
        raise HTTPException(status_code=400, detail="tempo and start must be numbers")
    if tempo_hint is not None and not (40 <= tempo_hint <= 240):
        raise HTTPException(status_code=400, detail="tempo: must be 40-240")
    if start_hint is not None and not (0 <= start_hint <= 30):
        raise HTTPException(status_code=400, detail="start: must be 0-30 seconds")
    data = await riff.read()
    if not data:
        raise HTTPException(status_code=400, detail="riff: the file is empty")
    if len(data) > MAX_RIFF_BYTES:
        raise HTTPException(status_code=400, detail="riff: keep recordings under 25 MB")

    job_id = str(uuid.uuid4())[:8]
    job_dir = UPLOAD_DIR / job_id
    job_dir.mkdir(parents=True, exist_ok=True)
    suffix = Path(riff.filename or "riff.webm").suffix or ".webm"
    raw_path = job_dir / f"riff{suffix}"
    raw_path.write_bytes(data)

    try:
        wav_path = _ensure_wav(str(raw_path))
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"riff: cannot read audio ({exc})")
    try:
        if kind == "harmonic":
            result = analyze_riff(wav_path, tempo_hint=tempo_hint, start_hint=start_hint)
            result["kind"] = "harmonic"
        else:
            from pipelines.part_analysis import analyze_part
            result = analyze_part(wav_path, kind, tempo_hint=tempo_hint, start_hint=start_hint)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))
    print(f"[studio] analyze-riff user={current_user.id} tempo={result['tempo']} key={result['key']} bars={result['bars']}")
    return result


# ─── AI drums ────────────────────────────────────────────────────────────────

class DrumNote(BaseModel):
    p: int
    t: float = Field(..., ge=0)
    d: float = Field(0.1, gt=0, le=16)
    v: int = Field(..., ge=1, le=127)


class AiDrumsRequest(BaseModel):
    tempo: int = Field(..., ge=40, le=240)
    total_beats: int = Field(..., ge=4, le=MAX_TOTAL_BARS * BEATS_PER_BAR)
    notes: List[DrumNote] = Field(..., min_length=1, max_length=20000)
    style: str
    strength: float = Field(0.5, ge=0.2, le=0.9)

    @field_validator("style")
    @classmethod
    def _style(cls, v):
        from pipelines.drum_ai import STYLES
        if v not in STYLES:
            raise ValueError(f"style must be one of {list(STYLES)}")
        return v


def _run_ai_drums(job_id: str, req: dict, user_id: str, charged: bool):
    from pipelines.drum_ai import make_ai_drums
    from .generate import MIDI_STORE, _persist_files
    from .jobs import update_job, get_job

    job_dir = UPLOAD_DIR / job_id
    job_dir.mkdir(parents=True, exist_ok=True)

    def progress(pct, status):
        if (get_job(job_id) or {}).get("status") == "cancelled":
            raise RuntimeError("cancelled")
        update_job(job_id, {"status": status, "progress": pct})

    try:
        result = make_ai_drums(req["notes"], req["tempo"], req["total_beats"], req["style"], req["strength"], job_dir, progress)
        _persist_files(job_dir, MIDI_STORE / job_id)
        result["audio_url"] = f"/api/download/{job_id}/{result.pop('file')}"
        update_job(job_id, {"status": "complete", "progress": 100, "result": result})
        print(f"[studio] ai drums job={job_id} provider={result['provider']} match={result['match']}% offset={result['offset_ms']}ms")
    except Exception as exc:
        # A failed or rejected render doesn't cost the user a song
        if charged:
            from database import SessionLocal
            db = SessionLocal()
            try:
                db.execute(update(User).where(User.id == user_id, User.usage_count > 0).values(usage_count=User.usage_count - 1))
                db.commit()
            finally:
                db.close()
        cancelled = str(exc) == "cancelled"
        update_job(job_id, {"status": "cancelled" if cancelled else "error", "message": None if cancelled else str(exc)})
        print(f"[studio] ai drums job={job_id} failed: {exc}")


@router.post("/studio/drums/ai")
async def studio_ai_drums(
    request: Request,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """Re-skin the song's drum pattern into real drums. With a live provider this counts as one song."""
    from pipelines.drum_ai import provider_name, DRUM_PITCHES
    from .jobs import set_job, try_start

    req = await _parse(request, AiDrumsRequest)
    bad = [n.p for n in req.notes if n.p not in DRUM_PITCHES]
    if bad:
        raise HTTPException(status_code=400, detail=f"notes: unknown drum pitches {sorted(set(bad))[:5]}")
    if any(n.t >= req.total_beats for n in req.notes):
        raise HTTPException(status_code=400, detail="notes: every note must start before total_beats")

    provider = provider_name()
    charged = provider != "mock"
    if charged:
        result = db.execute(
            update(User)
            .where(User.id == current_user.id, User.usage_count < User.usage_limit)
            .values(usage_count=User.usage_count + 1)
        )
        db.commit()
        if result.rowcount != 1:
            raise HTTPException(status_code=429, detail=f"Monthly limit of {current_user.usage_limit} songs reached")
        cost_guard.charge(current_user.id, "drums_ai")

    job_id = str(uuid.uuid4())[:8]
    set_job(job_id, {"status": "queued", "progress": 0})
    payload = req.model_dump()
    started = try_start(job_id, _run_ai_drums, (job_id, payload, current_user.id, charged))
    return {"job_id": job_id, "status": "processing" if started else "queued", "provider": provider}


# ─── Real instruments: bass, guitar, keys, lead ─────────────────────────────

class PartNote(BaseModel):
    p: int = Field(..., ge=0, le=127)
    t: float = Field(..., ge=0)
    d: float = Field(..., gt=0, le=64)
    v: int = Field(..., ge=1, le=127)


class RealPartRequest(BaseModel):
    part: str
    style: str
    tempo: int = Field(..., ge=40, le=240)
    total_beats: int = Field(..., ge=4, le=MAX_TOTAL_BARS * BEATS_PER_BAR)
    notes: List[PartNote] = Field(..., min_length=1, max_length=20000)
    polish: bool = False
    strength: float = Field(0.4, ge=0.2, le=0.9)

    @field_validator("part")
    @classmethod
    def _part(cls, v):
        from pipelines.part_render import PART_STYLES
        if v not in PART_STYLES:
            raise ValueError(f"part must be one of {list(PART_STYLES)}")
        return v


class CoverPartRequest(RealPartRequest):
    """Same shape as a real-part render (polish is ignored); strength here is ACE-Step's
    audio_cover_strength: 1.0 keeps the written notes, lower lets the AI drift.
    vibe is the user's own sound words, replacing the style's stock description."""
    strength: float = Field(1.0, ge=0.3, le=1.0)
    vibe: str = Field("", max_length=300)


def _run_real_part(job_id: str, req: dict, user_id: str, charged: bool):
    from pipelines.part_render import make_real_part
    from .generate import MIDI_STORE, _persist_files
    from .jobs import update_job, get_job

    job_dir = UPLOAD_DIR / job_id
    job_dir.mkdir(parents=True, exist_ok=True)

    def progress(pct, status):
        if (get_job(job_id) or {}).get("status") == "cancelled":
            raise RuntimeError("cancelled")
        update_job(job_id, {"status": status, "progress": pct})

    try:
        result = make_real_part(req["part"], req["style"], req["notes"], req["tempo"], req["total_beats"],
                                req["polish"], req["strength"], job_dir, progress)
        _persist_files(job_dir, MIDI_STORE / job_id)
        result["audio_url"] = f"/api/download/{job_id}/{result.pop('file')}"
        update_job(job_id, {"status": "complete", "progress": 100, "result": result})
        print(f"[studio] real part job={job_id} {req['part']}/{req['style']} polish={req['polish']} provider={result['provider']} match={result['match']}%")
    except Exception as exc:
        if charged:
            from database import SessionLocal
            db = SessionLocal()
            try:
                db.execute(update(User).where(User.id == user_id, User.usage_count > 0).values(usage_count=User.usage_count - 1))
                db.commit()
            finally:
                db.close()
        cancelled = str(exc) == "cancelled"
        update_job(job_id, {"status": "cancelled" if cancelled else "error", "message": None if cancelled else str(exc)})
        print(f"[studio] real part job={job_id} failed: {exc}")


def _run_cover_part(job_id: str, req: dict, user_id: str):
    from pipelines.part_render import make_cover_part
    from .generate import MIDI_STORE, _persist_files
    from .jobs import update_job, get_job

    job_dir = UPLOAD_DIR / job_id
    job_dir.mkdir(parents=True, exist_ok=True)

    def progress(pct, status):
        if (get_job(job_id) or {}).get("status") == "cancelled":
            raise RuntimeError("cancelled")
        update_job(job_id, {"status": status, "progress": pct})

    try:
        result = make_cover_part(req["part"], req["style"], req["notes"], req["tempo"], req["total_beats"],
                                 req["strength"], job_dir, progress, vibe=req.get("vibe", ""))
        _persist_files(job_dir, MIDI_STORE / job_id)
        result["audio_url"] = f"/api/download/{job_id}/{result.pop('file')}"
        update_job(job_id, {"status": "complete", "progress": 100, "result": result})
        print(f"[studio] cover part job={job_id} {req['part']}/{req['style']} strength={req['strength']} provider={result['provider']} match={result['match']}%")
    except Exception as exc:
        cancelled = str(exc) == "cancelled"
        update_job(job_id, {"status": "cancelled" if cancelled else "error", "message": None if cancelled else str(exc)})
        print(f"[studio] cover part job={job_id} failed: {exc}")


@router.post("/studio/parts/cover")
async def studio_cover_part(
    request: Request,
    current_user: User = Depends(get_current_user),
):
    """Re-play a MIDI part with AI sound (ACE-Step cover). Always free; runs on the local GPU."""
    from pipelines.part_render import PART_STYLES
    from pipelines.band import provider_name as band_provider
    from .jobs import set_job, try_start

    req = await _parse(request, CoverPartRequest)
    if req.style not in PART_STYLES[req.part]:
        raise HTTPException(status_code=400, detail=f"style: for {req.part} use one of {list(PART_STYLES[req.part])}")
    if any(n.t >= req.total_beats for n in req.notes):
        raise HTTPException(status_code=400, detail="notes: every note must start before total_beats")

    job_id = str(uuid.uuid4())[:8]
    set_job(job_id, {"status": "queued", "progress": 0})
    started = try_start(job_id, _run_cover_part, (job_id, req.model_dump(), current_user.id),
                        lane="gpu" if band_provider() != "mock" else "cloud")
    return {"job_id": job_id, "status": "processing" if started else "queued", "provider": band_provider()}


# ─── Ask AI: Claude edits one MIDI part from a plain-language request ─────────

class AskSection(BaseModel):
    kind: str = Field(..., max_length=20)
    bars: int = Field(..., ge=1, le=64)
    chords: List[str] = Field(default_factory=list, max_length=8)


class AskTrack(BaseModel):
    id: str = Field(..., max_length=24)
    name: str = Field(..., max_length=40)
    role: str = Field("", max_length=16)
    kind: str = Field("midi", max_length=8)
    sound: str = Field("", max_length=40)
    notes: List[PartNote] = Field(default_factory=list, max_length=20000)


class AskScope(BaseModel):
    """One section's beat range: the ask applies only inside it."""
    start_beat: float = Field(..., ge=0)
    end_beat: float = Field(..., gt=0)
    label: str = Field("", max_length=24)


class AskAiRequest(BaseModel):
    text: str = Field(..., min_length=3, max_length=500)
    tempo: int = Field(..., ge=40, le=240)
    key: str = Field("", max_length=12)
    time_signature: str = Field("4/4", max_length=5)
    sections: List[AskSection] = Field(..., min_length=1, max_length=64)
    tracks: List[AskTrack] = Field(..., min_length=1, max_length=16)
    scope: Optional[AskScope] = None


@router.post("/studio/ask/ai")
async def studio_ask_ai(
    request: Request,
    current_user: User = Depends(get_current_user),
):
    """Claude writes or rewrites MIDI parts from a plain-language request, whole
    song or one section. The frontend previews it; nothing lands without Keep."""
    from pipelines.claude_composer import ComposerError, ask_claude, provider_name, validate_changes

    if provider_name() != "claude":
        raise HTTPException(status_code=503, detail="AI ask is not set up on this server")
    req = await _parse(request, AskAiRequest)
    midi = [t for t in req.tracks if t.kind == "midi"]
    if not midi:
        raise HTTPException(status_code=400, detail="tracks: send at least one MIDI track")

    max_beat = sum(s.bars for s in req.sections) * BEATS_PER_BAR
    scope = None
    if req.scope is not None:
        if req.scope.end_beat <= req.scope.start_beat:
            raise HTTPException(status_code=400, detail="scope: end_beat must be after start_beat")
        if req.scope.start_beat >= max_beat:
            raise HTTPException(status_code=400, detail="scope: start_beat is past the end of the song")
        scope = req.scope.model_dump()
    song = {
        "tempo": req.tempo, "key": req.key, "time_signature": req.time_signature,
        "total_beats": max_beat,
        "sections": [s.model_dump() for s in req.sections],
        "tracks": [t.model_dump() for t in midi],
    }
    if scope:
        song["scope"] = scope
    cost_guard.charge(current_user.id, "ask")
    try:
        data = await ask_claude(song, req.text)
        result = validate_changes(data, song["tracks"], max_beat, scope)
    except ComposerError as exc:
        raise HTTPException(status_code=422, detail=str(exc))
    what = ", ".join(c["trackId"] if not c["created"] else f"new {c['role']}" for c in result["changes"])
    print(f"[studio] ask-ai user={current_user.id} changed=[{what}] scope={scope['label'] if scope else 'song'}")
    return result


# ─── Song AI: Claude writes a whole song from one brief ──────────────────────

class SongAiRequest(BaseModel):
    brief: str = Field(..., min_length=3, max_length=500)


@router.post("/studio/song/ai")
async def studio_song_ai(
    request: Request,
    current_user: User = Depends(get_current_user),
):
    """Claude composes a complete song (form, four MIDI parts, lyrics, a caption
    for the vocal generator) from one plain-language brief. Free: the notes are
    MIDI and the singing runs on the local GPU."""
    from pipelines.claude_composer import ComposerError, compose_song, provider_name, validate_song

    if provider_name() != "claude":
        raise HTTPException(status_code=503, detail="AI compose is not set up on this server")
    req = await _parse(request, SongAiRequest)
    cost_guard.charge(current_user.id, "song_ai")
    try:
        song = validate_song(await compose_song(req.brief))
    except ComposerError as exc:
        raise HTTPException(status_code=422, detail=str(exc))
    bars = sum(s["bars"] for s in song["sections"])
    print(f"[studio] song-ai user={current_user.id} tempo={song['tempo']} bars={bars} "
          f"tracks={[t['role'] for t in song['tracks']]}")
    return song


# ─── Band member: ACE-Step Lego stem ─────────────────────────────────────────

MAX_MIX_BYTES = 50 * 1024 * 1024


def _run_band_stem(job_id: str, mix_bytes: bytes, part: str, style: str, lyrics: str, user_id: str):
    from pipelines.band import make_band_stem
    from .generate import MIDI_STORE, _persist_files
    from .jobs import update_job, get_job

    job_dir = UPLOAD_DIR / job_id
    job_dir.mkdir(parents=True, exist_ok=True)

    def progress(pct, status):
        if (get_job(job_id) or {}).get("status") == "cancelled":
            raise RuntimeError("cancelled")
        update_job(job_id, {"status": status, "progress": pct})

    try:
        result = make_band_stem(mix_bytes, part, style, job_dir, progress, lyrics=lyrics)
        _persist_files(job_dir, MIDI_STORE / job_id)
        result["audio_url"] = f"/api/download/{job_id}/{result.pop('file')}"
        update_job(job_id, {"status": "complete", "progress": 100, "result": result})
        print(f"[studio] band stem job={job_id} {part} provider={result['provider']}")
    except Exception as exc:
        cancelled = str(exc) == "cancelled"
        update_job(job_id, {"status": "cancelled" if cancelled else "error", "message": None if cancelled else str(exc)})
        print(f"[studio] band stem job={job_id} failed: {exc}")


@router.post("/studio/parts/band")
async def studio_band_part(
    mix: UploadFile = File(...),
    part: str = Form(...),
    style: Optional[str] = Form(None),
    lyrics: Optional[str] = Form(None),
    current_user: User = Depends(get_current_user),
):
    """Generate an instrument stem that fits the current mix. Always free; runs on the local GPU.
    With lyrics, a vocals part comes back sung."""
    from pipelines.band import VALID_PARTS, provider_name as band_provider
    from .jobs import set_job, try_start

    if part not in VALID_PARTS:
        raise HTTPException(status_code=400, detail=f"part: must be one of {sorted(VALID_PARTS)}")
    style_str = (style or "").strip()[:300]
    lyrics_str = (lyrics or "").strip()[:2000]

    data = await mix.read()
    if not data:
        raise HTTPException(status_code=400, detail="mix: the file is empty")
    if len(data) > MAX_MIX_BYTES:
        raise HTTPException(status_code=400, detail="mix: keep the mix under 50 MB")

    provider = band_provider()
    job_id = str(uuid.uuid4())[:8]
    set_job(job_id, {"status": "queued", "progress": 0})
    started = try_start(job_id, _run_band_stem, (job_id, data, part, style_str, lyrics_str, current_user.id),
                        lane="gpu" if provider != "mock" else "cloud")
    return {"job_id": job_id, "status": "processing" if started else "queued", "provider": provider}


# ─── Whole song: a finished track from ElevenLabs or MiniMax ─────────────────

class SongGenerateRequest(BaseModel):
    provider: str = Field(..., pattern="^(eleven|minimax)$")
    prompt: str = Field(..., min_length=3, max_length=500)
    lyrics: str = Field("", max_length=2000)
    length_ms: int = Field(60000, ge=10000, le=120000)


def _run_song_generate(job_id: str, req: dict, user_id: str):
    from .generate import MIDI_STORE, _persist_files
    from .jobs import update_job, get_job

    job_dir = UPLOAD_DIR / job_id
    job_dir.mkdir(parents=True, exist_ok=True)

    def progress(pct, status):
        if (get_job(job_id) or {}).get("status") == "cancelled":
            raise RuntimeError("cancelled")
        update_job(job_id, {"status": status, "progress": pct})

    try:
        if req["provider"] == "eleven":
            from pipelines.eleven_music import generate_song
            result = generate_song(req["prompt"], req["lyrics"], req["length_ms"], job_dir, progress)
        else:  # minimax, via fal
            from pipelines.midi_generator import _fal_music_api_call, music_provider_name
            provider = music_provider_name()
            if provider == "mock":
                from pipelines.eleven_music import _mock_part, SR as ESR
                import soundfile as sf
                y = _mock_part(req["length_ms"] / 1000)
                path = job_dir / "ai_song.wav"
                sf.write(str(path), y, ESR, subtype="PCM_16")
                result = {"file": "ai_song.wav", "provider": "mock", "song_id": "", "duration": round(len(y) / ESR, 3)}
            else:
                progress(15, "generating_song")
                audio_path = _fal_music_api_call(req["prompt"], req["lyrics"], job_dir, out_filename="ai_song.mp3")
                result = {"file": Path(audio_path).name, "provider": "minimax", "song_id": "", "duration": 0.0}
        _persist_files(job_dir, MIDI_STORE / job_id)
        result["audio_url"] = f"/api/download/{job_id}/{result.pop('file')}"
        update_job(job_id, {"status": "complete", "progress": 100, "result": result})
        print(f"[studio] song-generate job={job_id} provider={result['provider']}")
    except Exception as exc:
        cancelled = str(exc) == "cancelled"
        update_job(job_id, {"status": "cancelled" if cancelled else "error", "message": None if cancelled else str(exc)})
        print(f"[studio] song-generate job={job_id} failed: {exc}")


@router.post("/studio/song/generate")
async def studio_song_generate(
    request: Request,
    current_user: User = Depends(get_current_user),
):
    """Generate a whole finished song as audio with ElevenLabs or MiniMax (fal).
    Not editable as notes; it lands as a full-song audio track."""
    from pipelines.eleven_music import provider_name as eleven_provider
    from pipelines.midi_generator import music_provider_name
    from .jobs import set_job, try_start

    req = await _parse(request, SongGenerateRequest)
    # No key configured just yields a placeholder (provider "mock"), same as the
    # local engines; the client shows a "no key" note from the provider field.
    provider = eleven_provider() if req.provider == "eleven" else music_provider_name()
    cost_guard.charge(current_user.id, "song", real=provider != "mock")
    job_id = str(uuid.uuid4())[:8]
    set_job(job_id, {"status": "queued", "progress": 0})
    started = try_start(job_id, _run_song_generate, (job_id, req.model_dump(), current_user.id))
    return {"job_id": job_id, "status": "processing" if started else "queued", "provider": provider}


# ─── AI part: generate an instrument/vocal part from a prompt (ElevenLabs) ───

class GeneratePartRequest(BaseModel):
    prompt: str = Field(..., min_length=3, max_length=400)
    length_ms: int = Field(8000, ge=3000, le=120000)
    ref_song_id: Optional[str] = Field(None, max_length=64)


def _run_generate_part(job_id: str, req: dict, user_id: str):
    from pipelines.eleven_music import generate_part
    from .generate import MIDI_STORE, _persist_files
    from .jobs import update_job, get_job

    job_dir = UPLOAD_DIR / job_id
    job_dir.mkdir(parents=True, exist_ok=True)

    def progress(pct, status):
        if (get_job(job_id) or {}).get("status") == "cancelled":
            raise RuntimeError("cancelled")
        update_job(job_id, {"status": status, "progress": pct})

    try:
        result = generate_part(req["prompt"], req["length_ms"], job_dir,
                               ref_song_id=req.get("ref_song_id"), progress=progress)
        _persist_files(job_dir, MIDI_STORE / job_id)
        result["audio_url"] = f"/api/download/{job_id}/{result.pop('file')}"
        update_job(job_id, {"status": "complete", "progress": 100, "result": result})
        print(f"[studio] ai part job={job_id} provider={result['provider']} song_id={result['song_id'][:8]}")
    except Exception as exc:
        cancelled = str(exc) == "cancelled"
        update_job(job_id, {"status": "cancelled" if cancelled else "error", "message": None if cancelled else str(exc)})
        print(f"[studio] ai part job={job_id} failed: {exc}")


@router.post("/studio/parts/generate")
async def studio_generate_part(
    request: Request,
    current_user: User = Depends(get_current_user),
):
    """Generate one instrument or vocal part from a prompt. With ref_song_id, the
    part is conditioned on an earlier one so it fits. Not counted toward the
    monthly song limit, but a live provider counts toward the daily AI limit."""
    from pipelines.eleven_music import provider_name
    from .jobs import set_job, try_start

    req = await _parse(request, GeneratePartRequest)
    cost_guard.charge(current_user.id, "part", real=provider_name() != "mock")
    job_id = str(uuid.uuid4())[:8]
    set_job(job_id, {"status": "queued", "progress": 0})
    started = try_start(job_id, _run_generate_part, (job_id, req.model_dump(), current_user.id))
    return {"job_id": job_id, "status": "processing" if started else "queued", "provider": provider_name()}


# ─── Stems: split a recorded take with Demucs on the local GPU ───────────────

def _run_stems(job_id: str, audio_bytes: bytes, user_id: str):
    from pipelines.stems import make_stems
    from .generate import MIDI_STORE, _persist_files
    from .jobs import update_job, get_job

    job_dir = UPLOAD_DIR / job_id
    job_dir.mkdir(parents=True, exist_ok=True)

    def progress(pct, status):
        if (get_job(job_id) or {}).get("status") == "cancelled":
            raise RuntimeError("cancelled")
        update_job(job_id, {"status": status, "progress": pct})

    try:
        result = make_stems(audio_bytes, job_dir, progress)
        _persist_files(job_dir, MIDI_STORE / job_id)
        result["stems"] = {name: f"/api/download/{job_id}/{fname}" for name, fname in result.pop("files").items()}
        update_job(job_id, {"status": "complete", "progress": 100, "result": result})
        print(f"[studio] stems job={job_id} provider={result['provider']} stems={sorted(result['stems'])}")
    except Exception as exc:
        cancelled = str(exc) == "cancelled"
        update_job(job_id, {"status": "cancelled" if cancelled else "error", "message": None if cancelled else str(exc)})
        print(f"[studio] stems job={job_id} failed: {exc}")


@router.post("/studio/stems")
async def studio_stems(
    take: UploadFile = File(...),
    current_user: User = Depends(get_current_user),
):
    """Split a recorded take into vocals, drums, bass and other. Always free; runs on the local GPU."""
    from pipelines.stems import provider_name as stems_provider
    from .jobs import set_job, try_start

    data = await take.read()
    if not data:
        raise HTTPException(status_code=400, detail="take: the file is empty")
    if len(data) > MAX_MIX_BYTES:
        raise HTTPException(status_code=400, detail="take: keep the audio under 50 MB")

    job_id = str(uuid.uuid4())[:8]
    set_job(job_id, {"status": "queued", "progress": 0})
    started = try_start(job_id, _run_stems, (job_id, data, current_user.id),
                        lane="gpu" if stems_provider() != "mock" else "cloud")
    return {"job_id": job_id, "status": "processing" if started else "queued", "provider": stems_provider()}


@router.post("/studio/parts/real")
async def studio_real_part(
    request: Request,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """Play a MIDI part on real instruments; with polish, also through the AI (counts as one song)."""
    from pipelines.part_render import PART_STYLES
    from pipelines.drum_ai import provider_name
    from .jobs import set_job, try_start

    req = await _parse(request, RealPartRequest)
    if req.style not in PART_STYLES[req.part]:
        raise HTTPException(status_code=400, detail=f"style: for {req.part} use one of {list(PART_STYLES[req.part])}")
    if any(n.t >= req.total_beats for n in req.notes):
        raise HTTPException(status_code=400, detail="notes: every note must start before total_beats")

    provider = provider_name() if req.polish else "samples"
    charged = req.polish and provider != "mock"
    if charged:
        result = db.execute(
            update(User)
            .where(User.id == current_user.id, User.usage_count < User.usage_limit)
            .values(usage_count=User.usage_count + 1)
        )
        db.commit()
        if result.rowcount != 1:
            raise HTTPException(status_code=429, detail=f"Monthly limit of {current_user.usage_limit} songs reached")
        cost_guard.charge(current_user.id, "real")

    job_id = str(uuid.uuid4())[:8]
    set_job(job_id, {"status": "queued", "progress": 0})
    started = try_start(job_id, _run_real_part, (job_id, req.model_dump(), current_user.id, charged))
    return {"job_id": job_id, "status": "processing" if started else "queued", "provider": provider}
