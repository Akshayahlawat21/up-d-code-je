"""Phase 1 unit tests for centralized encryption and CredentialService."""

import base64
import hashlib
import pytest
from cryptography.fernet import Fernet

from backend.app.application.services.credential_service import (
    CredentialForbiddenError,
    CredentialRevokedError,
    CredentialService,
)
from backend.app.core.config import settings
from backend.app.core.secrets import (
    CredentialEncryptionError,
    DAKINI_WEBHOOK_SALT,
    decrypt_credential,
    decrypt_dakini_url,
    encrypt_credential,
    encrypt_dakini_url,
    identify_and_decrypt_dakini_url,
)

MASTER_KEY = "test-central-credentials-master-key-001"
ALT_MASTER_KEY = "different-invalid-credentials-master-key-002"
DAKINI_KEY = "test-dakini-agent-encryption-key-001"


def test_central_encryption_roundtrip_and_no_jwt_fallback(monkeypatch):
    monkeypatch.setattr(settings, "CREDENTIALS_ENCRYPTION_KEY", "")
    monkeypatch.setattr(settings, "JWT_SECRET", "some-jwt-secret-that-must-never-be-used")

    with pytest.raises(CredentialEncryptionError):
        encrypt_credential("secret-api-key")

    monkeypatch.setattr(settings, "CREDENTIALS_ENCRYPTION_KEY", MASTER_KEY)
    ciphertext = encrypt_credential("gemini-live-api-key-123")
    assert ciphertext != "gemini-live-api-key-123"
    assert decrypt_credential(ciphertext) == "gemini-live-api-key-123"

    # Wrong key fails closed without leaking plaintext or ciphertext.
    monkeypatch.setattr(settings, "CREDENTIALS_ENCRYPTION_KEY", ALT_MASTER_KEY)
    with pytest.raises(CredentialEncryptionError) as err:
        decrypt_credential(ciphertext)
    assert "gemini-live-api-key-123" not in str(err.value)
    assert ciphertext not in str(err.value)


def test_dakini_encryption_compatibility_and_explicit_legacy_toggle(monkeypatch):
    monkeypatch.setattr(settings, "DAKINI_AGENT_ENCRYPTION_KEY", "")
    monkeypatch.setattr(settings, "CREDENTIALS_ENCRYPTION_KEY", "")
    monkeypatch.setattr(settings, "JWT_SECRET", "legacy-jwt-secret-value")
    monkeypatch.setattr(settings, "ALLOW_LEGACY_JWT_SECRET_DECRYPT", False)

    # New encryption must never use JWT_SECRET.
    with pytest.raises(CredentialEncryptionError):
        encrypt_dakini_url("https://api.dakini.example/hook")

    # Simulate legacy record encrypted under legacy JWT_SECRET with preserved salt.
    legacy_material = hashlib.sha256(
        ("legacy-jwt-secret-value" + DAKINI_WEBHOOK_SALT).encode("utf-8")
    ).digest()
    legacy_ciphertext = (
        Fernet(base64.urlsafe_b64encode(legacy_material))
        .encrypt(b"https://legacy.dakini.example/hook")
        .decode("utf-8")
    )

    # Set dedicated key; by default ALLOW_LEGACY_JWT_SECRET_DECRYPT is False -> fails closed.
    monkeypatch.setattr(settings, "DAKINI_AGENT_ENCRYPTION_KEY", DAKINI_KEY)
    with pytest.raises(CredentialEncryptionError):
        decrypt_dakini_url(legacy_ciphertext)

    # Explicit migration-window flag enables read-only legacy identification.
    monkeypatch.setattr(settings, "ALLOW_LEGACY_JWT_SECRET_DECRYPT", True)
    plain, key_source = identify_and_decrypt_dakini_url(legacy_ciphertext, record_id="rec-1")
    assert plain == "https://legacy.dakini.example/hook"
    assert key_source == "legacy_jwt_secret"

    # Re-encrypted with dedicated key -> identifies dakini_agent_key even after legacy toggle off.
    reencrypted = encrypt_dakini_url(plain)
    monkeypatch.setattr(settings, "ALLOW_LEGACY_JWT_SECRET_DECRYPT", False)
    new_plain, new_source = identify_and_decrypt_dakini_url(reencrypted, record_id="rec-1")
    assert new_plain == "https://legacy.dakini.example/hook"
    assert new_source == "dakini_agent_key"


