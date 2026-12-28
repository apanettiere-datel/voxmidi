"""SQLAlchemy database setup with User and Generation models."""

import os
import uuid
from datetime import datetime, timezone
from pathlib import Path

from sqlalchemy import (
    create_engine, Column, String, Integer, Float, Text, DateTime, ForeignKey, Boolean, event
)
from sqlalchemy.orm import declarative_base, sessionmaker, relationship

# One data directory for the database, saved MIDI and uploaded takes.
# Local dev: backend/data. Docker images set VOXMIDI_DATA_DIR=/app/data, the
# mounted volume, because there this file sits at /app/database.py and the
# parent-of-parent default would be /data, which is lost on every rebuild.
DATA_DIR = Path(os.environ.get("VOXMIDI_DATA_DIR") or (Path(__file__).parent.parent / "data"))
DATA_DIR.mkdir(parents=True, exist_ok=True)

# VOXMIDI_DB_PATH lets a server keep its live database in an untracked file
# (the home PC uses backend/data/voxmidi-live.db) instead of the voxmidi.db
# that is committed to git.
DB_PATH = Path(os.environ.get("VOXMIDI_DB_PATH") or (DATA_DIR / "voxmidi.db"))
DATABASE_URL = f"sqlite:///{DB_PATH}"

engine = create_engine(
    DATABASE_URL,
    connect_args={"check_same_thread": False},  # needed for SQLite in FastAPI
)
SessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=engine)
Base = declarative_base()


class User(Base):
    __tablename__ = "users"

    id = Column(String, primary_key=True)  # Clerk user ID (sub)
    email = Column(String, index=True)
    name = Column(String, default="")
    created_at = Column(DateTime, default=lambda: datetime.now(timezone.utc))
    usage_count = Column(Integer, default=0)
    usage_limit = Column(Integer, default=50)
    usage_reset_month = Column(Integer, default=0)  # year*100+month, e.g. 202612 (older rows: 1-12)

    generations = relationship("Generation", back_populates="user", lazy="dynamic")


class Generation(Base):
    __tablename__ = "generations"

    id = Column(String, primary_key=True, default=lambda: str(uuid.uuid4())[:8])
    user_id = Column(String, ForeignKey("users.id"), nullable=False)
    created_at = Column(DateTime, default=lambda: datetime.now(timezone.utc))
    mode = Column(String, default="text")          # text | voice | source
    genre = Column(String, default="edm")
    tempo = Column(Integer, default=128)
    key = Column(String, default="Am")
    prompt = Column(Text, default="")
    midi_filename = Column(String, default="")
    tracks_count = Column(Integer, default=0)
    replicate_cost = Column(Float, default=0.0)
    duration = Column(Float, default=0.0)
    time_signature = Column(String, default="4/4")
    is_favorite = Column(Boolean, default=False)
    is_shared = Column(Boolean, default=False)
    parent_job_id = Column(String, nullable=True)
    remix_count = Column(Integer, default=0)

    user = relationship("User", back_populates="generations")


class Preset(Base):
    __tablename__ = "presets"

    id = Column(String, primary_key=True, default=lambda: str(uuid.uuid4())[:8])
    user_id = Column(String, ForeignKey("users.id"), nullable=False)
    name = Column(String, default="")
    genre = Column(String, default="pop")
    tempo = Column(Integer, default=120)
    key = Column(String, default="Am")
    prompt_prefix = Column(Text, default="")
    created_at = Column(DateTime, default=lambda: datetime.now(timezone.utc))


class StudioProject(Base):
    __tablename__ = "studio_projects"

    id = Column(String, primary_key=True, default=lambda: str(uuid.uuid4())[:8])
    user_id = Column(String, ForeignKey("users.id"), nullable=False, index=True)
    name = Column(String, default="Untitled song")
    tempo = Column(Integer, default=120)
    data = Column(Text, default="")  # the full project JSON (sections, tracks, clips)
    created_at = Column(DateTime, default=lambda: datetime.now(timezone.utc))
    updated_at = Column(DateTime, default=lambda: datetime.now(timezone.utc))


def get_db():
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()


class JobRecord(Base):
    """Last known state of a background job, so a status poll survives a restart."""
    __tablename__ = "jobs"
    id = Column(String, primary_key=True)
    status = Column(String, default="processing", index=True)
    data = Column(Text, default="{}")
    updated_at = Column(DateTime, default=lambda: datetime.now(timezone.utc), index=True)


class PaidUse(Base):
    """One charged paid-AI request, for the daily limits in cost_guard.py."""
    __tablename__ = "paid_use"
    id = Column(Integer, primary_key=True, autoincrement=True)
    user_id = Column(String, index=True, nullable=False)
    kind = Column(String, nullable=False)
    units = Column(Float, nullable=False)
    created_at = Column(DateTime, default=lambda: datetime.now(timezone.utc), index=True)


def init_db():
    from sqlalchemy import inspect
    import migrations
    fresh = not inspect(engine).has_table("users")
    Base.metadata.create_all(bind=engine)
    migrations.run(engine, Base.metadata, fresh=fresh)
