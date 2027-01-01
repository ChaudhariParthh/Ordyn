-- Restriction prevents new authority grants; emergency revocation remains available.
CREATE OR REPLACE FUNCTION ordyn_private.authority_command(p_org uuid,p_project uuid,p_designation text,p_access uuid,p_expected uuid,p_reason text,p_expiry timestamptz,p_intent uuid)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE actor text:=ordyn_private.context_actor(); caller_role text; current_grant public.approver_grants; access public.project_client_access;
 at_time timestamptz; prior public.idempotency_records; request_hash bytea; operation_id uuid:=gen_random_uuid(); result_id uuid;
BEGIN
 IF coalesce(ordyn_private.agency_role(p_org),'') NOT IN ('owner','admin','manager') OR NOT ordyn_private.agency_project(p_org,p_project) THEN RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE='42501'; END IF;
 PERFORM ordyn_private.quota_lock(p_org);
 caller_role:=ordyn_private.agency_role(p_org);
 IF coalesce(caller_role,'') NOT IN ('owner','admin','manager') OR NOT ordyn_private.agency_project(p_org,p_project) THEN RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE='42501'; END IF;
 PERFORM ordyn_private.lock_project(p_org,p_project);
 at_time:=clock_timestamp();
 IF NOT ordyn_private.identity_ok(actor,nullif(current_setting('ordyn.session_id',true),''),caller_role IN ('owner','admin')) OR NOT EXISTS(SELECT FROM public.auth_sessions WHERE user_id=actor AND id=nullif(current_setting('ordyn.session_id',true),'') AND created_at>at_time-interval '10 minutes') THEN RAISE EXCEPTION 'REAUTH_REQUIRED'; END IF;
 IF p_intent IS NULL OR p_designation IS NULL OR p_designation NOT IN ('scope_commercial','deliverable') OR p_reason IS NULL OR length(btrim(p_reason)) NOT BETWEEN 1 AND 500 OR (p_access IS NULL AND (p_expected IS NULL OR p_expiry IS NOT NULL)) THEN RAISE EXCEPTION 'INVALID_INPUT'; END IF;
 request_hash:=sha256(convert_to(jsonb_build_array(p_designation,p_access,p_expected,p_reason,p_expiry)::text,'UTF8'));
 SELECT * INTO prior FROM public.idempotency_records WHERE org_id=p_org AND project_id=p_project AND actor_user_id=actor AND command='approvals.authority' AND operation_key=p_intent::text;
 IF FOUND THEN
   IF prior.request_digest<>request_hash THEN RAISE EXCEPTION 'IDEMPOTENCY_CONFLICT'; END IF;
   RETURN prior.result_id;
 END IF;
 IF p_access IS NOT NULL AND NOT ordyn_private.agency_new_work_allowed(p_org) THEN RAISE EXCEPTION 'SUBSCRIPTION_RESTRICTED'; END IF;
 IF p_expiry IS NOT NULL AND p_expiry<=at_time THEN RAISE EXCEPTION 'INVALID_INPUT'; END IF;
 SELECT * INTO current_grant FROM public.approver_grants WHERE org_id=p_org AND project_id=p_project AND designation=p_designation AND revoked_at IS NULL FOR UPDATE;
 IF (CASE WHEN current_grant.expires_at<=at_time THEN NULL ELSE current_grant.id END) IS DISTINCT FROM p_expected THEN RAISE EXCEPTION 'STALE_STATE'; END IF;
 IF p_access IS NOT NULL THEN
   SELECT a.* INTO access FROM public.project_client_access a JOIN public.client_contacts c ON (c.org_id,c.client_id,c.id)=(a.org_id,a.client_id,a.contact_id)
   JOIN public.auth_users u ON u.id=c.user_id LEFT JOIN public.user_settings s ON s.user_id=u.id
   WHERE (a.org_id,a.project_id,a.id)=(p_org,p_project,p_access) AND a.role='approver' AND a.revoked_at IS NULL AND a.accepted_at IS NOT NULL AND a.accepted_by=u.id AND c.status='active' AND u.email_verified AND coalesce(s.account_state,'active')='active'
   AND NOT EXISTS(SELECT FROM public.memberships WHERE org_id=p_org AND user_id=u.id AND status='enabled');
   IF NOT FOUND THEN RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE='42501'; END IF;
 END IF;
 IF current_grant.id IS NOT NULL THEN
   UPDATE public.approver_grants SET revoked_at=least(at_time,coalesce(current_grant.expires_at,at_time)) WHERE (org_id,project_id,id)=(p_org,p_project,current_grant.id);
 END IF;
 IF p_access IS NULL THEN result_id:=current_grant.id;
 ELSE
   result_id:=gen_random_uuid();
   INSERT INTO public.approver_grants(org_id,project_id,id,access_id,user_id,designation,effective_at,expires_at,replaced_grant_id,reason,grantor_role,created_by)
   VALUES(p_org,p_project,result_id,p_access,access.accepted_by,p_designation,at_time,p_expiry,current_grant.id,p_reason,caller_role,actor);
 END IF;
 INSERT INTO public.idempotency_records(id,org_id,project_id,actor_user_id,command,operation_key,request_digest,result_type,result_id,result_status,completed_at,expires_at)
 VALUES(operation_id,p_org,p_project,actor,'approvals.authority',p_intent::text,request_hash,'approver_grant',result_id,CASE WHEN p_access IS NULL THEN 'revoked' ELSE 'granted' END,at_time,at_time+interval '30 days');
 INSERT INTO public.audit_events(org_id,id,project_id,actor_kind,actor_user_id,actor_role,action,target_type,target_id,occurred_at,correlation_id,outcome,metadata)
 VALUES(p_org,gen_random_uuid(),p_project,'human',actor,caller_role,CASE WHEN p_access IS NULL THEN 'authority.revoke' ELSE 'authority.designate' END,'approver_grant',result_id,at_time,operation_id,'success',jsonb_build_object('previousGrantId',current_grant.id,'designation',p_designation,'accessId',p_access,'expiresAt',p_expiry,'reason',p_reason));
 RETURN result_id;
END $$;
