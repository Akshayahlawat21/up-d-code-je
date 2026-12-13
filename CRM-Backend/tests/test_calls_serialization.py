from backend.app.api.routes.calls import _normalize_json_object


def test_summary_json_text_is_decoded_to_dictionary():
    raw = '{"call_summary":"No connection","sentiment":"neutral","lead_confidence":"high"}'
    result = _normalize_json_object(raw)
    assert result == {
        "call_summary": "No connection",
        "sentiment": "neutral",
        "lead_confidence": "high",
    }


def test_summary_dictionary_is_preserved():
    value = {"call_summary": "Connected"}
    assert _normalize_json_object(value) is value


def test_invalid_summary_text_does_not_crash_list_endpoint():
    assert _normalize_json_object("not-json") == {"text": "not-json"}


def test_null_summary_returns_empty_dictionary():
    assert _normalize_json_object(None) == {}
