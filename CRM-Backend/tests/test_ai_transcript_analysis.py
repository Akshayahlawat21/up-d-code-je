import pytest
from backend.app.ai import transcript_analysis


def test_parse_transcript_analysis_normalizes_both_outputs():
    outputs = transcript_analysis.parse_transcript_analysis('''```json
    {
      "summary": {
        "call_summary": "Customer likes the product but needs SSO.",
        "positive_feedback": ["Easy to use"],
        "negative_feedback": ["SSO is missing"],
        "customer_needs": ["Single sign-on"],
        "buying_signals": ["Will evaluate after SSO is added"],
        "product_interest": "CRM Software",
        "product_interest_evidence": "I am looking for CRM software",
        "product_interest_confidence": "high"
      },
      "improvements": {
        "conversion_blockers": ["SSO integration"],
        "product_improvements": ["Add SSO"],
        "sales_recommendations": ["Confirm SSO requirements"],
        "next_steps": ["Share requirements with product team"]
      }
    }
    ```''')

    assert outputs["summary"]["call_summary"] == "Customer likes the product but needs SSO."
    assert outputs["summary"]["positive_feedback"] == ["Easy to use"]
    assert outputs["summary"]["product_interest"] == "CRM Software"
    assert outputs["summary"]["product_interest_confidence"] == "high"
    assert outputs["improvements"]["conversion_blockers"] == ["SSO integration"]
    assert outputs["improvements"]["next_steps"] == ["Share requirements with product team"]


@pytest.mark.asyncio
async def test_analyze_call_transcript_returns_outputs_without_database(monkeypatch):
    class FakeResponse:
        status_code = 200

        def raise_for_status(self):
            return None

        def json(self):
            return {
                "choices": [{
                    "message": {
                        "content": '{"summary":{"call_summary":"Needs SSO.","positive_feedback":[],"negative_feedback":["No SSO"],"customer_needs":["SSO"],"buying_signals":[],"product_interest":"CRM Software","product_interest_evidence":"We need CRM software","product_interest_confidence":"high"},"improvements":{"conversion_blockers":["No SSO"],"product_improvements":["Add SSO"],"sales_recommendations":["Confirm requirements"],"next_steps":[]}}'
                    }
                }]
            }

    class FakeClient:
        def __init__(self, timeout):
            pass

        async def __aenter__(self):
            return self

        async def __aexit__(self, exc_type, exc, tb):
            return None

        async def post(self, url, json, headers):
            return FakeResponse()

    monkeypatch.setattr("backend.app.ai.transcript_analysis.httpx.AsyncClient", FakeClient)
    monkeypatch.setattr("backend.app.core.config.settings.GEMINI_API_KEY", "test-gemini-key")

    result = await transcript_analysis.analyze_call_transcript("Customer wants SSO integration.")
    assert result["summary"]["call_summary"] == "Needs SSO."
    assert result["summary"]["product_interest"] == "CRM Software"
