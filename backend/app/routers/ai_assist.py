"""Prompt enhancement and lyrics, written by Claude Haiku (pipelines/claude_text)."""

from fastapi import APIRouter, Form, Depends
from fastapi.responses import JSONResponse
from starlette.concurrency import run_in_threadpool

from middleware.auth import get_current_user
from database import User
from pipelines import claude_text
import cost_guard

router = APIRouter()

NO_KEY = {"detail": "AI writing isn't set up on this server (ANTHROPIC_API_KEY is missing)."}


async def _write(system: str, user: str, label: str):
    """Runs the call off the event loop; returns (text, None) or (None, error response)."""
    try:
        return await run_in_threadpool(claude_text.write, system, user, label), None
    except claude_text.ClaudeTextError as e:
        return None, JSONResponse(status_code=502, content={"detail": str(e)})


@router.post("/enhance-prompt")
async def enhance_prompt(
    rough_prompt: str = Form(""),
    genre: str = Form(""),
    current_user: User = Depends(get_current_user),
):
    if not claude_text.configured():
        return JSONResponse(status_code=503, content=NO_KEY)

    rough = rough_prompt.strip()
    if not rough:
        return JSONResponse(status_code=400, content={"detail": "Prompt is required"})

    genre_hint = f" The user wants a {genre} track." if genre.strip() else ""

    system = (
        "You are a music production prompt engineer. "
        "Take the user's rough song description and transform it into a polished, "
        "detailed music generation prompt that will produce a high-quality AI-generated song. "
        "Include specifics about genre, mood, instrumentation, vocal style, tempo feel, "
        "energy, and sonic texture. Be vivid and precise. "
        "Keep it under 150 words. Output ONLY the enhanced prompt, nothing else."
        + genre_hint
    )
    cost_guard.charge(current_user.id, "writing")
    enhanced, err = await _write(system, rough, "enhance-prompt")
    if err:
        return err
    return {"enhanced_prompt": enhanced}


@router.post("/ai-generate-lyrics")
async def ai_generate_lyrics(
    theme: str = Form(""),
    genre: str = Form("pop"),
    mood: str = Form(""),
    current_user: User = Depends(get_current_user),
):
    if not claude_text.configured():
        return JSONResponse(status_code=503, content=NO_KEY)

    theme_text = theme.strip() or "life and dreams"
    genre_text = genre.strip() or "pop"
    mood_text = f" The mood should be {mood.strip()}." if mood.strip() else ""

    system = (
        "You are a professional songwriter. Write complete song lyrics. "
        "Use standard song structure with tags: [Intro], [Verse 1], [Pre-Chorus], "
        "[Chorus], [Verse 2], [Bridge], [Outro]. "
        "Make lyrics vivid, emotional, and genre-appropriate. "
        "Use line breaks within sections. "
        "Write original lyrics; don't reuse lines from existing songs. "
        "Output ONLY the lyrics with section tags, nothing else."
        + mood_text
    )
    cost_guard.charge(current_user.id, "writing")
    lyrics, err = await _write(system, f"Write {genre_text} song lyrics about: {theme_text}", "lyrics")
    if err:
        return err
    return {"lyrics": lyrics}
