-- Inspect old Dakini calls that may still be preventing a repeat call.
-- This query is read-only. Do not mass-update webhook_accepted rows.
SELECT
    dc.id AS call_record_id,
    dc.lead_id,
    l.name AS lead_name,
    dc.phone_number,
    dc.agent_id,
    dc.status,
    dc.dakini_call_id,
    dc.dakini_run_id,
    dc.dakini_batch_id,
    dc.created_at,
    dc.updated_at,
    dc.webhook_received_at,
    dc.error_message,
    dc.raw_response->'delivery'->>'accepted' AS provider_accepted,
    dc.raw_response->'delivery'->'outbound_dispatch'->>'dispatched' AS provider_dispatched
FROM public.dakini_calls AS dc
LEFT JOIN public.leads AS l ON l.id = dc.lead_id
WHERE dc.webhook_received_at IS NULL
  AND lower(coalesce(dc.status, '')) IN (
      'initiated', 'webhook_accepted', 'accepted', 'awaiting_provider',
      'queued', 'pending', 'scheduled'
  )
ORDER BY dc.created_at ASC;

-- SAFETY RULE:
-- A stale `initiated` row without a persisted provider acknowledgement is
-- automatically marked failed on the next call attempt after
-- DAKINI_INITIATED_TIMEOUT_MINUTES (default 15). The callback remains eligible
-- for phone-only correlation for 24 hours; ambiguity returns HTTP 409.
-- `webhook_accepted` means Dakini acknowledged the trigger. Do not release that
-- phone lock until the provider dashboard confirms the call is terminal and
-- you have verified callback delivery/recovery. A late phone-only callback
-- cannot be safely attributed after another call to the same phone is started.
