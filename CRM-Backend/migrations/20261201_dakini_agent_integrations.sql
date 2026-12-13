-- Per-user Dakini Call Agents: unbounded rows, each with its own trigger URL and callback token.
CREATE TABLE IF NOT EXISTS public.dakini_agent_integrations (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
    user_id uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
    created_by uuid NULL REFERENCES public.users(id) ON DELETE SET NULL,
    name varchar(100) NOT NULL,
    provider_agent_id varchar(160) NOT NULL,
    telephony_number varchar(24) NOT NULL,
    inbound_webhook_url_encrypted text NOT NULL,
    callback_token_hash varchar(64) NOT NULL,
    min_lead_score integer NULL CHECK (min_lead_score IS NULL OR (min_lead_score >= 0 AND min_lead_score <= 1000)),
    max_lead_score integer NULL CHECK (max_lead_score IS NULL OR (max_lead_score >= 0 AND max_lead_score <= 1000)),
    is_default boolean NOT NULL DEFAULT false,
    is_active boolean NOT NULL DEFAULT true,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT uq_dakini_agent_user_name UNIQUE (organization_id, user_id, name),
    CONSTRAINT uq_dakini_agent_user_provider_id UNIQUE (organization_id, user_id, provider_agent_id),
    CONSTRAINT ck_dakini_agent_score_range CHECK (min_lead_score IS NULL OR max_lead_score IS NULL OR min_lead_score <= max_lead_score)
);
CREATE INDEX IF NOT EXISTS ix_dakini_agent_org_user_active ON public.dakini_agent_integrations(organization_id, user_id, is_active);
CREATE UNIQUE INDEX IF NOT EXISTS ix_dakini_agent_callback_hash ON public.dakini_agent_integrations(callback_token_hash);
CREATE UNIQUE INDEX IF NOT EXISTS uq_dakini_agent_one_active_default_per_user ON public.dakini_agent_integrations(organization_id, user_id) WHERE is_default = true AND is_active = true;

ALTER TABLE public.dakini_calls
    ADD COLUMN IF NOT EXISTS agent_integration_id uuid NULL REFERENCES public.dakini_agent_integrations(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS ix_dakini_calls_agent_integration ON public.dakini_calls(agent_integration_id);

ALTER TABLE public.dakini_agent_integrations ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS dakini_agents_tenant_isolation ON public.dakini_agent_integrations;
CREATE POLICY dakini_agents_tenant_isolation ON public.dakini_agent_integrations
    USING (organization_id::text = COALESCE(auth.jwt() ->> 'tenant_id', auth.jwt() ->> 'organization_id', '')
       AND user_id::text = COALESCE(auth.jwt() ->> 'user_id', auth.jwt() ->> 'sub', ''))
    WITH CHECK (organization_id::text = COALESCE(auth.jwt() ->> 'tenant_id', auth.jwt() ->> 'organization_id', '')
       AND user_id::text = COALESCE(auth.jwt() ->> 'user_id', auth.jwt() ->> 'sub', ''));
