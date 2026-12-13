import csv
import io
import logging
import json
import re
import uuid
from datetime import datetime, timedelta, timezone
import hashlib
from typing import Any

import httpx
from fastapi import HTTPException
from sqlalchemy import select, or_, func, cast, String
from sqlalchemy.ext.asyncio import AsyncSession

from backend.app.core.config import settings
from backend.app.core.realtime import broadcast_tenant_mutation
from backend.app.core.secrets import CredentialEncryptionError, decrypt_dakini_url
from backend.app.application.context import RequestContext
from backend.app.application.services.credential_service import (
    CredentialRevokedError,
    CredentialService,
)
from backend.app.application.services.dakini_webhook_url import validate_dakini_inbound_webhook_url
from backend.app.data.models.dakini_calling import DakiniAgentIntegration, DakiniBatch, DakiniCall
from backend.app.data.models.lead import Lead
from backend.app.data.models.activity import Activity, CallTranscript, CallAnalysis
from backend.app.data.repositories.team_repository import TeamRepository

logger = logging.getLogger("backend.dakini_calling")

# Only provider headers useful for support/debugging are retained. In
# particular, never log Set-Cookie, Authorization, or arbitrary response
# headers because providers may return credentials in them.
_DAKINI_DIAGNOSTIC_HEADERS = (
    "x-request-id",
    "x-correlation-id",
    "x-dakini-request-id",
    "request-id",
    "traceparent",
    "cf-ray",
    "date",
    "content-type",
)
_SENSITIVE_DIAGNOSTIC_KEY = re.compile(
    r"(?:secret|token|authorization|password|credential|api[_-]?key|signature|"
    r"auth[_-]?id|webhook[_-]?url|phone|telephony)",
    re.IGNORECASE,
)
_PHONE_IN_TEXT = re.compile(r"(?<!\w)\+?\d[\d\s().-]{7,}\d(?!\w)")
_URL_IN_TEXT = re.compile(r"https?://\S+", re.IGNORECASE)
_BEARER_IN_TEXT = re.compile(r"(?i)\bBearer\s+[A-Za-z0-9._~+/=-]+")
_LONG_TOKEN_IN_TEXT = re.compile(r"\b[A-Za-z0-9_-]{32,}\b")
_UUID_IN_TEXT = re.compile(
    r"\b[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-8][0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}\b"
)


def _safe_diagnostic_text(value: str, *, limit: int = 600) -> str:
    """Redact common secrets, URLs and phone numbers from provider text."""
    preserved_uuids: list[str] = []

    def preserve_uuid(match: re.Match[str]) -> str:
        preserved_uuids.append(match.group(0))
        return f"__SAFE_UUID_{len(preserved_uuids) - 1}__"

    value = _UUID_IN_TEXT.sub(preserve_uuid, value)
    value = _BEARER_IN_TEXT.sub("Bearer [REDACTED]", value)
    value = _URL_IN_TEXT.sub("[REDACTED_URL]", value)
    value = _PHONE_IN_TEXT.sub("[REDACTED_PHONE]", value)
    value = _LONG_TOKEN_IN_TEXT.sub("[REDACTED_TOKEN]", value)
    for index, original_uuid in enumerate(preserved_uuids):
        value = value.replace(f"__SAFE_UUID_{index}__", original_uuid)
    value = re.sub(r"\s+", " ", value)
    return value[:limit]


def _sanitize_diagnostic_value(value: Any, *, key: str = "", depth: int = 0) -> Any:
    """Bound and sanitize JSON diagnostics before they reach logs/API errors."""
    if _SENSITIVE_DIAGNOSTIC_KEY.search(key):
        return "[REDACTED]"
    if depth >= 4:
        return "[TRUNCATED]"
    if isinstance(value, dict):
        safe: dict[str, Any] = {}
        for index, (child_key, child_value) in enumerate(value.items()):
            if index >= 20:
                safe["_truncated"] = True
                break
            safe[str(child_key)[:80]] = _sanitize_diagnostic_value(
                child_value, key=str(child_key), depth=depth + 1
            )
        return safe
    if isinstance(value, list):
        return [
            _sanitize_diagnostic_value(item, depth=depth + 1)
            for item in value[:10]
        ]
    if isinstance(value, str):
        return _safe_diagnostic_text(value)
    if value is None or isinstance(value, (bool, int, float)):
        return value
    return _safe_diagnostic_text(str(value))


def _dakini_response_diagnostics(response: httpx.Response) -> tuple[str, dict[str, str], str]:
    """Return a safe body excerpt, allowlisted headers and concise message."""
    raw_body = response.text or ""
    parsed_body: Any = None
    try:
        parsed_body = response.json()
    except ValueError:
        safe_body: Any = _safe_diagnostic_text(raw_body, limit=1600)
    else:
        safe_body = _sanitize_diagnostic_value(parsed_body)
        safe_body = json.dumps(safe_body, ensure_ascii=False, separators=(",", ":"))[:1600]

    safe_headers = {
        # These headers are explicitly selected diagnostics, not arbitrary
        # response headers. Preserve trace/request IDs (including UUIDs).
        name: _URL_IN_TEXT.sub("[REDACTED_URL]", response.headers[name])[:160]
        for name in _DAKINI_DIAGNOSTIC_HEADERS
        if response.headers.get(name)
    }

    message = ""
    if isinstance(parsed_body, dict):
        for candidate in ("message", "detail", "error_description", "error", "code"):
            candidate_value = parsed_body.get(candidate)
            if candidate_value is not None:
                if isinstance(candidate_value, (dict, list)):
                    candidate_value = json.dumps(
                        _sanitize_diagnostic_value(candidate_value),
                        ensure_ascii=False,
                        separators=(",", ":"),
                    )
                message = _safe_diagnostic_text(str(candidate_value), limit=400)
                if message:
                    break
    if not message and raw_body:
        message = _safe_diagnostic_text(raw_body, limit=400)
    return safe_body if isinstance(safe_body, str) else str(safe_body), safe_headers, message


def _provider_ack_fields(payload: Any) -> dict[str, Any]:
    """Extract only documented acknowledgement fields from nested provider JSON."""
    if not isinstance(payload, dict):
        return {}
    queue: list[dict[str, Any]] = [payload]
    visited: set[int] = set()
    output: dict[str, Any] = {}
    allowed = ("success", "status", "message", "error", "code", "id", "run_id", "call_id", "batch_id")
    while queue and len(visited) < 20:
        current = queue.pop(0)
        if id(current) in visited:
            continue
        visited.add(id(current))
        current_success = current.get("success")
        current_status = str(current.get("status") or "").strip().lower().replace("-", "_").replace(" ", "_")
        failure_states = {"failed", "failure", "rejected", "error", "denied", "disabled", "not_accepted", "not_initiated", "unsuccessful", "cancelled", "canceled"}
        current_is_failure = (
            current_success is False or current_success == 0
            or (isinstance(current_success, str) and current_success.strip().lower() in {"false", "no", "0"})
            or current_status in failure_states
        )
        for key in allowed:
            if key not in current or current[key] is None:
                continue
            value = current[key]
            # A nested provider result may contain the authoritative failure
            # even when an outer transport envelope says the request was received.
            if key == "success" and (value is False or value == 0 or (isinstance(value, str) and value.strip().lower() in {"false", "no", "0"})):
                output[key] = value
            elif key == "status":
                normalized = str(value).strip().lower().replace("-", "_").replace(" ", "_")
                existing = str(output.get(key) or "").strip().lower().replace("-", "_").replace(" ", "_")
                if key not in output or (normalized in failure_states and existing not in failure_states):
                    output[key] = value
            elif key in {"message", "error", "code"} and current_is_failure:
                output[key] = value
            elif key not in output:
                output[key] = value
        if current_is_failure and current.get("message") is None and current.get("error") is not None:
            output["message"] = current.get("error")
        for key in ("data", "result", "call", "response", "acknowledgement"):
            child = current.get(key)
            if isinstance(child, dict):
                queue.append(child)
    return output


def _provider_ack_failed(ack: dict[str, Any]) -> bool:
    success = ack.get("success")
    if success is False or success == 0 or (isinstance(success, str) and success.strip().lower() in {"false", "no", "0"}):
        return True
    status = str(ack.get("status") or "").strip().lower().replace("-", "_").replace(" ", "_")
    return status in {"failed", "failure", "rejected", "error", "denied", "disabled", "not_accepted", "not_initiated", "unsuccessful", "cancelled", "canceled"}


def _provider_failure_message(ack: dict[str, Any]) -> str:
    primary = ""
    for key in ("message", "error", "status"):
        value = ack.get(key)
        if value is not None and str(value).strip():
            if isinstance(value, (dict, list)):
                value = json.dumps(_sanitize_diagnostic_value(value), ensure_ascii=False, separators=(",", ":"))
            primary = _safe_diagnostic_text(str(value), limit=320)
            break
    code = ack.get("code")
    safe_code = _safe_diagnostic_text(str(code), limit=80) if code is not None else ""
    if primary and safe_code and safe_code.lower() not in primary.lower():
        return f"{primary} [code={safe_code}]"
    return primary or safe_code or "Dakini did not accept the webhook request"


ACTIVE_CALL_STATUSES = {
    "initiated", "webhook_accepted", "accepted", "awaiting_provider", "queued", "pending", "scheduled",
    "ringing", "dialing", "connecting", "in_progress", "in-progress", "in progress", "live", "answered",
}
RESCHEDULE_STATUSES = {"reschedule", "rescheduled"}
NO_ANSWER_STATUSES = {"no_answer", "noanswer", "busy", "unanswered"}
FAILED_CALL_STATUSES = {"failed", "failure", "error", "rejected", "unreachable", "cancelled", "canceled", "stopped", "aborted"}
PROVIDER_SUCCESS_STATUSES = {"completed", "complete", "finished", "success", "successful", "succeeded", "connected", "answered", "disconnected"}
TERMINAL_PROVIDER_STATUSES = RESCHEDULE_STATUSES | NO_ANSWER_STATUSES | FAILED_CALL_STATUSES | PROVIDER_SUCCESS_STATUSES


def _normalize_provider_status(value: Any) -> str:
    return str(value or "unknown").strip().lower().replace("-", "_").replace(" ", "_")


def _has_customer_connection(
    status: Any,
    duration_seconds: Any = 0,
    transcript_id: Any = None,
    recording_url: Any = None,
) -> bool:
    """Require a connected/completed provider outcome plus conversation evidence.

    A callback timestamp, provider call ID, or HTTP 200 only proves delivery/acknowledgement;
    it does not prove that the customer's handset rang or that a conversation occurred.
    """
    normalized = _normalize_provider_status(status)
    try:
        duration = float(duration_seconds or 0)
    except (TypeError, ValueError):
        duration = 0
    has_evidence = duration > 0 or bool(transcript_id) or bool(str(recording_url or "").strip())
    return normalized in PROVIDER_SUCCESS_STATUSES and has_evidence


def _unwrap(payload: dict[str, Any]) -> dict[str, Any]:
    data = payload.get("data")
    return data if isinstance(data, dict) else payload


def _phone(raw: str | None) -> str:
    if not raw:
        raise HTTPException(status_code=400, detail="Lead does not have a phone number")
    cleaned = "".join(ch for ch in raw.strip() if ch.isdigit() or ch == "+")
    if not cleaned.startswith("+"):
        if len(cleaned) == 10:
            cleaned = "+91" + cleaned
        elif len(cleaned) == 12 and cleaned.startswith("91"):
            cleaned = "+" + cleaned
        else:
            cleaned = "+" + cleaned
    if len(cleaned) < 8 or len(cleaned) > 16:
        raise HTTPException(status_code=400, detail=f"Invalid lead phone number: {raw}")
    return cleaned


