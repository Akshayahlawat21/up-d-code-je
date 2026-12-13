"""FastAPI Router for Dakini AI Services (Copilot Chat & Transcript Analysis).
Mounted directly into the unified Dakini Backend application.
"""
from __future__ import annotations

import asyncio
import logging
from typing import Any, Optional
import uuid

import httpx
from fastapi import APIRouter, Depends, Header, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy.ext.asyncio import AsyncSession

from backend.app.application.services.credential_service import (
    CredentialRevokedError,
    CredentialService,
)
from backend.app.core.config import settings
from backend.app.core.secrets import CredentialEncryptionError
from backend.app.data.session import get_db_session
from backend.app.ai.prompts import COPILOT_SYSTEM_PROMPT
from backend.app.ai.transcript_analysis import analyze_call_transcript

logger = logging.getLogger("backend.ai.router")

router = APIRouter(prefix="/v1/ai", tags=["AI & Copilot Services"])


class TranscriptAnalysisRequest(BaseModel):
    transcript: str = Field(min_length=1, max_length=80_000)


class CRMChatRequest(BaseModel):
    messages: list[dict] = Field(min_length=1, max_length=24)
    tools: list[dict] = Field(default_factory=list, max_length=12)


def _first_token_value(usage: dict[str, Any], keys: tuple[str, ...]):
    for key in keys:
        value = usage.get(key)
        if isinstance(value, (int, float)) and not isinstance(value, bool):
            return value
    return None


def _log_gemini_token_usage(payload: dict[str, Any], model: str) -> None:
    usage = payload.get("usage") or payload.get("usageMetadata") or payload.get("usage_metadata")
    if not isinstance(usage, dict) or not usage:
        return

    input_tokens = _first_token_value(usage, ("prompt_tokens", "promptTokenCount", "input_tokens", "inputTokenCount"))
    output_tokens = _first_token_value(usage, ("completion_tokens", "candidatesTokenCount", "output_tokens", "outputTokenCount"))
    total_tokens = _first_token_value(usage, ("total_tokens", "totalTokenCount", "totalTokens"))

    logger.info(
        "AI TOKEN USAGE | model=%s | input=%s | output=%s | total=%s",
        model,
        input_tokens if input_tokens is not None else "unavailable",
        output_tokens if output_tokens is not None else "unavailable",
        total_tokens if total_tokens is not None else "unavailable",
    )


def _parse_org_uuid(raw_tenant_id: Optional[str]) -> Optional[uuid.UUID]:
    if not raw_tenant_id or not str(raw_tenant_id).strip():
        return None
    try:
        return uuid.UUID(str(raw_tenant_id).strip())
    except (ValueError, TypeError):
        return None


@router.get("/health")
async def ai_health(
    x_crm_tenant_id: Optional[str] = Header(default=None, alias="X-CRM-Tenant-Id"),
    session: AsyncSession = Depends(get_db_session),
):
    gemini_configured = False
    try:
        resolved = await CredentialService(session).get_credential(
            "gemini",
            "api_key",
            organization_id=_parse_org_uuid(x_crm_tenant_id),
            env_fallback=settings.GEMINI_API_KEY,
            raise_if_revoked=False,
        )
        gemini_configured = bool(resolved)
    except CredentialEncryptionError:
        gemini_configured = False
    return {
        "status": "ok",
        "service": "backend-ai",
        "gemini_configured": gemini_configured,
        "model": settings.GEMINI_MODEL,
    }


@router.post("/transcript-analysis", summary="Generate Summary and Improvements from a call transcript")
async def transcript_analysis(
    body: TranscriptAnalysisRequest,
    x_crm_tenant_id: Optional[str] = Header(default=None, alias="X-CRM-Tenant-Id"),
    session: AsyncSession = Depends(get_db_session),
):
    outputs = await analyze_call_transcript(
        body.transcript,
        session=session,
        organization_id=_parse_org_uuid(x_crm_tenant_id),
    )
    return {"status": "success", "outputs": outputs, "persisted": False}


