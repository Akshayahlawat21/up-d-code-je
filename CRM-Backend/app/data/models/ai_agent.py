import uuid
from datetime import datetime, timezone
from sqlalchemy import String, Text, Integer, ForeignKey, DateTime, JSON
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column
from backend.app.data.models.base import Base, UUIDMixin, TimestampMixin, SoftDeleteMixin


class AiAgent(Base, UUIDMixin, TimestampMixin, SoftDeleteMixin):
    """
    Autonomous Sales Intelligence Worker Agents. Maps to `ai_agents` table.
    """
    __tablename__ = "ai_agents"

    organization_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("organizations.id", ondelete="CASCADE"), nullable=False, index=True)
    name: Mapped[str] = mapped_column(String(255), nullable=False)
    role: Mapped[str] = mapped_column(Text, nullable=False)
    status: Mapped[str] = mapped_column(String(50), default="Active", nullable=False)  # Active, Paused
    approval_mode: Mapped[str] = mapped_column(String(100), default="Autonomous", nullable=False)  # Autonomous, Requires Approval
    directive: Mapped[str] = mapped_column(Text, default="", nullable=False)
    allowed_actions: Mapped[list] = mapped_column(JSON().with_variant(JSONB, "postgresql"), default=list, nullable=False)
    last_action: Mapped[str | None] = mapped_column(Text, nullable=True)
    tasks_this_week: Mapped[int] = mapped_column(Integer, default=0, nullable=False)


class AgentApproval(Base, UUIDMixin, TimestampMixin):
    """
    Pending actions requiring human-in-the-loop approval. Maps to `agent_approvals` table.
    """
    __tablename__ = "agent_approvals"

    organization_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("organizations.id", ondelete="CASCADE"), nullable=False, index=True)
    agent_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("ai_agents.id", ondelete="CASCADE"), nullable=True)
    agent_name: Mapped[str] = mapped_column(String(255), default="", nullable=False)
    action: Mapped[str] = mapped_column(Text, nullable=False)
    details: Mapped[str | None] = mapped_column(Text, nullable=True)
    status: Mapped[str] = mapped_column(String(50), default="Pending", nullable=False)  # Pending, Approved, Rejected
