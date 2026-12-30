"""Clerk JWT verification + user lookup/creation."""

import os
import time
import json
import base64
import urllib.request
from datetime import datetime, timezone
from typing import Optional

from fastapi import Depends, HTTPException, Header
from sqlalchemy.orm import Session

from database import get_db, User

DEV_MODE = os.environ.get("DEV_MODE", "false").lower() == "true"
CLERK_SECRET_KEY = os.environ.get("CLERK_SECRET_KEY", "")


def _issuer_from_publishable_key(pk: str) -> str:
    """A Clerk publishable key is pk_test_ or pk_live_ plus base64 of the
    instance's Frontend API host followed by '$'. That host is the issuer."""
    try:
        enc = pk.split("_", 2)[2]
        host = _decode_b64(enc).decode().rstrip("$")
        return f"https://{host}" if host and "." in host else ""
    except Exception:
        return ""


def allowed_issuer() -> str:
    """The one issuer we accept tokens from. Taking the issuer from the token
    itself would let anyone sign their own tokens, so it is pinned here: set
    CLERK_ISSUER, or CLERK_PUBLISHABLE_KEY (same value as the frontend's
    VITE_CLERK_PUBLISHABLE_KEY) and it is worked out from that."""
    iss = os.environ.get("CLERK_ISSUER", "").strip().rstrip("/")
    if iss:
        return iss
    return _issuer_from_publishable_key(os.environ.get("CLERK_PUBLISHABLE_KEY", "").strip())


def authorized_parties() -> list[str]:
    """Origins allowed to use a token (its azp claim), e.g. https://voxmidi.com.
    Empty means don't check."""
    raw = os.environ.get("CLERK_AUTHORIZED_PARTIES", "")
    return [o.strip().rstrip("/") for o in raw.split(",") if o.strip()]

# JWKS cache keyed by issuer URL so we handle multiple issuers
_jwks_cache: dict = {}
_jwks_fetched_at: dict = {}
JWKS_TTL = 3600  # 1 hour


def _decode_b64(s: str) -> bytes:
    """Decode base64url with padding."""
    s += "=" * (-len(s) % 4)
    return base64.urlsafe_b64decode(s)


def _decode_jwt_unverified(token: str) -> tuple[dict, dict]:
    """Decode JWT header and payload without verification."""
    parts = token.split(".")
    if len(parts) != 3:
        raise ValueError("Invalid JWT format")
    header = json.loads(_decode_b64(parts[0]))
    payload = json.loads(_decode_b64(parts[1]))
    return header, payload


def _get_jwks(issuer: str) -> dict:
    """Fetch JWKS from issuer's well-known endpoint (public, no auth required)."""
    now = time.time()
    if issuer in _jwks_cache and (now - _jwks_fetched_at.get(issuer, 0)) < JWKS_TTL:
        return _jwks_cache[issuer]

    # Use the issuer's public JWKS endpoint — no secret key required
    url = f"{issuer}/.well-known/jwks.json"
    print(f"[auth] Fetching JWKS from {url}")
    try:
        req = urllib.request.Request(url, headers={"User-Agent": "VoxMIDI/1.0"})
        with urllib.request.urlopen(req, timeout=10) as r:
            data = json.loads(r.read())
            _jwks_cache[issuer] = data
            _jwks_fetched_at[issuer] = now
            print(f"[auth] JWKS fetched OK — {len(data.get('keys', []))} keys")
            return data
    except Exception as e:
        print(f"[auth] JWKS fetch failed from {url}: {e}")
        # Fallback to Clerk API endpoint if secret key is available
        if CLERK_SECRET_KEY:
            fallback = "https://api.clerk.com/v1/jwks"
            print(f"[auth] Falling back to {fallback}")
            req2 = urllib.request.Request(
                fallback,
                headers={"Authorization": f"Bearer {CLERK_SECRET_KEY}", "User-Agent": "VoxMIDI/1.0"},
            )
            with urllib.request.urlopen(req2, timeout=10) as r2:
                data2 = json.loads(r2.read())
                _jwks_cache[issuer] = data2
                _jwks_fetched_at[issuer] = now
                return data2
        raise RuntimeError(f"Cannot fetch JWKS: {e}")


