"""
Sign-in with DEV_MODE off: only tokens signed by our own Clerk instance get in.

Run from backend/ with:
    .venv/bin/python test_auth.py
"""

import base64
import json
import os
import sys
import tempfile
import time
from pathlib import Path

os.environ["DEV_MODE"] = "false"
os.environ.setdefault("VOXMIDI_DATA_DIR", tempfile.mkdtemp())
OUR_HOST = "happy-otter-12.clerk.accounts.dev"
os.environ["CLERK_PUBLISHABLE_KEY"] = "pk_test_" + base64.b64encode(f"{OUR_HOST}$".encode()).decode().rstrip("=")
os.environ.pop("CLERK_ISSUER", None)
os.environ["CLERK_AUTHORIZED_PARTIES"] = "https://voxmidi.com"
sys.path.insert(0, str(Path(__file__).parent / "app"))
os.chdir(Path(__file__).parent / "app")

import jwt  # noqa: E402
from cryptography.hazmat.primitives.asymmetric import rsa  # noqa: E402
from jwt.algorithms import RSAAlgorithm  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402

from middleware import auth  # noqa: E402
from main import app  # noqa: E402
from database import init_db  # noqa: E402

init_db()

OUR_ISS = f"https://{OUR_HOST}"
EVIL_ISS = "https://evil.example.com"


def keypair(kid):
    key = rsa.generate_private_key(public_exponent=65537, key_size=2048)
    jwk = json.loads(RSAAlgorithm.to_jwk(key.public_key()))
    jwk.update(kid=kid, alg="RS256", use="sig")
    return key, jwk


ours, ours_jwk = keypair("ours")
evil, evil_jwk = keypair("evil")
fetched = []


def fake_jwks(issuer):
    fetched.append(issuer)
    return {"keys": [ours_jwk]} if issuer == OUR_ISS else {"keys": [evil_jwk]}


auth._get_jwks = fake_jwks


def token(key, kid, **over):
    now = int(time.time())
    claims = {"sub": "user_abc", "iss": OUR_ISS, "iat": now, "nbf": now, "exp": now + 60, "azp": "https://voxmidi.com"}
    claims.update(over)
    claims = {k: v for k, v in claims.items() if v is not None}
    return jwt.encode(claims, key, algorithm="RS256", headers={"kid": kid})


client = TestClient(app)


def usage(tok=None):
    h = {"Authorization": f"Bearer {tok}"} if tok else {}
    return client.get("/api/usage", headers=h)


def check(name, cond):
    print(("PASS " if cond else "FAIL ") + name)
    if not cond:
        sys.exit(1)


check("issuer is read from the publishable key", auth.allowed_issuer() == OUR_ISS)
check("no token is refused", usage().status_code == 401)
check("our own token gets in", usage(token(ours, "ours")).status_code == 200)

fetched.clear()
r = usage(token(evil, "evil", iss=EVIL_ISS))
check("a token signed by someone else's issuer is refused", r.status_code == 401)
check("and their key server is never contacted", EVIL_ISS not in fetched)

check("a forged token claiming our issuer is refused", usage(token(evil, "ours")).status_code == 401)
check("an expired token is refused", usage(token(ours, "ours", exp=int(time.time()) - 120)).status_code == 401)
check("a token for another site is refused", usage(token(ours, "ours", azp="https://other.site")).status_code == 401)
check("a token without exp is refused", usage(token(ours, "ours", exp=None)).status_code == 401)
none_tok = jwt.encode({"sub": "user_abc", "iss": OUR_ISS, "exp": int(time.time()) + 60}, key="", algorithm="none")
check("an unsigned token is refused", usage(none_tok).status_code == 401)
check("garbage is refused", usage("not.a.token").status_code == 401)

# Paid AI routes need sign-in too
for path in ["/api/enhance-prompt", "/api/ai-generate-lyrics", "/api/workshop/generate"]:
    check(f"{path} needs sign-in", client.post(path, data={"rough_prompt": "x", "prompt": "x", "theme": "x"}).status_code == 401)
check("/api/workshop/reference needs sign-in", client.post("/api/workshop/reference", files={"audio": ("a.wav", b"RIFF")}).status_code == 401)
check("/api/preview upload needs sign-in", client.post("/api/preview", files={"midi": ("a.mid", b"MThd")}).status_code == 401)

# Without the key or issuer the server says sign-in isn't set up
os.environ.pop("CLERK_PUBLISHABLE_KEY")
check("missing Clerk settings give a clear 503", usage(token(ours, "ours")).status_code == 503)
os.environ["CLERK_ISSUER"] = OUR_ISS + "/"
check("CLERK_ISSUER works on its own", usage(token(ours, "ours")).status_code == 200)

print("All sign-in checks passed")
