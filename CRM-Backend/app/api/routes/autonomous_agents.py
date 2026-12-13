import uuid
from typing import Optional, Any
from datetime import datetime, timezone
from fastapi import APIRouter, Depends, Query, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy import select, and_
from sqlalchemy.ext.asyncio import AsyncSession
from backend.app.data.session import get_db_session
from backend.app.application.context import RequestContext
from backend.app.api.dependencies import get_request_context
from backend.app.data.models.ai_agent import AiAgent, AgentApproval
from backend.app.api.schemas.common import StandardResponse

router = APIRouter(prefix="/v1", tags=["Autonomous Agents"])


class CreateAgentRequest(BaseModel):
    name: str
    role: str
    status: Optional[str] = "Active"
    approvalMode: Optional[str] = "Autonomous"
    directive: Optional[str] = ""
    allowedActions: Optional[list] = None


class UpdateAgentRequest(BaseModel):
    status: Optional[str] = None
    approvalMode: Optional[str] = None
    directive: Optional[str] = None
    allowedActions: Optional[list] = None
    lastAction: Optional[str] = None


class ApprovalActionRequest(BaseModel):
    action: str  # "Approved" or "Rejected"


def _format_agent(ag: AiAgent) -> dict:
    return {
        "id": str(ag.id),
        "name": ag.name,
        "role": ag.role,
        "status": ag.status,
        "approvalMode": ag.approval_mode,
        "directive": ag.directive,
        "allowedActions": ag.allowed_actions or [],
        "lastAction": ag.last_action or "Ready for execution",
        "tasksThisWeek": ag.tasks_this_week or 0,
        "created_at": ag.created_at.isoformat() if ag.created_at else None,
    }


def _format_approval(appr: AgentApproval) -> dict:
    return {
        "id": str(appr.id),
        "agentId": str(appr.agent_id) if appr.agent_id else None,
        "agentName": appr.agent_name,
        "action": appr.action,
        "details": appr.details or "",
        "status": appr.status,
        "created_at": appr.created_at.isoformat() if appr.created_at else None,
    }


@router.get("/agents", response_model=StandardResponse[list[dict]])
async def list_agents(
    ctx: RequestContext = Depends(get_request_context),
    session: AsyncSession = Depends(get_db_session),
):
    """List deployed autonomous agents for the tenant. Returns empty list if none deployed."""
    stmt = (
        select(AiAgent)
        .where(
            and_(
                AiAgent.organization_id == ctx.tenant_id,
                AiAgent.deleted_at.is_(None),
            )
        )
        .order_by(AiAgent.created_at.asc())
    )
    res = await session.execute(stmt)
    agents = res.scalars().all()
    return StandardResponse(
        status="success",
        data=[_format_agent(a) for a in agents],
        correlation_id=ctx.correlation_id,
    )


@router.post("/agents", response_model=StandardResponse[dict], status_code=201)
async def create_agent(
    body: CreateAgentRequest,
    ctx: RequestContext = Depends(get_request_context),
    session: AsyncSession = Depends(get_db_session),
):
    """Deploy a new autonomous worker agent."""
    new_agent = AiAgent(
        organization_id=ctx.tenant_id,
        name=body.name,
        role=body.role,
        status=body.status or "Active",
        approval_mode=body.approvalMode or "Autonomous",
        directive=body.directive or "",
        allowed_actions=body.allowedActions or [],
        tasks_this_week=0,
    )
    session.add(new_agent)
    await session.commit()
    await session.refresh(new_agent)

    return StandardResponse(
        status="success",
        data=_format_agent(new_agent),
        correlation_id=ctx.correlation_id,
    )


@router.patch("/agents/{agent_id}", response_model=StandardResponse[dict])
async def update_agent(
    agent_id: uuid.UUID,
    body: UpdateAgentRequest,
    ctx: RequestContext = Depends(get_request_context),
    session: AsyncSession = Depends(get_db_session),
):
    """Update status, directive, or guardrails of an autonomous agent."""
    stmt = select(AiAgent).where(
        and_(
            AiAgent.id == agent_id,
            AiAgent.organization_id == ctx.tenant_id,
            AiAgent.deleted_at.is_(None),
        )
    )
    res = await session.execute(stmt)
    agent_obj = res.scalar_one_or_none()
    if not agent_obj:
        raise HTTPException(status_code=404, detail="Agent not found")

    if body.status is not None:
        agent_obj.status = body.status
    if body.approvalMode is not None:
        agent_obj.approval_mode = body.approvalMode
    if body.directive is not None:
        agent_obj.directive = body.directive
    if body.allowedActions is not None:
        agent_obj.allowed_actions = body.allowedActions
    if body.lastAction is not None:
        agent_obj.last_action = body.lastAction

    agent_obj.updated_at = datetime.now(timezone.utc)
    await session.commit()
    await session.refresh(agent_obj)

    return StandardResponse(
        status="success",
        data=_format_agent(agent_obj),
        correlation_id=ctx.correlation_id,
    )


@router.get("/approvals", response_model=StandardResponse[list[dict]])
async def list_approvals(
    ctx: RequestContext = Depends(get_request_context),
    session: AsyncSession = Depends(get_db_session),
):
    """List agent actions waiting for approval."""
    stmt = (
        select(AgentApproval)
        .where(AgentApproval.organization_id == ctx.tenant_id)
        .order_by(AgentApproval.created_at.desc())
    )
    res = await session.execute(stmt)
    approvals = res.scalars().all()
    return StandardResponse(
        status="success",
        data=[_format_approval(ap) for ap in approvals],
        correlation_id=ctx.correlation_id,
    )


@router.post("/approvals/{approval_id}/action", response_model=StandardResponse[dict])
async def resolve_approval(
    approval_id: uuid.UUID,
    body: ApprovalActionRequest,
    ctx: RequestContext = Depends(get_request_context),
    session: AsyncSession = Depends(get_db_session),
):
    """Approve or reject a pending agent action."""
    stmt = select(AgentApproval).where(
        and_(
            AgentApproval.id == approval_id,
            AgentApproval.organization_id == ctx.tenant_id,
        )
    )
    res = await session.execute(stmt)
    appr_obj = res.scalar_one_or_none()
    if not appr_obj:
        raise HTTPException(status_code=404, detail="Approval item not found")

    appr_obj.status = body.action
    appr_obj.updated_at = datetime.now(timezone.utc)
    await session.commit()
    await session.refresh(appr_obj)

    return StandardResponse(
        status="success",
        data=_format_approval(appr_obj),
        correlation_id=ctx.correlation_id,
    )
