import pytest

from api.config import settings

EXTERNAL_TOKEN = "dakini-test-url-token"
INTERNAL_SECRET = "layer3-internal-test-secret"


@pytest.mark.asyncio
async def test_dakini_webhook_rejects_missing_or_invalid_url_token(client, monkeypatch):
    monkeypatch.setattr(settings, "DAKINI_WEBHOOK_URL_TOKEN", EXTERNAL_TOKEN)
    monkeypatch.setattr(settings, "DAKINI_WEBHOOK_SECRET", INTERNAL_SECRET)

    missing = await client.post("/v1/webhooks/dakini", json={"id": "run-1"})
    invalid = await client.post(
        "/v1/webhooks/dakini", params={"token": "wrong-token"}, json={"id": "run-1"}
    )
    assert missing.status_code == 401
    assert invalid.status_code == 401


@pytest.mark.asyncio
async def test_dakini_webhook_forwards_verified_payload_with_internal_secret(client, monkeypatch):
    import api.routers.webhooks as webhook_router

    monkeypatch.setattr(settings, "DAKINI_WEBHOOK_URL_TOKEN", EXTERNAL_TOKEN)
    monkeypatch.setattr(settings, "DAKINI_WEBHOOK_SECRET", INTERNAL_SECRET)
    monkeypatch.setattr(settings, "DAKINI_WEBHOOK_SECRET_HEADER", "X-Dakini-Webhook-Secret")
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
    body = b'{"id":"run-1","run_id":"run-1","agent_id":"agent-1"}'
    response = await client.post(
        "/v1/webhooks/dakini", params={"token": EXTERNAL_TOKEN}, content=body,
        headers={"Content-Type": "application/json"},
    )

    assert response.status_code == 200
    assert response.json() == {"status": "processed"}
    assert captured["url"] == "http://layer3.test/v1/dakini-calling/webhook"
    assert captured["content"] == body
    assert captured["headers"]["X-Dakini-Webhook-Secret"] == INTERNAL_SECRET
    assert EXTERNAL_TOKEN not in str(captured["headers"])


@pytest.mark.asyncio
async def test_dakini_webhook_uses_internal_secret_when_edge_shield_is_enabled(client, monkeypatch):
    import api.routers.webhooks as webhook_router

    monkeypatch.setattr(settings, "DAKINI_WEBHOOK_URL_TOKEN", EXTERNAL_TOKEN)
    monkeypatch.setattr(settings, "DAKINI_WEBHOOK_SECRET", INTERNAL_SECRET)
    monkeypatch.setattr(settings, "DAKINI_WEBHOOK_SECRET_HEADER", "X-Dakini-Webhook-Secret")
    monkeypatch.setattr(settings, "EDGE_SHIELD_ENABLED", True)
    monkeypatch.setattr(settings, "EDGE_SHIELD_SECRET", "edge-secret-not-sent-by-dakini")
    monkeypatch.setattr(settings, "UPSTREAM_API_URL", "http://layer3.test")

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
        async def post(self, *args, **kwargs):
            return UpstreamResponse()

    monkeypatch.setattr(webhook_router.httpx, "AsyncClient", FakeAsyncClient)
    response = await client.post(
        "/v1/webhooks/dakini", params={"token": EXTERNAL_TOKEN},
        json={"id": "run-1", "agent_id": "agent-1"},
    )
    assert response.status_code == 200


@pytest.mark.asyncio
async def test_dakini_webhook_rejects_reused_external_and_internal_secret(client, monkeypatch):
    monkeypatch.setattr(settings, "DAKINI_WEBHOOK_URL_TOKEN", "same-secret")
    monkeypatch.setattr(settings, "DAKINI_WEBHOOK_SECRET", "same-secret")
    response = await client.post(
        "/v1/webhooks/dakini", params={"token": "same-secret"}, json={"id": "run-1"}
    )
    assert response.status_code == 503


@pytest.mark.asyncio
async def test_dakini_webhook_forwards_per_agent_token_for_layer3_validation(client, monkeypatch):
    import api.routers.webhooks as webhook_router

    monkeypatch.setattr(settings, "DAKINI_WEBHOOK_URL_TOKEN", EXTERNAL_TOKEN)
    monkeypatch.setattr(settings, "DAKINI_WEBHOOK_SECRET", INTERNAL_SECRET)
    monkeypatch.setattr(settings, "DAKINI_WEBHOOK_SECRET_HEADER", "X-Dakini-Webhook-Secret")
    monkeypatch.setattr(settings, "UPSTREAM_API_URL", "http://layer3.test")
    per_agent_token = "per-agent-callback-token-" + ("x" * 32)
    captured = {}

    class UpstreamResponse:
        status_code = 200
        content = b'{"status":"processed"}'
        headers = {"content-type": "application/json"}

    class FakeAsyncClient:
        def __init__(self, *args, **kwargs): pass
        async def __aenter__(self): return self
        async def __aexit__(self, *args): return False
        async def post(self, url, content, headers):
            captured.update(url=url, content=content, headers=headers)
            return UpstreamResponse()

    monkeypatch.setattr(webhook_router.httpx, "AsyncClient", FakeAsyncClient)
    body = b'{"run_id":"run-2","agent_id":"agent-hot"}'
    response = await client.post(
        "/v1/webhooks/dakini", params={"token": per_agent_token}, content=body,
        headers={"Content-Type": "application/json"},
    )
    assert response.status_code == 200
    assert captured["headers"]["X-Dakini-Webhook-Secret"] == INTERNAL_SECRET
    assert captured["headers"]["X-Dakini-Webhook-Token"] == per_agent_token
    assert per_agent_token not in captured["url"]
    assert per_agent_token not in str(captured["content"])
