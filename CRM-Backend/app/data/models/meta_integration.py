import uuid
from typing import Optional
from sqlalchemy import String, Text, Boolean, ForeignKey, UniqueConstraint
from sqlalchemy.orm import Mapped, mapped_column, relationship
from backend.app.data.models.base import Base, UUIDMixin, TimestampMixin


class MetaIntegration(Base, UUIDMixin, TimestampMixin):
    """
    Stores connected Meta (Facebook/Instagram) Pages for multi-tenant lead capture.
    Maps to `meta_integrations` table.
    """
    __tablename__ = "meta_integrations"
    __table_args__ = (
        UniqueConstraint("organization_id", "page_id", name="uq_meta_integrations_org_page"),
    )

    organization_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("organizations.id", ondelete="CASCADE"),
        nullable=False,
        index=True
    )
    page_id: Mapped[str] = mapped_column(String(100), nullable=False, index=True)
    page_name: Mapped[str] = mapped_column(String(255), nullable=False)
    page_access_token: Mapped[str] = mapped_column(Text, nullable=False)
    token_encrypted: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    is_active: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    connected_by_user_id: Mapped[Optional[uuid.UUID]] = mapped_column(
        nullable=True,
        index=True
    )
