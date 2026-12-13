"""Tenant and Organization resolution for Analytics reporting."""
from __future__ import annotations

import json
import time
from fastapi import HTTPException
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncConnection

from backend.app.core.config import settings

_ORG_CACHE: dict[str, tuple[str, float]] = {}
_ORG_CACHE_TTL = 300.0  # 5 minutes


def clear_org_cache() -> None:
    _ORG_CACHE.clear()


def get_tenant_slug_map() -> dict[str, str]:
    try:
        data = json.loads(getattr(settings, "TENANT_SLUG_MAP_JSON", "{}"))
        return data if isinstance(data, dict) else {}
    except Exception:
        return {}


async def resolve_organization_id(
    conn: AsyncConnection,
    tenant_id: str | None,
) -> str:
    slug_map = get_tenant_slug_map()
    if tenant_id:
        tenant_id = slug_map.get(tenant_id, tenant_id)

    if tenant_id and tenant_id in _ORG_CACHE:
        cached_id, timestamp = _ORG_CACHE[tenant_id]
        if time.time() - timestamp < _ORG_CACHE_TTL:
            return cached_id

    result = await conn.execute(
        text("""
            SELECT id::text
            FROM public.organizations
            WHERE (
                CAST(:tenant_id AS TEXT) IS NOT NULL
                AND slug = CAST(:tenant_id AS TEXT)
            )
            OR id::text = CAST(:tenant_id AS TEXT)
            OR slug = CAST(:tenant_id AS TEXT)
            LIMIT 1
        """),
        {"tenant_id": tenant_id},
    )

    org_id = result.scalar_one_or_none()

    if org_id is None:
        raise HTTPException(
            status_code=404,
            detail="Organization not found for tenant",
        )

    if tenant_id:
        _ORG_CACHE[tenant_id] = (org_id, time.time())

    return org_id

