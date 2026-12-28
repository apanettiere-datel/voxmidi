"""Check every real service VoxMIDI is set up to use, with your own keys.

Run it on the home PC, inside the backend container so it sees backend/.env
and the GPU services on the host:

    docker compose -f docker-compose.workstation.yml exec backend python check_services.py
    docker compose -f docker-compose.workstation.yml exec backend python check_services.py --spend

By default every check is free: it only asks each service whether the key is
valid (and, where the service shows it, what credit is left). Nothing is
generated. With --spend it also makes one tiny real request to the text AI
services (Claude and OpenAI), a few tokens each, so the exact model the app
uses is proven to answer. Music, drum and stem services are never run here,
because even a short render costs credits: try one in the app instead.

Prints one line per service: OK, SKIP (not set up, the app uses its free
stand-in), or FAIL with the reason. Exits 1 if anything failed.
"""

import argparse
import asyncio
import os
import sys

import httpx

TIMEOUT = 20.0
results = []


def report(name, status, detail=""):
    results.append(status)
    print(f"{status:<5} {name:<26} {detail}")


def env(name):
    return os.environ.get(name, "").strip()


def get(url, headers=None):
    return httpx.get(url, headers=headers or {}, timeout=TIMEOUT)


def check_clerk():
    from middleware.auth import allowed_issuer, DEV_MODE
    if DEV_MODE:
        report("Sign-in (Clerk)", "SKIP", "DEV_MODE=true: no sign-in. Fine on a private network, not on voxmidi.com.")
        return
    iss = allowed_issuer()
    if not iss:
        report("Sign-in (Clerk)", "FAIL", "DEV_MODE is off but CLERK_PUBLISHABLE_KEY (or CLERK_ISSUER) is missing.")
        return
    try:
        r = get(f"{iss}/.well-known/jwks.json")
        keys = r.json().get("keys", []) if r.status_code == 200 else []
        if keys:
            report("Sign-in (Clerk)", "OK", f"{iss} has {len(keys)} signing key(s)")
        else:
            report("Sign-in (Clerk)", "FAIL", f"{iss} answered {r.status_code} with no signing keys. Check the publishable key.")
    except httpx.HTTPError as e:
        report("Sign-in (Clerk)", "FAIL", f"couldn't reach {iss}: {e}")


async def check_claude(spend):
    if not env("ANTHROPIC_API_KEY"):
        report("Claude (Ask, Make a song)", "SKIP", "no ANTHROPIC_API_KEY: Ask uses the rule-based planner")
        return
    import anthropic
    from pipelines.claude_composer import MODEL
    workspace = env("ANTHROPIC_WORKSPACE_ID")
    client = anthropic.AsyncAnthropic(default_headers={"anthropic-workspace-id": workspace} if workspace else None)
    try:
        ids = [m.id async for m in client.models.list()]
    except anthropic.AuthenticationError:
        report("Claude (Ask, Make a song)", "FAIL", "the key was refused")
        return
    except anthropic.APIError as e:
        report("Claude (Ask, Make a song)", "FAIL", f"{type(e).__name__}: {e}")
        return
    if MODEL not in ids:
        report("Claude (Ask, Make a song)", "FAIL", f"key works, but model {MODEL} isn't available to it. Set CLAUDE_MODEL to one of: {', '.join(ids[:6])}")
        return
    if not spend:
        report("Claude (Ask, Make a song)", "OK", f"key works, {MODEL} available (free check)")
        return
    try:
        msg = await client.messages.create(
            model=MODEL,
            max_tokens=200,
            output_config={"effort": "low"},
            messages=[{"role": "user", "content": "Reply with the single word: ready"}],
        )
    except anthropic.APIError as e:
        report("Claude (Ask, Make a song)", "FAIL", f"tiny request failed: {type(e).__name__}: {e}")
        return
    if msg.stop_reason == "refusal":
        report("Claude (Ask, Make a song)", "FAIL", "tiny request was refused")
        return
    used = msg.usage.input_tokens + msg.usage.output_tokens
    report("Claude (Ask, Make a song)", "OK", f"{MODEL} answered a tiny request ({used} tokens)")


def check_openai(spend):
    key = env("OPENAI_API_KEY")
    if not key:
        report("OpenAI (prompt, lyrics)", "SKIP", "no OPENAI_API_KEY: Enhance prompt and AI lyrics report that the key is missing")
        return
    model = env("OPENAI_MODEL") or "gpt-4o-mini"
    h = {"Authorization": f"Bearer {key}"}
    try:
        r = get("https://api.openai.com/v1/models", h)
    except httpx.HTTPError as e:
        report("OpenAI (prompt, lyrics)", "FAIL", f"couldn't reach OpenAI: {e}")
        return
    if r.status_code != 200:
        report("OpenAI (prompt, lyrics)", "FAIL", f"key refused ({r.status_code})")
        return
    ids = {m.get("id") for m in r.json().get("data", [])}
    if model not in ids:
        report("OpenAI (prompt, lyrics)", "FAIL", f"key works, but {model} isn't offered any more. Set OPENAI_MODEL.")
        return
    note = " gpt-4o-mini shuts down Jan 14, 2027: set OPENAI_MODEL before then." if model == "gpt-4o-mini" else ""
    if not spend:
        report("OpenAI (prompt, lyrics)", "OK", f"key works, {model} offered (free check).{note}")
        return
    try:
        r = httpx.post("https://api.openai.com/v1/chat/completions", headers=h, timeout=TIMEOUT, json={
            "model": model, "messages": [{"role": "user", "content": "Reply with the single word: ready"}],
        })
    except httpx.HTTPError as e:
        report("OpenAI (prompt, lyrics)", "FAIL", f"tiny request failed: {e}")
        return
    if r.status_code != 200:
        report("OpenAI (prompt, lyrics)", "FAIL", f"tiny request failed ({r.status_code}): {r.text[:160]}")
        return
    report("OpenAI (prompt, lyrics)", "OK", f"{model} answered a tiny request.{note}")


