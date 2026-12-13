import uuid
from datetime import datetime, timezone
from sqlalchemy import String, Integer, Text, ForeignKey, DateTime, UniqueConstraint, Index, JSON, Numeric, Boolean
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column, relationship
from backend.app.data.models.base import Base, UUIDMixin, TimestampMixin


class DakiniAgentIntegration(Base, UUIDMixin, TimestampMixin):
    """Per-user Dakini voice agent configuration; no application-level agent count limit."""
    __tablename__ = "dakini_agent_integrations"
    __table_args__ = (
        UniqueConstraint("organization_id", "user_id", "name", name="uq_dakini_agent_user_name"),
        UniqueConstraint("organization_id", "user_id", "provider_agent_id", name="uq_dakini_agent_user_provider_id"),
        Index("ix_dakini_agent_org_user_active", "organization_id", "user_id", "is_active"),
        Index("ix_dakini_agent_callback_hash", "callback_token_hash", unique=True),
    )

    organization_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("organizations.id", ondelete="CASCADE"), nullable=False, index=True)
    user_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True)
    created_by: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"), nullable=True)
    name: Mapped[str] = mapped_column(String(100), nullable=False)
    provider_agent_id: Mapped[str] = mapped_column(String(160), nullable=False)
    telephony_number: Mapped[str] = mapped_column(String(24), nullable=False)
    inbound_webhook_url_encrypted: Mapped[str] = mapped_column(Text, nullable=False)
    callback_token_hash: Mapped[str] = mapped_column(String(64), nullable=False)
    min_lead_score: Mapped[int | None] = mapped_column(Integer, nullable=True)
    max_lead_score: Mapped[int | None] = mapped_column(Integer, nullable=True)
    is_default: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    is_active: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False, index=True)


class DakiniBatch(Base, UUIDMixin, TimestampMixin):
    """Tracks a Dakini outbound batch created from selected CRM leads."""
    __tablename__ = "dakini_call_batches"
    __table_args__ = (
        UniqueConstraint("organization_id", "dakini_batch_id", name="uq_dakini_batch_org_external"),
        Index("ix_dakini_batch_org_status", "organization_id", "status"),
    )

    organization_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("organizations.id", ondelete="CASCADE"), nullable=False, index=True)
    created_by: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"), nullable=True)
    dakini_batch_id: Mapped[str] = mapped_column(String(120), nullable=False)
    agent_id: Mapped[str] = mapped_column(String(120), nullable=False)
    telephony_number: Mapped[str] = mapped_column(String(24), nullable=False)
    status: Mapped[str] = mapped_column(String(40), default="pending", nullable=False, index=True)
    total_contacts: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    scheduled_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    file_name: Mapped[str | None] = mapped_column(String(255), nullable=True)
    raw_response: Mapped[dict | None] = mapped_column(JSON().with_variant(JSONB, "postgresql"), nullable=True)
    last_polled_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)


class DakiniCall(Base, UUIDMixin, TimestampMixin):
    """External Dakini call tracking, linked to a CRM lead and optional batch."""
    __tablename__ = "dakini_calls"
    __table_args__ = (
        UniqueConstraint("organization_id", "dakini_call_id", name="uq_dakini_call_org_external"),
        Index("ix_dakini_call_org_batch", "organization_id", "dakini_batch_id"),
        Index("ix_dakini_call_org_lead", "organization_id", "lead_id"),
    )

    organization_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("organizations.id", ondelete="CASCADE"), nullable=False, index=True)
    lead_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("leads.id", ondelete="CASCADE"), nullable=False, index=True)
    created_by: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"), nullable=True)
    agent_integration_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("dakini_agent_integrations.id", ondelete="SET NULL"), nullable=True, index=True)
    dakini_call_id: Mapped[str | None] = mapped_column(String(120), nullable=True)
    dakini_run_id: Mapped[str | None] = mapped_column(String(120), nullable=True, index=True)
    dakini_batch_id: Mapped[str | None] = mapped_column(String(120), nullable=True, index=True)
    agent_id: Mapped[str] = mapped_column(String(120), nullable=False)
    phone_number: Mapped[str] = mapped_column(String(24), nullable=False)
    from_telephony_number: Mapped[str | None] = mapped_column(String(24), nullable=True)
    lead_quality: Mapped[str | None] = mapped_column(String(50), nullable=True)
    lead_quality_score: Mapped[float | None] = mapped_column(Numeric(5, 2), nullable=True)
    total_cost: Mapped[float | None] = mapped_column(Numeric(12, 4), nullable=True)
    call_direction: Mapped[str | None] = mapped_column(String(20), nullable=True)
    webhook_received_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    status: Mapped[str] = mapped_column(String(40), default="initiated", nullable=False, index=True)
    activity_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("activities.id", ondelete="SET NULL"), nullable=True)
    transcript_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("call_transcripts.id", ondelete="SET NULL"), nullable=True)
    duration_seconds: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    recording_url: Mapped[str | None] = mapped_column(String(1000), nullable=True)
    synced_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    last_polled_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    analysis_attempts: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    analysis_last_attempt_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    analyzed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    error_message: Mapped[str | None] = mapped_column(Text, nullable=True)
    raw_response: Mapped[dict | None] = mapped_column(JSON().with_variant(JSONB, "postgresql"), nullable=True)

    lead = relationship("Lead")
    activity = relationship("Activity")
    transcript = relationship("CallTranscript")


class DakiniWebhookEvent(Base, UUIDMixin):
    """Idempotent receipt and processing state for inbound Dakini callbacks."""
    __tablename__ = "dakini_webhook_events"
    __table_args__ = (
        UniqueConstraint("organization_id", "event_key", name="uq_dakini_webhook_events_org_event"),
        Index("ix_dakini_webhook_events_org_call", "organization_id", "dakini_call_id"),
        Index("ix_dakini_webhook_events_org_run", "organization_id", "dakini_run_id"),
    )

    organization_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("organizations.id", ondelete="CASCADE"), nullable=False, index=True
    )
    dakini_call_id: Mapped[str | None] = mapped_column(String(120), nullable=True)
    dakini_run_id: Mapped[str | None] = mapped_column(String(120), nullable=True)
    event_key: Mapped[str] = mapped_column(String(255), nullable=False)
    event_type: Mapped[str | None] = mapped_column(String(100), nullable=True)
    payload: Mapped[dict] = mapped_column(JSON().with_variant(JSONB, "postgresql"), nullable=False)
    processing_status: Mapped[str] = mapped_column(String(30), default="pending", nullable=False)
    retry_count: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    error_message: Mapped[str | None] = mapped_column(Text, nullable=True)
    received_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=lambda: datetime.now(timezone.utc), nullable=False
    )
    processed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
