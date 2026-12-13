import uuid
import hmac
import hashlib
import json
import logging
import asyncio
from typing import Optional, Any
from pydantic import BaseModel
from fastapi import APIRouter, Request, Response, Query, Depends, HTTPException, Header
from fastapi.responses import PlainTextResponse, JSONResponse
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy import select, func, delete, update
import httpx

from backend.app.core.config import settings
from backend.app.core.logging import get_logger
from backend.app.core.realtime import broadcast_tenant_mutation
from backend.app.core.secrets import (
    CredentialEncryptionError,
    decrypt_credential,
    encrypt_credential,
)
from backend.app.data.session import get_db_session
from backend.app.data.models.lead import Lead, LeadSignal
from backend.app.data.models.organization import Organization
from backend.app.data.models.campaign import Campaign
from backend.app.data.models.meta_integration import MetaIntegration
from backend.app.api.dependencies import get_request_context, get_optional_request_context
from backend.app.application.context import RequestContext
from backend.app.application.services.credential_service import (
    CredentialRevokedError,
    CredentialService,
)

logger = get_logger("backend.meta_webhook")

router = APIRouter(prefix="/v1/meta-ads", tags=["Meta Ads Webhook"])

DEFAULT_TENANT_ID = uuid.UUID("b4b76cde-a5e0-5ffb-9670-2df601cd5eef")


def _encrypt_meta_page_token(raw_token: str) -> tuple[str, bool]:
    """Encrypt a Meta page access token and verify round-trip decryption before returning."""
    clean = (raw_token or "").strip()
    if not clean:
        raise HTTPException(status_code=400, detail="Meta page access token cannot be empty")
    try:
        ciphertext = encrypt_credential(clean)
        if decrypt_credential(ciphertext) != clean:
            raise CredentialEncryptionError("Round-trip verification failed")
        return ciphertext, True
    except CredentialEncryptionError as exc:
        raise HTTPException(
            status_code=503,
            detail="Could not encrypt Meta page access token; verify CREDENTIALS_ENCRYPTION_KEY",
        ) from exc


def _decrypt_meta_page_token(integ: MetaIntegration) -> str:
    """Decrypt encrypted Meta page tokens; preserve legacy plaintext reads until migrated."""
    if getattr(integ, "token_encrypted", False):
        try:
            return decrypt_credential(integ.page_access_token)
        except CredentialEncryptionError as exc:
            raise HTTPException(
                status_code=500,
                detail="Could not decrypt stored Meta page access token",
            ) from exc
    return integ.page_access_token


async def _resolve_meta_credential(
    session: AsyncSession,
    credential_key: str,
    *,
    organization_id: Optional[uuid.UUID] = None,
    env_fallback: Optional[str] = None,
    raise_if_revoked: bool = True,
) -> Optional[str]:
    try:
        return await CredentialService(session).get_credential(
            "meta",
            credential_key,
            organization_id=organization_id,
            env_fallback=env_fallback,
            raise_if_revoked=raise_if_revoked,
        )
    except CredentialRevokedError as exc:
        raise HTTPException(
            status_code=503,
            detail=f"Meta credential '{credential_key}' has been revoked",
        ) from exc
    except CredentialEncryptionError as exc:
        raise HTTPException(
            status_code=503,
            detail=f"Meta credential '{credential_key}' could not be decrypted",
        ) from exc


def _lead_broadcast_payload(lead: Lead, org_id: Any) -> dict[str, Any]:
    return {
        "id": str(lead.id),
        "organization_id": str(org_id),
        "name": lead.name,
        "company": lead.company,
        "title": lead.title,
        "email": lead.email,
        "phone": lead.phone,
        "source": lead.source,
        "status": lead.status,
        "score": lead.score,
        "industry": lead.industry,
        "interested_product": lead.interested_product,
        "campaign_id": str(lead.campaign_id) if lead.campaign_id else None,
        "assigned_to": str(lead.assigned_to) if lead.assigned_to else None,
    }


class OAuthExchangeRequest(BaseModel):
    code: str
    redirect_uri: Optional[str] = None


class ManualConnectRequest(BaseModel):
    page_id: str
    page_name: str
    page_access_token: str


@router.get("/status")
async def get_meta_integration_status(session: AsyncSession = Depends(get_db_session)):
    """Diagnostic check for Meta Ads Webhook integration configuration."""
    verify_token = await _resolve_meta_credential(
        session, "verify_token", env_fallback=settings.META_VERIFY_TOKEN, raise_if_revoked=False
    )
    access_token = await _resolve_meta_credential(
        session, "access_token", env_fallback=settings.META_ACCESS_TOKEN, raise_if_revoked=False
    )
    app_secret = await _resolve_meta_credential(
        session, "app_secret", env_fallback=settings.META_APP_SECRET, raise_if_revoked=False
    )
    return {
        "status": "ready",
        "webhook_endpoint": "/v1/meta-ads/webhook",
        "verify_token_configured": bool(verify_token),
        "access_token_configured": bool(access_token),
        "app_secret_configured": bool(app_secret),
        "app_id_configured": bool(settings.META_APP_ID),
        "graph_api_version": settings.META_GRAPH_API_VERSION,
    }


