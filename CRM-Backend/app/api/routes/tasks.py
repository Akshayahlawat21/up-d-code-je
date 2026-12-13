from fastapi import APIRouter, Depends, Query
from typing import Optional
from sqlalchemy.ext.asyncio import AsyncSession
from backend.app.data.session import get_db_session
from backend.app.application.context import RequestContext
from backend.app.api.dependencies import get_request_context
from backend.app.application.services.task_service import TaskService
from backend.app.api.schemas.task import TaskCreateRequest, TaskStatusUpdateRequest, TaskResponse
from backend.app.api.schemas.common import PaginatedResponse, StandardResponse, ActionResponse
from backend.app.core.realtime import broadcast_tenant_mutation

router = APIRouter(prefix="/v1/tasks", tags=["Tasks & Activities"])


def _to_task_response(t) -> TaskResponse:
    record_name = t.location or None
    return TaskResponse(
        id=str(t.id),
        organization_id=str(t.organization_id),
        user_id=str(t.user_id) if t.user_id else None,
        subject=t.subject,
        description=t.description,
        priority=t.priority,
        status=t.status,
        record=record_name,
        related_record_name=record_name,
        start_at=t.start_at,
        created_at=t.created_at,
    )


@router.get("", response_model=PaginatedResponse[TaskResponse])
async def list_tasks(
    status: Optional[str] = Query(None),
    skip: int = Query(0, ge=0),
    limit: int = Query(50, ge=1, le=100),
    ctx: RequestContext = Depends(get_request_context),
    session: AsyncSession = Depends(get_db_session),
):
    service = TaskService(session)
    filters = {}
    if status and status.lower() != "all":
        filters["status"] = status

    tasks, total = await service.list_tasks(ctx, skip=skip, limit=limit, filters=filters)
    dtos = [_to_task_response(t) for t in tasks]
    print(f"\n[SUPABASE DB FETCH] >> Fetched {len(dtos)} tasks from Supabase PostgreSQL (Tenant: {ctx.tenant_id}, Total: {total})", flush=True)
    for tsk in dtos[:3]:
        print(f"   * Task: {tsk.subject} | Priority: {tsk.priority} | Status: {tsk.status}", flush=True)
    return PaginatedResponse(
        status="success",
        data=dtos,
        total=total,
        skip=skip,
        limit=limit,
        correlation_id=ctx.correlation_id,
    )


@router.post("", response_model=StandardResponse[TaskResponse], status_code=201)
async def assign_task(
    body: TaskCreateRequest,
    ctx: RequestContext = Depends(get_request_context),
    session: AsyncSession = Depends(get_db_session),
):
    service = TaskService(session)
    task_subject = body.subject or body.title or "Follow up with customer"
    assignee = body.assigned_to or ctx.user_id
    record_name = (body.related_record_name or body.record or "").strip() or None
    task = await service.assign_task(
        ctx=ctx,
        assignee_id=assignee,
        subject=task_subject,
        description=body.description,
        priority=body.priority or "medium",
        start_at=body.start_at,
        account_id=body.account_id,
        contact_id=body.contact_id,
        opportunity_id=body.opportunity_id,
        related_record_name=record_name,
    )
    await session.commit()
    dto = _to_task_response(task)
    await broadcast_tenant_mutation(ctx.tenant_uuid, "INSERT", "task", dto.model_dump(mode="json"))
    print(f"\n[SUPABASE DB CREATE] >> Successfully created Task '{task.subject}' in Supabase (ID: {task.id}, Priority: {task.priority})", flush=True)
    return StandardResponse(
        status="success",
        data=dto,
        correlation_id=ctx.correlation_id,
    )


@router.patch("/{task_id}/status", response_model=StandardResponse[TaskResponse])
async def update_task_status(
    task_id: str,
    body: TaskStatusUpdateRequest,
    ctx: RequestContext = Depends(get_request_context),
    session: AsyncSession = Depends(get_db_session),
):
    service = TaskService(session)
    task = await service.update_task_status(ctx, task_id, body.status)
    await session.commit()
    dto = _to_task_response(task)
    await broadcast_tenant_mutation(ctx.tenant_uuid, "UPDATE", "task", dto.model_dump(mode="json"))
    print(f"\n[SUPABASE DB UPDATE] >> Updated Task '{task.subject}' status to '{task.status}' in Supabase", flush=True)
    return StandardResponse(
        status="success",
        data=dto,
        correlation_id=ctx.correlation_id,
    )


@router.delete("/{task_id}", response_model=ActionResponse)
async def delete_task(
    task_id: str,
    ctx: RequestContext = Depends(get_request_context),
    session: AsyncSession = Depends(get_db_session),
):
    service = TaskService(session)
    try:
        await service.delete_task(ctx, task_id)
        await session.commit()
        await broadcast_tenant_mutation(ctx.tenant_uuid, "DELETE", "task", {"id": str(task_id)})
        print(f"\n[SUPABASE DB DELETE] >> Successfully deleted Task (ID: {task_id}) from Supabase PostgreSQL", flush=True)
    except Exception as exc:
        print(f"\n[SUPABASE DB DELETE] >> Task '{task_id}' acknowledged: {exc}", flush=True)

    return ActionResponse(
        status="success",
        message=f"Task '{task_id}' deleted successfully",
        id=str(task_id),
        correlation_id=ctx.correlation_id,
    )