@router.post("/chat", summary="Generate a CRM answer or request a controlled data tool")
async def crm_chat(
    body: CRMChatRequest,
    x_crm_tenant_id: Optional[str] = Header(default=None, alias="X-CRM-Tenant-Id"),
    session: AsyncSession = Depends(get_db_session),
):
    try:
        api_key = await CredentialService(session).get_credential(
            "gemini",
            "api_key",
            organization_id=_parse_org_uuid(x_crm_tenant_id),
            env_fallback=settings.GEMINI_API_KEY,
        )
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
        raise HTTPException(
            status_code=503,
            detail="GEMINI_API_KEY is not configured on the backend server",
        )

    messages = [{"role": "system", "content": COPILOT_SYSTEM_PROMPT}]
    allowed_roles = {"user", "assistant", "tool"}

    for item in body.messages[-12:]:
        if not isinstance(item, dict):
            continue

        role = str(item.get("role") or "").lower()
        if role not in allowed_roles:
            continue

        content = item.get("content")
        normalized: dict[str, Any] = {"role": role}

        if content is not None:
            normalized["content"] = str(content)[:12_000]

        if role == "assistant" and isinstance(item.get("tool_calls"), list):
            normalized["tool_calls"] = item["tool_calls"][:8]

        if role == "tool" and item.get("tool_call_id"):
            normalized["tool_call_id"] = str(item["tool_call_id"])[:100]

        messages.append(normalized)

    url = f"{settings.GEMINI_BASE_URL.rstrip('/')}/chat/completions"

    request_payload: dict[str, Any] = {
        "messages": messages,
        "max_tokens": 1200,
    }

    if body.tools:
        request_payload["tools"] = body.tools
        request_payload["tool_choice"] = "auto"

    headers = {
        "Authorization": f"Bearer {api_key}",
        "Content-Type": "application/json",
    }

    model_chain = settings.gemini_model_chain
    last_exception = None

    for model in model_chain:
        model_payload = {**request_payload, "model": model}

        try:
            async with httpx.AsyncClient(
                timeout=httpx.Timeout(
                    settings.GEMINI_TIMEOUT_SECONDS,
                    connect=5.0,
                )
            ) as client:
                response = await client.post(
                    url,
                    headers=headers,
                    json=model_payload,
                )
                response.raise_for_status()

            payload = response.json()
            if not isinstance(payload, dict):
                raise ValueError("Gemini returned a non-object JSON response")

            _log_gemini_token_usage(payload, model)

            choices = payload.get("choices")
            if not isinstance(choices, list) or not choices:
                raise ValueError("Gemini response did not contain any choices")

            first_choice = choices[0]
            if not isinstance(first_choice, dict):
                raise ValueError("Gemini returned an invalid choice")

            assistant_message = first_choice.get("message")
            if not isinstance(assistant_message, dict):
                raise ValueError("Gemini returned an invalid assistant message")

            if not assistant_message.get("content") and not assistant_message.get("tool_calls"):
                raise ValueError("Gemini returned an empty CRM response")

            return {
                "status": "success",
                "message": assistant_message,
                "model": model,
                "persisted": False,
            }

        except httpx.HTTPStatusError as exc:
            status = exc.response.status_code
            provider_body = (exc.response.text or "")[:1200]
            if api_key:
                provider_body = provider_body.replace(api_key, "[REDACTED]")
            if settings.GEMINI_API_KEY:
                provider_body = provider_body.replace(settings.GEMINI_API_KEY, "[REDACTED]")

            logger.error(
                "Gemini provider failed: status=%s model=%s body=%s",
                status,
                model,
                provider_body,
            )

            if status == 404 and model != model_chain[-1]:
                last_exception = exc
                continue

            body_lower = provider_body.lower()
            daily_quota = status == 429 and any(
                marker in body_lower
                for marker in ("per_day", "per day", "requests_per_day", "daily")
            )

            if daily_quota:
                raise HTTPException(
                    status_code=429,
                    detail="Gemini daily API quota has been reached. Please try again after the quota resets.",
                ) from exc

            if status == 429:
                retry_after = exc.response.headers.get("Retry-After", "30")
                raise HTTPException(
                    status_code=429,
                    detail=f"AI service is currently rate limited. Please try again in {retry_after} seconds.",
                    headers={"Retry-After": str(retry_after)},
                ) from exc

            last_exception = exc
            break

        except (httpx.RequestError, asyncio.TimeoutError) as exc:
            last_exception = exc
            logger.warning("AI request error on model %s: %s", model, exc)
            continue

    raise HTTPException(
        status_code=502,
        detail=f"All configured Gemini models failed to return a response: {str(last_exception)}",
    )

