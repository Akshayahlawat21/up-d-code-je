import uuid
from typing import Optional, Any
from datetime import datetime, timezone
from fastapi import APIRouter, Depends, Query, HTTPException
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import select, and_, desc
from sqlalchemy.ext.asyncio import AsyncSession
from backend.app.data.session import get_db_session
from backend.app.application.context import RequestContext
from backend.app.api.dependencies import get_request_context
from backend.app.data.models.inbox import Email
from backend.app.data.models.user import User
from backend.app.api.schemas.common import StandardResponse

router = APIRouter(prefix="/v1/inbox", tags=["Inbox & Communication"])


class SendEmailRequest(BaseModel):
    model_config = ConfigDict(populate_by_name=True, extra="ignore")

    to: str = ""
    recipientName: Optional[str] = ""
    senderName: Optional[str] = None
    senderEmail: Optional[str] = None
    from_email: Optional[str] = Field(default=None, alias="from")
    subject: str
    body: str
    folder: Optional[str] = "sent"
    unread: Optional[bool] = None
    linkedRecord: Optional[dict] = None


class ToggleReadRequest(BaseModel):
    unread: bool


async def _resolve_user_identity(session: AsyncSession, ctx: RequestContext) -> tuple[str, str]:
    """Fetch display name and email for the authenticated RequestContext user."""
    try:
        res = await session.execute(
            select(User.name, User.email).where(User.id == ctx.user_uuid).limit(1)
        )
        row = res.first()
        if row:
            return (row[0] or "Sales Representative", row[1] or "sales@dakini.ai")
    except Exception:
        pass
    return ("Sales Representative", "sales@dakini.ai")


def _parse_name_and_email(raw_value: str, fallback_name: str = "") -> tuple[str, str]:
    """Extract (display_name, email_address) from 'Name <email@host>' or plain address."""
    text = (raw_value or "").strip()
    if "<" in text and ">" in text:
        name_part, rest = text.split("<", 1)
        email_part = rest.split(">", 1)[0].strip()
        return (name_part.strip() or fallback_name or email_part, email_part)
    return (fallback_name or text, text)


def _format_email(em: Email) -> dict:
    # Formats to the exact frontend contract expected by InboxPage.jsx
    formatted_date = em.created_at.strftime("%I:%M %p") if em.created_at else "Just now"
    return {
        "id": str(em.id),
        "from": f"{em.sender_name} <{em.sender_email}>" if em.sender_name and em.sender_email else (em.sender_email or em.sender_name or "Unknown"),
        "senderName": em.sender_name,
        "senderEmail": em.sender_email,
        "to": f"{em.recipient_name} <{em.recipient_email}>" if em.recipient_name and em.recipient_email else (em.recipient_email or em.recipient_name or ""),
        "recipientName": em.recipient_name,
        "recipientEmail": em.recipient_email,
        "subject": em.subject,
        "date": formatted_date,
        "snippet": em.snippet or (em.body[:120] + "..." if len(em.body) > 120 else em.body),
        "body": em.body,
        "unread": em.unread,
        "folder": em.folder,
        "linkedRecord": em.linked_record,
        "created_at": em.created_at.isoformat() if em.created_at else None,
    }


@router.get("", response_model=StandardResponse[list[dict]])
async def list_inbox_emails(
    folder: Optional[str] = Query(None),
    ctx: RequestContext = Depends(get_request_context),
    session: AsyncSession = Depends(get_db_session),
):
    """
    List real database emails for the active organization.
    If 0 emails exist for this tenant/user, automatically creates and inserts
    a personalized Welcome Email from Dakini AI Copilot.
    """
    org_id = ctx.tenant_uuid

    # 1. Check if user or organization has any emails
    count_stmt = select(Email).where(
        and_(
            Email.organization_id == org_id,
            Email.deleted_at.is_(None),
        )
    )
    res_count = await session.execute(count_stmt)
    existing_all = res_count.scalars().all()

    # 2. First-Time User Onboarding: Send official Welcome Email if inbox is brand new
    if len(existing_all) == 0:
        recipient_display, user_email = await _resolve_user_identity(session, ctx)
        
        welcome_email = Email(
            organization_id=org_id,
            user_id=ctx.user_uuid,
            folder="inbox",
            sender_name="Dakini AI Copilot",
            sender_email="copilot@dakini.ai",
            recipient_name=recipient_display,
            recipient_email=user_email,
            subject=f"Welcome to Dakini AI CRM, {recipient_display}!",
            snippet="Welcome to your next-generation autonomous CRM. Your real-time sales pipeline and AI copilot are ready...",
            body=(
                f"Hi {recipient_display},\n\n"
                "Welcome to Dakini AI CRM!\n\n"
                "Your sales intelligence workspace is completely set up and ready to accelerate your revenue pipeline. Here are a few key capabilities available to you:\n\n"
                "1. Autonomous Lead Management: Ingest, enrich, and automatically score incoming leads in real time.\n"
                "2. AI Calling & Telephony: Conduct automated AI discovery and outbound qualification calls with instant transcript diarization.\n"
                "3. Dynamic Deal Pipeline: Organize stages, drag-and-drop deals, and track deal values with live multi-user sync.\n"
                "4. AI Copilot: Click 'Ask Dakini' anytime to query pipeline metrics, analyze team performance, and draft contextual follow-ups.\n\n"
                "Feel free to explore your dashboard or compose a new email right here in your inbox.\n\n"
                "Best regards,\n"
                "Dakini AI Copilot Team\n"
                "support@dakini.ai"
            ),
            unread=True,
            linked_record=None,
        )
        session.add(welcome_email)
        await session.commit()
        await session.refresh(welcome_email)
        existing_all = [welcome_email]

    # 3. Filter by folder if specified
    if folder and folder.lower() != "all":
        filtered = [e for e in existing_all if e.folder.lower() == folder.lower()]
    else:
        filtered = existing_all

    # Sort descending by created_at
    filtered.sort(key=lambda x: x.created_at or datetime.min.replace(tzinfo=timezone.utc), reverse=True)

    dtos = [_format_email(em) for em in filtered]
    return StandardResponse(
        status="success",
        data=dtos,
        correlation_id=ctx.correlation_id,
    )


