import base64
import json
import uuid

import pytest
from sqlalchemy import func, select

from backend.app.application.services.credential_service import CredentialService
from backend.app.application.services.integration_mapping_service import IntegrationMappingService
from backend.app.core.config import settings
from backend.app.data.models.account import Account
from backend.app.data.models.activity import Activity
from backend.app.data.models.contact import Contact
from backend.app.data.models.dakini_calling import DakiniWebhookEvent
from backend.app.data.models.lead import Lead
from backend.app.data.models.organisation_integration import OrganisationIntegration

SIM_SECRET = "sim-caller-layer3-shared-secret-32ch"
APK_TOKEN = "sim-caller-apk-external-token-32ch"
MASTER_KEY = "sim-caller-phase5-master-key-32chars"


@pytest.fixture(autouse=True)
def _default_sim_webhook_env(monkeypatch):
    monkeypatch.setattr(settings, "CREDENTIALS_ENCRYPTION_KEY", MASTER_KEY)
    monkeypatch.setattr(settings, "SIM_CALLER_WEBHOOK_SECRET", SIM_SECRET)
    monkeypatch.setattr(settings, "SIM_CALLER_WEBHOOK_TOKEN", APK_TOKEN)


def _auth_headers(secret: str = SIM_SECRET, apk_token: str = APK_TOKEN) -> dict[str, str]:
    return {
        "X-Sim-Caller-Webhook-Secret": secret,
        "X-Sim-Caller-Webhook-Token": apk_token,
    }


def _build_payload(
    *,
    event: str = "call.completed",
    event_id: str = "evt-sim-1001",
    organisation_id: str = "11111111-1111-1111-1111-111111111111",
    call_id: str = "sim-call-1001",
    employee_id: str | None = "a3000000-0000-0000-0000-000000000001",
    employee_email: str | None = "david.sales@acme.com",
    customer_phone: str | None = "+91 98765-43210",
    customer_name: str | None = "Ravi Kumar",
    external_crm_id: str | None = None,
    direction: str | None = "outbound",
    outcome: str | None = "completed",
    sim_slot: int | str | None = 1,
    carrier_name: str | None = "Jio",
    started_at: str | None = "2026-12-05T10:00:00Z",
    ended_at: str | None = "2026-12-05T10:02:04Z",
    duration_seconds: int | float | None = 124,
) -> dict:
    return {
        "event": event,
        "event_id": event_id,
        "organisation_id": organisation_id,
        "timestamp": "2026-12-05T10:02:05Z",
        "call_id": call_id,
        "employee_id": employee_id,
        "employee_email": employee_email,
        "customer_phone": customer_phone,
        "customer_name": customer_name,
        "external_crm_id": external_crm_id,
        "direction": direction,
        "outcome": outcome,
        "sim_slot": sim_slot,
        "carrier_name": carrier_name,
        "started_at": started_at,
        "ended_at": ended_at,
        "duration_seconds": duration_seconds,
    }