class DakiniCallingService:
    def __init__(self, session: AsyncSession, ctx: RequestContext, client: httpx.AsyncClient | None = None):
        self.session = session
        self.ctx = ctx
        self.client = client

    def _credentials(self) -> tuple[str, str, str]:
        webhook_url = settings.DAKINI_INBOUND_WEBHOOK_URL.strip()
        agent_id = settings.DAKINI_AGENT_ID.strip()
        phone = settings.DAKINI_TELEPHONY_NUMBER.strip()
        if not webhook_url or not agent_id or not phone:
            raise HTTPException(
                status_code=503,
                detail="Dakini webhook calling is not configured. Set DAKINI_INBOUND_WEBHOOK_URL, DAKINI_AGENT_ID and DAKINI_TELEPHONY_NUMBER.",
            )
        if not webhook_url.startswith("https://") or "webhook.dakini-ai.com/" not in webhook_url:
            raise HTTPException(status_code=503, detail="DAKINI_INBOUND_WEBHOOK_URL must be the generated HTTPS Dakini inbound webhook URL")
        return webhook_url, agent_id, _phone(phone)

    async def _resolve_fallback_webhook_url(self) -> str:
        if self.session is not None and hasattr(self.session, "scalar"):
            try:
                resolved = await CredentialService(self.session).get_credential(
                    "dakini",
                    "inbound_webhook_url",
                    organization_id=self.ctx.tenant_uuid,
                    env_fallback=settings.DAKINI_INBOUND_WEBHOOK_URL,
                )
            except CredentialRevokedError as exc:
                raise HTTPException(
                    status_code=503,
                    detail="Dakini inbound webhook URL credential has been revoked",
                ) from exc
            except CredentialEncryptionError as exc:
                raise HTTPException(
                    status_code=503,
                    detail="Dakini inbound webhook URL credential could not be decrypted",
                ) from exc
        else:
            resolved = settings.DAKINI_INBOUND_WEBHOOK_URL
        return (resolved or "").strip()

    async def _trigger_inbound_webhook(self, *, agent_id: str, to_number: str, from_number: str, webhook_url: str | None = None) -> dict[str, Any]:
        # Validate persisted URLs again at dispatch time. This catches an older
        # malformed saved URL before Dakini accepts it and later fails queue creation.
        target_webhook_url = (
            webhook_url.strip()
            if webhook_url and webhook_url.strip()
            else await self._resolve_fallback_webhook_url()
        )
        try:
            target_webhook_url = validate_dakini_inbound_webhook_url(target_webhook_url, agent_id)
        except ValueError as exc:
            raise HTTPException(
                status_code=422,
                detail=f"Invalid Dakini inbound webhook URL for this agent: {exc}. Edit the agent and paste the exact URL copied from Dakini Webhook Configuration.",
            ) from exc
        # Keep the provider's documented field spelling exactly: reciver_phone_number.
        payload = {
            "agent_id": agent_id,
            "reciver_phone_number": to_number,
            "from_telephony_number": from_number,
        }
        try:
            if self.client:
                response = await self.client.post(
                    target_webhook_url,
                    json=payload,
                    headers={"Accept": "application/json"},
                    timeout=min(float(settings.DAKINI_WEBHOOK_TIMEOUT_SECONDS), 8.0),
                )
            else:
                async with httpx.AsyncClient(timeout=min(float(settings.DAKINI_WEBHOOK_TIMEOUT_SECONDS), 8.0)) as client:
                    response = await client.post(
                        target_webhook_url,
                        json=payload,
                        headers={"Accept": "application/json"},
                    )
            response.raise_for_status()
            try:
                result = response.json()
            except ValueError:
                result = {"response_text": _safe_diagnostic_text(response.text or "", limit=800)}

            acknowledgement = _provider_ack_fields(result)
            safe_ack = _sanitize_diagnostic_value(acknowledgement)
            # Log an allow-list only. Never log the request URL, request payload,
            # credentials, caller/recipient numbers, or arbitrary response headers.
            logger.info(
                "Dakini inbound webhook acknowledgement http_status=%s acknowledgement=%s",
                response.status_code,
                json.dumps(safe_ack, ensure_ascii=False, separators=(",", ":")),
            )
            if _provider_ack_failed(acknowledgement):
                provider_message = _provider_failure_message(acknowledgement)
                logger.warning(
                    "Dakini acknowledged inbound webhook with a provider failure; http_status=%s acknowledgement=%s",
                    response.status_code,
                    json.dumps(safe_ack, ensure_ascii=False, separators=(",", ":")),
                )
                raise HTTPException(
                    status_code=502,
                    detail=f"Dakini did not accept the call request: {provider_message}",
                )

            # HTTP 2xx means only that the inbound webhook endpoint accepted the
            # HTTP request. The provider's outbound callback is the confirmation
            # that a call/run was actually created or executed.
            provider_call_id = acknowledgement.get("call_id") or acknowledgement.get("call_sid") or acknowledgement.get("conversation_id")
            provider_run_id = acknowledgement.get("run_id") or acknowledgement.get("id")
            provider_batch_id = acknowledgement.get("batch_id")
            return {
                "http_status": response.status_code,
                "response": result,
                "acknowledgement": safe_ack,
                "accepted": True,
                "ack_state": "webhook_accepted",
                "provider_call_id": str(provider_call_id).strip()[:120] if provider_call_id else None,
                "provider_run_id": str(provider_run_id).strip()[:120] if provider_run_id else None,
                "provider_batch_id": str(provider_batch_id).strip()[:120] if provider_batch_id else None,
            }
        except httpx.HTTPStatusError as exc:
            provider_body, provider_headers, provider_message = _dakini_response_diagnostics(exc.response)
            logger.warning(
                "Dakini inbound webhook rejected request: HTTP %s; provider_message=%s; "
                "provider_headers=%s; provider_body=%s",
                exc.response.status_code,
                provider_message or "[no provider message]",
                json.dumps(provider_headers, ensure_ascii=False, separators=(",", ":")),
                provider_body,
            )
            detail = f"Dakini inbound webhook rejected the call request (HTTP {exc.response.status_code})"
            if provider_message:
                detail += f": {provider_message}"
            if provider_headers.get("x-request-id") or provider_headers.get("x-dakini-request-id"):
                request_id = provider_headers.get("x-dakini-request-id") or provider_headers.get("x-request-id")
                detail += f" [provider_request_id={request_id}]"
            raise HTTPException(status_code=502, detail=detail) from exc
        except httpx.HTTPError as exc:
            logger.warning("Dakini inbound webhook transport failed (%s)", type(exc).__name__)
            raise HTTPException(status_code=502, detail="Could not deliver call request to Dakini inbound webhook") from exc

    async def _get_lead(self, lead_id: str) -> Lead:
        try:
            lead_uuid = uuid.UUID(lead_id)
        except ValueError as exc:
            raise HTTPException(status_code=400, detail="Invalid lead_id") from exc
        result = await self.session.execute(
            select(Lead).where(Lead.id == lead_uuid, Lead.organization_id == self.ctx.tenant_uuid, Lead.deleted_at.is_(None))
        )
        lead = result.scalar_one_or_none()
        if not lead:
            raise HTTPException(status_code=404, detail="Lead not found")
        if not await self._can_access_lead(lead):
            raise HTTPException(status_code=403, detail="You do not have permission to call this lead")
        return lead

    async def _can_access_lead(self, lead: Lead) -> bool:
        if self.ctx.is_owner:
            return True
        allowed_user_ids = {self.ctx.user_uuid}
        if self.ctx.is_manager:
            team_repo = TeamRepository(self.session)
            manager_team = await team_repo.get_active_manager_team(self.ctx.user_id, self.ctx.tenant_id)
            if manager_team:
                detail = await team_repo.get_team_detail(manager_team.id, self.ctx.tenant_id)
                if detail and detail.members:
                    allowed_user_ids.update(
                        member.user_id for member in detail.members
                        if member.is_active and member.user_id
                    )
        return lead.assigned_to in allowed_user_ids

    async def _expire_stale_initiated_calls(
        self, *, lead_id: uuid.UUID | None = None, agent_id: str | None = None, phone: str | None = None,
        integration_id: uuid.UUID | None = None,
    ) -> int:
        """Close only stale `initiated` rows that never persisted a provider acknowledgement.

        A `webhook_accepted` call is intentionally NOT auto-expired: Dakini accepted
        that trigger and may still send a callback. Releasing it automatically could
        make a late phone-only callback attach to a newer call for the same number.
        """
        timeout_minutes = max(1, int(getattr(settings, "DAKINI_INITIATED_TIMEOUT_MINUTES", 15) or 15))
        cutoff = datetime.now(timezone.utc) - timedelta(minutes=timeout_minutes)
        query = select(DakiniCall).where(
            DakiniCall.status == "initiated",
            DakiniCall.webhook_received_at.is_(None),
            DakiniCall.created_at < cutoff,
        )
        if lead_id is not None:
            query = query.where(DakiniCall.lead_id == lead_id)
        if agent_id is not None:
            query = query.where(DakiniCall.agent_id == agent_id)
        if integration_id is not None:
            query = query.where(DakiniCall.agent_integration_id == integration_id)
        result = await self.session.execute(query.with_for_update())
        target_phone = self._normal_phone_key(phone) if phone else None
        stale_rows = []
        for candidate in result.scalars().all():
            if target_phone and self._normal_phone_key(candidate.phone_number) != target_phone:
                continue
            raw_value = getattr(candidate, "raw_response", None)
            raw = raw_value if isinstance(raw_value, dict) else {}
            delivery = raw.get("delivery") if isinstance(raw.get("delivery"), dict) else None
            # Do not close a row whose persisted response already indicates provider acceptance.
            if delivery and delivery.get("accepted"):
                continue
            candidate.status = "failed"
            candidate.error_message = (
                f"No Dakini outbound acknowledgement was persisted within {timeout_minutes} minutes. "
                "Verify the provider dashboard before retrying; dispatch outcome may be unknown."
            )
            candidate.synced_at = datetime.now(timezone.utc)
            candidate.raw_response = {
                **raw,
                "dispatch_recovery": {
                    "state": "stale_initiated_closed",
                    "timeout_minutes": timeout_minutes,
                    "resolved_at": datetime.now(timezone.utc).isoformat(),
                },
            }
            stale_rows.append(candidate)
        if stale_rows:
            await self.session.commit()
            logger.warning(
                "Closed stale Dakini initiated records without persisted acknowledgement count=%s timeout_minutes=%s",
                len(stale_rows), timeout_minutes,
            )
        return len(stale_rows)

    async def _find_active_lead_call(self, lead_id: uuid.UUID) -> DakiniCall | None:
        await self._expire_stale_initiated_calls(lead_id=lead_id)
        result = await self.session.execute(
            select(DakiniCall)
            .where(
                DakiniCall.organization_id == self.ctx.tenant_uuid,
                DakiniCall.lead_id == lead_id,
                func.lower(DakiniCall.status).in_(ACTIVE_CALL_STATUSES),
            )
            .order_by(DakiniCall.created_at.desc())
            .limit(1)
        )
        return result.scalar_one_or_none()

    @staticmethod
    def _normal_phone_key(phone: str) -> str:
        """Return a digits-only E.164 comparison key without dropping country code."""
        return "".join(character for character in phone if character.isdigit())

    async def _find_pending_agent_phone_calls(
        self, agent_id: str, phone: str, integration_id: uuid.UUID | None = None
    ) -> list[DakiniCall]:
        """Find unresolved calls for this exact integration and recipient.

        Per-agent callback tokens scope phone fallback to one user's integration,
        while legacy calls (without an integration ID) retain the old conservative
        cross-tenant check.
        """
        await self._expire_stale_initiated_calls(agent_id=agent_id, phone=phone, integration_id=integration_id)
        query = select(DakiniCall).where(
                DakiniCall.agent_id == agent_id,
                DakiniCall.webhook_received_at.is_(None),
                DakiniCall.status.in_(tuple(ACTIVE_CALL_STATUSES)),
            )
        if integration_id is not None:
            query = query.where(DakiniCall.agent_integration_id == integration_id)
        result = await self.session.execute(query.with_for_update())
        target_key = self._normal_phone_key(phone)
        return [
            candidate for candidate in result.scalars().all()
            if self._normal_phone_key(candidate.phone_number) == target_key
        ]

    def _decrypt_agent_webhook(self, encrypted_url: str) -> str:
        try:
            return decrypt_dakini_url(encrypted_url)
        except CredentialEncryptionError as exc:
            raise HTTPException(status_code=500, detail="Could not decrypt the selected Dakini agent webhook URL") from exc

    async def _select_user_agent(self, lead: Lead) -> DakiniAgentIntegration:
        # The lead owner receives the call when assigned; unassigned leads use
        # the authenticated creator/caller's own integration set.
        agent_owner_id = lead.assigned_to or self.ctx.user_uuid
        rows = (await self.session.execute(
            select(DakiniAgentIntegration).where(
                DakiniAgentIntegration.organization_id == self.ctx.tenant_uuid,
                DakiniAgentIntegration.user_id == agent_owner_id,
                DakiniAgentIntegration.is_active.is_(True),
            ).order_by(DakiniAgentIntegration.created_at.desc())
        )).scalars().all()
        if not rows:
            raise HTTPException(status_code=503, detail="No active Dakini Call Agent is configured for your CRM user. Add an agent under Agents → Dakini Call Agents.")
        score = int(lead.score or 0)
        matches = [row for row in rows if (row.min_lead_score is not None or row.max_lead_score is not None)
                   and (row.min_lead_score is None or score >= row.min_lead_score)
                   and (row.max_lead_score is None or score <= row.max_lead_score)]
        if len(matches) > 1:
            raise HTTPException(status_code=409, detail="Multiple Dakini agents match this lead score. Adjust the agents' score ranges to avoid overlap.")
        if matches:
            return matches[0]
        defaults = [row for row in rows if row.is_default]
        if len(defaults) == 1:
            return defaults[0]
        if len(rows) == 1:
            return rows[0]
        raise HTTPException(status_code=409, detail=f"No Dakini agent is mapped to lead score {score}. Set a default agent or configure a matching score range.")

    async def initiate_single_call(self, lead_id: str, retry_of_call_id: str | None = None) -> dict[str, Any]:
        lead = await self._get_lead(lead_id)
        integration = await self._select_user_agent(lead)
        webhook_url = self._decrypt_agent_webhook(integration.inbound_webhook_url_encrypted)
        agent_id = integration.provider_agent_id
        from_number = _phone(integration.telephony_number)
        active_call = await self._find_active_lead_call(lead.id)
        if active_call:
            raise HTTPException(status_code=409, detail="This lead already has a Dakini call pending or in progress.")
        to_number = _phone(lead.phone)
        pending_phone_calls = await self._find_pending_agent_phone_calls(agent_id, to_number, integration.id)
        if pending_phone_calls:
            raise HTTPException(
                status_code=409,
                detail="A call to this phone number is already awaiting Dakini callback confirmation. Complete or resolve it before retrying.",
            )
        initial_raw_response = {
            "trigger": "crm_outbound_request",
            "request": {"agent_id": agent_id, "reciver_phone_number": to_number, "from_telephony_number": from_number},
        }
        if retry_of_call_id:
            initial_raw_response["retry"] = {"retry_of_call_id": retry_of_call_id}
        call = DakiniCall(
            organization_id=self.ctx.tenant_uuid, lead_id=lead.id, created_by=self.ctx.user_uuid,
            agent_integration_id=integration.id, dakini_call_id=None, agent_id=agent_id, phone_number=to_number, status="initiated",
            raw_response=initial_raw_response,
        )
        self.session.add(call)
        await self.session.flush()
        # Commit the CRM placeholder before the external HTTP request. Dakini may
        # emit its outbound callback immediately; the callback must be able to see
        # and correlate this tenant-owned row while the inbound request is in flight.
        await self.session.commit()
        try:
            delivery = await self._trigger_inbound_webhook(agent_id=agent_id, to_number=to_number, from_number=from_number, webhook_url=webhook_url)
            await self.session.refresh(call)
            call.dakini_call_id = delivery.get("provider_call_id") or call.dakini_call_id
            call.dakini_run_id = delivery.get("provider_run_id") or call.dakini_run_id
            # Provider batch IDs are response metadata, not CRM batch IDs.
            # Preserve the CRM-owned dakini_batch_id used by local aggregates.
            call.from_telephony_number = from_number
            call.call_direction = "outbound"
            # Do not overwrite a callback status if Dakini completed a very fast
            # call before the inbound webhook request returned.
            if call.webhook_received_at is None:
                call.status = "webhook_accepted"
            call.error_message = None
            call.raw_response = {**(call.raw_response or {}), "delivery": delivery}
            await self.session.commit()
        except Exception as exc:
            await self.session.refresh(call)
            if call.webhook_received_at is None:
                call.status = "failed"
                call.error_message = str(getattr(exc, "detail", "Inbound webhook delivery failed"))[:500]
            await self.session.commit()
            raise
        return {
            "crm_call_id": str(call.id),
            "call_id": call.dakini_call_id,
            "provider_call_id": call.dakini_call_id,
            "provider_run_id": call.dakini_run_id,
            "lead_id": str(lead.id),
            "status": call.status,
            "webhook_accepted": True,
            "provider_acknowledgement": delivery.get("acknowledgement", {}),
            # Backward-compatible: provider_confirmed means a callback was received,
            # not that the customer answered. Frontends must use has_received_call.
            "provider_confirmed": call.webhook_received_at is not None,
            "has_callback": call.webhook_received_at is not None,
            "has_received_call": _has_customer_connection(
                call.status, call.duration_seconds, call.transcript_id, call.recording_url
            ),
            "webhook_received_at": call.webhook_received_at.isoformat() if call.webhook_received_at else None,
            "awaiting_provider_confirmation": call.webhook_received_at is None,
            "trigger": "crm_outbound_request",
        }

    async def create_batch(self, lead_ids: list[str]) -> dict[str, Any]:
        if not lead_ids:
            raise HTTPException(status_code=400, detail="Select at least one lead")
        try:
            ids = [uuid.UUID(item) for item in lead_ids]
        except ValueError as exc:
            raise HTTPException(status_code=400, detail="One or more lead IDs are invalid") from exc
        if len(set(ids)) != len(ids):
            raise HTTPException(status_code=400, detail="Duplicate lead IDs are not allowed")
        result = await self.session.execute(select(Lead).where(Lead.id.in_(ids), Lead.organization_id == self.ctx.tenant_uuid, Lead.deleted_at.is_(None)))
        leads = list(result.scalars().all())
        if len(leads) != len(ids):
            raise HTTPException(status_code=404, detail="One or more selected leads were not found")
        for lead in leads:
            if not await self._can_access_lead(lead):
                raise HTTPException(status_code=403, detail="You do not have permission to call one or more selected leads")
        selected_integrations = [await self._select_user_agent(lead) for lead in leads]
        integration_ids = {row.id for row in selected_integrations}
        if len(integration_ids) != 1:
            raise HTTPException(status_code=409, detail="Selected leads map to different Dakini agents. Create separate batches for each agent or trigger calls individually.")
        integration = selected_integrations[0]
        webhook_url = self._decrypt_agent_webhook(integration.inbound_webhook_url_encrypted)
        agent_id = integration.provider_agent_id
        telephony_number = _phone(integration.telephony_number)
        batch_id = str(uuid.uuid4())
        normalized = [(lead, _phone(lead.phone)) for lead in leads]
        phone_keys = [self._normal_phone_key(phone) for _, phone in normalized]
        if len(set(phone_keys)) != len(phone_keys):
            raise HTTPException(status_code=400, detail="Selected leads contain duplicate phone numbers; webhook results cannot be safely mapped to individual leads")
        batch = DakiniBatch(organization_id=self.ctx.tenant_uuid, created_by=self.ctx.user_uuid,
            dakini_batch_id=batch_id, agent_id=agent_id, telephony_number=telephony_number,
            status="running", total_contacts=len(leads), file_name="webhook-triggered-batch.json")
        self.session.add(batch)
        pending: list[tuple[DakiniCall, str]] = []
        for lead, phone in normalized:
            if await self._find_active_lead_call(lead.id):
                raise HTTPException(status_code=409, detail=f"A Dakini call is already pending or in progress for {lead.name}")
            call = DakiniCall(organization_id=self.ctx.tenant_uuid, lead_id=lead.id, created_by=self.ctx.user_uuid,
                agent_integration_id=integration.id, dakini_batch_id=batch_id, agent_id=agent_id, phone_number=phone, status="pending",
                raw_response={"trigger": "crm_outbound_request", "batch_id": batch_id})
            self.session.add(call)
            pending.append((call, phone))
        await self.session.flush()
        await self.session.commit()
        triggered = 0
        failed = 0
        for call, phone in pending:
            try:
                delivery = await self._trigger_inbound_webhook(agent_id=agent_id, to_number=phone, from_number=telephony_number, webhook_url=webhook_url)
                await self.session.refresh(call)
                call.dakini_call_id = delivery.get("provider_call_id") or call.dakini_call_id
                call.dakini_run_id = delivery.get("provider_run_id") or call.dakini_run_id
                # Provider batch IDs are response metadata, not CRM batch IDs.
                # Preserve the CRM-owned dakini_batch_id used by local aggregates.
                call.from_telephony_number = telephony_number
                call.call_direction = "outbound"
                if call.webhook_received_at is None:
                    call.status = "webhook_accepted"
                call.error_message = None
                call.raw_response = {**(call.raw_response or {}), "delivery": delivery}
                triggered += 1
            except Exception as exc:
                await self.session.refresh(call)
                if call.webhook_received_at is None:
                    call.status = "failed"
                    call.error_message = str(getattr(exc, "detail", "Inbound webhook delivery failed"))[:500]
                failed += 1
            await self.session.commit()
        return {"batch_id": batch_id, "status": "accepted" if failed == 0 else ("partial" if triggered else "failed"),
                "total_contacts": len(pending), "accepted_count": triggered, "triggered_count": triggered,
                "failed_count": failed, "awaiting_provider_confirmation": True, "trigger": "crm_outbound_request"}

    @staticmethod
    def _batch_summary(
        batch: DakiniBatch,
        status_counts: dict[str, int],
        *,
        lead_records_created: int,
        triggered_count: int,
        transcript_count: int,
        analyzed_count: int,
        triggered_contacts_count: int | None = None,
        processed_contacts_count: int | None = None,
    ) -> dict[str, Any]:
        # Dakini's dashboard documentation uses connected/disconnected/pending as
        # call outcomes. Keep those outcomes separate from actively dialing states.
        # Dakini's call-log docs use `connected` / `disconnected` as call states.
        # A disconnected call is a completed conversation, not an API failure.
        completed_statuses = {"completed", "complete", "finished", "success", "successful", "succeeded", "connected", "disconnected"}
        ongoing_statuses = {"initiated", "pending", "queued", "scheduled", "dialing", "ringing", "active", "in_progress", "in-progress", "in progress", "processing", "answered", "connecting"}
        failed_statuses = {"failed", "failure", "error", "no_answer", "no-answer", "busy", "rejected", "unreachable"}
        stopped_statuses = {"stopped", "cancelled", "canceled", "aborted"}
        rescheduled_statuses = {"reschedule", "rescheduled"}

        completed = sum(count for status, count in status_counts.items() if status in completed_statuses)
        rescheduled = sum(count for status, count in status_counts.items() if status in rescheduled_statuses)
        # Batch-created placeholder rows are marked pending before Dakini has
        # assigned a call ID. They are submitted contacts, not active calls.
        pending_status_rows = sum(
            count for status, count in status_counts.items()
            if status in {"pending", "queued", "scheduled", "created"}
        )
        untriggered_records = max(0, lead_records_created - triggered_count)
        placeholder_pending = min(pending_status_rows, untriggered_records)
        ongoing = max(
            0,
            sum(count for status, count in status_counts.items() if status in ongoing_statuses)
            - placeholder_pending,
        )
        failed = sum(count for status, count in status_counts.items() if status in failed_statuses)
        stopped = sum(count for status, count in status_counts.items() if status in stopped_statuses)
        pending = max(0, pending_status_rows - placeholder_pending)
        total_contacts = int(batch.total_contacts or lead_records_created)
        processed = completed + failed + stopped + rescheduled
        triggered_contacts = triggered_contacts_count if triggered_contacts_count is not None else triggered_count
        processed_contacts = processed_contacts_count if processed_contacts_count is not None else processed

        return {
            "batch_id": batch.dakini_batch_id,
            "status": str(batch.status or "pending").lower(),
            "total_contacts": total_contacts,
            "lead_records_created": lead_records_created,
            # A call is counted as provider-tracked only after Dakini returns a provider call ID or run ID.
            "calls_tracked": triggered_count,
            "triggered_count": triggered_count,
            "triggered_contacts_count": triggered_contacts,
            "completed_count": completed,
            "rescheduled_count": rescheduled,
            "ongoing_count": ongoing,
            "failed_count": failed,
            "stopped_count": stopped,
            "pending_count": pending,
            # Retries can produce multiple call IDs for one contact. Count call
            # attempts as triggered, but count each lead only once as triggered.
            "not_triggered_count": max(0, total_contacts - triggered_contacts),
            "processed_count": processed,
            "processed_contacts_count": processed_contacts,
            "progress_percent": min(100.0, round((processed_contacts / total_contacts) * 100, 1)) if total_contacts else 0,
            "status_counts": status_counts,
            "transcripts_saved": transcript_count,
            "analyses_completed": analyzed_count,
            "analysis_pending": max(0, transcript_count - analyzed_count),
            "scheduled_at": batch.scheduled_at.isoformat() if batch.scheduled_at else None,
            "last_polled_at": batch.last_polled_at.isoformat() if batch.last_polled_at else None,
        }

    @classmethod
    def _batch_progress(cls, batch: DakiniBatch, calls: list[DakiniCall]) -> dict[str, Any]:
        status_counts: dict[str, int] = {}
        for call in calls:
            status = str(call.status or "unknown").strip().lower()
            status_counts[status] = status_counts.get(status, 0) + 1
        return cls._batch_summary(
            batch,
            status_counts,
            lead_records_created=len(calls),
            triggered_count=sum(1 for call in calls if call.dakini_call_id or call.dakini_run_id),
            transcript_count=sum(1 for call in calls if call.transcript_id),
            analyzed_count=sum(1 for call in calls if call.analyzed_at),
            triggered_contacts_count=len({call.lead_id for call in calls if call.dakini_call_id or call.dakini_run_id}),
            processed_contacts_count=len({
                call.lead_id for call in calls
                if str(call.status or "").strip().lower() in {
                    "completed", "complete", "finished", "success", "successful", "succeeded",
                    "connected", "failed", "failure", "error", "no_answer", "no-answer", "busy", "rejected",
                    "unreachable", "disconnected", "stopped", "cancelled", "canceled", "aborted", "reschedule", "rescheduled",
                }
            }),
        )

    async def _assert_batch_access(self, batch: DakiniBatch) -> None:
        if not self.ctx.is_owner and batch.created_by != self.ctx.user_uuid:
            raise HTTPException(status_code=403, detail="You do not have permission to manage this batch")

    async def _batch_aggregate(self, batch: DakiniBatch) -> dict[str, Any]:
        filters = (
            DakiniCall.organization_id == self.ctx.tenant_uuid,
            DakiniCall.dakini_batch_id == batch.dakini_batch_id,
        )
        result = await self.session.execute(
            select(
                DakiniCall.status,
                func.count(DakiniCall.id),
                func.count(func.coalesce(DakiniCall.dakini_call_id, DakiniCall.dakini_run_id)),
                func.count(DakiniCall.transcript_id),
                func.count(DakiniCall.analyzed_at),
            ).where(*filters).group_by(DakiniCall.status)
        )
        status_counts: dict[str, int] = {}
        record_count = triggered_count = transcript_count = analyzed_count = 0
        for status, count, triggered, transcripts, analyzed in result.all():
            key = str(status or "unknown").strip().lower()
            status_counts[key] = int(count or 0)
            record_count += int(count or 0)
            triggered_count += int(triggered or 0)
            transcript_count += int(transcripts or 0)
            analyzed_count += int(analyzed or 0)

        triggered_contacts_result = await self.session.execute(
            select(func.count(func.distinct(DakiniCall.lead_id))).where(
                *filters, or_(DakiniCall.dakini_call_id.is_not(None), DakiniCall.dakini_run_id.is_not(None))
            )
        )
        triggered_contacts_count = int(triggered_contacts_result.scalar() or 0)
        terminal_statuses = (
            "completed", "complete", "finished", "success", "successful", "succeeded",
            "connected", "failed", "failure", "error", "no_answer", "busy", "rejected",
            "unreachable", "disconnected", "stopped", "cancelled", "canceled", "aborted", "reschedule", "rescheduled",
        )
        processed_contacts_result = await self.session.execute(
            select(func.count(func.distinct(DakiniCall.lead_id))).where(
                *filters, func.lower(DakiniCall.status).in_(terminal_statuses)
            )
        )
        processed_contacts_count = int(processed_contacts_result.scalar() or 0)
        return self._batch_summary(
            batch,
            status_counts,
            lead_records_created=record_count,
            triggered_count=triggered_count,
            transcript_count=transcript_count,
            analyzed_count=analyzed_count,
            triggered_contacts_count=triggered_contacts_count,
            processed_contacts_count=processed_contacts_count,
        )

    async def get_batch_state(self, batch_id: str) -> dict[str, Any]:
        batch = await self._get_batch_record(batch_id)
        await self._assert_batch_access(batch)
        return await self._batch_aggregate(batch)

    async def list_batches(self, limit: int = 100) -> list[dict[str, Any]]:
        query = select(DakiniBatch).where(DakiniBatch.organization_id == self.ctx.tenant_uuid)
        if not self.ctx.is_owner:
            query = query.where(DakiniBatch.created_by == self.ctx.user_uuid)
        query = query.order_by(DakiniBatch.created_at.desc(), DakiniBatch.id.desc()).limit(max(1, min(limit, 200)))
        result = await self.session.execute(query)
        batches = list(result.scalars().all())
        if not batches:
            return []

        batch_ids = [batch.dakini_batch_id for batch in batches]
        aggregates_result = await self.session.execute(
            select(
                DakiniCall.dakini_batch_id,
                DakiniCall.status,
                func.count(DakiniCall.id),
                func.count(func.coalesce(DakiniCall.dakini_call_id, DakiniCall.dakini_run_id)),
                func.count(DakiniCall.transcript_id),
                func.count(DakiniCall.analyzed_at),
            )
            .where(
                DakiniCall.organization_id == self.ctx.tenant_uuid,
                DakiniCall.dakini_batch_id.in_(batch_ids),
            )
            .group_by(DakiniCall.dakini_batch_id, DakiniCall.status)
        )
        aggregates: dict[str, dict[str, Any]] = {}
        for batch_id, status, count, triggered, transcripts, analyzed in aggregates_result.all():
            entry = aggregates.setdefault(str(batch_id), {
                "status_counts": {}, "records": 0, "triggered": 0,
                "transcripts": 0, "analyzed": 0,
            })
            entry["status_counts"][str(status or "unknown").strip().lower()] = int(count or 0)
            entry["records"] += int(count or 0)
            entry["triggered"] += int(triggered or 0)
            entry["transcripts"] += int(transcripts or 0)
            entry["analyzed"] += int(analyzed or 0)

        triggered_contacts_result = await self.session.execute(
            select(DakiniCall.dakini_batch_id, func.count(func.distinct(DakiniCall.lead_id)))
            .where(
                DakiniCall.organization_id == self.ctx.tenant_uuid,
                DakiniCall.dakini_batch_id.in_(batch_ids),
                or_(DakiniCall.dakini_call_id.is_not(None), DakiniCall.dakini_run_id.is_not(None)),
            )
            .group_by(DakiniCall.dakini_batch_id)
        )
        for batch_id, count in triggered_contacts_result.all():
            aggregates.setdefault(str(batch_id), {
                "status_counts": {}, "records": 0, "triggered": 0,
                "transcripts": 0, "analyzed": 0,
            })["triggered_contacts"] = int(count or 0)

        terminal_statuses = (
            "completed", "complete", "finished", "success", "successful", "succeeded",
            "connected", "failed", "failure", "error", "no_answer", "no-answer", "busy", "rejected",
            "unreachable", "disconnected", "stopped", "cancelled", "canceled", "aborted", "reschedule", "rescheduled",
        )
        processed_contacts_result = await self.session.execute(
            select(DakiniCall.dakini_batch_id, func.count(func.distinct(DakiniCall.lead_id)))
            .where(
                DakiniCall.organization_id == self.ctx.tenant_uuid,
                DakiniCall.dakini_batch_id.in_(batch_ids),
                func.lower(DakiniCall.status).in_(terminal_statuses),
            )
            .group_by(DakiniCall.dakini_batch_id)
        )
        for batch_id, count in processed_contacts_result.all():
            aggregates.setdefault(str(batch_id), {
                "status_counts": {}, "records": 0, "triggered": 0,
                "transcripts": 0, "analyzed": 0,
            })["processed_contacts"] = int(count or 0)

        output: list[dict[str, Any]] = []
        for batch in batches:
            aggregate = aggregates.get(batch.dakini_batch_id, {"status_counts": {}, "records": 0, "triggered": 0, "transcripts": 0, "analyzed": 0})
            summary = self._batch_summary(
                batch,
                aggregate["status_counts"],
                lead_records_created=aggregate["records"],
                triggered_count=aggregate["triggered"],
                transcript_count=aggregate["transcripts"],
                analyzed_count=aggregate["analyzed"],
                triggered_contacts_count=aggregate.get("triggered_contacts", 0),
                processed_contacts_count=aggregate.get("processed_contacts", 0),
            )
            summary.update({
                "created_at": batch.created_at.isoformat() if batch.created_at else None,
                "file_name": batch.file_name,
                "telephony_number": batch.telephony_number,
                "agent_id": batch.agent_id,
            })
            output.append(summary)
        return output

    async def get_batch_calls(self, batch_id: str, skip: int = 0, limit: int = 100) -> dict[str, Any]:
        batch = await self._get_batch_record(batch_id)
        await self._assert_batch_access(batch)
        safe_skip = max(0, skip)
        safe_limit = max(1, min(limit, 500))
        filters = (
            DakiniCall.organization_id == self.ctx.tenant_uuid,
            DakiniCall.dakini_batch_id == batch_id,
        )
        total_result = await self.session.execute(
            select(func.count(DakiniCall.id)).where(*filters)
        )
        total = int(total_result.scalar() or 0)
        result = await self.session.execute(
            select(DakiniCall, Lead)
            .join(Lead, Lead.id == DakiniCall.lead_id)
            .where(*filters)
            .where(Lead.organization_id == self.ctx.tenant_uuid, Lead.deleted_at.is_(None))
            .order_by(DakiniCall.created_at.asc(), DakiniCall.id.asc())
            .offset(safe_skip)
            .limit(safe_limit)
        )
        rows = result.all()
        attempt_numbers: dict[str, int] = {}
        items = []
        for call, lead in rows:
            lead_key = str(call.lead_id)
            attempt_numbers[lead_key] = attempt_numbers.get(lead_key, 0) + 1
            detail = await self._call_details(call)
            items.append({
                **detail,
                "lead_name": lead.name,
                "company": lead.company,
                "phone_number": call.phone_number,
                "email": lead.email,
                "interested_product": lead.interested_product,
                "attempt_number": attempt_numbers[lead_key],
            })
        return {"items": items, "total": total, "skip": safe_skip, "limit": safe_limit}

    async def poll_batch_status(self, batch_id: str) -> dict[str, Any]:
        raise HTTPException(status_code=410, detail="Dakini status is delivered by outbound webhooks; provider REST polling is disabled")

    async def schedule_batch(self, batch_id: str, scheduled_at: datetime) -> dict[str, Any]:
        raise HTTPException(status_code=410, detail="Remote batch scheduling is unavailable in webhook-only mode")

    async def stop_batch(self, batch_id: str) -> dict[str, Any]:
        raise HTTPException(status_code=410, detail="Remote batch stopping is unavailable in webhook-only mode")

    async def _get_batch_record(self, batch_id: str) -> DakiniBatch:
        result = await self.session.execute(select(DakiniBatch).where(
            DakiniBatch.organization_id == self.ctx.tenant_uuid,
            DakiniBatch.dakini_batch_id == batch_id,
        ))
        batch = result.scalar_one_or_none()
        if not batch:
            raise HTTPException(status_code=404, detail="Dakini batch not found in this CRM organization")
        return batch

    @staticmethod
    def _monitoring_projection(call: DakiniCall, lead: Lead, agent: DakiniAgentIntegration | None) -> dict[str, Any]:
        """Build a safe monitoring row; never expose encrypted URLs, callback tokens or raw auth payloads."""
        raw = call.raw_response if isinstance(call.raw_response, dict) else {}
        delivery = raw.get("delivery") if isinstance(raw.get("delivery"), dict) else {}
        provider_response = delivery.get("response") if isinstance(delivery.get("response"), dict) else {}
        outbound = provider_response.get("outbound_dispatch") if isinstance(provider_response.get("outbound_dispatch"), dict) else {}
        if not outbound and isinstance(provider_response.get("data"), dict):
            nested = provider_response["data"]
            outbound = nested.get("outbound_dispatch") if isinstance(nested.get("outbound_dispatch"), dict) else {}
        if not outbound and isinstance(raw.get("outbound_dispatch"), dict):
            outbound = raw.get("outbound_dispatch")

        outbound_payload = outbound.get("payload") if isinstance(outbound.get("payload"), dict) else {}
        batch_data = outbound_payload.get("batch_data") if isinstance(outbound_payload.get("batch_data"), dict) else {}
        dispatch_response = outbound.get("response") if isinstance(outbound.get("response"), dict) else {}
        dispatch_data = dispatch_response.get("data") if isinstance(dispatch_response.get("data"), dict) else {}
        dispatch_nested_data = dispatch_data.get("data") if isinstance(dispatch_data.get("data"), dict) else {}

        provider_dispatched = outbound.get("dispatched")
        if not isinstance(provider_dispatched, bool):
            provider_dispatched = None
        provider_http_status = outbound.get("status_code") or delivery.get("http_status")
        provider_message = (
            dispatch_response.get("message")
            or outbound.get("message")
            or dispatch_nested_data.get("message")
            or outbound.get("error")
        )
        raw_status = _normalize_provider_status(call.status)
        retry_meta = raw.get("monitoring_retry") if isinstance(raw.get("monitoring_retry"), dict) else {}
        retry_origin = raw.get("retry") if isinstance(raw.get("retry"), dict) else {}
        callback_received = call.webhook_received_at is not None
        if raw_status in RESCHEDULE_STATUSES:
            monitor_status = "rescheduled"
        elif raw_status == "retrying":
            monitor_status = "retrying"
        elif raw_status == "retried":
            monitor_status = "retried"
        elif raw_status == "retry_failed":
            monitor_status = "retry_failed"
        elif raw_status in NO_ANSWER_STATUSES:
            monitor_status = "no_answer"
        elif raw_status in PROVIDER_SUCCESS_STATUSES:
            monitor_status = "completed"
        elif provider_dispatched is False and not callback_received:
            monitor_status = "dispatch_failed"
        elif raw_status in FAILED_CALL_STATUSES:
            monitor_status = "failed"
        elif callback_received:
            monitor_status = "callback_received"
        elif provider_dispatched is True:
            monitor_status = "scheduled"
        elif raw_status in ACTIVE_CALL_STATUSES:
            monitor_status = "awaiting_confirmation"
        else:
            monitor_status = raw_status or "unknown"

        error_text = str(call.error_message or "")
        explicit_provider_rejection = bool(re.search(r"rejected the call request \(HTTP 4\d\d\)", error_text, re.IGNORECASE))
        retry_allowed = bool(
            raw_status in (FAILED_CALL_STATUSES | {"webhook_accepted", "initiated"})
            and raw_status not in {"retrying", "retried", "retry_failed"}
            and not callback_received
            and not call.dakini_call_id
            and not call.dakini_run_id
            and provider_dispatched is not True
            and (provider_dispatched is False or explicit_provider_rejection)
        )
        provider_batch_id = (
            outbound_payload.get("batch_id")
            or provider_response.get("batch_id")
            or delivery.get("provider_batch_id")
            or raw.get("_dakini_provider_batch_id")
            or raw.get("batch_id")
        )
        scheduled_at = (
            outbound_payload.get("scheduled_at")
            or dispatch_data.get("scheduled_at")
            or dispatch_nested_data.get("scheduled_at")
        )
        task_id = dispatch_data.get("task_id") or dispatch_nested_data.get("task_id")
        schedule_id = dispatch_data.get("schedule_id") or dispatch_nested_data.get("schedule_id")
        telephony = raw.get("telephony_data") if isinstance(raw.get("telephony_data"), dict) else {}

        return {
            "crm_call_id": str(call.id),
            "lead_id": str(lead.id),
            "lead_name": lead.name,
            "lead_score": int(lead.score or 0),
            "assigned_to": str(lead.assigned_to) if lead.assigned_to else None,
            "agent_integration_id": str(agent.id) if agent else (str(call.agent_integration_id) if call.agent_integration_id else None),
            "agent_name": agent.name if agent else None,
            "agent_id": call.agent_id,
            "phone_number": call.phone_number,
            "from_telephony_number": call.from_telephony_number or telephony.get("from_number"),
            "status": call.status,
            "monitor_status": monitor_status,
            "created_at": call.created_at.isoformat() if call.created_at else None,
            "updated_at": call.updated_at.isoformat() if call.updated_at else None,
            "webhook_received_at": call.webhook_received_at.isoformat() if call.webhook_received_at else None,
            "callback_received": callback_received,
            "dakini_call_id": call.dakini_call_id,
            "dakini_run_id": call.dakini_run_id,
            "dakini_batch_id": call.dakini_batch_id,
            "provider_batch_id": str(provider_batch_id) if provider_batch_id else None,
            "provider_dispatched": provider_dispatched,
            "provider_http_status": int(provider_http_status) if str(provider_http_status or "").isdigit() else None,
            "provider_message": _safe_diagnostic_text(str(provider_message), limit=500) if provider_message else None,
            "provider_task_id": str(task_id) if task_id else None,
            "provider_schedule_id": str(schedule_id) if schedule_id else None,
            "provider_scheduled_at": str(scheduled_at) if scheduled_at else None,
            "provider_contact_count": int(batch_data.get("contact_count")) if str(batch_data.get("contact_count", "")).isdigit() else None,
            "provider_valid_contacts": int(batch_data.get("valid_count")) if str(batch_data.get("valid_count", "")).isdigit() else None,
            "provider_invalid_contacts": int(batch_data.get("invalid_count")) if str(batch_data.get("invalid_count", "")).isdigit() else None,
            "duration_seconds": int(call.duration_seconds or 0),
            "provider_hangup_details": (
                raw.get("hangup_details") or raw.get("hangup_detail")
                or telephony.get("hangup_details") or telephony.get("hangup_detail")
            ),
            "lead_quality": call.lead_quality,
            "lead_quality_score": float(call.lead_quality_score) if call.lead_quality_score is not None else None,
            "total_cost": float(call.total_cost) if call.total_cost is not None else None,
            "recording_url": call.recording_url,
            "transcript_saved": bool(call.transcript_id),
            "error_message": _safe_diagnostic_text(error_text, limit=500) if error_text else None,
            "retry_allowed": retry_allowed,
            "retry_state": retry_meta.get("state"),
            "retry_of_call_id": retry_origin.get("retry_of_call_id"),
            "retry_new_call_id": retry_meta.get("new_crm_call_id"),
            "retry_finished_at": retry_meta.get("finished_at"),
            "retry_error": _safe_diagnostic_text(str(retry_meta.get("error")), limit=300) if retry_meta.get("error") else None,
            "retry_block_reason": None if retry_allowed else (
                "A retry was already started for this attempt; review the newer attempt."
                if raw_status in {"retrying", "retried", "retry_failed"}
                else "A provider callback or call ID already exists; do not retry this attempt."
                if callback_received or call.dakini_call_id or call.dakini_run_id
                else "Retry is allowed only when the provider explicitly confirms dispatch=false or rejects the webhook with HTTP 4xx."
            ),
        }

    async def list_monitoring_calls(
        self, *, limit: int = 100, offset: int = 0, search: str | None = None
    ) -> dict[str, Any]:
        """Read tenant/role-scoped Dakini call attempts for the Call Monitoring screen."""
        limit = max(1, min(int(limit or 100), 200))
        offset = max(0, int(offset or 0))
        conditions = [
            DakiniCall.organization_id == self.ctx.tenant_uuid,
            Lead.organization_id == self.ctx.tenant_uuid,
            Lead.deleted_at.is_(None),
        ]
        if not self.ctx.is_owner:
            visible_user_ids = {self.ctx.user_uuid}
            if self.ctx.is_manager:
                team_repo = TeamRepository(self.session)
                manager_team = await team_repo.get_active_manager_team(self.ctx.user_id, self.ctx.tenant_id)
                if manager_team:
                    team_detail = await team_repo.get_team_detail(manager_team.id, self.ctx.tenant_id)
                    if team_detail and team_detail.members:
                        visible_user_ids.update(
                            member.user_id for member in team_detail.members
                            if member.is_active and member.user_id
                        )
            conditions.append(Lead.assigned_to.in_(visible_user_ids))
        normalized_search = (search or "").strip()
        if normalized_search:
            pattern = f"%{normalized_search[:120]}%"
            conditions.append(or_(
                Lead.name.ilike(pattern),
                DakiniCall.phone_number.ilike(pattern),
                DakiniCall.agent_id.ilike(pattern),
                cast(DakiniCall.id, String).ilike(pattern),
                DakiniAgentIntegration.name.ilike(pattern),
            ))

        count_result = await self.session.execute(
            select(func.count(DakiniCall.id))
            .select_from(DakiniCall)
            .join(Lead, Lead.id == DakiniCall.lead_id)
            .outerjoin(
                DakiniAgentIntegration,
                (DakiniAgentIntegration.id == DakiniCall.agent_integration_id)
                & (DakiniAgentIntegration.organization_id == self.ctx.tenant_uuid),
            )
            .where(*conditions)
        )
        total = int(count_result.scalar() or 0)
        result = await self.session.execute(
            select(DakiniCall, Lead, DakiniAgentIntegration)
            .join(Lead, Lead.id == DakiniCall.lead_id)
            .outerjoin(
                DakiniAgentIntegration,
                (DakiniAgentIntegration.id == DakiniCall.agent_integration_id)
                & (DakiniAgentIntegration.organization_id == self.ctx.tenant_uuid),
            )
            .where(*conditions)
            .order_by(DakiniCall.created_at.desc(), DakiniCall.id.desc())
            .offset(offset)
            .limit(limit)
        )
        items = [
            self._monitoring_projection(call, lead, agent)
            for call, lead, agent in result.all()
        ]
        return {"items": items, "total": total, "limit": limit, "offset": offset, "has_more": offset + len(items) < total}

    async def retry_failed_monitoring_call(self, call_id: str) -> dict[str, Any]:
        """Retry only a call attempt with explicit proof that no provider call was dispatched."""
        try:
            call_uuid = uuid.UUID(call_id)
        except (TypeError, ValueError) as exc:
            raise HTTPException(status_code=400, detail="Invalid CRM call ID") from exc
        result = await self.session.execute(
            select(DakiniCall).where(
                DakiniCall.id == call_uuid,
                DakiniCall.organization_id == self.ctx.tenant_uuid,
            ).with_for_update()
        )
        previous = result.scalar_one_or_none()
        if not previous:
            raise HTTPException(status_code=404, detail="Dakini call attempt not found")
        lead = await self._get_lead(str(previous.lead_id))
        if previous.webhook_received_at or previous.dakini_call_id or previous.dakini_run_id:
            raise HTTPException(status_code=409, detail="This call already has provider tracking or a callback. It cannot be retried safely.")

        raw = previous.raw_response if isinstance(previous.raw_response, dict) else {}
        delivery = raw.get("delivery") if isinstance(raw.get("delivery"), dict) else {}
        provider_response = delivery.get("response") if isinstance(delivery.get("response"), dict) else {}
        outbound = provider_response.get("outbound_dispatch") if isinstance(provider_response.get("outbound_dispatch"), dict) else {}
        if not outbound and isinstance(provider_response.get("data"), dict):
            nested = provider_response["data"]
            outbound = nested.get("outbound_dispatch") if isinstance(nested.get("outbound_dispatch"), dict) else {}
        provider_dispatched = outbound.get("dispatched")
        explicit_not_dispatched = provider_dispatched is False
        explicit_4xx_rejection = bool(re.search(
            r"rejected the call request \(HTTP 4\d\d\)",
            str(previous.error_message or ""), re.IGNORECASE,
        ))
        if provider_dispatched is True or _normalize_provider_status(previous.status) not in (FAILED_CALL_STATUSES | {"webhook_accepted", "initiated"}):
            raise HTTPException(
                status_code=409,
                detail="Only a failed or unconfirmed attempt with no provider dispatch can be retried."
            )
        if not (explicit_not_dispatched or explicit_4xx_rejection):
            raise HTTPException(
                status_code=409,
                detail="Retry blocked because the CRM cannot prove the provider did not dispatch this call. Check the call and callback records first.",
            )

        # Claim this old attempt before making a new provider request. This blocks
        # a double-click or a second browser tab from retrying the same row twice.
        retry_meta = raw.get("monitoring_retry") if isinstance(raw.get("monitoring_retry"), dict) else {}
        if retry_meta.get("started_at") or _normalize_provider_status(previous.status) in {"retrying", "retried", "retry_failed"}:
            raise HTTPException(status_code=409, detail="A retry has already been started for this call attempt. Review its newer attempt in Call Monitoring.")
        retry_started_at = datetime.now(timezone.utc).isoformat()
        previous.status = "retrying"
        previous.raw_response = {
            **raw,
            "monitoring_retry": {"started_at": retry_started_at, "started_by": str(self.ctx.user_uuid)},
        }
        if not previous.error_message:
            previous.error_message = "Provider explicitly confirmed that the outbound call was not dispatched."
        await self.session.commit()

        try:
            retry_result = await self.initiate_single_call(str(lead.id), retry_of_call_id=str(previous.id))
        except Exception as exc:
            previous.status = "retry_failed"
            retry_raw = previous.raw_response if isinstance(previous.raw_response, dict) else {}
            previous.raw_response = {
                **retry_raw,
                "monitoring_retry": {
                    **(retry_raw.get("monitoring_retry") if isinstance(retry_raw.get("monitoring_retry"), dict) else {}),
                    "finished_at": datetime.now(timezone.utc).isoformat(),
                    "state": "retry_request_failed",
                    "error": _safe_diagnostic_text(str(getattr(exc, "detail", "Retry request failed")), limit=300),
                },
            }
            await self.session.commit()
            raise

        previous.status = "retried"
        retry_raw = previous.raw_response if isinstance(previous.raw_response, dict) else {}
        previous.raw_response = {
            **retry_raw,
            "monitoring_retry": {
                **(retry_raw.get("monitoring_retry") if isinstance(retry_raw.get("monitoring_retry"), dict) else {}),
                "finished_at": datetime.now(timezone.utc).isoformat(),
                "state": "new_attempt_created",
                "new_crm_call_id": retry_result.get("crm_call_id"),
            },
        }
        await self.session.commit()
        retry_result["retry_of_call_id"] = str(previous.id)
        return retry_result

    async def get_call_state(self, call_id: str) -> dict[str, Any]:
        call_filter = or_(DakiniCall.dakini_call_id == call_id, DakiniCall.dakini_run_id == call_id)
        try:
            call_filter = or_(call_filter, DakiniCall.id == uuid.UUID(call_id))
        except (TypeError, ValueError):
            pass
        result = await self.session.execute(select(DakiniCall).where(
            DakiniCall.organization_id == self.ctx.tenant_uuid,
            call_filter,
        ))
        call = result.scalar_one_or_none()
        if not call:
            raise HTTPException(status_code=404, detail="Dakini call not found in this CRM organization")
        lead = await self.session.get(Lead, call.lead_id)
        if not lead or not await self._can_access_lead(lead):
            raise HTTPException(status_code=403, detail="You do not have permission to view this call")
        return await self._call_details(call)

    async def get_latest_lead_call(self, lead_id: str) -> dict[str, Any] | None:
        lead = await self._get_lead(lead_id)
        # The newest call may still lack a provider ID while awaiting callback,
        # or its callback may have been correlated only by Agent + phone number.
        # Always return the latest CRM call row rather than skipping it for an older
        # call that happens to have a provider ID.
        result = await self.session.execute(
            select(DakiniCall)
            .where(
                DakiniCall.organization_id == self.ctx.tenant_uuid,
                DakiniCall.lead_id == lead.id,
            )
            .order_by(DakiniCall.created_at.desc(), DakiniCall.id.desc())
            .limit(1)
        )
        call = result.scalar_one_or_none()
        if not call:
            return None
        detail = await self._call_details(call)
        # Include the current queue state separately, even when the latest visible
        # transcript belongs to the most recent call that actually received a call ID.
        # The newest attempt is authoritative. An older initiated/pending attempt
        # must not mask a newer reschedule/no-answer/failed callback.
        latest_status = _normalize_provider_status(call.status)
        latest_is_active = latest_status in ACTIVE_CALL_STATUSES
        detail["current_queue_status"] = call.status if latest_is_active else None
        detail["current_queue_batch_id"] = call.dakini_batch_id if latest_is_active else None
        detail["current_queue_active"] = bool(latest_is_active)
        return detail

    async def get_lead_call_statuses(self, lead_ids: list[str]) -> list[dict[str, Any]]:
        """Return persistent latest Dakini call status for a page of CRM leads."""
        try:
            ids = [uuid.UUID(value) for value in lead_ids]
        except (ValueError, TypeError) as exc:
            raise HTTPException(status_code=400, detail="One or more lead IDs are invalid") from exc
        if not ids:
            return []
        if len(set(ids)) != len(ids):
            ids = list(dict.fromkeys(ids))
        result = await self.session.execute(
            select(DakiniCall, Lead)
            .join(Lead, Lead.id == DakiniCall.lead_id)
            .where(
                DakiniCall.organization_id == self.ctx.tenant_uuid,
                Lead.organization_id == self.ctx.tenant_uuid,
                Lead.deleted_at.is_(None),
                DakiniCall.lead_id.in_(ids),
            )
            .order_by(DakiniCall.created_at.desc(), DakiniCall.id.desc())
        )
        by_lead: dict[str, list[tuple[DakiniCall, Lead]]] = {}
        for call, lead in result.all():
            if not await self._can_access_lead(lead):
                continue
            by_lead.setdefault(str(lead.id), []).append((call, lead))

        statuses: list[dict[str, Any]] = []
        for lead_id, rows in by_lead.items():
            latest_call, lead = rows[0]
            status = _normalize_provider_status(latest_call.status)
            callback_received = latest_call.webhook_received_at is not None
            has_customer_connection = _has_customer_connection(
                latest_call.status,
                latest_call.duration_seconds,
                latest_call.transcript_id,
                latest_call.recording_url,
            )
            # Never select an older pending row over the newest attempt. If the
            # latest attempt is rescheduled, the UI must show Rescheduled.
            is_active = status in ACTIVE_CALL_STATUSES
            awaiting_provider = bool(is_active and not callback_received and status in {
                "initiated", "webhook_accepted", "accepted", "awaiting_provider", "queued", "pending", "scheduled"
            })
            raw = latest_call.raw_response if isinstance(latest_call.raw_response, dict) else {}
            delivery = raw.get("delivery") if isinstance(raw.get("delivery"), dict) else {}
            provider_batch_id = (
                raw.get("_dakini_provider_batch_id") or raw.get("batch_id")
                or delivery.get("provider_batch_id")
            )
            raw_telephony = raw.get("telephony_data") if isinstance(raw.get("telephony_data"), dict) else {}
            provider_hangup_details = (
                raw.get("hangup_details") or raw.get("hangup_detail")
                or raw_telephony.get("hangup_details")
                or raw_telephony.get("hangup_detail")
            )
            attempt_count = sum(1 for call, _ in rows if call.webhook_received_at is not None)
            statuses.append({
                "lead_id": lead_id,
                "lead_name": lead.name,
                "has_ai_call": True,
                "has_callback": callback_received,
                "has_received_call": has_customer_connection,
                "customer_connection_confirmed": has_customer_connection,
                "call_attempt_count": attempt_count,
                "call_id": latest_call.dakini_call_id or latest_call.dakini_run_id,
                "provider_call_id": latest_call.dakini_call_id,
                "provider_run_id": latest_call.dakini_run_id,
                "provider_batch_id": provider_batch_id,
                "latest_received_call_id": (latest_call.dakini_call_id or latest_call.dakini_run_id) if callback_received else None,
                "latest_received_status": latest_call.status if callback_received else None,
                "batch_id": latest_call.dakini_batch_id,
                "status": latest_call.status or "unknown",
                "is_active": is_active,
                "is_awaiting_provider_confirmation": awaiting_provider,
                "is_queued_without_call_id": bool(is_active and not (latest_call.dakini_call_id or latest_call.dakini_run_id)),
                "transcript_saved": bool(latest_call.transcript_id),
                "analysis_saved": bool(latest_call.analyzed_at),
                "last_call_at": latest_call.created_at.isoformat() if latest_call.created_at else None,
                "last_received_at": latest_call.webhook_received_at.isoformat() if callback_received else None,
                "recording_url": latest_call.recording_url,
                "provider_hangup_details": str(provider_hangup_details)[:500] if provider_hangup_details else None,
                "error_message": (
                    _safe_diagnostic_text(str(latest_call.error_message), limit=300)
                    if latest_call.error_message else (str(provider_hangup_details)[:300] if provider_hangup_details else None)
                ),
            })
        return statuses

    async def poll_agent_call_logs(self, agent_id: str) -> dict[str, int]:
        raise HTTPException(status_code=410, detail="Dakini status is delivered by outbound webhooks; provider REST polling is disabled")

    async def _persist_call_log(
        self, call: DakiniCall, data: dict[str, Any], raw: dict[str, Any]
    ) -> None:
        """Persist the Dakini post-call event and create timeline activity.

        A post-call callback is the provider confirmation event. The activity is
        persisted even when the provider has no transcript in this callback; a
        later retry containing transcript text updates the same record.
        """
        telephony = data.get("telephony_data") if isinstance(data.get("telephony_data"), dict) else {}
        provider_status = (
            data.get("status") or data.get("call_status") or data.get("state")
            or telephony.get("status") or call.status
        )
        incoming_status = _normalize_provider_status(provider_status)
        previous_status = _normalize_provider_status(call.status)
        callback_raw = dict(raw) if isinstance(raw, dict) else {"_provider_payload": raw}

        # A terminal provider outcome for this call ID cannot be rolled back to
        # initiated/ringing by a delayed lifecycle callback. A reschedule/failed
        # result can only be upgraded to a successful conversation when the new
        # callback contains real conversation evidence.
        incoming_duration = (
            data.get("conversation_duration") or data.get("conversation_time")
            or data.get("call_duration") or data.get("duration")
            or telephony.get("duration") or telephony.get("conversation_time") or 0
        )
        try:
            if isinstance(incoming_duration, str) and ":" in incoming_duration:
                parts = [int(part) for part in incoming_duration.split(":")]
                incoming_duration_seconds = (parts[0] * 3600 + parts[1] * 60 + parts[2]) if len(parts) == 3 else ((parts[0] * 60 + parts[1]) if len(parts) == 2 else 0)
            else:
                incoming_duration_seconds = int(float(incoming_duration or 0))
        except (TypeError, ValueError):
            incoming_duration_seconds = 0
        incoming_transcript_value = (
            data.get("transcript") or data.get("transcript_text")
            or data.get("conversation_transcript") or data.get("transcription")
        )
        incoming_has_transcript = bool(
            incoming_transcript_value
            and (not isinstance(incoming_transcript_value, str) or incoming_transcript_value.strip())
        )
        incoming_recording = telephony.get("recording_url") or data.get("recording_url")
        incoming_has_evidence = incoming_duration_seconds > 0 or incoming_has_transcript or bool(str(incoming_recording or "").strip())
        existing_has_evidence = _has_customer_connection(
            call.status, call.duration_seconds, call.transcript_id, call.recording_url
        )
        keep_previous_status = (
            previous_status in TERMINAL_PROVIDER_STATUSES
            and (
                incoming_status in ACTIVE_CALL_STATUSES
                or (existing_has_evidence and not (incoming_status in PROVIDER_SUCCESS_STATUSES and incoming_has_evidence))
                or (previous_status in (RESCHEDULE_STATUSES | NO_ANSWER_STATUSES | FAILED_CALL_STATUSES)
                    and incoming_status in PROVIDER_SUCCESS_STATUSES and not incoming_has_evidence)
            )
        )
        effective_status = previous_status if keep_previous_status else incoming_status
        call.status = effective_status
        if keep_previous_status and incoming_status != previous_status:
            callback_raw["_crm_ignored_status_regression"] = {
                "incoming_status": incoming_status,
                "kept_status": previous_status,
            }

        previous_raw = call.raw_response if isinstance(call.raw_response, dict) else {}
        provider_batch_id = (
            data.get("batch_id") or data.get("dakini_batch_id")
            or previous_raw.get("_dakini_provider_batch_id")
            or previous_raw.get("batch_id")
        )
        if provider_batch_id:
            callback_raw["_dakini_provider_batch_id"] = str(provider_batch_id).strip()[:120]
        # Keep the initial dispatch acknowledgement and local trigger context
        # when later provider callbacks replace the latest raw callback payload.
        for preserved_key in ("trigger", "request", "delivery"):
            if preserved_key not in callback_raw and preserved_key in previous_raw:
                callback_raw[preserved_key] = previous_raw[preserved_key]
        call.raw_response = callback_raw
        call.synced_at = datetime.now(timezone.utc)
        call.webhook_received_at = datetime.now(timezone.utc)

        provider_call_id = data.get("call_id") or data.get("call_sid") or data.get("conversation_id")
        provider_run_id = data.get("run_id") or data.get("id")
        if provider_call_id and not call.dakini_call_id:
            call.dakini_call_id = str(provider_call_id).strip()[:120]
        if provider_run_id:
            call.dakini_run_id = str(provider_run_id).strip()[:120]

        from_number = telephony.get("from_number") or data.get("from_telephony_number") or data.get("from_number")
        if from_number:
            call.from_telephony_number = str(from_number)[:24]
        call.call_direction = "outbound"

        provider_diagnostic = (
            data.get("hangup_details") or data.get("hangup_detail")
            or data.get("hangup_reason") or data.get("failure_reason")
            or data.get("provider_error") or data.get("error_message")
            or telephony.get("hangup_details") or telephony.get("hangup_detail")
            or telephony.get("error")
        )
        if provider_diagnostic and str(provider_diagnostic).strip():
            call.error_message = _safe_diagnostic_text(str(provider_diagnostic), limit=500)

        lead_quality = data.get("lead_quality") or data.get("call_outcome")
        if lead_quality is not None and str(lead_quality).strip():
            call.lead_quality = str(lead_quality).strip()[:50]
        try:
            score = data.get("lead_quality_score")
            if score is not None:
                call.lead_quality_score = float(score)
        except (TypeError, ValueError):
            pass
        try:
            total_cost = data.get("total_cost")
            if total_cost is None and isinstance(data.get("cost_breakdown"), dict):
                total_cost = data["cost_breakdown"].get("total_cost")
            if total_cost is not None:
                call.total_cost = float(total_cost)
        except (TypeError, ValueError):
            pass

        recording_url = telephony.get("recording_url") or data.get("recording_url")
        if recording_url:
            call.recording_url = str(recording_url)[:1000]

        duration = (
            data.get("conversation_duration") or data.get("conversation_time")
            or data.get("call_duration") or data.get("duration")
            or telephony.get("duration") or telephony.get("conversation_time")
        )
        try:
            if duration is not None:
                if isinstance(duration, str) and ":" in duration:
                    parts = [int(part) for part in duration.split(":")]
                    if len(parts) == 3:
                        parsed_duration = max(0, parts[0] * 3600 + parts[1] * 60 + parts[2])
                    elif len(parts) == 2:
                        parsed_duration = max(0, parts[0] * 60 + parts[1])
                    else:
                        parsed_duration = 0
                else:
                    parsed_duration = max(0, int(float(duration)))
                # An enriched callback can add duration, but a sparse later
                # callback must not erase an already persisted conversation.
                call.duration_seconds = max(int(call.duration_seconds or 0), parsed_duration)
        except (TypeError, ValueError):
            pass

        def _parse_dt(value: Any) -> datetime:
            if isinstance(value, datetime):
                return value
            if isinstance(value, str):
                try:
                    parsed = datetime.fromisoformat(value.replace("Z", "+00:00"))
                    return parsed if parsed.tzinfo else parsed.replace(tzinfo=timezone.utc)
                except ValueError:
                    pass
            return datetime.now(timezone.utc)

        summary = data.get("summary") or data.get("call_summary") or data.get("analysis_summary") or ""
        outcome = data.get("call_outcome") or data.get("lead_quality") or call.status
        description_parts = [f"Dakini AI call status: {call.status or 'updated'}"]
        if outcome:
            description_parts.append(f"Outcome: {str(outcome)[:120]}")
        if summary:
            description_parts.append(f"Summary: {str(summary)[:1200]}")
        if call.lead_quality_score is not None:
            description_parts.append(f"Lead quality score: {call.lead_quality_score}")
        if call.duration_seconds:
            description_parts.append(f"Duration: {call.duration_seconds} seconds")
        if call.total_cost is not None:
            description_parts.append(f"Call cost: {call.total_cost}")
        description = "\n".join(description_parts)

        activity = await self.session.get(Activity, call.activity_id) if call.activity_id else None
        final_status = _normalize_provider_status(call.status)
        is_scheduled_activity = final_status in RESCHEDULE_STATUSES or final_status in ACTIVE_CALL_STATUSES
        schedule_value = data.get("scheduled_at") or data.get("schedule_at") or data.get("rescheduled_at")
        event_start = _parse_dt(schedule_value or data.get("initiated_at") or data.get("created_at"))
        event_end = None if is_scheduled_activity else _parse_dt(data.get("completed_at") or data.get("ended_at") or data.get("updated_at"))
        if final_status in RESCHEDULE_STATUSES or final_status in ACTIVE_CALL_STATUSES:
            activity_status = "scheduled"
            activity_subject = "Dakini AI Call · Rescheduled" if final_status in RESCHEDULE_STATUSES else "Dakini AI Call · Pending"
        elif final_status in NO_ANSWER_STATUSES:
            activity_status = "completed"
            activity_subject = "Dakini AI Call · No answer"
        elif final_status in FAILED_CALL_STATUSES:
            activity_status = "canceled" if final_status in {"cancelled", "canceled", "stopped", "aborted"} else "completed"
            activity_subject = "Dakini AI Call · Failed"
        elif (
            final_status in PROVIDER_SUCCESS_STATUSES
            and (incoming_has_evidence or call.transcript_id or call.recording_url or (call.duration_seconds or 0) > 0)
        ):
            activity_status = "completed"
            activity_subject = "Dakini AI Call"
        else:
            # Provider said completed/finished, but supplied no duration, transcript,
            # or recording. The attempt ended; customer conversation is unconfirmed.
            activity_status = "completed"
            activity_subject = "Dakini AI Call · Ended (connection unconfirmed)"
            description += "\nCustomer connection: unconfirmed (no duration, transcript, or recording evidence)."
        if activity is None:
            activity = Activity(
                organization_id=call.organization_id,
                lead_id=call.lead_id,
                user_id=call.created_by,
                type="call",
                subject=activity_subject,
                description=description,
                start_at=event_start,
                end_at=event_end,
                duration_seconds=call.duration_seconds,
                status=activity_status,
            )
            self.session.add(activity)
            await self.session.flush()
            call.activity_id = activity.id
        else:
            activity.subject = activity_subject
            activity.description = description
            activity.duration_seconds = call.duration_seconds
            activity.end_at = event_end
            activity.status = activity_status

        transcript_value = (
            data.get("transcript") or data.get("transcript_text")
            or data.get("conversation_transcript") or data.get("transcription")
        )
        transcript_text: str | None = None
        diarization: Any = data.get("diarization") or []
        if isinstance(transcript_value, dict):
            transcript_text = (
                transcript_value.get("text") or transcript_value.get("content")
                or transcript_value.get("full_transcript")
            )
            diarization = transcript_value.get("diarization") or diarization
            turns = transcript_value.get("turns") or transcript_value.get("segments")
            if not transcript_text and isinstance(turns, list):
                transcript_text = "\n".join(
                    f"{item.get('speaker') or item.get('role') or 'Speaker'}: "
                    f"{item.get('text') or item.get('content') or item.get('message') or ''}"
                    for item in turns if isinstance(item, dict)
                )
        elif isinstance(transcript_value, list):
            transcript_text = "\n".join(
                f"{item.get('speaker') or item.get('role') or 'Speaker'}: "
                f"{item.get('text') or item.get('content') or item.get('message') or ''}"
                if isinstance(item, dict) else str(item)
                for item in transcript_value
            )
        elif isinstance(transcript_value, str):
            transcript_text = transcript_value

        if isinstance(transcript_text, str) and transcript_text.strip():
            transcript = await self.session.get(CallTranscript, call.transcript_id) if call.transcript_id else None
            if transcript is None:
                transcript = CallTranscript(
                    organization_id=call.organization_id,
                    activity_id=activity.id,
                    external_call_id=str(call.dakini_call_id or call.dakini_run_id or call.id)[:100],
                    raw_text=transcript_text.strip(),
                    diarization=diarization if isinstance(diarization, list) else [],
                    recording_url=call.recording_url[:500] if call.recording_url else None,
                    duration_seconds=call.duration_seconds,
                )
                self.session.add(transcript)
                await self.session.flush()
                call.transcript_id = transcript.id
            else:
                transcript.raw_text = transcript_text.strip()
                transcript.diarization = diarization if isinstance(diarization, list) else []
                transcript.recording_url = call.recording_url[:500] if call.recording_url else None
                transcript.duration_seconds = call.duration_seconds

    async def _analyze_transcript(self, transcript: str, user_id: str | None = None) -> dict[str, Any]:
        if self.session is not None and hasattr(self.session, "scalar"):
            try:
                ai_key = await CredentialService(self.session).get_credential(
                    "ai_service",
                    "internal_api_key",
                    organization_id=self.ctx.tenant_uuid,
                    env_fallback=settings.AI_INTERNAL_API_KEY,
                )
            except CredentialRevokedError as exc:
                raise RuntimeError("AI internal service credential has been revoked") from exc
        else:
            ai_key = (settings.AI_INTERNAL_API_KEY or "").strip() or None
        if not ai_key:
            raise RuntimeError("AI_INTERNAL_API_KEY is not configured")
        url = settings.AI_SERVICE_URL.rstrip("/") + "/v1/ai/transcript-analysis"
        headers = {
            "X-AI-Service-Key": ai_key,
            "X-CRM-Tenant-Id": str(self.ctx.tenant_uuid),
            "X-CRM-User-Id": user_id or str(self.ctx.user_uuid),
            "X-CRM-User-Role": self.ctx.role,
        }
        async with httpx.AsyncClient(timeout=90.0) as client:
            response = await client.post(url, headers=headers, json={"transcript": transcript})
            response.raise_for_status()
            payload = response.json()
        outputs = payload.get("outputs") if isinstance(payload, dict) else None
        if not isinstance(outputs, dict):
            raise RuntimeError("Layer 5 returned an invalid analysis response")
        return outputs

    async def _call_details(self, call: DakiniCall) -> dict[str, Any]:
        """Return the call, persisted raw transcript, and latest manual AI analysis."""
        result = self._call_result(call, call.raw_response if isinstance(call.raw_response, dict) else {})
        transcript = await self.session.get(CallTranscript, call.transcript_id) if call.transcript_id else None
        result["transcript_text"] = transcript.raw_text if transcript else None
        result["diarization"] = transcript.diarization if transcript else None
        result["transcript_created_at"] = transcript.created_at.isoformat() if transcript and transcript.created_at else None
        analysis_result = None
        if transcript:
            analysis_query = await self.session.execute(
                select(CallAnalysis)
                .where(
                    CallAnalysis.organization_id == self.ctx.tenant_uuid,
                    CallAnalysis.transcript_id == transcript.id,
                    CallAnalysis.status == "completed",
                )
                .order_by(CallAnalysis.analyzed_at.desc(), CallAnalysis.created_at.desc())
                .limit(1)
            )
            analysis = analysis_query.scalar_one_or_none()
            if analysis:
                analysis_result = {
                    "summary": analysis.summary or {},
                    "improvements": analysis.improvements or {},
                    "sentiment": analysis.sentiment,
                    "call_outcome": analysis.call_outcome,
                    "status": analysis.status,
                    "analyzed_at": analysis.analyzed_at.isoformat() if analysis.analyzed_at else None,
                    "error_message": analysis.error_message,
                }
                result["analysis_saved"] = bool(analysis.analyzed_at and analysis.status == "completed")
        result["analysis_result"] = analysis_result
        return result

    async def manually_analyze_call(self, call_id: str) -> dict[str, Any]:
        """Analyze one stored Dakini transcript only after an authenticated user requests it."""
        call_query = await self.session.execute(
            select(DakiniCall).where(
                DakiniCall.organization_id == self.ctx.tenant_uuid,
                or_(DakiniCall.dakini_call_id == call_id, DakiniCall.dakini_run_id == call_id),
            )
        )
        call = call_query.scalar_one_or_none()
        if not call:
            raise HTTPException(status_code=404, detail="Dakini call not found in this CRM organization")
        lead = await self.session.get(Lead, call.lead_id)
        if not lead or lead.organization_id != self.ctx.tenant_uuid or not await self._can_access_lead(lead):
            raise HTTPException(status_code=403, detail="You do not have permission to analyse this call")
        if not call.transcript_id:
            raise HTTPException(status_code=409, detail="The call transcript has not been received yet")
        transcript = await self.session.get(CallTranscript, call.transcript_id)
        if not transcript or not transcript.raw_text.strip():
            raise HTTPException(status_code=409, detail="The call transcript is empty or unavailable")

        # Return an existing completed analysis rather than consuming provider quota again.
        if call.analyzed_at:
            return await self._call_details(call)
        completed_query = await self.session.execute(
            select(CallAnalysis).where(
                CallAnalysis.organization_id == self.ctx.tenant_uuid,
                CallAnalysis.transcript_id == transcript.id,
                CallAnalysis.status == "completed",
            ).order_by(CallAnalysis.analyzed_at.desc(), CallAnalysis.created_at.desc()).limit(1)
        )
        completed_analysis = completed_query.scalar_one_or_none()
        if completed_analysis:
            call.analyzed_at = completed_analysis.analyzed_at or datetime.now(timezone.utc)
            await self.session.commit()
            return await self._call_details(call)

        now = datetime.now(timezone.utc)
        call.analysis_attempts = int(call.analysis_attempts or 0) + 1
        call.analysis_last_attempt_at = now
        await self.session.commit()
        try:
            outputs = await self._analyze_transcript(transcript.raw_text, user_id=str(self.ctx.user_uuid))
        except httpx.HTTPStatusError as exc:
            call.error_message = f"Manual AI analysis failed (Layer 5 HTTP {exc.response.status_code}). {exc.response.text[:400]}"
            await self.session.commit()
            status_code = exc.response.status_code if exc.response.status_code in {400, 401, 403, 429} else 502
            raise HTTPException(status_code=status_code, detail=call.error_message) from exc
        except (httpx.HTTPError, RuntimeError) as exc:
            call.error_message = f"Manual AI analysis failed: {str(exc)[:450]}"
            await self.session.commit()
            raise HTTPException(status_code=502, detail=call.error_message) from exc

        summary = outputs.get("summary") if isinstance(outputs.get("summary"), dict) else outputs
        improvements = outputs.get("improvements") if isinstance(outputs.get("improvements"), (dict, list)) else {}
        existing = await self.session.execute(
            select(CallAnalysis).where(
                CallAnalysis.organization_id == self.ctx.tenant_uuid,
                CallAnalysis.transcript_id == transcript.id,
            ).order_by(CallAnalysis.created_at.desc()).limit(1)
        )
        analysis = existing.scalar_one_or_none()
        analysis_event = "UPDATE"
        if analysis and analysis.status == "completed" and analysis.analyzed_at:
            call.analyzed_at = analysis.analyzed_at
        else:
            if analysis:
                analysis.summary = summary or {}
                analysis.improvements = improvements or {}
                analysis.status = "completed"
                analysis.analyzed_by = self.ctx.user_uuid
                analysis.analyzed_at = now
                analysis.error_message = None
                analysis.model_version = "layer5-manual-transcript-analysis"
            else:
                analysis_event = "INSERT"
                analysis = CallAnalysis(
                    organization_id=call.organization_id,
                    activity_id=call.activity_id,
                    transcript_id=call.transcript_id,
                    external_call_id=str(call.dakini_call_id)[:100],
                    lead_id=call.lead_id,
                    analyzed_by=self.ctx.user_uuid,
                    sentiment=str(outputs.get("sentiment") or "neutral"),
                    call_outcome=str(outputs.get("call_outcome") or "") or None,
                    summary=summary or {},
                    improvements=improvements or {},
                    status="completed",
                    model_version="layer5-manual-transcript-analysis",
                    analyzed_at=now,
                )
                self.session.add(analysis)
                await self.session.flush()
            call.analyzed_at = now
        call.error_message = None
        product_interest = str(summary.get("product_interest") or "").strip()
        confidence = str(summary.get("product_interest_confidence") or "unknown").strip().lower()
        if product_interest and confidence in {"high", "medium"}:
            # A completed, user-requested transcript analysis can correct stale CRM
            # product data to the product the prospect actually expressed interest in.
            lead.interested_product = product_interest[:100]
        await self.session.commit()
        if analysis:
            await broadcast_tenant_mutation(
                call.organization_id,
                analysis_event,
                "call_analysis",
                {
                    "id": str(analysis.id),
                    "lead_id": str(call.lead_id),
                    "sentiment": analysis.sentiment,
                    "call_outcome": analysis.call_outcome,
                    "summary": analysis.summary or {},
                    "improvements": analysis.improvements or {},
                    "analyzed_by": str(self.ctx.user_uuid),
                },
            )
        if product_interest and confidence in {"high", "medium"}:
            await broadcast_tenant_mutation(
                call.organization_id,
                "UPDATE",
                "lead",
                {
                    "id": str(lead.id),
                    "interested_product": lead.interested_product,
                    "assigned_to": str(lead.assigned_to) if lead.assigned_to else None,
                },
            )
        return await self._call_details(call)

    @staticmethod
    def _call_result(call: DakiniCall, data: dict[str, Any]) -> dict[str, Any]:
        return {
            "crm_call_id": str(call.id),
            "call_id": call.dakini_call_id or call.dakini_run_id,
            "provider_call_id": call.dakini_call_id,
            "provider_run_id": call.dakini_run_id,
            "webhook_received_at": call.webhook_received_at.isoformat() if call.webhook_received_at else None,
            # provider_confirmed is retained for backward compatibility and means callback received only.
            "provider_confirmed": call.webhook_received_at is not None,
            "has_callback": call.webhook_received_at is not None,
            "has_received_call": _has_customer_connection(call.status, call.duration_seconds, call.transcript_id, call.recording_url),
            "customer_connection_confirmed": _has_customer_connection(call.status, call.duration_seconds, call.transcript_id, call.recording_url),
            "awaiting_provider_confirmation": call.webhook_received_at is None and _normalize_provider_status(call.status) in {"initiated", "webhook_accepted", "accepted", "awaiting_provider", "queued", "pending", "scheduled"},
            "lead_id": str(call.lead_id),
            "batch_id": call.dakini_batch_id,
            "provider_batch_id": (
                data.get("_dakini_provider_batch_id") or data.get("batch_id")
                or ((data.get("delivery") or {}).get("provider_batch_id") if isinstance(data.get("delivery"), dict) else None)
            ),
            "provider_hangup_details": (
                data.get("hangup_details") or data.get("hangup_detail")
                or ((data.get("telephony_data") or {}).get("hangup_details") if isinstance(data.get("telephony_data"), dict) else None)
                or ((data.get("telephony_data") or {}).get("hangup_detail") if isinstance(data.get("telephony_data"), dict) else None)
            ),
            "status": call.status,
            "transcript_saved": bool(call.transcript_id),
            "analysis_saved": bool(call.analyzed_at),
            "duration_seconds": call.duration_seconds,
            "recording_url": call.recording_url,
            "last_polled_at": call.last_polled_at.isoformat() if call.last_polled_at else None,
            "transcript_id": str(call.transcript_id) if call.transcript_id else None,
            "activity_id": str(call.activity_id) if call.activity_id else None,
            "analysis_attempts": call.analysis_attempts,
            "synced_at": call.synced_at.isoformat() if call.synced_at else None,
            "error_message": call.error_message,
            # Dakini post-call analytics are retained in raw_response and exposed
            # here so CRM screens can render qualification and billing details.
            "summary": data.get("summary"),
            "lead_quality": call.lead_quality or data.get("lead_quality"),
            "lead_quality_score": float(call.lead_quality_score) if call.lead_quality_score is not None else data.get("lead_quality_score"),
            "telephony_data": data.get("telephony_data") if isinstance(data.get("telephony_data"), dict) else None,
            "cost_breakdown": data.get("cost_breakdown") if isinstance(data.get("cost_breakdown"), dict) else None,
            "total_cost": float(call.total_cost) if call.total_cost is not None else data.get("total_cost"),
        }
