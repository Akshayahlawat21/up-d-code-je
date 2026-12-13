from datetime import datetime, timezone
from types import SimpleNamespace
import uuid

from backend.app.application.services.dakini_calling_service import DakiniCallingService


def _call(**overrides):
    values = {
        "id": uuid.uuid4(),
        "lead_id": uuid.uuid4(),
        "agent_integration_id": uuid.uuid4(),
        "agent_id": "dakini-agent-1",
        "phone_number": "+919500000000",
        "from_telephony_number": "+917900000000",
        "status": "webhook_accepted",
        "created_at": datetime.now(timezone.utc),
        "updated_at": datetime.now(timezone.utc),
        "webhook_received_at": None,
        "dakini_call_id": None,
        "dakini_run_id": None,
        "dakini_batch_id": None,
        "duration_seconds": 0,
        "lead_quality": None,
        "lead_quality_score": None,
        "total_cost": None,
        "recording_url": None,
        "transcript_id": None,
        "error_message": None,
        "raw_response": {},
    }
    values.update(overrides)
    return SimpleNamespace(**values)


def _lead(**overrides):
    values = {"id": uuid.uuid4(), "name": "Test Lead", "score": 85, "assigned_to": uuid.uuid4()}
    values.update(overrides)
    return SimpleNamespace(**values)


def _agent(**overrides):
    values = {"id": uuid.uuid4(), "name": "Hot Lead Agent"}
    values.update(overrides)
    return SimpleNamespace(**values)


def test_monitoring_projection_marks_explicit_dispatch_false_as_retryable():
    call = _call(raw_response={
        "delivery": {
            "http_status": 200,
            "response": {
                "outbound_dispatch": {
                    "dispatched": False,
                    "status_code": 502,
                    "response": {"message": "Invalid Queue ID"},
                }
            },
        }
    })
    row = DakiniCallingService._monitoring_projection(call, _lead(), _agent())
    assert row["monitor_status"] == "dispatch_failed"
    assert row["provider_dispatched"] is False
    assert row["retry_allowed"] is True
    assert row["provider_http_status"] == 502


def test_monitoring_projection_marks_provider_batch_as_scheduled_not_call_connected():
    call = _call(raw_response={
        "delivery": {
            "http_status": 200,
            "response": {
                "outbound_dispatch": {
                    "dispatched": True,
                    "payload": {"batch_id": "batch-123", "batch_data": {
                        "contact_count": 39, "valid_count": 38, "invalid_count": 1,
                    }},
                    "response": {"data": {"task_id": "task-1", "schedule_id": "schedule-1"}},
                }
            },
        }
    })
    row = DakiniCallingService._monitoring_projection(call, _lead(), _agent())
    assert row["monitor_status"] == "scheduled"
    assert row["provider_dispatched"] is True
    assert row["provider_contact_count"] == 39
    assert row["provider_valid_contacts"] == 38
    assert row["provider_invalid_contacts"] == 1
    assert row["provider_task_id"] == "task-1"
    assert row["retry_allowed"] is False


def test_monitoring_projection_does_not_retry_rescheduled_callback():
    call = _call(
        status="reschedule",
        webhook_received_at=datetime.now(timezone.utc),
        dakini_call_id="provider-call-1",
        raw_response={"status": "reschedule", "call_id": "provider-call-1"},
    )
    row = DakiniCallingService._monitoring_projection(call, _lead(), _agent())
    assert row["monitor_status"] == "rescheduled"
    assert row["callback_received"] is True
    assert row["retry_allowed"] is False


def test_monitoring_projection_allows_retry_after_provider_http_4xx_rejection():
    call = _call(status="failed", error_message="Dakini inbound webhook rejected the call request (HTTP 403)")
    row = DakiniCallingService._monitoring_projection(call, _lead(), _agent())
    assert row["monitor_status"] == "failed"
    assert row["retry_allowed"] is True


def test_monitoring_projection_never_exposes_raw_callback_secrets():
    call = _call(raw_response={
        "delivery": {"response": {"auth_id": "sensitive-auth-id", "token": "sensitive-token"}},
    })
    row = DakiniCallingService._monitoring_projection(call, _lead(), _agent())
    assert "raw_response" not in row
    assert "auth_id" not in row
    assert "token" not in row


def test_monitoring_projection_does_not_offer_retry_again_after_retry_started():
    call = _call(
        status="retried",
        raw_response={
            "delivery": {"response": {"outbound_dispatch": {"dispatched": False}}},
            "monitoring_retry": {"state": "new_attempt_created", "new_crm_call_id": "new-call-id"},
        },
    )
    row = DakiniCallingService._monitoring_projection(call, _lead(), _agent())
    assert row["monitor_status"] == "retried"
    assert row["retry_allowed"] is False
    assert row["retry_new_call_id"] == "new-call-id"
