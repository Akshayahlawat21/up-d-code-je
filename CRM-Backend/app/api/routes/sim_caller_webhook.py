"""Inbound SIM Caller APK webhook receiver (Layer 3)."""

import base64
import binascii
import hmac
import json
import logging
from typing import Any, Optional
import uuid

from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import ValidationError
from sqlalchemy.ext.asyncio import AsyncSession

from backend.app.application.services.credential_service import (
    CredentialRevokedError,
    CredentialService,
)
from backend.app.application.services.integration_mapping_service import (
    IntegrationMappingError,
    IntegrationMappingService,
    IntegrationResolution,
    SIM_CALLER_PROVIDER,
    verify_hashed_token,
)
from backend.app.application.services.sim_caller_service import (
    SimCallerWebhookError,
    SimCallerWebhookPayload,
    process_sim_caller_event,
)
from backend.app.core.config import settings
from backend.app.core.secrets import CredentialEncryptionError
from backend.app.data.session import get_db_session

logger = logging.getLogger("backend.sim_caller_webhook")

router = APIRouter(prefix="/v1/sim-caller", tags=["SIM Caller Webhook"])


def _authorize_internal_gateway(request: Request) -> str:
    """Verify the bootstrap Layer 2 -> Layer 3 shared secret independently of APK tokens."""
    expected_secret = (settings.SIM_CALLER_WEBHOOK_SECRET or "").strip()
    if not expected_secret:
        logger.error("SIM Caller webhook rejected because SIM_CALLER_WEBHOOK_SECRET is not configured")
        raise HTTPException(status_code=503, detail="SIM Caller webhook integration is not configured")

    secret_header = (settings.SIM_CALLER_WEBHOOK_SECRET_HEADER or "X-Sim-Caller-Webhook-Secret").strip()
    supplied_secret = (request.headers.get(secret_header) or "").strip()
    if not supplied_secret or not hmac.compare_digest(supplied_secret, expected_secret):
        raise HTTPException(status_code=401, detail="Invalid internal SIM Caller gateway credentials")
    return expected_secret


def _extract_apk_token_candidates(request: Request) -> list[str]:
    """Extract forwarded or direct APK webhook token candidates (Bearer, X-API-Key, Basic)."""
    candidates: list[str] = []
    for header_name in (
        "X-Sim-Caller-Webhook-Token",
        "X-Sim-Caller-Webhook-Token-Alt",
        "X-API-Key",
    ):
        value = (request.headers.get(header_name) or "").strip()
        if value:
            candidates.append(value)

    authorization = (request.headers.get("Authorization") or "").strip()
    lower_auth = authorization.lower()
    if lower_auth.startswith("bearer "):
        token = authorization[7:].strip()
        if token:
            candidates.append(token)
    elif lower_auth.startswith("basic "):
        encoded = authorization[6:].strip()
        if encoded:
            try:
                decoded = base64.b64decode(encoded, validate=True).decode("utf-8")
                if decoded:
                    candidates.append(decoded)
                    if ":" in decoded:
                        _, password = decoded.split(":", 1)
                        if password:
                            candidates.append(password)
            except (binascii.Error, UnicodeDecodeError):
                pass
    return candidates


async def _authorize_apk_webhook_token(
    request: Request,
    session: AsyncSession,
    resolution: IntegrationResolution,
    internal_secret: str,
) -> None:
    """Validate the external APK token bound to the resolved integration or CredentialService."""
    candidates = [
        candidate
        for candidate in _extract_apk_token_candidates(request)
        if not hmac.compare_digest(candidate, internal_secret)
    ]
    if not candidates:
        raise HTTPException(status_code=401, detail="Invalid SIM Caller APK webhook token")

    mapping_service = IntegrationMappingService(session)
    token_owner = await mapping_service.find_by_token_candidates(SIM_CALLER_PROVIDER, candidates)
    if token_owner is not None:
        if resolution.integration is not None:
            if token_owner.id != resolution.integration.id:
                raise HTTPException(status_code=401, detail="Invalid SIM Caller APK webhook token")
        elif token_owner.organization_id != resolution.crm_organization_id:
            raise HTTPException(status_code=401, detail="Invalid SIM Caller APK webhook token")

    if resolution.integration is not None and resolution.integration.auth_token_hash:
        if not verify_hashed_token(candidates, resolution.integration.auth_token_hash):
            raise HTTPException(status_code=401, detail="Invalid SIM Caller APK webhook token")
        return

    try:
        expected_apk_token = await CredentialService(session).get_credential(
            "sim_caller",
            "webhook_token",
            organization_id=resolution.crm_organization_id,
            env_fallback=settings.SIM_CALLER_WEBHOOK_TOKEN,
            raise_if_revoked=True,
        )
    except CredentialRevokedError as exc:
        raise HTTPException(status_code=401, detail="SIM Caller webhook token has been revoked") from exc
    except CredentialEncryptionError as exc:
        raise HTTPException(status_code=503, detail="SIM Caller webhook token could not be decrypted") from exc

    if not expected_apk_token:
        logger.error("SIM Caller APK webhook token is not configured in Supabase or environment")
        raise HTTPException(status_code=503, detail="SIM Caller APK webhook token is not configured")

    if hmac.compare_digest(expected_apk_token, internal_secret):
        logger.error("SIM Caller APK token and internal gateway secret must be distinct")
        raise HTTPException(status_code=503, detail="SIM Caller webhook credentials are not safely separated")

    if not any(hmac.compare_digest(candidate, expected_apk_token) for candidate in candidates):
        raise HTTPException(status_code=401, detail="Invalid SIM Caller APK webhook token")


