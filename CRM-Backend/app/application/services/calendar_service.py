import uuid
import logging
from typing import Optional, List, Dict, Any, Tuple
from datetime import datetime, timezone, timedelta
from sqlalchemy import select, func, and_, or_, delete, inspect as sa_inspect
from sqlalchemy.orm import selectinload
from sqlalchemy.ext.asyncio import AsyncSession
from backend.app.application.context import RequestContext
from backend.app.application.exceptions import BadRequestError, ForbiddenError, NotFoundError
from backend.app.data.models.activity import Activity
from backend.app.data.models.user import User
from backend.app.data.models.account import Account
from backend.app.data.repositories.team_repository import TeamRepository
from backend.app.data.repositories.audit_repository import AuditLogRepository
from backend.app.data.exceptions import RecordNotFoundError

logger = logging.getLogger("backend.calendar")


class CalendarService:
    """
    Tenant-scoped Calendar & Event Service.
    Operates on `activities` table with role-based scoping and multi-tenant isolation.
    """

    def __init__(self, session: AsyncSession):
        self.session = session
        self.team_repo = TeamRepository(session)
        self.audit_repo = AuditLogRepository(session)

    async def list_events(
        self,
        ctx: RequestContext,
        start_date: Optional[datetime] = None,
        end_date: Optional[datetime] = None,
        status_filter: Optional[str] = None,
        scope: Optional[str] = "personal",
    ) -> List[Dict[str, Any]]:
        """
        Lists calendar events scoped by tenant and user role.
        scope='personal' (default): Returns strictly the caller's own calendar markings.
        scope='team' / 'all': Allows Owners (all org events) and Managers (team events)
        to review shared team calendar markings. Salespersons always see only personal events.
        """
        tenant_uuid = ctx.tenant_uuid
        user_uuid = ctx.user_uuid

        base_filter = [
            Activity.organization_id == tenant_uuid,
            Activity.type.in_(["meeting", "call", "follow-up", "demo", "task", "review"]),
        ]

        normalized_scope = (scope or "personal").lower().strip()

        # Enforce personal calendar by default or strictly for sales reps
        if normalized_scope == "personal" or ctx.is_salesperson:
            base_filter.append(Activity.user_id == user_uuid)
        else:
            # Shared / Team view requested by manager or owner
            if ctx.is_manager:
                if ctx.team_id:
                    team_detail = await self.team_repo.get_team_detail(ctx.team_id, ctx.tenant_id)
                    team_user_ids = [m.user_id for m in team_detail.members if m.user_id] if team_detail else []
                    if user_uuid not in team_user_ids:
                        team_user_ids.append(user_uuid)
                    base_filter.append(Activity.user_id.in_(team_user_ids))
                else:
                    base_filter.append(Activity.user_id == user_uuid)
            elif not ctx.is_owner:
                base_filter.append(Activity.user_id == user_uuid)

        if start_date:
            base_filter.append(Activity.start_at >= start_date)
        if end_date:
            base_filter.append(Activity.start_at <= end_date)
        if status_filter and status_filter.lower() != "all":
            if status_filter.lower() == "completed":
                base_filter.append(Activity.status == "completed")
            elif status_filter.lower() == "upcoming":
                base_filter.append(and_(Activity.status != "completed", Activity.start_at >= datetime.now(timezone.utc)))

        stmt = (
            select(Activity)
            .options(selectinload(Activity.assigned_user))
            .where(*base_filter)
            .order_by(Activity.start_at.asc().nulls_last(), Activity.created_at.desc())
        )
        res = await self.session.execute(stmt)
        activities = res.scalars().all()

        # Format events into DTOs
        event_dtos = []
        for act in activities:
            start_dt = act.start_at or act.created_at or datetime.now(timezone.utc)
            end_dt = act.end_at or (start_dt + timedelta(minutes=45))

            # Format 12-hour time string
            start_hour = start_dt.hour
            start_min = start_dt.minute
            end_hour = end_dt.hour
            end_min = end_dt.minute

            s_meridiem = "PM" if start_hour >= 12 else "AM"
            s_12 = start_hour % 12 or 12
            e_meridiem = "PM" if end_hour >= 12 else "AM"
            e_12 = end_hour % 12 or 12
            time_str = f"{s_12}:{start_min:02d} {s_meridiem} - {e_12}:{end_min:02d} {e_meridiem}"

            # Extract company name from location, description, or subject
            company = "Enterprise Client"
            desc_text = act.description or ""
            if "Company: " in desc_text:
                company = desc_text.split("Company: ", 1)[1].split("\n")[0].strip()

            assigned_user_loaded = "assigned_user" not in sa_inspect(act).unloaded
            assignee_name = act.assigned_user.name if (assigned_user_loaded and act.assigned_user) else None

            event_dtos.append({
                "id": str(act.id),
                "organization_id": str(act.organization_id),
                "user_id": str(act.user_id) if act.user_id else None,
                "title": act.subject,
                "company": company,
                "time": time_str,
                "hour": start_hour,
                "dayNumber": start_dt.day,
                "monthIndex": start_dt.month - 1,
                "year": start_dt.year,
                "type": act.type,
                "attendees": [assignee_name] if assignee_name else ["Account Executive"],
                "desc": desc_text,
                "videoUrl": act.location,
                "completed": act.status == "completed",
                "status": act.status,
                "priority": act.priority,
                "start_at": start_dt.isoformat(),
                "end_at": end_dt.isoformat(),
                "created_at": act.created_at.isoformat() if act.created_at else None,
            })

        return event_dtos

    async def create_event(
        self,
        ctx: RequestContext,
        title: str,
        company: Optional[str] = None,
        type: str = "meeting",
        start_at: Optional[datetime] = None,
        end_at: Optional[datetime] = None,
        day_number: Optional[int] = None,
        month_index: Optional[int] = None,
        year: Optional[int] = None,
        hour: Optional[int] = None,
        duration: Optional[str] = "30m",
        location: Optional[str] = None,
        description: Optional[str] = None,
        priority: str = "medium",
        attendees: Optional[List[str]] = None,
        sync_task: bool = False,
    ) -> Activity:
        """Creates a new calendar event row in `activities`."""
        clean_title = (title or "").strip()
        if not clean_title:
            raise BadRequestError("Event title is required")

        # Resolve datetime if dayNumber/hour provided
        now = datetime.now(timezone.utc)
        if not start_at:
            event_year = year or now.year
            event_month = (month_index + 1) if month_index is not None else now.month
            event_day = day_number or now.day
            event_hour = hour if hour is not None else 10
            try:
                start_at = datetime(event_year, event_month, event_day, event_hour, 0, 0, tzinfo=timezone.utc)
            except Exception:
                start_at = now

        duration_mins = 45
        if duration == "30m":
            duration_mins = 30
        elif duration == "1h":
            duration_mins = 60
        elif duration == "15m":
            duration_mins = 15

        if not end_at:
            end_at = start_at + timedelta(minutes=duration_mins)

        # Append company info into description for fast search
        comp_name = (company or "").strip() or "Enterprise Client"
        desc_body = description or ""
        full_desc = f"{desc_body}\nCompany: {comp_name}".strip()

        video_link = location
        if (type in ("meeting", "demo") and not video_link):
            video_link = f"https://meet.google.com/dak-{uuid.uuid4().hex[:8]}"

        activity = Activity(
            id=uuid.uuid4(),
            organization_id=ctx.tenant_uuid,
            user_id=ctx.user_uuid,
            type=type.lower().strip(),
            subject=clean_title,
            description=full_desc,
            start_at=start_at,
            end_at=end_at,
            duration_seconds=duration_mins * 60,
            location=video_link,
            status="scheduled",
            priority=priority.lower() if priority in ("low", "medium", "high", "urgent") else "medium",
            timezone="UTC",
        )
        self.session.add(activity)
        await self.session.flush()

        await self.audit_repo.record_event(
            tenant_id=ctx.tenant_id,
            user_id=ctx.user_id,
            action="CREATE",
            resource_type="calendar_event",
            resource_id=activity.id,
            new_values={"title": clean_title, "type": type, "company": comp_name},
        )

        return activity

    async def update_status(
        self,
        ctx: RequestContext,
        event_id: str | uuid.UUID,
        status: str,
    ) -> Activity:
        """Toggles event status ('completed' or 'scheduled')."""
        rec_uuid = self._parse_uuid(event_id)
        stmt = select(Activity).where(
            Activity.id == rec_uuid,
            Activity.organization_id == ctx.tenant_uuid,
        )
        res = await self.session.execute(stmt)
        activity = res.scalar_one_or_none()
        if not activity:
            raise NotFoundError("Calendar event not found")

        old_status = activity.status
        activity.status = "completed" if status.lower() == "completed" else "scheduled"
        await self.session.flush()

        await self.audit_repo.record_event(
            tenant_id=ctx.tenant_id,
            user_id=ctx.user_id,
            action="UPDATE",
            resource_type="calendar_event",
            resource_id=activity.id,
            old_values={"status": old_status},
            new_values={"status": activity.status},
        )
        return activity

    async def delete_event(
        self,
        ctx: RequestContext,
        event_id: str | uuid.UUID,
    ) -> bool:
        """Deletes a calendar event."""
        rec_uuid = self._parse_uuid(event_id)
        stmt = select(Activity).where(
            Activity.id == rec_uuid,
            Activity.organization_id == ctx.tenant_uuid,
        )
        res = await self.session.execute(stmt)
        activity = res.scalar_one_or_none()
        if not activity:
            raise NotFoundError("Calendar event not found")

        old_data = {"subject": activity.subject, "type": activity.type}
        await self.session.delete(activity)
        await self.session.flush()

        await self.audit_repo.record_event(
            tenant_id=ctx.tenant_id,
            user_id=ctx.user_id,
            action="DELETE",
            resource_type="calendar_event",
            resource_id=rec_uuid,
            old_values=old_data,
        )
        return True

    def _parse_uuid(self, val: str | uuid.UUID) -> uuid.UUID:
        if isinstance(val, uuid.UUID):
            return val
        try:
            return uuid.UUID(str(val))
        except (ValueError, TypeError):
            raise BadRequestError(f"Invalid UUID: '{val}'")