@router.get("/webhook")
async def verify_webhook(
    hub_mode: Optional[str] = Query(None, alias="hub.mode"),
    hub_challenge: Optional[str] = Query(None, alias="hub.challenge"),
    hub_verify_token: Optional[str] = Query(None, alias="hub.verify_token"),
    session: AsyncSession = Depends(get_db_session),
):
    """
    Meta Webhook Challenge Verification (GET /v1/meta-ads/webhook).
    Meta calls this endpoint when configuring or saving the webhook in Developer Dashboard.
    Must return the hub.challenge value as plain text with HTTP 200.
    """
    expected_verify_token = await _resolve_meta_credential(
        session,
        "verify_token",
        env_fallback=settings.META_VERIFY_TOKEN,
        raise_if_revoked=True,
    )
    logger.info(
        f"[Meta Webhook Handshake] mode='{hub_mode}', token_supplied={bool(hub_verify_token)}"
    )

    if (
        hub_mode == "subscribe"
        and expected_verify_token
        and hub_verify_token
        and hmac.compare_digest(hub_verify_token, expected_verify_token)
    ):
        logger.info("[Meta Webhook Handshake] Successfully verified challenge")
        return PlainTextResponse(content=str(hub_challenge), status_code=200)

    logger.warning("[Meta Webhook Handshake] Verification failed: token mismatch")
    return PlainTextResponse(content="Verification token mismatch", status_code=403)


FORM_TO_CAMPAIGN_MAP: dict[str, str] = {
    "28747409338262190": "AD1_OUTCOME_CASESTUDY_POSTER",
    "2379262659487721": "AD2_DARK_50K_CALLS",
    "1386358516669790": "DAKINI_RESELLER_PARTNER_ABO_NOV26",
    "1166742585708948": "AD1_OUTCOME_CASESTUDY_POSTER",
}


async def resolve_or_create_campaign_for_form(
    session: AsyncSession,
    org_id: uuid.UUID,
    form_id: str,
    form_name: Optional[str] = None,
) -> uuid.UUID:
    """
    Auto-Ad Discovery & Campaign Provisioning:
    Resolves the exact Campaign ID for a Meta form under the target organization.
    If the form belongs to an existing campaign, returns its ID.
    If it is a brand new ad/form created on Meta, automatically creates a new Campaign record in PostgreSQL.
    """
    target_name = FORM_TO_CAMPAIGN_MAP.get(form_id) or form_name or f"Meta Ad Campaign {form_id}"

    # 1. Check exact match by campaign name (active)
    stmt = select(Campaign).where(
        Campaign.organization_id == org_id,
        func.lower(Campaign.name) == target_name.lower(),
        Campaign.deleted_at.is_(None),
    ).limit(1)
    camp_res = await session.execute(stmt)
    existing = camp_res.scalar_one_or_none()
    if existing:
        return existing.id

    # 1b. Check if matching campaign exists but was soft-deleted: restore it to active!
    del_stmt = select(Campaign).where(
        Campaign.organization_id == org_id,
        func.lower(Campaign.name) == target_name.lower(),
        Campaign.deleted_at.is_not(None),
    ).limit(1)
    del_res = await session.execute(del_stmt)
    deleted_camp = del_res.scalar_one_or_none()
    if deleted_camp:
        deleted_camp.deleted_at = None
        deleted_camp.status = "active"
        await session.flush()
        logger.info(f"[Meta Auto-Discovery] 🔄 Restored active Campaign '{deleted_camp.name}' (ID: {deleted_camp.id}) for Meta Form {form_id}")
        return deleted_camp.id

    # 2. Check fuzzy keyword matching among existing campaigns (active or soft-deleted)
    camps_stmt = select(Campaign).where(
        Campaign.organization_id == org_id,
    )
    all_camps = (await session.execute(camps_stmt)).scalars().all()
    t_lower = target_name.lower()
    for c in all_camps:
        cn_lower = c.name.lower()
        matched = False
        if "50k" in t_lower and "50k" in cn_lower:
            matched = True
        elif "casestudy" in t_lower and ("casestudy" in cn_lower or "poster" in cn_lower):
            matched = True
        elif "reseller" in t_lower and "reseller" in cn_lower:
            matched = True

        if matched:
            if c.deleted_at is not None:
                c.deleted_at = None
                c.status = "active"
                await session.flush()
                logger.info(f"[Meta Auto-Discovery] 🔄 Restored active Campaign '{c.name}' (ID: {c.id})")
            return c.id

    # 3. AUTO-DISCOVERY: Create a new Campaign record for this new Meta Ad
    new_camp = Campaign(
        id=uuid.uuid4(),
        organization_id=org_id,
        name=target_name[:100],
        type="Meta Lead Ad",
        status="active",
        budget=0.0,
    )
    session.add(new_camp)
    await session.flush()
    logger.info(f"[Meta Auto-Discovery] ✨ Auto-created new Campaign '{target_name}' (ID: {new_camp.id}) for Meta Form {form_id} in Org {org_id}")
    return new_camp.id


