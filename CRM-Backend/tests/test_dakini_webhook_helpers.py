from backend.app.api.routes.dakini_webhook import _event_key, _provider_ids


def test_event_key_is_stable_when_retry_metadata_changes():
    first = {"run_id": "provider-run-123", "status": "completed", "received_at": "2026-11-30T10:00:00Z"}
    retry = {"run_id": "provider-run-123", "status": "completed", "received_at": "2026-11-30T10:00:30Z"}
    assert _event_key(first, first) == _event_key(retry, retry)


def test_documented_dakini_id_is_a_run_id_not_a_call_id():
    call_ids, run_ids = _provider_ids({"id": "run_provider-123", "run_id": "run_provider-123"})
    assert call_ids == set()
    assert run_ids == {"run_provider-123"}


def test_explicit_provider_call_id_is_kept_separate_from_run_id():
    call_ids, run_ids = _provider_ids({"call_id": "call-123", "id": "run-456", "run_id": "run-456"})
    assert call_ids == {"call-123"}
    assert run_ids == {"run-456"}


def test_nested_callback_envelopes_are_unwrapped_and_retain_outer_metadata():
    from backend.app.api.routes.dakini_webhook import _merged_provider_payload

    payload = {
        "webhook_id": "outer-event-1",
        "event": {"data": {"agent_id": "agent-1", "status": "completed"}},
    }
    result = _merged_provider_payload(payload)
    assert result["webhook_id"] == "outer-event-1"
    assert result["agent_id"] == "agent-1"
    assert result["status"] == "completed"


def test_callback_recipient_can_be_extracted_from_dakini_telephony_payload():
    from backend.app.api.routes.dakini_webhook import _extract_recipient

    assert _extract_recipient({
        "telephony_data": {"to_number": "9876543210"}
    }) == "9876543210"
    assert _extract_recipient({"reciver_phone_number": "+919876543210"}) == "+919876543210"


def test_phone_fallback_matches_indian_e164_and_national_number_only():
    from backend.app.api.routes.dakini_webhook import _phone_matches

    assert _phone_matches("+919876543210", "9876543210") is True
    assert _phone_matches("9876543210", "+91 98765-43210") is True
    assert _phone_matches("+919876543210", "+14159876543210") is False


def test_enriched_callback_retry_gets_new_idempotency_key_but_receipt_timestamp_does_not():
    base = {
        "id": "run_enrich_1", "run_id": "run_enrich_1", "agent_id": "agent-1",
        "status": "completed", "received_at": "2026-12-01T10:00:00Z",
        "summary": "Customer asked for details.",
    }
    timestamp_retry = {**base, "received_at": "2026-12-01T10:01:00Z"}
    enriched_retry = {**timestamp_retry, "transcript": "Agent: Hello\nCustomer: Send details."}
    assert _event_key(base, base) == _event_key(timestamp_retry, timestamp_retry)
    assert _event_key(base, base) != _event_key(enriched_retry, enriched_retry)


def test_recipient_candidates_include_nested_customer_and_metadata_phone_fields():
    from backend.app.api.routes.dakini_webhook import _extract_recipient_candidates

    candidates = _extract_recipient_candidates({
        "agent_id": "agent-1",
        "from_number": "+917971441925",
        "customer_values": {"phone_number": "+919150213861"},
        "metadata": {"body": {"recipient_phone_number": "9150213861"}},
    })
    assert set(candidates) == {"+919150213861", "9150213861"}
    assert all("7971441925" not in candidate for candidate in candidates)


def test_recent_timestamp_helper_accepts_naive_sqlite_timestamps_as_utc():
    from datetime import datetime, timedelta, timezone
    from backend.app.api.routes.dakini_webhook import _is_recent

    cutoff = datetime.now(timezone.utc) - timedelta(minutes=10)
    assert _is_recent(datetime.now(timezone.utc).replace(tzinfo=None), cutoff) is True
    assert _is_recent(None, cutoff) is False
