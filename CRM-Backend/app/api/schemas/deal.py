import uuid
from typing import Optional
from datetime import date, datetime
from pydantic import BaseModel, ConfigDict, Field


class DealCreateRequest(BaseModel):
    model_config = ConfigDict(extra="ignore")

    name: Optional[str] = None
    title: Optional[str] = None
    account_id: Optional[str] = None
    company: Optional[str] = None
    amount: Optional[float] = None
    value: Optional[float] = None
    stage: Optional[str] = "Qualified"
    pipeline_id: Optional[str] = None
    stage_id: Optional[str] = None
    currency: Optional[str] = "USD"
    opportunity_id: Optional[str] = None
    opportunity_reference: Optional[str] = None
    product_id: Optional[str] = None
    product_name: Optional[str] = None

    def get_name(self) -> str:
        if self.name and self.name.strip():
            return self.name.strip()
        if self.title and self.title.strip():
            return self.title.strip()
        return "New Opportunity"

    def get_amount(self) -> float:
        if self.amount is not None:
            return float(self.amount)
        if self.value is not None:
            return float(self.value)
        return 45000.0


class DealStageUpdateRequest(BaseModel):
    stage: Optional[str] = None
    stage_id: Optional[str] = None


class DealResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: str
    organization_id: str
    account_id: str
    company: Optional[str] = None
    lead_id: Optional[str] = None
    campaign_id: Optional[str] = None
    campaign_name: Optional[str] = None
    campaign_ids: list[str] = []
    campaign_names: list[str] = []
    product_id: Optional[str] = None
    product_name: Optional[str] = None
    product_ids: list[str] = []
    product_names: list[str] = []
    name: str
    amount: float
    currency: str
    stage: str
    pipeline_id: Optional[str] = None
    stage_id: Optional[str] = None
    display_stage_id: Optional[str] = None
    display_stage_name: Optional[str] = None
    display_probability: Optional[int] = None
    status: str
    owner_id: Optional[str] = None
    owner: Optional[str] = None
    close_date: Optional[date] = None
    created_at: datetime
