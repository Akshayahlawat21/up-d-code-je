"""
Pricing API Route Module
Dedicated endpoints for public & authenticated pricing plan retrieval.
Completely decoupled from communication/telephony APIs and payment gateways.
"""

from typing import Optional
from fastapi import APIRouter, Query
from backend.app.api.schemas.pricing import PricingPlansResponse
from backend.app.application.services.pricing_service import PricingService

router = APIRouter(tags=["Pricing"])


@router.get("/api/pricing/plans", response_model=PricingPlansResponse)
async def get_pricing_plans_api(
    cycle: Optional[str] = Query(None, description="Billing cycle: monthly, semi_annual, annual"),
    currency: Optional[str] = Query(None, description="Currency: USD, INR")
) -> PricingPlansResponse:
    """
    Public pricing plans endpoint required by specification: GET /api/pricing/plans
    Returns official Dakini CRM pricing tiers. Supports optional cycle & currency filtering.
    No payment gateway required or integrated.
    """
    return await PricingService.get_pricing_plans(cycle=cycle, currency=currency)


@router.get("/v1/pricing/plans", response_model=PricingPlansResponse)
async def get_pricing_plans_v1(
    cycle: Optional[str] = Query(None, description="Billing cycle: monthly, semi_annual, annual"),
    currency: Optional[str] = Query(None, description="Currency: USD, INR")
) -> PricingPlansResponse:
    """Gateway-compatible /v1/pricing/plans alias for unified proxy routing."""
    return await PricingService.get_pricing_plans(cycle=cycle, currency=currency)


@router.get("/pricing/plans", response_model=PricingPlansResponse)
async def get_pricing_plans_root(
    cycle: Optional[str] = Query(None, description="Billing cycle: monthly, semi_annual, annual"),
    currency: Optional[str] = Query(None, description="Currency: USD, INR")
) -> PricingPlansResponse:
    """Direct /pricing/plans endpoint alias."""
    return await PricingService.get_pricing_plans(cycle=cycle, currency=currency)
