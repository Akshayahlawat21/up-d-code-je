"""
Pricing Service / Controller
Manages CRM subscription tiers, plan offerings, and features.
Queries live pricing from public.pricing_plans database table with graceful fallback.
Kept strictly decoupled from communication APIs and payment gateways.
"""

import json
import logging
from typing import List, Dict, Any, Optional
from sqlalchemy import text
from backend.app.api.schemas.pricing import PricingPlan, PricingPlansResponse

logger = logging.getLogger("dakini.pricing")

_pricing_rows_cache: List[Dict[str, Any]] = []


class PricingService:
    """Service providing available CRM pricing tiers and feature entitlements from database."""

    @staticmethod
    def invalidate_cache() -> None:
        """Clears the permanent in-memory pricing cache."""
        global _pricing_rows_cache
        _pricing_rows_cache = []

    @staticmethod
    async def _fetch_db_plans() -> List[Dict[str, Any]]:
        """Queries active pricing plans from PostgreSQL once and caches permanently in memory."""
        global _pricing_rows_cache
        if _pricing_rows_cache:
            return _pricing_rows_cache

        try:
            from backend.app.data.database import get_session_factory
            factory = get_session_factory()
            async with factory() as session:
                res = await session.execute(
                    text("SELECT * FROM public.pricing_plans WHERE is_active = TRUE ORDER BY sort_order ASC")
                )
                rows = [dict(r) for r in res.mappings().all()]
                if rows:
                    _pricing_rows_cache = rows
                return rows
        except Exception as exc:
            logger.warning(f"Failed to query public.pricing_plans table from database: {exc}")
            return []

    @classmethod
    async def get_pricing_plans(cls, cycle: Optional[str] = None, currency: Optional[str] = "USD") -> PricingPlansResponse:
        """
        Returns official Dakini CRM pricing tiers.
        If cycle is None, returns the 4 standard duration tiers for backward compatibility.
        If cycle is specified ('monthly', 'semi_annual', 'annual'), returns the 3 tiered plans
        (Standard, Professional, Enterprise) + 1 Team License with per-user-per-month pricing.
        """
        curr = (currency or "USD").upper()
        symbol = "₹" if curr == "INR" else "$"

        # Cycle-specific tiered plans (Standard, Professional, Enterprise, Team License)
        if cycle in ["monthly", "semi_annual", "annual"]:
            cycle_key = cycle
            note_map = {
                "monthly": "billed monthly",
                "semi_annual": "billed every 6 months",
                "annual": "billed annually"
            }
            note = note_map.get(cycle_key, "billed monthly")

            # 1. Attempt to fetch from database
            db_rows = await cls._fetch_db_plans()

            if db_rows:
                plans = []
                for r in db_rows:
                    code = str(r.get("code", "")).lower()
                    raw_name = str(r.get("name", "")).strip()
                    # Title-case for clean UI presentation (Standard, Professional, Enterprise, Team License)
                    name = raw_name.title() if raw_name.isupper() else raw_name
                    tagline = r.get("tagline")
                    description = r.get("description") or ""
                    is_popular = bool(r.get("is_popular", False))
                    badge = r.get("badge")
                    inherited_from = r.get("inherited_from")
                    button_text = r.get("button_text") or "CHOOSE >"
                    action_type = r.get("action_type") or "select"
                    billing_period = r.get("billing_period") or "/user/month"

                    if code == "team_license" or action_type == "contact_sales":
                        price = None
                        price_display = "Contact Sales"
                        billing_period = "tailored for your organization"
                        billing_note = "custom enterprise volume"
                    else:
                        billing_note = note
                        if curr == "INR":
                            if cycle_key == "monthly":
                                price_val = r.get("price_inr_monthly")
                            elif cycle_key == "semi_annual":
                                price_val = r.get("price_inr_semi_annual")
                            else:
                                price_val = r.get("price_inr_annual")
                            price = float(price_val) if price_val is not None else 1300.0
                            price_display = f"₹ {int(price):,}" if price.is_integer() else f"₹ {price:,.2f}"
                        else:
                            if cycle_key == "monthly":
                                price_val = r.get("price_usd_monthly")
                            elif cycle_key == "semi_annual":
                                price_val = r.get("price_usd_semi_annual")
                            else:
                                price_val = r.get("price_usd_annual")
                            price = float(price_val) if price_val is not None else 12.0
                            price_display = f"${int(price)}" if price.is_integer() else f"${price:.2f}"

                    features_raw = r.get("features", [])
                    if isinstance(features_raw, str):
                        try:
                            features = json.loads(features_raw)
                        except Exception:
                            features = [features_raw]
                    elif isinstance(features_raw, list):
                        features = [str(f) for f in features_raw]
                    else:
                        features = []

                    plans.append(PricingPlan(
                        id=f"plan_{code}",
                        name=name,
                        code=code,
                        tagline=tagline,
                        price=price,
                        price_display=price_display,
                        billing_period=billing_period,
                        billing_note=billing_note,
                        description=description,
                        is_popular=is_popular,
                        badge=badge,
                        features=features,
                        inherited_from=inherited_from,
                        button_text=button_text,
                        action_type=action_type,
                    ))

                return PricingPlansResponse(
                    status="success",
                    title="Our Pricing Plans",
                    subtitle=(
                        "Choose the plan that fits your business needs. Upgrade or adjust anytime. "
                        "Enjoy seamless lead management, automated sales pipelines, and intelligent CRM tools."
                    ),
                    cycle=cycle,
                    plans=plans,
                    currency=curr,
                    currency_symbol=symbol,
                    payment_gateway_enabled=False,
                    notice="Live pricing loaded from database. Payment gateway is disabled.",
                )

            # 2. In-memory fallback if database query returned no rows
            if cycle_key == "monthly":
                if curr == "INR":
                    prices = [("₹ 1,600", 1600.0), ("₹ 2,600", 2600.0), ("₹ 3,800", 3800.0)]
                else:
                    prices = [("$19", 19.0), ("$39", 39.0), ("$79", 79.0)]
                note = "billed monthly"
            elif cycle_key == "semi_annual":
                if curr == "INR":
                    prices = [("₹ 1,450", 1450.0), ("₹ 2,350", 2350.0), ("₹ 3,400", 3400.0)]
                else:
                    prices = [("$15", 15.0), ("$32", 32.0), ("$65", 65.0)]
                note = "billed every 6 months"
            else:  # annual
                if curr == "INR":
                    prices = [("₹ 1,300", 1300.0), ("₹ 2,100", 2100.0), ("₹ 3,000", 3000.0)]
                else:
                    prices = [("$12", 12.0), ("$25", 25.0), ("$49", 49.0)]
                note = "billed annually"

            plans = [
                PricingPlan(
                    id="plan_standard",
                    name="Standard",
                    code="standard",
                    tagline="Beginner-friendly",
                    price=prices[0][1],
                    price_display=prices[0][0],
                    billing_period="/user/month",
                    billing_note=note,
                    description="Essential CRM workflows, cadences, and sales pipeline tracking for individual reps.",
                    is_popular=False,
                    badge=None,
                    features=[
                        "Workflows & assignment rules",
                        "Cadences & lead activity",
                        "Reports & live dashboards",
                        "Sales pipeline forecasting",
                        "Self service portal & CSV import"
                    ],
                    inherited_from=None,
                    button_text="CHOOSE >",
                    action_type="select",
                ),
                PricingPlan(
                    id="plan_professional",
                    name="Professional",
                    code="professional",
                    tagline="Automation and AI",
                    price=prices[1][1],
                    price_display=prices[1][0],
                    billing_period="/user/month",
                    billing_note=note,
                    description="Advanced automation, AI agents, CPQ deal management, and email intelligence.",
                    is_popular=False,
                    badge=None,
                    features=[
                        "AI agents & sales copilot",
                        "CPQ & dynamic deal pricing",
                        "Email intelligence & inbox sync",
                        "Process automation & triggers",
                        "Widgets, inventory & custom fields"
                    ],
                    inherited_from="Everything in Standard +",
                    button_text="CHOOSE >",
                    action_type="select",
                ),
                PricingPlan(
                    id="plan_enterprise",
                    name="Enterprise",
                    code="enterprise",
                    tagline="Deep customizability",
                    price=prices[2][1],
                    price_display=prices[2][0],
                    billing_period="/user/month",
                    billing_note=note,
                    description="Full AI sales assistant, softphone telephony, journey orchestration, and deep customization.",
                    is_popular=True,
                    badge="POPULAR",
                    features=[
                        "AI sales assistant & live coaching",
                        "Integrated WebRTC softphone & PSTN",
                        "Journey & workflow orchestration",
                        "Territory management & custom BI",
                        "Custom functions & customer portals"
                    ],
                    inherited_from="Everything in Professional +",
                    button_text="CHOOSE >",
                    action_type="select",
                ),
                PricingPlan(
                    id="plan_team_license",
                    name="Team License",
                    code="team_license",
                    tagline="Bespoke solutions",
                    price=None,
                    price_display="Contact Sales",
                    billing_period="tailored for your organization",
                    billing_note="custom enterprise volume",
                    description="Enterprise-grade governance, unlimited team seats, dedicated SLA, and security.",
                    is_popular=False,
                    badge="ENTERPRISE",
                    features=[
                        "Unlimited Team Members & Seats",
                        "Dedicated Tenant & Row-Level Security",
                        "Custom CRM Integrations & API SLAs",
                        "Dedicated Account Manager & 24/7 SLA"
                    ],
                    inherited_from="+ Annual plan",
                    button_text="CHOOSE >",
                    action_type="contact_sales",
                ),
            ]

            return PricingPlansResponse(
                status="success",
                title="Our Pricing Plans",
                subtitle=(
                    "Choose the plan that fits your business needs. Upgrade or adjust anytime. "
                    "Enjoy seamless lead management, automated sales pipelines, and intelligent CRM tools."
                ),
                cycle=cycle,
                plans=plans,
                currency=curr,
                currency_symbol=symbol,
                payment_gateway_enabled=False,
                notice="Payment gateway is disabled. All selections are recorded for account entitlement preview.",
            )

        # Default 4 standard tiers (Backward compatible / Default API behavior)
        plans = [
            PricingPlan(
                id="plan_monthly",
                name="Monthly",
                code="monthly",
                price=9.99,
                price_display="$9.99",
                billing_period="per month",
                description="Essential CRM tools for solo founders and individual sales reps starting out.",
                is_popular=False,
                badge=None,
                features=[
                    "Full Lead & Contact Management",
                    "Custom Sales Pipeline Tracking",
                    "Real-Time Deal Stage Analytics",
                    "Standard Email & CSV Import/Export",
                    "Community & Documentation Support",
                ],
                inherited_from=None,
                button_text="CHOOSE >",
                action_type="select",
            ),
            PricingPlan(
                id="plan_semi_annual",
                name="Semi-Annual",
                code="semi_annual",
                price=149.99,
                price_display="$149.99",
                billing_period="per 6 months",
                description="Our most popular choice for fast-growing sales teams needing AI copilot workflows.",
                is_popular=True,
                badge="POPULAR",
                features=[
                    "Everything in Monthly Plan",
                    "AI Sales Copilot & Call Transcripts",
                    "Multi-Channel Campaign Tracking",
                    "Role-Based Access Control (RBAC)",
                ],
                inherited_from="+ Monthly plan",
                button_text="CHOOSE >",
                action_type="select",
            ),
            PricingPlan(
                id="plan_annual",
                name="Annual",
                code="annual",
                price=249.99,
                price_display="$249.99",
                billing_period="per year",
                description="Maximum value for scaling organizations requiring deep telephony & automation.",
                is_popular=False,
                badge="BEST VALUE",
                features=[
                    "Everything in Semi-Annual",
                    "Integrated WebRTC & PSTN Softphone",
                    "Automated Workflow Triggers & Webhooks",
                    "Custom BI Revenue Analytics & Reports",
                ],
                inherited_from="+ Semi-Annual plan",
                button_text="CHOOSE >",
                action_type="select",
            ),
            PricingPlan(
                id="plan_team_license",
                name="Team License",
                code="team_license",
                price=None,
                price_display="Contact Sales",
                billing_period="tailored for your organization",
                description="Enterprise-grade governance, unlimited team seats, dedicated SLA, and security.",
                is_popular=False,
                badge="ENTERPRISE",
                features=[
                    "Unlimited Team Members & Seats",
                    "Dedicated Tenant & Row-Level Security",
                    "Custom CRM Integrations & API SLAs",
                    "Dedicated Account Manager & 24/7 SLA",
                ],
                inherited_from="+ Annual plan",
                button_text="CHOOSE >",
                action_type="contact_sales",
            ),
        ]

        return PricingPlansResponse(
            status="success",
            title="Our Pricing Plans",
            subtitle=(
                "Choose the plan that fits your business needs. Upgrade or adjust anytime. "
                "Enjoy seamless lead management, automated sales pipelines, and intelligent CRM tools."
            ),
            cycle=None,
            plans=plans,
            currency="USD",
            currency_symbol="$",
            payment_gateway_enabled=False,
            notice="Payment gateway is disabled. All selections are recorded for account entitlement preview.",
        )

