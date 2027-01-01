-- Member lifecycle commands remain separate from ownership transfer.
CREATE FUNCTION ordyn_private.agency_member_rows(p_org uuid)
RETURNS TABLE(id uuid,name text,email text,role text,status text,guard text,is_self boolean)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
  SELECT m.id,u.name,u.email,m.role,m.status,
    encode(sha256(convert_to(extract(epoch FROM m.updated_at)::text,'UTF8')),'hex'),
    m.user_id=ordyn_private.context_actor()
  FROM public.memberships m JOIN public.auth_users u ON u.id=m.user_id
  WHERE m.org_id=p_org AND ordyn_private.agency_role(p_org) IN ('owner','admin')
  ORDER BY (m.status='enabled') DESC,lower(u.name),m.id LIMIT 51
$$;

CREATE FUNCTION ordyn_private.agency_member_command(
  p_org uuid,p_member uuid,p_op text,p_role text,p_reason text,p_guard text,p_intent uuid
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE actor text:=ordyn_private.context_actor(); caller_role text; target public.memberships;
  prior public.idempotency_records; request_hash bytea; operation_id uuid:=gen_random_uuid();
  before_state jsonb; after_state jsonb; policy record; at_time timestamptz; held public.usage_reservations;
BEGIN
  IF coalesce(ordyn_private.agency_role(p_org),'') NOT IN ('owner','admin') THEN
    RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE='42501';
  END IF;
  PERFORM ordyn_private.quota_lock(p_org);
  caller_role:=ordyn_private.agency_role(p_org);
  IF coalesce(caller_role,'') NOT IN ('owner','admin') THEN RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE='42501'; END IF;
  IF NOT ordyn_private.identity_ok(actor,nullif(current_setting('ordyn.session_id',true),''),true)
    THEN RAISE EXCEPTION 'REAUTH_REQUIRED'; END IF;
  IF p_member IS NULL OR p_intent IS NULL OR p_guard IS NULL OR p_guard !~ '^[a-f0-9]{64}$'
    OR p_op IS NULL OR p_op NOT IN ('change_role','revoke')
    OR (p_op='change_role' AND (coalesce(p_role,'') NOT IN ('admin','manager','contributor','finance') OR p_reason IS NOT NULL))
    OR (p_op='revoke' AND (p_role IS NOT NULL OR p_reason IS NULL OR length(btrim(p_reason)) NOT BETWEEN 1 AND 500 OR p_reason<>btrim(p_reason)))
    THEN RAISE EXCEPTION 'INVALID_INPUT'; END IF;

  SELECT * INTO target FROM public.memberships WHERE (org_id,id)=(p_org,p_member) FOR UPDATE;
  IF NOT FOUND OR (caller_role='admin' AND target.role='owner') THEN RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE='42501'; END IF;
  request_hash:=sha256(convert_to(jsonb_build_array(p_member,p_op,p_role,p_reason,p_guard)::text,'UTF8'));
  SELECT * INTO prior FROM public.idempotency_records WHERE org_id=p_org AND project_id IS NULL
    AND actor_user_id=actor AND command='team.member' AND operation_key=p_intent::text;
  IF FOUND THEN
    IF prior.request_digest<>request_hash THEN RAISE EXCEPTION 'IDEMPOTENCY_CONFLICT'; END IF;
    SELECT metadata->'after' INTO STRICT after_state FROM public.audit_events
      WHERE org_id=p_org AND correlation_id=prior.id AND action='team.member.'||p_op;
    RETURN after_state;
  END IF;

  IF target.status<>'enabled' OR encode(sha256(convert_to(extract(epoch FROM target.updated_at)::text,'UTF8')),'hex')<>p_guard
    THEN RAISE EXCEPTION 'STALE_STATE'; END IF;
  IF p_op='change_role' AND target.role=p_role THEN RAISE EXCEPTION 'NO_CHANGE'; END IF;
  IF target.role='owner' AND NOT EXISTS(SELECT 1 FROM public.memberships WHERE org_id=p_org AND id<>p_member AND role='owner' AND status='enabled')
    THEN RAISE EXCEPTION 'LAST_OWNER'; END IF;
  IF (p_op='revoke' OR p_role NOT IN ('owner','admin','manager')) AND EXISTS(
    SELECT 1 FROM public.projects WHERE org_id=p_org AND manager_membership_id=p_member AND status IN ('draft','awaiting_scope','active','on_hold'))
    THEN RAISE EXCEPTION 'ACCOUNTABLE_MANAGER'; END IF;

  at_time:=clock_timestamp();
  SELECT * INTO policy FROM ordyn_private.subscription_policy(p_org,at_time);
  -- Revocation is a security and capacity-reduction operation during restricted
  -- access. Ordinary role changes require current new-work eligibility.
  IF (p_op='change_role' AND NOT coalesce(policy.new_work,false)) OR
     (p_op='revoke' AND NOT coalesce(policy.state IN ('trialing','active','grace','expired','cancelled','restricted'),false))
    THEN RAISE EXCEPTION 'SUBSCRIPTION_RESTRICTED'; END IF;
  before_state:=jsonb_build_object('id',target.id,'role',target.role,'status',target.status,'guard',p_guard);
  IF p_op='revoke' THEN
    UPDATE public.memberships SET status='revoked',revoked_at=at_time,updated_at=greatest(at_time,updated_at+interval '1 microsecond')
      WHERE (org_id,id)=(p_org,p_member) RETURNING * INTO target;
    UPDATE public.project_agency_access SET revoked_at=at_time WHERE org_id=p_org AND membership_id=p_member AND revoked_at IS NULL;
    SELECT * INTO held FROM public.usage_reservations WHERE org_id=p_org AND membership_id=p_member AND state='reserved';
    IF FOUND THEN PERFORM ordyn_private.quota_finalize(p_org,held.id,'released'); END IF;
    PERFORM ordyn_private.quota_assert(p_org,'agency_seats',false);
  ELSE
    UPDATE public.memberships SET role=p_role,updated_at=greatest(at_time,updated_at+interval '1 microsecond')
      WHERE (org_id,id)=(p_org,p_member) RETURNING * INTO target;
  END IF;
  -- The existing membership_session_reset trigger invalidates all sessions of
  -- the affected identity for either change, in this same transaction.
  after_state:=jsonb_build_object('id',target.id,'role',target.role,'status',target.status,
    'guard',encode(sha256(convert_to(extract(epoch FROM target.updated_at)::text,'UTF8')),'hex'),'sessionRevoked',target.user_id=actor);
  INSERT INTO public.idempotency_records(id,org_id,actor_user_id,command,operation_key,request_digest,result_type,result_id,result_status,completed_at,expires_at)
    VALUES(operation_id,p_org,actor,'team.member',p_intent::text,request_hash,'membership',p_member,target.status,clock_timestamp(),clock_timestamp()+interval '30 days');
  INSERT INTO public.audit_events(org_id,id,actor_kind,actor_user_id,actor_role,action,target_type,target_id,occurred_at,correlation_id,outcome,metadata)
    VALUES(p_org,gen_random_uuid(),'human',actor,caller_role,'team.member.'||p_op,'membership',p_member,clock_timestamp(),operation_id,'success',
      jsonb_build_object('before',before_state,'after',after_state,'reason',p_reason));
  RETURN after_state;
END $$;
REVOKE ALL ON FUNCTION ordyn_private.agency_member_rows(uuid),ordyn_private.agency_member_command(uuid,uuid,text,text,text,text,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION ordyn_private.agency_member_rows(uuid),ordyn_private.agency_member_command(uuid,uuid,text,text,text,text,uuid) TO business_runtime;