@router.post("/webhook")
async def receive_webhook(
    request: Request,
    x_hub_signature_256: Optional[str] = Header(None, alias="X-Hub-Signature-256"),
    session: AsyncSession = Depends(get_db_session),
):
    """
    Meta Webhook Event Dispatcher (POST /v1/meta-ads/webhook).
    Receives real-time leadgen events from Facebook & Instagram Instant Forms.
    Multi-tenant aware: Automatically routes leads to the tenant who owns the page_id.
    """
    raw_body = await request.body()

    # Verify SHA256 signature if meta/app_secret is configured (fail closed if revoked)
    app_secret = await _resolve_meta_credential(
        session,
        "app_secret",
        env_fallback=settings.META_APP_SECRET,
        raise_if_revoked=True,
    )
    if app_secret and x_hub_signature_256:
        expected_sig = "sha256=" + hmac.new(
            app_secret.encode("utf-8"),
            raw_body,
            hashlib.sha256
        ).hexdigest()
        if not hmac.compare_digest(x_hub_signature_256, expected_sig):
            logger.warning("[Meta Webhook] ❌ HMAC SHA256 signature validation failed!")
            raise HTTPException(status_code=403, detail="Invalid webhook signature")

    try:
        payload = json.loads(raw_body.decode("utf-8"))
    except Exception as exc:
        logger.error(f"[Meta Webhook] Could not decode JSON payload: {exc}")
        return JSONResponse(status_code=400, content={"error": "Invalid JSON"})

    logger.info(f"[Meta Webhook] 📥 Event received: object={payload.get('object')}")

    # Fallback organization ID if page is not mapped
    org_stmt = select(Organization.id).order_by(Organization.created_at.asc()).limit(1)
    org_res = await session.execute(org_stmt)
    default_org_id = org_res.scalar() or DEFAULT_TENANT_ID

    created_leads = []
    created_lead_payloads = []
    raw_lead_values = []

    # Format 1: Standard live webhook: {"entry": [{"changes": [{"field": "leadgen", "value": ...}]}]}
    if "entry" in payload:
        for entry in payload.get("entry", []):
            entry_page_id = str(entry.get("id") or "")
            for change in entry.get("changes", []):
                if change.get("field") == "leadgen":
                    val = change.get("value", {})
                    if entry_page_id and not val.get("page_id"):
                        val["page_id"] = entry_page_id
                    raw_lead_values.append(val)
    # Format 2: Meta Dashboard Sample: {"sample": {"field": "leadgen", "value": ...}}
    elif "sample" in payload and isinstance(payload.get("sample"), dict):
        sample_obj = payload["sample"]
        if sample_obj.get("field") == "leadgen":
            raw_lead_values.append(sample_obj.get("value", {}))
    # Format 3: Direct format: {"field": "leadgen", "value": ...}
    elif payload.get("field") == "leadgen":
        raw_lead_values.append(payload.get("value", {}))

    for value in raw_lead_values:
        leadgen_id = str(value.get("leadgen_id") or "")
        form_id = str(value.get("form_id") or "")
        page_id = str(value.get("page_id") or "")
        ad_id = str(value.get("ad_id") or "")

        logger.info(
            f"[Meta Lead Capture] Processing leadgen_id='{leadgen_id}', form_id='{form_id}', page_id='{page_id}'"
        )

        lead_org_id = default_org_id
        effective_token = None

        # Multi-Tenant Page Routing: Look up tenant by Facebook Page ID
        if page_id:
            integ_stmt = select(MetaIntegration).where(
                MetaIntegration.page_id == page_id,
                MetaIntegration.is_active == True,
            ).limit(1)
            integ_res = await session.execute(integ_stmt)
            active_integ = integ_res.scalar_one_or_none()
            if active_integ:
                lead_org_id = active_integ.organization_id
                effective_token = _decrypt_meta_page_token(active_integ)
                logger.info(f"[Meta Webhook] Routed to Organization {lead_org_id} via Page {page_id} ({active_integ.page_name})")

        if effective_token is None:
            effective_token = await _resolve_meta_credential(
                session,
                "access_token",
                organization_id=lead_org_id,
                env_fallback=settings.META_ACCESS_TOKEN,
                raise_if_revoked=False,
            )

        # Default values (or custom values from payload if supplied)
        lead_name = value.get("full_name") or value.get("name") or "Meta Instant Form Lead"
        lead_email = value.get("email") or f"lead_{leadgen_id or 'test'}@meta.ads"
        lead_phone = value.get("phone") or value.get("phone_number") or "+1 (555) 019-2834"
        lead_company = value.get("company") or "Meta Inbound Prospect"
        lead_title = value.get("title") or value.get("job_title") or None
        form_answers: dict[str, Any] = {}

        # If effective_token is configured and leadgen_id is real, fetch full data via Graph API
        if effective_token and leadgen_id and leadgen_id != "444444444444":
            try:
                graph_url = f"https://graph.facebook.com/{settings.META_GRAPH_API_VERSION}/{leadgen_id}"
                async with httpx.AsyncClient(timeout=10.0) as client:
                    resp = await client.get(
                        graph_url,
                        params={"access_token": effective_token}
                    )
                    if resp.status_code == 200:
                        lead_details = resp.json()
                        field_data = lead_details.get("field_data", [])
                        for field in field_data:
                            fname = field.get("name", "").lower()
                            fvals = field.get("values", [])
                            val = fvals[0] if fvals else None
                            if not val:
                                continue
                            form_answers[fname] = val
                            if "email" in fname:
                                lead_email = str(val)[:150]
                            elif "phone" in fname:
                                lead_phone = str(val)[:20]
                            elif "company" in fname or "org" in fname:
                                lead_company = str(val)[:100]
                            elif "title" in fname or "job" in fname:
                                lead_title = str(val)[:100]
                            elif "name" in fname:
                                lead_name = str(val)[:100]
                        logger.info(f"[Meta Lead Retrieved via Graph API] Name='{lead_name}', Phone='{lead_phone}', Email='{lead_email}'")
                    else:
                        logger.warning(f"[Meta Graph API Warning] {resp.status_code}: {resp.text}")
            except Exception as graph_err:
                logger.error(f"[Meta Graph API Error] Failed fetching lead {leadgen_id}: {graph_err}")

        # Filter out Meta Lead Ads Testing Tool leads or dummy data
        if "<test lead:" in lead_name.lower() or "dummy data" in lead_name.lower() or leadgen_id == "444444444444":
            logger.info(f"[Meta Webhook] Skipping Meta developer test lead: {leadgen_id}")
            continue

        # Resolve exact Campaign or Auto-Discover/Provision a new one under target org
        campaign_id = None
        if form_id:
            campaign_id = await resolve_or_create_campaign_for_form(
                session=session,
                org_id=lead_org_id,
                form_id=form_id,
                form_name=value.get("form_name"),
            )

        # Insert lead into Dakini CRM database for the specific organization
        new_lead = Lead(
            id=uuid.uuid4(),
            organization_id=lead_org_id,
            name=lead_name,
            company=lead_company,
            title=lead_title,
            email=lead_email,
            phone=lead_phone,
            source="Meta Lead Ads",
            status="New",
            score=85,
            industry="Digital Marketing",
            interested_product="Voice AI Inbound",
            campaign_id=campaign_id,
        )
        session.add(new_lead)
        await session.flush()

        # Store any custom questions/answers as LeadSignals
        for question, answer in form_answers.items():
            if question not in ("full_name", "email", "phone_number"):
                signal = LeadSignal(
                    id=uuid.uuid4(),
                    lead_id=new_lead.id,
                    signal_type="form_response",
                    signal_value=f"{question}: {answer}",
                    score=5,
                )
                session.add(signal)

        created_leads.append(str(new_lead.id))
        created_lead_payloads.append(_lead_broadcast_payload(new_lead, lead_org_id))
        logger.info(f"[Meta Lead Created] Successfully created lead ID={new_lead.id} ({lead_name}) under Org {lead_org_id}")

    await session.commit()

    # Publish Realtime Broadcast notifications after commit
    for item in created_lead_payloads:
        await broadcast_tenant_mutation(item["organization_id"], "INSERT", "lead", item)

    return {
        "status": "EVENT_RECEIVED",
        "processed_leads": created_leads,
        "count": len(created_leads),
    }


