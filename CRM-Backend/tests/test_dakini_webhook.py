import hashlib

import pytest
from sqlalchemy import select, func

from backend.app.core.config import settings
from backend.app.data.models.activity import Activity, CallTranscript
from backend.app.data.models.dakini_calling import DakiniAgentIntegration, DakiniCall, DakiniWebhookEvent


@pytest.mark.asyncio
async def test_dakini_webhook_persists_call_analytics_and_is_retry_safe(
    client, db_session, seed_data, monkeypatch
):
    monkeypatch.setattr(settings, "DAKINI_WEBHOOK_SECRET", "test-dakini-shared-secret")
    monkeypatch.setattr(settings, "DAKINI_WEBHOOK_SECRET_HEADER", "X-Dakini-Webhook-Secret")

    from backend.app.data.models.lead import Lead
    crm_lead = Lead(
        organization_id=seed_data["tenant_a"].id,
        name="Webhook Test Lead",
        phone="+919876543210",
        status="New",
        score=0,
    )
    db_session.add(crm_lead)
    await db_session.flush()
    call = DakiniCall(
        organization_id=seed_data["tenant_a"].id,
        lead_id=crm_lead.id,
        created_by=seed_data["owner_a"].id,
        dakini_call_id=None,
        dakini_run_id=None,
        agent_id="agent_qualification_001",
        phone_number="+919876543210",
        status="initiated",
    )
    db_session.add(call)
    await db_session.commit()

    payload = {
        "id": "run_webhook_test_001",
        "run_id": "run_webhook_test_001",
        "auth_id": "workspace_123",
        "agent_id": "agent_qualification_001",
        "status": "completed",
        "conversation_time": 45.2,
        "total_cost": 0.15,
        "summary": "Customer is interested and requested a brochure.",
        "lead_quality": "Hot",
        "lead_quality_score": "9.0",
        "transcript": "Agent: Hello. Customer: Please send the brochure.",
        "telephony_data": {
            "call_type": "outbound",
            "status": "completed",
            "from_number": "+18005550199",
            "to_number": "+919876543210",
            "duration": 45,
            "recording_url": "https://recordings.example.test/call.mp3",
        },
        "cost_breakdown": {
            "total_cost": 0.15,
            "llm_spending": 0.05,
            "stt_spending": 0.03,
            "tts_spending": 0.05,
            "telephony_spending": 0.02,
        },
    }
    headers = {"X-Dakini-Webhook-Secret": "test-dakini-shared-secret"}

    first = await client.post("/v1/dakini-calling/webhook", json=payload, headers=headers)
    assert first.status_code == 200, first.text
    assert first.json()["status"] == "processed"
    assert first.json()["transcript_saved"] is True
    assert first.json()["recording_saved"] is True

    # A provider retry must update the same call/transcript instead of creating duplicates.
    second = await client.post("/v1/dakini-calling/webhook", json=payload, headers=headers)
    assert second.status_code == 200, second.text
    assert second.json()["status"] == "duplicate"

    await db_session.refresh(call)
    assert call.status == "completed"
    assert call.duration_seconds == 45
    assert call.recording_url == "https://recordings.example.test/call.mp3"
    assert call.raw_response["lead_quality"] == "Hot"
    assert call.raw_response["cost_breakdown"]["llm_spending"] == 0.05
    assert call.dakini_call_id is None
    assert call.dakini_run_id == "run_webhook_test_001"
    assert call.webhook_received_at is not None
    assert call.from_telephony_number == "+18005550199"
    assert call.call_direction == "outbound"
    assert call.lead_quality == "Hot"
    assert float(call.lead_quality_score) == 9.0
    assert float(call.total_cost) == 0.15

    event_count = await db_session.scalar(select(func.count()).select_from(DakiniWebhookEvent))
    assert event_count == 1

    transcript_count = await db_session.scalar(select(func.count()).select_from(CallTranscript))
    activity_count = await db_session.scalar(select(func.count()).select_from(Activity).where(Activity.subject == "Dakini AI Call"))
    assert transcript_count == 1
    assert activity_count == 1


@pytest.mark.asyncio
async def test_dakini_webhook_rejects_missing_or_invalid_secret(client, monkeypatch):
    monkeypatch.setattr(settings, "DAKINI_WEBHOOK_SECRET", "expected-secret")
    monkeypatch.setattr(settings, "DAKINI_WEBHOOK_SECRET_HEADER", "X-Dakini-Webhook-Secret")

    missing = await client.post("/v1/dakini-calling/webhook", json={"id": "run-1", "agent_id": "agent-1"})
    invalid = await client.post(
        "/v1/dakini-calling/webhook",
        json={"id": "run-1", "agent_id": "agent-1"},
        headers={"X-Dakini-Webhook-Secret": "wrong"},
    )
    assert missing.status_code == 401
    assert invalid.status_code == 401
    query_token = await client.post(
        "/v1/dakini-calling/webhook?token=expected-secret",
        json={"id": "run-1", "agent_id": "agent-1"},
    )
    assert query_token.status_code == 401


