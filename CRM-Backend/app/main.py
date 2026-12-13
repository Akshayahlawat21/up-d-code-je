import sys
import os
import types
import asyncio
import logging
from contextlib import asynccontextmanager
from typing import AsyncGenerator

# Ensure repo directory is in sys.path and aliased as 'backend'
_repo_dir = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
if _repo_dir not in sys.path:
    sys.path.insert(0, _repo_dir)
if "backend" not in sys.modules:
    _b_mod = types.ModuleType("backend")
    _b_mod.__path__ = [_repo_dir]
    sys.modules["backend"] = _b_mod

def selector_loop_factory(use_subprocess: bool = False):
    return asyncio.SelectorEventLoop

if sys.platform == "win32":
    asyncio.set_event_loop_policy(asyncio.WindowsSelectorEventLoopPolicy())
    try:
        import uvicorn.loops.asyncio
        uvicorn.loops.asyncio.asyncio_loop_factory = selector_loop_factory
    except Exception:
        pass

from fastapi import FastAPI, Request
from fastapi.responses import JSONResponse
from fastapi.middleware.cors import CORSMiddleware
from fastapi.exceptions import RequestValidationError
from starlette.exceptions import HTTPException as StarletteHTTPException

from backend.app.core.config import settings
from backend.app.core.logging import get_logger
from backend.app.data.database import init_db, close_db, get_engine
from backend.app.data.models.base import Base
from backend.app.application.exceptions import ApplicationError
from backend.app.data.exceptions import DataLayerError, RecordNotFoundError, UniqueViolationError, ForeignKeyViolationError

# Import routes
from backend.app.api.routes import health, auth, users, teams, leads, deals, accounts, contacts, tasks, targets, dashboard, agent, campaigns, products, calls, pipelines, calendar, telephony, dakini_calling, dakini_agents, dakini_webhook, sim_caller_webhook, meta_webhook, integrations, pricing, inbox, autonomous_agents, automations
from backend.app.ai import ai_router
from backend.app.analytics import analytics_router

logger = get_logger("backend.main")


@asynccontextmanager
async def lifespan(app: FastAPI) -> AsyncGenerator[None, None]:
    """Startup and shutdown lifecycle."""
    logger.info("=" * 60)
    logger.info(f"Starting Dakini CRM - Layer 3 Application API (Port {settings.PORT})")
    logger.info(f"Environment:       {settings.ENVIRONMENT}")
    logger.info(f"Database dialect:  {'PostgreSQL (Supabase)' if settings.is_postgres else 'SQLite'}")
    logger.info("=" * 60)

    # Initialize Supabase PostgreSQL database connection
    engine = init_db()

    # Dakini status/transcript updates are webhook-driven. No Dakini REST polling worker is started.
    dakini_worker_task = None

    # NOTE: SQLite local mock auto-seeding is commented out per user request.
    # The application connects exclusively to live Supabase PostgreSQL.
    # if settings.is_sqlite:
    #     async with engine.begin() as conn:
    #         await conn.run_sync(Base.metadata.create_all)
    #     logger.info("Auto-created development tables in SQLite database.")
    #     import uuid
    #     from backend.app.data.database import get_session_factory
    #     from backend.app.data.models.organization import Organization
    #     from backend.app.data.models.user import User
    #     session_factory = get_session_factory()
    #     async with session_factory() as session:
    #         async with session.begin():
    #             ...
    #     logger.info("Auto-seeded development organizations and users (owner, manager, salespersons).")

    # Start background auto-poller for Meta Ads leads if explicitly enabled (Webhooks preferred for 0-egress real-time sync)
    polling_task = None
    if settings.META_ACCESS_TOKEN and settings.META_POLLER_ENABLED:
        from backend.app.api.routes.meta_webhook import start_meta_lead_poller
        polling_task = asyncio.create_task(start_meta_lead_poller(interval_seconds=300))

    yield

    if polling_task:
        polling_task.cancel()

    logger.info("Shutting down Dakini CRM - Layer 3 Application API.")
    if dakini_worker_task is not None:
        dakini_worker_task.cancel()
        await asyncio.gather(dakini_worker_task, return_exceptions=True)
    await close_db()


app = FastAPI(
    title="Dakini CRM — Layer 3 Application API",
    description="Application Layer (Layer 3) providing multi-tenant CRM business services, permission governance, and Data Layer (Layer 6) integration.",
    version=settings.SERVICE_VERSION,
    lifespan=lifespan,
    docs_url="/docs",
    redoc_url="/redoc",
    openapi_url="/openapi.json",
)

# --------------------------------------------------------------------------
# Global Exception Handlers (Normalized Gateway E8 Schema)
# --------------------------------------------------------------------------

@app.exception_handler(ApplicationError)
async def application_error_handler(request: Request, exc: ApplicationError):
    cid = getattr(request.state, "correlation_id", "req_unknown")
    return JSONResponse(
        status_code=exc.status_code,
        content={
            "error": {
                "code": exc.code,
                "message": exc.message,
                "correlation_id": cid,
                "details": exc.details,
            }
        },
    )


