-- Correct the lifecycle policy schema for acceptance and cancellation.
CREATE OR REPLACE FUNCTION ordyn_private.ownership_transfer_command(p_org uuid,p_op text,p_target uuid,p_intent uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE actor text:=ordyn_private.context_actor(); caller_role text; offer public.ownership_transfers;
  source public.memberships; recipient public.memberships; expected jsonb; result jsonb;
  prior public.idempotency_records; operation_id uuid:=gen_random_uuid(); request_hash bytea; at_time timestamptz; policy record;
BEGIN
  IF p_op IS NULL OR p_op NOT IN ('initiate','accept','cancel') OR p_target IS NULL OR p_intent IS NULL THEN RAISE EXCEPTION 'INVALID_INPUT'; END IF;
  caller_role:=ordyn_private.agency_role(p_org);
  IF caller_role IS NULL OR (p_op<>'accept' AND caller_role<>'owner') THEN RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE='42501'; END IF;
  PERFORM ordyn_private.quota_lock(p_org);
  caller_role:=ordyn_private.agency_role(p_org);
  IF caller_role IS NULL OR (p_op<>'accept' AND caller_role<>'owner') THEN RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE='42501'; END IF;
  IF NOT ordyn_private.identity_ok(actor,nullif(current_setting('ordyn.session_id',true),''),true) THEN RAISE EXCEPTION 'REAUTH_REQUIRED'; END IF;
  request_hash:=sha256(convert_to(jsonb_build_array(p_op,p_target)::text,'UTF8'));
  SELECT * INTO prior FROM public.idempotency_records WHERE org_id=p_org AND project_id IS NULL
    AND actor_user_id=actor AND command='organization.transfer' AND operation_key=p_intent::text;
  IF FOUND THEN
    IF prior.request_digest<>request_hash THEN RAISE EXCEPTION 'IDEMPOTENCY_CONFLICT'; END IF;
    SELECT metadata->'result' INTO STRICT result FROM public.audit_events WHERE org_id=p_org AND correlation_id=prior.id AND action='ownership.'||p_op;
    RETURN result || jsonb_build_object('sessionRevoked',false,'notify',false);
  END IF;

  at_time:=clock_timestamp();
  IF p_op='initiate' THEN
    IF NOT ordyn_private.agency_new_work_allowed(p_org) THEN RAISE EXCEPTION 'SUBSCRIPTION_RESTRICTED'; END IF;
    SELECT * INTO STRICT source FROM public.memberships WHERE org_id=p_org AND user_id=actor AND role='owner' AND status='enabled';
    SELECT * INTO recipient FROM public.memberships WHERE (org_id,id)=(p_org,p_target) AND status='enabled';
    IF NOT FOUND OR recipient.role='owner' OR recipient.user_id=actor THEN RAISE EXCEPTION 'INVALID_RECIPIENT'; END IF;
    -- A stale pending record is closed under the same tenant lock before replacement.
    UPDATE public.ownership_transfers SET status='expired' WHERE org_id=p_org AND status='pending' AND expires_at<=at_time;
    IF EXISTS(SELECT 1 FROM public.ownership_transfers WHERE org_id=p_org AND status='pending') THEN RAISE EXCEPTION 'TRANSFER_PENDING'; END IF;
    expected:=jsonb_build_object('fromVersion',extract(epoch FROM source.updated_at),'toVersion',extract(epoch FROM recipient.updated_at));
    INSERT INTO public.ownership_transfers(org_id,id,from_membership_id,to_membership_id,status,expires_at,created_by)
      VALUES(p_org,gen_random_uuid(),source.id,recipient.id,'pending',at_time+interval '24 hours',actor) RETURNING * INTO offer;
  ELSE
    SELECT * INTO offer FROM public.ownership_transfers WHERE (org_id,id)=(p_org,p_target) FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE='42501'; END IF;
    SELECT * INTO STRICT source FROM public.memberships WHERE (org_id,id)=(p_org,offer.from_membership_id);
    SELECT * INTO STRICT recipient FROM public.memberships WHERE (org_id,id)=(p_org,offer.to_membership_id);
    IF p_op='accept' AND (recipient.user_id<>actor OR recipient.status<>'enabled') THEN RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE='42501'; END IF;
    IF p_op='accept' AND offer.status='accepted' AND offer.accepted_by=actor THEN
      SELECT metadata->'result' INTO STRICT result FROM public.audit_events
        WHERE org_id=p_org AND target_id=offer.id AND action='ownership.accept';
      RETURN result || jsonb_build_object('sessionRevoked',false,'notify',false);
    END IF;
    IF offer.status<>'pending' THEN RAISE EXCEPTION 'STALE_OFFER'; END IF;
    IF offer.expires_at<=at_time THEN RAISE EXCEPTION 'EXPIRED'; END IF;
    IF p_op='cancel' THEN
      SELECT * INTO policy FROM ordyn_private.subscription_policy(p_org,at_time);
      IF NOT coalesce(policy.state IN ('trialing','active','grace','expired','cancelled','restricted'),false) THEN RAISE EXCEPTION 'SUBSCRIPTION_RESTRICTED'; END IF;
      UPDATE public.ownership_transfers SET status='revoked' WHERE (org_id,id)=(p_org,offer.id) RETURNING * INTO offer;
    ELSE
      SELECT metadata->'expected' INTO STRICT expected FROM public.audit_events
        WHERE org_id=p_org AND target_id=offer.id AND action='ownership.initiate';
      IF source.status<>'enabled' OR source.role<>'owner' OR source.user_id<>offer.created_by
        OR recipient.role='owner' OR expected->>'fromVersion' IS DISTINCT FROM extract(epoch FROM source.updated_at)::text
        OR expected->>'toVersion' IS DISTINCT FROM extract(epoch FROM recipient.updated_at)::text
      THEN RAISE EXCEPTION 'STALE_OFFER'; END IF;
      -- Admission must be checked before changing either role (the session reset
      -- trigger immediately invalidates the accepting identity's session).
      SELECT * INTO policy FROM ordyn_private.subscription_policy(p_org,at_time);
      IF NOT coalesce(policy.new_work,false) THEN RAISE EXCEPTION 'SUBSCRIPTION_RESTRICTED'; END IF;
      UPDATE public.memberships SET role='owner',updated_at=greatest(at_time,updated_at+interval '1 microsecond')
        WHERE (org_id,id)=(p_org,recipient.id);
      UPDATE public.memberships SET role='admin',updated_at=greatest(at_time,updated_at+interval '1 microsecond')
        WHERE (org_id,id)=(p_org,source.id);
      UPDATE public.ownership_transfers SET status='accepted',accepted_at=at_time,accepted_by=actor
        WHERE (org_id,id)=(p_org,offer.id) RETURNING * INTO offer;
      -- Both memberships remain enabled. Recount, never reserve another seat.
      PERFORM ordyn_private.quota_assert(p_org,'agency_seats',false);
    END IF;
  END IF;

  result:=jsonb_build_object('transferId',offer.id,'state',offer.status,'expiresAt',offer.expires_at,
    'sessionRevoked',p_op='accept','notify',p_op='initiate');
  INSERT INTO public.idempotency_records(id,org_id,actor_user_id,command,operation_key,request_digest,result_type,result_id,result_status,completed_at,expires_at)
    VALUES(operation_id,p_org,actor,'organization.transfer',p_intent::text,request_hash,'ownership_transfer',offer.id,offer.status,clock_timestamp(),clock_timestamp()+interval '30 days');
  INSERT INTO public.audit_events(org_id,id,actor_kind,actor_user_id,actor_role,action,target_type,target_id,occurred_at,correlation_id,outcome,metadata)
    VALUES(p_org,gen_random_uuid(),'human',actor,caller_role,'ownership.'||p_op,'ownership_transfer',offer.id,clock_timestamp(),operation_id,'success',
    jsonb_build_object('result',result,'expected',expected,'fromMembershipId',source.id,'toMembershipId',recipient.id,
      'formerOwnerRole',CASE WHEN p_op='accept' THEN 'admin' END,'recipientRole',CASE WHEN p_op='accept' THEN 'owner' END));
  RETURN result;
END $$;
