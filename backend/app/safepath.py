"""Guards for file names that arrive in URLs.

Job ids and file names in download URLs become filesystem paths. Without a
check, a URL such as /api/download/%2E%2E/voxmidi.db walks out of the job's
folder and serves the whole database to anyone.
"""
import re
from pathlib import Path

from fastapi import HTTPException

_SAFE = re.compile(r"^[A-Za-z0-9_][A-Za-z0-9_.-]{0,127}$")


def safe_name(value: str) -> str:
    """A single path segment: letters, digits, _ . - and never '..'."""
    if not value or not _SAFE.match(value) or ".." in value:
        raise HTTPException(status_code=404, detail="File not found")
    return value


def inside(base: Path, *parts: str) -> Path:
    """Join safe parts under base and refuse anything that resolves outside it."""
    path = base.joinpath(*(safe_name(p) for p in parts))
    try:
        path.resolve().relative_to(base.resolve())
    except ValueError:
        raise HTTPException(status_code=404, detail="File not found")
    return path