@pytest.mark.asyncio
async def test_dakini_webhook_rejects_agent_mismatch(client, db_session, seed_data, monkeypatch):
    monkeypatch.setattr(settings, "DAKINI_WEBHOOK_SECRET", "test-dakini-shared-secret")
    monkeypatch.setattr(settings, "DAKINI_WEBHOOK_SECRET_HEADER", "X-Dakini-Webhook-Secret")
    from backend.app.data.models.lead import Lead

    crm_lead = Lead(
        organization_id=seed_data["tenant_a"].id,
        name="Webhook Mismatch Lead",
        phone="+919876543210",
        status="New",
        score=0,
    )
    db_session.add(crm_lead)
    await db_session.flush()
    db_session.add(DakiniCall(
        organization_id=seed_data["tenant_a"].id,
        lead_id=crm_lead.id,
        dakini_call_id=None,
        dakini_run_id="run_agent_mismatch_001",
        agent_id="agent-real",
        phone_number="+919876543210",
        status="initiated",
    ))
    await db_session.commit()

    response = await client.post(
        "/v1/dakini-calling/webhook",
        json={"id": "run_agent_mismatch_001", "agent_id": "agent-other", "status": "completed"},
        headers={"X-Dakini-Webhook-Secret": "test-dakini-shared-secret"},
    )
    assert response.status_code == 403


@pytest.mark.asyncio
async def test_dakini_webhook_links_one_unmatched_batch_placeholder_by_agent_and_phone(
    client, db_session, seed_data, monkeypatch
):
    monkeypatch.setattr(settings, "DAKINI_WEBHOOK_SECRET", "test-dakini-shared-secret")
    monkeypatch.setattr(settings, "DAKINI_WEBHOOK_SECRET_HEADER", "X-Dakini-Webhook-Secret")
    from backend.app.data.models.lead import Lead

    crm_lead = Lead(
        organization_id=seed_data["tenant_a"].id,
        name="Batch Placeholder Lead",
        phone="+919876543210",
        status="New",
        score=0,
    )
    db_session.add(crm_lead)
    await db_session.flush()
    placeholder = DakiniCall(
        organization_id=seed_data["tenant_a"].id,
        lead_id=crm_lead.id,
        dakini_batch_id="batch-placeholder-001",
        agent_id="agent-batch-001",
        phone_number="+919876543210",
        status="pending",
    )
    db_session.add(placeholder)
    await db_session.commit()

    response = await client.post(
        "/v1/dakini-calling/webhook",
        json={
            "id": "run_batch_call_001",
            "run_id": "run_batch_call_001",
            "agent_id": "agent-batch-001",
            "batch_id": "batch-placeholder-001",
            "status": "completed",
            "conversation_time": 30.5,
            "telephony_data": {"to_number": "+919876543210", "duration": 30},
            "transcript": "Customer: I am interested.",
        },
        headers={"X-Dakini-Webhook-Secret": "test-dakini-shared-secret"},
    )
    assert response.status_code == 200, response.text
    await db_session.refresh(placeholder)
    assert placeholder.dakini_call_id is None
    assert placeholder.dakini_run_id == "run_batch_call_001"
    assert placeholder.dakini_batch_id == "batch-placeholder-001"
    assert placeholder.duration_seconds == 30
    assert placeholder.status == "completed"


