-- Effective policy is evaluated against database time, even when a scheduler
-- has not persisted the transition. Only verified provider state can renew.
CREATE FUNCTION ordyn_private.subscription_policy(p_org uuid,p_at timestamptz)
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
    OR (s.status='cancelled' AND (s.cancelled_at IS NULL OR s.cancelled_at>p_at))
    OR (s.status IN ('active','trialing','past_due') AND s.restricted_at IS NOT NULL)
    OR (s.status IN ('active','trialing','past_due') AND s.cancelled_at IS NOT NULL)
    THEN RETURN NEXT; RETURN; END IF;
  IF s.status='restricted' THEN
    restriction_started_at:=s.restricted_at;
    state:=CASE WHEN s.cancelled_at IS NOT NULL OR (s.cancel_at_period_end AND s.restricted_at>=t.period_end) THEN 'cancelled'
      WHEN s.past_due_since IS NOT NULL AND s.restricted_at>=s.past_due_since+interval '7 days' THEN 'restricted'
      WHEN s.restricted_at>=t.period_end THEN 'expired' ELSE 'restricted' END;
  ELSIF s.status='cancelled' OR (s.cancel_at_period_end AND p_at>=t.period_end) THEN
    state:='cancelled'; restriction_started_at:=least(coalesce(s.cancelled_at,t.period_end),t.period_end);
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

-- Authorized history remains readable while restricted. Confirmed termination
-- limits tenant access to the existing owner/admin export window.
CREATE FUNCTION ordyn_private.lifecycle_read_allowed(p_org uuid,p_role text,p_portal text)
RETURNS boolean LANGUAGE sql STABLE SET search_path=pg_catalog,public AS $$
  SELECT EXISTS(SELECT 1 FROM public.organizations o,
      LATERAL ordyn_private.subscription_policy(o.id,statement_timestamp()) p
    WHERE o.id=p_org AND o.status NOT IN ('deletion_pending','retained')
      AND (NOT p.termination_present OR (p.state='terminated' AND p_portal='agency'
        AND p_role IN ('owner','admin') AND statement_timestamp()<p.export_until)))
$$;
CREATE OR REPLACE FUNCTION ordyn_private.agency_role(p_org uuid) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
  SELECT m.role FROM public.memberships m JOIN public.organizations o ON o.id=m.org_id
    WHERE m.org_id=p_org AND m.org_id=ordyn_private.context_org() AND current_setting('ordyn.portal',true)='agency'
      AND m.user_id=ordyn_private.context_actor() AND m.status='enabled'
      AND ordyn_private.lifecycle_read_allowed(p_org,m.role,'agency')
      AND ordyn_private.valid_session()
      AND (m.role NOT IN ('owner','admin') OR EXISTS(
        SELECT 1 FROM public.session_assurance a JOIN public.auth_users u ON u.id=a.user_id
        WHERE a.session_id=nullif(current_setting('ordyn.session_id',true),'') AND a.user_id=m.user_id
          AND u.two_factor_enabled AND a.mfa_verified_at IS NOT NULL AND a.revoked_at IS NULL))
