"""Inbound Dakini post-call analytics callback receiver (Layer 3)."""

import hashlib
import hmac
import json
import logging
from datetime import datetime, timedelta, timezone
from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Request
from sqlalchemy import or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from backend.app.application.context import RequestContext
from backend.app.application.services.dakini_calling_service import ACTIVE_CALL_STATUSES, DakiniCallingService
from backend.app.core.config import settings
from backend.app.data.models.dakini_calling import DakiniAgentIntegration, DakiniBatch, DakiniCall, DakiniWebhookEvent
from backend.app.data.models.lead import Lead
from backend.app.data.session import get_db_session

logger = logging.getLogger("backend.dakini_webhook")
router = APIRouter(prefix="/v1/dakini-calling", tags=["Dakini AI Calling Webhook"])


def _valid_shared_secret(request: Request) -> bool:
    expected = (settings.DAKINI_WEBHOOK_SECRET or "").strip()
    if not expected:
        return False
    header_name = (settings.DAKINI_WEBHOOK_SECRET_HEADER or "X-Dakini-Webhook-Secret").strip()
    supplied = request.headers.get(header_name, "")
    if not supplied:
        authorization = request.headers.get("authorization", "")
        if authorization.lower().startswith("bearer "):
            supplied = authorization[7:].strip()
    # Layer 3 is private: it accepts only the Gateway-to-backend secret header
    # (or an internal Bearer credential), never the public URL query token.
    return bool(supplied) and hmac.compare_digest(supplied, expected)


def _merged_provider_payload(payload: dict[str, Any]) -> dict[str, Any]:
    """Flatten common callback envelopes while retaining outer metadata."""
    merged: dict[str, Any] = dict(payload)
    current: dict[str, Any] = payload
    for _ in range(5):
        nested = None
        for key in ("data", "payload", "result", "event"):
            candidate = current.get(key)
            if isinstance(candidate, dict) and candidate:
                nested = candidate
                break
        if nested is None:
            break
        merged = {**merged, **nested}
        current = nested
    return merged


def _first_value(*values: Any) -> Any:
    for value in values:
        if value is not None and str(value).strip():
            return value
    return None


def _phone_digits(value: Any) -> str:
    return "".join(character for character in str(value or "") if character.isdigit())


def _phone_matches(stored: Any, received: Any) -> bool:
    left, right = _phone_digits(stored), _phone_digits(received)
    if not left or not right:
        return False
    if left == right:
        return True
    # Callback payloads sometimes omit +country code. Only allow suffix matching
    # when one side is exactly a 10-digit national number; ambiguous matches 409.
    if len(left) == 10 and len(right) > 10:
        return right.endswith(left)
    if len(right) == 10 and len(left) > 10:
        return left.endswith(right)
    return False


def _extract_recipient_candidates(data: dict[str, Any]) -> list[str]:
    """Collect possible *called-party* numbers from known Dakini payload envelopes.

    Do not include from_number / telephony_number: those identify the CRM caller,
    not the lead. Keeping candidates lets correlation test each documented or
    commonly-used recipient alias instead of trusting a generic phone_number
    field when a more specific to_number is also present.
    """
    telephony = data.get("telephony_data") if isinstance(data.get("telephony_data"), dict) else {}
    metadata = data.get("metadata") if isinstance(data.get("metadata"), dict) else {}
    metadata_body = metadata.get("body") if isinstance(metadata.get("body"), dict) else {}
    containers = [telephony, data, metadata_body]
    for key in ("customer_values", "user_data", "customer", "contact", "lead", "recipient"):
        value = data.get(key)
        if isinstance(value, dict):
            containers.append(value)
    keys = (
        "to_number", "recipient_phone_number", "receiver_phone_number",
        "called_number", "destination_number", "dialed_number",
        "reciver_phone_number", "customer_phone_number", "customer_number",
        "contact_number", "phone_number", "phone",
    )
    values: list[str] = []
    seen: set[str] = set()
    for container in containers:
        for key in keys:
            value = container.get(key)
            if value is None or not str(value).strip():
                continue
            normalized = _phone_digits(value)
            # Ignore short extension-like values and identifiers that only
            # happen to contain digits.
            if len(normalized) < 10 or normalized in seen:
                continue
            seen.add(normalized)
            values.append(str(value).strip())
    return values


def _extract_recipient(data: dict[str, Any]) -> Any:
    candidates = _extract_recipient_candidates(data)
    return candidates[0] if candidates else None


