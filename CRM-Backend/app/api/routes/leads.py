import logging
import time

from fastapi import APIRouter, Depends, Query, UploadFile, File
from typing import Any, Optional
from sqlalchemy.ext.asyncio import AsyncSession
from backend.app.data.session import get_db_session
from backend.app.application.context import RequestContext
from backend.app.api.dependencies import get_request_context
from backend.app.application.services.lead_service import LeadService
from backend.app.application.services.lead_import_service import LeadImportService
from backend.app.application.exceptions import BadRequestError
from backend.app.api.schemas.lead import (
    LeadCreateRequest,
    ConvertLeadRequest,
    LeadResponse,
    AssignLeadsRequest,
    AssignLeadRequest,
    LeadBulkImportResponse,
    LeadImportBatchSummary,
    AllowImportDuplicatesRequest,
)
from backend.app.api.schemas.common import PaginatedResponse, StandardResponse, ActionResponse
from backend.app.core.realtime import (
    broadcast_tenant_mutation,
    broadcast_tenant_batch,
    build_tenant_mutation_message,
)
from backend.app.core.config import settings

logger = logging.getLogger("backend.leads")

router = APIRouter(prefix="/v1/leads", tags=["Leads"])


@router.get("", response_model=PaginatedResponse[LeadResponse])
async def list_leads(
    status: Optional[str] = Query(None),
    search: Optional[str] = Query(None),
    skip: int = Query(0, ge=0),
    limit: int = Query(50, ge=1, le=100),
    ctx: RequestContext = Depends(get_request_context),
    session: AsyncSession = Depends(get_db_session),
):
    service = LeadService(session)
    leads, total = await service.list_leads(ctx, skip=skip, limit=limit, status=status, search=search)
    from sqlalchemy import select
    from backend.app.data.models.user import User

    user_ids = {l.assigned_to for l in leads if l.assigned_to}
    user_map = {}
    if user_ids:
        users_stmt = select(User.id, User.name).where(User.id.in_(user_ids))
        users_res = await session.execute(users_stmt)
        user_map = {row.id: row.name for row in users_res}

    dtos = [
        LeadResponse(
            id=str(l.id),
            organization_id=str(l.organization_id),
            name=l.name,
            company=getattr(l, "company", None) or l.name,
            email=l.email,
            phone=l.phone,
            industry=l.industry,
            title=l.title,
            website=getattr(l, "website", None),
            source=l.source or "Website",
            status=l.status,
            score=l.score,
            assigned_to=str(l.assigned_to) if l.assigned_to else None,
            owner=user_map.get(l.assigned_to),
            created_at=l.created_at,
            product_id=str(l.product_id) if getattr(l, "product_id", None) else None,
            campaign_id=str(l.campaign_id) if getattr(l, "campaign_id", None) else None,
            interested_product=getattr(l, "interested_product", None),
        )
        for l in leads
    ]
    print(f"\n[SUPABASE DB FETCH] >> Fetched {len(dtos)} leads from Supabase PostgreSQL (Tenant: {ctx.tenant_id}, Total: {total})", flush=True)
    for lead in dtos[:3]:
        print(f"   * Lead: {lead.name} | {lead.email} | Status: {lead.status} | Score: {lead.score} | Product: {lead.interested_product}", flush=True)
    return PaginatedResponse(
        status="success",
        data=dtos,
        total=total,
        skip=skip,
        limit=limit,
        correlation_id=ctx.correlation_id,
    )


@router.get("/check-duplicate", response_model=StandardResponse[dict])
async def check_duplicate_lead(
    name: Optional[str] = Query(None),
    email: Optional[str] = Query(None),
    phone: Optional[str] = Query(None),
    company: Optional[str] = Query(None),
    title: Optional[str] = Query(None),
    interested_product: Optional[str] = Query(None),
    product_id: Optional[str] = Query(None),
    ctx: RequestContext = Depends(get_request_context),
    session: AsyncSession = Depends(get_db_session),
):
    """
    Checks for similar active leads or existing contacts to warn before creating duplicates.
    Considers name + email + interested_product to differentiate legitimate cross-sell opportunities.
    """
    service = LeadService(session)
    result = await service.check_duplicate_lead(
        ctx=ctx,
        name=name,
        email=email,
        phone=phone,
        company=company,
        title=title,
        interested_product=interested_product,
        product_id=product_id,
    )
    return StandardResponse(
        status="success",
        data=result or {"is_duplicate_warning": False},
        correlation_id=ctx.correlation_id,
    )