@pytest.mark.asyncio
async def test_dakini_webhook_matches_run_id_when_provider_call_id_is_not_in_ack(client, db_session, seed_data, monkeypatch):
    monkeypatch.setattr(settings, "DAKINI_WEBHOOK_SECRET", "test-dakini-shared-secret")
    monkeypatch.setattr(settings, "DAKINI_WEBHOOK_SECRET_HEADER", "X-Dakini-Webhook-Secret")
    from backend.app.data.models.lead import Lead

    lead = Lead(
        organization_id=seed_data["tenant_a"].id, name="Run ID Only Lead",
        phone="+919876543210", status="New", score=0,
    )
    db_session.add(lead)
    await db_session.flush()
    call = DakiniCall(
        organization_id=seed_data["tenant_a"].id, lead_id=lead.id,
        created_by=seed_data["owner_a"].id, dakini_call_id=None,
        dakini_run_id="provider-run-only-456", agent_id="agent-run-only",
        phone_number="+919876543210", from_telephony_number="+911234567890",
        call_direction="outbound", status="webhook_accepted",
    )
    db_session.add(call)
    await db_session.commit()

    response = await client.post(
        "/v1/dakini-calling/webhook",
        json={
            "run_id": "provider-run-only-456",
            "agent_id": "agent-run-only",
            "status": "completed",
            "telephony_data": {"call_type": "outbound", "to_number": "+919876543210", "duration": 22},
            "transcript": "Agent: Hello. Customer: Yes.",
        },
        headers={"X-Dakini-Webhook-Secret": "test-dakini-shared-secret"},
    )
    assert response.status_code == 200, response.text
    assert response.json()["provider_confirmed"] is True

    await db_session.refresh(call)
    assert call.status == "completed"
    assert call.dakini_run_id == "provider-run-only-456"
    assert call.webhook_received_at is not None
    assert call.transcript_id is not None


@pytest.mark.asyncio
async def test_inbound_callback_keeps_crm_initiated_call_direction_outbound(
    client, db_session, seed_data, monkeypatch
):
    monkeypatch.setattr(settings, "DAKINI_WEBHOOK_SECRET", "test-dakini-shared-secret")
    monkeypatch.setattr(settings, "DAKINI_WEBHOOK_SECRET_HEADER", "X-Dakini-Webhook-Secret")
    from backend.app.data.models.lead import Lead

    lead = Lead(
        organization_id=seed_data["tenant_a"].id, name="CRM Outbound Direction Lead",
        phone="+919876543210", status="New", score=0,
    )
    db_session.add(lead)
    await db_session.flush()
    call = DakiniCall(
        organization_id=seed_data["tenant_a"].id, lead_id=lead.id,
        created_by=seed_data["owner_a"].id, dakini_call_id="crm-outbound-direction-001",
        agent_id="agent-direction-test", phone_number="+919876543210",
        call_direction="outbound", status="webhook_accepted",
    )
    db_session.add(call)
    await db_session.commit()

    response = await client.post(
        "/v1/dakini-calling/webhook",
        json={
            "id": "crm-outbound-direction-001",
            "agent_id": "agent-direction-test",
            "status": "completed",
            "telephony_data": {"call_type": "inbound", "to_number": "+919876543210", "duration": 12},
            "transcript": "Agent: Hello. Customer: Hi.",
        },
        headers={"X-Dakini-Webhook-Secret": "test-dakini-shared-secret"},
    )
    assert response.status_code == 200, response.text
    await db_session.refresh(call)
    assert call.call_direction == "outbound"


@pytest.mark.asyncio
async def test_nested_callback_without_provider_ids_matches_unique_agent_phone_and_creates_activity(
    client, db_session, seed_data, monkeypatch
):
    """Dakini may send an enveloped callback without call/run IDs; unique Agent+phone must correlate."""
    monkeypatch.setattr(settings, "DAKINI_WEBHOOK_SECRET", "test-dakini-shared-secret")
    monkeypatch.setattr(settings, "DAKINI_WEBHOOK_SECRET_HEADER", "X-Dakini-Webhook-Secret")
    from backend.app.data.models.lead import Lead

    lead = Lead(
        organization_id=seed_data["tenant_a"].id,
        name="Nested ID-less Callback Lead",
        phone="+919876543210",
        status="New",
        score=0,
    )
    db_session.add(lead)
    await db_session.flush()
    call = DakiniCall(
        organization_id=seed_data["tenant_a"].id,
        lead_id=lead.id,
        created_by=seed_data["owner_a"].id,
        dakini_call_id=None,
        dakini_run_id=None,
        agent_id="agent-idless-nested",
        phone_number="+919876543210",
        call_direction="outbound",
        status="webhook_accepted",
    )
    db_session.add(call)
    await db_session.commit()

    response = await client.post(
        "/v1/dakini-calling/webhook",
        json={
            "event": {
                "data": {
                    "agent_id": "agent-idless-nested",
                    "status": "completed",
                    "summary": "Customer requested a follow-up quotation.",
                    "telephony_data": {
                        "to_number": "9876543210",
                        "duration": 38,
                        "recording_url": "https://recordings.example.test/idless.mp3",
                    },
                }
            }
        },
        headers={"X-Dakini-Webhook-Secret": "test-dakini-shared-secret"},
    )
    assert response.status_code == 200, response.text
    assert response.json()["status"] == "processed"
    assert response.json()["provider_confirmed"] is True
    assert response.json()["lead_id"] == str(lead.id)

    # An exact provider retry without a call ID must still be idempotent after
    # the first callback has moved the CRM call out of the pending state.
    retry = await client.post(
        "/v1/dakini-calling/webhook",
        json={
            "event": {
                "data": {
                    "agent_id": "agent-idless-nested",
                    "status": "completed",
                    "summary": "Customer requested a follow-up quotation.",
                    "telephony_data": {
                        "to_number": "9876543210",
                        "duration": 38,
                        "recording_url": "https://recordings.example.test/idless.mp3",
                    },
                }
            }
        },
        headers={"X-Dakini-Webhook-Secret": "test-dakini-shared-secret"},
    )
    assert retry.status_code == 200, retry.text
    assert retry.json()["status"] == "duplicate"

    await db_session.refresh(call)
    assert call.status == "completed"
    assert call.webhook_received_at is not None
    assert call.duration_seconds == 38
    assert call.recording_url == "https://recordings.example.test/idless.mp3"
    assert call.transcript_id is None
    assert call.activity_id is not None

    activity = await db_session.get(Activity, call.activity_id)
    assert activity is not None
    assert activity.subject == "Dakini AI Call"
    assert activity.status == "completed"
    assert "Customer requested a follow-up quotation." in activity.description


