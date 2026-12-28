"""Daily limits on paid AI, so no account (and no bug) can run up the bill.

Every request that would call a paid AI service is charged a few units here
first. Units are rough relative cost, not money: a full AI song is 5, an AI
part 2, a Claude edit 1, a short Haiku writing job 0.1. Requests that only use
the free stand-ins (no key set) or the home PC's GPU are never charged.

Settings (backend/.env):
  PAID_AI_ENABLED=true          false switches every paid AI feature off at once
  DAILY_AI_UNITS_PER_USER=40    one person's units per day (UTC)
  DAILY_AI_UNITS_TOTAL=300      the whole site's units per day (UTC)

The monthly song limit on each user still applies on top of this.
"""

import os
import threading
from datetime import datetime, timezone

from fastapi import HTTPException
from sqlalchemy import func

from database import SessionLocal, PaidUse

WEIGHTS = {
    "song": 5.0,        # full AI song (ElevenLabs or MiniMax)
    "part": 2.0,        # ElevenLabs AI part
    "drums_ai": 2.0,    # fal real drums
    "real": 1.0,        # fal polish on a real-instrument part
    "song_ai": 2.0,     # Claude writes a whole song
    "ask": 1.0,         # Claude edits parts
    "stems_cloud": 2.0, # Replicate stem split
    "writing": 0.1,     # Haiku: enhance prompt, lyrics, Workshop plan
}

_lock = threading.Lock()


def _flag(name: str, default: str) -> str:
    return os.environ.get(name, default).strip().lower()


def enabled() -> bool:
    return _flag("PAID_AI_ENABLED", "true") not in ("false", "0", "no", "off")


def _limit(name: str, default: float) -> float:
    try:
        return float(os.environ.get(name, default))
    except ValueError:
        return default


def _today() -> datetime:
    now = datetime.now(timezone.utc)
    return now.replace(hour=0, minute=0, second=0, microsecond=0)


def used_today(user_id: str | None = None) -> float:
    db = SessionLocal()
    try:
        q = db.query(func.coalesce(func.sum(PaidUse.units), 0.0)).filter(PaidUse.created_at >= _today())
        if user_id is not None:
            q = q.filter(PaidUse.user_id == user_id)
        return float(q.scalar() or 0.0)
    finally:
        db.close()


def charge(user_id: str, kind: str, real: bool = True) -> int | None:
    """Charge a paid AI request, or raise a readable 503/429. Returns the
    charge's id (for refund) or None when nothing was charged."""
    if not real:
        return None
    if not enabled():
        raise HTTPException(status_code=503, detail="Paid AI features are switched off on this server right now.")
    units = WEIGHTS[kind]
    with _lock:
        mine = used_today(user_id)
        everyone = used_today()
        if mine + units > _limit("DAILY_AI_UNITS_PER_USER", 40):
            raise HTTPException(status_code=429, detail="You've reached today's AI limit. It resets at midnight UTC.")
        if everyone + units > _limit("DAILY_AI_UNITS_TOTAL", 300):
            raise HTTPException(status_code=429, detail="The site has reached today's AI limit. Try again tomorrow.")
        db = SessionLocal()
        try:
            row = PaidUse(user_id=user_id, kind=kind, units=units)
            db.add(row)
            db.commit()
            return row.id
        finally:
            db.close()


def refund(charge_id: int | None) -> None:
    """Give a charge back when the paid call failed before it produced anything."""
    if charge_id is None:
        return
    db = SessionLocal()
    try:
        db.query(PaidUse).filter(PaidUse.id == charge_id).delete()
        db.commit()
    except Exception as e:  # bookkeeping never breaks a request
        print(f"[cost] refund {charge_id} failed: {e}")
    finally:
        db.close()


def summary(user_id: str) -> dict:
    return {
        "enabled": enabled(),
        "used_today": round(used_today(user_id), 1),
        "limit_today": _limit("DAILY_AI_UNITS_PER_USER", 40),
    }
