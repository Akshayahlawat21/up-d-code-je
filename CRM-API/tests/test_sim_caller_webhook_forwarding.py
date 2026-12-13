import base64
import pytest

from api.config import settings

EXTERNAL_TOKEN = "sim-caller-external-test-token-32ch"
INTERNAL_SECRET = "sim-caller-internal-test-secret-32c"


def _sample_call_completed_body() -> bytes:
    return (
        b'{"event":"call.completed","event_id":"evt-sim-001",'
        b'"organisation_id":"11111111-1111-1111-1111-111111111111",'
        b'"timestamp":"2026-12-05T10:15:30Z","call_id":"sim-call-001",'
        b'"employee_id":"a3000000-0000-0000-0000-000000000001",'
        b'"employee_email":"david.sales@acme.com",'
        b'"customer_phone":"+919876543210","customer_name":"Ravi Kumar",'
        b'"external_crm_id":null,"direction":"outbound","outcome":"completed",'
        b'"sim_slot":1,"carrier_name":"Jio",'
        b'"started_at":"2026-12-05T10:13:20Z","ended_at":"2026-12-05T10:15:24Z",'
        b'"duration_seconds":124}'
    )


@pytest.mark.asyncio
async def test_sim_caller_webhook_rejects_unconfigured_or_invalid_auth(client, monkeypatch):
    monkeypatch.setattr(settings, "SIM_CALLER_WEBHOOK_TOKEN", "")
    monkeypatch.setattr(settings, "SIM_CALLER_WEBHOOK_SECRET", "")

    unconfigured = await client.post(
        "/v1/webhooks/sim-caller",
        content=_sample_call_completed_body(),
        headers={"Content-Type": "application/json"},
    )
    assert unconfigured.status_code == 503

    monkeypatch.setattr(settings, "SIM_CALLER_WEBHOOK_TOKEN", EXTERNAL_TOKEN)
    monkeypatch.setattr(settings, "SIM_CALLER_WEBHOOK_SECRET", INTERNAL_SECRET)

    missing = await client.post(
        "/v1/webhooks/sim-caller",
        content=_sample_call_completed_body(),
        headers={"Content-Type": "application/json"},
    )
    wrong_bearer = await client.post(
        "/v1/webhooks/sim-caller",
        content=_sample_call_completed_body(),
        headers={
            "Content-Type": "application/json",
            "Authorization": "Bearer wrong-token",
        },
    )
    wrong_apikey = await client.post(
        "/v1/webhooks/sim-caller",
        content=_sample_call_completed_body(),
        headers={
            "Content-Type": "application/json",
            "X-API-Key": "wrong-key",
        },
    )
    wrong_basic = await client.post(
        "/v1/webhooks/sim-caller",
        content=_sample_call_completed_body(),
        headers={
            "Content-Type": "application/json",
            "Authorization": "Basic " + base64.b64encode(b"wrong-basic").decode("ascii"),
        },
    )
    assert missing.status_code == 401
    assert wrong_bearer.status_code == 401
    assert wrong_apikey.status_code == 401
    assert wrong_basic.status_code == 401


