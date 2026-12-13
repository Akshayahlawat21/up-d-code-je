import uuid
from datetime import datetime, timezone
from sqlalchemy import String, Text, Boolean, ForeignKey, DateTime, JSON
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column
from backend.app.data.models.base import Base, UUIDMixin, TimestampMixin, SoftDeleteMixin


class Email(Base, UUIDMixin, TimestampMixin, SoftDeleteMixin):
    """
    Real Inbox & Communication emails. Maps to `emails` table.
    """
    __tablename__ = "emails"

    organization_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("organizations.id", ondelete="CASCADE"), nullable=False, index=True)
    user_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"), nullable=True, index=True)

    folder: Mapped[str] = mapped_column(String(30), default="inbox", nullable=False, index=True)  # inbox, sent, drafts, templates
    sender_name: Mapped[str] = mapped_column(String(255), default="", nullable=False)
    sender_email: Mapped[str] = mapped_column(String(255), default="", nullable=False)
    recipient_name: Mapped[str] = mapped_column(String(255), default="", nullable=False)
    recipient_email: Mapped[str] = mapped_column(String(255), default="", nullable=False)
    subject: Mapped[str] = mapped_column(Text, default="", nullable=False)
    snippet: Mapped[str] = mapped_column(Text, default="", nullable=False)
    body: Mapped[str] = mapped_column(Text, default="", nullable=False)
    unread: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    linked_record: Mapped[dict | None] = mapped_column(JSON().with_variant(JSONB, "postgresql"), nullable=True)
