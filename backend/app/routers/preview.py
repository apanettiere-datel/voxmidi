import asyncio
import functools
import uuid
from pathlib import Path

from fastapi import APIRouter, UploadFile, File, HTTPException, Depends
from fastapi.responses import FileResponse

from pipelines.preview import render_preview
from routers.generate import MIDI_STORE
from safepath import safe_name
from middleware.auth import get_current_user
from database import User

router = APIRouter()
UPLOAD_DIR = Path("/tmp/voxmidi")
MIDI_NAMES = ("final.mid", "output.mid", "workshop_output.mid", "reference_output.mid", "combined.mid", "drums.mid")
MAX_MIDI_BYTES = 2 * 1024 * 1024


def _media(path: Path) -> str:
    return "audio/mpeg" if path.suffix == ".mp3" else "audio/wav"


async def _render(midi_path: Path, out_dir: Path) -> Path:
    loop = asyncio.get_event_loop()
    try:
        return await loop.run_in_executor(None, functools.partial(render_preview, str(midi_path), str(out_dir)))
    except ValueError as e:
        raise HTTPException(status_code=422, detail=str(e))


@router.post("/preview")
async def preview_midi(midi: UploadFile = File(...), current_user: User = Depends(get_current_user)):
    """Render an uploaded MIDI file to audio for a browser preview."""
    content = await midi.read()
    if not content or len(content) > MAX_MIDI_BYTES or not content.startswith(b"MThd"):
        raise HTTPException(status_code=400, detail="Send a MIDI file of up to 2 MB.")
    job_dir = UPLOAD_DIR / f"preview_{uuid.uuid4().hex[:8]}"
    job_dir.mkdir(parents=True, exist_ok=True)
    midi_path = job_dir / "preview.mid"
    midi_path.write_bytes(content)
    out = await _render(midi_path, job_dir)
    return FileResponse(str(out), media_type=_media(out))


@router.get("/preview/{job_id}")
async def preview_job(job_id: str):
    """Audio preview of a saved generation's MIDI, rendered once and cached next to it."""
    safe_name(job_id)
    dirs = [MIDI_STORE / job_id, UPLOAD_DIR / job_id, UPLOAD_DIR / f"workshop_{job_id}"]
    for d in dirs:
        for cached in ("preview.mp3", "preview.wav"):
            if (d / cached).exists():
                return FileResponse(str(d / cached), media_type=_media(d / cached))
    for d in dirs:
        for name in MIDI_NAMES:
            if (d / name).exists():
                out = await _render(d / name, d)
                return FileResponse(str(out), media_type=_media(out))
    raise HTTPException(status_code=404, detail="No MIDI found for this job")