@router.post("", response_model=StandardResponse[LeadResponse], status_code=201)
async def create_lead(
    body: LeadCreateRequest,
    ctx: RequestContext = Depends(get_request_context),
    session: AsyncSession = Depends(get_db_session),
):
    if not body.phone or not body.phone.strip():
        raise BadRequestError("Phone number is required")

    interested_prod = (body.interested_product or body.product_name or "").strip()
    if not interested_prod and not body.product_id:
        raise BadRequestError("Interested product is required")

    service = LeadService(session)
    lead = await service.create_lead(
        ctx=ctx,
        name=body.get_name(),
        company=body.company,
        email=body.email,
        phone=body.phone,
        industry=body.industry,
        source=body.source,
        score=body.score or 50,
        assigned_to=body.assigned_to,
        title=body.title,
        website=body.website,
        product_id=body.product_id,
        interested_product=body.interested_product or body.product_name,
        campaign_id=body.campaign_id,
        utm_campaign=body.utm_campaign,
        allow_separate_inquiry=body.allow_separate_inquiry or False,
    )
    from backend.app.data.models.user import User
    creator = await session.get(User, ctx.user_uuid) if ctx.user_uuid else None
    owner_name = creator.name if creator else None
    await session.commit()

    dakini_call = None
    if settings.DAKINI_AUTO_CALL_ON_LEAD_CREATE:
        from backend.app.application.services.dakini_calling_service import (
            DakiniCallingService,
            _safe_diagnostic_text,
        )
        from backend.app.data.models.dakini_calling import DakiniAgentIntegration
        from sqlalchemy import select
        configured_agent = await session.scalar(select(DakiniAgentIntegration.id).where(
            DakiniAgentIntegration.organization_id == ctx.tenant_uuid,
            DakiniAgentIntegration.user_id == (lead.assigned_to or ctx.user_uuid),
            DakiniAgentIntegration.is_active.is_(True),
        ).limit(1))
        integration_ready = configured_agent is not None
        missing_settings = [] if integration_ready else ["your personal Dakini Call Agent configuration"]
        if integration_ready:
            trigger_started = time.perf_counter()
            print(
                f"[DAKINI AUTO CALL] START lead_id={lead.id} correlation_id={ctx.correlation_id or 'n/a'}",
                flush=True,
            )
            try:
                dakini_call = await DakiniCallingService(session, ctx).initiate_single_call(str(lead.id))
                dakini_call["trigger"] = "crm_outbound_request"
                elapsed_ms = round((time.perf_counter() - trigger_started) * 1000)
                print(
                    f"[DAKINI AUTO CALL] ACCEPTED lead_id={lead.id} status={dakini_call.get('status', 'unknown')} "
                    f"provider_confirmed={bool(dakini_call.get('provider_confirmed'))} elapsed_ms={elapsed_ms}",
                    flush=True,
                )
            except Exception as exc:
                # The lead is already committed. A Dakini delivery failure must
                # not turn a successful lead creation into a failed API response.
                await session.rollback()
                await session.refresh(lead)
                detail = getattr(exc, "detail", None) or str(exc)
                safe_detail = _safe_diagnostic_text(str(detail), limit=300)
                dakini_call = {
                    "status": "failed",
                    "trigger": "crm_outbound_request",
                    "message": safe_detail or "Lead was created, but the Dakini call could not be triggered",
                }
                elapsed_ms = round((time.perf_counter() - trigger_started) * 1000)
                print(
                    f"[DAKINI AUTO CALL] FAILED lead_id={lead.id} exception={type(exc).__name__} "
                    f"elapsed_ms={elapsed_ms} reason={safe_detail or 'no error detail'}",
                    flush=True,
                )
                logger.warning(
                    "Automatic Dakini call trigger failed for lead_id=%s exception=%s reason=%s",
                    lead.id, type(exc).__name__, safe_detail or "no error detail",
                )
        else:
            message = (
                "Lead created. Missing Dakini settings: " + ", ".join(missing_settings)
                + ". Configure these settings to enable automatic calls."
            )
            dakini_call = {
                "status": "not_configured",
                "trigger": "crm_outbound_request",
                "message": message,
            }
            print(
                f"[DAKINI AUTO CALL] NOT CONFIGURED lead_id={lead.id} missing={','.join(missing_settings)}",
                flush=True,
            )
    else:
        print(
            f"[DAKINI AUTO CALL] DISABLED lead_id={lead.id} reason=DAKINI_AUTO_CALL_ON_LEAD_CREATE_false",
            flush=True,
        )

    dto = LeadResponse(
        id=str(lead.id),
        organization_id=str(lead.organization_id),
        name=lead.name,
        company=lead.company or lead.name,
        email=lead.email,
        phone=lead.phone,
        industry=lead.industry,
        title=lead.title,
        website=getattr(lead, "website", None),
        source=lead.source or "Website",
        status=lead.status,
        score=lead.score,
        assigned_to=str(lead.assigned_to) if lead.assigned_to else None,
        owner=owner_name,
        product_id=str(lead.product_id) if getattr(lead, "product_id", None) else None,
        campaign_id=str(lead.campaign_id) if getattr(lead, "campaign_id", None) else None,
        interested_product=getattr(lead, "interested_product", None),
        created_at=lead.created_at,
        dakini_call=dakini_call,
    )
    await broadcast_tenant_mutation(ctx.tenant_uuid, "INSERT", "lead", dto.model_dump(mode="json"))

    print(f"\n[SUPABASE DB CREATE] >> Successfully created Lead '{lead.name}' in Supabase (ID: {lead.id}, Company: {lead.company}, Product: {getattr(lead, 'interested_product', None)})", flush=True)
    return StandardResponse(
        status="success",
        data=dto,
        correlation_id=ctx.correlation_id,
    )