def _verify_jwt(token: str) -> dict:
    """Verify JWT using Clerk JWKS. Returns decoded claims."""
    import jwt  # pyjwt

    try:
        header, payload = _decode_jwt_unverified(token)
    except Exception:
        raise HTTPException(status_code=401, detail="Invalid token")
    kid = header.get("kid")
    issuer = allowed_issuer()
    if not issuer:
        raise HTTPException(status_code=503, detail="Sign-in isn't set up on the server (CLERK_PUBLISHABLE_KEY or CLERK_ISSUER is missing)")
    if header.get("alg") != "RS256":
        raise HTTPException(status_code=401, detail="Invalid token")
    # Never fetch keys from an issuer the token names: only our own instance
    if (payload.get("iss") or "").rstrip("/") != issuer:
        raise HTTPException(status_code=401, detail="Token is from another sign-in service")

    try:
        jwks = _get_jwks(issuer)
    except Exception as e:
        raise HTTPException(status_code=401, detail=f"JWKS fetch failed: {e}")

    # Find matching key by kid
    key_data = next((k for k in jwks.get("keys", []) if k.get("kid") == kid), None)
    if not key_data:
        # kid mismatch — invalidate cache and retry once
        _jwks_cache.pop(issuer, None)
        try:
            jwks = _get_jwks(issuer)
            key_data = next((k for k in jwks.get("keys", []) if k.get("kid") == kid), None)
        except Exception:
            pass

    if not key_data:
        print(f"[auth] kid={kid} not found in JWKS keys: {[k.get('kid') for k in jwks.get('keys', [])]}")
        raise HTTPException(status_code=401, detail=f"JWT key '{kid}' not found in JWKS")

    from jwt.algorithms import RSAAlgorithm
    public_key = RSAAlgorithm.from_jwk(json.dumps(key_data))

    try:
        claims = jwt.decode(
            token,
            public_key,
            algorithms=["RS256"],
            issuer=issuer,
            leeway=10,
            options={"verify_aud": False, "require": ["exp", "iat", "sub"]},  # Clerk doesn't use aud claim
        )
    except jwt.ExpiredSignatureError:
        raise HTTPException(status_code=401, detail="Token expired — please sign in again")
    except jwt.InvalidTokenError as e:
        print(f"[auth] JWT invalid: {e}")
        raise HTTPException(status_code=401, detail="Invalid token")
    parties = authorized_parties()
    if parties and (claims.get("azp") or "").rstrip("/") not in parties:
        raise HTTPException(status_code=401, detail="Token was issued for another site")
    return claims


def _upsert_user(db: Session, user_id: str, email: str, name: str) -> User:
    """Get or create user, reset monthly usage if needed."""
    user = db.query(User).filter(User.id == user_id).first()
    now = datetime.now(timezone.utc)
    current_month = now.year * 100 + now.month  # e.g. 202612, so a new year resets too

    if not user:
        user = User(id=user_id, email=email, name=name, usage_count=0, usage_reset_month=current_month)
        db.add(user)
        db.commit()
        db.refresh(user)
    else:
        if user.usage_reset_month != current_month:
            user.usage_count = 0
            user.usage_reset_month = current_month
            db.commit()
            db.refresh(user)

    return user


async def get_current_user(
    authorization: Optional[str] = Header(None),
    db: Session = Depends(get_db),
) -> User:
    """FastAPI dependency: authenticate request and return User."""

    if DEV_MODE:
        user = _upsert_user(db, "dev", "dev@local", "Dev")
        # Lets the browser tests run every device size in one go without
        # using up the monthly song limit. Only read in DEV_MODE.
        dev_limit = os.environ.get("DEV_USAGE_LIMIT", "").strip()
        if dev_limit.isdigit() and user.usage_limit != int(dev_limit):
            user.usage_limit = int(dev_limit)
            db.commit()
        return user

    if not authorization or not authorization.startswith("Bearer "):
        raise HTTPException(status_code=401, detail="Missing Authorization header")

    token = authorization.removeprefix("Bearer ").strip()

    try:
        claims = _verify_jwt(token)
    except HTTPException:
        raise
    except Exception as e:
        print(f"[auth] Unexpected auth error: {e}")
        raise HTTPException(status_code=401, detail=f"Auth error: {e}")

    user_id = claims.get("sub")
    if not user_id:
        raise HTTPException(status_code=401, detail="No sub claim in token")

    email = claims.get("email", "")
    name = (
        f"{claims.get('given_name', '')} {claims.get('family_name', '')}".strip()
        or claims.get("name", "")
        or email
    )

    user = _upsert_user(db, user_id, email, name)
    return user
