from types import SimpleNamespace
from unittest.mock import AsyncMock
import uuid

import httpx
import pytest
from fastapi import HTTPException

from backend.app.application.context import RequestContext
from backend.app.application.services.dakini_calling_service import DakiniCallingService, _phone
from backend.app.core.config import settings


def test_phone_normalization_uses_indian_country_code_for_ten_digits():
    assert _phone("98765 43210") == "+919876543210"
    assert _phone("+91 98765-43210") == "+919876543210"


def test_phone_match_key_preserves_international_country_code():
    assert DakiniCallingService._normal_phone_key("+91 98765-43210") == "919876543210"
    assert DakiniCallingService._normal_phone_key("+1 98765-43210") == "19876543210"


@pytest.mark.asyncio
async def test_inbound_webhook_uses_exact_dakini_contract(monkeypatch):
    monkeypatch.setattr(settings, "DAKINI_INBOUND_WEBHOOK_URL", "https://webhook.dakini-ai.com/auth/agent-12345/unique-batch")
    captured = {}

    def handler(request: httpx.Request):
        captured["url"] = str(request.url)
        captured["json"] = request.read().decode()
        return httpx.Response(200, json={"success": True, "message": "Call queued"})

    async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as client:
        service = DakiniCallingService(SimpleNamespace(), SimpleNamespace(), client=client)
        result = await service._trigger_inbound_webhook(
            agent_id="agent-12345", to_number="+919876543210", from_number="+911234567890"
        )

    assert captured["url"] == "https://webhook.dakini-ai.com/auth/agent-12345/unique-batch"
    assert '"agent_id":"agent-12345"' in captured["json"]
    assert '"reciver_phone_number":"+919876543210"' in captured["json"]
    assert '"from_telephony_number":"+911234567890"' in captured["json"]
    assert "recipient_phone_number" not in captured["json"]
    assert result["http_status"] == 200


@pytest.mark.asyncio
async def test_inbound_webhook_rejects_non_2xx(monkeypatch):
    monkeypatch.setattr(settings, "DAKINI_INBOUND_WEBHOOK_URL", "https://webhook.dakini-ai.com/auth/agent-12345/unique-batch")
    async with httpx.AsyncClient(transport=httpx.MockTransport(lambda request: httpx.Response(401))) as client:
        service = DakiniCallingService(SimpleNamespace(), SimpleNamespace(), client=client)
        with pytest.raises(HTTPException) as exc_info:
            await service._trigger_inbound_webhook(
                agent_id="agent-12345", to_number="+919876543210", from_number="+911234567890"
            )
    assert exc_info.value.status_code == 502
    assert "HTTP 401" in exc_info.value.detail


@pytest.mark.asyncio
async def test_inbound_webhook_403_captures_sanitized_provider_diagnostics(monkeypatch, caplog):
    monkeypatch.setattr(settings, "DAKINI_INBOUND_WEBHOOK_URL", "https://webhook.dakini-ai.com/auth/agent-12345/unique-batch")
    request_id = "4f7f0d92-8d7c-4cf1-87df-16f9d2dce111"
    provider_body = {
        "error": {
            "code": "CALLER_ID_NOT_VERIFIED",
            "message": "Caller ID +919876543210 is not verified",
            "secret": "provider-secret-must-not-appear",
            "webhook_url": "https://example.com/private?token=do-not-log",
        }
    }

    def handler(request: httpx.Request):
        return httpx.Response(
            403,
            json=provider_body,
            headers={
                "X-Request-ID": request_id,
                "Content-Type": "application/json",
                "Set-Cookie": "session=must-not-be-logged",
                "Authorization": "Bearer must-not-be-logged",
            },
        )

    async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as client:
        service = DakiniCallingService(SimpleNamespace(), SimpleNamespace(), client=client)
        with pytest.raises(HTTPException) as exc_info:
            await service._trigger_inbound_webhook(
                agent_id="agent-12345", to_number="+919876543210", from_number="+911234567890"
            )

    assert exc_info.value.status_code == 502
    assert "HTTP 403" in exc_info.value.detail
    assert "CALLER_ID_NOT_VERIFIED" in exc_info.value.detail
    assert request_id in exc_info.value.detail

    logs = caplog.text
    assert "CALLER_ID_NOT_VERIFIED" in logs
    assert "[REDACTED_PHONE]" in logs
    assert "provider-secret-must-not-appear" not in logs
    assert "do-not-log" not in logs
    assert "must-not-be-logged" not in logs
    assert "+919876543210" not in logs


