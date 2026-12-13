"""Dakini Analytics Module: Revenue Trends, Conversion Metrics & BI Reporting."""
from backend.app.analytics.reports import (
    PERIODS,
    period_bounds,
    overview,
    revenue_trend,
    pipeline_by_stage,
    lead_sources,
    conversion_funnel,
    activity_performance,
    quota_leaderboard,
    target_pace,
)
from backend.app.analytics.tenant import resolve_organization_id
from backend.app.analytics.router import router as analytics_router

__all__ = [
    "PERIODS",
    "period_bounds",
    "overview",
    "revenue_trend",
    "pipeline_by_stage",
    "lead_sources",
    "conversion_funnel",
    "activity_performance",
    "quota_leaderboard",
    "target_pace",
    "resolve_organization_id",
    "analytics_router",
]

