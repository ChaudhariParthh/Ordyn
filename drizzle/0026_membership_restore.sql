-- Restoration never revives project assignments or grants ownership implicitly.
CREATE FUNCTION ordyn_private.agency_member_restore(
 p_org uuid,p_member uuid,p_reason text,p_guard text,p_intent uuid
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE actor text:=ordyn_private.context_actor(); caller_role text; target public.memberships;
 prior public.idempotency_records; request_hash bytea; operation_id uuid:=gen_random_uuid();
 before_state jsonb; after_state jsonb; at_time timestamptz; next_role text; reservation public.usage_reservations;
BEGIN
 IF coalesce(ordyn_private.agency_role(p_org),'') NOT IN ('owner','admin') THEN RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE='42501'; END IF;
 PERFORM ordyn_private.quota_lock(p_org);
 caller_role:=ordyn_private.agency_role(p_org);
 IF coalesce(caller_role,'') NOT IN ('owner','admin') THEN RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE='42501'; END IF;
 IF NOT ordyn_private.identity_ok(actor,nullif(current_setting('ordyn.session_id',true),''),true) THEN RAISE EXCEPTION 'REAUTH_REQUIRED'; END IF;
 IF p_member IS NULL OR p_intent IS NULL OR p_guard IS NULL OR p_guard !~ '^[a-f0-9]{64}$'
 OR p_reason IS NULL OR length(btrim(p_reason)) NOT BETWEEN 1 AND 500 OR p_reason<>btrim(p_reason) THEN RAISE EXCEPTION 'INVALID_INPUT'; END IF;
 SELECT * INTO target FROM public.memberships WHERE (org_id,id)=(p_org,p_member) FOR UPDATE;
 IF NOT FOUND OR (caller_role='admin' AND target.role='owner') THEN RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE='42501'; END IF;
 request_hash:=sha256(convert_to(jsonb_build_array(p_member,p_reason,p_guard)::text,'UTF8'));
 SELECT * INTO prior FROM public.idempotency_records WHERE org_id=p_org AND project_id IS NULL
 AND actor_user_id=actor AND command='team.restore' AND operation_key=p_intent::text;
 IF FOUND THEN
   IF prior.request_digest<>request_hash THEN RAISE EXCEPTION 'IDEMPOTENCY_CONFLICT'; END IF;
   SELECT metadata->'after' INTO STRICT after_state FROM public.audit_events WHERE org_id=p_org AND correlation_id=prior.id AND action='team.member.restore';
   RETURN after_state;
 END IF;
 IF target.status<>'revoked' OR encode(sha256(convert_to(extract(epoch FROM target.updated_at)::text,'UTF8')),'hex')<>p_guard THEN RAISE EXCEPTION 'STALE_STATE'; END IF;
 IF NOT ordyn_private.agency_new_work_allowed(p_org) THEN RAISE EXCEPTION 'SUBSCRIPTION_RESTRICTED'; END IF;
 next_role:=CASE WHEN target.role='owner' THEN 'admin' ELSE target.role END;
 IF NOT EXISTS(SELECT 1 FROM public.auth_users u LEFT JOIN public.user_settings s ON s.user_id=u.id
 WHERE u.id=target.user_id AND u.email_verified AND coalesce(s.account_state,'active')='active'
 AND (next_role<>'admin' OR u.two_factor_enabled)) THEN RAISE EXCEPTION 'ACCOUNT_UNAVAILABLE'; END IF;
 IF EXISTS(SELECT 1 FROM public.project_client_access a JOIN public.client_contacts c ON (c.org_id,c.client_id,c.id)=(a.org_id,a.client_id,a.contact_id)
 WHERE a.org_id=p_org AND a.revoked_at IS NULL AND (a.accepted_by=target.user_id OR c.user_id=target.user_id)) THEN RAISE EXCEPTION 'CLIENT_ACCESS_CONFLICT'; END IF;
 at_time:=clock_timestamp();
 before_state:=jsonb_build_object('id',target.id,'role',target.role,'status',target.status,'guard',p_guard);
 UPDATE public.memberships SET role=next_role,status='enabled',revoked_at=NULL,updated_at=greatest(at_time,updated_at+interval '1 microsecond')
 WHERE (org_id,id)=(p_org,p_member) RETURNING * INTO target;
 reservation:=ordyn_private.quota_reserve(p_org,'membership',p_member,NULL,1,operation_id::text,NULL);
 PERFORM ordyn_private.quota_finalize(p_org,reservation.id,'committed');
 after_state:=jsonb_build_object('id',target.id,'role',target.role,'status',target.status,
 'guard',encode(sha256(convert_to(extract(epoch FROM target.updated_at)::text,'UTF8')),'hex'),'sessionRevoked',false);
 INSERT INTO public.idempotency_records(id,org_id,actor_user_id,command,operation_key,request_digest,result_type,result_id,result_status,completed_at,expires_at)
 VALUES(operation_id,p_org,actor,'team.restore',p_intent::text,request_hash,'membership',p_member,target.status,clock_timestamp(),clock_timestamp()+interval '30 days');
 INSERT INTO public.audit_events(org_id,id,actor_kind,actor_user_id,actor_role,action,target_type,target_id,occurred_at,correlation_id,outcome,metadata)
 VALUES(p_org,gen_random_uuid(),'human',actor,caller_role,'team.member.restore','membership',p_member,clock_timestamp(),operation_id,'success',
 jsonb_build_object('before',before_state,'after',after_state,'reason',p_reason));
 RETURN after_state;
END $$;
REVOKE ALL ON FUNCTION ordyn_private.agency_member_restore(uuid,uuid,text,text,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION ordyn_private.agency_member_restore(uuid,uuid,text,text,uuid) TO business_runtime;
