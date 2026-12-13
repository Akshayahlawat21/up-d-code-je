"""
Dakini Analytics Aggregations & Metrics Computation.
Provides helper aggregations, period calculations, and metric rollups.
"""
from __future__ import annotations

from datetime import date
from typing import Optional, List
from sqlalchemy.ext.asyncio import AsyncConnection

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
]