@pytest.mark.asyncio
async def test_credential_service_global_org_fallback_and_fail_closed_revocation(
    db_session, seed_data, monkeypatch
):
    monkeypatch.setattr(settings, "CREDENTIALS_ENCRYPTION_KEY", MASTER_KEY)
    svc = CredentialService(db_session)
    tenant_a = seed_data["tenant_a"].id
    tenant_b = seed_data["tenant_b"].id
    owner_a = seed_data["owner_a"].id

    # 1. Missing DB row uses temporary env fallback cleanly.
    assert (
        await svc.get_credential(
            "gemini",
            "api_key",
            organization_id=tenant_a,
            env_fallback="env-gemini-temp-key",
        )
        == "env-gemini-temp-key"
    )
    assert await svc.get_credential("gemini", "api_key", organization_id=tenant_a) is None

    # 2. Global credential stored encrypted and retrieved transparently.
    global_row = await svc.set_credential(
        "gemini", "api_key", "global-gemini-secret", actor_user_id=owner_a
    )
    assert "global-gemini-secret" not in global_row.encrypted_value
    assert (
        await svc.get_credential(
            "gemini",
            "api_key",
            organization_id=tenant_b,
            env_fallback="env-gemini-temp-key",
        )
        == "global-gemini-secret"
    )

    # 3. Organisation-specific override takes precedence for Tenant A without leaking to Tenant B.
    await svc.set_credential(
        "gemini",
        "api_key",
        "tenant-a-gemini-secret",
        organization_id=tenant_a,
        actor_user_id=owner_a,
    )
    assert (
        await svc.get_credential("gemini", "api_key", organization_id=tenant_a)
        == "tenant-a-gemini-secret"
    )
    assert (
        await svc.get_credential("gemini", "api_key", organization_id=tenant_b)
        == "global-gemini-secret"
    )

    # 4. Safe metadata never leaks ciphertext or plaintext.
    meta = await svc.list_metadata(organization_id=tenant_a, include_global=True)
    assert len(meta) == 2
    assert all("encrypted_value" not in item for item in meta)
    assert "tenant-a-gemini-secret" not in str(meta)
    assert "global-gemini-secret" not in str(meta)

    # 5. Revoked org credential fails closed (never falls back to global or .env!).
    revoked = await svc.revoke_credential(
        "gemini", "api_key", organization_id=tenant_a, actor_user_id=owner_a
    )
    assert revoked is True
    with pytest.raises(CredentialRevokedError):
        await svc.get_credential(
            "gemini",
            "api_key",
            organization_id=tenant_a,
            env_fallback="env-gemini-temp-key",
        )
    assert (
        await svc.get_credential(
            "gemini",
            "api_key",
            organization_id=tenant_a,
            env_fallback="env-gemini-temp-key",
            raise_if_revoked=False,
        )
        is None
    )

    # 6. Revoked global credential also fails closed without falling back to .env.
    await svc.revoke_credential("gemini", "api_key", actor_user_id=owner_a)
    with pytest.raises(CredentialRevokedError):
        await svc.get_credential(
            "gemini",
            "api_key",
            organization_id=tenant_b,
            env_fallback="env-gemini-temp-key",
        )

    # 7. Deleting row rolls back cleanly to missing-row env fallback.
    assert await svc.delete_credential("gemini", "api_key") is True
    assert (
        await svc.get_credential(
            "gemini",
            "api_key",
            organization_id=tenant_b,
            env_fallback="env-gemini-temp-key",
        )
        == "env-gemini-temp-key"
    )


@pytest.mark.asyncio
async def test_bootstrap_secrets_are_blocked_from_database_storage(db_session, monkeypatch):
    monkeypatch.setattr(settings, "CREDENTIALS_ENCRYPTION_KEY", MASTER_KEY)
    svc = CredentialService(db_session)

    for provider, key in (
        ("database", "url"),
        ("supabase", "service_role_key"),
        ("auth", "jwt_secret"),
        ("crypto", "credentials_encryption_key"),
        ("crypto", "dakini_agent_encryption_key"),
    ):
        with pytest.raises(CredentialForbiddenError):
            await svc.set_credential(provider, key, "must-never-store")