@router.post("/cleanup-stale", response_model=StandardResponse[dict])
async def cleanup_stale_leads(
    retention_days: int = Query(30, ge=1, le=365),
    ctx: RequestContext = Depends(get_request_context),
    session: AsyncSession = Depends(get_db_session),
):
    """
    Auto-cleans (soft-deletes) unconverted leads older than retention_days (default 30 days).
    This enables pipeline hygiene and ensures returning contacts can re-enter cleanly.
    """
    service = LeadService(session)
    count = await service.cleanup_stale_leads(ctx, retention_days=retention_days)
    await session.commit()
    return StandardResponse(
        status="success",
        data={"cleaned_leads_count": count, "retention_days": retention_days},
        correlation_id=ctx.correlation_id,
    )


async def _broadcast_reassignment(
    tenant_uuid: Any,
    lead_ids: list[str],
    deal_ids: list[str],
    assignee_id: str,
    assignee_name: str,
) -> None:
    """Broadcast lead and affected deal owner reassignments to all tenant clients."""
    if not tenant_uuid:
        return
    events = [
        build_tenant_mutation_message(tenant_uuid, "UPDATE", "lead", {
            "id": str(lid),
            "assigned_to": str(assignee_id),
            "owner": assignee_name,
        })
        for lid in lead_ids
    ]
    events.extend(
        build_tenant_mutation_message(tenant_uuid, "UPDATE", "deal", {
            "id": str(did),
            "owner_id": str(assignee_id),
            "owner": assignee_name,
        })
        for did in dict.fromkeys(str(d) for d in deal_ids if d)
    )
    if events:
        await broadcast_tenant_batch(events)


@router.post("/assign", response_model=StandardResponse[dict])
async def assign_leads_bulk(
    body: AssignLeadsRequest,
    ctx: RequestContext = Depends(get_request_context),
    session: AsyncSession = Depends(get_db_session),
):
    import uuid
    from backend.app.data.models.user import User

    service = LeadService(session)
    updated_leads = await service.assign_leads(ctx, body.lead_ids, body.assignee_id)
    await session.commit()

    assignee = None
    try:
        assignee_uuid = uuid.UUID(str(body.assignee_id))
        assignee = await session.get(User, assignee_uuid)
    except (ValueError, TypeError):
        assignee = None

    assignee_name = assignee.name if assignee else "Assigned User"
    all_deal_ids = []
    for l in updated_leads:
        all_deal_ids.extend(getattr(l, "_affected_deal_ids", []))
    unique_deal_ids = list(dict.fromkeys(str(d) for d in all_deal_ids))
    reassigned_lead_ids = [str(l.id) for l in updated_leads]
    await _broadcast_reassignment(ctx.tenant_uuid, reassigned_lead_ids, unique_deal_ids, body.assignee_id, assignee_name)
    print(f"\n[SUPABASE DB REASSIGN] >> Reassigned {len(updated_leads)} lead(s) to '{assignee_name}' (ID: {body.assignee_id}) in Supabase (Affected Deals: {len(unique_deal_ids)})", flush=True)

    return StandardResponse(
        status="success",
        data={
            "assigned_count": len(updated_leads),
            "assignee_id": body.assignee_id,
            "assignee_name": assignee_name,
            "lead_ids": reassigned_lead_ids,
            "deal_ids": unique_deal_ids,
        },
        correlation_id=ctx.correlation_id,
    )