@pytest.mark.asyncio
async def test_valid_call_completed_creates_lead_and_activity(client, db_session, seed_data, monkeypatch):
    monkeypatch.setattr(settings, "SIM_CALLER_WEBHOOK_SECRET", SIM_SECRET)

    payload = _build_payload()
    resp = await client.post("/v1/sim-caller/webhook", json=payload, headers=_auth_headers())
    assert resp.status_code == 200, resp.text
    body = resp.json()
    assert body["status"] == "processed"
    assert body["action"] == "created"
    assert body["lead_created"] is True
    assert body["employee_user_id"] == str(seed_data["sales_a1"].id)
    assert body["employee_match_status"] == "matched_by_id"

    lead = await db_session.scalar(select(Lead).where(Lead.id == uuid.UUID(body["lead_id"])))
    assert lead is not None
    assert lead.phone == "+919876543210"
    assert lead.name == "Ravi Kumar"
    assert lead.source == "SIM Caller"
    assert lead.assigned_to == seed_data["sales_a1"].id

    activity = await db_session.scalar(select(Activity).where(Activity.id == uuid.UUID(body["activity_id"])))
    assert activity is not None
    assert activity.type == "call"
    assert activity.status == "completed"
    assert activity.duration_seconds == 124
    assert activity.user_id == seed_data["sales_a1"].id
    assert activity.lead_id == lead.id
    meta = json.loads(activity.description)
    assert meta["source"] == "sim_caller"
    assert meta["call_id"] == "sim-call-1001"
    assert meta["sim_slot"] == 1
    assert meta["carrier_name"] == "Jio"
    assert meta["direction"] == "outbound"

    # Also verify it appears in GET /v1/telephony/history for the tenant
    history_resp = await client.get(
        "/v1/telephony/history",
        headers={
            "X-User-Id": str(seed_data["owner_a"].id),
            "X-Tenant-Id": str(seed_data["tenant_a"].id),
            "X-User-Roles": "owner",
        },
    )
    assert history_resp.status_code == 200, history_resp.text
    rows = history_resp.json()["data"]
    assert len(rows) == 1
    assert rows[0]["call_id"] == "sim-call-1001"
    assert rows[0]["source"] == "sim_caller"
    assert rows[0]["mode"] == "SIM_CALL"
    assert rows[0]["sim_slot"] == 1
    assert rows[0]["carrier_name"] == "Jio"
    assert rows[0]["employee_name"] == "David Sales Alpha"


@pytest.mark.asyncio
async def test_valid_call_missed_and_existing_lead_no_duplicate(client, db_session, seed_data, monkeypatch):
    monkeypatch.setattr(settings, "SIM_CALLER_WEBHOOK_SECRET", SIM_SECRET)

    existing_lead = Lead(
        organization_id=seed_data["tenant_a"].id,
        name="Priya Existing",
        phone="+919988776655",
        status="New",
        score=10,
    )
    db_session.add(existing_lead)
    await db_session.commit()

    # APK sends local 10-digit formatted phone without +91
    payload = _build_payload(
        event="call.missed",
        event_id="evt-sim-missed-01",
        call_id="sim-call-missed-01",
        customer_phone="9988776655",
        customer_name="Priya Caller",
        direction="inbound",
        outcome="missed",
        sim_slot=2,
        carrier_name="Airtel",
        duration_seconds=0,
        ended_at=None,
    )
    resp = await client.post("/v1/sim-caller/webhook", json=payload, headers=_auth_headers())
    assert resp.status_code == 200, resp.text
    body = resp.json()
    assert body["lead_created"] is False
    assert body["lead_id"] == str(existing_lead.id)
    assert body["call_status"] == "missed"

    lead_count = await db_session.scalar(
        select(func.count()).select_from(Lead).where(Lead.organization_id == seed_data["tenant_a"].id)
    )
    assert lead_count == 1

    activity = await db_session.scalar(select(Activity).where(Activity.id == uuid.UUID(body["activity_id"])))
    assert activity.status == "missed"
    assert activity.duration_seconds == 0


@pytest.mark.asyncio
async def test_existing_contact_matching_avoids_creating_duplicate_lead(client, db_session, seed_data, monkeypatch):
    monkeypatch.setattr(settings, "SIM_CALLER_WEBHOOK_SECRET", SIM_SECRET)

    account = Account(organization_id=seed_data["tenant_a"].id, name="Acme Customer Co")
    db_session.add(account)
    await db_session.flush()
    contact = Contact(
        organization_id=seed_data["tenant_a"].id,
        account_id=account.id,
        first_name="Suresh",
        last_name="Mehta",
        phone="+919112233445",
    )
    db_session.add(contact)
    await db_session.commit()

    payload = _build_payload(
        event_id="evt-sim-contact-01",
        call_id="sim-call-contact-01",
        customer_phone="09112233445",
        customer_name=None,
    )
    resp = await client.post("/v1/sim-caller/webhook", json=payload, headers=_auth_headers())
    assert resp.status_code == 200, resp.text
    body = resp.json()
    assert body["lead_created"] is False
    assert body["lead_id"] is None
    assert body["contact_id"] == str(contact.id)

    lead_count = await db_session.scalar(select(func.count()).select_from(Lead))
    assert lead_count == 0