# ============================================================================
# MULTI-TENANT INTEGRATION & OAUTH ENDPOINTS
# ============================================================================

@router.get("/integrations")
async def list_meta_integrations(
    ctx: RequestContext = Depends(get_request_context),
    session: AsyncSession = Depends(get_db_session),
):
    """
    List all connected Meta Pages for the current authenticated organization.
    """
    stmt = select(MetaIntegration).where(
        MetaIntegration.organization_id == ctx.tenant_uuid,
        MetaIntegration.is_active == True,
    ).order_by(MetaIntegration.created_at.desc())
    rows = (await session.execute(stmt)).scalars().all()
    return {
        "integrations": [
            {
                "id": str(r.id),
                "page_id": r.page_id,
                "page_name": r.page_name,
                "is_active": r.is_active,
                "created_at": r.created_at.isoformat() if r.created_at else None,
            }
            for r in rows
        ],
        "count": len(rows),
    }


@router.get("/oauth/url")
async def get_meta_oauth_url(
    redirect_uri: Optional[str] = None,
    ctx: RequestContext = Depends(get_request_context),
):
    """
    Generates the Meta OAuth dialog URL for connecting Facebook Pages.
    Restricted to Owners and Managers.
    """
    if not (ctx.is_owner or ctx.is_manager):
        raise HTTPException(
            status_code=403,
            detail="Only workspace owners and managers can configure Meta ad integrations."
        )

    app_id = settings.META_APP_ID or "1056586392882855"
    redir = redirect_uri or settings.META_REDIRECT_URI or "http://localhost:3000/settings"
    scopes = "pages_show_list,leads_retrieval,pages_read_engagement,pages_manage_ads"

    oauth_url = (
        f"https://www.facebook.com/{settings.META_GRAPH_API_VERSION}/dialog/oauth"
        f"?client_id={app_id}&redirect_uri={redir}&scope={scopes}&response_type=code"
    )
    return {
        "oauth_url": oauth_url,
        "app_id": app_id,
        "redirect_uri": redir,
    }


