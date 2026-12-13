import uuid

import pytest
from sqlalchemy import select

from backend.app.data.models.organisation_integration import OrganisationIntegration


def _headers(user_id: uuid.UUID, tenant_id: uuid.UUID, role: str) -> dict[str, str]:
    return {
        "X-User-Id": str(user_id),
        "X-Tenant-Id": str(tenant_id),
        "X-User-Roles": role,
    }


@pytest.mark.asyncio
async def test_organisation_integration_crud_rbac_and_isolation(client, db_session, seed_data):
    ext_org_a = str(uuid.uuid4())
    owner_a_headers = _headers(seed_data["owner_a"].id, seed_data["tenant_a"].id, "owner")
    sales_a_headers = _headers(seed_data["sales_a1"].id, seed_data["tenant_a"].id, "salesperson")
    owner_b_headers = _headers(seed_data["owner_b"].id, seed_data["tenant_b"].id, "owner")

    # 1. Salesperson cannot create a tenant integration mapping.
    forbidden = await client.post(
        "/v1/integrations/sim-caller",
        json={"external_organisation_id": ext_org_a, "external_organisation_name": "Unauthorized"},
        headers=sales_a_headers,
    )
    assert forbidden.status_code == 403

    # 2. Owner creates explicit mapping with generated one-time dedicated token.
    created = await client.post(
        "/v1/integrations/sim-caller",
        json={
            "external_organisation_id": ext_org_a.upper(),
            "external_organisation_name": "Dakini SIM Caller Team A",
            "generate_token": True,
        },
        headers=owner_a_headers,
    )
    assert created.status_code == 201, created.text
    created_data = created.json()["data"]
    assert created_data["organization_id"] == str(seed_data["tenant_a"].id)
    assert created_data["external_organisation_id"] == ext_org_a.lower()
    assert created_data["has_dedicated_token"] is True
    assert created_data["status"] == "active"
    assert created_data["one_time_webhook_token"]
    mapping_id = created_data["id"]

    # 3. GET never leaks plaintext token or token hash.
    listed = await client.get("/v1/integrations/sim-caller", headers=owner_a_headers)
    assert listed.status_code == 200, listed.text
    list_data = listed.json()["data"]
    assert list_data["crm_organization_id"] == str(seed_data["tenant_a"].id)
    assert len(list_data["mappings"]) == 1
    assert "one_time_webhook_token" not in list_data["mappings"][0]
    assert created_data["one_time_webhook_token"] not in listed.text

    # 4. Tenant B cannot claim Tenant A's external_organisation_id or mutate Tenant A's mapping.
    hijack_attempt = await client.post(
        "/v1/integrations/sim-caller",
        json={"external_organisation_id": ext_org_a, "external_organisation_name": "Hijack"},
        headers=owner_b_headers,
    )
    assert hijack_attempt.status_code == 409

    cross_patch = await client.patch(
        f"/v1/integrations/sim-caller/{mapping_id}",
        json={"status": "paused"},
        headers=owner_b_headers,
    )
    assert cross_patch.status_code == 404

    cross_delete = await client.delete(
        f"/v1/integrations/sim-caller/{mapping_id}",
        headers=owner_b_headers,
    )
    assert cross_delete.status_code == 404

    # 5. Tenant A owner can pause, rotate token, reactivate, and delete cleanly.
    paused = await client.patch(
        f"/v1/integrations/sim-caller/{mapping_id}",
        json={"status": "paused"},
        headers=owner_a_headers,
    )
    assert paused.status_code == 200
    assert paused.json()["data"]["status"] == "paused"
    assert paused.json()["data"]["is_active"] is False

    rotated = await client.patch(
        f"/v1/integrations/sim-caller/{mapping_id}",
        json={"status": "active", "generate_token": True},
        headers=owner_a_headers,
    )
    assert rotated.status_code == 200
    rotated_data = rotated.json()["data"]
    assert rotated_data["status"] == "active"
    assert rotated_data["is_active"] is True
    assert rotated_data["one_time_webhook_token"] != created_data["one_time_webhook_token"]

    deleted = await client.delete(f"/v1/integrations/sim-caller/{mapping_id}", headers=owner_a_headers)
    assert deleted.status_code == 200
    assert await db_session.scalar(select(OrganisationIntegration)) is None
