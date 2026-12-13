"""Service for managing and resolving external-to-CRM organisation integrations."""

from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime, timezone
import hashlib
import hmac
import secrets
from typing import Optional
import uuid

from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from backend.app.core.config import settings
from backend.app.data.models.organisation_integration import OrganisationIntegration
from backend.app.data.models.organization import Organization

SIM_CALLER_PROVIDER = "sim_caller"
ALLOWED_INTEGRATION_STATUSES = {"active", "paused", "revoked"}


class IntegrationMappingError(Exception):
    """Domain error with explicit HTTP status for integration mapping operations."""

    def __init__(self, status_code: int, detail: str):
        super().__init__(detail)
        self.status_code = status_code
        self.detail = detail


@dataclass
class IntegrationResolution:
    crm_organization_id: Optional[uuid.UUID]
    integration: Optional[OrganisationIntegration]
    mapping_source: str  # "mapped" | "direct_org" | "unmapped"
    is_inactive_or_revoked: bool = False


def normalize_provider(provider: str) -> str:
    clean = (provider or "").strip().lower()
    if not clean or len(clean) > 60:
        raise IntegrationMappingError(422, "Integration provider must be 1 to 60 characters")
    return clean


def normalize_external_org_id(raw_value: Optional[str]) -> str:
    clean = (raw_value or "").strip()
    if not clean:
        raise IntegrationMappingError(422, "external_organisation_id is required")
    if len(clean) > 120:
        raise IntegrationMappingError(422, "external_organisation_id cannot exceed 120 characters")
    try:
        return str(uuid.UUID(clean))
    except (ValueError, TypeError):
        return clean.lower()


def hash_integration_token(raw_token: str) -> str:
    clean = (raw_token or "").strip()
    if len(clean) < 16:
        raise IntegrationMappingError(422, "Webhook auth token must be at least 16 characters")
    internal_secret = (settings.SIM_CALLER_WEBHOOK_SECRET or "").strip()
    if internal_secret and hmac.compare_digest(clean, internal_secret):
        raise IntegrationMappingError(
            422, "Integration webhook token must be distinct from the internal gateway secret"
        )
    return hashlib.sha256(clean.encode("utf-8")).hexdigest()


def verify_hashed_token(candidates: list[str], expected_hash: str) -> bool:
    for candidate in candidates:
        clean = (candidate or "").strip()
        if not clean:
            continue
        digest = hashlib.sha256(clean.encode("utf-8")).hexdigest()
        if hmac.compare_digest(digest, expected_hash):
            return True
    return False


def _mapping_is_active(row: OrganisationIntegration) -> bool:
    return bool(row.is_active) and row.status == "active" and row.revoked_at is None


