import os
from typing import List, Optional
from pydantic import Field
from pydantic_settings import BaseSettings, SettingsConfigDict


class AppSettings(BaseSettings):
    """
    Centralized configuration management for Layer 3 Application Backend.
    Reads environment variables from .env file or system environment.
    """
    model_config = SettingsConfigDict(
        env_file=(
            ".env",
            "backend/.env",
            "CRM-Backend/.env",
            os.path.join(os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__)))), ".env"),
        ),
        env_file_encoding="utf-8",
        case_sensitive=True,
        extra="ignore"
    )

    AI_SERVICE_URL: str = "http://127.0.0.1:8000"
    AI_INTERNAL_API_KEY: str = ""

    # Gemini & AI Engine
    GEMINI_API_KEY: str = ""
    GEMINI_BASE_URL: str = "https://generativelanguage.googleapis.com/v1beta/openai"
    GEMINI_MODEL: str = "gemini-2.5-flash"
    GEMINI_FALLBACK_MODELS: str = "gemini-1.5-flash,gemini-2.0-flash"
    GEMINI_TIMEOUT_SECONDS: float = 35.0

    # Analytics Engine
    ALLOW_EMPTY_TENANT: bool = False
    WON_VALUES: str = "won,closed_won,closed-won"
    LOST_VALUES: str = "lost,closed_lost,closed-lost"
    TENANT_SLUG_MAP_JSON: str = "{}"

    # Runtime
    ENVIRONMENT: str = "development"
    DEBUG: bool = False
    HOST: str = "0.0.0.0"
    PORT: int = 8000
    SERVICE_NAME: str = "dakini-layer3-app"
    SERVICE_VERSION: str = "1.0.0"

    # Database Configuration (Supabase PostgreSQL / Local PostgreSQL / SQLite test)
    DATABASE_URL: str = Field(
        default="sqlite+aiosqlite:///./crm_dev.db",
        description="SQLAlchemy connection URI (PostgreSQL psycopg or SQLite aiosqlite)"
    )
    SYNC_DATABASE_URL: Optional[str] = None

    # Connection Pool Management (Optimized for Supabase Session Pooler limit 15)
    DB_POOL_SIZE: int = 4
    DB_MAX_OVERFLOW: int = 0
    DB_POOL_TIMEOUT: int = 20
    DB_POOL_RECYCLE: int = 1800
    DB_STATEMENT_TIMEOUT_MS: int = 15000
    DB_ENABLE_RLS: bool = True

    # Supabase (Optional for direct storage / Auth)
    SUPABASE_URL: Optional[str] = None
    SUPABASE_ANON_KEY: Optional[str] = None
    SUPABASE_SERVICE_ROLE_KEY: Optional[str] = None

    # Security & Gateway Trust
    JWT_SECRET: str = "dakini-crm-dev-super-secret-key-change-in-production-123456789"
    JWT_ALGORITHM: str = "HS256"
    REQUIRE_TRUSTED_GATEWAY_HEADERS: bool = False

    # CORS
    CORS_ALLOWED_ORIGINS: List[str] = [
        "http://localhost:3000",
        "http://127.0.0.1:3000",
        "http://localhost:8080",
        "http://127.0.0.1:8080",
        "http://10.184.31.108:3000",
        "https://dakini-layer2-gateway-1045096821644.asia-southeast1.run.app",
        "https://dakini-agentic-crm.web.app",
        "https://dakini-agentic-crm.firebaseapp.com",
    ]

    # Layer 9 Analytics integration
    ANALYTICS_SERVICE_URL: str = "http://localhost:8090"
    ANALYTICS_TIMEOUT_SECONDS: int = 5

    # Dakini Telephony & AI Backend Integration
    TELEPHONY_BASE_URL: str = "http://16.178.70.165:8080"
    TELEPHONY_FROM_NUMBER: str = "+918064264223"
    TELEPHONY_OUTBOUND_MODE: str = "HUMAN_ONLY"
    LIVEKIT_SIGNALING_URL: str = "wss://telephony-z5x8uya8.livekit.cloud"
    TELEPHONY_TIMEOUT_SECONDS: float = 15.0
    CRM_WEBHOOK_URL: Optional[str] = None

    # Meta Ads Integration
    META_APP_ID: Optional[str] = None
    META_APP_SECRET: Optional[str] = None
    META_VERIFY_TOKEN: str = "dakini_test_token_2026"
    META_ACCESS_TOKEN: Optional[str] = None
    META_REDIRECT_URI: Optional[str] = None
    META_GRAPH_API_VERSION: str = "v21.0"
    META_PAGE_ID: str = "576519452217111"
    META_POLLER_ENABLED: bool = False

    # Dakini AI Calling API (separate from the existing LiveKit/softphone dialer)
    # Dakini integration uses only its generated per-agent inbound webhook URL.
    DAKINI_INBOUND_WEBHOOK_URL: str = ""
    DAKINI_AGENT_ID: str = ""
    DAKINI_TELEPHONY_NUMBER: str = ""
    # Public Layer 2 URL used to construct the per-agent post-call callback URL.
    CRM_PUBLIC_WEBHOOK_URL: str = ""  # e.g. https://<public-gateway>/v1/webhooks/dakini
    DAKINI_AGENT_ENCRYPTION_KEY: str = ""  # stable random value used to encrypt inbound webhook URLs at rest
    CREDENTIALS_ENCRYPTION_KEY: str = ""  # dedicated master key for centralized Supabase credentials
    ALLOW_LEGACY_JWT_SECRET_DECRYPT: bool = False  # enable ONLY during Dakini legacy re-encryption migration
    DAKINI_WEBHOOK_TIMEOUT_SECONDS: float = 8.0
    DAKINI_AUTO_CALL_ON_LEAD_CREATE: bool = True
    # An initiated row with no persisted provider acknowledgement is recoverable
    # after this timeout. Accepted calls are never auto-expired.
    DAKINI_INITIATED_TIMEOUT_MINUTES: int = 15
    # Shared secret used by both Layer 2 ingress and this Layer 3 receiver.
    DAKINI_WEBHOOK_SECRET: str = ""
    DAKINI_WEBHOOK_SECRET_HEADER: str = "X-Dakini-Webhook-Secret"
    # Dakini SIM Caller APK webhook secret (separate from AI Voice Agent webhook).
    SIM_CALLER_WEBHOOK_TOKEN: str = ""
    SIM_CALLER_WEBHOOK_SECRET: str = ""
    SIM_CALLER_WEBHOOK_SECRET_HEADER: str = "X-Sim-Caller-Webhook-Secret"
    DAKINI_CALL_LOG_SYNC_ENABLED: bool = False
    DAKINI_BACKGROUND_WORKER_ENABLED: bool = False

    @property
    def is_production(self) -> bool:
        return self.ENVIRONMENT.lower() in ("production", "prod", "staging")

    @property
    def gemini_model_chain(self) -> list[str]:
        chain = [self.GEMINI_MODEL.strip()] if self.GEMINI_MODEL else []
        if self.GEMINI_FALLBACK_MODELS:
            for m in self.GEMINI_FALLBACK_MODELS.split(","):
                m_clean = m.strip()
                if m_clean and m_clean not in chain:
                    chain.append(m_clean)
        return chain or ["gemini-2.5-flash"]

    @property
    def is_sqlite(self) -> bool:
        return "sqlite" in self.DATABASE_URL.lower()

    @property
    def is_postgres(self) -> bool:
        return "postgres" in self.DATABASE_URL.lower()


settings = AppSettings()
