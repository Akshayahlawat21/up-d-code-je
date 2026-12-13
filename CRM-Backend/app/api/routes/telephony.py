import uuid
import json
import logging
from datetime import datetime, timezone
from typing import Optional, List, Dict, Any
from fastapi import APIRouter, Depends, Query, Request
from sqlalchemy import select, or_
from sqlalchemy.ext.asyncio import AsyncSession

from backend.app.application.context import RequestContext
from backend.app.api.dependencies import get_request_context
from backend.app.data.session import get_db_session
from backend.app.data.models.activity import Activity
from backend.app.core.config import settings
from backend.app.application.services.telephony_service import TelephonyService

logger = logging.getLogger("backend.telephony.routes")
from backend.app.api.schemas.telephony import (
    TelephonyConfigResponse,
    TelephonyTokenRequest,
    TelephonyTokenResponse,
    TelephonyCallRequest,
    TelephonyCallResponse,
    TelephonyHangupRequest,
    TelephonyHangupResponse,
    TelephonyRoomStatusResponse,
    TelephonyDTMFRequest,
    TelephonyDTMFResponse,
    TelephonyControlRequest,
    TelephonyControlResponse,
    TelephonyMergeRequest,
)
from backend.app.api.schemas.common import StandardResponse

router = APIRouter(prefix="/v1/telephony", tags=["Telephony & Softphone"])


@router.get("/config", response_model=StandardResponse[TelephonyConfigResponse])
async def get_telephony_config(
    ctx: RequestContext = Depends(get_request_context),
):
    service = TelephonyService()
    cfg = service.get_config()
    dto = TelephonyConfigResponse(
        from_number=cfg["from_number"],
        signaling_url=cfg["signaling_url"],
        outbound_mode=cfg["outbound_mode"],
    )
    return StandardResponse(data=dto, correlation_id=ctx.correlation_id)


@router.post("/token", response_model=StandardResponse[TelephonyTokenResponse])
async def mint_telephony_token(
    payload: TelephonyTokenRequest,
    ctx: RequestContext = Depends(get_request_context),
):
    service = TelephonyService()
    res = await service.generate_token(
        room=payload.room,
        identity=payload.identity,
        name=payload.name,
    )
    dto = TelephonyTokenResponse(
        success=res["success"],
        token=res["token"],
        url=res["url"],
        room=res["room"],
        identity=res["identity"],
    )
    return StandardResponse(data=dto, correlation_id=ctx.correlation_id)


@router.post("/call", response_model=StandardResponse[TelephonyCallResponse])
async def initiate_outbound_call(
    payload: TelephonyCallRequest,
    ctx: RequestContext = Depends(get_request_context),
    session: AsyncSession = Depends(get_db_session),
):
    service = TelephonyService()
    res = await service.initiate_call(
        to_number=payload.to_number,
        lead_id=payload.lead_id,
        contact_name=payload.contact_name,
        room=payload.room,
        record=payload.record,
        user_id=str(ctx.user_id) if ctx.user_id else None,
    )

    # Persist call into activities table for tenant-scoped history
    try:
        raw_call_id = res.get("call_id")
        try:
            act_id = uuid.UUID(raw_call_id)
        except Exception:
            act_id = uuid.uuid4()

        lead_uuid = None
        if payload.lead_id:
            try:
                lead_uuid = uuid.UUID(str(payload.lead_id))
            except Exception:
                lead_uuid = None

        meta_desc = {
            "call_id": raw_call_id,
            "call_uuid": res.get("call_uuid"),
            "to_number": payload.to_number,
            "from_did": res.get("from_number") or settings.TELEPHONY_FROM_NUMBER,
            "room": res.get("room"),
            "contact_name": payload.contact_name or "External Contact",
            "carrier_status": res.get("carrier_status") or "carrier_api",
        }

        call_act = Activity(
            id=act_id,
            organization_id=ctx.tenant_uuid,
            user_id=ctx.user_uuid,
            lead_id=lead_uuid,
            type="call",
            subject=f"Outbound Call to {payload.to_number}",
            description=json.dumps(meta_desc),
            location=res.get("room"),
            status=res.get("status", "dialing"),
            duration_seconds=0,
            start_at=datetime.now(timezone.utc),
        )
        session.add(call_act)
        await session.commit()
    except Exception as e:
        logger.warning(f"[Telephony Route] Could not record call in activities: {e}")

    dto = TelephonyCallResponse(
        success=res["success"],
        call_id=res["call_id"],
        call_uuid=res.get("call_uuid"),
        room=res["room"],
        to_number=res["to_number"],
        from_number=res["from_number"],
        status=res["status"],
        mode=res["mode"],
        token=res.get("token"),
        server_url=res.get("server_url"),
        lead_id=res.get("lead_id"),
        contact_name=res.get("contact_name"),
        message=res.get("message"),
    )
    return StandardResponse(data=dto, correlation_id=ctx.correlation_id)