@pytest.mark.asyncio
async def test_employee_mapping_by_email_fallback_and_cross_tenant_rejection(
    client, db_session, seed_data, monkeypatch
):
    monkeypatch.setattr(settings, "SIM_CALLER_WEBHOOK_SECRET", SIM_SECRET)

    # Employee UUID doesn't match CRM ID (APK-internal UUID), fallback matches email in same org
    payload = _build_payload(
        event_id="evt-sim-emp-email",
        call_id="sim-call-emp-email",
        employee_id=str(uuid.uuid4()),
        employee_email="EVA.SALES@acme.com",
        customer_phone="+919800001111",
    )
    resp = await client.post("/v1/sim-caller/webhook", json=payload, headers=_auth_headers())
    assert resp.status_code == 200, resp.text
    body = resp.json()
    assert body["employee_user_id"] == str(seed_data["sales_a2"].id)
    assert body["employee_match_status"] == "matched_by_email"

    # Cross-tenant employee_id from Tenant B must be rejected cleanly
    cross_tenant_payload = _build_payload(
        event_id="evt-sim-emp-cross",
        call_id="sim-call-emp-cross",
        employee_id=str(seed_data["sales_b"].id),
        employee_email="xander.sales@globex.com",
        customer_phone="+919800002222",
    )
    cross_resp = await client.post(
        "/v1/sim-caller/webhook", json=cross_tenant_payload, headers=_auth_headers()
    )
    assert cross_resp.status_code == 403


@pytest.mark.asyncio
async def test_duplicate_event_id_and_repeated_call_id_upsert(client, db_session, seed_data, monkeypatch):
    monkeypatch.setattr(settings, "SIM_CALLER_WEBHOOK_SECRET", SIM_SECRET)

    first_payload = _build_payload(
        event="call.missed",
        event_id="evt-sim-dedup-1",
        call_id="sim-call-shared-99",
        customer_phone="+919811122233",
        outcome="missed",
        duration_seconds=0,
        ended_at=None,
    )
    first = await client.post("/v1/sim-caller/webhook", json=first_payload, headers=_auth_headers())
    assert first.status_code == 200, first.text
    assert first.json()["action"] == "created"
    first_activity_id = first.json()["activity_id"]

    # 1. Exact duplicate event_id -> idempotent no-op
    duplicate = await client.post("/v1/sim-caller/webhook", json=first_payload, headers=_auth_headers())
    assert duplicate.status_code == 200, duplicate.text
    assert duplicate.json()["status"] == "duplicate"
    assert duplicate.json()["duplicate"] is True

    # 2. Repeated event with a new event_id for the same call_id updates the existing Activity
    follow_up_payload = _build_payload(
        event="call.completed",
        event_id="evt-sim-dedup-2",
        call_id="sim-call-shared-99",
        customer_phone="+919811122233",
        outcome="completed",
        duration_seconds=95,
    )
    updated = await client.post("/v1/sim-caller/webhook", json=follow_up_payload, headers=_auth_headers())
    assert updated.status_code == 200, updated.text
    assert updated.json()["action"] == "updated"
    assert updated.json()["activity_id"] == first_activity_id
    assert updated.json()["call_status"] == "completed"
    assert updated.json()["duration_seconds"] == 95

    activity_count = await db_session.scalar(select(func.count()).select_from(Activity))
    event_count = await db_session.scalar(select(func.count()).select_from(DakiniWebhookEvent))
    lead_count = await db_session.scalar(select(func.count()).select_from(Lead))
    assert activity_count == 1
    assert event_count == 2
    assert lead_count == 1

    activity = await db_session.scalar(select(Activity).where(Activity.id == uuid.UUID(first_activity_id)))
    meta = json.loads(activity.description)
    assert meta["event_ids"] == ["evt-sim-dedup-1", "evt-sim-dedup-2"]