@router.post("/webhook")
async def receive_sim_caller_webhook(
    request: Request,
    session: AsyncSession = Depends(get_db_session),
) -> dict[str, Any]:
    """Authenticate gateway + APK token, resolve org mapping, validate, and persist SIM calls."""
    internal_secret = _authorize_internal_gateway(request)

    try:
        raw_body = await request.body()
        raw_payload = json.loads(raw_body.decode("utf-8") or "{}")
    except Exception as exc:
        raise HTTPException(status_code=400, detail="Invalid SIM Caller JSON payload") from exc

    if not isinstance(raw_payload, dict):
        raise HTTPException(status_code=422, detail="Webhook body must be a JSON object")

    raw_org_id = raw_payload.get("organisation_id")
    clean_org_id = raw_org_id.strip() if isinstance(raw_org_id, str) and raw_org_id.strip() else None
    mapping_service = IntegrationMappingService(session)
    try:
        resolution = await mapping_service.resolve_webhook_organisation(
            SIM_CALLER_PROVIDER,
            clean_org_id,
            allow_direct_org_fallback=True,
        )
    except IntegrationMappingError:
        resolution = IntegrationResolution(None, None, "unmapped")

    await _authorize_apk_webhook_token(
        request,
        session,
        resolution,
        internal_secret,
    )

    if resolution.is_inactive_or_revoked:
        raise HTTPException(
            status_code=403,
            detail="SIM Caller integration is inactive or revoked for this organisation",
        )

    raw_event = raw_payload.get("event")
    if isinstance(raw_event, str) and raw_event.strip().lower() == "crm.test":
        logger.info(
            "SIM Caller connectivity test webhook verified ext_org_id=%s crm_org_id=%s mapping_source=%s",
            clean_org_id,
            resolution.crm_organization_id,
            resolution.mapping_source,
        )
        return {
            "status": "ok",
            "event": "crm.test",
            "authenticated": True,
            "organisation_id": clean_org_id,
            "crm_organisation_id": str(resolution.crm_organization_id) if resolution.crm_organization_id else None,
            "mapped": resolution.mapping_source == "mapped",
            "mapping_source": resolution.mapping_source,
            "message": (
                "SIM Caller webhook connectivity and organisation mapping verified"
                if resolution.crm_organization_id
                else "SIM Caller webhook connectivity verified (external organisation not yet mapped in CRM)"
            ),
        }

    try:
        payload = SimCallerWebhookPayload.model_validate(raw_payload)
    except ValidationError as exc:
        raise HTTPException(status_code=422, detail=exc.errors()) from exc

    if resolution.crm_organization_id is None:
        raise HTTPException(
            status_code=404,
            detail=f"SIM Caller organisation '{payload.organisation_id}' is not mapped to an active CRM organisation",
        )

    try:
        return await process_sim_caller_event(
            session,
            payload,
            raw_payload,
            resolved_organization_id=resolution.crm_organization_id,
            mapping_source=resolution.mapping_source,
            integration_row=resolution.integration,
        )
    except SimCallerWebhookError as exc:
        await session.rollback()
        raise HTTPException(status_code=exc.status_code, detail=exc.detail) from exc
    except Exception as exc:
        await session.rollback()
        logger.error("Unexpected SIM Caller webhook error: %s", type(exc).__name__, exc_info=True)
        raise HTTPException(status_code=500, detail="Failed to process SIM Caller webhook") from exc