@pytest.mark.asyncio
@pytest.mark.parametrize(
    "auth_headers",
    [
        {"Authorization": f"Bearer {EXTERNAL_TOKEN}"},
        {"X-API-Key": EXTERNAL_TOKEN},
        {"Authorization": "Basic " + base64.b64encode(EXTERNAL_TOKEN.encode("utf-8")).decode("ascii")},
        {"Authorization": "Basic " + base64.b64encode(f"dakini:{EXTERNAL_TOKEN}".encode("utf-8")).decode("ascii")},
    ],
)
async def test_sim_caller_webhook_forwards_supported_apk_auth_methods(client, monkeypatch, auth_headers):
    import api.routers.webhooks as webhook_router

    monkeypatch.setattr(settings, "SIM_CALLER_WEBHOOK_TOKEN", EXTERNAL_TOKEN)
    monkeypatch.setattr(settings, "SIM_CALLER_WEBHOOK_SECRET", INTERNAL_SECRET)
    monkeypatch.setattr(settings, "SIM_CALLER_WEBHOOK_SECRET_HEADER", "X-Sim-Caller-Webhook-Secret")
    monkeypatch.setattr(settings, "UPSTREAM_API_URL", "http://layer3.test")

    captured = {}

    class UpstreamResponse:
        status_code = 200
        content = b'{"status":"processed","action":"created"}'
        headers = {"content-type": "application/json"}

    class FakeAsyncClient:
        def __init__(self, *args, **kwargs):
            pass

        async def __aenter__(self):
            return self

        async def __aexit__(self, *args):
            return False

        async def post(self, url, content, headers):
            captured.update(url=url, content=content, headers=headers)
            return UpstreamResponse()

    monkeypatch.setattr(webhook_router.httpx, "AsyncClient", FakeAsyncClient)

    body = _sample_call_completed_body()
    headers = {
        "Content-Type": "application/json",
        "X-Dakini-Event": "call.completed",
        "X-Dakini-Idempotency-Key": "evt-sim-001",
        **auth_headers,
    }
    response = await client.post("/v1/webhooks/sim-caller", content=body, headers=headers)

    assert response.status_code == 200
    assert response.json() == {"status": "processed", "action": "created"}
    assert captured["url"] == "http://layer3.test/v1/sim-caller/webhook"
    assert captured["content"] == body
    assert captured["headers"]["X-Sim-Caller-Webhook-Secret"] == INTERNAL_SECRET
    assert captured["headers"]["X-Dakini-Event"] == "call.completed"
    assert captured["headers"]["X-Dakini-Idempotency-Key"] == "evt-sim-001"
    assert captured["headers"]["X-Sim-Caller-Webhook-Token"] == EXTERNAL_TOKEN
    assert "Authorization" not in captured["headers"]
    assert "X-API-Key" not in captured["headers"]


@pytest.mark.asyncio
async def test_sim_caller_stateless_forwarding_delegates_token_validation_to_backend(client, monkeypatch):
    import api.routers.webhooks as webhook_router

    # External token removed from CRM-API (managed centrally in Supabase by CRM-Backend).
    monkeypatch.setattr(settings, "SIM_CALLER_WEBHOOK_TOKEN", "")
    monkeypatch.setattr(settings, "SIM_CALLER_WEBHOOK_SECRET", INTERNAL_SECRET)
    monkeypatch.setattr(settings, "SIM_CALLER_WEBHOOK_SECRET_HEADER", "X-Sim-Caller-Webhook-Secret")
    monkeypatch.setattr(settings, "UPSTREAM_API_URL", "http://layer3.test")

    captured = {}

    class UpstreamResponse:
        status_code = 200
        content = b'{"status":"processed"}'
        headers = {"content-type": "application/json"}

    class FakeAsyncClient:
        def __init__(self, *args, **kwargs):
            pass

        async def __aenter__(self):
            return self

        async def __aexit__(self, *args):
            return False

        async def post(self, url, content, headers):
            captured.update(url=url, content=content, headers=headers)
            return UpstreamResponse()

    monkeypatch.setattr(webhook_router.httpx, "AsyncClient", FakeAsyncClient)

    # Missing external auth is rejected at ingress even in stateless mode.
    missing = await client.post(
        "/v1/webhooks/sim-caller",
        content=_sample_call_completed_body(),
        headers={"Content-Type": "application/json"},
    )
    assert missing.status_code == 401

    # Presenting the internal gateway secret externally must be rejected.
    reused_internal = await client.post(
        "/v1/webhooks/sim-caller",
        content=_sample_call_completed_body(),
        headers={
            "Content-Type": "application/json",
            "Authorization": f"Bearer {INTERNAL_SECRET}",
        },
    )
    assert reused_internal.status_code == 401

    # Valid external Bearer token is forwarded safely alongside the internal gateway secret.
    forwarded = await client.post(
        "/v1/webhooks/sim-caller",
        content=_sample_call_completed_body(),
        headers={
            "Content-Type": "application/json",
            "Authorization": "Bearer supabase-managed-apk-token",
        },
    )
    assert forwarded.status_code == 200
    assert captured["url"] == "http://layer3.test/v1/sim-caller/webhook"
    assert captured["headers"]["X-Sim-Caller-Webhook-Secret"] == INTERNAL_SECRET
    assert captured["headers"]["X-Sim-Caller-Webhook-Token"] == "supabase-managed-apk-token"
    assert "Authorization" not in captured["headers"]
    assert "X-API-Key" not in captured["headers"]