@pytest.mark.asyncio
async def test_authentication_modes_and_invalid_auth(client, db_session, seed_data, monkeypatch):
    # 1. Missing internal gateway secret fails closed (503).
    monkeypatch.setattr(settings, "SIM_CALLER_WEBHOOK_SECRET", "")
    unconfigured = await client.post("/v1/sim-caller/webhook", json=_build_payload())
    assert unconfigured.status_code == 503

    monkeypatch.setattr(settings, "SIM_CALLER_WEBHOOK_SECRET", SIM_SECRET)

    # 2. Missing/invalid internal secret rejected with 401 even if APK token is present.
    assert (await client.post("/v1/sim-caller/webhook", json=_build_payload())).status_code == 401
    assert (
        await client.post(
            "/v1/sim-caller/webhook",
            json=_build_payload(),
            headers={"Authorization": f"Bearer {APK_TOKEN}"},
        )
    ).status_code == 401
    assert (
        await client.post(
            "/v1/sim-caller/webhook",
            json=_build_payload(),
            headers={"X-Sim-Caller-Webhook-Secret": "wrong-internal", "X-Sim-Caller-Webhook-Token": APK_TOKEN},
        )
    ).status_code == 401

    # 3. Missing APK token when internal secret IS valid -> rejected (401), never treats internal secret as APK token.
    assert (
        await client.post(
            "/v1/sim-caller/webhook",
            json=_build_payload(),
            headers={"X-Sim-Caller-Webhook-Secret": SIM_SECRET, "X-Sim-Caller-Webhook-Token": SIM_SECRET},
        )
    ).status_code == 401

    # 4. Unconfigured APK token in both DB and .env fails closed (503).
    monkeypatch.setattr(settings, "SIM_CALLER_WEBHOOK_TOKEN", "")
    assert (
        await client.post(
            "/v1/sim-caller/webhook",
            json=_build_payload(),
            headers={"X-Sim-Caller-Webhook-Secret": SIM_SECRET, "X-Sim-Caller-Webhook-Token": APK_TOKEN},
        )
    ).status_code == 503

    # 5. Missing DB row uses .env fallback cleanly with Bearer, X-API-Key, Basic, and forwarded token headers.
    monkeypatch.setattr(settings, "SIM_CALLER_WEBHOOK_TOKEN", APK_TOKEN)
    for idx, extra_headers in enumerate(
        (
            {"Authorization": f"Bearer {APK_TOKEN}"},
            {"X-API-Key": APK_TOKEN},
            {"Authorization": "Basic " + base64.b64encode(APK_TOKEN.encode("utf-8")).decode("ascii")},
            {"X-Sim-Caller-Webhook-Token": APK_TOKEN},
        ),
        start=1,
    ):
        resp = await client.post(
            "/v1/sim-caller/webhook",
            json=_build_payload(event_id=f"evt-auth-{idx}", call_id=f"call-auth-{idx}"),
            headers={"X-Sim-Caller-Webhook-Secret": SIM_SECRET, **extra_headers},
        )
        assert resp.status_code == 200, resp.text