class IntegrationMappingService:
    """Explicit CRM-owned mapping between external product org IDs and CRM tenants."""

    def __init__(self, session: AsyncSession):
        self.session = session

    async def lookup_by_external_id(
        self,
        provider: str,
        external_org_id: Optional[str],
    ) -> Optional[OrganisationIntegration]:
        if not external_org_id or not str(external_org_id).strip():
            return None
        norm_provider = normalize_provider(provider)
        norm_ext = normalize_external_org_id(str(external_org_id))
        return await self.session.scalar(
            select(OrganisationIntegration).where(
                OrganisationIntegration.provider == norm_provider,
                OrganisationIntegration.external_organisation_id == norm_ext,
            )
        )

    async def find_by_token_candidates(
        self,
        provider: str,
        candidates: list[str],
    ) -> Optional[OrganisationIntegration]:
        norm_provider = normalize_provider(provider)
        hashes = [
            hashlib.sha256(c.strip().encode("utf-8")).hexdigest()
            for c in candidates
            if c and c.strip()
        ]
        if not hashes:
            return None
        return await self.session.scalar(
            select(OrganisationIntegration).where(
                OrganisationIntegration.provider == norm_provider,
                OrganisationIntegration.auth_token_hash.in_(hashes),
            )
        )

    async def resolve_webhook_organisation(
        self,
        provider: str,
        external_org_id: Optional[str],
        *,
        allow_direct_org_fallback: bool = True,
    ) -> IntegrationResolution:
        """Resolve an incoming external organisation ID to its mapped CRM tenant.

        Never auto-creates mappings from webhooks. Inactive/revoked mappings fail closed.
        """
        if not external_org_id or not str(external_org_id).strip():
            return IntegrationResolution(None, None, "unmapped")

        mapping = await self.lookup_by_external_id(provider, str(external_org_id))
        if mapping is not None:
            if not _mapping_is_active(mapping):
                return IntegrationResolution(
                    crm_organization_id=mapping.organization_id,
                    integration=mapping,
                    mapping_source="mapped",
                    is_inactive_or_revoked=True,
                )
            return IntegrationResolution(
                crm_organization_id=mapping.organization_id,
                integration=mapping,
                mapping_source="mapped",
                is_inactive_or_revoked=False,
            )

        if allow_direct_org_fallback:
            try:
                direct_uuid = uuid.UUID(str(external_org_id).strip())
            except (ValueError, TypeError):
                direct_uuid = None
            if direct_uuid is not None:
                org = await self.session.get(Organization, direct_uuid)
                if org is not None:
                    return IntegrationResolution(
                        crm_organization_id=org.id,
                        integration=None,
                        mapping_source="direct_org",
                    )

        return IntegrationResolution(None, None, "unmapped")

    async def list_mappings(
        self,
        organization_id: uuid.UUID,
        *,
        provider: str = SIM_CALLER_PROVIDER,
    ) -> list[OrganisationIntegration]:
        norm_provider = normalize_provider(provider)
        stmt = (
            select(OrganisationIntegration)
            .where(
                OrganisationIntegration.organization_id == organization_id,
                OrganisationIntegration.provider == norm_provider,
            )
            .order_by(OrganisationIntegration.created_at.desc())
        )
        return list((await self.session.scalars(stmt)).all())

    async def create_mapping(
        self,
        *,
        organization_id: uuid.UUID,
        actor_user_id: Optional[uuid.UUID],
        provider: str = SIM_CALLER_PROVIDER,
        external_organisation_id: str,
        external_organisation_name: Optional[str] = None,
        auth_token: Optional[str] = None,
        generate_token: bool = False,
    ) -> tuple[OrganisationIntegration, Optional[str]]:
        norm_provider = normalize_provider(provider)
        norm_ext = normalize_external_org_id(external_organisation_id)

        existing = await self.lookup_by_external_id(norm_provider, norm_ext)
        if existing is not None:
            if existing.organization_id != organization_id:
                raise IntegrationMappingError(
                    409,
                    "This external organisation ID is already mapped to another CRM organisation",
                )
            raise IntegrationMappingError(
                409,
                "This external organisation ID is already configured for your CRM organisation",
            )

        plaintext_token: Optional[str] = None
        token_hash: Optional[str] = None
        if generate_token:
            plaintext_token = secrets.token_urlsafe(32)
            token_hash = hash_integration_token(plaintext_token)
        elif auth_token and auth_token.strip():
            token_hash = hash_integration_token(auth_token)

        clean_name = (
            external_organisation_name.strip()[:200]
            if external_organisation_name and external_organisation_name.strip()
            else None
        )
        row = OrganisationIntegration(
            organization_id=organization_id,
            provider=norm_provider,
            external_organisation_id=norm_ext,
            external_organisation_name=clean_name,
            auth_token_hash=token_hash,
            status="active",
            is_active=True,
            revoked_at=None,
            created_by=actor_user_id,
            updated_by=actor_user_id,
        )
        self.session.add(row)
        try:
            await self.session.commit()
        except IntegrityError as exc:
            await self.session.rollback()
            raise IntegrationMappingError(
                409,
                "External organisation ID or integration token conflicts with an existing mapping",
            ) from exc
        await self.session.refresh(row)
        return row, plaintext_token

    async def get_org_mapping(
        self,
        mapping_id: uuid.UUID,
        organization_id: uuid.UUID,
        *,
        provider: str = SIM_CALLER_PROVIDER,
    ) -> OrganisationIntegration:
        norm_provider = normalize_provider(provider)
        row = await self.session.scalar(
            select(OrganisationIntegration).where(
                OrganisationIntegration.id == mapping_id,
                OrganisationIntegration.organization_id == organization_id,
                OrganisationIntegration.provider == norm_provider,
            )
        )
        if row is None:
            raise IntegrationMappingError(404, "Integration mapping not found")
        return row

    async def update_mapping(
        self,
        *,
        mapping_id: uuid.UUID,
        organization_id: uuid.UUID,
        actor_user_id: Optional[uuid.UUID],
        provider: str = SIM_CALLER_PROVIDER,
        external_organisation_name: Optional[str] = None,
        status: Optional[str] = None,
        auth_token: Optional[str] = None,
        generate_token: bool = False,
        clear_token: bool = False,
    ) -> tuple[OrganisationIntegration, Optional[str]]:
        row = await self.get_org_mapping(mapping_id, organization_id, provider=provider)

        if external_organisation_name is not None:
            clean_name = external_organisation_name.strip()[:200]
            row.external_organisation_name = clean_name or None

        if status is not None:
            norm_status = status.strip().lower()
            if norm_status not in ALLOWED_INTEGRATION_STATUSES:
                raise IntegrationMappingError(
                    422, f"Invalid status '{status}'. Must be one of: active, paused, revoked"
                )
            row.status = norm_status
            if norm_status == "active":
                row.is_active = True
                row.revoked_at = None
            elif norm_status == "paused":
                row.is_active = False
                row.revoked_at = None
            else:
                row.is_active = False
                row.revoked_at = datetime.now(timezone.utc)

        plaintext_token: Optional[str] = None
        if clear_token:
            row.auth_token_hash = None
        elif generate_token:
            plaintext_token = secrets.token_urlsafe(32)
            row.auth_token_hash = hash_integration_token(plaintext_token)
        elif auth_token is not None and auth_token.strip():
            row.auth_token_hash = hash_integration_token(auth_token)

        row.updated_by = actor_user_id
        try:
            await self.session.commit()
        except IntegrityError as exc:
            await self.session.rollback()
            raise IntegrationMappingError(
                409, "Integration update conflicts with an existing mapping or token"
            ) from exc
        await self.session.refresh(row)
        return row, plaintext_token

    async def delete_mapping(
        self,
        *,
        mapping_id: uuid.UUID,
        organization_id: uuid.UUID,
        provider: str = SIM_CALLER_PROVIDER,
    ) -> None:
        row = await self.get_org_mapping(mapping_id, organization_id, provider=provider)
        await self.session.delete(row)
        await self.session.commit()
