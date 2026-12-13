-- Dakini webhook-only call lifecycle additions.
-- Run once in Supabase SQL Editor before deploying the matching backend.
BEGIN;

ALTER TABLE public.dakini_calls
    ADD COLUMN IF NOT EXISTS dakini_run_id VARCHAR(120),
    ADD COLUMN IF NOT EXISTS dakini_batch_id VARCHAR(120),
    ADD COLUMN IF NOT EXISTS from_telephony_number VARCHAR(24),
    ADD COLUMN IF NOT EXISTS lead_quality VARCHAR(50),
    ADD COLUMN IF NOT EXISTS lead_quality_score NUMERIC(5,2),
    ADD COLUMN IF NOT EXISTS total_cost NUMERIC(12,4),
    ADD COLUMN IF NOT EXISTS call_direction VARCHAR(20),
    ADD COLUMN IF NOT EXISTS webhook_received_at TIMESTAMPTZ;

CREATE INDEX IF NOT EXISTS idx_dakini_calls_org_run
    ON public.dakini_calls (organization_id, dakini_run_id);
CREATE INDEX IF NOT EXISTS idx_dakini_calls_agent_phone_pending
    ON public.dakini_calls (agent_id, phone_number, webhook_received_at, status);

CREATE TABLE IF NOT EXISTS public.dakini_webhook_events (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id UUID NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
    dakini_call_id VARCHAR(120),
    dakini_run_id VARCHAR(120),
    event_key VARCHAR(255) NOT NULL,
    event_type VARCHAR(100),
    payload JSONB NOT NULL,
    processing_status VARCHAR(30) NOT NULL DEFAULT 'pending',
    retry_count INTEGER NOT NULL DEFAULT 0,
    error_message TEXT,
    received_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    processed_at TIMESTAMPTZ,
    CONSTRAINT uq_dakini_webhook_events_org_event UNIQUE (organization_id, event_key)
);

-- Earlier draft migrations used UNIQUE(event_key) globally. Replace that
-- stricter constraint with the intended tenant-scoped unique key, if present.
DO $$
DECLARE constraint_name TEXT;
BEGIN
    FOR constraint_name IN
        SELECT conname
        FROM pg_constraint
        WHERE conrelid = 'public.dakini_webhook_events'::regclass
          AND contype = 'u'
          AND pg_get_constraintdef(oid) = 'UNIQUE (event_key)'
    LOOP
        EXECUTE format('ALTER TABLE public.dakini_webhook_events DROP CONSTRAINT %I', constraint_name);
    END LOOP;

    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conrelid = 'public.dakini_webhook_events'::regclass
          AND conname = 'uq_dakini_webhook_events_org_event'
    ) THEN
        ALTER TABLE public.dakini_webhook_events
            ADD CONSTRAINT uq_dakini_webhook_events_org_event UNIQUE (organization_id, event_key);
    END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_dakini_webhook_events_org_call
    ON public.dakini_webhook_events (organization_id, dakini_call_id);
CREATE INDEX IF NOT EXISTS idx_dakini_webhook_events_org_run
    ON public.dakini_webhook_events (organization_id, dakini_run_id);

-- Raw webhook payloads are backend-only; no anon/authenticated table access.
ALTER TABLE public.dakini_webhook_events ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.dakini_webhook_events FROM anon, authenticated;
GRANT ALL ON TABLE public.dakini_webhook_events TO service_role;

COMMIT;
