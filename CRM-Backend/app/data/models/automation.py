import uuid
from datetime import datetime, timezone
from sqlalchemy import String, Text, ForeignKey, DateTime
from sqlalchemy.orm import Mapped, mapped_column
from backend.app.data.models.base import Base, UUIDMixin, TimestampMixin


class Automation(Base, UUIDMixin, TimestampMixin):
    """
    CRM User Workflow Automations. Maps to `automations` table.
    """
    __tablename__ = "automations"

    organization_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("organizations.id", ondelete="CASCADE"), nullable=False, index=True)
    name: Mapped[str] = mapped_column(String(255), nullable=False)
    trigger_event: Mapped[str] = mapped_column(Text, nullable=False)
    action: Mapped[str] = mapped_column(Text, nullable=False)
    status: Mapped[str] = mapped_column(String(50), default="Active", nullable=False)  # Active, Inactive