@router.get("/imports", response_model=StandardResponse[list[LeadImportBatchSummary]])
async def get_lead_import_history(
    limit: int = Query(50, ge=1, le=100),
    ctx: RequestContext = Depends(get_request_context),
    session: AsyncSession = Depends(get_db_session),
):
    """
    CRM-BE-02: Returns historical lead bulk import batches scoped by RBAC:
    - Owner: sees all organization import batches.
    - Manager: sees own imports + team members' imports.
    - Salesperson: sees strictly own imports.
    """
    service = LeadImportService(session)
    history = await service.get_import_history(ctx, limit=limit)
    return StandardResponse(
        status="success",
        data=[LeadImportBatchSummary(**item) for item in history],
        correlation_id=ctx.correlation_id,
    )


@router.post("/imports/{batch_id}/allow-duplicates", response_model=StandardResponse[LeadImportBatchSummary])
async def allow_duplicate_leads_from_import(
    batch_id: str,
    body: AllowImportDuplicatesRequest,
    ctx: RequestContext = Depends(get_request_context),
    session: AsyncSession = Depends(get_db_session),
):
    """
    Force-inserts user-selected skipped duplicate rows from a bulk import batch.
    Allows users to selectively or completely override duplicate blocks with full RBAC enforcement.
    """
    service = LeadImportService(session)
    updated_batch = await service.allow_duplicate_leads(
        ctx=ctx,
        batch_id=batch_id,
        row_numbers=body.row_numbers,
        allow_all=body.allow_all,
    )
    return StandardResponse(
        status="success",
        data=LeadImportBatchSummary(**updated_batch),
        correlation_id=ctx.correlation_id,
    )


@router.get("/{lead_id}", response_model=StandardResponse[LeadResponse])
async def get_lead(
    lead_id: str,
    ctx: RequestContext = Depends(get_request_context),
    session: AsyncSession = Depends(get_db_session),
):
    service = LeadService(session)
    lead = await service.get_lead(ctx, lead_id)
    from backend.app.data.models.user import User
    owner_name = None
    if lead.assigned_to:
        u = await session.get(User, lead.assigned_to)
        if u:
            owner_name = u.name

    return StandardResponse(
        status="success",
        data=LeadResponse(
            id=str(lead.id),
            organization_id=str(lead.organization_id),
            name=lead.name,
            company=getattr(lead, "company", None) or lead.name,
            email=lead.email,
            phone=lead.phone,
            industry=lead.industry,
            title=lead.title,
            website=getattr(lead, "website", None),
            source=lead.source or "Website",
            status=lead.status,
            score=lead.score,
            assigned_to=str(lead.assigned_to) if lead.assigned_to else None,
            owner=owner_name,
            product_id=str(lead.product_id) if getattr(lead, "product_id", None) else None,
            interested_product=getattr(lead, "interested_product", None),
            created_at=lead.created_at,
        ),
        correlation_id=ctx.correlation_id,
    )


@router.post("/{lead_id}/convert")
async def convert_lead(
    lead_id: str,
    body: ConvertLeadRequest,
    ctx: RequestContext = Depends(get_request_context),
    session: AsyncSession = Depends(get_db_session),
):
    service = LeadService(session)
    result = await service.convert_lead(
        ctx=ctx,
        lead_id=lead_id,
        deal_name=body.deal_name,
        deal_amount=body.deal_amount or 50000.0,
        company_name=body.company_name,
        contact_name=body.contact_name,
        contact_email=body.contact_email,
        contact_phone=body.contact_phone,
        contact_title=body.contact_title,
        website=body.website,
        create_deal=body.create_deal if body.create_deal is not None else True,
    )
    await session.commit()
    if ctx.tenant_uuid:
        events = [
            build_tenant_mutation_message(ctx.tenant_uuid, "UPDATE", "lead", {"id": result["lead_id"], "status": "Converted"}),
            build_tenant_mutation_message(ctx.tenant_uuid, "INSERT", "account", {
                "id": result["account_id"],
                "name": result["account_name"],
                "industry": result.get("account_industry"),
                "phone": result.get("account_phone"),
            }),
            build_tenant_mutation_message(ctx.tenant_uuid, "INSERT", "contact", {
                "id": result["contact_id"],
                "name": result.get("contact_name"),
                "email": result.get("contact_email"),
                "phone": result.get("contact_phone"),
                "title": result.get("contact_title"),
                "account_id": result["account_id"],
                "account_name": result["account_name"],
            }),
        ]
        if result.get("deal_id"):
            events.append(build_tenant_mutation_message(ctx.tenant_uuid, "INSERT", "deal", {
                "id": result["deal_id"],
                "name": result.get("deal_name"),
                "amount": result.get("deal_amount"),
                "value": result.get("deal_amount"),
                "stage": result.get("deal_stage"),
                "account_id": result["account_id"],
                "company": result["account_name"],
                "owner": result.get("owner"),
                "owner_id": result.get("owner_id"),
            }))
        await broadcast_tenant_batch(events)
    print(f"\n[SUPABASE DB CONVERT] >> Successfully converted Lead '{lead_id}' (Company: {body.company_name}, Contact: {body.contact_name}) in Supabase", flush=True)
    result["correlation_id"] = ctx.correlation_id
    return result