@pytest.mark.asyncio
async def test_inbound_webhook_http_200_with_success_false_is_rejected(monkeypatch, caplog):
    monkeypatch.setattr(settings, "DAKINI_INBOUND_WEBHOOK_URL", "https://webhook.dakini-ai.com/auth/agent-12345/unique-batch")

    def handler(request: httpx.Request):
        return httpx.Response(200, json={
            "success": False,
            "status": "failed",
            "message": "Agent rejected call request",
            "code": "AGENT_NOT_READY",
        })

    async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as client:
        service = DakiniCallingService(SimpleNamespace(), SimpleNamespace(), client=client)
        with pytest.raises(HTTPException) as exc_info:
            await service._trigger_inbound_webhook(
                agent_id="agent-12345", to_number="+919876543210", from_number="+911234567890"
            )

    assert exc_info.value.status_code == 502
    assert "AGENT_NOT_READY" in exc_info.value.detail
    assert "did not accept" in exc_info.value.detail
    assert "AGENT_NOT_READY" in caplog.text
    assert "+919876543210" not in caplog.text
    assert "+911234567890" not in caplog.text


@pytest.mark.asyncio
async def test_inbound_webhook_http_200_without_provider_id_is_accepted_but_unconfirmed(monkeypatch):
    monkeypatch.setattr(settings, "DAKINI_INBOUND_WEBHOOK_URL", "https://webhook.dakini-ai.com/auth/agent-12345/unique-batch")

    async with httpx.AsyncClient(
        transport=httpx.MockTransport(lambda request: httpx.Response(200, json={"success": True, "message": "Webhook received"}))
    ) as client:
        service = DakiniCallingService(SimpleNamespace(), SimpleNamespace(), client=client)
        result = await service._trigger_inbound_webhook(
            agent_id="agent-12345", to_number="+919876543210", from_number="+911234567890"
        )

    assert result["http_status"] == 200
    assert result["accepted"] is True
    assert result["ack_state"] == "webhook_accepted"
    assert result["provider_call_id"] is None
    assert result["provider_run_id"] is None


@pytest.mark.asyncio
async def test_inbound_webhook_http_200_extracts_provider_call_and_run_ids(monkeypatch):
    monkeypatch.setattr(settings, "DAKINI_INBOUND_WEBHOOK_URL", "https://webhook.dakini-ai.com/auth/agent-12345/unique-batch")

    async with httpx.AsyncClient(
        transport=httpx.MockTransport(lambda request: httpx.Response(200, json={
            "success": True,
            "data": {"id": "provider-call-123", "run_id": "provider-run-456", "call_id": "provider-call-123"},
        }))
    ) as client:
        service = DakiniCallingService(SimpleNamespace(), SimpleNamespace(), client=client)
        result = await service._trigger_inbound_webhook(
            agent_id="agent-12345", to_number="+919876543210", from_number="+911234567890"
        )

    assert result["provider_call_id"] == "provider-call-123"
    assert result["provider_run_id"] == "provider-run-456"
    assert result["acknowledgement"]["success"] is True


@pytest.mark.asyncio
async def test_inbound_webhook_nested_success_false_overrides_outer_success(monkeypatch):
    monkeypatch.setattr(settings, "DAKINI_INBOUND_WEBHOOK_URL", "https://webhook.dakini-ai.com/auth/agent-12345/unique-batch")

    async with httpx.AsyncClient(
        transport=httpx.MockTransport(lambda request: httpx.Response(200, json={
            "success": True,
            "message": "Webhook received",
            "data": {"success": False, "status": "rejected", "error": "Agent is not ready", "code": "AGENT_NOT_READY"},
        }))
    ) as client:
        service = DakiniCallingService(SimpleNamespace(), SimpleNamespace(), client=client)
        with pytest.raises(HTTPException) as exc_info:
            await service._trigger_inbound_webhook(
                agent_id="agent-12345", to_number="+919876543210", from_number="+911234567890"
            )

    assert exc_info.value.status_code == 502
    assert "AGENT_NOT_READY" in exc_info.value.detail
    assert "Agent is not ready" in exc_info.value.detail


@pytest.mark.asyncio
async def test_inbound_webhook_extracts_nested_provider_batch_id(monkeypatch):
    monkeypatch.setattr(settings, "DAKINI_INBOUND_WEBHOOK_URL", "https://webhook.dakini-ai.com/auth/agent-12345/unique-batch")

    async with httpx.AsyncClient(transport=httpx.MockTransport(lambda request: httpx.Response(200, json={
        "success": True,
        "response": {"data": {"success": True, "batch_id": "provider-batch-789"}},
    }))) as client:
        service = DakiniCallingService(SimpleNamespace(), SimpleNamespace(), client=client)
        result = await service._trigger_inbound_webhook(
            agent_id="agent-12345", to_number="+919876543210", from_number="+911234567890"
        )

    assert result["provider_batch_id"] == "provider-batch-789"


