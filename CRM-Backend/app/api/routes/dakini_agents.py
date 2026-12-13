"""Per-user, unlimited Dakini voice-agent configuration endpoints."""
import hashlib
import secrets
from typing import Any
from urllib.parse import urlencode

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy import select, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from backend.app.api.dependencies import get_request_context
from backend.app.application.context import RequestContext
from backend.app.core.config import settings
from backend.app.core.secrets import (
    CredentialEncryptionError,
    decrypt_dakini_url,
    encrypt_dakini_url,
)
from backend.app.data.models.dakini_calling import DakiniAgentIntegration
from backend.app.data.session import get_db_session
from backend.app.api.schemas.common import StandardResponse
from backend.app.application.services.dakini_webhook_url import validate_dakini_inbound_webhook_url

router = APIRouter(prefix="/v1/dakini-calling/agents", tags=["Dakini Call Agents"])


def _require_manage_access(ctx: RequestContext) -> None:
    if ctx.role in {"viewer", "read_only", "readonly"}:
        raise HTTPException(status_code=403, detail="Your CRM role does not allow managing Dakini agent integrations")


def _encrypt_url(value: str) -> str:
    try:
        return encrypt_dakini_url(value)
    except CredentialEncryptionError as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc


def _decrypt_url(value: str) -> str:
    try:
        return decrypt_dakini_url(value)
    except CredentialEncryptionError as exc:
        raise HTTPException(
            status_code=500,
            detail="Could not decrypt the saved Dakini webhook URL. Verify DAKINI_AGENT_ENCRYPTION_KEY is unchanged.",
        ) from exc


def _callback_url(token: str) -> str | None:
    base = (settings.CRM_PUBLIC_WEBHOOK_URL or "").strip()
    if not base:
        return None
    if not base.startswith("https://") or "/v1/webhooks/dakini" not in base:
        raise HTTPException(status_code=503, detail="CRM_PUBLIC_WEBHOOK_URL must be the public HTTPS Layer 2 /v1/webhooks/dakini endpoint")
    return f"{base}{'&' if '?' in base else '?'}{urlencode({'token': token})}"


def _serialize(row: DakiniAgentIntegration) -> dict[str, Any]:
    return {
        "id": str(row.id), "name": row.name, "agent_id": row.provider_agent_id,
        "telephone_number": row.telephony_number,
        "inbound_webhook_url": _decrypt_url(row.inbound_webhook_url_encrypted),
        "min_lead_score": row.min_lead_score, "max_lead_score": row.max_lead_score,
        "is_default": row.is_default, "is_active": row.is_active,
        "callback_configured": bool(row.callback_token_hash),
        "callback_base_url_configured": bool((settings.CRM_PUBLIC_WEBHOOK_URL or "").strip()),
        "created_at": row.created_at.isoformat() if row.created_at else None,
        "updated_at": row.updated_at.isoformat() if row.updated_at else None,
    }


class AgentPayload(BaseModel):
    name: str = Field(min_length=1, max_length=100)
    agent_id: str = Field(min_length=1, max_length=160)
    telephone_number: str = Field(min_length=8, max_length=24)
    inbound_webhook_url: str = Field(min_length=20, max_length=2000)
    min_lead_score: int | None = Field(default=None, ge=0, le=1000)
    max_lead_score: int | None = Field(default=None, ge=0, le=1000)
    is_default: bool = False
    is_active: bool = True


def _validate_payload(body: AgentPayload) -> tuple[str, str]:
    name = body.name.strip()
    agent_id = body.agent_id.strip()
    url = body.inbound_webhook_url.strip()
    if not name or not agent_id:
        raise HTTPException(status_code=422, detail="Agent name and Dakini Agent ID are required")
    try:
        url = validate_dakini_inbound_webhook_url(url, agent_id)
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    if body.min_lead_score is not None and body.max_lead_score is not None and body.min_lead_score > body.max_lead_score:
        raise HTTPException(status_code=422, detail="Minimum lead score cannot exceed maximum lead score")
    if body.is_default and (body.min_lead_score is not None or body.max_lead_score is not None):
        raise HTTPException(status_code=422, detail="A default agent cannot also have a lead-score range")
    if body.is_default and not body.is_active:
        raise HTTPException(status_code=422, detail="An inactive agent cannot be the default agent")
    return name, url


@router.get("", response_model=StandardResponse[list[dict]])
async def list_agents(ctx: RequestContext = Depends(get_request_context), session: AsyncSession = Depends(get_db_session)):
    rows = (await session.execute(
        select(DakiniAgentIntegration).where(
            DakiniAgentIntegration.organization_id == ctx.tenant_uuid,
            DakiniAgentIntegration.user_id == ctx.user_uuid,
        ).order_by(DakiniAgentIntegration.created_at.desc())
    )).scalars().all()
    return StandardResponse(data=[_serialize(row) for row in rows], correlation_id=ctx.correlation_id)


