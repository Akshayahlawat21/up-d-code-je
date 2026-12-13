"""Validation helpers for Dakini-generated inbound webhook URLs."""

import re
from urllib.parse import urlsplit

_ALLOWED_PATH_SEGMENT = re.compile(r"^[A-Za-z0-9-]{1,160}$")


def validate_dakini_inbound_webhook_url(url: str, provider_agent_id: str) -> str:
    """Validate the documented /<auth_id>/<agent_id>/<webhook_id> URL shape.

    Dakini's inbound webhook route treats the final path segment as an opaque
    dispatch/batch identifier. Text accidentally pasted after that segment
    (for example ``DAKINI_AGENT_ID=...``) becomes part of the provider queue ID
    and causes a 502 INVALID_ARGUMENT after the webhook itself returns 200.
    """
    value = (url or "").strip()
    if not value:
        raise ValueError("Inbound webhook URL is empty")
    if any(ch.isspace() for ch in value):
        raise ValueError("Dakini inbound webhook URL contains an invalid path segment (whitespace). Paste the generated URL exactly; do not append environment-variable text such as DAKINI_AGENT_ID=...")

    try:
        parsed = urlsplit(value)
        parsed_port = parsed.port
    except ValueError as exc:
        raise ValueError("Dakini inbound webhook URL is malformed") from exc
    if (
        parsed.scheme.lower() != "https"
        or (parsed.hostname or "").lower() != "webhook.dakini-ai.com"
        or parsed.username
        or parsed.password
        or parsed_port is not None
        or parsed.query
        or parsed.fragment
    ):
        raise ValueError("Use the HTTPS Dakini-generated webhook.dakini-ai.com URL without query parameters")

    segments = [segment for segment in parsed.path.split("/") if segment]
    if len(segments) != 3:
        raise ValueError("Dakini inbound webhook URL must contain exactly three path segments: AUTH_ID / AGENT_ID / WEBHOOK_ID")
    if not all(_ALLOWED_PATH_SEGMENT.fullmatch(segment) for segment in segments):
        raise ValueError("Dakini inbound webhook URL contains an invalid path segment. Paste the generated URL exactly; do not append environment-variable text such as DAKINI_AGENT_ID=...")
    if segments[1] != str(provider_agent_id).strip():
        raise ValueError("The Agent ID inside the Dakini webhook URL does not match the Dakini Agent ID field")

    return value