@router.post("", response_model=StandardResponse[dict], status_code=201)
async def compose_email(
    body: SendEmailRequest,
    ctx: RequestContext = Depends(get_request_context),
    session: AsyncSession = Depends(get_db_session),
):
    """Save an incoming, outgoing, or drafted email into the database."""
    user_name, user_email = await _resolve_user_identity(session, ctx)
    target_folder = (body.folder or "sent").strip().lower()

    if target_folder == "inbox":
        raw_sender = body.from_email or body.senderEmail or body.to
        parsed_name, parsed_email = _parse_name_and_email(raw_sender, body.senderName or body.recipientName or "")
        sender_name = body.senderName or parsed_name
        sender_email = body.senderEmail or parsed_email
        recipient_name = body.recipientName if body.from_email or body.senderEmail else user_name
        recipient_email = body.to if (body.from_email or body.senderEmail) and body.to else user_email
        is_unread = True if body.unread is None else bool(body.unread)
    else:
        sender_name = body.senderName or user_name
        sender_email = body.senderEmail or user_email
        parsed_rec_name, parsed_rec_email = _parse_name_and_email(body.to, body.recipientName or "")
        recipient_name = body.recipientName or parsed_rec_name
        recipient_email = parsed_rec_email or body.to
        is_unread = False if body.unread is None else bool(body.unread)

    new_email = Email(
        organization_id=ctx.tenant_uuid,
        user_id=ctx.user_uuid,
        folder=target_folder,
        sender_name=sender_name[:255],
        sender_email=sender_email[:255],
        recipient_name=recipient_name[:255],
        recipient_email=recipient_email[:255],
        subject=body.subject,
        snippet=body.body[:120] + "..." if len(body.body) > 120 else body.body,
        body=body.body,
        unread=is_unread,
        linked_record=body.linkedRecord,
    )
    session.add(new_email)
    await session.commit()
    await session.refresh(new_email)

    return StandardResponse(
        status="success",
        data=_format_email(new_email),
        correlation_id=ctx.correlation_id,
    )


@router.patch("/{email_id}/read", response_model=StandardResponse[dict])
async def toggle_email_read(
    email_id: uuid.UUID,
    body: ToggleReadRequest,
    ctx: RequestContext = Depends(get_request_context),
    session: AsyncSession = Depends(get_db_session),
):
    """Mark an email as read or unread."""
    stmt = select(Email).where(
        and_(
            Email.id == email_id,
            Email.organization_id == ctx.tenant_uuid,
            Email.deleted_at.is_(None),
        )
    )
    res = await session.execute(stmt)
    email_obj = res.scalar_one_or_none()
    if not email_obj:
        raise HTTPException(status_code=404, detail="Email not found")

    email_obj.unread = body.unread
    email_obj.updated_at = datetime.now(timezone.utc)
    await session.commit()
    await session.refresh(email_obj)

    return StandardResponse(
        status="success",
        data=_format_email(email_obj),
        correlation_id=ctx.correlation_id,
    )


@router.delete("/{email_id}", response_model=StandardResponse[dict])
async def delete_email(
    email_id: uuid.UUID,
    ctx: RequestContext = Depends(get_request_context),
    session: AsyncSession = Depends(get_db_session),
):
    """Soft-delete an email from the inbox."""
    stmt = select(Email).where(
        and_(
            Email.id == email_id,
            Email.organization_id == ctx.tenant_uuid,
            Email.deleted_at.is_(None),
        )
    )
    res = await session.execute(stmt)
    email_obj = res.scalar_one_or_none()
    if not email_obj:
        raise HTTPException(status_code=404, detail="Email not found")

    email_obj.deleted_at = datetime.now(timezone.utc)
    await session.commit()

    return StandardResponse(
        status="success",
        data={"id": str(email_id), "deleted": True},
        correlation_id=ctx.correlation_id,
    )
