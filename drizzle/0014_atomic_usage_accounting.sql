-- Internal quota primitives. Domain commands must authorize the actor and
-- acquire the organization lock before creating or changing a typed resource.
-- No runtime role receives direct execution or table mutation privileges.
CREATE FUNCTION ordyn_private.quota_lock(p_org uuid)
RETURNS void LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
BEGIN
  PERFORM 1 FROM public.organizations WHERE id=p_org FOR NO KEY UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'QUOTA_UNAVAILABLE'; END IF;
END $$;

CREATE FUNCTION ordyn_private.quota_recount(p_org uuid,p_counter uuid)
RETURNS public.usage_counters LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
DECLARE c public.usage_counters; used bigint; held bigint; at_time timestamptz;
BEGIN
  PERFORM ordyn_private.quota_lock(p_org);
  SELECT * INTO STRICT c FROM public.usage_counters WHERE (org_id,id)=(p_org,p_counter) FOR UPDATE;
  at_time:=clock_timestamp();
  -- Expiring a reservation never deletes its target. Retained upload bytes
  -- remain counted until storage deletion is verified.
  UPDATE public.usage_reservations r SET state='expired',finalized_at=at_time,updated_at=at_time
    WHERE (r.org_id,r.counter_id)=(p_org,p_counter) AND r.state='reserved'
      AND r.expires_at<=at_time AND (r.kind<>'upload' OR EXISTS(
        SELECT 1 FROM public.attachments a WHERE (a.org_id,a.id)=(r.org_id,r.attachment_id)
          AND a.storage_deleted_at IS NOT NULL));
  CASE c.metric
    WHEN 'agency_seats' THEN
      SELECT count(*) FILTER (WHERE NOT pending),count(*) FILTER (WHERE pending)
      INTO used,held FROM (
        SELECT EXISTS(SELECT 1 FROM public.usage_reservations r
          WHERE (r.org_id,r.counter_id,r.membership_id)=(p_org,p_counter,m.id) AND r.state='reserved') AS pending
        FROM public.memberships m WHERE m.org_id=p_org AND m.status='enabled'
        UNION ALL
        SELECT true FROM public.invitations i WHERE i.org_id=p_org AND i.kind='agency'
          AND i.status='pending' AND i.expires_at>at_time
      ) seats;
    WHEN 'active_projects' THEN
      SELECT count(*) FILTER (WHERE NOT pending),count(*) FILTER (WHERE pending)
      INTO used,held FROM (
        SELECT EXISTS(SELECT 1 FROM public.usage_reservations r
          WHERE (r.org_id,r.counter_id,r.project_id)=(p_org,p_counter,p.id) AND r.state='reserved') AS pending
        FROM public.projects p WHERE p.org_id=p_org AND p.status IN ('draft','awaiting_scope','active','on_hold')
      ) projects;
    WHEN 'storage_bytes' THEN
      SELECT coalesce(sum(bytes) FILTER(WHERE NOT pending),0),coalesce(sum(bytes) FILTER(WHERE pending),0)
      INTO used,held FROM (
        SELECT CASE WHEN r.id IS NOT NULL OR a.state='reserved'
          THEN greatest(a.declared_bytes,coalesce(a.verified_bytes,0),coalesce(r.amount,0))
          ELSE coalesce(a.verified_bytes,a.declared_bytes) END AS bytes,
          (r.id IS NOT NULL OR a.state='reserved') AS pending
        FROM public.attachments a
        LEFT JOIN public.usage_reservations r ON (r.org_id,r.counter_id,r.attachment_id)=(p_org,p_counter,a.id)
          AND r.state='reserved'
        WHERE a.org_id=p_org AND a.storage_deleted_at IS NULL
      ) assets;
    WHEN 'ai_successes' THEN
      SELECT count(*) INTO used FROM public.ai_assessments a
        WHERE a.org_id=p_org AND a.state='succeeded' AND a.completed_at>=c.period_start AND a.completed_at<c.period_end;
      SELECT coalesce(sum(r.amount),0) INTO held FROM public.usage_reservations r
        JOIN public.ai_assessments a ON (a.org_id,a.project_id,a.id)=(r.org_id,r.assessment_project_id,r.assessment_id)
        WHERE (r.org_id,r.counter_id)=(p_org,p_counter) AND r.state='reserved' AND a.state='pending';
    ELSE RAISE EXCEPTION 'QUOTA_UNAVAILABLE';
  END CASE;
  UPDATE public.usage_counters SET committed=used,reserved=held,updated_at=at_time
    WHERE (org_id,id)=(p_org,p_counter) RETURNING * INTO c;
  RETURN c;
