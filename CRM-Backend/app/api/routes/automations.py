import uuid
from typing import Optional
from datetime import datetime, timezone
from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel
from sqlalchemy import select, and_
from sqlalchemy.ext.asyncio import AsyncSession
from backend.app.data.session import get_db_session
from backend.app.application.context import RequestContext
from backend.app.api.dependencies import get_request_context
from backend.app.data.models.automation import Automation
from backend.app.api.schemas.common import StandardResponse

router = APIRouter(prefix="/v1/automations", tags=["Automations"])


class CreateAutomationRequest(BaseModel):
    name: str
    trigger: str
    action: str
    status: Optional[str] = "Active"


class UpdateAutomationRequest(BaseModel):
    name: Optional[str] = None
    trigger: Optional[str] = None
    action: Optional[str] = None
    status: Optional[str] = None


def _format_automation(auto: Automation) -> dict:
    return {
        "id": str(auto.id),
        "name": auto.name,
        "trigger": auto.trigger_event,
        "action": auto.action,
        "status": auto.status,
        "created_at": auto.created_at.isoformat() if auto.created_at else None,
    }


@router.get("", response_model=StandardResponse[list[dict]])
async def list_automations(
    ctx: RequestContext = Depends(get_request_context),
    session: AsyncSession = Depends(get_db_session),
):
    """List automations for the active organization. Returns empty list if none."""
    stmt = (
        select(Automation)
        .where(Automation.organization_id == ctx.tenant_id)
        .order_by(Automation.created_at.desc())
    )
    res = await session.execute(stmt)
    items = res.scalars().all()
    return StandardResponse(
        status="success",
        data=[_format_automation(a) for a in items],
        correlation_id=ctx.correlation_id,
    )


@router.post("", response_model=StandardResponse[dict], status_code=201)
async def create_automation(
    body: CreateAutomationRequest,
    ctx: RequestContext = Depends(get_request_context),
    session: AsyncSession = Depends(get_db_session),
):
    """Create a new automation rule."""
    auto = Automation(
        organization_id=ctx.tenant_id,
        name=body.name,
        trigger_event=body.trigger,
        action=body.action,
        status=body.status or "Active",
    )
    session.add(auto)
    await session.commit()
    await session.refresh(auto)

    return StandardResponse(
        status="success",
        data=_format_automation(auto),
        correlation_id=ctx.correlation_id,
    )


@router.patch("/{automation_id}", response_model=StandardResponse[dict])
async def update_automation(
    automation_id: uuid.UUID,
    body: UpdateAutomationRequest,
    ctx: RequestContext = Depends(get_request_context),
    session: AsyncSession = Depends(get_db_session),
):
    """Update or toggle an automation rule."""
    stmt = select(Automation).where(
        and_(
            Automation.id == automation_id,
            Automation.organization_id == ctx.tenant_id,
        )
    )
    res = await session.execute(stmt)
    auto = res.scalar_one_or_none()
    if not auto:
        raise HTTPException(status_code=404, detail="Automation not found")

    if body.name is not None:
        auto.name = body.name
    if body.trigger is not None:
        auto.trigger_event = body.trigger
    if body.action is not None:
        auto.action = body.action
    if body.status is not None:
        auto.status = body.status

    auto.updated_at = datetime.now(timezone.utc)
    await session.commit()
    await session.refresh(auto)

    return StandardResponse(
        status="success",
        data=_format_automation(auto),
        correlation_id=ctx.correlation_id,
    )


@router.delete("/{automation_id}", response_model=StandardResponse[dict])
async def delete_automation(
    automation_id: uuid.UUID,
    ctx: RequestContext = Depends(get_request_context),
    session: AsyncSession = Depends(get_db_session),
):
    """Delete an automation rule."""
    stmt = select(Automation).where(
        and_(
            Automation.id == automation_id,
            Automation.organization_id == ctx.tenant_id,
        )
    )
    res = await session.execute(stmt)
    auto = res.scalar_one_or_none()
    if not auto:
        raise HTTPException(status_code=404, detail="Automation not found")

    await session.delete(auto)
    await session.commit()

    return StandardResponse(
        status="success",
        data={"id": str(automation_id), "deleted": True},
        correlation_id=ctx.correlation_id,
    )
