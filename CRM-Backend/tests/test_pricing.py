"""
Unit tests for dedicated Pricing Plans API and Controller.
Verifies complete architectural isolation from communication and telephony APIs,
and ensures no payment gateway dependencies exist.
"""

import pytest
from httpx import AsyncClient, ASGITransport
from backend.app.main import app
from backend.app.application.services.pricing_service import PricingService


@pytest.mark.asyncio
async def test_get_pricing_plans_api():
    """Verifies that GET /api/pricing/plans returns all 4 official subscription tiers."""
    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as client:
        response = await client.get("/api/pricing/plans")
        assert response.status_code == 200, f"Expected 200 but got {response.status_code}: {response.text}"
        data = response.json()

        assert data["status"] == "success"
        assert data["title"] == "Our Pricing Plans"
        assert data["payment_gateway_enabled"] is False

        plans = data["plans"]
        assert len(plans) == 4

        # 1. Monthly – $9.99
        plan_monthly = next((p for p in plans if p["code"] == "monthly"), None)
        assert plan_monthly is not None
        assert plan_monthly["name"] == "Monthly"
        assert plan_monthly["price"] == 9.99
        assert plan_monthly["price_display"] == "$9.99"
        assert plan_monthly["billing_period"] == "per month"
        assert plan_monthly["is_popular"] is False
        assert len(plan_monthly["features"]) > 0

        # 2. Semi-Annual – $149.99 (Popular)
        plan_semi = next((p for p in plans if p["code"] == "semi_annual"), None)
        assert plan_semi is not None
        assert plan_semi["name"] == "Semi-Annual"
        assert plan_semi["price"] == 149.99
        assert plan_semi["price_display"] == "$149.99"
        assert plan_semi["billing_period"] == "per 6 months"
        assert plan_semi["is_popular"] is True
        assert plan_semi["badge"] == "POPULAR"
        assert plan_semi["inherited_from"] == "+ Monthly plan"

        # 3. Annual – $249.99
        plan_annual = next((p for p in plans if p["code"] == "annual"), None)
        assert plan_annual is not None
        assert plan_annual["name"] == "Annual"
        assert plan_annual["price"] == 249.99
        assert plan_annual["price_display"] == "$249.99"
        assert plan_annual["billing_period"] == "per year"
        assert plan_annual["inherited_from"] == "+ Semi-Annual plan"

        # 4. Team License – Contact Sales
        plan_team = next((p for p in plans if p["code"] == "team_license"), None)
        assert plan_team is not None
        assert plan_team["name"] == "Team License"
        assert plan_team["price"] is None
        assert plan_team["price_display"] == "Contact Sales"
        assert plan_team["action_type"] == "contact_sales"
        assert plan_team["inherited_from"] == "+ Annual plan"


@pytest.mark.asyncio
async def test_get_pricing_plans_v1_alias():
    """Verifies that GET /v1/pricing/plans alias functions identically."""
    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as client:
        response = await client.get("/v1/pricing/plans")
        assert response.status_code == 200
        data = response.json()
        assert len(data["plans"]) == 4


@pytest.mark.asyncio
async def test_get_pricing_plans_with_cycle():
    """Verifies that cycle-specific queries return 3 tiered plans + 1 team license with /user/month."""
    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as client:
        # Test monthly in USD
        res_monthly = await client.get("/api/pricing/plans?cycle=monthly&currency=USD")
        assert res_monthly.status_code == 200
        data_monthly = res_monthly.json()
        assert data_monthly["cycle"] == "monthly"
        assert len(data_monthly["plans"]) == 4
        assert data_monthly["plans"][0]["name"] == "Standard"
        assert data_monthly["plans"][0]["billing_period"] == "/user/month"
        assert data_monthly["plans"][0]["price_display"] == "$19"

        # Test annual in INR
        res_annual = await client.get("/api/pricing/plans?cycle=annual&currency=INR")
        assert res_annual.status_code == 200
        data_annual = res_annual.json()
        assert data_annual["cycle"] == "annual"
        assert data_annual["currency"] == "INR"
        assert data_annual["plans"][0]["price_display"] == "₹ 1,300"
        assert data_annual["plans"][1]["price_display"] == "₹ 2,100"
        assert data_annual["plans"][2]["price_display"] == "₹ 3,000"
        assert data_annual["plans"][3]["name"] == "Team License"


def test_pricing_service_isolation():
    """
    Verifies that the PricingService has zero coupling to telephony,
    LiveKit, Vobiz, or payment gateway modules.
    """
    import inspect
    service_source = inspect.getsource(PricingService)
    forbidden_modules = ["telephony_service", "livekit", "vobiz", "stripe", "razorpay", "paypal"]
    for term in forbidden_modules:
        assert term not in service_source.lower(), f"Forbidden dependency '{term}' found in PricingService!"
