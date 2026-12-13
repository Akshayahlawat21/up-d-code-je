"""
Supabase Realtime Broadcast publisher for server-side events (webhooks & workers).

Sends lightweight tenant-scoped broadcast messages over HTTPS using
SUPABASE_SERVICE_ROLE_KEY so frontend clients receive live UI updates without
exposing database tables to anon/authenticated PostgREST queries.
"""

import logging
import time
from typing import Any
import httpx

from backend.app.core.config import settings

logger = logging.getLogger("backend.realtime")


async def broadcast_tenant_batch(messages: list[dict[str, Any]]) -> bool:
    """Publish one or more tenant_mutation broadcast messages to Supabase Realtime."""
    if not messages:
        return False
    supabase_url = (settings.SUPABASE_URL or "").strip().rstrip("/")
    service_key = (settings.SUPABASE_SERVICE_ROLE_KEY or "").strip()
    if not supabase_url or not service_key:
        return False

    endpoint = f"{supabase_url}/realtime/v1/api/broadcast"
    headers = {
        "apikey": service_key,
        "Authorization": f"Bearer {service_key}",
        "Content-Type": "application/json",
    }

    try:
        async with httpx.AsyncClient(timeout=3.0) as client:
            resp = await client.post(endpoint, headers=headers, json={"messages": messages})
            if resp.status_code >= 400:
                logger.warning(
                    "Supabase Realtime broadcast returned HTTP %s: %s",
                    resp.status_code,
                    resp.text[:200],
                )
                return False
        return True
    except Exception as exc:
        logger.warning("Supabase Realtime broadcast skipped: %s", exc)
        return False


def build_tenant_mutation_message(
    organization_id: Any,
    event_type: str,
    entity_type: str,
    data: dict[str, Any],
) -> dict[str, Any]:
    """Build a tenant_mutation broadcast payload for Supabase Realtime."""
    tenant_id = str(organization_id)
    return {
        "topic": f"tenant_{tenant_id}",
        "event": "tenant_mutation",
        "payload": {
            "tenantId": tenant_id,
            "eventType": event_type,
            "entityType": entity_type,
            "data": data,
            "timestamp": int(time.time() * 1000),
        },
    }


async def broadcast_tenant_mutation(
    organization_id: Any,
    event_type: str,
    entity_type: str,
    data: dict[str, Any],
) -> bool:
    """Publish a single tenant_mutation event to the tenant's Realtime Broadcast channel."""
    if not organization_id:
        return False
    message = build_tenant_mutation_message(organization_id, event_type, entity_type, data)
    return await broadcast_tenant_batch([message])
