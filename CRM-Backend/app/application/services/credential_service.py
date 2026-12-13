"""Centralized service for encrypted integration credential storage and lookup."""

from __future__ import annotations

from datetime import datetime, timezone
import logging
from typing import Any, Optional
import uuid

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from backend.app.core.secrets import decrypt_credential, encrypt_credential
from backend.app.data.models.integration_credential import IntegrationCredential

logger = logging.getLogger("backend.credentials")

# Bootstrap / infrastructure keys that must remain strictly in runtime config.
BOOTSTRAP_FORBIDDEN_CREDENTIALS: set[tuple[str, str]] = {
    ("database", "url"),
    ("database", "database_url"),
    ("supabase", "service_role_key"),
    ("auth", "jwt_secret"),
    ("crypto", "credentials_encryption_key"),
    ("crypto", "dakini_agent_encryption_key"),
}


class CredentialServiceError(Exception):
    """Base error for centralized credential storage operations."""


class CredentialRevokedError(CredentialServiceError):
    """Raised when a matching credential was explicitly revoked or disabled."""


class CredentialForbiddenError(CredentialServiceError):
    """Raised when attempting to store a bootstrap-only secret in Supabase."""


def _parse_optional_uuid(value: Optional[uuid.UUID | str]) -> Optional[uuid.UUID]:
    if value is None:
        return None
    if isinstance(value, uuid.UUID):
        return value
    clean = str(value).strip()
    if not clean:
        return None
    return uuid.UUID(clean)


def _normalize_key(provider: str, credential_key: str) -> tuple[str, str]:
    p = (provider or "").strip().lower()
    k = (credential_key or "").strip().lower()
    if not p or not k:
        raise CredentialServiceError("provider and credential_key must be non-empty")
    return p, k


