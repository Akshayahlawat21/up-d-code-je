"""SQLAlchemy model for explicit external-to-CRM organisation integration mappings."""

import uuid
from datetime import datetime
from typing import Optional

from sqlalchemy import (
    Boolean,
    CheckConstraint,
    DateTime,
    ForeignKey,
    Index,
    String,
    text,
)
from sqlalchemy.orm import Mapped, mapped_column

from backend.app.data.models.base import Base, TimestampMixin, UUIDMixin


class OrganisationIntegration(Base, UUIDMixin, TimestampMixin):
    """Maps an external product organisation ID (e.g. SIM Caller) to a CRM organisation."""

    __tablename__ = "organisation_integrations"
    __table_args__ = (
        CheckConstraint(
            "status IN ('active', 'paused', 'revoked')",
            name="ck_organisation_integrations_status",
        ),
        Index(
            "uq_org_integrations_provider_external_id",
            "provider",
            "external_organisation_id",
            unique=True,
        ),
        Index(
            "ix_org_integrations_org_provider",
            "organization_id",
            "provider",
            "is_active",
        ),
        Index(
            "uq_org_integrations_token_hash",
            "provider",
            "auth_token_hash",
            unique=True,
            postgresql_where=text("auth_token_hash IS NOT NULL"),
            sqlite_where=text("auth_token_hash IS NOT NULL"),
        ),
    )

    organization_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("organizations.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    provider: Mapped[str] = mapped_column(String(60), nullable=False)
    external_organisation_id: Mapped[str] = mapped_column(String(120), nullable=False)
    external_organisation_name: Mapped[Optional[str]] = mapped_column(String(200), nullable=True)
    auth_token_hash: Mapped[Optional[str]] = mapped_column(String(64), nullable=True)
    status: Mapped[str] = mapped_column(String(30), default="active", nullable=False)
    is_active: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    revoked_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True), nullable=True)
    last_event_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True), nullable=True)
    created_by: Mapped[Optional[uuid.UUID]] = mapped_column(
        ForeignKey("users.id", ondelete="SET NULL"),
        nullable=True,
    )
    updated_by: Mapped[Optional[uuid.UUID]] = mapped_column(
        ForeignKey("users.id", ondelete="SET NULL"),
        nullable=True,
    )