@router.post("/hangup", response_model=StandardResponse[TelephonyHangupResponse])
async def hangup_call(
    payload: TelephonyHangupRequest,
    ctx: RequestContext = Depends(get_request_context),
    session: AsyncSession = Depends(get_db_session),
):
    service = TelephonyService()
    res = await service.hangup(
        room=payload.room,
        call_id=payload.call_id,
        lead_id=payload.lead_id,
        duration_seconds=payload.duration_seconds,
    )

    # Reconcile call duration and completion in activities table
    try:
        conditions = []
        if payload.call_id:
            try:
                conditions.append(Activity.id == uuid.UUID(str(payload.call_id)))
            except Exception:
                pass
        if payload.room:
            conditions.append(Activity.location == payload.room)

        if conditions:
            stmt = select(Activity).where(
                Activity.organization_id == ctx.tenant_uuid,
                Activity.type == "call",
                or_(*conditions),
            ).order_by(Activity.created_at.desc()).limit(1)
            act = (await session.execute(stmt)).scalar_one_or_none()
            if act:
                act.status = "completed"
                act.end_at = datetime.now(timezone.utc)
                if payload.duration_seconds is not None:
                    act.duration_seconds = max(act.duration_seconds or 0, int(payload.duration_seconds))
                elif act.start_at:
                    elapsed = int((act.end_at - act.start_at).total_seconds())
                    act.duration_seconds = max(1, elapsed)
                await session.commit()
    except Exception as e:
        logger.warning(f"[Telephony Route] Could not update call activity on hangup: {e}")

    dto = TelephonyHangupResponse(
        success=res["success"],
        status=res["status"],
        room=res["room"],
        call_id=res.get("call_id"),
        duration_seconds=res.get("duration_seconds"),
        message=res.get("message"),
    )
    return StandardResponse(data=dto, correlation_id=ctx.correlation_id)


@router.post("/webhook", summary="Asynchronous carrier call events webhook")
async def telephony_webhook(request: Request):
    """
    Receives async call lifecycle events forwarded by EC2 telephony gateway:
    call.answered, call.ended, call.busy, call.no_answer, call.failed.
    """
    try:
        body = await request.json()
    except Exception:
        body = {}
    service = TelephonyService()
    result = service.handle_webhook_event(body)
    return {"status": "success", "data": result}


@router.get("/room-status", response_model=StandardResponse[TelephonyRoomStatusResponse])
async def get_room_status(
    room: str = Query(..., description="LiveKit room ID"),
    ctx: RequestContext = Depends(get_request_context),
):
    service = TelephonyService()
    res = await service.get_room_status(room=room)
    dto = TelephonyRoomStatusResponse(
        exists=res.get("exists", False),
        pstn_connected=res.get("pstn_connected", False),
        agent_connected=res.get("agent_connected", False),
        participants=res.get("participants", []),
        room=res.get("room", room),
        sip_status=res.get("sip_status"),
    )
    return StandardResponse(data=dto, correlation_id=ctx.correlation_id)


@router.get("/active", response_model=StandardResponse[List[Dict[str, Any]]])
async def get_active_calls(
    ctx: RequestContext = Depends(get_request_context),
):
    service = TelephonyService()
    calls = await service.get_active_calls()
    return StandardResponse(data=calls, correlation_id=ctx.correlation_id)


