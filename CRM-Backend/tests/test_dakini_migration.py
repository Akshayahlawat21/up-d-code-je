"""Phase 2 tests for safe Dakini legacy audit, backup, re-encryption, verify, and rollback."""

import base64
import hashlib
import json
import uuid

import pytest
from cryptography.fernet import Fernet
from sqlalchemy import select

from backend.app.core.config import settings
from backend.app.core.secrets import DAKINI_WEBHOOK_SALT, encrypt_dakini_url, identify_and_decrypt_dakini_url
from backend.app.data.models.dakini_calling import DakiniAgentIntegration
from backend.scripts.migrate_credentials_to_supabase import (
    audit_dakini_records,
    create_encrypted_backup,
    reencrypt_legacy_dakini_records,
    rollback_dakini_from_backup,
    verify_dakini_records,
)


def _legacy_jwt_encrypt(url: str, jwt_secret: str) -> str:
    material = hashlib.sha256((jwt_secret + DAKINI_WEBHOOK_SALT).encode("utf-8")).digest()
    return Fernet(base64.urlsafe_b64encode(material)).encrypt(url.encode("utf-8")).decode("utf-8")


@pytest.mark.asyncio
async def test_dakini_mixed_key_audit_backup_reencrypt_verify_and_rollback(
    db_session, seed_data, tmp_path, monkeypatch
):
    legacy_jwt = "legacy-jwt-secret-used-previously"
    dedicated_key = "dedicated-dakini-agent-key-2026"
    monkeypatch.setattr(settings, "JWT_SECRET", legacy_jwt)
    monkeypatch.setattr(settings, "DAKINI_AGENT_ENCRYPTION_KEY", dedicated_key)
    monkeypatch.setattr(settings, "CREDENTIALS_ENCRYPTION_KEY", "central-creds-key-2026")
    monkeypatch.setattr(settings, "ALLOW_LEGACY_JWT_SECRET_DECRYPT", False)

    dedicated_url = "https://webhook.dakini-ai.com/auth/agent-dedicated/hook1"
    legacy_url = "https://webhook.dakini-ai.com/auth/agent-legacy/hook2"

    row_dedicated = DakiniAgentIntegration(
        id=uuid.uuid4(),
        organization_id=seed_data["tenant_a"].id,
        user_id=seed_data["owner_a"].id,
        created_by=seed_data["owner_a"].id,
        name="Dedicated Agent",
        provider_agent_id="agent-dedicated",
        telephony_number="+919876543210",
        inbound_webhook_url_encrypted=encrypt_dakini_url(dedicated_url),
        callback_token_hash="hash-dedicated-" + uuid.uuid4().hex[:16],
        is_default=False,
        is_active=True,
    )
    row_legacy = DakiniAgentIntegration(
        id=uuid.uuid4(),
        organization_id=seed_data["tenant_a"].id,
        user_id=seed_data["owner_a"].id,
        created_by=seed_data["owner_a"].id,
        name="Legacy Agent",
        provider_agent_id="agent-legacy",
        telephony_number="+919876543211",
        inbound_webhook_url_encrypted=_legacy_jwt_encrypt(legacy_url, legacy_jwt),
        callback_token_hash="hash-legacy-" + uuid.uuid4().hex[:16],
        is_default=True,
        is_active=True,
    )
    original_legacy_ciphertext = row_legacy.inbound_webhook_url_encrypted
    db_session.add_all([row_dedicated, row_legacy])
    await db_session.commit()

    # 1. Dry-run audit without legacy flag detects 1 undecryptable row cleanly.
    audit_strict = await audit_dakini_records(db_session, allow_legacy_jwt_fallback=False)
    assert audit_strict["total"] == 2
    assert audit_strict["dakini_agent_key"] == 1
    assert audit_strict["undecryptable"] == 1
    assert str(row_legacy.id) in audit_strict["undecryptable_ids"]

    # 2. Dry-run audit WITH explicit legacy flag identifies the exact legacy row.
    audit_legacy = await audit_dakini_records(db_session, allow_legacy_jwt_fallback=True)
    assert audit_legacy["total"] == 2
    assert audit_legacy["dakini_agent_key"] == 1
    assert audit_legacy["legacy_jwt_secret"] == 1
    assert audit_legacy["undecryptable"] == 0
    assert audit_legacy["legacy_ids"] == [str(row_legacy.id)]

    # 3. Create encrypted backup before mutating any DB rows.
    backup_file = tmp_path / "dakini_backup.json"
    backup_meta = await create_encrypted_backup(db_session, backup_file)
    assert backup_meta["dakini_rows_backed_up"] == 2
    backup_text = backup_file.read_text(encoding="utf-8")
    assert legacy_url not in backup_text
    assert dedicated_url not in backup_text
    assert original_legacy_ciphertext in backup_text

    # 4. Dry-run re-encryption leaves DB untouched.
    dry = await reencrypt_legacy_dakini_records(
        db_session, allow_legacy_jwt_fallback=True, dry_run=True
    )
    assert dry["reencrypted_count"] == 1
    await db_session.refresh(row_legacy)
    assert row_legacy.inbound_webhook_url_encrypted == original_legacy_ciphertext

    # 5. Execute real re-encryption & verify both rows decrypt with dedicated key ONLY.
    migrated = await reencrypt_legacy_dakini_records(
        db_session, allow_legacy_jwt_fallback=True, dry_run=False
    )
    assert migrated["reencrypted_count"] == 1
    assert migrated["already_dedicated"] == 1

    verified = await verify_dakini_records(db_session)
    assert verified["verified"] is True
    assert verified["dakini_agent_key"] == 2
    assert verified["legacy_jwt_secret"] == 0
    assert verified["undecryptable"] == 0

    await db_session.refresh(row_legacy)
    plain, src = identify_and_decrypt_dakini_url(
        row_legacy.inbound_webhook_url_encrypted,
        allow_legacy_jwt_fallback=False,
    )
    assert plain == legacy_url
    assert src == "dakini_agent_key"

    # 6. Rollback restores original encrypted value cleanly.
    rb = await rollback_dakini_from_backup(db_session, backup_file)
    assert rb["restored"] == 2
    await db_session.refresh(row_legacy)
    assert row_legacy.inbound_webhook_url_encrypted == original_legacy_ciphertext