@router.post("/oauth/exchange")
async def exchange_meta_oauth_code(
    payload: OAuthExchangeRequest,
    ctx: RequestContext = Depends(get_request_context),
    session: AsyncSession = Depends(get_db_session),
):
    """
    Exchanges an OAuth code for long-lived page tokens, subscribes the page to the CRM webhook,
    and stores the connection under this organization in PostgreSQL.
    """
    if not (ctx.is_owner or ctx.is_manager):
        raise HTTPException(
            status_code=403,
            detail="Only workspace owners and managers can configure Meta ad integrations."
        )

    app_id = settings.META_APP_ID
    app_secret = await _resolve_meta_credential(
        session,
        "app_secret",
        organization_id=ctx.tenant_uuid,
        env_fallback=settings.META_APP_SECRET,
        raise_if_revoked=True,
    )
    if not app_id or not app_secret:
        raise HTTPException(
            status_code=400,
            detail="META_APP_ID and META_APP_SECRET must be configured to exchange OAuth codes."
        )

    redir = payload.redirect_uri or settings.META_REDIRECT_URI or "http://localhost:3000/settings"

    # Step 1: Exchange code for user access token
    async with httpx.AsyncClient(timeout=15.0) as client:
        token_resp = await client.get(
            f"https://graph.facebook.com/{settings.META_GRAPH_API_VERSION}/oauth/access_token",
            params={
                "client_id": app_id,
                "client_secret": app_secret,
                "redirect_uri": redir,
                "code": payload.code,
            }
        )
        if token_resp.status_code != 200:
            logger.error(f"[Meta OAuth Exchange Error] {token_resp.text}")
            raise HTTPException(status_code=400, detail=f"Failed to exchange code: {token_resp.text}")

        user_token = token_resp.json().get("access_token")

        # Step 2: Query user's Facebook Pages
        accounts_resp = await client.get(
            f"https://graph.facebook.com/{settings.META_GRAPH_API_VERSION}/me/accounts",
            params={"access_token": user_token}
        )
        if accounts_resp.status_code != 200:
            raise HTTPException(status_code=400, detail="Failed to retrieve Facebook Pages for user")

        pages = accounts_resp.json().get("data", [])
        if not pages:
            raise HTTPException(status_code=400, detail="No manageable Facebook Pages found on this Facebook account")

        connected_pages = []
        for p in pages:
            page_id = str(p.get("id"))
            page_name = str(p.get("name"))
            page_token = str(p.get("access_token"))

            # Step 3: Automatically subscribe the page to Dakini CRM Webhook
            try:
                sub_resp = await client.post(
                    f"https://graph.facebook.com/{settings.META_GRAPH_API_VERSION}/{page_id}/subscribed_apps",
                    params={
                        "access_token": page_token,
                        "subscribed_fields": "leadgen",
                    }
                )
                logger.info(f"[Meta Auto-Subscribe] Page {page_name} ({page_id}): {sub_resp.text}")
            except Exception as sub_err:
                logger.warning(f"[Meta Auto-Subscribe Warning] Page {page_id}: {sub_err}")

            # Step 4: Upsert encrypted token into meta_integrations table
            encrypted_page_token, is_encrypted = _encrypt_meta_page_token(page_token)
            stmt = select(MetaIntegration).where(
                MetaIntegration.organization_id == ctx.tenant_uuid,
                MetaIntegration.page_id == page_id,
            )
            existing = (await session.execute(stmt)).scalar_one_or_none()
            if existing:
                existing.page_name = page_name
                existing.page_access_token = encrypted_page_token
                existing.token_encrypted = is_encrypted
                existing.is_active = True
                existing.connected_by_user_id = ctx.user_uuid
            else:
                new_integ = MetaIntegration(
                    id=uuid.uuid4(),
                    organization_id=ctx.tenant_uuid,
                    page_id=page_id,
                    page_name=page_name,
                    page_access_token=encrypted_page_token,
                    token_encrypted=is_encrypted,
                    is_active=True,
                    connected_by_user_id=ctx.user_uuid,
                )
                session.add(new_integ)

            connected_pages.append({"page_id": page_id, "page_name": page_name})

        await session.commit()
        return {"status": "connected", "pages": connected_pages}