@router.get("/history", response_model=StandardResponse[List[Dict[str, Any]]])
async def get_call_history(
    ctx: RequestContext = Depends(get_request_context),
    session: AsyncSession = Depends(get_db_session),
):
    """
    Returns call history strictly isolated by tenant organization.
    Queries the persistent activities table in PostgreSQL.
    """
    stmt = (
        select(Activity)
        .where(
            Activity.organization_id == ctx.tenant_uuid,
            Activity.type == "call",
        )
        .order_by(
            Activity.start_at.desc().nulls_last(),
            Activity.created_at.desc(),
        )
        .limit(100)
    )

    result = await session.execute(stmt)
    records = result.scalars().all()

    user_ids = {act.user_id for act in records if act.user_id}
    lead_ids = {act.lead_id for act in records if act.lead_id}
    users_by_id: Dict[Any, Any] = {}
    leads_by_id: Dict[Any, Any] = {}
    if user_ids:
        from backend.app.data.models.user import User
        user_rows = (
            await session.execute(
                select(User).where(User.id.in_(user_ids), User.organization_id == ctx.tenant_uuid)
            )
        ).scalars().all()
        users_by_id = {u.id: u for u in user_rows}
    if lead_ids:
        from backend.app.data.models.lead import Lead
        lead_rows = (
            await session.execute(
                select(Lead).where(Lead.id.in_(lead_ids), Lead.organization_id == ctx.tenant_uuid)
            )
        ).scalars().all()
        leads_by_id = {l.id: l for l in lead_rows}

    formatted_history = []
    for act in records:
        meta = {}
        if act.description:
            try:
                parsed = json.loads(act.description)
                if isinstance(parsed, dict):
                    meta = parsed
            except Exception:
                pass

        matched_user = users_by_id.get(act.user_id) if act.user_id else None
        matched_lead = leads_by_id.get(act.lead_id) if act.lead_id else None
        subject_text = act.subject or ""

        formatted_history.append({
            "call_id": str(meta.get("call_id") or act.id),
            "call_uuid": meta.get("call_uuid") or str(act.id),
            "room": act.location or meta.get("room") or "crm_room",
            "to_number": meta.get("to_number") or meta.get("customer_phone") or subject_text.replace("Outbound Call to ", ""),
            "from_did": meta.get("from_did") or settings.TELEPHONY_FROM_NUMBER,
            "from_number": meta.get("from_number") or meta.get("from_did") or settings.TELEPHONY_FROM_NUMBER,
            "status": act.status or "completed",
            "duration_seconds": act.duration_seconds or 0,
            "started_at": act.start_at.isoformat() if act.start_at else (act.created_at.isoformat() if act.created_at else None),
            "ended_at": act.end_at.isoformat() if act.end_at else None,
            "lead_id": str(act.lead_id) if act.lead_id else None,
            "contact_id": str(act.contact_id) if act.contact_id else None,
            "contact_name": meta.get("contact_name") or (matched_lead.name if matched_lead else None) or "External Recipient",
            "carrier_status": meta.get("carrier_status") or "carrier_api",
            "mode": meta.get("mode") or "HUMAN_ONLY",
            "provider": meta.get("provider") or "vobiz",
            "source": meta.get("source") or "telephony",
            "direction": meta.get("direction") or "outbound",
            "outcome": meta.get("outcome") or act.status or "completed",
            "sim_slot": meta.get("sim_slot"),
            "carrier_name": meta.get("carrier_name"),
            "employee_id": str(act.user_id) if act.user_id else meta.get("employee_user_id"),
            "employee_name": (matched_user.name if matched_user else None) or meta.get("employee_name"),
            "employee_email": (matched_user.email if matched_user else None) or meta.get("employee_email"),
        })

    return StandardResponse(data=formatted_history, correlation_id=ctx.correlation_id)


@router.post("/dtmf", response_model=StandardResponse[TelephonyDTMFResponse])
async def send_dtmf(
    payload: TelephonyDTMFRequest,
    ctx: RequestContext = Depends(get_request_context),
):
    service = TelephonyService()
    res = await service.send_dtmf(room=payload.room, digit=payload.digit)
    dto = TelephonyDTMFResponse(ok=res.get("ok", True), room=payload.room, digit=payload.digit)
    return StandardResponse(data=dto, correlation_id=ctx.correlation_id)


@router.post("/control", response_model=StandardResponse[TelephonyControlResponse])
async def call_control(
    payload: TelephonyControlRequest,
    ctx: RequestContext = Depends(get_request_context),
):
    service = TelephonyService()
    res = await service.call_control(
        call_id=payload.call_id,
        action=payload.action,
        transfer_to=payload.transfer_to,
    )
    dto = TelephonyControlResponse(
        success=res.get("success", False),
        call_id=res["call_id"],
        action=res["action"],
        status=res.get("status"),
        message=res.get("message"),
        error=res.get("error"),
    )
    return StandardResponse(data=dto, correlation_id=ctx.correlation_id)


@router.post("/merge", response_model=StandardResponse[TelephonyCallResponse])
async def merge_call(
    payload: TelephonyMergeRequest,
    ctx: RequestContext = Depends(get_request_context),
):
    service = TelephonyService()
    res = await service.merge_call(
        room=payload.room,
        to_number=payload.to_number,
        contact_name=payload.contact_name,
        lead_id=payload.lead_id,
    )
    dto = TelephonyCallResponse(
        success=res["success"],
        call_id=res["call_id"],
        call_uuid=res.get("call_uuid"),
        room=res["room"],
        to_number=res["to_number"],
        from_number=res["from_number"],
        status=res["status"],
        mode=res["mode"],
        token=res.get("token"),
        server_url=res.get("server_url"),
        lead_id=res.get("lead_id"),
        contact_name=res.get("contact_name"),
        message=res.get("message"),
    )
    return StandardResponse(data=dto, correlation_id=ctx.correlation_id)


@router.post("/webhook", summary="Asynchronous carrier call events webhook")
async def telephony_webhook(request: Request):
    """
    Receives async call lifecycle events forwarded by EC2 telephony gateway:
    call.answered, call.ended, call.busy, call.no_answer, call.failed.
    """
    try:
        body = await request.json()
    except Exception:
        body = {}
    service = TelephonyService()
    result = service.handle_webhook_event(body)
    return {"status": "success", "data": result}


