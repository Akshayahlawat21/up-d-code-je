import uuid
from typing import Optional, Any
from datetime import datetime
from pydantic import BaseModel, EmailStr, ConfigDict


class LeadCreateRequest(BaseModel):
    model_config = ConfigDict(extra="ignore")

    name: Optional[str] = None
    first_name: Optional[str] = None
    last_name: Optional[str] = None
    company: Optional[str] = None
    email: Optional[str] = None
    phone: Optional[str] = None
    industry: Optional[str] = None
    title: Optional[str] = None
    website: Optional[str] = None
    product_id: Optional[str] = None
    interested_product: Optional[str] = None
    product_name: Optional[str] = None
    source: Optional[str] = "Manual"
    campaign_id: Optional[str] = None
    utm_campaign: Optional[str] = None
    utm_source: Optional[str] = None
    utm_medium: Optional[str] = None
    score: Optional[int] = 50
    assigned_to: Optional[str] = None
    allow_separate_inquiry: Optional[bool] = False

    def get_name(self) -> str:
        if self.name and self.name.strip():
            return self.name.strip()
        combined = f"{self.first_name or ''} {self.last_name or ''}".strip()
        return combined if combined else "New Lead"


class ConvertLeadRequest(BaseModel):
    deal_name: Optional[str] = None
    deal_amount: Optional[float] = 50000.0
    company_name: Optional[str] = None
    contact_name: Optional[str] = None
    contact_email: Optional[str] = None
    contact_phone: Optional[str] = None
    contact_title: Optional[str] = None
    website: Optional[str] = None
    create_deal: Optional[bool] = True


class LeadResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: str
    organization_id: str
    name: str
    company: Optional[str] = None
    email: Optional[str] = None
    phone: Optional[str] = None
    industry: Optional[str] = None
    title: Optional[str] = None
    website: Optional[str] = None
    product_id: Optional[str] = None
    interested_product: Optional[str] = None
    source: Optional[str] = "Website"
    campaign_id: Optional[str] = None
    status: str
    score: int
    assigned_to: Optional[str] = None
    owner: Optional[str] = None
    created_at: datetime
    # Present on lead creation when DAKINI_AUTO_CALL_ON_LEAD_CREATE is enabled.
    dakini_call: Optional[dict[str, Any]] = None


class AssignLeadsRequest(BaseModel):
    lead_ids: list[str]
    assignee_id: str


class AssignLeadRequest(BaseModel):
    assignee_id: str


class LeadBulkImportResponse(BaseModel):
    batch_id: str
    file_name: str
    total_rows: int
    inserted_count: int
    duplicate_count: int
    error_count: int
    status: str
    error_sample: list[dict] = []


class AllowImportDuplicatesRequest(BaseModel):
    row_numbers: list[int] = []
    allow_all: bool = False


class LeadImportBatchSummary(BaseModel):
    batch_id: str
    file_name: str
    total_rows: int
    inserted_count: int
    duplicate_count: int
    error_count: int
    newly_inserted: int = 0
    status: str
    created_at: Optional[str] = None
    user_id: Optional[str] = None
    user_name: Optional[str] = None
    user_role: Optional[str] = None
    error_sample: list[dict] = []
