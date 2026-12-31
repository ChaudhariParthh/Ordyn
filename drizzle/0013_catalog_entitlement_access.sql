-- Extend the existing public projection without granting base-table access.
CREATE OR REPLACE VIEW published_prices WITH (security_barrier=true) AS
  SELECT v.plan_code,p.region,p.currency_code,p.currency_exponent,p.amount_minor,p.period,
    v.active_seat_limit,v.active_project_limit,v.storage_bytes_limit,v.monthly_ai_limit,
    v.id AS plan_version_id,p.id AS price_id,p.price_revision,p.effective_from
  FROM plan_prices p JOIN plan_versions v ON v.id=p.plan_version_id
  WHERE v.available_from<=statement_timestamp() AND (v.retired_at IS NULL OR v.retired_at>statement_timestamp())
    AND p.effective_from<=statement_timestamp() AND (p.effective_until IS NULL OR p.effective_until>statement_timestamp());

-- Only the current scoped agency member may read these limited fields.
-- Keep owner-only billing tables and their existing RLS policies intact.
CREATE FUNCTION ordyn_private.agency_entitlement_summary(p_org uuid)
RETURNS TABLE (
  plan_code text, plan_version_id uuid, status text, mode text,
  period_start timestamptz, period_end timestamptz,
  active_seat_limit integer, active_project_limit integer,
  storage_bytes_limit bigint, monthly_ai_limit integer, usage jsonb
)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
  SELECT v.plan_code,v.id,s.status,t.mode,t.period_start,t.period_end,
    v.active_seat_limit,v.active_project_limit,v.storage_bytes_limit,v.monthly_ai_limit,
    COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'metric',c.metric,'committed',c.committed::text,'reserved',c.reserved::text,
        'periodStart',c.period_start,'periodEnd',c.period_end
      ) ORDER BY c.metric,c.period_start)
      FROM public.usage_counters c
      WHERE c.org_id=s.org_id AND (
        c.metric<>'ai_successes' OR
        (c.period_start=t.period_start AND c.period_end=t.period_end)
      )
    ),'[]'::jsonb)
  FROM public.subscriptions s
  JOIN public.subscription_terms t ON (t.org_id,t.subscription_id,t.id)=(s.org_id,s.id,s.current_term_id)
  JOIN public.plan_versions v ON v.id=t.plan_version_id
  WHERE s.org_id=p_org AND s.status<>'terminated'
    AND ordyn_private.agency_role(p_org) IS NOT NULL
$$;
REVOKE ALL ON FUNCTION ordyn_private.agency_entitlement_summary(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION ordyn_private.agency_entitlement_summary(uuid) TO business_runtime;