def _event_key(payload: dict[str, Any], data: dict[str, Any]) -> str:
    """Build a stable idempotency key that permits later enriched callback retries.

    Dakini may retry the same run/status with additional transcript or cost fields.
    Hashing only run_id + status would incorrectly discard that enriched retry.
    Volatile receipt timestamps/envelope metadata are deliberately excluded.
    """
    provider_event_id = (
        data.get("event_id") or data.get("webhook_event_id") or data.get("eventId")
        or payload.get("event_id") or payload.get("webhook_event_id")
    )
    provider_id = provider_event_id or next((
        str(data.get(key)).strip()
        for key in ("run_id", "id", "call_id", "call_sid", "conversation_id")
        if data.get(key) is not None and str(data.get(key)).strip()
    ), None)
    telephony = data.get("telephony_data") if isinstance(data.get("telephony_data"), dict) else {}
    event_type = str(
        data.get("event_type") or data.get("type") or data.get("status")
        or telephony.get("status") or "call.webhook"
    ).strip().lower()
    semantic_fields = (
        "agent_id", "auth_id", "status", "call_status", "state", "hangup_detail",
        "ended_by_assistant", "conversation_time", "duration", "summary", "lead_quality",
        "lead_quality_score", "transcript", "transcript_text", "recording_url", "total_cost",
        "cost_breakdown", "telephony_data", "call_outcome", "call_id", "call_sid",
        "conversation_id", "run_id", "id", "to_number", "recipient_phone_number",
        "receiver_phone_number", "phone_number", "reciver_phone_number", "customer_number",
        "called_number", "initiated_at", "completed_at",
    )
    semantic_payload = {key: data[key] for key in semantic_fields if key in data}
    canonical = json.dumps(
        semantic_payload, sort_keys=True, separators=(",", ":"),
        ensure_ascii=False, default=str,
    )
    content_digest = hashlib.sha256(canonical.encode("utf-8")).hexdigest()[:24]
    identity = str(provider_id or "no-provider-id")
    stable = f"{identity}|{event_type}|{content_digest}"
    return f"provider:{hashlib.sha256(stable.encode('utf-8')).hexdigest()}"


def _provider_ids(data: dict[str, Any]) -> tuple[set[str], set[str]]:
    """Return true call IDs separately from Dakini run IDs.

    Dakini's documented post-call sample uses both `id` and `run_id` for the
    same `run_...` identifier. Never persist that generic `id` as a call ID.
    """
    call_ids = {
        str(data[key]).strip()
        for key in ("call_id", "call_sid", "conversation_id")
        if data.get(key) is not None and str(data.get(key)).strip()
    }
    run_ids = {
        str(data[key]).strip()
        for key in ("run_id", "id")
        if data.get(key) is not None and str(data.get(key)).strip()
    }
    return call_ids, run_ids


def _phone_key(value: Any) -> str:
    return "".join(character for character in str(value or "") if character.isdigit())


def _is_recent(value: datetime | None, cutoff: datetime) -> bool:
    """Compare timestamps safely for both PostgreSQL and SQLite test sessions."""
    if value is None:
        return False
    if value.tzinfo is None:
        value = value.replace(tzinfo=timezone.utc)
    return value >= cutoff