@app.exception_handler(RecordNotFoundError)
async def not_found_handler(request: Request, exc: RecordNotFoundError):
    cid = getattr(request.state, "correlation_id", "req_unknown")
    return JSONResponse(
        status_code=404,
        content={
            "error": {
                "code": "NOT_FOUND",
                "message": exc.message,
                "correlation_id": cid,
            }
        },
    )


@app.exception_handler(UniqueViolationError)
async def unique_error_handler(request: Request, exc: UniqueViolationError):
    cid = getattr(request.state, "correlation_id", "req_unknown")
    return JSONResponse(
        status_code=409,
        content={
            "error": {
                "code": "CONFLICT",
                "message": exc.message,
                "correlation_id": cid,
            }
        },
    )


@app.exception_handler(ForeignKeyViolationError)
async def fk_error_handler(request: Request, exc: ForeignKeyViolationError):
    cid = getattr(request.state, "correlation_id", "req_unknown")
    return JSONResponse(
        status_code=400,
        content={
            "error": {
                "code": "FOREIGN_KEY_VIOLATION",
                "message": exc.message,
                "correlation_id": cid,
            }
        },
    )


@app.exception_handler(DataLayerError)
async def data_layer_error_handler(request: Request, exc: DataLayerError):
    cid = getattr(request.state, "correlation_id", "req_unknown")
    return JSONResponse(
        status_code=500,
        content={
            "error": {
                "code": "DATABASE_ERROR",
                "message": exc.message,
                "correlation_id": cid,
            }
        },
    )


@app.exception_handler(StarletteHTTPException)
async def http_exception_handler(request: Request, exc: StarletteHTTPException):
    cid = getattr(request.state, "correlation_id", "req_unknown")
    code_map = {
        400: "BAD_REQUEST",
        401: "UNAUTHORIZED",
        403: "FORBIDDEN",
        404: "NOT_FOUND",
        405: "METHOD_NOT_ALLOWED",
        409: "CONFLICT",
        500: "INTERNAL_SERVER_ERROR",
    }
    return JSONResponse(
        status_code=exc.status_code,
        content={
            "error": {
                "code": code_map.get(exc.status_code, f"HTTP_{exc.status_code}"),
                "message": str(exc.detail),
                "correlation_id": cid,
            }
        },
    )


@app.exception_handler(RequestValidationError)
async def validation_exception_handler(request: Request, exc: RequestValidationError):
    cid = getattr(request.state, "correlation_id", "req_unknown")
    return JSONResponse(
        status_code=400,
        content={
            "error": {
                "code": "VALIDATION_ERROR",
                "message": "Input validation error",
                "correlation_id": cid,
                "details": exc.errors(),
            }
        },
    )


@app.exception_handler(Exception)
async def catchall_exception_handler(request: Request, exc: Exception):
    cid = getattr(request.state, "correlation_id", "req_unknown")
    logger.error(f"Unhandled error: {exc}", exc_info=True, extra={"correlation_id": cid})
    return JSONResponse(
        status_code=500,
        content={
            "error": {
                "code": "INTERNAL_SERVER_ERROR",
                "message": "An unexpected server error occurred",
                "correlation_id": cid,
            }
        },
    )

# --------------------------------------------------------------------------
# Middleware Chain
# --------------------------------------------------------------------------

@app.middleware("http")
async def correlation_id_middleware(request: Request, call_next):
    import uuid
    cid = (
        request.headers.get("X-Correlation-ID")
        or request.headers.get("X-Request-ID")
        or f"req_{uuid.uuid4().hex}"
    )
    request.state.correlation_id = cid
    response = await call_next(request)
    response.headers["X-Correlation-ID"] = cid
    return response


app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.CORS_ALLOWED_ORIGINS,
    allow_credentials=True,
    allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allow_headers=["*"],
)

# --------------------------------------------------------------------------
# Routers
# --------------------------------------------------------------------------

app.include_router(health.router)
app.include_router(auth.router)
app.include_router(users.router)
app.include_router(teams.router)
app.include_router(leads.router)
app.include_router(deals.router)
app.include_router(accounts.router)
app.include_router(contacts.router)
app.include_router(tasks.router)
app.include_router(targets.router)
app.include_router(dashboard.router)
app.include_router(agent.router)
app.include_router(campaigns.router)
app.include_router(products.router)
app.include_router(calls.router)
app.include_router(pipelines.router)
app.include_router(calendar.router)
app.include_router(telephony.router)
app.include_router(dakini_calling.router)
app.include_router(dakini_agents.router)
app.include_router(dakini_webhook.router)
app.include_router(sim_caller_webhook.router)
app.include_router(meta_webhook.router)
app.include_router(integrations.router)
app.include_router(ai_router)
app.include_router(analytics_router)
app.include_router(pricing.router)
app.include_router(inbox.router)
app.include_router(autonomous_agents.router)
app.include_router(automations.router)

if __name__ == "__main__":
    import uvicorn
    uvicorn.run("backend.app.main:app", host=settings.HOST, port=settings.PORT, reload=True)
