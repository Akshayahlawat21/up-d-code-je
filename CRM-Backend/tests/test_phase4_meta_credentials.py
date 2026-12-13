"""Phase 4 tests for Meta credentials in CredentialService and MetaIntegration encryption."""

import hashlib
import hmac
import json
import uuid

import pytest
from sqlalchemy import select

from backend.app.application.services.credential_service import CredentialService
from backend.app.core.config import settings
from backend.app.core.secrets import decrypt_credential, encrypt_credential
from backend.app.data.models.meta_integration import MetaIntegration
from backend.scripts.migrate_credentials_to_supabase import (
    audit_meta_records,
    create_encrypted_backup,
    migrate_meta_tokens,
    rollback_meta_from_backup,
)

MASTER_KEY = "phase4-meta-credentials-master-key-001"


@pytest.mark.asyncio
async def test_meta_webhook_verify_signature_and_sync_use_credential_service(
    client, db_session, seed_data, monkeypatch
):
    import backend.app.api.routes.meta_webhook as meta_mod

    monkeypatch.setattr(settings, "CREDENTIALS_ENCRYPTION_KEY", MASTER_KEY)
    monkeypatch.setattr(settings, "META_VERIFY_TOKEN", "env-verify-token")
    monkeypatch.setattr(settings, "META_APP_SECRET", "env-app-secret")
    monkeypatch.setattr(settings, "META_ACCESS_TOKEN", "env-access-token")

    svc = CredentialService(db_session)
    await svc.set_credential("meta", "verify_token", "db-meta-verify-token")
    await svc.set_credential("meta", "app_secret", "db-meta-app-secret")
    await svc.set_credential(
        "meta",
        "access_token",
        "db-meta-tenant-a-access-token",
        organization_id=seed_data["tenant_a"].id,
    )

    # 1. Verify webhook uses DB verify_token cleanly and ignores old env token.
    bad_verify = await client.get(
        "/v1/meta-ads/webhook",
        params={"hub.mode": "subscribe", "hub.challenge": "999", "hub.verify_token": "env-verify-token"},
    )
    assert bad_verify.status_code == 403

    good_verify = await client.get(
        "/v1/meta-ads/webhook",
        params={"hub.mode": "subscribe", "hub.challenge": "999", "hub.verify_token": "db-meta-verify-token"},
    )
    assert good_verify.status_code == 200
    assert good_verify.text == "999"

    # 2. POST /webhook validates HMAC using DB app_secret.
    body_bytes = json.dumps({"sample": {"field": "leadgen", "value": {"leadgen_id": "444444444444"}}}).encode("utf-8")
    valid_sig = "sha256=" + hmac.new(b"db-meta-app-secret", body_bytes, hashlib.sha256).hexdigest()
    bad_sig = "sha256=" + hmac.new(b"env-app-secret", body_bytes, hashlib.sha256).hexdigest()

    assert (
        await client.post(
            "/v1/meta-ads/webhook",
            content=body_bytes,
            headers={"Content-Type": "application/json", "X-Hub-Signature-256": bad_sig},
        )
    ).status_code == 403
    assert (
        await client.post(
            "/v1/meta-ads/webhook",
            content=body_bytes,
            headers={"Content-Type": "application/json", "X-Hub-Signature-256": valid_sig},
        )
    ).status_code == 200

    # 3. Revoked meta/verify_token must fail closed (503) and NEVER fall back to .env.
    await svc.revoke_credential("meta", "verify_token")
    revoked_verify = await client.get(
        "/v1/meta-ads/webhook",
        params={"hub.mode": "subscribe", "hub.challenge": "999", "hub.verify_token": "env-verify-token"},
    )
    assert revoked_verify.status_code == 503
    assert "env-verify-token" not in revoked_verify.text
    assert "db-meta-verify-token" not in revoked_verify.text


