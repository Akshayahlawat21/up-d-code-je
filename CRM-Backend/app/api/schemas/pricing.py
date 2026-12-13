from typing import List, Optional
from pydantic import BaseModel, Field


class PricingPlanFeature(BaseModel):
    name: str
    included: bool = True
    is_inherited: bool = False


class PricingPlan(BaseModel):
    id: str
    name: str
    code: str
    tagline: Optional[str] = None
    price: Optional[float] = None
    price_display: str
    billing_period: str
    billing_note: Optional[str] = None
    description: str
    is_popular: bool = False
    badge: Optional[str] = None
    features: List[str]
    inherited_from: Optional[str] = None
    button_text: str = "CHOOSE >"
    action_type: str = "select"  # "select" or "contact_sales"


class PricingPlansResponse(BaseModel):
    status: str = "success"
    title: str = "Our Pricing Plans"
    subtitle: str = (
        "Flexible, transparent plans designed for growing sales teams and enterprise organizations. "
        "Choose the ideal tier to accelerate your sales pipeline with AI-driven intelligence."
    )
    cycle: Optional[str] = None
    plans: List[PricingPlan]
    currency: str = "USD"
    currency_symbol: str = "$"
    payment_gateway_enabled: bool = False
    notice: str = "Payment gateway is currently disabled. All plans are for evaluation and selection."
