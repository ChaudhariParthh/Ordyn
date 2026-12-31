-- Preserve scheduled period-end cancellation deadlines and the canonical grace transition.
CREATE OR REPLACE FUNCTION ordyn_private.subscription_policy(p_org uuid,p_at timestamptz)
RETURNS TABLE(state text,new_work boolean,grace_until timestamptz,restriction_started_at timestamptz,
  decision_until timestamptz,export_until timestamptz,termination_present boolean)
LANGUAGE plpgsql STABLE SET search_path=pg_catalog,public AS $$
DECLARE s public.subscriptions; t public.subscription_terms; v public.plan_versions; org_status text;
BEGIN
  state:='unavailable'; new_work:=false; termination_present:=false;
  SELECT status INTO org_status FROM public.organizations WHERE id=p_org;
  IF NOT FOUND OR p_at IS NULL THEN RETURN NEXT; RETURN; END IF;
  SELECT * INTO s FROM public.subscriptions WHERE org_id=p_org
    ORDER BY (status<>'terminated') DESC,termination_at DESC NULLS LAST,updated_at DESC,id LIMIT 1;
  termination_present:=org_status='terminated' OR coalesce(s.status='terminated' OR s.termination_at IS NOT NULL,false);
  IF termination_present THEN
    IF s.status='terminated' AND s.termination_at IS NOT NULL AND s.termination_at<=p_at THEN
      state:='terminated'; export_until:=s.termination_at+interval '30 days';
    END IF;
    RETURN NEXT; RETURN;
  END IF;
  IF s.id IS NULL THEN RETURN NEXT; RETURN; END IF;
  SELECT * INTO t FROM public.subscription_terms WHERE (org_id,subscription_id,id)=(p_org,s.id,s.current_term_id);
  IF NOT FOUND OR t.period_start>p_at OR t.effective_at>p_at OR t.period_end<=t.period_start THEN RETURN NEXT; RETURN; END IF;
  SELECT * INTO v FROM public.plan_versions WHERE id=t.plan_version_id;
  IF NOT FOUND OR (t.mode='trial' AND (v.plan_code<>'growth' OR t.price_id IS NOT NULL
      OR t.period_end-t.period_start<>interval '14 days'
      OR s.trial_started_at IS DISTINCT FROM t.period_start OR s.trial_ends_at IS DISTINCT FROM t.period_end))
    OR (t.mode='paid' AND t.price_id IS NULL)
    OR (s.status='trialing' AND t.mode<>'trial')
    OR (s.status IN ('active','past_due') AND t.mode<>'paid')
    OR (s.status='past_due' AND (s.past_due_since IS NULL OR s.past_due_since<t.period_start OR s.past_due_since>p_at))
    OR (s.status='restricted' AND (s.restricted_at IS NULL OR s.restricted_at>p_at))
    OR (s.status='cancelled' AND (s.cancelled_at IS NULL OR s.cancelled_at>p_at
      OR (s.cancel_at_period_end AND p_at<t.period_end)))
    OR (s.status IN ('active','trialing','past_due') AND s.restricted_at IS NOT NULL)
    OR (s.status IN ('active','trialing','past_due') AND s.cancelled_at IS NOT NULL)
    THEN RETURN NEXT; RETURN; END IF;
  IF s.status='restricted' THEN
    restriction_started_at:=s.restricted_at;
    state:=CASE WHEN s.cancelled_at IS NOT NULL OR (s.cancel_at_period_end AND s.restricted_at>=t.period_end) THEN 'cancelled'
      WHEN s.past_due_since IS NOT NULL AND s.restricted_at=s.past_due_since+interval '7 days' THEN 'restricted'
      WHEN s.restricted_at>=t.period_end THEN 'expired' ELSE 'restricted' END;
  ELSIF s.status='cancelled' OR (s.cancel_at_period_end AND p_at>=t.period_end) THEN
    state:='cancelled'; restriction_started_at:=CASE WHEN s.cancel_at_period_end THEN t.period_end
      ELSE least(coalesce(s.cancelled_at,t.period_end),t.period_end) END;
  ELSIF s.status='past_due' THEN
    grace_until:=s.past_due_since+interval '7 days';
    IF p_at<grace_until THEN state:='grace'; new_work:=true;
    ELSE state:='restricted'; restriction_started_at:=grace_until; END IF;
  ELSIF p_at>=t.period_end THEN
    state:='expired'; restriction_started_at:=t.period_end;
  ELSIF s.status IN ('trialing','active') THEN
    state:=s.status; new_work:=true;
  END IF;
  IF restriction_started_at IS NOT NULL THEN decision_until:=restriction_started_at+interval '30 days'; END IF;
  IF org_status<>'active' THEN new_work:=false; END IF;
  RETURN NEXT;
END $$;