@pytest.mark.asyncio
async def test_meta_manual_connect_encrypts_token_and_preserves_legacy_compatibility(
    client, db_session, seed_data, monkeypatch
):
    import backend.app.api.routes.meta_webhook as meta_mod

    monkeypatch.setattr(settings, "CREDENTIALS_ENCRYPTION_KEY", MASTER_KEY)

    async def fake_resolve_token(token: str, page_id: str) -> tuple[str, str]:
        return token, page_id

    class FakeResp:
        status_code = 200
        text = '{"success": true}'

        def json(self):
            return {"data": []}

    class FakeHttp:
        def __init__(self, timeout=None):
            pass

        async def __aenter__(self):
            return self

        async def __aexit__(self, *_args):
            return None

        async def post(self, *args, **kwargs):
            return FakeResp()

        async def delete(self, *args, **kwargs):
            return FakeResp()

    monkeypatch.setattr(meta_mod, "resolve_meta_page_token", fake_resolve_token)
    monkeypatch.setattr(meta_mod.httpx, "AsyncClient", FakeHttp)

    headers = {
        "X-User-Id": str(seed_data["owner_a"].id),
        "X-Tenant-Id": str(seed_data["tenant_a"].id),
        "X-User-Roles": "owner",
    }
    resp = await client.post(
        "/v1/meta-ads/manual-connect",
        headers=headers,
        json={
            "page_id": "page_enc_123",
            "page_name": "Encrypted Page",
            "page_access_token": "EAA_PLAIN_PAGE_TOKEN_XYZ",
        },
    )
    assert resp.status_code == 200, resp.text
    assert "EAA_PLAIN_PAGE_TOKEN_XYZ" not in resp.text

    row = await db_session.scalar(
        select(MetaIntegration).where(MetaIntegration.page_id == "page_enc_123")
    )
    assert row is not None
    assert row.token_encrypted is True
    assert row.page_access_token != "EAA_PLAIN_PAGE_TOKEN_XYZ"
    assert decrypt_credential(row.page_access_token) == "EAA_PLAIN_PAGE_TOKEN_XYZ"

    # Legacy plaintext row remains readable cleanly via _decrypt_meta_page_token until migrated.
    legacy_row = MetaIntegration(
        id=uuid.uuid4(),
        organization_id=seed_data["tenant_a"].id,
        page_id="page_legacy_456",
        page_name="Legacy Plaintext Page",
        page_access_token="EAA_LEGACY_PLAIN_TOKEN",
        token_encrypted=False,
        is_active=True,
    )
    db_session.add(legacy_row)
    await db_session.commit()
    assert meta_mod._decrypt_meta_page_token(legacy_row) == "EAA_LEGACY_PLAIN_TOKEN"

    # Disconnect still works cleanly with encrypted tokens.
    disc = await client.delete("/v1/meta-ads/integrations/page_enc_123", headers=headers)
    assert disc.status_code == 200
    assert disc.json()["status"] == "disconnected"


@pytest.mark.asyncio
async def test_meta_token_migration_backup_dry_run_verify_and_rollback(
    db_session, seed_data, tmp_path, monkeypatch
):
    monkeypatch.setattr(settings, "CREDENTIALS_ENCRYPTION_KEY", MASTER_KEY)

    legacy = MetaIntegration(
        id=uuid.uuid4(),
        organization_id=seed_data["tenant_a"].id,
        page_id="page_mig_1",
        page_name="Migration Page",
        page_access_token="EAA_MIG_PLAIN_TOKEN",
        token_encrypted=False,
        is_active=True,
    )
    already_enc = MetaIntegration(
        id=uuid.uuid4(),
        organization_id=seed_data["tenant_b"].id,
        page_id="page_mig_2",
        page_name="Already Encrypted Page",
        page_access_token=encrypt_credential("EAA_ALREADY_ENC"),
        token_encrypted=True,
        is_active=True,
    )
    db_session.add_all([legacy, already_enc])
    await db_session.commit()

    # 1. Backup never stores plaintext tokens.
    backup_path = tmp_path / "meta_backup.json"
    backup_info = await create_encrypted_backup(db_session, backup_path)
    assert backup_info["meta_rows_backed_up"] == 2
    assert "EAA_MIG_PLAIN_TOKEN" not in backup_path.read_text(encoding="utf-8")
    assert "EAA_ALREADY_ENC" not in backup_path.read_text(encoding="utf-8")

    # 2. Dry run reports 1 row without modifying DB.
    dry = await migrate_meta_tokens(db_session, dry_run=True)
    assert dry["migrated_count"] == 1
    assert dry["already_encrypted"] == 1
    await db_session.refresh(legacy)
    assert legacy.token_encrypted is False
    assert legacy.page_access_token == "EAA_MIG_PLAIN_TOKEN"

    # 3. Actual migration encrypts legacy row and sets token_encrypted=True.
    live = await migrate_meta_tokens(db_session, dry_run=False)
    assert live["migrated_count"] == 1
    await db_session.refresh(legacy)
    assert legacy.token_encrypted is True
    assert decrypt_credential(legacy.page_access_token) == "EAA_MIG_PLAIN_TOKEN"

    audit_after = await audit_meta_records(db_session)
    assert audit_after == {"total": 2, "encrypted": 2, "legacy_plaintext": 0}

    # 4. Rollback restores original legacy state cleanly.
    rb = await rollback_meta_from_backup(db_session, backup_path)
    assert rb["restored"] == 2
    await db_session.refresh(legacy)
    assert legacy.token_encrypted is False
    assert legacy.page_access_token == "EAA_MIG_PLAIN_TOKEN"
