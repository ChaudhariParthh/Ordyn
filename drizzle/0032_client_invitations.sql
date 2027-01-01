-- Client invitations and access transitions use the existing identity-bound
-- redemption protocol and never reserve paid agency seats.
CREATE FUNCTION ordyn_private.project_client_command(p_org uuid,p_project uuid,p_op text,p_target uuid,p_role text,p_digest bytea,p_reason text,p_guard text,p_intent uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE actor text:=ordyn_private.context_actor(); caller_role text; project public.projects; access public.project_client_access; contact public.client_contacts; old_invite public.invitations; invite public.invitations;
 prior public.idempotency_records; request_hash bytea; operation_id uuid:=gen_random_uuid(); at_time timestamptz; result jsonb; result_id uuid;
BEGIN
 IF NOT ordyn_private.agency_project(p_org,p_project) OR coalesce(ordyn_private.agency_role(p_org),'') NOT IN ('owner','admin','manager') THEN RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE='42501'; END IF;
 PERFORM ordyn_private.quota_lock(p_org);
 caller_role:=ordyn_private.agency_role(p_org);
 IF NOT ordyn_private.agency_project(p_org,p_project) OR coalesce(caller_role,'') NOT IN ('owner','admin','manager') THEN RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE='42501'; END IF;
 SELECT * INTO STRICT project FROM public.projects WHERE (org_id,id)=(p_org,p_project) FOR UPDATE;
 IF p_op IS NULL OR p_op NOT IN ('invite','resend','revoke_invite','role','revoke_access') OR p_target IS NULL OR p_intent IS NULL
 OR (p_op IN ('invite','role') AND coalesce(p_role,'') NOT IN ('approver','reviewer')) OR (p_op NOT IN ('invite','role') AND p_role IS NOT NULL)
 OR (p_op IN ('invite','resend') AND (p_digest IS NULL OR octet_length(p_digest)<>32)) OR (p_op NOT IN ('invite','resend') AND p_digest IS NOT NULL)
 OR (p_op IN ('role','revoke_access') AND (p_reason IS NULL OR length(btrim(p_reason)) NOT BETWEEN 1 AND 500)) OR (p_op='role' AND p_guard IS NULL)
 THEN RAISE EXCEPTION 'INVALID_INPUT'; END IF;
 request_hash:=sha256(convert_to(jsonb_build_array(p_op,p_target,p_role,encode(p_digest,'hex'),p_reason,p_guard)::text,'UTF8'));
 SELECT * INTO prior FROM public.idempotency_records WHERE org_id=p_org AND project_id=p_project AND actor_user_id=actor AND command='projects.clientAccess' AND operation_key=p_intent::text;
 IF FOUND THEN
   IF prior.request_digest<>request_hash THEN RAISE EXCEPTION 'IDEMPOTENCY_CONFLICT'; END IF;
   SELECT metadata->'result' INTO STRICT result FROM public.audit_events WHERE org_id=p_org AND project_id=p_project AND correlation_id=prior.id AND action='projects.clientAccess.'||p_op;
   RETURN result||jsonb_build_object('deliver',false);
 END IF;
 IF p_op IN ('invite','resend','role') AND (project.status IN ('completed','archived') OR NOT ordyn_private.agency_new_work_allowed(p_org)) THEN RAISE EXCEPTION 'SUBSCRIPTION_RESTRICTED'; END IF;
 at_time:=clock_timestamp();
 IF p_op='invite' THEN
   SELECT * INTO contact FROM public.client_contacts WHERE (org_id,client_id,id)=(p_org,project.client_id,p_target) AND status<>'revoked';
   IF NOT FOUND THEN RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE='42501'; END IF;
   SELECT * INTO access FROM public.project_client_access WHERE (org_id,project_id,contact_id)=(p_org,p_project,p_target) FOR UPDATE;
   IF FOUND THEN
     IF access.revoked_at IS NULL AND (access.accepted_at IS NOT NULL OR EXISTS(SELECT FROM public.invitations WHERE (org_id,project_id,project_client_access_id)=(p_org,p_project,access.id) AND status='pending' AND expires_at>at_time)) THEN RAISE EXCEPTION 'DUPLICATE_REFERENCE'; END IF;
     UPDATE public.invitations SET status='expired' WHERE (org_id,project_id,project_client_access_id)=(p_org,p_project,access.id) AND status='pending' AND expires_at<=at_time;
     UPDATE public.project_client_access SET role=p_role,granted_by=actor,granted_at=at_time,accepted_by=NULL,accepted_at=NULL,revoked_at=NULL WHERE (org_id,project_id,id)=(p_org,p_project,access.id) RETURNING * INTO access;
   ELSE
     INSERT INTO public.project_client_access(org_id,project_id,id,client_id,contact_id,role,granted_by,granted_at) VALUES(p_org,p_project,gen_random_uuid(),project.client_id,p_target,p_role,actor,at_time) RETURNING * INTO access;
   END IF;
 ELSIF p_op IN ('resend','revoke_invite') THEN
   SELECT * INTO old_invite FROM public.invitations WHERE (org_id,project_id,id)=(p_org,p_project,p_target) AND kind='client' FOR UPDATE;
   IF NOT FOUND OR old_invite.status NOT IN ('pending','expired') THEN RAISE EXCEPTION 'STALE_STATE'; END IF;
   SELECT * INTO STRICT access FROM public.project_client_access WHERE (org_id,project_id,id)=(p_org,p_project,old_invite.project_client_access_id) FOR UPDATE;
   IF access.accepted_at IS NOT NULL OR access.revoked_at IS NOT NULL THEN RAISE EXCEPTION 'STALE_STATE'; END IF;
   SELECT * INTO STRICT contact FROM public.client_contacts WHERE (org_id,client_id,id)=(p_org,access.client_id,access.contact_id) AND status<>'revoked';
   IF old_invite.status='pending' THEN UPDATE public.invitations SET status=CASE WHEN expires_at<=at_time THEN 'expired' ELSE 'revoked' END,revoked_at=CASE WHEN expires_at>at_time THEN at_time END WHERE (org_id,id)=(p_org,old_invite.id); END IF;
   IF p_op='revoke_invite' THEN UPDATE public.project_client_access SET revoked_at=at_time WHERE (org_id,project_id,id)=(p_org,p_project,access.id) RETURNING * INTO access; END IF;
 ELSE
   SELECT * INTO access FROM public.project_client_access WHERE (org_id,project_id,id)=(p_org,p_project,p_target) FOR UPDATE;
   IF NOT FOUND OR access.revoked_at IS NOT NULL OR access.accepted_at IS NULL THEN RAISE EXCEPTION 'STALE_STATE'; END IF;
   IF p_op='role' AND p_guard<>encode(sha256(convert_to(jsonb_build_array(access.role,access.granted_at,access.accepted_at,access.revoked_at)::text,'UTF8')),'hex') THEN RAISE EXCEPTION 'STALE_STATE'; END IF;
   IF p_op='role' AND access.role=p_role THEN RAISE EXCEPTION 'STALE_STATE'; END IF;
   IF p_op='revoke_access' OR p_role='reviewer' THEN UPDATE public.approver_grants SET revoked_at=at_time WHERE (org_id,project_id,access_id)=(p_org,p_project,access.id) AND revoked_at IS NULL; END IF;
   IF p_op='revoke_access' THEN UPDATE public.project_client_access SET revoked_at=at_time WHERE (org_id,project_id,id)=(p_org,p_project,access.id) RETURNING * INTO access;
   ELSE UPDATE public.project_client_access SET role=p_role WHERE (org_id,project_id,id)=(p_org,p_project,access.id) RETURNING * INTO access; END IF;
 END IF;
 IF p_op IN ('invite','resend') THEN
   IF EXISTS(SELECT FROM public.memberships m JOIN public.auth_users u ON u.id=m.user_id WHERE m.org_id=p_org AND m.status='enabled' AND u.email=contact.email) THEN RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE='42501'; END IF;
   INSERT INTO public.invitations(org_id,id,kind,email,intended_user_id,project_id,project_client_access_id,token_digest,expires_at,status,created_by)
   VALUES(p_org,gen_random_uuid(),'client',contact.email,contact.user_id,p_project,access.id,p_digest,at_time+interval '24 hours','pending',actor) RETURNING * INTO invite;
   result_id:=invite.id; result:=jsonb_build_object('id',result_id,'email',invite.email,'deliver',true);
 ELSE result_id:=access.id; result:=jsonb_build_object('id',result_id,'deliver',false); END IF;
 INSERT INTO public.idempotency_records(id,org_id,project_id,actor_user_id,command,operation_key,request_digest,result_type,result_id,result_status,completed_at,expires_at)
 VALUES(operation_id,p_org,p_project,actor,'projects.clientAccess',p_intent::text,request_hash,CASE WHEN p_op IN ('invite','resend') THEN 'invitation' ELSE 'client_access' END,result_id,p_op,at_time,at_time+interval '30 days');
 INSERT INTO public.audit_events(org_id,id,project_id,actor_kind,actor_user_id,actor_role,action,target_type,target_id,occurred_at,correlation_id,outcome,metadata)
 VALUES(p_org,gen_random_uuid(),p_project,'human',actor,caller_role,'projects.clientAccess.'||p_op,'client_access',access.id,at_time,operation_id,'success',jsonb_build_object('result',result,'role',access.role,'reason',p_reason));
 RETURN result;
END $$;
REVOKE ALL ON FUNCTION ordyn_private.project_client_command(uuid,uuid,text,uuid,text,bytea,text,text,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION ordyn_private.project_client_command(uuid,uuid,text,uuid,text,bytea,text,text,uuid) TO business_runtime;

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
    SELECT * INTO STRICT i FROM public.invitations WHERE (org_id,id)=(i.org_id,i.id);
    IF i.status='pending' AND NOT EXISTS(SELECT FROM public.memberships m WHERE m.org_id=i.org_id AND m.user_id=i.created_by AND m.status='enabled' AND
      (m.role IN ('owner','admin') OR (m.role='manager' AND EXISTS(SELECT FROM public.project_agency_access a WHERE (a.org_id,a.project_id,a.membership_id)=(i.org_id,i.project_id,m.id) AND a.revoked_at IS NULL)))) THEN RAISE EXCEPTION 'unavailable'; END IF;
  END IF;
  RETURN QUERY SELECT * FROM ordyn_private.redeem_identity_internal(actor,sid,digest);
END $$;

