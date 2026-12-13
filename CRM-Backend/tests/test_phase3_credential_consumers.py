"""Phase 3 tests verifying Gemini, AI service, Agent bridge, and Dakini consumers."""

import pytest

from backend.app.application.context import RequestContext
from backend.app.application.services.credential_service import CredentialService
from backend.app.application.services.dakini_calling_service import DakiniCallingService
from backend.app.core.config import settings

MASTER_KEY = "phase3-test-credentials-master-key-001"


@pytest.mark.asyncio
async def test_ai_gemini_router_and_transcript_analysis_use_db_and_fail_closed_on_revocation(
    client, db_session, seed_data, monkeypatch
):
    import backend.app.ai.router as ai_router
    import backend.app.ai.transcript_analysis as ta_mod

    monkeypatch.setattr(settings, "CREDENTIALS_ENCRYPTION_KEY", MASTER_KEY)
    monkeypatch.setattr(settings, "GEMINI_API_KEY", "env-gemini-fallback-key")

    captured_auth_headers: list[str] = []

    class FakeResponse:
        status_code = 200
        text = ""

        def __init__(self, payload):
            self._payload = payload

        def raise_for_status(self):
            return None

        def json(self):
            return self._payload

    class FakeClient:
        def __init__(self, timeout=None):
            pass

        async def __aenter__(self):
            return self

        async def __aexit__(self, *_args):
            return None

        async def post(self, url, headers=None, json=None):
            captured_auth_headers.append(headers["Authorization"])
            if "Analyze this call transcript" in str(json):
                return FakeResponse(
                    {
                        "choices": [
                            {
                                "message": {
                                    "content": '{"summary":{"call_summary":"Good call."},"improvements":{"next_steps":["Follow up"]}}'
                                }
                            }
                        ]
                    }
                )
            return FakeResponse(
                {"choices": [{"message": {"role": "assistant", "content": "Pipeline looks healthy."}}]}
            )

    monkeypatch.setattr(ai_router.httpx, "AsyncClient", FakeClient)
    monkeypatch.setattr(ta_mod.httpx, "AsyncClient", FakeClient)

    svc = CredentialService(db_session)
    tenant_a = str(seed_data["tenant_a"].id)
    tenant_b = str(seed_data["tenant_b"].id)

    # 1. Global DB credential overrides env fallback for Tenant B.
    await svc.set_credential("gemini", "api_key", "db-global-gemini-key")
    # 2. Org-specific credential overrides global for Tenant A.
    await svc.set_credential(
        "gemini", "api_key", "db-tenant-a-gemini-key", organization_id=seed_data["tenant_a"].id
    )

    chat_a = await client.post(
        "/v1/ai/chat",
        json={"messages": [{"role": "user", "content": "How is pipeline?"}]},
        headers={"X-CRM-Tenant-Id": tenant_a},
    )
    assert chat_a.status_code == 200, chat_a.text
    assert captured_auth_headers[-1] == "Bearer db-tenant-a-gemini-key"

    ta_b = await client.post(
        "/v1/ai/transcript-analysis",
        json={"transcript": "Customer asked for demo next week."},
        headers={"X-CRM-Tenant-Id": tenant_b},
    )
    assert ta_b.status_code == 200, ta_b.text
    assert captured_auth_headers[-1] == "Bearer db-global-gemini-key"

    # 3. Revoking Tenant A credential must fail closed (503) and NEVER fall back to .env or global.
    await svc.revoke_credential("gemini", "api_key", organization_id=seed_data["tenant_a"].id)
    revoked_chat = await client.post(
        "/v1/ai/chat",
        json={"messages": [{"role": "user", "content": "Hello"}]},
        headers={"X-CRM-Tenant-Id": tenant_a},
    )
    assert revoked_chat.status_code == 503
    assert "db-tenant-a-gemini-key" not in revoked_chat.text
    assert "env-gemini-fallback-key" not in revoked_chat.text

    revoked_ta = await client.post(
        "/v1/ai/transcript-analysis",
        json={"transcript": "Test transcript"},
        headers={"X-CRM-Tenant-Id": tenant_a},
    )
    assert revoked_ta.status_code == 503

    health_a = await client.get("/v1/ai/health", headers={"X-CRM-Tenant-Id": tenant_a})
    assert health_a.status_code == 200
    assert health_a.json()["gemini_configured"] is False