@router.post("/manual-connect")
async def manual_connect_page(
    payload: ManualConnectRequest,
    ctx: RequestContext = Depends(get_request_context),
    session: AsyncSession = Depends(get_db_session),
):
    """
    Connect a Facebook Page directly via Page ID and Access Token.
    Enables instant setup or testing without waiting for full Meta App verification.
    """
    if not (ctx.is_owner or ctx.is_manager):
        raise HTTPException(
            status_code=403,
            detail="Only workspace owners and managers can configure Meta ad integrations."
        )

    # Resolve Page Access Token if User Access Token was provided
    actual_token, actual_page_id = await resolve_meta_page_token(
        payload.page_access_token,
        payload.page_id,
    )

    # Best-effort webhook subscription
    try:
        async with httpx.AsyncClient(timeout=10.0) as client:
            sub_resp = await client.post(
                f"https://graph.facebook.com/{settings.META_GRAPH_API_VERSION}/{actual_page_id}/subscribed_apps",
                params={
                    "access_token": actual_token,
                    "subscribed_fields": "leadgen",
                }
            )
            logger.info(f"[Meta Manual Connect] /subscribed_apps result: {sub_resp.text}")
    except Exception as e:
        logger.warning(f"[Meta Manual Connect Warning] Could not call /subscribed_apps: {e}")

    encrypted_token, is_encrypted = _encrypt_meta_page_token(actual_token)
    stmt = select(MetaIntegration).where(
        MetaIntegration.organization_id == ctx.tenant_uuid,
        MetaIntegration.page_id == actual_page_id,
    )
    existing = (await session.execute(stmt)).scalar_one_or_none()
    if existing:
        existing.page_name = payload.page_name
        existing.page_access_token = encrypted_token
        existing.token_encrypted = is_encrypted
        existing.is_active = True
        existing.connected_by_user_id = ctx.user_uuid
    else:
        new_integ = MetaIntegration(
            id=uuid.uuid4(),
            organization_id=ctx.tenant_uuid,
            page_id=actual_page_id,
            page_name=payload.page_name,
            page_access_token=encrypted_token,
            token_encrypted=is_encrypted,
            is_active=True,
            connected_by_user_id=ctx.user_uuid,
        )
        session.add(new_integ)

    await session.commit()
    return {
        "status": "connected",
        "page_id": actual_page_id,
        "page_name": payload.page_name,
    }


@router.delete("/integrations/{page_id}")
async def disconnect_meta_page(
    page_id: str,
    ctx: RequestContext = Depends(get_request_context),
    session: AsyncSession = Depends(get_db_session),
):
    """
    Disconnects a connected Meta Page for the authenticated organization.
    """
    if not (ctx.is_owner or ctx.is_manager):
        raise HTTPException(
            status_code=403,
            detail="Only workspace owners and managers can disconnect Meta ad integrations."
        )

    stmt = select(MetaIntegration).where(
        MetaIntegration.organization_id == ctx.tenant_uuid,
        MetaIntegration.page_id == page_id,
    )
    integ = (await session.execute(stmt)).scalar_one_or_none()
    if not integ:
        raise HTTPException(status_code=404, detail="Integration not found for this organization")

    # Unsubscribe from Meta Webhook (best-effort)
    try:
        plain_page_token = _decrypt_meta_page_token(integ)
        async with httpx.AsyncClient(timeout=10.0) as client:
            await client.delete(
                f"https://graph.facebook.com/{settings.META_GRAPH_API_VERSION}/{page_id}/subscribed_apps",
                params={"access_token": plain_page_token}
            )
    except Exception:
        pass

    integ.is_active = False
    await session.commit()
    return {"status": "disconnected", "page_id": page_id}


# ============================================================================
# SYNC & POLLING ENGINE
# ============================================================================

async def resolve_meta_page_token(token: str, page_id: str) -> tuple[str, str]:
    """
    If the provided token is a User Access Token, automatically queries /me/accounts
    to obtain the dedicated Page Access Token for page_id.
    """
    if not token:
        return "", page_id

    try:
        url = f"https://graph.facebook.com/{settings.META_GRAPH_API_VERSION}/me/accounts"
        async with httpx.AsyncClient(timeout=10.0) as client:
            resp = await client.get(url, params={"access_token": token})
            if resp.status_code == 200:
                data = resp.json().get("data", [])
                for acct in data:
                    if str(acct.get("id")) == str(page_id) or acct.get("name") == "Dakini":
                        return str(acct.get("access_token", token)), str(acct.get("id", page_id))
                if data:
                    return str(data[0].get("access_token", token)), str(data[0].get("id", page_id))
    except Exception as e:
        logger.warning(f"[Meta Token Resolve Warning] {e}")

    return token, page_id


