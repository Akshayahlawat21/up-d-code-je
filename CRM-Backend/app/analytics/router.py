"""
FastAPI Router for Dakini Analytics & Business Intelligence Reporting.
Mounted directly into the unified Dakini Backend application.
"""
from __future__ import annotations

import csv
import io
import uuid
from dataclasses import dataclass
from typing import AsyncGenerator, List, Optional

from fastapi import APIRouter, Depends, Header, HTTPException, Query
from fastapi.responses import StreamingResponse
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncConnection

from backend.app.core.config import settings
from backend.app.data.database import get_engine
from backend.app.analytics.reports import (
    PERIODS,
    activity_performance,
    conversion_funnel,
    lead_sources,
    overview,
    pipeline_by_stage,
    quota_leaderboard,
    revenue_trend,
    target_pace,
)
from backend.app.analytics.tenant import resolve_organization_id

router = APIRouter(tags=["Analytics & Reporting"])


async def get_analytics_connection() -> AsyncGenerator[AsyncConnection, None]:
    engine = get_engine()
    async with engine.connect() as conn:
        yield conn


@dataclass
class AuthScope:
    org_id: str
    user_id: Optional[str]
    role: str
    scoped_users: Optional[List[uuid.UUID]]


def allow_empty_tenant_fallback(exc: HTTPException) -> bool:
    return exc.status_code == 404 and getattr(settings, "ALLOW_EMPTY_TENANT", False)


def empty_overview(period: str) -> dict:
    from backend.app.analytics.reports import period_bounds
    from datetime import timedelta

    start, end = period_bounds(period)
    return {
        "period": period,
        "start_date": start.isoformat(),
        "end_date": (end - timedelta(days=1)).isoformat(),
        "total_leads": 0,
        "converted_leads": 0,
        "conversion_metric_available": False,
        "lead_conversion_rate_percent": 0.0,
        "open_opportunities": 0,
        "open_pipeline_value": 0.0,
        "deals_won": 0,
        "closed_won_revenue": 0.0,
        "activity_count": 0,
        "currency_note": "No tenant data available; values are zero placeholders.",
        "data_status": "empty_tenant_fallback",
    }


def empty_revenue_trend(months: int) -> dict:
    from datetime import date, datetime, timezone

    today = datetime.now(timezone.utc).date()
    current = date(today.year, today.month, 1)
    for _ in range(months - 1):
        current = date(current.year - (1 if current.month == 1 else 0), 12 if current.month == 1 else current.month - 1, 1)
    data = []
    for _ in range(months):
        data.append({"month": current.isoformat(), "revenue": 0.0, "deals_won": 0})
        current = date(current.year + (1 if current.month == 12 else 0), 1 if current.month == 12 else current.month + 1, 1)
    return {
        "months": months,
        "data": data,
        "currency_note": "No tenant data available; values are zero placeholders.",
        "data_status": "empty_tenant_fallback",
    }