def check_fal():
    key = env("FAL_KEY")
    if not key:
        report("fal (AI drums, polish)", "SKIP", "no FAL_KEY: AI drums and polish use the free stand-in")
        return
    try:
        r = get("https://api.fal.ai/v1/account/billing?expand=credits", {"Authorization": f"Key {key}"})
    except httpx.HTTPError as e:
        report("fal (AI drums, polish)", "FAIL", f"couldn't reach fal: {e}")
        return
    if r.status_code == 200:
        c = r.json().get("credits") or {}
        bal = f", {c.get('current_balance')} {c.get('currency', '')} credit left" if c else ""
        report("fal (AI drums, polish)", "OK", f"key works{bal}")
    elif r.status_code == 403:
        report("fal (AI drums, polish)", "OK", "key accepted (it can't read billing, which is fine)")
    else:
        report("fal (AI drums, polish)", "FAIL", f"key refused ({r.status_code})")


def check_eleven():
    key = env("ELEVENLABS_API_KEY")
    if not key:
        report("ElevenLabs (AI parts)", "SKIP", "no ELEVENLABS_API_KEY: AI audio parts use the free stand-in")
        return
    try:
        r = get("https://api.elevenlabs.io/v1/user/subscription", {"xi-api-key": key})
    except httpx.HTTPError as e:
        report("ElevenLabs (AI parts)", "FAIL", f"couldn't reach ElevenLabs: {e}")
        return
    if r.status_code == 200:
        s = r.json()
        left = (s.get("character_limit") or 0) - (s.get("character_count") or 0)
        report("ElevenLabs (AI parts)", "OK", f"key works, plan {s.get('tier', '?')}, {left} credits left this period")
    else:
        report("ElevenLabs (AI parts)", "FAIL", f"key refused ({r.status_code})")


def check_replicate():
    key = env("REPLICATE_API_TOKEN")
    if not key:
        report("Replicate (stem split)", "SKIP", "no REPLICATE_API_TOKEN: link and upload splitting uses the stand-in")
        return
    h = {"Authorization": f"Bearer {key}"}
    try:
        r = get("https://api.replicate.com/v1/account", h)
        if r.status_code != 200:
            report("Replicate (stem split)", "FAIL", f"token refused ({r.status_code})")
            return
        from pipelines.separator import REPLICATE_DEMUCS
        owner_name, version = REPLICATE_DEMUCS.split(":")
        v = get(f"https://api.replicate.com/v1/models/{owner_name}/versions/{version}", h)
    except httpx.HTTPError as e:
        report("Replicate (stem split)", "FAIL", f"couldn't reach Replicate: {e}")
        return
    if v.status_code == 200:
        report("Replicate (stem split)", "OK", f"token works, {owner_name} model version still published")
    else:
        report("Replicate (stem split)", "FAIL", f"token works, but the Demucs model version answered {v.status_code}")


def check_minimax():
    if env("MINIMAX_API_KEY"):
        report("MiniMax direct", "OK?", "key is set; MiniMax has no free key check, so try one song in the app")
    else:
        report("MiniMax direct", "SKIP", "not used (MiniMax runs through fal when FAL_KEY is set)")


def check_local(name, var, key_var, health_required=True):
    url = env(var).rstrip("/")
    if not url:
        report(name, "SKIP", f"no {var}: the app uses its free stand-in")
        return
    h = {"Authorization": f"Bearer {env(key_var)}"} if env(key_var) else {}
    try:
        r = get(f"{url}/health", h)
    except httpx.HTTPError as e:
        report(name, "FAIL", f"{url} isn't answering ({type(e).__name__}). Is it running on the PC?")
        return
    if r.status_code == 200:
        report(name, "OK", f"{url}/health answered 200")
    elif r.status_code < 500 and not health_required:
        report(name, "OK", f"{url} is answering ({r.status_code} on /health, which this service may not have)")
    else:
        report(name, "FAIL", f"{url}/health answered {r.status_code}")


async def main():
    ap = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    ap.add_argument("--spend", action="store_true", help="also send one tiny request to Claude and OpenAI (a few tokens each)")
    args = ap.parse_args()
    check_clerk()
    await check_claude(args.spend)
    check_openai(args.spend)
    check_fal()
    check_eleven()
    check_replicate()
    check_minimax()
    check_local("ACE-Step (Band, Cover)", "ACESTEP_API_URL", "ACESTEP_API_KEY")
    check_local("Demucs (split takes)", "DEMUCS_API_URL", "DEMUCS_API_KEY", health_required=False)
    failed = results.count("FAIL")
    print(f"\n{results.count('OK')} OK, {results.count('SKIP')} not set up, {failed} failed")
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(asyncio.run(main()))