@router.post("", status_code=201, response_model=StandardResponse[dict])
async def create_agent(body: AgentPayload, ctx: RequestContext = Depends(get_request_context), session: AsyncSession = Depends(get_db_session)):
    _require_manage_access(ctx)
    name, url = _validate_payload(body)
    token = secrets.token_urlsafe(36)
    callback_url = _callback_url(token)  # Validate the public base before persisting the one-time token hash.
    if body.is_default:
        await session.execute(update(DakiniAgentIntegration).where(
            DakiniAgentIntegration.organization_id == ctx.tenant_uuid,
            DakiniAgentIntegration.user_id == ctx.user_uuid,
        ).values(is_default=False))
    row = DakiniAgentIntegration(
        organization_id=ctx.tenant_uuid, user_id=ctx.user_uuid, created_by=ctx.user_uuid,
        name=name, provider_agent_id=body.agent_id.strip(), telephony_number=body.telephone_number.strip(),
        inbound_webhook_url_encrypted=_encrypt_url(url), callback_token_hash=hashlib.sha256(token.encode()).hexdigest(),
        min_lead_score=body.min_lead_score, max_lead_score=body.max_lead_score,
        is_default=body.is_default, is_active=body.is_active,
    )
    session.add(row)
    try:
        await session.commit()
    except IntegrityError as exc:
        await session.rollback()
        raise HTTPException(status_code=409, detail="An agent with this name or Dakini Agent ID is already configured for this user") from exc
    await session.refresh(row)
    data = _serialize(row)
    data["callback_webhook_url"] = callback_url
    data["callback_webhook_setup_required"] = callback_url is None
    return StandardResponse(data=data, correlation_id=ctx.correlation_id)


@router.put("/{agent_integration_id}", response_model=StandardResponse[dict])
async def update_agent(agent_integration_id: str, body: AgentPayload, ctx: RequestContext = Depends(get_request_context), session: AsyncSession = Depends(get_db_session)):
    try:
        import uuid
        row_id = uuid.UUID(agent_integration_id)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail="Invalid agent integration ID") from exc
    _require_manage_access(ctx)
    name, url = _validate_payload(body)
    row = await session.scalar(select(DakiniAgentIntegration).where(
        DakiniAgentIntegration.id == row_id, DakiniAgentIntegration.organization_id == ctx.tenant_uuid,
        DakiniAgentIntegration.user_id == ctx.user_uuid,
    ).with_for_update())
    if not row:
        raise HTTPException(status_code=404, detail="Dakini agent configuration not found")
    if body.is_default:
        await session.execute(update(DakiniAgentIntegration).where(
            DakiniAgentIntegration.organization_id == ctx.tenant_uuid, DakiniAgentIntegration.user_id == ctx.user_uuid,
            DakiniAgentIntegration.id != row_id,
        ).values(is_default=False))
    row.name=name; row.provider_agent_id=body.agent_id.strip(); row.telephony_number=body.telephone_number.strip()
    row.inbound_webhook_url_encrypted=_encrypt_url(url); row.min_lead_score=body.min_lead_score
    row.max_lead_score=body.max_lead_score; row.is_default=body.is_default; row.is_active=body.is_active
    try:
        await session.commit()
    except IntegrityError as exc:
        await session.rollback()
        raise HTTPException(status_code=409, detail="An agent with this name or Dakini Agent ID is already configured for this user") from exc
    await session.refresh(row)
    return StandardResponse(data=_serialize(row), correlation_id=ctx.correlation_id)


@router.post("/{agent_integration_id}/rotate-callback", response_model=StandardResponse[dict])
async def rotate_callback(agent_integration_id: str, ctx: RequestContext = Depends(get_request_context), session: AsyncSession = Depends(get_db_session)):
    _require_manage_access(ctx)
    import uuid
    try: row_id = uuid.UUID(agent_integration_id)
    except ValueError as exc: raise HTTPException(status_code=400, detail="Invalid agent integration ID") from exc
    row = await session.scalar(select(DakiniAgentIntegration).where(
        DakiniAgentIntegration.id == row_id, DakiniAgentIntegration.organization_id == ctx.tenant_uuid,
        DakiniAgentIntegration.user_id == ctx.user_uuid,
    ).with_for_update())
    if not row: raise HTTPException(status_code=404, detail="Dakini agent configuration not found")
    token = secrets.token_urlsafe(36)
    callback_url = _callback_url(token)  # Validate before invalidating the previous callback token.
    row.callback_token_hash = hashlib.sha256(token.encode()).hexdigest()
    await session.commit()
    return StandardResponse(data={"callback_webhook_url": callback_url, "callback_webhook_setup_required": callback_url is None}, correlation_id=ctx.correlation_id)


@router.delete("/{agent_integration_id}", response_model=StandardResponse[dict])
async def deactivate_agent(agent_integration_id: str, ctx: RequestContext = Depends(get_request_context), session: AsyncSession = Depends(get_db_session)):
    _require_manage_access(ctx)
    import uuid
    try: row_id = uuid.UUID(agent_integration_id)
    except ValueError as exc: raise HTTPException(status_code=400, detail="Invalid agent integration ID") from exc
    row = await session.scalar(select(DakiniAgentIntegration).where(
        DakiniAgentIntegration.id == row_id, DakiniAgentIntegration.organization_id == ctx.tenant_uuid,
        DakiniAgentIntegration.user_id == ctx.user_uuid,
    ).with_for_update())
    if not row: raise HTTPException(status_code=404, detail="Dakini agent configuration not found")
    row.is_active = False
    if row.is_default: row.is_default = False
    await session.commit()
    return StandardResponse(data={"id": str(row.id), "is_active": False}, correlation_id=ctx.correlation_id)