@pytest.mark.asyncio
async def test_agent_and_dakini_service_resolve_db_credentials_and_fail_closed_on_revocation(
    db_session, seed_data, monkeypatch
):
    import backend.app.api.routes.agent as agent_route
    import backend.app.application.services.dakini_calling_service as dcs_mod

    monkeypatch.setattr(settings, "CREDENTIALS_ENCRYPTION_KEY", MASTER_KEY)
    monkeypatch.setattr(settings, "AI_INTERNAL_API_KEY", "env-ai-internal-key")
    monkeypatch.setattr(
        settings,
        "DAKINI_INBOUND_WEBHOOK_URL",
        "https://webhook.dakini-ai.com/auth/agent-env/env-hook",
    )

    svc = CredentialService(db_session)
    await svc.set_credential("ai_service", "internal_api_key", "db-ai-internal-key")
    await svc.set_credential(
        "dakini",
        "inbound_webhook_url",
        "https://webhook.dakini-ai.com/auth/agent-123/db-hook",
        organization_id=seed_data["tenant_a"].id,
    )

    # Verify _trusted_ai_headers picks up DB session factory cleanly.
    class _CtxMgr:
        async def __aenter__(self):
            return db_session

        async def __aexit__(self, *_args):
            return None

    monkeypatch.setattr(agent_route, "get_session_factory", lambda: lambda: _CtxMgr())

    ctx = RequestContext(
        user_id=str(seed_data["owner_a"].id),
        tenant_id=str(seed_data["tenant_a"].id),
        role="owner",
    )
    headers = await agent_route._trusted_ai_headers(ctx)
    assert headers["X-AI-Service-Key"] == "db-ai-internal-key"

    # Verify DakiniCallingService fallback webhook URL + _analyze_transcript use DB credentials.
    captured_urls: list[str] = []
    captured_ai_keys: list[str] = []

    class FakeResp:
        status_code = 200
        text = "{}"
        headers = {}

        def __init__(self, payload):
            self._payload = payload

        def raise_for_status(self):
            return None

        def json(self):
            return self._payload

    class FakeHttp:
        def __init__(self, timeout=None):
            pass

        async def __aenter__(self):
            return self

        async def __aexit__(self, *_args):
            return None

        async def post(self, url, json=None, headers=None, timeout=None):
            captured_urls.append(url)
            if headers and "X-AI-Service-Key" in headers:
                captured_ai_keys.append(headers["X-AI-Service-Key"])
                return FakeResp({"outputs": {"summary": {"call_summary": "OK"}, "improvements": {}}})
            return FakeResp({"success": True, "call_id": "dak-call-1"})

    monkeypatch.setattr(dcs_mod.httpx, "AsyncClient", FakeHttp)

    calling_svc = DakiniCallingService(db_session, ctx)
    delivery = await calling_svc._trigger_inbound_webhook(
        agent_id="agent-123",
        to_number="+919876543210",
        from_number="+918064264223",
    )
    assert delivery["provider_call_id"] == "dak-call-1"
    assert captured_urls[-1] == "https://webhook.dakini-ai.com/auth/agent-123/db-hook"

    analysis = await calling_svc._analyze_transcript("Agent: Hi. Lead: Interested.")
    assert analysis["summary"]["call_summary"] == "OK"
    assert captured_ai_keys[-1] == "db-ai-internal-key"

    # Revoking dakini/inbound_webhook_url and ai_service/internal_api_key must fail closed.
    await svc.revoke_credential(
        "dakini", "inbound_webhook_url", organization_id=seed_data["tenant_a"].id
    )
    with pytest.raises(Exception) as hook_err:
        await calling_svc._trigger_inbound_webhook(
            agent_id="agent-123",
            to_number="+919876543210",
            from_number="+918064264223",
        )
    assert getattr(hook_err.value, "status_code", None) == 503

    await svc.revoke_credential("ai_service", "internal_api_key")
    with pytest.raises(RuntimeError):
        await calling_svc._analyze_transcript("Transcript")
