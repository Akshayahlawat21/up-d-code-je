"""One-shot sales-call transcript analysis. Results are returned to the UI only;
this module deliberately does not persist AI outputs to the CRM database.
"""
from __future__ import annotations

import asyncio
import json
import logging
import re
from typing import Any, Optional
import uuid

import httpx
from fastapi import HTTPException
from sqlalchemy.ext.asyncio import AsyncSession

from backend.app.application.services.credential_service import (
    CredentialRevokedError,
    CredentialService,
)
from backend.app.core.config import settings
from backend.app.core.secrets import CredentialEncryptionError
from backend.app.ai.prompts import TRANSCRIPT_ANALYSIS_SYSTEM_PROMPT

logger = logging.getLogger("backend.ai.transcript_analysis")


def _as_text(value: object) -> str:
    return value.strip() if isinstance(value, str) else ""


def _as_string_list(value: object) -> list[str]:
    if isinstance(value, str):
        candidates = re.split(r"\n|\s*;\s*", value)
    elif isinstance(value, list):
        candidates = value
    else:
        candidates = []
    return [item.strip() for item in candidates if isinstance(item, str) and item.strip()]


def parse_transcript_analysis(content: str) -> dict:
    """Parse and normalize the Gemini response to the two-output UI contract."""
    raw = content.strip()
    if "```" in raw:
        match = re.search(r"```(?:json)?\s*(\{.*?\})\s*```", raw, re.DOTALL | re.IGNORECASE)
        if match:
            raw = match.group(1).strip()
        else:
            raw = re.sub(r"^```(?:json)?\s*", "", raw, flags=re.IGNORECASE)
            raw = re.sub(r"\s*```$", "", raw).strip()

    parsed = None
    try:
        parsed = json.loads(raw)
    except json.JSONDecodeError:
        start, end = raw.find("{"), raw.rfind("}")
        if start < 0 or end <= start:
            raise HTTPException(status_code=502, detail="AI Service received an invalid transcript-analysis response from Gemini")
        try:
            parsed = json.loads(raw[start : end + 1])
        except json.JSONDecodeError as exc:
            raise HTTPException(status_code=502, detail="AI Service received an invalid transcript-analysis response from Gemini") from exc

    if not isinstance(parsed, dict):
        raise HTTPException(status_code=502, detail="AI Service received an invalid transcript-analysis response from Gemini")

    raw_summary = parsed.get("summary") if isinstance(parsed.get("summary"), dict) else {}
    raw_improvements = parsed.get("improvements") if isinstance(parsed.get("improvements"), dict) else {}
    summary = {
        "call_summary": _as_text(raw_summary.get("call_summary")),
        "positive_feedback": _as_string_list(raw_summary.get("positive_feedback")),
        "negative_feedback": _as_string_list(raw_summary.get("negative_feedback")),
        "customer_needs": _as_string_list(raw_summary.get("customer_needs")),
        "buying_signals": _as_string_list(raw_summary.get("buying_signals")),
        "product_interest": _as_text(raw_summary.get("product_interest")),
        "product_interest_evidence": _as_text(raw_summary.get("product_interest_evidence")),
        "product_interest_confidence": (
            _as_text(raw_summary.get("product_interest_confidence")).lower()
            if _as_text(raw_summary.get("product_interest_confidence")).lower() in {"high", "medium", "low", "unknown"}
            else "unknown"
        ),
    }
    improvements = {
        "conversion_blockers": _as_string_list(raw_improvements.get("conversion_blockers")),
        "product_improvements": _as_string_list(raw_improvements.get("product_improvements")),
        "sales_recommendations": _as_string_list(raw_improvements.get("sales_recommendations")),
        "next_steps": _as_string_list(raw_improvements.get("next_steps")),
    }
    if not summary["call_summary"]:
        summary["call_summary"] = "No concise summary was returned. Review the transcript for details."
    return {"summary": summary, "improvements": improvements}


def _parse_org_uuid(organization_id: Any) -> Optional[uuid.UUID]:
    if organization_id is None:
        return None
    if isinstance(organization_id, uuid.UUID):
        return organization_id
    try:
        return uuid.UUID(str(organization_id).strip())
    except (ValueError, TypeError):
        return None


async def _resolve_gemini_api_key(
    session: Optional[AsyncSession],
    organization_id: Any,
) -> Optional[str]:
    if session is not None and hasattr(session, "scalar"):
        return await CredentialService(session).get_credential(
            "gemini",
            "api_key",
            organization_id=_parse_org_uuid(organization_id),
            env_fallback=settings.GEMINI_API_KEY,
        )
    clean_key = (settings.GEMINI_API_KEY or "").strip()
    return clean_key or None


async def analyze_call_transcript(
    transcript: str,
    *,
    session: Optional[AsyncSession] = None,
    organization_id: Any = None,
) -> dict:
    """Ask the configured hosted Gemini for exactly two structured outputs."""
    try:
        api_key = await _resolve_gemini_api_key(session, organization_id)
    except CredentialRevokedError as exc:
        raise HTTPException(
            status_code=503,
            detail="GEMINI_API_KEY credential has been revoked",
        ) from exc
    except CredentialEncryptionError as exc:
        raise HTTPException(
            status_code=503,
            detail="GEMINI_API_KEY credential could not be decrypted",
        ) from exc

    if not api_key:
        raise HTTPException(status_code=503, detail="GEMINI_API_KEY is not configured on the backend server")
    if not transcript or not transcript.strip():
        raise HTTPException(status_code=422, detail="A non-empty call transcript is required")

    messages = [
        {"role": "system", "content": TRANSCRIPT_ANALYSIS_SYSTEM_PROMPT},
        {"role": "user", "content": f"Analyze this call transcript:\n\n{transcript.strip()}"},
    ]

    last_error: Exception | None = None
    for model in settings.gemini_model_chain:
        payload = {
            "model": model,
            "messages": messages,
            "temperature": 0.2,
            "response_format": {"type": "json_object"},
        }
        headers = {
            "Authorization": f"Bearer {api_key}",
            "Content-Type": "application/json",
        }
        url = f"{settings.GEMINI_BASE_URL.rstrip('/')}/chat/completions"

        try:
            async with httpx.AsyncClient(timeout=settings.GEMINI_TIMEOUT_SECONDS) as client:
                response = await client.post(url, json=payload, headers=headers)

            if response.status_code == 404:
                logger.warning(f"Gemini model {model} not found at {url}; falling back.")
                continue

            if response.status_code == 429:
                retry_after = response.headers.get("Retry-After", "30")
                raise HTTPException(status_code=429, detail=f"Gemini quota exhausted. Retry after {retry_after}s.")

            response.raise_for_status()
            data = response.json()
            content = data["choices"][0]["message"]["content"]
            return parse_transcript_analysis(content)

        except httpx.HTTPStatusError as exc:
            last_error = exc
            logger.error(f"Gemini call failed with HTTP {exc.response.status_code}: {exc.response.text}")
            break
        except (httpx.RequestError, asyncio.TimeoutError) as exc:
            last_error = exc
            logger.warning(f"Timeout/Network error querying Gemini model {model}: {exc}")
            continue

    if last_error:
        raise HTTPException(status_code=502, detail=f"Failed to communicate with AI provider: {str(last_error)}")
    raise HTTPException(status_code=502, detail="All configured AI models failed to respond.")