END $$;

-- Resolve the effective term with database time after locking the tenant.
-- Only a live trial or verified active paid term admits new reservations.
CREATE FUNCTION ordyn_private.quota_counter(p_org uuid,p_metric text,p_admit boolean)
RETURNS TABLE(counter_id uuid,quota_limit bigint,period_start timestamptz,period_end timestamptz)
LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
DECLARE s public.subscriptions; t public.subscription_terms; v public.plan_versions;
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
  IF p_admit AND (
    NOT EXISTS(SELECT 1 FROM public.organizations WHERE id=p_org AND status='active')
    OR at_time<t.period_start OR at_time>=t.period_end
    OR NOT ((s.status='trialing' AND t.mode='trial' AND v.plan_code='growth')
      OR (s.status='active' AND t.mode='paid'))
  ) THEN RAISE EXCEPTION 'SUBSCRIPTION_RESTRICTED'; END IF;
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

CREATE FUNCTION ordyn_private.quota_assert(p_org uuid,p_metric text,p_admit boolean DEFAULT true)
RETURNS uuid LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
DECLARE q record; c public.usage_counters;
BEGIN
  SELECT * INTO STRICT q FROM ordyn_private.quota_counter(p_org,p_metric,p_admit);
  c:=ordyn_private.quota_recount(p_org,q.counter_id);
  IF p_admit AND c.committed::numeric+c.reserved::numeric>q.quota_limit THEN
    RAISE EXCEPTION 'QUOTA_EXCEEDED' USING DETAIL=jsonb_build_object(
      'metric',p_metric,'limit',q.quota_limit::text,'committed',c.committed::text,'reserved',c.reserved::text,
      'periodStart',q.period_start,'periodEnd',q.period_end)::text;
  END IF;
  RETURN c.id;
END $$;

-- The target is inserted by an authorized domain command in the same
-- transaction, after quota_lock. A rejection rolls back the entire command.
CREATE FUNCTION ordyn_private.quota_reserve(
  p_org uuid,p_kind text,p_target uuid,p_project uuid,p_amount bigint,p_key text,p_expires timestamptz
) RETURNS public.usage_reservations LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
DECLARE metric_name text; counter uuid; prior public.usage_reservations; result public.usage_reservations;
  at_time timestamptz;