@pytest.mark.asyncio
async def test_sim_caller_supabase_credential_precedence_and_fail_closed_revocation(
    client, db_session, seed_data, monkeypatch
):
    monkeypatch.setattr(settings, "SIM_CALLER_WEBHOOK_SECRET", SIM_SECRET)
    monkeypatch.setattr(settings, "SIM_CALLER_WEBHOOK_TOKEN", "env-sim-fallback-token-001")

    svc = CredentialService(db_session)
    tenant_a = str(seed_data["tenant_a"].id)
    tenant_b = str(seed_data["tenant_b"].id)

    # 1. Global DB credential overrides .env fallback.
    await svc.set_credential("sim_caller", "webhook_token", "db-global-sim-token")
    env_attempt = await client.post(
        "/v1/sim-caller/webhook",
        json=_build_payload(
            organisation_id=tenant_b,
            employee_id=str(seed_data["sales_b"].id),
            employee_email="xander.sales@globex.com",
            event_id="evt-cred-1",
            call_id="call-cred-1",
        ),
        headers=_auth_headers(apk_token="env-sim-fallback-token-001"),
    )
    assert env_attempt.status_code == 401

    global_ok = await client.post(
        "/v1/sim-caller/webhook",
        json=_build_payload(
            organisation_id=tenant_b,
            employee_id=str(seed_data["sales_b"].id),
            employee_email="xander.sales@globex.com",
            event_id="evt-cred-2",
            call_id="call-cred-2",
        ),
        headers=_auth_headers(apk_token="db-global-sim-token"),
    )
    assert global_ok.status_code == 200, global_ok.text

    # 2. Org-specific credential overrides global for Tenant A without affecting Tenant B.
    await svc.set_credential(
        "sim_caller", "webhook_token", "db-tenant-a-sim-token", organization_id=seed_data["tenant_a"].id
    )
    tenant_a_global_rejected = await client.post(
        "/v1/sim-caller/webhook",
        json=_build_payload(organisation_id=tenant_a, event_id="evt-cred-3", call_id="call-cred-3"),
        headers=_auth_headers(apk_token="db-global-sim-token"),
    )
    assert tenant_a_global_rejected.status_code == 401

    tenant_a_ok = await client.post(
        "/v1/sim-caller/webhook",
        json=_build_payload(organisation_id=tenant_a, event_id="evt-cred-4", call_id="call-cred-4"),
        headers=_auth_headers(apk_token="db-tenant-a-sim-token"),
    )
    assert tenant_a_ok.status_code == 200, tenant_a_ok.text

    # 3. Revoked org credential fails closed (401) and NEVER falls back to global or .env.
    await svc.revoke_credential("sim_caller", "webhook_token", organization_id=seed_data["tenant_a"].id)
    for tok in ("db-tenant-a-sim-token", "db-global-sim-token", "env-sim-fallback-token-001"):
        revoked_resp = await client.post(
            "/v1/sim-caller/webhook",
            json=_build_payload(organisation_id=tenant_a, event_id="evt-cred-rev", call_id="call-cred-rev"),
            headers=_auth_headers(apk_token=tok),
        )
        assert revoked_resp.status_code == 401
        assert "revoked" in revoked_resp.text.lower()
        assert tok not in revoked_resp.text

    # 4. Revoked global credential also fails closed without falling back to .env.
    await svc.revoke_credential("sim_caller", "webhook_token")
    global_revoked = await client.post(
        "/v1/sim-caller/webhook",
        json=_build_payload(
            organisation_id=tenant_b,
            employee_id=str(seed_data["sales_b"].id),
            employee_email="xander.sales@globex.com",
            event_id="evt-cred-rev2",
            call_id="call-cred-rev2",
        ),
        headers=_auth_headers(apk_token="env-sim-fallback-token-001"),
    )
    assert global_revoked.status_code == 401


@pytest.mark.asyncio
async def test_missing_invalid_fields_and_unknown_organisation(client, seed_data, monkeypatch):
    monkeypatch.setattr(settings, "SIM_CALLER_WEBHOOK_SECRET", SIM_SECRET)

    unsupported_event = await client.post(
        "/v1/sim-caller/webhook",
        json=_build_payload(event="call.started"),
        headers=_auth_headers(),
    )
    missing_call_id = await client.post(
        "/v1/sim-caller/webhook",
        json={**_build_payload(), "call_id": ""},
        headers=_auth_headers(),
    )
    invalid_phone = await client.post(
        "/v1/sim-caller/webhook",
        json=_build_payload(customer_phone="not-a-phone"),
        headers=_auth_headers(),
    )
    negative_duration = await client.post(
        "/v1/sim-caller/webhook",
        json=_build_payload(duration_seconds=-5),
        headers=_auth_headers(),
    )
    unknown_org = await client.post(
        "/v1/sim-caller/webhook",
        json=_build_payload(organisation_id=str(uuid.uuid4())),
        headers=_auth_headers(),
    )

    assert unsupported_event.status_code == 422
    assert missing_call_id.status_code == 422
    assert invalid_phone.status_code == 422
    assert negative_duration.status_code == 422
    assert unknown_org.status_code == 404


