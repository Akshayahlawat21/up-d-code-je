-- Explicit external-organisation-to-CRM-tenant integration mapping (e.g. SIM Caller -> CRM).
-- Customers using external tools independently need no row here; CRM customers connect explicitly.
-- Webhooks never auto-create rows; revoked/paused mappings fail closed.

CREATE TABLE IF NOT EXISTS public.organisation_integrations (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
    provider varchar(60) NOT NULL,
    external_organisation_id varchar(120) NOT NULL,
    external_organisation_name varchar(200) NULL,
    auth_token_hash varchar(64) NULL,
    status varchar(30) NOT NULL DEFAULT 'active',
    is_active boolean NOT NULL DEFAULT true,
    revoked_at timestamptz NULL,
    last_event_at timestamptz NULL,
    created_by uuid NULL REFERENCES public.users(id) ON DELETE SET NULL,
    updated_by uuid NULL REFERENCES public.users(id) ON DELETE SET NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT ck_organisation_integrations_status
        CHECK (status IN ('active', 'paused', 'revoked'))
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_org_integrations_provider_external_id
    ON public.organisation_integrations (provider, external_organisation_id);

CREATE INDEX IF NOT EXISTS ix_org_integrations_org_provider
    ON public.organisation_integrations (organization_id, provider, is_active);

CREATE UNIQUE INDEX IF NOT EXISTS uq_org_integrations_token_hash
    ON public.organisation_integrations (provider, auth_token_hash)
    WHERE auth_token_hash IS NOT NULL;

ALTER TABLE public.organisation_integrations ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS organisation_integrations_tenant_isolation ON public.organisation_integrations;
CREATE POLICY organisation_integrations_tenant_isolation ON public.organisation_integrations
    USING (organization_id::text = COALESCE(auth.jwt() ->> 'tenant_id', auth.jwt() ->> 'organization_id', ''))
    WITH CHECK (organization_id::text = COALESCE(auth.jwt() ->> 'tenant_id', auth.jwt() ->> 'organization_id', ''));