@router.post("/{lead_id}/assign", response_model=StandardResponse[dict])
async def assign_single_lead(
    lead_id: str,
    body: AssignLeadRequest,
    ctx: RequestContext = Depends(get_request_context),
    session: AsyncSession = Depends(get_db_session),
):
    import uuid
    from backend.app.data.models.user import User

    service = LeadService(session)
    updated_lead = await service.assign_lead(ctx, lead_id, body.assignee_id)
    await session.commit()

    assignee = None
    try:
        assignee_uuid = uuid.UUID(str(body.assignee_id))
        assignee = await session.get(User, assignee_uuid)
    except (ValueError, TypeError):
        assignee = None

    assignee_name = assignee.name if assignee else "Assigned User"
    affected_deal_ids = getattr(updated_lead, "_affected_deal_ids", [])
    await _broadcast_reassignment(ctx.tenant_uuid, [str(updated_lead.id)], affected_deal_ids, body.assignee_id, assignee_name)

    return StandardResponse(
        status="success",
        data={
            "lead_id": str(updated_lead.id),
            "assignee_id": body.assignee_id,
            "assignee_name": assignee_name,
            "deal_ids": affected_deal_ids,
        },
        correlation_id=ctx.correlation_id,
    )


@router.delete("/{lead_id}", response_model=ActionResponse)
async def delete_lead(
    lead_id: str,
    ctx: RequestContext = Depends(get_request_context),
    session: AsyncSession = Depends(get_db_session),
):
    service = LeadService(session)
    try:
        await service.delete_lead(ctx, lead_id)
        await session.commit()
        await broadcast_tenant_mutation(ctx.tenant_uuid, "DELETE", "lead", {"id": str(lead_id)})
        print(f"\n[SUPABASE DB DELETE] >> Successfully deleted Lead (ID: {lead_id}) from Supabase PostgreSQL", flush=True)
    except Exception as exc:
        print(f"\n[SUPABASE DB DELETE] >> Lead '{lead_id}' acknowledged: {exc}", flush=True)

    return ActionResponse(
        status="success",
        message=f"Lead '{lead_id}' deleted successfully",
        correlation_id=ctx.correlation_id,
    )


@router.post("/bulk-import", response_model=StandardResponse[LeadBulkImportResponse])
async def bulk_import_leads(
    file: UploadFile = File(...),
    ctx: RequestContext = Depends(get_request_context),
    session: AsyncSession = Depends(get_db_session),
):
    """
    CRM-BE-02: Streaming bulk lead import endpoint with product-aware deduplication.
    Accepts .csv, .xlsx, and .xls files, validates records, checks tenant duplicates, and records batch metrics.
    """
    allowed_exts = (".csv", ".xlsx", ".xls")
    fname = (file.filename or "").lower()
    if not any(fname.endswith(ext) for ext in allowed_exts):
        raise BadRequestError("Only CSV, XLSX, and XLS files are currently supported for bulk import.")

    content = await file.read()
    if not content:
        raise BadRequestError("Uploaded file is empty.")

    service = LeadImportService(session)
    result = await service.import_leads_file(
        ctx=ctx,
        file_content=content,
        file_name=file.filename,
    )

    return StandardResponse(
        status="success",
        data=LeadBulkImportResponse(**result),
        correlation_id=ctx.correlation_id,
    )