@pytest.mark.asyncio
async def test_persist_call_log_reads_documented_conversation_time_and_nested_status():
    import uuid
    from backend.app.data.models.activity import Activity

    class FakeSession:
        def __init__(self):
            self.added = []
        async def get(self, model, record_id):
            return None
        def add(self, record):
            self.added.append(record)
        async def flush(self):
            for record in self.added:
                if isinstance(record, Activity) and record.id is None:
                    record.id = uuid.uuid4()

    fake_session = FakeSession()
    call = SimpleNamespace(
        id=uuid.uuid4(), organization_id=uuid.uuid4(), lead_id=uuid.uuid4(), created_by=None,
        activity_id=None, status="webhook_accepted", raw_response=None, synced_at=None,
        webhook_received_at=None, dakini_call_id=None, dakini_run_id=None,
        from_telephony_number=None, call_direction=None, lead_quality=None,
        lead_quality_score=None, total_cost=None, recording_url=None,
        duration_seconds=0, transcript_id=None,
    )
    service = DakiniCallingService(fake_session, SimpleNamespace())
    await service._persist_call_log(
        call,
        {"id": "provider-call-123", "agent_id": "agent-1", "conversation_time": 42.8,
         "telephony_data": {"status": "completed", "from_number": "+911234567890"}},
        {"id": "provider-call-123"},
    )
    assert call.status == "completed"
    # Dakini's generic `id` field is a run ID; only `call_id` belongs in
    # dakini_call_id. Keep the two provider identifiers distinct.
    assert call.dakini_call_id is None
    assert call.dakini_run_id == "provider-call-123"
    assert call.duration_seconds == 42
    assert call.from_telephony_number == "+911234567890"
    assert call.webhook_received_at is not None
    assert call.activity_id is not None
    assert fake_session.added
    assert fake_session.added[0].subject == "Dakini AI Call"
    assert fake_session.added[0].status == "completed"


@pytest.mark.asyncio
async def test_pending_phone_lookup_detects_same_number_without_exposing_tenant():
    existing = SimpleNamespace(
        phone_number="+919876543210", raw_response={"delivery": {"accepted": True}},
        webhook_received_at=None, status="initiated", error_message=None,
        synced_at=None,
    )
    class Result:
        def scalars(self):
            return self
        def all(self):
            return [existing]
    session = SimpleNamespace(execute=AsyncMock(return_value=Result()))
    service = DakiniCallingService(session, SimpleNamespace())
    matches = await service._find_pending_agent_phone_calls("agent-1", "+91 98765-43210")
    assert matches == [existing]


@pytest.mark.asyncio
async def test_stale_initiated_call_is_closed_after_configured_timeout(db_session, seed_data, monkeypatch):
    from datetime import datetime, timedelta, timezone
    from backend.app.data.models.lead import Lead
    from backend.app.data.models.dakini_calling import DakiniCall

    monkeypatch.setattr(settings, "DAKINI_INITIATED_TIMEOUT_MINUTES", 15)
    lead = Lead(
        organization_id=seed_data["tenant_a"].id, name="Stale Initiated Lead",
        phone="+919876543210", status="New", score=0,
    )
    db_session.add(lead)
    await db_session.flush()
    stale = DakiniCall(
        organization_id=seed_data["tenant_a"].id, lead_id=lead.id,
        created_by=seed_data["owner_a"].id, agent_id="agent-stale",
        phone_number="+919876543210", status="initiated",
        created_at=datetime.now(timezone.utc) - timedelta(minutes=30),
        raw_response={"trigger": "crm_outbound_request"},
    )
    accepted = DakiniCall(
        organization_id=seed_data["tenant_a"].id, lead_id=lead.id,
        created_by=seed_data["owner_a"].id, agent_id="agent-stale",
        phone_number="+919876543210", status="webhook_accepted",
        created_at=datetime.now(timezone.utc) - timedelta(days=3),
        raw_response={"delivery": {"accepted": True}},
    )
    db_session.add_all([stale, accepted])
    await db_session.commit()

    ctx = RequestContext(
        user_id=str(seed_data["owner_a"].id), tenant_id=str(seed_data["tenant_a"].id), role="owner"
    )
    service = DakiniCallingService(db_session, ctx)
    changed = await service._expire_stale_initiated_calls(agent_id="agent-stale", phone="+919876543210")
    assert changed == 1
    await db_session.refresh(stale)
    await db_session.refresh(accepted)
    assert stale.status == "failed"
    assert "outcome may be unknown" in stale.error_message
    assert accepted.status == "webhook_accepted"


@pytest.mark.asyncio
async def test_inbound_webhook_documented_id_is_stored_as_run_id(monkeypatch):
    monkeypatch.setattr(settings, "DAKINI_INBOUND_WEBHOOK_URL", "https://webhook.dakini-ai.com/auth/agent-12345/unique-batch")
    async with httpx.AsyncClient(transport=httpx.MockTransport(lambda request: httpx.Response(200, json={
        "success": True, "data": {"id": "run_doc_001", "run_id": "run_doc_001"}
    }))) as client:
        service = DakiniCallingService(SimpleNamespace(), SimpleNamespace(), client=client)
        result = await service._trigger_inbound_webhook(
            agent_id="agent-12345", to_number="+919876543210", from_number="+911234567890"
        )
    assert result["provider_call_id"] is None
    assert result["provider_run_id"] == "run_doc_001"


