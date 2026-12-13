import base64
import binascii
import hmac
import logging
import time
from typing import Any

import httpx
from fastapi import APIRouter, Request, HTTPException
from fastapi.responses import Response

from api.config import settings
from api.middleware.rate_limiter import apply_rate_limit

logger = logging.getLogger("api.webhooks")
router = APIRouter(prefix="/v1/webhooks", tags=["Inbound Webhooks"])


async def _forward_webhook(
    *,
    source_label: str,
    target_path: str,
    body: bytes,
    forward_headers: dict[str, str],
    correlation_id: str,
    error_detail: str,
) -> Response:
    """Forward verified webhook payloads to the upstream Layer 3 backend."""
    target_url = settings.UPSTREAM_API_URL.rstrip("/") + target_path
    started = time.perf_counter()
    try:
        async with httpx.AsyncClient(timeout=max(float(settings.UPSTREAM_TIMEOUT_SECONDS), 20.0)) as client:
            upstream = await client.post(target_url, content=body, headers=forward_headers)
        elapsed_ms = round((time.perf_counter() - started) * 1000)
        logger.info(
            "%s callback forwarded; correlation_id=%s upstream_status=%s elapsed_ms=%s bytes=%s",
            source_label, correlation_id, upstream.status_code, elapsed_ms, len(body),
        )
        return Response(
            content=upstream.content,
            status_code=upstream.status_code,
            headers={"X-Correlation-ID": correlation_id},
            media_type=upstream.headers.get("content-type"),
        )
    except httpx.HTTPError as exc:
        elapsed_ms = round((time.perf_counter() - started) * 1000)
        logger.warning(
            "%s callback upstream delivery failed; correlation_id=%s elapsed_ms=%s error=%s",
            source_label, correlation_id, elapsed_ms, exc.__class__.__name__,
        )
        raise HTTPException(status_code=502, detail=error_detail) from exc


def _extract_sim_caller_credentials(request: Request) -> list[str]:
    """Extract candidate secrets from Bearer, X-API-Key, or Basic auth headers."""
    candidates: list[str] = []
    api_key = (request.headers.get("X-API-Key") or "").strip()
    if api_key:
        candidates.append(api_key)

    authorization = (request.headers.get("authorization") or "").strip()
    lower_auth = authorization.lower()
    if lower_auth.startswith("bearer "):
        token = authorization[7:].strip()
        if token:
            candidates.append(token)
    elif lower_auth.startswith("basic "):
        encoded = authorization[6:].strip()
        if encoded:
            try:
                decoded = base64.b64decode(encoded, validate=True).decode("utf-8")
                if decoded:
                    candidates.append(decoded)
                    if ":" in decoded:
                        _, password = decoded.split(":", 1)
                        if password:
                            candidates.append(password)
            except (binascii.Error, UnicodeDecodeError):
                pass
    return candidates


async def _handle_sim_caller_webhook(
    request: Request,
    body: bytes,
    correlation_id: str,
) -> Response:
    """Authenticate gateway hop and forward APK credentials statelessly to CRM-Backend."""
    expected_token = (settings.SIM_CALLER_WEBHOOK_TOKEN or "").strip()
    internal_secret = (settings.SIM_CALLER_WEBHOOK_SECRET or "").strip()
    header_name = (settings.SIM_CALLER_WEBHOOK_SECRET_HEADER or "X-Sim-Caller-Webhook-Secret").strip()

    if not internal_secret:
        logger.error("SIM Caller webhook rejected because the internal gateway secret is not configured")
        raise HTTPException(status_code=503, detail="SIM Caller webhook integration is not configured")
    if expected_token and hmac.compare_digest(expected_token, internal_secret):
        logger.error("SIM Caller external token and internal secret must be different")
        raise HTTPException(status_code=503, detail="SIM Caller webhook credentials are not safely separated")

    candidates = _extract_sim_caller_credentials(request)
    if not candidates or any(hmac.compare_digest(candidate, internal_secret) for candidate in candidates):
        logger.warning("SIM Caller webhook authentication failed correlation_id=%s", correlation_id)
        raise HTTPException(status_code=401, detail="Invalid SIM Caller webhook credentials")

    if expected_token and not any(hmac.compare_digest(candidate, expected_token) for candidate in candidates):
        logger.warning("SIM Caller webhook token rejected at gateway ingress correlation_id=%s", correlation_id)
        raise HTTPException(status_code=401, detail="Invalid SIM Caller webhook credentials")

    forward_headers = {
        "Content-Type": request.headers.get("content-type", "application/json"),
        "X-Correlation-ID": correlation_id,
        header_name: internal_secret,
        "X-Sim-Caller-Webhook-Token": candidates[-1],
    }
    if len(candidates) > 1:
        forward_headers["X-Sim-Caller-Webhook-Token-Alt"] = candidates[0]
    for passthrough_header in ("X-Dakini-Event", "X-Dakini-Idempotency-Key"):
        value = request.headers.get(passthrough_header)
        if value:
            forward_headers[passthrough_header] = value

    return await _forward_webhook(
        source_label="SIM Caller",
        target_path="/v1/sim-caller/webhook",
        body=body,
        forward_headers=forward_headers,
        correlation_id=correlation_id,
        error_detail="Could not deliver SIM Caller webhook to CRM application API",
    )


