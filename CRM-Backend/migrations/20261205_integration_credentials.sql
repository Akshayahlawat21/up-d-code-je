-- Centralized encrypted third-party integration credentials store (Phase 1)
-- Supports global (organization_id IS NULL) and tenant-scoped credentials.
-- Decryption occurs exclusively inside CRM-Backend; RLS blocks direct client API access.

CREATE TABLE IF NOT EXISTS public.integration_credentials (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id uuid NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
    provider varchar(60) NOT NULL,
    credential_key varchar(100) NOT NULL,
    encrypted_value text NOT NULL,
    key_version integer NOT NULL DEFAULT 1,
    is_active boolean NOT NULL DEFAULT true,
    revoked_at timestamptz NULL,
    created_by uuid NULL REFERENCES public.users(id) ON DELETE SET NULL,
    updated_by uuid NULL REFERENCES public.users(id) ON DELETE SET NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_integration_credentials_global_key
    ON public.integration_credentials (provider, credential_key)
    WHERE organization_id IS NULL;

CREATE UNIQUE INDEX IF NOT EXISTS uq_integration_credentials_org_key
    ON public.integration_credentials (organization_id, provider, credential_key)
    WHERE organization_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS ix_integration_credentials_lookup
    ON public.integration_credentials (provider, credential_key, organization_id, is_active);

ALTER TABLE public.integration_credentials ENABLE ROW LEVEL SECURITY;

-- Track explicit encryption state on existing Meta page tokens without prefix heuristics.
ALTER TABLE public.meta_integrations
    ADD COLUMN IF NOT EXISTS token_encrypted boolean NOT NULL DEFAULT false;