BEGIN
  PERFORM ordyn_private.quota_lock(p_org);
  at_time:=clock_timestamp();
  metric_name:=CASE p_kind WHEN 'agency_invite' THEN 'agency_seats' WHEN 'membership' THEN 'agency_seats'
    WHEN 'project' THEN 'active_projects' WHEN 'upload' THEN 'storage_bytes' WHEN 'ai' THEN 'ai_successes' END;
  IF metric_name IS NULL OR p_target IS NULL OR p_key IS NULL OR length(p_key) NOT BETWEEN 1 AND 128
    OR p_amount IS NULL OR p_amount<=0 OR (p_kind<>'upload' AND p_amount<>1)
    OR (p_kind='ai')<>(p_project IS NOT NULL)
    THEN RAISE EXCEPTION 'INVALID_QUOTA_RESERVATION'; END IF;
  -- Replays remain bound to the original metric, target and amount, including
  -- AI requests retried across a billing-period change.
  SELECT r.* INTO prior FROM public.usage_reservations r JOIN public.usage_counters c
    ON (c.org_id,c.id)=(r.org_id,r.counter_id)
    WHERE r.org_id=p_org AND c.metric=metric_name AND r.operation_key=p_key;
  IF FOUND THEN
    IF prior.kind<>p_kind OR coalesce(prior.invite_id,prior.membership_id,prior.project_id,prior.attachment_id,prior.assessment_id)<>p_target
      OR prior.assessment_project_id IS DISTINCT FROM p_project OR prior.amount<>p_amount
      OR prior.expires_at IS DISTINCT FROM p_expires THEN RAISE EXCEPTION 'IDEMPOTENCY_CONFLICT'; END IF;
    PERFORM ordyn_private.quota_recount(p_org,prior.counter_id);
    SELECT * INTO STRICT result FROM public.usage_reservations WHERE (org_id,id)=(p_org,prior.id);
    RETURN result;
  END IF;
  IF (p_expires IS NOT NULL AND p_expires<=at_time)
    OR (p_kind IN ('agency_invite','upload','ai') AND p_expires IS NULL)
    THEN RAISE EXCEPTION 'INVALID_QUOTA_RESERVATION'; END IF;
  CASE p_kind
    WHEN 'agency_invite' THEN
      PERFORM 1 FROM public.invitations WHERE (org_id,id)=(p_org,p_target)
        AND kind='agency' AND status='pending' AND expires_at=p_expires;
    WHEN 'membership' THEN
      PERFORM 1 FROM public.memberships WHERE (org_id,id)=(p_org,p_target) AND status='enabled';
    WHEN 'project' THEN
      PERFORM 1 FROM public.projects WHERE (org_id,id)=(p_org,p_target) AND status IN ('draft','awaiting_scope','active','on_hold');
    WHEN 'upload' THEN
      PERFORM 1 FROM public.attachments WHERE (org_id,id)=(p_org,p_target) AND state='reserved'
        AND storage_deleted_at IS NULL AND declared_bytes=p_amount AND reserved_until=p_expires;
    WHEN 'ai' THEN
      PERFORM 1 FROM public.ai_assessments WHERE (org_id,project_id,id)=(p_org,p_project,p_target) AND state='pending';
  END CASE;
  IF NOT FOUND THEN RAISE EXCEPTION 'INVALID_QUOTA_RESERVATION'; END IF;
  SELECT q.counter_id INTO STRICT counter FROM ordyn_private.quota_counter(p_org,metric_name,true) q;
  IF p_kind='ai' AND EXISTS(SELECT 1 FROM public.usage_counters WHERE (org_id,id)=(p_org,counter) AND p_expires>period_end)
    THEN RAISE EXCEPTION 'INVALID_QUOTA_RESERVATION'; END IF;
  INSERT INTO public.usage_reservations(org_id,id,counter_id,kind,invite_id,membership_id,project_id,attachment_id,assessment_id,assessment_project_id,
    amount,state,expires_at,operation_key)
  VALUES(p_org,gen_random_uuid(),counter,p_kind,CASE WHEN p_kind='agency_invite' THEN p_target END,
    CASE WHEN p_kind='membership' THEN p_target END,CASE WHEN p_kind='project' THEN p_target END,
    CASE WHEN p_kind='upload' THEN p_target END,CASE WHEN p_kind='ai' THEN p_target END,p_project,p_amount,'reserved',p_expires,p_key)
  RETURNING * INTO result;
  PERFORM ordyn_private.quota_assert(p_org,metric_name,true);
  RETURN result;
END $$;

