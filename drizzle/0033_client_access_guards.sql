-- A monotonic access revision prevents stale role changes even if a role is
-- changed away and back. Replacement links cannot be revoked via obsolete IDs.
ALTER TABLE public.project_client_access ADD COLUMN updated_at timestamptz NOT NULL DEFAULT now();
CREATE FUNCTION ordyn_private.touch_client_access() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS $$
BEGIN NEW.updated_at:=greatest(clock_timestamp(),OLD.updated_at+interval '1 microsecond'); RETURN NEW; END $$;
CREATE TRIGGER client_access_touch BEFORE UPDATE ON public.project_client_access FOR EACH ROW EXECUTE FUNCTION ordyn_private.touch_client_access();
REVOKE ALL ON FUNCTION ordyn_private.touch_client_access() FROM PUBLIC;
CREATE OR REPLACE FUNCTION ordyn_private.project_client_command(p_org uuid,p_project uuid,p_op text,p_target uuid,p_role text,p_digest bytea,p_reason text,p_guard text,p_intent uuid)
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
   IF NOT FOUND OR old_invite.status NOT IN ('pending','expired') OR EXISTS(SELECT FROM public.invitations i WHERE (i.org_id,i.project_id,i.project_client_access_id)=(p_org,p_project,old_invite.project_client_access_id) AND i.id<>old_invite.id AND i.created_at>old_invite.created_at) THEN RAISE EXCEPTION 'STALE_STATE'; END IF;
   SELECT * INTO STRICT access FROM public.project_client_access WHERE (org_id,project_id,id)=(p_org,p_project,old_invite.project_client_access_id) FOR UPDATE;
   IF access.accepted_at IS NOT NULL OR access.revoked_at IS NOT NULL THEN RAISE EXCEPTION 'STALE_STATE'; END IF;
   SELECT * INTO STRICT contact FROM public.client_contacts WHERE (org_id,client_id,id)=(p_org,access.client_id,access.contact_id) AND status<>'revoked';
   IF old_invite.status='pending' THEN UPDATE public.invitations SET status=CASE WHEN expires_at<=at_time THEN 'expired' ELSE 'revoked' END,revoked_at=CASE WHEN expires_at>at_time THEN at_time END WHERE (org_id,id)=(p_org,old_invite.id); END IF;
   IF p_op='revoke_invite' THEN UPDATE public.project_client_access SET revoked_at=at_time WHERE (org_id,project_id,id)=(p_org,p_project,access.id) RETURNING * INTO access; END IF;
 ELSE
   SELECT * INTO access FROM public.project_client_access WHERE (org_id,project_id,id)=(p_org,p_project,p_target) FOR UPDATE;
   IF NOT FOUND OR access.revoked_at IS NOT NULL OR access.accepted_at IS NULL THEN RAISE EXCEPTION 'STALE_STATE'; END IF;
   IF p_op='role' AND p_guard<>encode(sha256(convert_to(extract(epoch FROM access.updated_at)::text,'UTF8')),'hex') THEN RAISE EXCEPTION 'STALE_STATE'; END IF;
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