$$;
CREATE OR REPLACE FUNCTION ordyn_private.client_project(p_org uuid,p_project uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
  SELECT p_org=ordyn_private.context_org() AND current_setting('ordyn.portal',true)='client' AND ordyn_private.valid_session()
    AND ordyn_private.lifecycle_read_allowed(p_org,'client','client')
    AND EXISTS(SELECT 1 FROM public.project_client_access a JOIN public.client_contacts c ON (c.org_id,c.client_id,c.id)=(a.org_id,a.client_id,a.contact_id)
      WHERE (a.org_id,a.project_id)=(p_org,p_project) AND c.user_id=ordyn_private.context_actor()
        AND c.status='active' AND a.accepted_by=c.user_id AND a.accepted_at IS NOT NULL AND a.revoked_at IS NULL)
    AND NOT EXISTS(SELECT 1 FROM public.memberships m WHERE m.org_id=p_org AND m.user_id=ordyn_private.context_actor() AND m.status='enabled')
$$;
CREATE OR REPLACE FUNCTION ordyn_private.workspaces(actor text,sid text)
RETURNS TABLE(org uuid,label text,portal text,member_role text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
 SELECT o.id,o.name,'agency',m.role FROM organizations o JOIN memberships m ON m.org_id=o.id
 WHERE m.user_id=actor AND m.status='enabled' AND ordyn_private.lifecycle_read_allowed(o.id,m.role,'agency')
 AND ordyn_private.identity_ok(actor,sid,false)
 UNION
 SELECT o.id,o.name,'client','client' FROM organizations o JOIN project_client_access a ON a.org_id=o.id
 JOIN client_contacts c ON (c.org_id,c.client_id,c.id)=(a.org_id,a.client_id,a.contact_id)
 WHERE c.user_id=actor AND c.status='active' AND a.accepted_by=actor AND a.revoked_at IS NULL
 AND ordyn_private.lifecycle_read_allowed(o.id,'client','client') AND ordyn_private.identity_ok(actor,sid,false)
 AND NOT EXISTS(SELECT FROM memberships m WHERE m.org_id=o.id AND m.user_id=actor AND m.status='enabled')
$$;

-- System reconciliation has no provider side effects. A stale expected term
-- must never restrict a newer, verified term. The existing org lock makes
-- persistence and its append-only audit event indivisible and retry-safe.
CREATE FUNCTION ordyn_private.reconcile_subscription_lifecycle(p_org uuid,p_expected_term uuid)
RETURNS boolean LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
DECLARE s public.subscriptions; policy record; at_time timestamptz;
BEGIN
  PERFORM ordyn_private.quota_lock(p_org);
  SELECT * INTO s FROM public.subscriptions WHERE org_id=p_org AND status<>'terminated' FOR UPDATE;
  IF NOT FOUND THEN RETURN false; END IF;
  IF s.current_term_id IS DISTINCT FROM p_expected_term THEN RAISE EXCEPTION 'STALE_STATE'; END IF;
  at_time:=clock_timestamp();
  SELECT * INTO policy FROM ordyn_private.subscription_policy(p_org,at_time);
  IF s.status='restricted' OR policy.state NOT IN ('expired','cancelled','restricted')
    OR policy.restriction_started_at IS NULL THEN RETURN false; END IF;
  UPDATE public.subscriptions SET status='restricted',restricted_at=policy.restriction_started_at,
    updated_at=at_time WHERE (org_id,id)=(p_org,s.id);
  INSERT INTO public.audit_events(org_id,id,actor_kind,actor_role,action,target_type,target_id,
    occurred_at,correlation_id,outcome,reason_code,metadata)
    VALUES(p_org,gen_random_uuid(),'system','system','subscription.restricted','subscription',s.id,
      at_time,gen_random_uuid(),'success',policy.state,
      jsonb_build_object('previousStatus',s.status,'termId',s.current_term_id,'effectiveAt',policy.restriction_started_at));
  RETURN true;
END $$;

CREATE FUNCTION ordyn_private.agency_lifecycle_summary(p_org uuid)
RETURNS TABLE(state text,new_work boolean,grace_until timestamptz,restriction_started_at timestamptz,
  decision_until timestamptz,export_until timestamptz,can_read boolean,can_export boolean,can_manage_billing boolean)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
  SELECT p.state,p.new_work,p.grace_until,p.restriction_started_at,p.decision_until,p.export_until,
    true,r.role IN ('owner','admin'),r.role='owner' AND NOT p.termination_present
  FROM (SELECT ordyn_private.agency_role(p_org) AS role) r
  CROSS JOIN LATERAL ordyn_private.subscription_policy(p_org,statement_timestamp()) p
  WHERE r.role IS NOT NULL
$$;
CREATE FUNCTION ordyn_private.agency_reconcile_lifecycle(p_org uuid)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE term uuid; effective_state text;
BEGIN
  IF ordyn_private.agency_role(p_org) IS NULL OR ordyn_private.agency_role(p_org) NOT IN ('owner','admin')
    THEN RAISE EXCEPTION 'unavailable' USING ERRCODE='42501'; END IF;
  SELECT p.state INTO effective_state FROM ordyn_private.subscription_policy(p_org,statement_timestamp()) p;
  IF effective_state NOT IN ('expired','cancelled','restricted') OR NOT EXISTS(
    SELECT 1 FROM public.subscriptions WHERE org_id=p_org AND status IN ('trialing','active','past_due','cancelled')
  ) THEN RETURN false; END IF;
  PERFORM ordyn_private.quota_lock(p_org);
  IF ordyn_private.agency_role(p_org) IS NULL OR ordyn_private.agency_role(p_org) NOT IN ('owner','admin')
    THEN RAISE EXCEPTION 'unavailable' USING ERRCODE='42501'; END IF;
  SELECT current_term_id INTO term FROM public.subscriptions WHERE org_id=p_org AND status<>'terminated';
  RETURN ordyn_private.reconcile_subscription_lifecycle(p_org,term);
END $$;

-- Retain existing business RLS role/project policies and add a restrictive
-- subscription admission check. Domain commands for historical decisions
-- will use the separately bounded decision policy under the same org lock.
CREATE FUNCTION ordyn_private.agency_new_work_allowed(p_org uuid)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE allowed boolean;
BEGIN
  IF ordyn_private.agency_role(p_org) IS NULL THEN RETURN false; END IF;
  PERFORM ordyn_private.quota_lock(p_org);
  IF ordyn_private.agency_role(p_org) IS NULL THEN RETURN false; END IF;
  SELECT p.new_work INTO allowed FROM ordyn_private.subscription_policy(p_org,clock_timestamp()) p;
  RETURN coalesce(allowed,false);
END $$;
DO $$
DECLARE entry record;
BEGIN
  FOR entry IN SELECT tablename,policyname FROM pg_policies
    WHERE schemaname='public' AND policyname IN ('agency_insert','agency_update') LOOP
    IF entry.policyname='agency_insert' THEN
      EXECUTE format('CREATE POLICY subscription_insert ON public.%I AS RESTRICTIVE FOR INSERT TO business_runtime WITH CHECK (ordyn_private.agency_new_work_allowed(org_id))',entry.tablename);
    ELSE
      EXECUTE format('CREATE POLICY subscription_update ON public.%I AS RESTRICTIVE FOR UPDATE TO business_runtime USING (ordyn_private.agency_new_work_allowed(org_id)) WITH CHECK (ordyn_private.agency_new_work_allowed(org_id))',entry.tablename);
    END IF;
  END LOOP;
END $$;

CREATE FUNCTION ordyn_private.published_decision_allowed(p_org uuid,p_project uuid,p_review uuid)
RETURNS boolean LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
DECLARE policy record; at_time timestamptz;
BEGIN
  PERFORM ordyn_private.quota_lock(p_org);
  at_time:=clock_timestamp();
  SELECT * INTO policy FROM ordyn_private.subscription_policy(p_org,at_time);
  RETURN EXISTS(SELECT 1 FROM public.review_requests r
    WHERE (r.org_id,r.project_id,r.id)=(p_org,p_project,p_review) AND r.state='pending'
      AND r.published_at<=at_time AND (r.expires_at IS NULL OR r.expires_at>at_time)
      AND EXISTS(SELECT 1 FROM public.organizations o WHERE o.id=p_org AND o.status='active')
      AND (policy.new_work OR (policy.state IN ('expired','cancelled','restricted')
        AND r.published_at<=policy.restriction_started_at AND at_time<policy.decision_until)));
END $$;

-- Scope check only. The later decision command also verifies the designated
-- approver, immutable target version/hash, and its own transaction rules.
CREATE FUNCTION ordyn_private.client_decision_window(p_org uuid,p_project uuid,p_review uuid)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
BEGIN
  IF NOT coalesce(ordyn_private.client_project(p_org,p_project),false) THEN RETURN false; END IF;
  PERFORM ordyn_private.quota_lock(p_org);
  RETURN coalesce(ordyn_private.client_project(p_org,p_project),false)
    AND ordyn_private.published_decision_allowed(p_org,p_project,p_review);
END $$;

-- Replace only the admission predicate of the existing atomic quota helper.
CREATE OR REPLACE FUNCTION ordyn_private.quota_counter(p_org uuid,p_metric text,p_admit boolean)
RETURNS TABLE(counter_id uuid,quota_limit bigint,period_start timestamptz,period_end timestamptz)
LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
DECLARE s public.subscriptions; t public.subscription_terms; v public.plan_versions; policy record;
  starts timestamptz; ends timestamptz; at_time timestamptz;
BEGIN
  PERFORM ordyn_private.quota_lock(p_org);
  at_time:=clock_timestamp();
  SELECT * INTO s FROM public.subscriptions WHERE org_id=p_org AND status<>'terminated' FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'QUOTA_UNAVAILABLE'; END IF;
  SELECT * INTO t FROM public.subscription_terms WHERE (org_id,subscription_id,id)=(p_org,s.id,s.current_term_id);
  IF NOT FOUND THEN RAISE EXCEPTION 'QUOTA_UNAVAILABLE'; END IF;
  SELECT * INTO v FROM public.plan_versions WHERE id=t.plan_version_id;
  IF NOT FOUND OR t.period_start>=t.period_end OR t.effective_at>at_time THEN RAISE EXCEPTION 'QUOTA_UNAVAILABLE'; END IF;
  SELECT * INTO policy FROM ordyn_private.subscription_policy(p_org,at_time);
  IF p_admit AND (NOT policy.new_work OR (p_metric='ai_successes' AND at_time>=t.period_end))
    THEN RAISE EXCEPTION 'SUBSCRIPTION_RESTRICTED'; END IF;
  quota_limit:=CASE p_metric WHEN 'agency_seats' THEN v.active_seat_limit
    WHEN 'active_projects' THEN v.active_project_limit WHEN 'storage_bytes' THEN v.storage_bytes_limit
    WHEN 'ai_successes' THEN v.monthly_ai_limit END;
  IF quota_limit IS NULL THEN RAISE EXCEPTION 'QUOTA_UNAVAILABLE'; END IF;
  IF p_metric='ai_successes' THEN starts:=t.period_start; ends:=t.period_end; END IF;
  INSERT INTO public.usage_counters(org_id,id,metric,period_start,period_end,committed,reserved)
    VALUES(p_org,gen_random_uuid(),p_metric,starts,ends,0,0)
    ON CONFLICT ON CONSTRAINT usage_counters_org_id_metric_period_start_key DO NOTHING;
  SELECT c.id INTO STRICT counter_id FROM public.usage_counters c
    WHERE c.org_id=p_org AND c.metric=p_metric AND c.period_start IS NOT DISTINCT FROM starts
      AND c.period_end IS NOT DISTINCT FROM ends;
  period_start:=starts; period_end:=ends;
  RETURN NEXT;
END $$;

-- Preserve the existing invitation identity and seat conversion command.
-- Client collaborators remain seat-free but cannot obtain access to a
-- terminated tenant whose ordinary project access has ended.
CREATE OR REPLACE FUNCTION ordyn_private.redeem(actor text,sid text,digest bytea)
RETURNS TABLE(org uuid,portal text) LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE i public.invitations; r public.usage_reservations;
BEGIN
  SELECT * INTO STRICT i FROM public.invitations WHERE token_digest=digest;
  IF i.kind='agency' THEN
    IF NOT ordyn_private.identity_ok(actor,sid,coalesce(i.agency_role IN ('admin','owner'),false))
      OR NOT EXISTS(SELECT 1 FROM public.auth_users u WHERE u.id=actor AND u.email=i.email)
      OR (i.intended_user_id IS NOT NULL AND i.intended_user_id<>actor) THEN RAISE EXCEPTION 'unavailable'; END IF;
    PERFORM ordyn_private.quota_lock(i.org_id);
    SELECT * INTO STRICT i FROM public.invitations WHERE (org_id,id)=(i.org_id,i.id);
    IF i.status='pending' THEN
      IF i.expires_at<=clock_timestamp() THEN RAISE EXCEPTION 'unavailable'; END IF;
      RETURN QUERY SELECT * FROM ordyn_private.redeem_identity_internal(actor,sid,digest);
      SELECT * INTO r FROM public.usage_reservations
        WHERE org_id=i.org_id AND invite_id=i.id AND state='reserved';
      IF FOUND THEN PERFORM ordyn_private.quota_finalize(i.org_id,r.id,'committed'); END IF;
      PERFORM ordyn_private.quota_assert(i.org_id,'agency_seats',true);
      RETURN;
    END IF;
  ELSE
    IF NOT ordyn_private.identity_ok(actor,sid,false)
      OR NOT EXISTS(SELECT 1 FROM public.auth_users u WHERE u.id=actor AND u.email=i.email)
      OR (i.intended_user_id IS NOT NULL AND i.intended_user_id<>actor) THEN RAISE EXCEPTION 'unavailable'; END IF;
    PERFORM ordyn_private.quota_lock(i.org_id);
    IF NOT ordyn_private.lifecycle_read_allowed(i.org_id,'client','client') THEN RAISE EXCEPTION 'unavailable'; END IF;
  END IF;
  RETURN QUERY SELECT * FROM ordyn_private.redeem_identity_internal(actor,sid,digest);
END $$;

REVOKE ALL ON FUNCTION ordyn_private.subscription_policy(uuid,timestamptz),
  ordyn_private.lifecycle_read_allowed(uuid,text,text),
  ordyn_private.reconcile_subscription_lifecycle(uuid,uuid),
  ordyn_private.agency_lifecycle_summary(uuid),ordyn_private.agency_reconcile_lifecycle(uuid),
  ordyn_private.agency_new_work_allowed(uuid),ordyn_private.published_decision_allowed(uuid,uuid,uuid),
  ordyn_private.client_decision_window(uuid,uuid,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION ordyn_private.agency_lifecycle_summary(uuid),
  ordyn_private.agency_reconcile_lifecycle(uuid),ordyn_private.agency_new_work_allowed(uuid) TO business_runtime;
GRANT EXECUTE ON FUNCTION ordyn_private.client_decision_window(uuid,uuid,uuid) TO client_runtime;