@pytest.mark.asyncio
async def test_persist_reschedule_is_not_reported_as_completed_call():
    import uuid
    from backend.app.data.models.activity import Activity
    from backend.app.application.services.dakini_calling_service import _has_customer_connection

    class FakeSession:
        def __init__(self):
            self.added = []
        async def get(self, model, record_id):
            return None
        def add(self, record):
            self.added.append(record)
        async def flush(self):
            for record in self.added:
                if isinstance(record, Activity) and record.id is None:
                    record.id = uuid.uuid4()

    session = FakeSession()
    call = SimpleNamespace(
        id=uuid.uuid4(), organization_id=uuid.uuid4(), lead_id=uuid.uuid4(), created_by=None,
        activity_id=None, status="webhook_accepted", raw_response=None, synced_at=None,
        webhook_received_at=None, dakini_call_id=None, dakini_run_id=None,
        from_telephony_number="+917971441926", call_direction="outbound", lead_quality=None,
        lead_quality_score=None, total_cost=None, recording_url=None,
        duration_seconds=0, transcript_id=None,
    )
    service = DakiniCallingService(session, SimpleNamespace())
    await service._persist_call_log(
        call,
        {
            "status": "reschedule",
            "call_id": "provider-call-reschedule-1",
            "batch_id": "provider-batch-1",
            "to_number": "+917904003836",
            "from_number": "",
            "initiated_at": "2026-12-01T10:02:00.906Z",
            "ended_at": "2026-12-01T10:02:00.906Z",
            "call_duration": 0,
            "transcript": "",
            "recording_url": "",
            "hangup_details": "",
        },
        {"status": "reschedule"},
    )

    activity = session.added[0]
    assert call.status == "reschedule"
    assert call.dakini_call_id == "provider-call-reschedule-1"
    assert call.raw_response["_dakini_provider_batch_id"] == "provider-batch-1"
    assert call.duration_seconds == 0
    assert call.from_telephony_number == "+917971441926"
    assert activity.subject == "Dakini AI Call · Rescheduled"
    assert activity.status == "scheduled"
    assert _has_customer_connection(call.status, call.duration_seconds, call.transcript_id, call.recording_url) is False


@pytest.mark.asyncio
async def test_late_initiated_callback_does_not_regress_reschedule_status():
    import uuid
    from backend.app.data.models.activity import Activity

    class FakeSession:
        def __init__(self):
            self.added = []
        async def get(self, model, record_id):
            return None
        def add(self, record):
            self.added.append(record)
        async def flush(self):
            for record in self.added:
                if isinstance(record, Activity) and record.id is None:
                    record.id = uuid.uuid4()

    session = FakeSession()
    call = SimpleNamespace(
        id=uuid.uuid4(), organization_id=uuid.uuid4(), lead_id=uuid.uuid4(), created_by=None,
        activity_id=None, status="reschedule", raw_response={"status": "reschedule"}, synced_at=None,
        webhook_received_at=None, dakini_call_id="provider-call-1", dakini_run_id=None,
        from_telephony_number=None, call_direction="outbound", lead_quality=None,
        lead_quality_score=None, total_cost=None, recording_url=None,
        duration_seconds=0, transcript_id=None,
    )
    service = DakiniCallingService(session, SimpleNamespace())
    await service._persist_call_log(
        call,
        {"status": "initiated", "call_id": "provider-call-1", "call_duration": 0},
        {"status": "initiated"},
    )
    assert call.status == "reschedule"
    assert call.raw_response["_crm_ignored_status_regression"]["incoming_status"] == "initiated"


@pytest.mark.asyncio
async def test_malformed_saved_webhook_url_is_rejected_before_network_request():
    called = False

    def handler(_request: httpx.Request):
        nonlocal called
        called = True
        return httpx.Response(200, json={"success": True})

    async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as client:
        service = DakiniCallingService(SimpleNamespace(), SimpleNamespace(), client=client)
        malformed_url = (
            "https://webhook.dakini-ai.com/auth/"
            "agent-12345/unique-batch DAKINI_AGENT_ID=agent-12345"
        )
        with pytest.raises(HTTPException) as exc:
            await service._trigger_inbound_webhook(
                agent_id="agent-12345", to_number="+919876543210",
                from_number="+911234567890", webhook_url=malformed_url,
            )

    assert exc.value.status_code == 422
    assert "paste the exact url" in exc.value.detail.lower()
    assert called is False