@router.post("/webhook", summary="Receive inbound Dakini post-call analytics callback")
async def receive_dakini_call_webhook(
    request: Request,
    session: AsyncSession = Depends(get_db_session),
) -> dict[str, Any]:
    """Authenticate, tenant-safely correlate, deduplicate and persist a Dakini callback."""
    if not (settings.DAKINI_WEBHOOK_SECRET or "").strip():
        raise HTTPException(status_code=503, detail="Dakini webhook receiver is not configured")
    if not _valid_shared_secret(request):
        raise HTTPException(status_code=401, detail="Invalid Dakini webhook credentials")

    # Per-agent callback token: Gateway forwards this after public-ingress validation.
    # Only a SHA-256 hash is stored in the CRM database.
    integration = None
    callback_token = (request.headers.get("X-Dakini-Webhook-Token") or "").strip()
    if callback_token:
        token_hash = hashlib.sha256(callback_token.encode()).hexdigest()
        integration = await session.scalar(select(DakiniAgentIntegration).where(
            DakiniAgentIntegration.callback_token_hash == token_hash,
        ))
        if integration is None:
            raise HTTPException(status_code=401, detail="Invalid Dakini agent callback token")

    try:
        payload = await request.json()
    except Exception as exc:
        raise HTTPException(status_code=400, detail="Webhook body must be valid JSON") from exc
    if not isinstance(payload, dict):
        raise HTTPException(status_code=422, detail="Webhook payload must be a JSON object")

    data = _merged_provider_payload(payload)
    # Correlate to a tenant-owned CRM call before checking deduplication. The
    # event key is scoped by organization below, avoiding a global event-key
    # lookup that could collide across tenants.
    event_key = _event_key(payload, data)
    call_ids, run_ids = _provider_ids(data)
    all_ids = call_ids | run_ids
    agent_id = str(data.get("agent_id") or "").strip()
    if integration is not None and agent_id != integration.provider_agent_id:
        raise HTTPException(status_code=403, detail="Callback token does not belong to this Dakini Agent ID")
    recipient_candidates = _extract_recipient_candidates(data)
    if not agent_id:
        # A callback without an ID or recipient can still be correlated below
        # only when the authenticated agent integration has exactly one recent
        # unresolved call. Require agent_id even for that guarded fallback.
        raise HTTPException(status_code=422, detail="Webhook must include agent_id")

    # Resolve the CRM call first. organization_id/auth_id from Dakini are never trusted.
    identifier_filters = []
    if call_ids:
        identifier_filters.append(DakiniCall.dakini_call_id.in_(call_ids))
    if run_ids:
        identifier_filters.append(DakiniCall.dakini_run_id.in_(run_ids))
    if identifier_filters:
        result = await session.execute(
            select(DakiniCall)
            .where(DakiniCall.agent_id == agent_id, or_(*identifier_filters))
            .where(DakiniCall.agent_integration_id == integration.id if integration is not None else True)
            .with_for_update()
        )
        matches = list(result.scalars().all())
    else:
        matches = []

    if not matches:
        # If a supplied ID exists but belongs to another Agent, reject rather than
        # allowing phone fallback to bypass an Agent mismatch.
        any_id_filters = []
        if call_ids:
            any_id_filters.append(DakiniCall.dakini_call_id.in_(call_ids))
        if run_ids:
            any_id_filters.append(DakiniCall.dakini_run_id.in_(run_ids))
        if any_id_filters:
            existing_id = await session.scalar(
                select(DakiniCall.id).where(or_(*any_id_filters)).limit(1)
            )
            if existing_id is not None:
                raise HTTPException(status_code=403, detail="Webhook agent_id does not match the CRM call")

        # The initial inbound webhook acknowledgement may not contain a provider
        # call/run ID. Match Agent + recipient against unresolved active CRM calls.
        recent_callback_cutoff = datetime.now(timezone.utc) - timedelta(hours=24)
        terminal_callback_statuses = (
            "completed", "complete", "finished", "failed", "busy", "no_answer",
            "no-answer", "cancelled", "canceled", "stopped", "not_interested",
            "reschedule", "rescheduled", "initiated", "scheduled", "ringing", "dialing", "connecting", "in_progress",
        )
        pending_query = select(DakiniCall).where(
            DakiniCall.agent_id == agent_id,
            (DakiniCall.agent_integration_id == integration.id if integration is not None else True),
            (DakiniCall.organization_id == integration.organization_id if integration is not None else True),
            or_(
                (DakiniCall.webhook_received_at.is_(None) & DakiniCall.status.in_(tuple(ACTIVE_CALL_STATUSES))),
                ((DakiniCall.webhook_received_at >= recent_callback_cutoff) & DakiniCall.status.in_(terminal_callback_statuses)),
                (
                    DakiniCall.webhook_received_at.is_(None)
                    & (DakiniCall.status == "failed")
                    & DakiniCall.error_message.like("No Dakini outbound acknowledgement was persisted%")
                    & (DakiniCall.updated_at >= recent_callback_cutoff)
                ),
            ),
        )
        pending_result = await session.execute(pending_query.with_for_update())
        pending_candidates = list(pending_result.scalars().all())
        if recipient_candidates:
            pending_matches = [
                candidate for candidate in pending_candidates
                if any(_phone_matches(candidate.phone_number, candidate_phone) for candidate_phone in recipient_candidates)
            ]
            if len(pending_matches) > 1:
                logger.error(
                    "Dakini callback ambiguous on Agent + recipient; agent_id=%s integration_id=%s candidate_count=%s",
                    agent_id, str(integration.id) if integration is not None else "legacy", len(pending_matches),
                )
                raise HTTPException(status_code=409, detail="Multiple pending CRM calls match this Agent and recipient phone")
            if len(pending_matches) == 1:
                matches = pending_matches
        elif integration is not None:
            # Some Dakini callback variants provide a run/call ID but omit the
            # called-party number. If that ID was not part of the initial trigger
            # acknowledgement, use a time-bounded, integration-scoped fallback
            # only when there is exactly one unresolved active attempt. This is
            # deliberately NOT enabled for the legacy deployment-wide token.
            unique_active = [
                candidate for candidate in pending_candidates
                if candidate.webhook_received_at is None
                and _is_recent(candidate.created_at, recent_callback_cutoff)
                and str(candidate.status or "").strip().lower() in ACTIVE_CALL_STATUSES
            ]
            if len(unique_active) == 1:
                matches = unique_active
                logger.info(
                    "Dakini callback correlated by unique active attempt; agent_id=%s integration_id=%s call_row_id=%s",
                    agent_id, str(integration.id), str(unique_active[0].id),
                )
            elif len(unique_active) > 1:
                logger.warning(
                    "Dakini callback missing recipient and multiple active attempts exist; agent_id=%s integration_id=%s candidate_count=%s",
                    agent_id, str(integration.id), len(unique_active),
                )
                raise HTTPException(
                    status_code=409,
                    detail="Callback has no matching recipient and multiple active calls exist for this Dakini agent; refusing an unsafe match",
                )

    if not matches:
        logger.warning(
            "Dakini callback correlation failed; agent_id=%s integration_id=%s provider_ids_present=%s recipient_fields_present=%s eligible_candidate_count=%s",
            agent_id,
            str(integration.id) if integration is not None else "legacy",
            bool(all_ids),
            bool(recipient_candidates),
            len(pending_candidates) if "pending_candidates" in locals() else 0,
        )
        raise HTTPException(status_code=404, detail="No CRM call matches this Dakini callback. Check provider IDs and called-party fields in the callback payload.")
    if len(matches) > 1:
        logger.error("Ambiguous Dakini call/run ID received; refusing cross-tenant update")
        raise HTTPException(status_code=409, detail="Dakini call/run ID is ambiguous across CRM tenants")

    call = matches[0]
    # Save the matched tenant UUID before error handlers can roll back/expire ORM state.
    matched_organization_id = call.organization_id
    # Tenant is derived exclusively from the matched, tenant-owned CRM call.
    event = await session.scalar(
        select(DakiniWebhookEvent).where(
            DakiniWebhookEvent.organization_id == call.organization_id,
            DakiniWebhookEvent.event_key == event_key,
        ).with_for_update()
    )
    if event and event.processing_status == "processed":
        return {
            "status": "duplicate",
            "event_key": event.event_key,
            "call_id": call.dakini_call_id or call.dakini_run_id,
            "call_status": call.status,
            "webhook_received_at": call.webhook_received_at.isoformat() if call.webhook_received_at else None,
        }

    if event is None:
        event = DakiniWebhookEvent(
            organization_id=call.organization_id,
            dakini_call_id=(str(_first_value(data.get("call_id"), data.get("call_sid"), data.get("conversation_id")) or "").strip()[:120] or None),
            dakini_run_id=(str(_first_value(data.get("run_id"), data.get("id")) or "").strip()[:120] or None),
            event_key=event_key,
            event_type=str(data.get("event_type") or data.get("type") or data.get("status") or "call.webhook")[:100],
            payload=payload,
            processing_status="pending",
            retry_count=0,
        )
        session.add(event)
    else:
        event.retry_count = int(event.retry_count or 0) + 1
        event.processing_status = "pending"
        event.error_message = None
        event.payload = payload

    provider_call_id = _first_value(data.get("call_id"), data.get("call_sid"), data.get("conversation_id"))
    provider_run_id = _first_value(data.get("run_id"), data.get("id"))
    if provider_call_id:
        call.dakini_call_id = str(provider_call_id).strip()[:120]
    if provider_run_id:
        call.dakini_run_id = str(provider_run_id).strip()[:120]
    provider_batch_id = _first_value(data.get("batch_id"), data.get("dakini_batch_id"))
    # Keep CRM's own batch ID intact. Provider batch IDs belong to the response
    # metadata and must not re-key the CRM batch aggregate.
    callback_raw = {**payload, **data, "_provider_payload": payload}
    if provider_batch_id:
        callback_raw["_dakini_provider_batch_id"] = str(provider_batch_id).strip()[:120]
    await session.flush()

    context = RequestContext(
        user_id=str(call.created_by or call.organization_id),
        tenant_id=str(call.organization_id),
        role="owner",
        correlation_id=getattr(request.state, "correlation_id", "dakini_webhook"),
    )
    service = DakiniCallingService(session, context)
    try:
        await service._persist_call_log(call, data, callback_raw)
        raw_quality_score = data.get("lead_quality_score")
        try:
            quality_score = float(raw_quality_score)
            if 0 <= quality_score <= 10:
                lead = await session.scalar(
                    select(Lead).where(
                        Lead.id == call.lead_id,
                        Lead.organization_id == call.organization_id,
                        Lead.deleted_at.is_(None),
                    )
                )
                if lead is not None:
                    lead.score = max(0, min(100, round(quality_score * 10)))
        except (TypeError, ValueError):
            pass

        if call.dakini_batch_id:
            batch_result = await session.execute(
                select(DakiniCall.status).where(
                    DakiniCall.organization_id == call.organization_id,
                    DakiniCall.dakini_batch_id == call.dakini_batch_id,
                )
            )
            statuses = [str(row[0] or "").lower() for row in batch_result.all()]
            terminal = {"completed", "complete", "finished", "failed", "busy", "no_answer", "no-answer", "cancelled", "canceled", "stopped", "not_interested", "reschedule", "rescheduled"}
            if statuses and all(status in terminal for status in statuses):
                batch = await session.scalar(
                    select(DakiniBatch).where(
                        DakiniBatch.organization_id == call.organization_id,
                        DakiniBatch.dakini_batch_id == call.dakini_batch_id,
                    )
                )
                if batch:
                    if all(status in {"reschedule", "rescheduled"} for status in statuses):
                        batch.status = "rescheduled"
                    elif all(status in {"failed", "busy", "no_answer", "no-answer", "cancelled", "canceled"} for status in statuses):
                        batch.status = "failed"
                    else:
                        batch.status = "completed"

        event.processing_status = "processed"
        event.processed_at = datetime.now(timezone.utc)
        event.error_message = None
        await session.commit()
    except Exception as exc:
        # Preserve a failed receipt so a provider retry can safely reprocess it.
        await session.rollback()
        logger.error(
            "Inbound Dakini callback processing failed; event_key=%s; error_type=%s",
            event_key,
            type(exc).__name__,
        )
        try:
            failed_event = await session.scalar(
                select(DakiniWebhookEvent).where(
                    DakiniWebhookEvent.organization_id == matched_organization_id,
                    DakiniWebhookEvent.event_key == event_key,
                )
            )
            if failed_event is None:
                failed_event = DakiniWebhookEvent(
                    organization_id=matched_organization_id,
                    dakini_call_id=(str(_first_value(data.get("call_id"), data.get("call_sid"), data.get("conversation_id")) or "").strip()[:120] or None),
                    dakini_run_id=(str(_first_value(data.get("run_id"), data.get("id")) or "").strip()[:120] or None),
                    event_key=event_key,
                    event_type=str(data.get("event_type") or data.get("type") or data.get("status") or "call.webhook")[:100],
                    payload=payload,
                    processing_status="failed",
                    retry_count=0,
                    error_message=f"Processing failed ({type(exc).__name__})",
                )
                session.add(failed_event)
            else:
                failed_event.processing_status = "failed"
                failed_event.retry_count = int(failed_event.retry_count or 0) + 1
                failed_event.error_message = f"Processing failed ({type(exc).__name__})"
            await session.commit()
        except Exception:
            await session.rollback()
            logger.error("Could not persist Dakini webhook failure receipt; event_key=%s", event_key)
        raise HTTPException(status_code=500, detail="Dakini webhook was received but CRM processing failed") from exc

    return {
        "status": "processed",
        "event_key": event_key,
        "call_id": call.dakini_call_id or call.dakini_run_id,
        "run_id": call.dakini_run_id,
        "lead_id": str(call.lead_id),
        "agent_id": call.agent_id,
        "call_status": call.status,
        "provider_confirmed": True,
        "webhook_received_at": call.webhook_received_at.isoformat() if call.webhook_received_at else None,
        "transcript_saved": bool(call.transcript_id),
        "recording_saved": bool(call.recording_url),
    }
