"""CRM-side SIM calling analytics ingestion service for Dakini APK webhooks."""

from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime, timezone
import hashlib
import json
import logging
import re
from typing import Any, Optional
import uuid

from pydantic import BaseModel, ConfigDict, Field, field_validator
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from backend.app.data.models.activity import Activity
from backend.app.data.models.contact import Contact
from backend.app.data.models.dakini_calling import DakiniWebhookEvent
from backend.app.data.models.lead import Lead
from backend.app.data.models.organisation_integration import OrganisationIntegration
from backend.app.data.models.organization import Organization
from backend.app.data.models.user import User
from backend.app.data.repositories.contact_repository import ContactRepository
from backend.app.data.repositories.lead_repository import LeadRepository

logger = logging.getLogger("backend.sim_caller_service")

SUPPORTED_SIM_EVENTS = {"call.completed", "call.missed"}
MISSED_OUTCOMES = {"missed", "no_answer", "unanswered", "rejected", "cancelled", "busy"}


class SimCallerWebhookError(Exception):
    """Domain error mapped to clean HTTP responses by the SIM webhook route."""

    def __init__(self, status_code: int, detail: str):
        super().__init__(detail)
        self.status_code = status_code
        self.detail = detail


class SimCallerWebhookPayload(BaseModel):
    """Canonical SIM calling webhook payload dispatched by the Dakini APK backend."""

    model_config = ConfigDict(extra="ignore")

    event: str = Field(..., min_length=1)
    event_id: str = Field(..., min_length=1)
    organisation_id: str = Field(..., min_length=1)
    timestamp: Optional[str] = None
    call_id: str = Field(..., min_length=1)
    employee_id: Optional[str] = None
    employee_email: Optional[str] = None
    customer_phone: Optional[str] = None
    customer_name: Optional[str] = None
    external_crm_id: Optional[str] = None
    direction: Optional[str] = None
    outcome: Optional[str] = None
    sim_slot: Optional[int | str] = None
    carrier_name: Optional[str] = None
    started_at: Optional[str] = None
    ended_at: Optional[str] = None
    duration_seconds: Optional[int | float] = None

    @field_validator("event", "event_id", "organisation_id", "call_id", mode="before")
    @classmethod
    def _strip_required_strings(cls, value: Any) -> Any:
        if isinstance(value, str):
            return value.strip()
        return value

    @field_validator("event")
    @classmethod
    def _validate_event_name(cls, value: str) -> str:
        normalized = value.strip().lower()
        if normalized not in SUPPORTED_SIM_EVENTS:
            raise ValueError(f"Unsupported event '{value}'. Supported events: call.completed, call.missed")
        return normalized

    @field_validator("duration_seconds")
    @classmethod
    def _validate_duration(cls, value: Optional[int | float]) -> Optional[int | float]:
        if value is not None and value < 0:
            raise ValueError("duration_seconds cannot be negative")
        return value


@dataclass
class CustomerResolution:
    lead_id: Optional[uuid.UUID] = None
    contact_id: Optional[uuid.UUID] = None
    account_id: Optional[uuid.UUID] = None
    display_name: Optional[str] = None
    lead_created: bool = False


def normalize_sim_phone(raw_phone: Optional[str]) -> Optional[str]:
    """Normalize phone strings into E.164 format for matching and Lead storage."""
    if not raw_phone or not str(raw_phone).strip():
        return None
    cleaned = str(raw_phone).strip()
    digits = re.sub(r"[^0-9]", "", cleaned)
    if len(digits) < 7:
        raise SimCallerWebhookError(422, "customer_phone must contain a valid phone number")
    if cleaned.startswith("+"):
        return f"+{digits}"[:20]
    if len(digits) == 10:
        return f"+91{digits}"
    if len(digits) == 11 and digits.startswith("0"):
        return f"+91{digits[1:]}"
    return f"+{digits}"[:20]


def parse_iso_datetime(value: Optional[str]) -> Optional[datetime]:
    """Parse ISO-8601 timestamps into UTC-aware datetime objects."""
    if not value or not str(value).strip():
        return None
    raw = str(value).strip()
    if raw.endswith("Z"):
        raw = raw[:-1] + "+00:00"
    try:
        parsed = datetime.fromisoformat(raw)
    except ValueError as exc:
        raise SimCallerWebhookError(422, f"Invalid ISO datetime value '{value}'") from exc
    if parsed.tzinfo is None:
        parsed = parsed.replace(tzinfo=timezone.utc)
    return parsed.astimezone(timezone.utc)


def build_sim_event_key(event_id: str) -> str:
    """Build a bounded idempotency key for DakiniWebhookEvent.event_key (max 255 chars)."""
    candidate = f"sim-caller:{event_id.strip()}"
    if len(candidate) <= 255:
        return candidate
    digest = hashlib.sha256(event_id.strip().encode("utf-8")).hexdigest()
    return f"sim-caller:sha256:{digest}"