@router.post("/{source}", summary="Receive and forward external webhooks", response_model=None)
async def handle_inbound_webhook(
    source: str,
    request: Request,
) -> Any:
    """
    External webhook ingress. Dakini and SIM Caller are verified and forwarded with
    private Layer 2 -> Layer 3 secrets. Other sources retain legacy acknowledgement.
    """
    await apply_rate_limit(request)
    correlation_id = getattr(request.state, "correlation_id", "req_unknown")
    body = await request.body()

    normalized_source = source.lower()
    if normalized_source == "sim-caller":
        return await _handle_sim_caller_webhook(request, body, correlation_id)

    if normalized_source != "dakini":
        return {
            "status": "accepted",
            "source": source,
            "bytes_received": len(body),
            "correlation_id": correlation_id,
            "message": "Webhook received; this source has no configured downstream handler.",
        }

    expected_token = (settings.DAKINI_WEBHOOK_URL_TOKEN or "").strip()
    internal_secret = (settings.DAKINI_WEBHOOK_SECRET or "").strip()
    header_name = (settings.DAKINI_WEBHOOK_SECRET_HEADER or "X-Dakini-Webhook-Secret").strip()
    if not internal_secret:
        logger.error("Dakini webhook rejected because the internal gateway secret is not configured")
        raise HTTPException(status_code=503, detail="Dakini webhook integration is not configured")
    if expected_token and hmac.compare_digest(expected_token, internal_secret):
        logger.error("Dakini webhook URL token and internal secret must be different")
        raise HTTPException(status_code=503, detail="Dakini webhook credentials are not safely separated")

    # Legacy deployment-wide URL token remains supported. New agent records use
    # independent, random callback tokens that are verified by Layer 3 against
    # the tenant-owned dakini_agent_integrations table.
    supplied_token = request.query_params.get("token", "")
    if not supplied_token:
        supplied_token = request.headers.get("X-Dakini-Webhook-Token", "")
    if not supplied_token:
        authorization = request.headers.get("authorization", "")
        if authorization.lower().startswith("bearer "):
            supplied_token = authorization[7:].strip()
    if not supplied_token:
        logger.warning("Dakini callback authentication failed correlation_id=%s", correlation_id)
        raise HTTPException(status_code=401, detail="Invalid Dakini webhook credentials")

    is_legacy_token = bool(expected_token) and hmac.compare_digest(supplied_token, expected_token)
    if not is_legacy_token and (len(supplied_token) < 32 or hmac.compare_digest(supplied_token, internal_secret)):
        logger.warning("Dakini per-agent callback token rejected at ingress correlation_id=%s", correlation_id)
        raise HTTPException(status_code=401, detail="Invalid Dakini webhook credentials")

    forward_headers = {
        "Content-Type": request.headers.get("content-type", "application/json"),
        "X-Correlation-ID": correlation_id,
        header_name: internal_secret,
    }
    if not is_legacy_token:
        # The public URL token is not put into logs or a URL on the internal hop.
        forward_headers["X-Dakini-Webhook-Token"] = supplied_token

    return await _forward_webhook(
        source_label="Dakini",
        target_path="/v1/dakini-calling/webhook",
        body=body,
        forward_headers=forward_headers,
        correlation_id=correlation_id,
        error_detail="Could not deliver Dakini webhook to CRM application API",
    )
