-- Agency invitation commands. Only hashes are persisted. No owner invitations
-- or direct membership writes are exposed by this command.
CREATE FUNCTION ordyn_private.agency_invitation_command(
  p_org uuid,p_op text,p_invite uuid,p_email text,p_role text,p_digest bytea,p_intent uuid
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE actor text:=ordyn_private.context_actor(); member_role text;
  prior public.idempotency_records; old_invite public.invitations; item public.invitations;
  held public.usage_reservations; request_hash bytea; operation_id uuid:=gen_random_uuid();
  address text; target_role text; intended text; current_time_at timestamptz; result jsonb;
BEGIN
  IF coalesce(ordyn_private.agency_role(p_org),'') NOT IN ('owner','admin') THEN
    RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE='42501';
  END IF;
  PERFORM ordyn_private.quota_lock(p_org);
  member_role:=ordyn_private.agency_role(p_org);
  IF coalesce(member_role,'') NOT IN ('owner','admin') THEN
    RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE='42501';
  END IF;
  IF p_op IS NULL OR p_op NOT IN ('invite','resend','revoke') OR p_intent IS NULL
    OR (p_op='invite' AND (p_invite IS NOT NULL OR p_email IS NULL OR length(p_email)>254
      OR p_email<>lower(btrim(p_email)) OR p_email !~ '^[^[:space:]@]+@[^[:space:]@]+[.][^[:space:]@]+$'
      OR coalesce(p_role,'') NOT IN ('admin','manager','contributor','finance')))
    OR (p_op<>'invite' AND (p_invite IS NULL OR p_email IS NOT NULL OR p_role IS NOT NULL))
    OR (p_op<>'revoke' AND (p_digest IS NULL OR octet_length(p_digest)<>32))
    OR (p_op='revoke' AND p_digest IS NOT NULL)
  THEN RAISE EXCEPTION 'INVALID_INPUT'; END IF;
  request_hash:=sha256(convert_to(jsonb_build_array(p_op,p_invite,p_email,p_role,encode(p_digest,'hex'))::text,'UTF8'));
  SELECT * INTO prior FROM public.idempotency_records WHERE org_id=p_org AND project_id IS NULL
    AND actor_user_id=actor AND command='team.invitation' AND operation_key=p_intent::text;
  IF FOUND THEN
    IF prior.request_digest<>request_hash THEN RAISE EXCEPTION 'IDEMPOTENCY_CONFLICT'; END IF;
    SELECT * INTO STRICT item FROM public.invitations WHERE org_id=p_org AND id=prior.result_id AND kind='agency';
    SELECT metadata->'result' INTO STRICT result FROM public.audit_events WHERE org_id=p_org AND correlation_id=prior.id AND action='team.invitation.'||p_op;
    RETURN result || jsonb_build_object('deliver',p_op<>'revoke' AND item.status='pending'
      AND item.expires_at>clock_timestamp() AND item.token_digest=p_digest AND ordyn_private.agency_new_work_allowed(p_org));
  END IF;
  IF p_op<>'revoke' AND NOT ordyn_private.agency_new_work_allowed(p_org) THEN RAISE EXCEPTION 'SUBSCRIPTION_RESTRICTED'; END IF;
  current_time_at:=clock_timestamp();
  IF p_op='invite' THEN
    address:=p_email; target_role:=p_role;
    -- Expired pending rows must be closed before the unique email slot is reused.
    SELECT * INTO old_invite FROM public.invitations WHERE org_id=p_org AND kind='agency' AND email=address AND status='pending';
    IF FOUND AND old_invite.expires_at>current_time_at THEN RAISE EXCEPTION 'DUPLICATE_REFERENCE'; END IF;
  ELSE
    SELECT * INTO old_invite FROM public.invitations WHERE org_id=p_org AND id=p_invite AND kind='agency';
    IF NOT FOUND OR old_invite.agency_role='owner' OR
       (p_op='revoke' AND old_invite.status<>'pending') OR
       (p_op='resend' AND old_invite.status NOT IN ('pending','expired'))
    THEN RAISE EXCEPTION 'INVITATION_UNAVAILABLE'; END IF;
    address:=old_invite.email; target_role:=old_invite.agency_role;
  END IF;

  IF old_invite.id IS NOT NULL AND old_invite.status='pending' THEN
    UPDATE public.invitations SET status=CASE WHEN expires_at<=current_time_at THEN 'expired' ELSE 'revoked' END,
      revoked_at=CASE WHEN expires_at>current_time_at THEN current_time_at END
      WHERE org_id=p_org AND id=old_invite.id RETURNING * INTO old_invite;
    SELECT * INTO held FROM public.usage_reservations WHERE org_id=p_org AND invite_id=old_invite.id AND state='reserved';
    IF FOUND THEN PERFORM ordyn_private.quota_finalize(p_org,held.id,'released'); END IF;
    PERFORM ordyn_private.quota_assert(p_org,'agency_seats',false);
  END IF;

  IF p_op='revoke' THEN
    item:=old_invite;
  ELSE
    SELECT id INTO intended FROM public.auth_users WHERE email=address;
    -- Never rebind an existing identity-bound invitation to a different account.
    IF old_invite.intended_user_id IS NOT NULL AND old_invite.intended_user_id IS DISTINCT FROM intended
      THEN RAISE EXCEPTION 'INVITATION_UNAVAILABLE'; END IF;
    IF EXISTS(SELECT 1 FROM public.memberships m JOIN public.auth_users u ON u.id=m.user_id
        WHERE m.org_id=p_org AND u.email=address)
      OR EXISTS(SELECT 1 FROM public.project_client_access a JOIN public.client_contacts c
        ON (c.org_id,c.client_id,c.id)=(a.org_id,a.client_id,a.contact_id)
        WHERE a.org_id=p_org AND a.revoked_at IS NULL AND a.accepted_at IS NOT NULL AND c.email=address)
    THEN RAISE EXCEPTION 'DUPLICATE_REFERENCE'; END IF;
    INSERT INTO public.invitations(org_id,id,kind,email,intended_user_id,agency_role,token_digest,expires_at,status,created_by)
      VALUES(p_org,gen_random_uuid(),'agency',address,intended,target_role,p_digest,current_time_at+interval '24 hours','pending',actor)
      RETURNING * INTO item;
    PERFORM ordyn_private.quota_reserve(p_org,'agency_invite',item.id,NULL,1,p_intent::text,item.expires_at);
  END IF;
  result:=jsonb_build_object('id',item.id,'email',item.email,'role',item.agency_role,'status',item.status,'expiresAt',item.expires_at);
  INSERT INTO public.idempotency_records(id,org_id,actor_user_id,command,operation_key,request_digest,result_type,result_id,result_status,completed_at,expires_at)
    VALUES(operation_id,p_org,actor,'team.invitation',p_intent::text,request_hash,'invitation',item.id,item.status,clock_timestamp(),clock_timestamp()+interval '30 days');
  INSERT INTO public.audit_events(org_id,id,actor_kind,actor_user_id,actor_role,action,target_type,target_id,occurred_at,correlation_id,outcome,metadata)
    VALUES(p_org,gen_random_uuid(),'human',actor,member_role,'team.invitation.'||p_op,'invitation',item.id,clock_timestamp(),operation_id,'success',
    jsonb_build_object('result',result,'previousInvitationId',old_invite.id,'previousState',old_invite.status));
  RETURN result || jsonb_build_object('deliver',p_op<>'revoke');
END $$;
REVOKE ALL ON FUNCTION ordyn_private.agency_invitation_command(uuid,text,uuid,text,text,bytea,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION ordyn_private.agency_invitation_command(uuid,text,uuid,text,text,bytea,uuid) TO business_runtime;