def build_sim_location_key(call_id: str) -> str:
    """Build a bounded location key to correlate repeated events for the same call_id."""
    candidate = f"sim:{call_id.strip()}"
    if len(candidate) <= 150:
        return candidate
    digest = hashlib.sha256(call_id.strip().encode("utf-8")).hexdigest()
    return f"sim:sha256:{digest}"[:150]


def _parse_optional_uuid(raw_value: Optional[str]) -> Optional[uuid.UUID]:
    if not raw_value or not str(raw_value).strip():
        return None
    try:
        return uuid.UUID(str(raw_value).strip())
    except (ValueError, TypeError):
        return None


def _derive_call_status(event_name: str, outcome: Optional[str]) -> str:
    if event_name == "call.missed":
        return "missed"
    normalized_outcome = (outcome or "").strip().lower()
    if normalized_outcome in MISSED_OUTCOMES:
        return "missed"
    return "completed"


def _format_sim_caller_label(sim_slot: Optional[int | str], carrier_name: Optional[str]) -> str:
    parts: list[str] = []
    if sim_slot is not None and str(sim_slot).strip() != "":
        slot_str = str(sim_slot).strip()
        parts.append(slot_str if slot_str.lower().startswith("sim") else f"SIM {slot_str}")
    if carrier_name and carrier_name.strip():
        parts.append(carrier_name.strip())
    if not parts:
        return "SIM Caller"
    if len(parts) == 2:
        return f"{parts[0]} ({parts[1]})"
    return parts[0]


async def resolve_sim_employee(
    session: AsyncSession,
    org_uuid: uuid.UUID,
    employee_id: Optional[str],
    employee_email: Optional[str],
) -> tuple[Optional[User], str]:
    """Match employee by UUID or email strictly within org_uuid."""
    emp_uuid = _parse_optional_uuid(employee_id)
    if emp_uuid is not None:
        user_by_id = await session.scalar(
            select(User).where(User.id == emp_uuid, User.deleted_at.is_(None))
        )
        if user_by_id is not None:
            if user_by_id.organization_id != org_uuid:
                raise SimCallerWebhookError(
                    403, "Employee ID belongs to a different organisation"
                )
            return user_by_id, "matched_by_id"

    clean_email = employee_email.strip().lower() if employee_email and employee_email.strip() else None
    if clean_email:
        user_by_email = await session.scalar(
            select(User).where(
                func.lower(User.email) == clean_email,
                User.deleted_at.is_(None),
            )
        )
        if user_by_email is not None:
            if user_by_email.organization_id != org_uuid:
                raise SimCallerWebhookError(
                    403, "Employee email belongs to a different organisation"
                )
            return user_by_email, "matched_by_email"

    if emp_uuid is not None or clean_email or (employee_id and employee_id.strip()):
        return None, "unmapped"
    return None, "not_provided"


async def resolve_or_create_sim_customer(
    session: AsyncSession,
    org_uuid: uuid.UUID,
    *,
    normalized_phone: Optional[str],
    customer_name: Optional[str],
    external_crm_id: Optional[str],
    assigned_user_id: Optional[uuid.UUID],
) -> CustomerResolution:
    """Correlate an existing Lead/Contact by ID or phone, or create a new Lead."""
    lead_repo = LeadRepository(session)
    contact_repo = ContactRepository(session)
    matched_lead: Optional[Lead] = None
    matched_contact: Optional[Contact] = None

    ext_uuid = _parse_optional_uuid(external_crm_id)
    if ext_uuid is not None:
        matched_lead = await session.scalar(
            select(Lead).where(
                Lead.id == ext_uuid,
                Lead.organization_id == org_uuid,
                Lead.deleted_at.is_(None),
            )
        )
        if matched_lead is None:
            matched_contact = await session.scalar(
                select(Contact).where(
                    Contact.id == ext_uuid,
                    Contact.organization_id == org_uuid,
                    Contact.deleted_at.is_(None),
                )
            )

    if matched_lead is None and normalized_phone:
        leads = await lead_repo.list_by_phone(normalized_phone, org_uuid)
        if leads:
            active_leads = [item for item in leads if str(item.status or "").lower() != "converted"]
            matched_lead = active_leads[0] if active_leads else leads[0]

    if matched_contact is None and normalized_phone:
        matched_contact = await contact_repo.get_by_normalized_phone(org_uuid, normalized_phone)

    if matched_lead is not None or matched_contact is not None:
        display_name = (
            (matched_contact.full_name if matched_contact else None)
            or (matched_lead.name if matched_lead else None)
            or (customer_name.strip() if customer_name and customer_name.strip() else None)
            or normalized_phone
        )
        return CustomerResolution(
            lead_id=matched_lead.id if matched_lead else None,
            contact_id=matched_contact.id if matched_contact else None,
            account_id=matched_contact.account_id if matched_contact else None,
            display_name=display_name,
            lead_created=False,
        )

    if not normalized_phone:
        raise SimCallerWebhookError(
            422, "customer_phone or a matching external_crm_id is required to associate the call"
        )

    clean_name = (
        customer_name.strip()[:100]
        if customer_name and customer_name.strip()
        else normalized_phone[:100]
    )
    new_lead = Lead(
        id=uuid.uuid4(),
        organization_id=org_uuid,
        name=clean_name,
        phone=normalized_phone[:20],
        source="SIM Caller",
        status="New",
        score=0,
        assigned_to=assigned_user_id,
    )
    session.add(new_lead)
    await session.flush()

    return CustomerResolution(
        lead_id=new_lead.id,
        display_name=new_lead.name,
        lead_created=True,
    )