class CredentialService:
    """Manage global and organisation-scoped encrypted credentials in Supabase."""

    def __init__(self, session: AsyncSession):
        self.session = session

    async def _find_record(
        self,
        provider: str,
        credential_key: str,
        organization_id: Optional[uuid.UUID],
    ) -> Optional[IntegrationCredential]:
        if organization_id is None:
            stmt = select(IntegrationCredential).where(
                IntegrationCredential.organization_id.is_(None),
                IntegrationCredential.provider == provider,
                IntegrationCredential.credential_key == credential_key,
            )
        else:
            stmt = select(IntegrationCredential).where(
                IntegrationCredential.organization_id == organization_id,
                IntegrationCredential.provider == provider,
                IntegrationCredential.credential_key == credential_key,
            )
        return await self.session.scalar(stmt)

    async def get_credential(
        self,
        provider: str,
        credential_key: str,
        *,
        organization_id: Optional[uuid.UUID | str] = None,
        env_fallback: Optional[str] = None,
        raise_if_revoked: bool = True,
    ) -> Optional[str]:
        """Resolve an active credential (org -> global -> missing-row env fallback).

        Revoked or disabled DB credentials fail closed and never fall back to .env
        or a broader scope.
        """
        norm_provider, norm_key = _normalize_key(provider, credential_key)
        org_uuid = _parse_optional_uuid(organization_id)

        if org_uuid is not None:
            org_row = await self._find_record(norm_provider, norm_key, org_uuid)
            if org_row is not None:
                if not org_row.is_active or org_row.revoked_at is not None:
                    logger.warning(
                        "Revoked org credential accessed; provider=%s key=%s org_id=%s",
                        norm_provider,
                        norm_key,
                        org_uuid,
                    )
                    if raise_if_revoked:
                        raise CredentialRevokedError(
                            f"Credential '{norm_provider}/{norm_key}' is revoked for this organisation"
                        )
                    return None
                return decrypt_credential(org_row.encrypted_value)

        global_row = await self._find_record(norm_provider, norm_key, None)
        if global_row is not None:
            if not global_row.is_active or global_row.revoked_at is not None:
                logger.warning(
                    "Revoked global credential accessed; provider=%s key=%s",
                    norm_provider,
                    norm_key,
                )
                if raise_if_revoked:
                    raise CredentialRevokedError(
                        f"Global credential '{norm_provider}/{norm_key}' is revoked"
                    )
                return None
            return decrypt_credential(global_row.encrypted_value)

        if env_fallback is not None and str(env_fallback).strip():
            return str(env_fallback).strip()
        return None

    async def set_credential(
        self,
        provider: str,
        credential_key: str,
        plaintext_value: str,
        *,
        organization_id: Optional[uuid.UUID | str] = None,
        actor_user_id: Optional[uuid.UUID | str] = None,
        commit: bool = True,
    ) -> IntegrationCredential:
        """Encrypt, round-trip verify, and upsert a global or org credential."""
        norm_provider, norm_key = _normalize_key(provider, credential_key)
        if (norm_provider, norm_key) in BOOTSTRAP_FORBIDDEN_CREDENTIALS:
            raise CredentialForbiddenError(
                f"Bootstrap credential '{norm_provider}/{norm_key}' cannot be stored in Supabase"
            )
        if not isinstance(plaintext_value, str) or not plaintext_value.strip():
            raise CredentialServiceError("Credential value must be a non-empty string")

        org_uuid = _parse_optional_uuid(organization_id)
        actor_uuid = _parse_optional_uuid(actor_user_id)
        clean_value = plaintext_value.strip()

        encrypted = encrypt_credential(clean_value)
        if decrypt_credential(encrypted) != clean_value:
            raise CredentialServiceError("Encryption round-trip verification failed")

        existing = await self._find_record(norm_provider, norm_key, org_uuid)
        if existing is not None:
            existing.encrypted_value = encrypted
            existing.key_version = int(existing.key_version or 1) + 1
            existing.is_active = True
            existing.revoked_at = None
            existing.updated_by = actor_uuid
            row = existing
        else:
            row = IntegrationCredential(
                id=uuid.uuid4(),
                organization_id=org_uuid,
                provider=norm_provider,
                credential_key=norm_key,
                encrypted_value=encrypted,
                key_version=1,
                is_active=True,
                revoked_at=None,
                created_by=actor_uuid,
                updated_by=actor_uuid,
            )
            self.session.add(row)

        await self.session.flush()
        if commit:
            await self.session.commit()
            await self.session.refresh(row)
        return row

    async def revoke_credential(
        self,
        provider: str,
        credential_key: str,
        *,
        organization_id: Optional[uuid.UUID | str] = None,
        actor_user_id: Optional[uuid.UUID | str] = None,
        commit: bool = True,
    ) -> bool:
        """Disable/revoke a credential so future lookups fail closed."""
        norm_provider, norm_key = _normalize_key(provider, credential_key)
        org_uuid = _parse_optional_uuid(organization_id)
        actor_uuid = _parse_optional_uuid(actor_user_id)

        row = await self._find_record(norm_provider, norm_key, org_uuid)
        if row is None:
            return False

        row.is_active = False
        row.revoked_at = datetime.now(timezone.utc)
        row.updated_by = actor_uuid
        await self.session.flush()
        if commit:
            await self.session.commit()
        return True

    async def delete_credential(
        self,
        provider: str,
        credential_key: str,
        *,
        organization_id: Optional[uuid.UUID | str] = None,
        commit: bool = True,
    ) -> bool:
        """Delete a DB row (intended for migration rollback back to .env fallback)."""
        norm_provider, norm_key = _normalize_key(provider, credential_key)
        org_uuid = _parse_optional_uuid(organization_id)

        row = await self._find_record(norm_provider, norm_key, org_uuid)
        if row is None:
            return False

        await self.session.delete(row)
        await self.session.flush()
        if commit:
            await self.session.commit()
        return True

    async def list_metadata(
        self,
        *,
        organization_id: Optional[uuid.UUID | str] = None,
        provider: Optional[str] = None,
        include_global: bool = False,
    ) -> list[dict[str, Any]]:
        """List non-secret credential metadata; never exposes ciphertext or plaintext."""
        org_uuid = _parse_optional_uuid(organization_id)
        stmt = select(IntegrationCredential)

        if org_uuid is not None and include_global:
            stmt = stmt.where(
                (IntegrationCredential.organization_id == org_uuid)
                | (IntegrationCredential.organization_id.is_(None))
            )
        elif org_uuid is not None:
            stmt = stmt.where(IntegrationCredential.organization_id == org_uuid)
        else:
            stmt = stmt.where(IntegrationCredential.organization_id.is_(None))

        if provider and provider.strip():
            stmt = stmt.where(IntegrationCredential.provider == provider.strip().lower())

        stmt = stmt.order_by(
            IntegrationCredential.provider.asc(),
            IntegrationCredential.credential_key.asc(),
        )
        rows = (await self.session.execute(stmt)).scalars().all()
        return [
            {
                "id": str(r.id),
                "organization_id": str(r.organization_id) if r.organization_id else None,
                "scope": "organization" if r.organization_id else "global",
                "provider": r.provider,
                "credential_key": r.credential_key,
                "key_version": r.key_version,
                "is_active": r.is_active,
                "revoked_at": r.revoked_at.isoformat() if r.revoked_at else None,
                "configured": bool(r.encrypted_value),
                "created_at": r.created_at.isoformat() if r.created_at else None,
                "updated_at": r.updated_at.isoformat() if r.updated_at else None,
            }
            for r in rows
        ]
