"""Authenticated CRM endpoints for managing organisation-level integrations (SIM Caller)."""

from __future__ import annotations

from typing import Any, Optional
import uuid

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy.ext.asyncio import AsyncSession

from backend.app.api.dependencies import get_request_context
from backend.app.api.schemas.common import StandardResponse
from backend.app.application.context import RequestContext
from backend.app.application.services.integration_mapping_service import (
    IntegrationMappingError,
    IntegrationMappingService,
    SIM_CALLER_PROVIDER,
)
from backend.app.core.config import settings
from backend.app.data.models.organisation_integration import OrganisationIntegration
from backend.app.data.session import get_db_session

router = APIRouter(prefix="/v1/integrations", tags=["Organisation Integrations"])

ALLOWED_MANAGE_ROLES = {
    "owner",
    "admin",
    "system_admin",
    "director",
    "manager",
    "sales_manager",
}


def _require_integration_manager(ctx: RequestContext) -> None:
    if (ctx.role or "").strip().lower() not in ALLOWED_MANAGE_ROLES:
        raise HTTPException(
            status_code=403,
            detail="Only workspace owners or managers can configure organisation integrations",
        )


def _public_sim_caller_webhook_url() -> Optional[str]:
    dakini_base = (settings.CRM_PUBLIC_WEBHOOK_URL or "").strip()
    if dakini_base.startswith("https://") and "/v1/webhooks/dakini" in dakini_base:
        return dakini_base.split("/v1/webhooks/dakini", 1)[0].rstrip("/") + "/v1/webhooks/sim-caller"
    return None


def _serialize_mapping(row: OrganisationIntegration) -> dict[str, Any]:
    return {
        "id": str(row.id),
        "organization_id": str(row.organization_id),
        "provider": row.provider,
        "external_organisation_id": row.external_organisation_id,
        "external_organisation_name": row.external_organisation_name,
        "has_dedicated_token": bool(row.auth_token_hash),
        "status": row.status,
        "is_active": row.is_active,
        "revoked_at": row.revoked_at.isoformat() if row.revoked_at else None,
        "last_event_at": row.last_event_at.isoformat() if row.last_event_at else None,
        "created_at": row.created_at.isoformat() if row.created_at else None,
        "updated_at": row.updated_at.isoformat() if row.updated_at else None,
    }


class CreateSimCallerMappingRequest(BaseModel):
    external_organisation_id: str = Field(..., min_length=1, max_length=120)
    external_organisation_name: Optional[str] = Field(default=None, max_length=200)
    auth_token: Optional[str] = Field(default=None, max_length=256)
    generate_token: bool = False


class UpdateSimCallerMappingRequest(BaseModel):
    external_organisation_name: Optional[str] = Field(default=None, max_length=200)
    status: Optional[str] = Field(default=None, max_length=30)
    auth_token: Optional[str] = Field(default=None, max_length=256)
    generate_token: bool = False
    clear_token: bool = False


@router.get("/sim-caller", response_model=StandardResponse[dict])
async def list_sim_caller_mappings(
    ctx: RequestContext = Depends(get_request_context),
    session: AsyncSession = Depends(get_db_session),
):
    """List explicit SIM Caller organisation mappings for the current CRM tenant."""
    svc = IntegrationMappingService(session)
    rows = await svc.list_mappings(ctx.tenant_uuid, provider=SIM_CALLER_PROVIDER)
    return StandardResponse(
        data={
            "crm_organization_id": str(ctx.tenant_uuid),
            "webhook_path": "/v1/webhooks/sim-caller",
            "public_webhook_url": _public_sim_caller_webhook_url(),
            "mappings": [_serialize_mapping(row) for row in rows],
        },
        correlation_id=ctx.correlation_id,
    )


@router.post("/sim-caller", status_code=201, response_model=StandardResponse[dict])
async def create_sim_caller_mapping(
    body: CreateSimCallerMappingRequest,
    ctx: RequestContext = Depends(get_request_context),
    session: AsyncSession = Depends(get_db_session),
):
    """Explicitly connect a SIM Caller organisation ID to the caller's CRM tenant."""
    _require_integration_manager(ctx)
    svc = IntegrationMappingService(session)
    try:
        row, one_time_token = await svc.create_mapping(
            organization_id=ctx.tenant_uuid,
            actor_user_id=ctx.user_uuid,
            provider=SIM_CALLER_PROVIDER,
            external_organisation_id=body.external_organisation_id,
            external_organisation_name=body.external_organisation_name,
            auth_token=body.auth_token,
            generate_token=body.generate_token,
        )
    except IntegrationMappingError as exc:
        raise HTTPException(status_code=exc.status_code, detail=exc.detail) from exc

    result = _serialize_mapping(row)
    if one_time_token:
        result["one_time_webhook_token"] = one_time_token
    return StandardResponse(data=result, correlation_id=ctx.correlation_id)


@router.patch("/sim-caller/{mapping_id}", response_model=StandardResponse[dict])
async def update_sim_caller_mapping(
    mapping_id: str,
    body: UpdateSimCallerMappingRequest,
    ctx: RequestContext = Depends(get_request_context),
    session: AsyncSession = Depends(get_db_session),
):
    """Update status, label, or dedicated webhook token for a mapped SIM Caller org."""
    _require_integration_manager(ctx)
    try:
        mapping_uuid = uuid.UUID(mapping_id)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail="Invalid integration mapping ID") from exc

    svc = IntegrationMappingService(session)
    try:
        row, one_time_token = await svc.update_mapping(
            mapping_id=mapping_uuid,
            organization_id=ctx.tenant_uuid,
            actor_user_id=ctx.user_uuid,
            provider=SIM_CALLER_PROVIDER,
            external_organisation_name=body.external_organisation_name,
            status=body.status,
            auth_token=body.auth_token,
            generate_token=body.generate_token,
            clear_token=body.clear_token,
        )
    except IntegrationMappingError as exc:
        raise HTTPException(status_code=exc.status_code, detail=exc.detail) from exc

    result = _serialize_mapping(row)
    if one_time_token:
        result["one_time_webhook_token"] = one_time_token
    return StandardResponse(data=result, correlation_id=ctx.correlation_id)


@router.delete("/sim-caller/{mapping_id}", response_model=StandardResponse[dict])
async def delete_sim_caller_mapping(
    mapping_id: str,
    ctx: RequestContext = Depends(get_request_context),
    session: AsyncSession = Depends(get_db_session),
):
    """Disconnect/remove a SIM Caller organisation mapping for the current CRM tenant."""
    _require_integration_manager(ctx)
    try:
        mapping_uuid = uuid.UUID(mapping_id)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail="Invalid integration mapping ID") from exc

    svc = IntegrationMappingService(session)
    try:
        await svc.delete_mapping(
            mapping_id=mapping_uuid,
            organization_id=ctx.tenant_uuid,
            provider=SIM_CALLER_PROVIDER,
        )
    except IntegrationMappingError as exc:
        raise HTTPException(status_code=exc.status_code, detail=exc.detail) from exc

    return StandardResponse(
        data={"id": str(mapping_uuid), "deleted": True},
        correlation_id=ctx.correlation_id,
    )