async def get_all_active_forms(page_token: str, page_id: str) -> list[dict]:
    """
    Fetches all active Leadgen Instant Forms under the specified Page.
    Retrieves fields id, name, status, leads_count and ignores empty forms with 0 leads.
    """
    url = f"https://graph.facebook.com/{settings.META_GRAPH_API_VERSION}/{page_id}/leadgen_forms"
    forms = []
    params: Optional[dict] = {
        "access_token": page_token,
        "fields": "id,name,status,leads_count",
        "limit": 100,
    }

    try:
        async with httpx.AsyncClient(timeout=10.0) as client:
            while url:
                resp = await client.get(url, params=params)
                if resp.status_code != 200:
                    logger.error(f"[Meta Forms] Error fetching forms for page {page_id}: {resp.text}")
                    break
                payload = resp.json()
                data = payload.get("data", [])
                for f in data:
                    if f.get("status", "ACTIVE").upper() == "ACTIVE":
                        if f.get("leads_count") == 0:
                            continue
                        forms.append(f)
                url = payload.get("paging", {}).get("next")
                params = None
    except Exception as e:
        logger.error(f"[Meta Forms] Exception querying forms: {e}")

    return forms


@router.post("/sync")
async def sync_meta_leads(
    form_id: Optional[str] = None,
    dry_run: bool = False,
    page_id_param: Optional[str] = Query(None, alias="page_id"),
    ctx: Optional[RequestContext] = Depends(get_optional_request_context),
    session: AsyncSession = Depends(get_db_session),
):
    """
    On-demand sync & polling engine:
    Queries Meta Graph API for all leads across all active forms (or a single form_id)
    and inserts missing leads into Dakini CRM.
    Multi-tenant aware: Uses tenant's connected page token if authenticated.
    """
    target_org_id = DEFAULT_TENANT_ID
    page_token = None
    page_id = getattr(settings, "META_PAGE_ID", "576519452217111")

    # If authenticated, try to use tenant's connected integration
    if ctx:
        target_org_id = ctx.tenant_uuid
        integ_query = select(MetaIntegration).where(
            MetaIntegration.organization_id == ctx.tenant_uuid,
            MetaIntegration.is_active == True,
        )
        if page_id_param:
            integ_query = integ_query.where(MetaIntegration.page_id == page_id_param)
        integ_query = integ_query.order_by(MetaIntegration.created_at.desc()).limit(1)

        integ_res = await session.execute(integ_query)
        tenant_integ = integ_res.scalar_one_or_none()
        if tenant_integ:
            page_token = _decrypt_meta_page_token(tenant_integ)
            page_id = tenant_integ.page_id
            logger.info(f"[Meta Sync] Using connected Page '{tenant_integ.page_name}' ({page_id}) for Org {target_org_id}")

    if not page_token:
        page_token = await _resolve_meta_credential(
            session,
            "access_token",
            organization_id=target_org_id,
            env_fallback=settings.META_ACCESS_TOKEN,
            raise_if_revoked=True,
        )

    if not page_token:
        raise HTTPException(
            status_code=400,
            detail="No active Meta access token found. Please connect your Facebook Page in Settings > Integrations."
        )

    # Resolve Page Access Token if User Access Token was provided
    page_token, page_id = await resolve_meta_page_token(page_token, page_id)

    # Determine target forms: either a single specified form, or all active forms on the page
    target_forms = []
    if form_id:
        target_forms = [{"id": form_id, "name": f"Form {form_id}"}]
    else:
        all_forms = await get_all_active_forms(page_token, page_id)
        target_forms = [f for f in all_forms if f.get("status", "ACTIVE").upper() == "ACTIVE"]
        if not target_forms and all_forms:
            target_forms = all_forms

    synced_ids = []
    total_leads_seen = 0

    # High-speed parallel lead fetching across all active forms
    async def fetch_leads_for_form(client: httpx.AsyncClient, f_obj: dict) -> tuple[dict, list[dict]]:
        fid = f_obj["id"]
        leads_url = f"https://graph.facebook.com/{settings.META_GRAPH_API_VERSION}/{fid}/leads"
        try:
            r = await client.get(leads_url, params={"access_token": page_token, "limit": 100})
            if r.status_code == 200:
                return f_obj, r.json().get("data", [])
        except Exception as err:
            logger.warning(f"[Meta Sync] Error querying form {fid}: {err}")
        return f_obj, []

    async with httpx.AsyncClient(timeout=12.0) as client:
        form_tasks = [fetch_leads_for_form(client, f) for f in target_forms]
        form_results = await asyncio.gather(*form_tasks)

    for form_obj, leads_data in form_results:
        f_id = form_obj["id"]
        f_name = form_obj.get("name")
        total_leads_seen += len(leads_data)

        if not leads_data:
            continue

        # Resolve exact Campaign or Auto-Discover/Provision a new one in PostgreSQL
        assigned_campaign_id = await resolve_or_create_campaign_for_form(
            session=session,
            org_id=target_org_id,
            form_id=f_id,
            form_name=f_name,
        )

        # In-memory deduplication set to avoid 100+ round trips
        existing_emails_stmt = select(Lead.email).where(
            Lead.organization_id == target_org_id,
            Lead.deleted_at.is_(None),
        )
        existing_emails = set((await session.execute(existing_emails_stmt)).scalars().all())

        leads_to_add = []
        signals_to_add = []
        existing_emails_for_form = []

        for item in leads_data:
            leadgen_id = item.get("id")
            field_data = item.get("field_data", [])

            lead_name = "Meta Lead"
            lead_email = f"lead_{leadgen_id}@meta.ads"
            lead_phone = "+1 (555) 000-0000"
            lead_company = "Meta Inbound Prospect"
            lead_title = None
            form_answers = {}

            for f in field_data:
                fname = f.get("name", "").lower()
                val = f.get("values", [None])[0]
                if not val:
                    continue
                form_answers[fname] = val
                if "email" in fname:
                    lead_email = str(val)[:150]
                elif "phone" in fname:
                    lead_phone = str(val)[:20]
                elif "company" in fname or "org" in fname:
                    lead_company = str(val)[:100]
                elif "title" in fname or "job" in fname:
                    lead_title = str(val)[:100]
                elif "name" in fname:
                    lead_name = str(val)[:100]

            # Filter out Meta Lead Ads Testing Tool leads or dummy data
            if "<test lead:" in lead_name.lower() or "dummy data" in lead_name.lower() or "<test lead:" in lead_phone.lower():
                continue

            # Deduplication check in-memory
            if lead_email in existing_emails:
                existing_emails_for_form.append(lead_email)
                continue
            existing_emails.add(lead_email)

            if dry_run:
                synced_ids.append(f"dry_run:{leadgen_id}:{lead_email}")
                continue

            lead_uid = uuid.uuid4()
            new_lead = Lead(
                id=lead_uid,
                organization_id=target_org_id,
                name=lead_name,
                company=lead_company,
                title=lead_title,
                email=lead_email,
                phone=lead_phone,
                source="Meta Lead Ads",
                status="New",
                score=85,
                industry="Digital Marketing",
                interested_product="Voice AI Inbound",
                campaign_id=assigned_campaign_id,
            )
            leads_to_add.append(new_lead)

            for q, a in form_answers.items():
                if q not in ("full_name", "first_name", "last_name", "email", "phone_number"):
                    signal = LeadSignal(
                        id=uuid.uuid4(),
                        lead_id=lead_uid,
                        signal_type="form_response",
                        signal_value=f"{q}: {a}",
                        score=5,
                    )
                    signals_to_add.append(signal)

            synced_ids.append(str(lead_uid))

        if not dry_run:
            if leads_to_add:
                session.add_all(leads_to_add)
                session.add_all(signals_to_add)
                logger.info(f"[Meta Sync] Committed {len(leads_to_add)} leads for Form {f_id} ({f_name})")
            if existing_emails_for_form:
                await session.execute(
                    update(Lead)
                    .where(
                        Lead.email.in_(existing_emails_for_form),
                        Lead.organization_id == target_org_id,
                        Lead.deleted_at.is_(None),
                    )
                    .values(campaign_id=assigned_campaign_id)
                )
            await session.commit()
            for new_lead in leads_to_add:
                await broadcast_tenant_mutation(
                    target_org_id,
                    "INSERT",
                    "lead",
                    _lead_broadcast_payload(new_lead, target_org_id),
                )

    return {
        "status": "success",
        "forms_scanned": len(target_forms),
        "synced_leads": synced_ids,
        "count": len(synced_ids),
        "total_on_meta": total_leads_seen,
        "organization_id": str(target_org_id),
        "dry_run": dry_run,
    }