@pytest.mark.asyncio
async def test_crm_test_connectivity_event_authenticates_without_db_writes(
    client, db_session, seed_data, monkeypatch
):
    monkeypatch.setattr(settings, "SIM_CALLER_WEBHOOK_SECRET", SIM_SECRET)
    monkeypatch.setattr(settings, "SIM_CALLER_WEBHOOK_TOKEN", APK_TOKEN)

    test_payload = {
        "event": "crm.test",
        "organisation_id": str(uuid.uuid4()),
        "message": "Dakini Backend CRM connectivity test",
        "sent_at": "2026-12-07T08:40:21.206851+00:00",
    }

    # Invalid credentials must still be rejected before handling crm.test.
    missing_secret_resp = await client.post(
        "/v1/sim-caller/webhook",
        json=test_payload,
        headers={"Authorization": f"Bearer {APK_TOKEN}"},
    )
    assert missing_secret_resp.status_code == 401

    wrong_token_resp = await client.post(
        "/v1/sim-caller/webhook",
        json=test_payload,
        headers={"X-Sim-Caller-Webhook-Secret": SIM_SECRET, "Authorization": "Bearer wrong-token"},
    )
    assert wrong_token_resp.status_code == 401

    # Valid credentials + crm.test succeed cleanly with HTTP 200 and zero DB writes.
    ok_resp = await client.post(
        "/v1/sim-caller/webhook",
        json=test_payload,
        headers={"X-Sim-Caller-Webhook-Secret": SIM_SECRET, "Authorization": f"Bearer {APK_TOKEN}"},
    )
    assert ok_resp.status_code == 200, ok_resp.text
    body = ok_resp.json()
    assert body["status"] == "ok"
    assert body["event"] == "crm.test"
    assert body["authenticated"] is True
    assert body["organisation_id"] == test_payload["organisation_id"]

    for model in (Lead, Contact, Activity, DakiniWebhookEvent):
        assert await db_session.scalar(select(func.count()).select_from(model)) == 0


