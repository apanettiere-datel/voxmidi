"""Short text jobs on Claude Haiku: Enhance prompt, AI lyrics, and the MIDI
Workshop's composition plan. These used OpenAI's gpt-4o-mini, which OpenAI
turns off on Jan 14, 2027.

Uses the same ANTHROPIC_API_KEY (and ANTHROPIC_WORKSPACE_ID, if set) as the
studio's Ask feature. CLAUDE_TEXT_MODEL overrides the model.
"""

import json
import os

import anthropic

MODEL = os.environ.get("CLAUDE_TEXT_MODEL", "claude-haiku-5-5")


class ClaudeTextError(Exception):
    """A readable problem to show the user."""


def configured() -> bool:
    return bool(os.environ.get("ANTHROPIC_API_KEY"))


def _client() -> anthropic.Anthropic:
    workspace = os.environ.get("ANTHROPIC_WORKSPACE_ID")
    return anthropic.Anthropic(default_headers={"anthropic-workspace-id": workspace} if workspace else None)


def _call(system: str, user: str, schema: dict | None, label: str):
    output_config = {"effort": "low"}
    if schema:
        output_config["format"] = {"type": "json_schema", "schema": schema}
    try:
        msg = _client().messages.create(
            model=MODEL,
            max_tokens=16000,
            system=system,
            output_config=output_config,
            messages=[{"role": "user", "content": user}],
        )
    except anthropic.AuthenticationError:
        raise ClaudeTextError("The AI key on this server is not valid.")
    except anthropic.RateLimitError:
        raise ClaudeTextError("The AI is busy right now. Try again in a minute.")
    except anthropic.APIStatusError as exc:
        raise ClaudeTextError(f"The AI service returned an error ({exc.status_code}). Try again.")
    except anthropic.APIConnectionError:
        raise ClaudeTextError("Couldn't reach the AI service. Check the server's network.")

    if msg.stop_reason == "refusal":
        raise ClaudeTextError("The AI didn't write that one. Try different words.")
    if msg.stop_reason != "end_turn":
        raise ClaudeTextError("The AI reply came back incomplete. Try again.")
    text = next((b.text for b in reversed(msg.content) if b.type == "text"), "").strip()
    print(f"[claude-text] {label} model={MODEL} in={msg.usage.input_tokens} out={msg.usage.output_tokens}")
    if not text:
        raise ClaudeTextError("The AI reply was empty. Try again.")
    return text


def write(system: str, user: str, label: str) -> str:
    """Plain text reply."""
    return _call(system, user, None, label)


def write_json(system: str, user: str, schema: dict, label: str) -> dict:
    """Reply that matches a JSON schema (enforced by the API)."""
    text = _call(system, user, schema, label)
    try:
        return json.loads(text)
    except json.JSONDecodeError:
        raise ClaudeTextError("The AI reply wasn't readable. Try again.")