@pytest.mark.asyncio
async def test_enriched_callback_retry_updates_transcript_without_faking_call_id(
    client, db_session, seed_data, monkeypatch
):
    monkeypatch.setattr(settings, "DAKINI_WEBHOOK_SECRET", "test-dakini-shared-secret")
    monkeypatch.setattr(settings, "DAKINI_WEBHOOK_SECRET_HEADER", "X-Dakini-Webhook-Secret")
    from backend.app.data.models.lead import Lead

    lead = Lead(
        organization_id=seed_data["tenant_a"].id, name="Enriched Retry Lead",
        phone="+919876543210", status="New", score=0,
    )
    db_session.add(lead)
    await db_session.flush()
    call = DakiniCall(
        organization_id=seed_data["tenant_a"].id, lead_id=lead.id,
        created_by=seed_data["owner_a"].id, dakini_call_id=None, dakini_run_id=None,
        agent_id="agent-enriched", phone_number="+919876543210", status="webhook_accepted",
    )
    db_session.add(call)
    await db_session.commit()
    headers = {"X-Dakini-Webhook-Secret": "test-dakini-shared-secret"}
    first_payload = {
        "id": "run_enriched_001", "run_id": "run_enriched_001",
        "agent_id": "agent-enriched", "status": "completed",
        "summary": "Customer asked for information.",
        "telephony_data": {"to_number": "+919876543210", "duration": 22},
    }
    first = await client.post("/v1/dakini-calling/webhook", json=first_payload, headers=headers)
    assert first.status_code == 200, first.text
    await db_session.refresh(call)
    assert call.dakini_call_id is None
    assert call.dakini_run_id == "run_enriched_001"
    assert call.transcript_id is None

    enriched_payload = {
        **first_payload,
        "received_at": "2026-12-01T10:05:00Z",
        "transcript": "Agent: Hello. Customer: Please send the details.",
        "cost_breakdown": {"total_cost": 0.12, "llm_spending": 0.04},
    }
    enriched = await client.post("/v1/dakini-calling/webhook", json=enriched_payload, headers=headers)
    assert enriched.status_code == 200, enriched.text
    assert enriched.json()["status"] == "processed"
    await db_session.refresh(call)
    assert call.dakini_call_id is None
    assert call.dakini_run_id == "run_enriched_001"
    assert call.transcript_id is not None
    assert float(call.total_cost) == 0.12
    event_count = await db_session.scalar(select(func.count()).select_from(DakiniWebhookEvent))
    assert event_count == 2


