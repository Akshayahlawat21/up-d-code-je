from unittest.mock import AsyncMock, MagicMock, patch
import pytest

from backend.app.core.realtime import broadcast_tenant_mutation


@pytest.mark.asyncio
async def test_broadcast_skips_cleanly_when_unconfigured():
    with patch("backend.app.core.realtime.settings") as mock_settings:
        mock_settings.SUPABASE_URL = None
        mock_settings.SUPABASE_SERVICE_ROLE_KEY = None
        ok = await broadcast_tenant_mutation("org-1", "INSERT", "lead", {"id": "lead-1"})
        assert ok is False


@pytest.mark.asyncio
async def test_broadcast_posts_tenant_mutation_payload():
    mock_resp = MagicMock(status_code=202, text="")
    mock_client = AsyncMock()
    mock_client.__aenter__.return_value = mock_client
    mock_client.__aexit__.return_value = False
    mock_client.post = AsyncMock(return_value=mock_resp)

    with (
        patch("backend.app.core.realtime.settings") as mock_settings,
        patch("backend.app.core.realtime.httpx.AsyncClient", return_value=mock_client),
    ):
        mock_settings.SUPABASE_URL = "https://example.supabase.co"
        mock_settings.SUPABASE_SERVICE_ROLE_KEY = "srv-key-123"
        ok = await broadcast_tenant_mutation("org-1", "INSERT", "lead", {"id": "lead-1", "name": "Asha"})

    assert ok is True
    mock_client.post.assert_awaited_once()
    args, kwargs = mock_client.post.call_args
    assert args[0] == "https://example.supabase.co/realtime/v1/api/broadcast"
    assert kwargs["headers"]["apikey"] == "srv-key-123"
    msg = kwargs["json"]["messages"][0]
    assert msg["topic"] == "tenant_org-1"
    assert msg["event"] == "tenant_mutation"
    assert msg["payload"]["entityType"] == "lead"
    assert msg["payload"]["eventType"] == "INSERT"
    assert msg["payload"]["data"]["id"] == "lead-1"


@pytest.mark.asyncio
async def test_broadcast_handles_http_errors_gracefully():
    mock_resp = MagicMock(status_code=500, text="server error")
    mock_client = AsyncMock()
    mock_client.__aenter__.return_value = mock_client
    mock_client.__aexit__.return_value = False
    mock_client.post = AsyncMock(return_value=mock_resp)

    with (
        patch("backend.app.core.realtime.settings") as mock_settings,
        patch("backend.app.core.realtime.httpx.AsyncClient", return_value=mock_client),
    ):
        mock_settings.SUPABASE_URL = "https://example.supabase.co"
        mock_settings.SUPABASE_SERVICE_ROLE_KEY = "srv-key-123"
        ok = await broadcast_tenant_mutation("org-1", "UPDATE", "deal", {"id": "deal-1"})

    assert ok is False