@pytest.mark.asyncio
async def test_external_sim_caller_org_mapping_resolution_and_cross_tenant_isolation(
    client, db_session, seed_data, monkeypatch
):
    monkeypatch.setattr(settings, "SIM_CALLER_WEBHOOK_SECRET", SIM_SECRET)
    monkeypatch.setattr(settings, "SIM_CALLER_WEBHOOK_TOKEN", APK_TOKEN)

    ext_org_a = str(uuid.uuid4())
    ext_org_b = str(uuid.uuid4())
    unmapped_ext_org = str(uuid.uuid4())

    # 1. Unmapped external org: crm.test passes connectivity, real call returns 404 & never auto-creates mapping.
    test_unmapped = await client.post(
        "/v1/sim-caller/webhook",
        json={"event": "crm.test", "organisation_id": unmapped_ext_org},
        headers={"X-Sim-Caller-Webhook-Secret": SIM_SECRET, "Authorization": f"Bearer {APK_TOKEN}"},
    )
    assert test_unmapped.status_code == 200
    assert test_unmapped.json()["mapped"] is False

    call_unmapped = await client.post(
        "/v1/sim-caller/webhook",
        json=_build_payload(organisation_id=unmapped_ext_org, event_id="evt-unmapped", call_id="call-unmapped"),
        headers={"X-Sim-Caller-Webhook-Secret": SIM_SECRET, "Authorization": f"Bearer {APK_TOKEN}"},
    )
    assert call_unmapped.status_code == 404
    assert await db_session.scalar(select(func.count()).select_from(OrganisationIntegration)) == 0
    assert await db_session.scalar(select(func.count()).select_from(Activity)) == 0

    # 2. Explicit mapping for Tenant A (dedicated token) and Tenant B (workspace/global token).
    svc = IntegrationMappingService(db_session)
    row_a, tok_a = await svc.create_mapping(
        organization_id=seed_data["tenant_a"].id,
        actor_user_id=seed_data["owner_a"].id,
        external_organisation_id=ext_org_a,
        external_organisation_name="SIM Org Alpha",
        generate_token=True,
    )
    row_b, _ = await svc.create_mapping(
        organization_id=seed_data["tenant_b"].id,
        actor_user_id=seed_data["owner_b"].id,
        external_organisation_id=ext_org_b,
        external_organisation_name="SIM Org Beta",
    )

    # 3. Dedicated token rejects global .env token and cross-tenant org payloads.
    global_rejected_on_a = await client.post(
        "/v1/sim-caller/webhook",
        json=_build_payload(organisation_id=ext_org_a, event_id="evt-map-rej-1", call_id="call-map-rej-1"),
        headers={"X-Sim-Caller-Webhook-Secret": SIM_SECRET, "Authorization": f"Bearer {APK_TOKEN}"},
    )
    assert global_rejected_on_a.status_code == 401

    cross_tenant_token = await client.post(
        "/v1/sim-caller/webhook",
        json=_build_payload(organisation_id=ext_org_b, event_id="evt-map-rej-2", call_id="call-map-rej-2"),
        headers={"X-Sim-Caller-Webhook-Secret": SIM_SECRET, "Authorization": f"Bearer {tok_a}"},
    )
    assert cross_tenant_token.status_code == 401

    unmapped_with_tok_a = await client.post(
        "/v1/sim-caller/webhook",
        json={"event": "crm.test", "organisation_id": unmapped_ext_org},
        headers={"X-Sim-Caller-Webhook-Secret": SIM_SECRET, "Authorization": f"Bearer {tok_a}"},
    )
    assert unmapped_with_tok_a.status_code == 401

    # 4. Mapped crm.test and call.completed resolve ext_org_a -> tenant_a cleanly (even if APK employee is unmapped).
    test_mapped = await client.post(
        "/v1/sim-caller/webhook",
        json={"event": "crm.test", "organisation_id": ext_org_a},
        headers={"X-Sim-Caller-Webhook-Secret": SIM_SECRET, "Authorization": f"Bearer {tok_a}"},
    )
    assert test_mapped.status_code == 200
    assert test_mapped.json()["mapped"] is True
    assert test_mapped.json()["crm_organisation_id"] == str(seed_data["tenant_a"].id)

    call_mapped = await client.post(
        "/v1/sim-caller/webhook",
        json=_build_payload(
            organisation_id=ext_org_a,
            event_id="evt-mapped-a-1",
            call_id="call-mapped-a-1",
            employee_id=str(uuid.uuid4()),
            employee_email="apk.rep@external-sim.io",
            customer_phone="+91 98111-22334",
            customer_name="Mapped Call Lead",
        ),
        headers={"X-Sim-Caller-Webhook-Secret": SIM_SECRET, "Authorization": f"Bearer {tok_a}"},
    )
    assert call_mapped.status_code == 200, call_mapped.text
    call_body = call_mapped.json()
    assert call_body["organization_id"] == str(seed_data["tenant_a"].id)
    assert call_body["employee_match_status"] == "unmapped"

    activity = await db_session.scalar(select(Activity).where(Activity.id == uuid.UUID(call_body["activity_id"])))
    assert activity is not None
    assert activity.organization_id == seed_data["tenant_a"].id
    meta = json.loads(activity.description)
    assert meta["external_organisation_id"] == ext_org_a
    assert meta["organisation_mapping_source"] == "mapped"

    # 5. Pausing/revoking the integration fails closed (403) with zero fallback.
    await svc.update_mapping(
        mapping_id=row_a.id,
        organization_id=seed_data["tenant_a"].id,
        actor_user_id=seed_data["owner_a"].id,
        status="paused",
    )
    paused_resp = await client.post(
        "/v1/sim-caller/webhook",
        json=_build_payload(organisation_id=ext_org_a, event_id="evt-mapped-paused", call_id="call-mapped-paused"),
        headers={"X-Sim-Caller-Webhook-Secret": SIM_SECRET, "Authorization": f"Bearer {tok_a}"},
    )
    assert paused_resp.status_code == 403