@pytest.mark.asyncio
async def test_per_agent_callback_with_unknown_provider_id_matches_only_one_recent_active_attempt(
    client, db_session, seed_data, monkeypatch
):
    """If Dakini assigns its call ID after the trigger and omits recipient, a unique
    active attempt may be correlated within the authenticated agent integration.
    """
    monkeypatch.setattr(settings, "DAKINI_WEBHOOK_SECRET", "test-dakini-shared-secret")
    monkeypatch.setattr(settings, "DAKINI_WEBHOOK_SECRET_HEADER", "X-Dakini-Webhook-Secret")
    from backend.app.data.models.lead import Lead

    callback_token = "per-agent-callback-token-" + ("x" * 32)
    integration = DakiniAgentIntegration(
        organization_id=seed_data["tenant_a"].id,
        user_id=seed_data["owner_a"].id,
        created_by=seed_data["owner_a"].id,
        name="medium_",
        provider_agent_id="agent-medium-callback",
        telephony_number="+917971441925",
        inbound_webhook_url_encrypted="not-used-in-this-test",
        callback_token_hash=hashlib.sha256(callback_token.encode()).hexdigest(),
        is_default=True,
        is_active=True,
    )
    db_session.add(integration)
    lead = Lead(
        organization_id=seed_data["tenant_a"].id,
        name="Medium Agent Callback Lead",
        phone="+919150213861",
        status="New",
        score=0,
    )
    db_session.add(lead)
    await db_session.flush()
    call = DakiniCall(
        organization_id=seed_data["tenant_a"].id,
        lead_id=lead.id,
        created_by=seed_data["owner_a"].id,
        agent_integration_id=integration.id,
        dakini_call_id=None,
        dakini_run_id=None,
        agent_id="agent-medium-callback",
        phone_number="+919150213861",
        from_telephony_number="+917971441925",
        call_direction="outbound",
        status="webhook_accepted",
        raw_response={"trigger": "crm_outbound_request", "delivery": {"accepted": True}},
    )
    db_session.add(call)
    await db_session.commit()

    response = await client.post(
        "/v1/dakini-calling/webhook",
        json={
            "id": "sYF0dlcjksdcjdscRc3-scjahcjascst-03432432",
            "agent_id": "agent-medium-callback",
            "status": "completed",
            "conversation_time": 34,
            "summary": "Customer discussed requirements.",
            "transcript": "Agent: Hello. Customer: Yes, I am interested.",
        },
        headers={
            "X-Dakini-Webhook-Secret": "test-dakini-shared-secret",
            "X-Dakini-Webhook-Token": callback_token,
        },
    )
    assert response.status_code == 200, response.text
    assert response.json()["status"] == "processed"
    assert response.json()["lead_id"] == str(lead.id)
    await db_session.refresh(call)
    assert call.dakini_run_id == "sYF0dlcjksdcjdscRc3-scjahcjascst-03432432"
    assert call.status == "completed"
    assert call.webhook_received_at is not None
    assert call.transcript_id is not None


@pytest.mark.asyncio
async def test_per_agent_callback_without_recipient_rejects_multiple_active_attempts(
    client, db_session, seed_data, monkeypatch
):
    """Never attach a callback to an arbitrary lead when the agent has multiple active calls."""
    monkeypatch.setattr(settings, "DAKINI_WEBHOOK_SECRET", "test-dakini-shared-secret")
    monkeypatch.setattr(settings, "DAKINI_WEBHOOK_SECRET_HEADER", "X-Dakini-Webhook-Secret")
    from backend.app.data.models.lead import Lead

    callback_token = "per-agent-callback-token-ambiguous-" + ("x" * 32)
    integration = DakiniAgentIntegration(
        organization_id=seed_data["tenant_a"].id,
        user_id=seed_data["owner_a"].id,
        created_by=seed_data["owner_a"].id,
        name="medium_",
        provider_agent_id="agent-medium-ambiguous",
        telephony_number="+917971441925",
        inbound_webhook_url_encrypted="not-used-in-this-test",
        callback_token_hash=hashlib.sha256(callback_token.encode()).hexdigest(),
        is_default=True,
        is_active=True,
    )
    db_session.add(integration)
    leads = [
        Lead(organization_id=seed_data["tenant_a"].id, name=f"Ambiguous Lead {i}", phone=f"+91915021386{i}", status="New", score=0)
        for i in (1, 2)
    ]
    db_session.add_all(leads)
    await db_session.flush()
    calls = [
        DakiniCall(
            organization_id=seed_data["tenant_a"].id, lead_id=lead.id,
            created_by=seed_data["owner_a"].id, agent_integration_id=integration.id,
            agent_id="agent-medium-ambiguous", phone_number=lead.phone,
            status="webhook_accepted",
        )
        for lead in leads
    ]
    db_session.add_all(calls)
    await db_session.commit()

    response = await client.post(
        "/v1/dakini-calling/webhook",
        json={"id": "unmatched-provider-id", "agent_id": "agent-medium-ambiguous", "status": "completed"},
        headers={
            "X-Dakini-Webhook-Secret": "test-dakini-shared-secret",
            "X-Dakini-Webhook-Token": callback_token,
        },
    )
    assert response.status_code == 409, response.text
    assert "multiple active calls" in response.json()["detail"]
    for call in calls:
        await db_session.refresh(call)
        assert call.webhook_received_at is None
