import uuid
from types import SimpleNamespace

import pytest
from fastapi import HTTPException

from backend.app.application.context import RequestContext
from backend.app.application.services.dakini_calling_service import DakiniCallingService
from backend.app.core.config import settings
from backend.app.data.models.dakini_calling import DakiniAgentIntegration
from backend.app.api.routes.dakini_agents import _decrypt_url, _encrypt_url


class _Scalars:
    def __init__(self, rows):
        self._rows = rows

    def all(self):
        return self._rows


class _Result:
    def __init__(self, rows):
        self._rows = rows

    def scalars(self):
        return _Scalars(self._rows)


class _Session:
    def __init__(self, rows):
        self.rows = rows

    async def execute(self, _statement):
        return _Result(self.rows)


def _agent(user_id, name, low=None, high=None, default=False):
    return DakiniAgentIntegration(
        id=uuid.uuid4(), organization_id=uuid.uuid4(), user_id=user_id,
        name=name, provider_agent_id=f"provider-{name}", telephony_number="+919876543210",
        inbound_webhook_url_encrypted="encrypted", callback_token_hash=uuid.uuid4().hex,
        min_lead_score=low, max_lead_score=high, is_default=default, is_active=True,
    )


@pytest.mark.asyncio
async def test_lead_score_routes_to_correct_unlimited_user_agent():
    tenant_id, owner_id = uuid.uuid4(), uuid.uuid4()
    low = _agent(owner_id, "Low", high=39)
    hot = _agent(owner_id, "Hot", low=70, high=1000)
    fallback = _agent(owner_id, "Default", default=True)
    service = DakiniCallingService(
        _Session([low, hot, fallback]),
        RequestContext(user_id=str(owner_id), tenant_id=str(tenant_id), role="owner"),
    )

    assert await service._select_user_agent(SimpleNamespace(score=20, assigned_to=owner_id)) is low
    assert await service._select_user_agent(SimpleNamespace(score=85, assigned_to=owner_id)) is hot
    assert await service._select_user_agent(SimpleNamespace(score=55, assigned_to=owner_id)) is fallback


@pytest.mark.asyncio
async def test_lead_agent_selection_is_scoped_to_assigned_user():
    tenant_id, caller_id, assigned_id = uuid.uuid4(), uuid.uuid4(), uuid.uuid4()
    assigned_agent = _agent(assigned_id, "Assigned")
    service = DakiniCallingService(
        _Session([assigned_agent]),
        RequestContext(user_id=str(caller_id), tenant_id=str(tenant_id), role="owner"),
    )
    selected = await service._select_user_agent(SimpleNamespace(score=42, assigned_to=assigned_id))
    assert selected is assigned_agent


@pytest.mark.asyncio
async def test_overlapping_agent_score_ranges_fail_closed():
    tenant_id, owner_id = uuid.uuid4(), uuid.uuid4()
    service = DakiniCallingService(
        _Session([_agent(owner_id, "Hot A", low=70, high=100), _agent(owner_id, "Hot B", low=80, high=120)]),
        RequestContext(user_id=str(owner_id), tenant_id=str(tenant_id), role="owner"),
    )
    with pytest.raises(HTTPException) as exc:
        await service._select_user_agent(SimpleNamespace(score=90, assigned_to=owner_id))
    assert exc.value.status_code == 409


def test_agent_inbound_webhook_url_is_encrypted_at_rest_and_round_trips(monkeypatch):
    stable_key = "feature-test-stable-key-do-not-use-in-production"
    monkeypatch.setattr(settings, "DAKINI_AGENT_ENCRYPTION_KEY", stable_key)
    url = "https://webhook.dakini-ai.com/auth/agent-12345/unique-webhook-id"
    encrypted = _encrypt_url(url)
    assert encrypted != url
    assert _decrypt_url(encrypted) == url


def test_agent_webhook_url_rejects_environment_text_appended_to_final_path_segment():
    from backend.app.api.routes.dakini_agents import AgentPayload, _validate_payload
    from fastapi import HTTPException

    body = AgentPayload(
        name="Hot Lead", agent_id="9c569c74-52be-4734-ad54-bca344ef8b37",
        telephone_number="+917971442788",
        inbound_webhook_url=(
            "https://webhook.dakini-ai.com/auth/"
            "9c569c74-52be-4734-ad54-bca344ef8b37/"
            "969d508e-5a41-49b2-a464-26d55e56fdb2 DAKINI_AGENT_ID=9c569c74-52be-4734-ad54-bca344ef8b37"
        ),
    )
    with pytest.raises(HTTPException) as exc:
        _validate_payload(body)
    assert exc.value.status_code == 422
    assert "invalid path segment" in exc.value.detail.lower()


def test_agent_webhook_url_requires_embedded_agent_id_to_match():
    from backend.app.api.routes.dakini_agents import AgentPayload, _validate_payload
    from fastapi import HTTPException

    body = AgentPayload(
        name="Hot Lead", agent_id="9c569c74-52be-4734-ad54-bca344ef8b37",
        telephone_number="+917971442788",
        inbound_webhook_url=(
            "https://webhook.dakini-ai.com/auth/"
            "78f71b21-408a-4448-a76a-115bd0e4b2ea/unique-webhook-id"
        ),
    )
    with pytest.raises(HTTPException) as exc:
        _validate_payload(body)
    assert exc.value.status_code == 422
    assert "does not match" in exc.value.detail.lower()


def test_agent_webhook_url_accepts_exact_dakini_generated_shape():
    from backend.app.api.routes.dakini_agents import AgentPayload, _validate_payload

    body = AgentPayload(
        name="Hot Lead", agent_id="9c569c74-52be-4734-ad54-bca344ef8b37",
        telephone_number="+917971442788",
        inbound_webhook_url=(
            "https://webhook.dakini-ai.com/auth/"
            "9c569c74-52be-4734-ad54-bca344ef8b37/unique-webhook-id"
        ),
    )
    assert _validate_payload(body)[1] == body.inbound_webhook_url