CREATE FUNCTION ordyn_private.quota_finalize(p_org uuid,p_reservation uuid,p_state text)
RETURNS public.usage_reservations LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
DECLARE r public.usage_reservations; c public.usage_counters; at_time timestamptz;
BEGIN
  PERFORM ordyn_private.quota_lock(p_org);
  SELECT * INTO STRICT r FROM public.usage_reservations WHERE (org_id,id)=(p_org,p_reservation) FOR UPDATE;
  IF p_state NOT IN ('committed','released') OR p_state IS NULL THEN RAISE EXCEPTION 'INVALID_QUOTA_RESERVATION'; END IF;
  IF r.state=p_state THEN RETURN r; END IF;
  at_time:=clock_timestamp();
  IF r.state<>'reserved' OR (p_state='committed' AND r.expires_at<=at_time) THEN RAISE EXCEPTION 'STALE_QUOTA_RESERVATION'; END IF;
  SELECT * INTO STRICT c FROM public.usage_counters WHERE (org_id,id)=(p_org,r.counter_id);
  -- Finalization follows a verified resource transition in the same transaction.
  CASE r.kind
    WHEN 'agency_invite' THEN
      PERFORM 1 FROM public.invitations i WHERE (i.org_id,i.id)=(p_org,r.invite_id)
        AND ((p_state='committed' AND i.status='accepted' AND EXISTS(
          SELECT 1 FROM public.memberships m WHERE m.org_id=p_org AND m.user_id=i.accepted_by AND m.status='enabled'))
          OR (p_state='released' AND (i.status IN ('revoked','expired') OR (i.status='pending' AND i.expires_at<=at_time))));
    WHEN 'membership' THEN
      PERFORM 1 FROM public.memberships WHERE (org_id,id)=(p_org,r.membership_id)
        AND status=CASE WHEN p_state='committed' THEN 'enabled' ELSE 'revoked' END;
    WHEN 'project' THEN
      PERFORM 1 FROM public.projects WHERE (org_id,id)=(p_org,r.project_id)
        AND ((p_state='committed' AND status IN ('draft','awaiting_scope','active','on_hold'))
          OR (p_state='released' AND status IN ('completed','archived')));
    WHEN 'upload' THEN
      PERFORM 1 FROM public.attachments WHERE (org_id,id)=(p_org,r.attachment_id)
        AND ((p_state='committed' AND state='clean' AND storage_deleted_at IS NULL AND verified_bytes<=r.amount)
          OR (p_state='released' AND storage_deleted_at IS NOT NULL));
    WHEN 'ai' THEN
      PERFORM 1 FROM public.ai_assessments WHERE (org_id,project_id,id)=(p_org,r.assessment_project_id,r.assessment_id)
        AND ((p_state='committed' AND state='succeeded' AND completed_at>=c.period_start AND completed_at<c.period_end)
          OR (p_state='released' AND state='failed'));
  END CASE;
  IF NOT FOUND THEN RAISE EXCEPTION 'INVALID_QUOTA_RESERVATION'; END IF;
  UPDATE public.usage_reservations SET state=p_state,finalized_at=at_time,updated_at=at_time
    WHERE (org_id,id)=(p_org,p_reservation) RETURNING * INTO r;
  PERFORM ordyn_private.quota_recount(p_org,r.counter_id);
  RETURN r;
END $$;

REVOKE ALL ON FUNCTION ordyn_private.quota_lock(uuid),ordyn_private.quota_recount(uuid,uuid),
  ordyn_private.quota_counter(uuid,text,boolean),ordyn_private.quota_assert(uuid,text,boolean),
  ordyn_private.quota_reserve(uuid,text,uuid,uuid,bigint,text,timestamptz),
  ordyn_private.quota_finalize(uuid,uuid,text) FROM PUBLIC;

-- Preserve the original identity command and its checks. Only the gated
-- wrapper remains callable by auth_runtime.
ALTER FUNCTION ordyn_private.redeem(text,text,bytea) RENAME TO redeem_identity_internal;
REVOKE ALL ON FUNCTION ordyn_private.redeem_identity_internal(text,text,bytea) FROM PUBLIC,auth_runtime;
CREATE FUNCTION ordyn_private.redeem(actor text,sid text,digest bytea)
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
      -- The membership replaces the pending invitation in the same
      -- transaction. A quota failure rolls back the authorized redemption.
      PERFORM ordyn_private.quota_assert(i.org_id,'agency_seats',true);
      RETURN;
    END IF;
  END IF;
  RETURN QUERY SELECT * FROM ordyn_private.redeem_identity_internal(actor,sid,digest);
END $$;
REVOKE ALL ON FUNCTION ordyn_private.redeem(text,text,bytea) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION ordyn_private.redeem(text,text,bytea) TO auth_runtime;

-- Initialize the authoritative gauges for each newly onboarded organization.
-- The original retry-safe, MFA-gated command remains the identity authority.
ALTER FUNCTION ordyn_private.onboard(text,text,text,text,text,text,text) RENAME TO onboard_identity_internal;
REVOKE ALL ON FUNCTION ordyn_private.onboard_identity_internal(text,text,text,text,text,text,text) FROM PUBLIC,auth_runtime;
CREATE FUNCTION ordyn_private.onboard(actor text,sid text,agency text,handle text,zone text,currency text,intent text)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE tenant uuid; metric_name text;
BEGIN
  tenant:=ordyn_private.onboard_identity_internal(actor,sid,agency,handle,zone,currency,intent);
  FOREACH metric_name IN ARRAY ARRAY['agency_seats','active_projects','storage_bytes','ai_successes'] LOOP
    PERFORM ordyn_private.quota_assert(tenant,metric_name,false);
  END LOOP;
  RETURN tenant;
END $$;
REVOKE ALL ON FUNCTION ordyn_private.onboard(text,text,text,text,text,text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION ordyn_private.onboard(text,text,text,text,text,text,text) TO auth_runtime;