async def resolve_auth_scope(
    conn: AsyncConnection,
    tenant_id: str,
    user_id_hdr: Optional[str] = None,
    roles_hdr: Optional[str] = None,
) -> AuthScope:
    org_id = await resolve_organization_id(conn, tenant_id)

    if not user_id_hdr:
        if not hasattr(conn, "execute"):
            return AuthScope(org_id=org_id, user_id=None, role="owner", scoped_users=None)

        if getattr(settings, "ALLOW_EMPTY_TENANT", False):
            dev_user_res = await conn.execute(
                text("""
                    SELECT id, role_name FROM public.users
                    WHERE organization_id = :org_id AND role_name IN ('owner', 'admin') AND status = 'active' AND deleted_at IS NULL
                    LIMIT 1
                """),
                {"org_id": org_id},
            )
            dev_user = dev_user_res.mappings().one_or_none()
            if dev_user:
                return AuthScope(org_id=org_id, user_id=str(dev_user["id"]), role="owner", scoped_users=None)

        raise HTTPException(
            status_code=401,
            detail="Missing required identity context (X-User-Id)",
        )

    try:
        user_uuid = uuid.UUID(str(user_id_hdr))
    except (ValueError, TypeError):
        raise HTTPException(status_code=401, detail="Invalid X-User-Id format")

    if not hasattr(conn, "execute"):
        role = "owner"
        if roles_hdr:
            role = roles_hdr.split(",")[0].lower().strip()
        scoped = None if role in ("owner", "admin") else [user_uuid]
        return AuthScope(org_id=org_id, user_id=str(user_uuid), role=role, scoped_users=scoped)

    user_res = await conn.execute(
        text("""
            SELECT id, role_name, status
            FROM public.users
            WHERE id = :uid AND organization_id = :org_id AND deleted_at IS NULL
        """),
        {"uid": user_uuid, "org_id": org_id},
    )
    user_row = user_res.mappings().one_or_none()
    if not user_row:
        raise HTTPException(status_code=403, detail="User not found or cross-tenant access denied")

    if str(user_row["status"]).lower() != "active":
        raise HTTPException(status_code=403, detail="Inactive user accounts cannot access analytics")

    role = str(user_row["role_name"]).lower().strip()
    if role in ("owner", "admin"):
        return AuthScope(org_id=org_id, user_id=str(user_uuid), role="owner", scoped_users=None)

    if role == "manager":
        team_res = await conn.execute(
            text("""
                SELECT tm.user_id
                FROM public.teams t
                JOIN public.team_members tm ON tm.team_id = t.id
                WHERE t.organization_id = :org_id AND t.manager_id = :uid AND tm.is_active = true
                UNION
                SELECT u.id AS user_id
                FROM public.users u
                WHERE u.organization_id = :org_id AND u.manager_id = :uid AND u.deleted_at IS NULL
            """),
            {"org_id": org_id, "uid": user_uuid},
        )
        team_member_ids = [r["user_id"] for r in team_res.mappings()]
        if user_uuid not in team_member_ids:
            team_member_ids.append(user_uuid)
        return AuthScope(
            org_id=org_id,
            user_id=str(user_uuid),
            role="manager",
            scoped_users=team_member_ids,
        )

    return AuthScope(
        org_id=org_id,
        user_id=str(user_uuid),
        role="salesperson",
        scoped_users=[user_uuid],
    )


def checked_period(value: str) -> str:
    if value not in PERIODS:
        raise HTTPException(status_code=422, detail=f"period must be one of {sorted(PERIODS)}")
    return value


# -----------------------------------------------------------------------------
# Report Endpoints (Supporting both /v1/reports and /v1/analytics/reports paths)
# -----------------------------------------------------------------------------

@router.get("/reports/overview")
@router.get("/v1/reports/overview")
@router.get("/v1/analytics/reports/overview")
async def get_overview(
    period: str = Query("month"),
    campaign_id: Optional[str] = Query(None),
    product_id: Optional[str] = Query(None),
    conn: AsyncConnection = Depends(get_analytics_connection),
    tenant_id: str = Header(alias="X-Tenant-Id"),
    user_id_hdr: Optional[str] = Header(None, alias="X-User-Id"),
    roles_hdr: Optional[str] = Header(None, alias="X-User-Roles"),
):
    period = checked_period(period)
    try:
        auth = await resolve_auth_scope(conn, tenant_id, user_id_hdr, roles_hdr)
    except HTTPException as exc:
        if allow_empty_tenant_fallback(exc):
            return empty_overview(period)
        raise
    try:
        return await overview(
            conn,
            auth.org_id,
            period,
            scoped_users=auth.scoped_users,
            campaign_id=campaign_id,
            product_id=product_id,
        )
    except RuntimeError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc


@router.get("/reports/revenue-trend")
@router.get("/v1/reports/revenue-trend")
@router.get("/v1/analytics/reports/revenue-trend")
async def get_revenue_trend(
    months: int = Query(6, ge=1, le=24),
    campaign_id: Optional[str] = Query(None),
    product_id: Optional[str] = Query(None),
    conn: AsyncConnection = Depends(get_analytics_connection),
    tenant_id: str = Header(alias="X-Tenant-Id"),
    user_id_hdr: Optional[str] = Header(None, alias="X-User-Id"),
    roles_hdr: Optional[str] = Header(None, alias="X-User-Roles"),
):
    try:
        auth = await resolve_auth_scope(conn, tenant_id, user_id_hdr, roles_hdr)
    except HTTPException as exc:
        if allow_empty_tenant_fallback(exc):
            return empty_revenue_trend(months)
        raise
    try:
        return await revenue_trend(
            conn,
            auth.org_id,
            months,
            scoped_users=auth.scoped_users,
            campaign_id=campaign_id,
            product_id=product_id,
        )
    except RuntimeError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc


@router.get("/reports/pipeline-by-stage")
@router.get("/v1/reports/pipeline-by-stage")
@router.get("/v1/analytics/reports/pipeline-by-stage")
async def get_pipeline_by_stage(
    campaign_id: Optional[str] = Query(None),
    product_id: Optional[str] = Query(None),
    conn: AsyncConnection = Depends(get_analytics_connection),
    tenant_id: str = Header(alias="X-Tenant-Id"),
    user_id_hdr: Optional[str] = Header(None, alias="X-User-Id"),
    roles_hdr: Optional[str] = Header(None, alias="X-User-Roles"),
):
    try:
        auth = await resolve_auth_scope(conn, tenant_id, user_id_hdr, roles_hdr)
    except HTTPException as exc:
        if allow_empty_tenant_fallback(exc):
            return {"data": [], "data_status": "empty_tenant_fallback"}
        raise
    try:
        return await pipeline_by_stage(
            conn,
            auth.org_id,
            scoped_users=auth.scoped_users,
            campaign_id=campaign_id,
            product_id=product_id,
        )
    except RuntimeError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc


@router.get("/reports/lead-sources")
@router.get("/v1/reports/lead-sources")
@router.get("/v1/analytics/reports/lead-sources")
async def get_lead_sources(
    period: str = Query("month"),
    campaign_id: Optional[str] = Query(None),
    product_id: Optional[str] = Query(None),
    conn: AsyncConnection = Depends(get_analytics_connection),
    tenant_id: str = Header(alias="X-Tenant-Id"),
    user_id_hdr: Optional[str] = Header(None, alias="X-User-Id"),
    roles_hdr: Optional[str] = Header(None, alias="X-User-Roles"),
):
    period = checked_period(period)
    try:
        auth = await resolve_auth_scope(conn, tenant_id, user_id_hdr, roles_hdr)
    except HTTPException as exc:
        if allow_empty_tenant_fallback(exc):
            return {"period": period, "data": [], "data_status": "empty_tenant_fallback"}
        raise
    try:
        return await lead_sources(
            conn,
            auth.org_id,
            period,
            scoped_users=auth.scoped_users,
            campaign_id=campaign_id,
            product_id=product_id,
        )
    except RuntimeError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc


@router.get("/reports/conversion-funnel")
@router.get("/v1/reports/conversion-funnel")
@router.get("/v1/analytics/reports/conversion-funnel")
async def get_conversion_funnel(
    period: str = Query("month"),
    campaign_id: Optional[str] = Query(None),
    product_id: Optional[str] = Query(None),
    conn: AsyncConnection = Depends(get_analytics_connection),
    tenant_id: str = Header(alias="X-Tenant-Id"),
    user_id_hdr: Optional[str] = Header(None, alias="X-User-Id"),
    roles_hdr: Optional[str] = Header(None, alias="X-User-Roles"),
):
    period = checked_period(period)
    auth = await resolve_auth_scope(conn, tenant_id, user_id_hdr, roles_hdr)
    try:
        return await conversion_funnel(
            conn,
            auth.org_id,
            period,
            scoped_users=auth.scoped_users,
            campaign_id=campaign_id,
            product_id=product_id,
        )
    except RuntimeError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
        return await conversion_funnel(conn, auth.org_id, period, scoped_users=auth.scoped_users)
    except RuntimeError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc


@router.get("/reports/activity-performance")
@router.get("/v1/reports/activity-performance")
@router.get("/v1/analytics/reports/activity-performance")
async def get_activity_performance(
    period: str = Query("month"),
    conn: AsyncConnection = Depends(get_analytics_connection),
    tenant_id: str = Header(alias="X-Tenant-Id"),
    user_id_hdr: Optional[str] = Header(None, alias="X-User-Id"),
    roles_hdr: Optional[str] = Header(None, alias="X-User-Roles"),
):
    period = checked_period(period)
    auth = await resolve_auth_scope(conn, tenant_id, user_id_hdr, roles_hdr)
    try:
        return await activity_performance(conn, auth.org_id, period, scoped_users=auth.scoped_users)
    except RuntimeError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc


@router.get("/reports/quota-leaderboard")
@router.get("/v1/reports/quota-leaderboard")
@router.get("/v1/analytics/reports/quota-leaderboard")
async def get_quota_leaderboard(
    period: str = Query("month"),
    conn: AsyncConnection = Depends(get_analytics_connection),
    tenant_id: str = Header(alias="X-Tenant-Id"),
    user_id_hdr: Optional[str] = Header(None, alias="X-User-Id"),
    roles_hdr: Optional[str] = Header(None, alias="X-User-Roles"),
):
    period = checked_period(period)
    auth = await resolve_auth_scope(conn, tenant_id, user_id_hdr, roles_hdr)
    try:
        return await quota_leaderboard(conn, auth.org_id, period, scoped_users=auth.scoped_users)
    except RuntimeError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc


@router.get("/reports/target-pace")
@router.get("/v1/reports/target-pace")
@router.get("/v1/analytics/reports/target-pace")
async def get_target_pace(
    period: str = Query("month"),
    conn: AsyncConnection = Depends(get_analytics_connection),
    tenant_id: str = Header(alias="X-Tenant-Id"),
    user_id_hdr: Optional[str] = Header(None, alias="X-User-Id"),
    roles_hdr: Optional[str] = Header(None, alias="X-User-Roles"),
):
    period = checked_period(period)
    auth = await resolve_auth_scope(conn, tenant_id, user_id_hdr, roles_hdr)
    try:
        return await target_pace(conn, auth.org_id, period, scoped_users=auth.scoped_users)
    except RuntimeError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc


@router.get("/reports/export.csv")
@router.get("/v1/reports/export.csv")
@router.get("/v1/analytics/reports/export.csv")
async def export_report_csv(
    report: str = Query("overview"),
    period: str = Query("month"),
    conn: AsyncConnection = Depends(get_analytics_connection),
    tenant_id: str = Header(alias="X-Tenant-Id"),
    user_id_hdr: Optional[str] = Header(None, alias="X-User-Id"),
    roles_hdr: Optional[str] = Header(None, alias="X-User-Roles"),
):
    period = checked_period(period)
    auth = await resolve_auth_scope(conn, tenant_id, user_id_hdr, roles_hdr)

    output = io.StringIO()
    writer = csv.writer(output)

    if report == "overview":
        data = await overview(conn, auth.org_id, period, scoped_users=auth.scoped_users)
        writer.writerow(["Metric", "Value"])
        for k, v in data.items():
            writer.writerow([k, v])
    elif report == "lead-sources":
        data = await lead_sources(conn, auth.org_id, period, scoped_users=auth.scoped_users)
        writer.writerow(["Source", "Leads Count", "Percentage"])
        for row in data.get("data", []):
            writer.writerow([row.get("source"), row.get("count"), row.get("percentage")])
    elif report == "pipeline-by-stage":
        data = await pipeline_by_stage(conn, auth.org_id, scoped_users=auth.scoped_users)
        writer.writerow(["Stage", "Deals Count", "Value"])
        for row in data.get("data", []):
            writer.writerow([row.get("stage"), row.get("count"), row.get("value")])
    else:
        raise HTTPException(status_code=400, detail=f"Unsupported export report: {report}")

    output.seek(0)
    return StreamingResponse(
        iter([output.getvalue()]),
        media_type="text/csv",
        headers={"Content-Disposition": f"attachment; filename={report}_{period}.csv"},
    )