async def process_sim_caller_event(
    session: AsyncSession,
    payload: SimCallerWebhookPayload,
    raw_payload: dict[str, Any],
    *,
    resolved_organization_id: Optional[uuid.UUID] = None,
    mapping_source: str = "direct_org",
    integration_row: Optional[OrganisationIntegration] = None,
) -> dict[str, Any]:
    """Validate, deduplicate, match entities, and upsert a call Activity."""
    org_uuid = resolved_organization_id or _parse_optional_uuid(payload.organisation_id)
    if org_uuid is None:
        raise SimCallerWebhookError(422, "organisation_id must be a valid UUID")

    org = await session.get(Organization, org_uuid)
    if org is None:
        raise SimCallerWebhookError(404, f"Organisation '{payload.organisation_id}' was not found")

    event_key = build_sim_event_key(payload.event_id)
    existing_event = await session.scalar(
        select(DakiniWebhookEvent).where(
            DakiniWebhookEvent.organization_id == org_uuid,
            DakiniWebhookEvent.event_key == event_key,
        )
    )
    if existing_event is not None and existing_event.processing_status == "processed":
        return {
            "status": "duplicate",
            "duplicate": True,
            "event": payload.event,
            "event_id": payload.event_id,
            "event_key": event_key,
            "call_id": payload.call_id,
            "organization_id": str(org_uuid),
        }

    normalized_phone = normalize_sim_phone(payload.customer_phone)
    started_dt = parse_iso_datetime(payload.started_at)
    ended_dt = parse_iso_datetime(payload.ended_at)
    webhook_dt = parse_iso_datetime(payload.timestamp) or datetime.now(timezone.utc)

    matched_employee, employee_match_status = await resolve_sim_employee(
        session,
        org_uuid,
        payload.employee_id,
        payload.employee_email,
    )

    customer = await resolve_or_create_sim_customer(
        session,
        org_uuid,
        normalized_phone=normalized_phone,
        customer_name=payload.customer_name,
        external_crm_id=payload.external_crm_id,
        assigned_user_id=matched_employee.id if matched_employee else None,
    )

    location_key = build_sim_location_key(payload.call_id)
    existing_activity = await session.scalar(
        select(Activity)
        .where(
            Activity.organization_id == org_uuid,
            Activity.type == "call",
            Activity.location == location_key,
        )
        .order_by(Activity.created_at.desc())
    )

    prior_meta: dict[str, Any] = {}
    if existing_activity and existing_activity.description:
        try:
            parsed = json.loads(existing_activity.description)
            if isinstance(parsed, dict):
                prior_meta = parsed
        except Exception:
            prior_meta = {}

    call_status = _derive_call_status(payload.event, payload.outcome)
    if payload.duration_seconds is not None:
        duration_seconds = max(0, int(round(payload.duration_seconds)))
    elif call_status != "missed" and started_dt and ended_dt and ended_dt >= started_dt:
        duration_seconds = int(round((ended_dt - started_dt).total_seconds()))
    else:
        duration_seconds = 0

    direction = (payload.direction or prior_meta.get("direction") or "outbound").strip().lower()
    outcome = (
        payload.outcome.strip()
        if payload.outcome and payload.outcome.strip()
        else ("missed" if call_status == "missed" else "completed")
    )
    caller_label = _format_sim_caller_label(payload.sim_slot, payload.carrier_name)
    contact_name = customer.display_name or normalized_phone or "SIM Contact"
    event_ids = list(prior_meta.get("event_ids") or [])
    if payload.event_id not in event_ids:
        event_ids.append(payload.event_id)

    merged_meta = {
        **prior_meta,
        "source": "sim_caller",
        "provider": "dakini_sim_apk",
        "mode": "SIM_CALL",
        "external_organisation_id": payload.organisation_id,
        "organisation_mapping_source": mapping_source,
        "call_id": payload.call_id,
        "call_uuid": payload.call_id,
        "event": payload.event,
        "event_id": payload.event_id,
        "event_ids": event_ids,
        "direction": direction,
        "outcome": outcome,
        "duration_seconds": duration_seconds,
        "sim_slot": payload.sim_slot if payload.sim_slot is not None else prior_meta.get("sim_slot"),
        "carrier_name": payload.carrier_name or prior_meta.get("carrier_name"),
        "customer_phone": normalized_phone or prior_meta.get("customer_phone"),
        "raw_customer_phone": payload.customer_phone or prior_meta.get("raw_customer_phone"),
        "customer_name": contact_name,
        "external_crm_id": payload.external_crm_id or prior_meta.get("external_crm_id"),
        "to_number": normalized_phone or prior_meta.get("to_number"),
        "from_did": caller_label,
        "from_number": caller_label,
        "contact_name": contact_name,
        "carrier_status": payload.carrier_name or outcome,
        "employee_id": payload.employee_id or prior_meta.get("employee_id"),
        "employee_email": payload.employee_email or prior_meta.get("employee_email"),
        "employee_user_id": str(matched_employee.id) if matched_employee else prior_meta.get("employee_user_id"),
        "employee_name": matched_employee.name if matched_employee else prior_meta.get("employee_name"),
        "employee_match_status": employee_match_status,
        "started_at": (started_dt.isoformat() if started_dt else prior_meta.get("started_at")) or webhook_dt.isoformat(),
        "ended_at": ended_dt.isoformat() if ended_dt else prior_meta.get("ended_at"),
        "webhook_timestamp": webhook_dt.isoformat(),
    }

    subject_dir = direction.capitalize()
    subject_text = f"SIM {subject_dir} Call - {contact_name}"[:150]

    if existing_activity is not None:
        action = "updated"
        activity = existing_activity
        if customer.lead_id is not None:
            activity.lead_id = customer.lead_id
        if customer.contact_id is not None:
            activity.contact_id = customer.contact_id
        if customer.account_id is not None:
            activity.account_id = customer.account_id
        if matched_employee is not None:
            activity.user_id = matched_employee.id
        activity.subject = subject_text
        activity.status = call_status[:20]
        if started_dt is not None:
            activity.start_at = started_dt
        elif activity.start_at is None:
            activity.start_at = webhook_dt
        if ended_dt is not None:
            activity.end_at = ended_dt
        activity.duration_seconds = duration_seconds
        activity.description = json.dumps(merged_meta)
    else:
        action = "created"
        activity = Activity(
            id=uuid.uuid4(),
            organization_id=org_uuid,
            lead_id=customer.lead_id,
            contact_id=customer.contact_id,
            account_id=customer.account_id,
            user_id=matched_employee.id if matched_employee else None,
            type="call",
            subject=subject_text,
            description=json.dumps(merged_meta),
            start_at=started_dt or webhook_dt,
            end_at=ended_dt,
            duration_seconds=duration_seconds,
            timezone="UTC",
            location=location_key,
            status=call_status[:20],
            priority="medium",
        )
        session.add(activity)
        await session.flush()

    now = datetime.now(timezone.utc)
    if existing_event is None:
        session.add(
            DakiniWebhookEvent(
                organization_id=org_uuid,
                dakini_call_id=payload.call_id[:120],
                dakini_run_id=None,
                event_key=event_key,
                event_type=payload.event[:100],
                payload=raw_payload,
                processing_status="processed",
                retry_count=0,
                processed_at=now,
            )
        )
    else:
        existing_event.dakini_call_id = payload.call_id[:120]
        existing_event.event_type = payload.event[:100]
        existing_event.payload = raw_payload
        existing_event.processing_status = "processed"
        existing_event.error_message = None
        existing_event.processed_at = now

    if integration_row is not None:
        integration_row.last_event_at = now

    await session.commit()

    return {
        "status": "processed",
        "action": action,
        "duplicate": False,
        "event": payload.event,
        "event_id": payload.event_id,
        "event_key": event_key,
        "call_id": payload.call_id,
        "organization_id": str(org_uuid),
        "activity_id": str(activity.id),
        "lead_id": str(activity.lead_id) if activity.lead_id else None,
        "lead_created": customer.lead_created,
        "contact_id": str(activity.contact_id) if activity.contact_id else None,
        "employee_user_id": str(activity.user_id) if activity.user_id else None,
        "employee_match_status": employee_match_status,
        "call_status": activity.status,
        "duration_seconds": activity.duration_seconds,
    }
