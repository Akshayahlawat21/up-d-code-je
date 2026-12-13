import pytest
from httpx import AsyncClient, ASGITransport
from backend.app.main import app
from backend.app.core.config import settings


@pytest.mark.asyncio
async def test_meta_webhook_status():
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
        resp = await client.get("/v1/meta-ads/status")
        assert resp.status_code == 200
        data = resp.json()
        assert data["status"] == "ready"
        assert data["webhook_endpoint"] == "/v1/meta-ads/webhook"


@pytest.mark.asyncio
async def test_meta_webhook_verification_success():
    challenge = "1158201444"
    verify_token = settings.META_VERIFY_TOKEN

    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
        resp = await client.get(
            "/v1/meta-ads/webhook",
            params={
                "hub.mode": "subscribe",
                "hub.challenge": challenge,
                "hub.verify_token": verify_token,
            },
        )
        assert resp.status_code == 200
        assert resp.text == challenge


@pytest.mark.asyncio
async def test_meta_webhook_verification_invalid_token():
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
        resp = await client.get(
            "/v1/meta-ads/webhook",
            params={
                "hub.mode": "subscribe",
                "hub.challenge": "12345",
                "hub.verify_token": "wrong_token",
            },
        )
        assert resp.status_code == 403
        assert "mismatch" in resp.text


@pytest.mark.asyncio
async def test_meta_webhook_sample_event():
    sample_payload = {
        "sample": {
            "field": "leadgen",
            "value": {
                "ad_id": "444444444",
                "form_id": "444444444444",
                "leadgen_id": "444444444444",
                "created_time": 1794904262,
                "page_id": "444444444444",
                "adgroup_id": "444444444444",
            },
        }
    }
    created_ids = []
    try:
        async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
            resp = await client.post("/v1/meta-ads/webhook", json=sample_payload)
            assert resp.status_code == 200
            data = resp.json()
            assert data["status"] == "EVENT_RECEIVED"
            assert "processed_leads" in data
            assert data["count"] in (0, 1)
            created_ids = data.get("processed_leads", [])
    finally:
        if created_ids:
            import uuid
            from backend.app.data.database import get_session_factory
            from sqlalchemy import delete
            from backend.app.data.models.lead import Lead, LeadSignal
            factory = get_session_factory()
            async with factory() as session:
                uids = [uuid.UUID(str(cid)) for cid in created_ids]
                await session.execute(delete(LeadSignal).where(LeadSignal.lead_id.in_(uids)))
                await session.execute(delete(Lead).where(Lead.id.in_(uids)))
                await session.commit()


@pytest.mark.asyncio
async def test_meta_oauth_url_and_permissions():
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
        # Salesperson role should be forbidden (403)
        resp_sales = await client.get(
            "/v1/meta-ads/oauth/url",
            headers={
                "X-User-Id": "usr_sales_1",
                "X-Tenant-Id": "b4b76cde-a5e0-5ffb-9670-2df601cd5eef",
                "X-User-Roles": "salesperson",
            }
        )
        assert resp_sales.status_code == 403

        # Owner role should succeed (200)
        resp_owner = await client.get(
            "/v1/meta-ads/oauth/url",
            headers={
                "X-User-Id": "usr_owner_1",
                "X-Tenant-Id": "b4b76cde-a5e0-5ffb-9670-2df601cd5eef",
                "X-User-Roles": "owner",
            }
        )
        assert resp_owner.status_code == 200
        data = resp_owner.json()
        assert "oauth_url" in data
        assert "facebook.com" in data["oauth_url"]


@pytest.mark.asyncio
async def test_meta_manual_connect_and_disconnect():
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
        headers = {
            "X-User-Id": "usr_owner_1",
            "X-Tenant-Id": "b4b76cde-a5e0-5ffb-9670-2df601cd5eef",
            "X-User-Roles": "owner",
        }
        # Connect test page
        connect_resp = await client.post(
            "/v1/meta-ads/manual-connect",
            headers=headers,
            json={
                "page_id": "test_page_999",
                "page_name": "Test Acme Page",
                "page_access_token": "EAAX_test_token_999",
            }
        )
        assert connect_resp.status_code == 200
        assert connect_resp.json()["status"] == "connected"

        # List integrations
        list_resp = await client.get("/v1/meta-ads/integrations", headers=headers)
        assert list_resp.status_code == 200
        integrations = list_resp.json()["integrations"]
        assert any(i["page_id"] == "test_page_999" for i in integrations)

        # Disconnect test page
        disc_resp = await client.delete("/v1/meta-ads/integrations/test_page_999", headers=headers)
        assert disc_resp.status_code == 200
        assert disc_resp.json()["status"] == "disconnected"