async def start_meta_lead_poller(interval_seconds: int = 15):
    """
    Background poller that continuously syncs leads from Meta Graph API
    and auto-provisions new campaigns every interval_seconds.
    """
    from backend.app.data.database import get_session_factory
    enabled = getattr(settings, "META_POLLER_ENABLED", True)
    logger.info(f"[Meta Poller] 🚀 Background poller active (Interval: {interval_seconds}s, Active: {enabled})")

    error_streak = 0
    while True:
        try:
            await asyncio.sleep(interval_seconds)
            if not getattr(settings, "META_POLLER_ENABLED", True):
                continue
            factory = get_session_factory()
            async with factory() as session:
                poller_token = await _resolve_meta_credential(
                    session,
                    "access_token",
                    env_fallback=settings.META_ACCESS_TOKEN,
                    raise_if_revoked=False,
                )
                if not poller_token:
                    continue
                result = await sync_meta_leads(session=session, ctx=None)
                if result.get("count", 0) > 0:
                    logger.info(f"[Meta Poller] 📥 Auto-ingested {result['count']} new lead(s) across {result.get('forms_scanned', 0)} active forms!")
            error_streak = 0
        except asyncio.CancelledError:
            logger.info("[Meta Poller] Background poller stopped.")
            break
        except Exception as e:
            error_streak += 1
            delay = min(60, 5 * error_streak)
            logger.warning(f"[Meta Poller] Auto-sync retry in {delay}s: {e}")
            await asyncio.sleep(delay)
