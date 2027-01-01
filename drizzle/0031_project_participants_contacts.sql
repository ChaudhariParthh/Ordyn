-- Tenant/project-scoped assignment and contact management. No direct table writes
-- are granted to the business runtime.
CREATE FUNCTION ordyn_private.project_participants(p_org uuid,p_project uuid)
RETURNS TABLE(id uuid,name text,role text,assigned boolean,accountable boolean)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
 SELECT m.id,u.name,m.role,a.revoked_at IS NULL AND a.membership_id IS NOT NULL,p.manager_membership_id=m.id
 FROM public.projects p JOIN public.memberships m ON m.org_id=p.org_id
 JOIN public.auth_users u ON u.id=m.user_id LEFT JOIN public.project_agency_access a ON (a.org_id,a.project_id,a.membership_id)=(p.org_id,p.id,m.id)
 WHERE (p.org_id,p.id)=(p_org,p_project) AND ordyn_private.agency_project(p_org,p_project)
 AND ordyn_private.agency_role(p_org) IN ('owner','admin','manager') AND m.status='enabled'
 AND (ordyn_private.agency_role(p_org) IN ('owner','admin') OR m.role='contributor' OR a.membership_id IS NOT NULL)
 ORDER BY lower(u.name),m.id LIMIT 51
$$;
CREATE FUNCTION ordyn_private.project_assignment_command(p_org uuid,p_project uuid,p_member uuid,p_assign boolean,p_reason text,p_intent uuid)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE actor text:=ordyn_private.context_actor(); caller_role text; member public.memberships; project public.projects; prior public.idempotency_records; request_hash bytea; operation_id uuid:=gen_random_uuid();
BEGIN
 IF NOT ordyn_private.agency_project(p_org,p_project) OR coalesce(ordyn_private.agency_role(p_org),'') NOT IN ('owner','admin','manager') THEN RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE='42501'; END IF;
 PERFORM ordyn_private.quota_lock(p_org);
 caller_role:=ordyn_private.agency_role(p_org);
 IF NOT ordyn_private.agency_project(p_org,p_project) OR coalesce(caller_role,'') NOT IN ('owner','admin','manager') THEN RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE='42501'; END IF;
 SELECT * INTO STRICT project FROM public.projects WHERE (org_id,id)=(p_org,p_project) FOR UPDATE;
 SELECT * INTO member FROM public.memberships WHERE (org_id,id)=(p_org,p_member) AND status='enabled';
 IF NOT FOUND OR (caller_role='manager' AND member.role<>'contributor') OR (NOT p_assign AND project.manager_membership_id=p_member) THEN RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE='42501'; END IF;
 IF p_intent IS NULL OR p_assign IS NULL OR (NOT p_assign AND (p_reason IS NULL OR length(btrim(p_reason)) NOT BETWEEN 1 AND 500)) THEN RAISE EXCEPTION 'INVALID_INPUT'; END IF;
 request_hash:=sha256(convert_to(jsonb_build_array(p_member,p_assign,p_reason)::text,'UTF8'));
 SELECT * INTO prior FROM public.idempotency_records WHERE org_id=p_org AND project_id=p_project AND actor_user_id=actor AND command='projects.agencyAccess' AND operation_key=p_intent::text;
 IF FOUND THEN IF prior.request_digest<>request_hash THEN RAISE EXCEPTION 'IDEMPOTENCY_CONFLICT'; END IF; RETURN prior.result_id; END IF;
 IF NOT ordyn_private.agency_new_work_allowed(p_org) AND p_assign THEN RAISE EXCEPTION 'SUBSCRIPTION_RESTRICTED'; END IF;
 IF p_assign THEN
   INSERT INTO public.project_agency_access(org_id,project_id,membership_id,granted_by,granted_at) VALUES(p_org,p_project,p_member,actor,clock_timestamp())
   ON CONFLICT(org_id,project_id,membership_id) DO UPDATE SET granted_by=EXCLUDED.granted_by,granted_at=EXCLUDED.granted_at,revoked_at=NULL WHERE project_agency_access.revoked_at IS NOT NULL;
 ELSE
   UPDATE public.project_agency_access SET revoked_at=clock_timestamp() WHERE (org_id,project_id,membership_id)=(p_org,p_project,p_member) AND revoked_at IS NULL;
 END IF;
 IF NOT FOUND THEN RAISE EXCEPTION 'STALE_STATE'; END IF;
 INSERT INTO public.idempotency_records(id,org_id,project_id,actor_user_id,command,operation_key,request_digest,result_type,result_id,result_status,completed_at,expires_at)
 VALUES(operation_id,p_org,p_project,actor,'projects.agencyAccess',p_intent::text,request_hash,'membership',p_member,CASE WHEN p_assign THEN 'assigned' ELSE 'revoked' END,clock_timestamp(),clock_timestamp()+interval '30 days');
 INSERT INTO public.audit_events(org_id,id,project_id,actor_kind,actor_user_id,actor_role,action,target_type,target_id,occurred_at,correlation_id,outcome,metadata)
 VALUES(p_org,gen_random_uuid(),p_project,'human',actor,caller_role,CASE WHEN p_assign THEN 'projects.assignAgency' ELSE 'projects.revokeAgency' END,'membership',p_member,clock_timestamp(),operation_id,'success',jsonb_build_object('reason',p_reason));
 RETURN p_member;
END $$;
CREATE FUNCTION ordyn_private.contact_command(p_org uuid,p_client uuid,p_contact uuid,p_op text,p_input jsonb,p_guard text,p_intent uuid)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE actor text:=ordyn_private.context_actor(); caller_role text; target public.client_contacts; prior public.idempotency_records; request_hash bytea; operation_id uuid:=gen_random_uuid(); at_time timestamptz; name_value text; email_value text; reason text; target_id uuid:=coalesce(p_contact,gen_random_uuid()); before_state jsonb;
BEGIN
 IF coalesce(ordyn_private.agency_role(p_org),'') NOT IN ('owner','admin','manager') OR NOT ordyn_private.agency_client(p_org,p_client) THEN RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE='42501'; END IF;
 PERFORM ordyn_private.quota_lock(p_org);
 caller_role:=ordyn_private.agency_role(p_org);
 IF coalesce(caller_role,'') NOT IN ('owner','admin','manager') OR NOT ordyn_private.agency_client(p_org,p_client) OR nullif(current_setting('ordyn.project_id',true),'') IS NOT NULL THEN RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE='42501'; END IF;
 IF caller_role='manager' AND NOT EXISTS(SELECT FROM public.projects p JOIN public.memberships m ON (p.org_id,p.manager_membership_id)=(m.org_id,m.id) WHERE p.org_id=p_org AND p.client_id=p_client AND m.user_id=actor AND ordyn_private.agency_project(p_org,p.id)) THEN RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE='42501'; END IF;
 IF p_op IS NULL OR p_op NOT IN ('add','update','revoke') OR p_intent IS NULL OR jsonb_typeof(p_input) IS DISTINCT FROM 'object' OR ((p_op='add')<>(p_contact IS NULL)) THEN RAISE EXCEPTION 'INVALID_INPUT'; END IF;
 IF NOT EXISTS(SELECT FROM public.clients WHERE (org_id,id)=(p_org,p_client) AND status='active') AND p_op<>'revoke' THEN RAISE EXCEPTION 'INVALID_INPUT'; END IF;
 request_hash:=sha256(convert_to(jsonb_build_array(p_client,p_contact,p_op,p_input,p_guard)::text,'UTF8'));
 SELECT * INTO prior FROM public.idempotency_records WHERE org_id=p_org AND project_id IS NULL AND actor_user_id=actor AND command='clients.contact' AND operation_key=p_intent::text;
 IF FOUND THEN IF prior.request_digest<>request_hash THEN RAISE EXCEPTION 'IDEMPOTENCY_CONFLICT'; END IF; RETURN prior.result_id; END IF;
 IF NOT ordyn_private.agency_new_work_allowed(p_org) AND p_op<>'revoke' THEN RAISE EXCEPTION 'SUBSCRIPTION_RESTRICTED'; END IF;
 IF p_op<>'add' THEN
   SELECT * INTO target FROM public.client_contacts WHERE (org_id,client_id,id)=(p_org,p_client,p_contact) FOR UPDATE;
   IF NOT FOUND THEN RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE='42501'; END IF;
   IF target.status='revoked' OR (p_op='update' AND (p_guard IS NULL OR p_guard<>encode(sha256(convert_to(extract(epoch FROM target.updated_at)::text,'UTF8')),'hex'))) THEN RAISE EXCEPTION 'STALE_STATE'; END IF;
   IF caller_role='manager' AND EXISTS(SELECT FROM public.project_client_access a WHERE (a.org_id,a.client_id,a.contact_id)=(p_org,p_client,p_contact) AND a.revoked_at IS NULL AND NOT ordyn_private.agency_project(p_org,a.project_id)) THEN RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE='42501'; END IF;
   before_state:=jsonb_build_object('name',target.name,'email',target.email,'status',target.status);
 END IF;
 at_time:=clock_timestamp();
 IF p_op IN ('add','update') THEN
   name_value:=coalesce(p_input->>'name',target.name); email_value:=coalesce(p_input->>'email',target.email);
   IF (p_input-'name'-'email')<>'{}'::jsonb OR name_value IS NULL OR length(btrim(name_value)) NOT BETWEEN 1 AND 200 OR email_value IS NULL OR length(email_value)>254 OR email_value<>lower(btrim(email_value)) OR email_value !~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$' THEN RAISE EXCEPTION 'INVALID_INPUT'; END IF;
   IF p_op='update' AND email_value<>target.email AND (target.user_id IS NOT NULL OR EXISTS(SELECT FROM public.project_client_access WHERE (org_id,client_id,contact_id)=(p_org,p_client,target.id))) THEN RAISE EXCEPTION 'IDENTITY_LINKED'; END IF;
   IF EXISTS(SELECT FROM public.client_contacts WHERE (org_id,client_id,email)=(p_org,p_client,email_value) AND id<>target_id) THEN RAISE EXCEPTION 'DUPLICATE_REFERENCE'; END IF;
   IF p_op='add' THEN INSERT INTO public.client_contacts(org_id,id,client_id,email,name,status,created_by) VALUES(p_org,target_id,p_client,email_value,name_value,'invited',actor) RETURNING * INTO target;
   ELSE UPDATE public.client_contacts SET name=name_value,email=email_value,updated_at=greatest(at_time,updated_at+interval '1 microsecond') WHERE (org_id,id)=(p_org,target_id) RETURNING * INTO target; END IF;
 ELSE
   reason:=p_input->>'reason'; IF (p_input-'reason')<>'{}'::jsonb OR reason IS NULL OR length(btrim(reason)) NOT BETWEEN 1 AND 500 THEN RAISE EXCEPTION 'INVALID_INPUT'; END IF;
   UPDATE public.approver_grants g SET revoked_at=at_time FROM public.project_client_access a WHERE (g.org_id,g.project_id,g.access_id)=(a.org_id,a.project_id,a.id) AND (a.org_id,a.client_id,a.contact_id)=(p_org,p_client,target_id) AND g.revoked_at IS NULL;
   UPDATE public.invitations i SET status='revoked',revoked_at=at_time FROM public.project_client_access a WHERE (i.org_id,i.project_id,i.project_client_access_id)=(a.org_id,a.project_id,a.id) AND (a.org_id,a.client_id,a.contact_id)=(p_org,p_client,target_id) AND i.status='pending';
   UPDATE public.project_client_access SET revoked_at=at_time WHERE (org_id,client_id,contact_id)=(p_org,p_client,target_id) AND revoked_at IS NULL;
   UPDATE public.client_contacts SET status='revoked',updated_at=greatest(at_time,updated_at+interval '1 microsecond') WHERE (org_id,id)=(p_org,target_id) RETURNING * INTO target;
 END IF;
 INSERT INTO public.idempotency_records(id,org_id,actor_user_id,command,operation_key,request_digest,result_type,result_id,result_status,completed_at,expires_at)
 VALUES(operation_id,p_org,actor,'clients.contact',p_intent::text,request_hash,'client_contact',target_id,target.status,at_time,at_time+interval '30 days');
 INSERT INTO public.audit_events(org_id,id,actor_kind,actor_user_id,actor_role,action,target_type,target_id,occurred_at,correlation_id,outcome,metadata)
 VALUES(p_org,gen_random_uuid(),'human',actor,caller_role,'clients.contact.'||p_op,'client_contact',target_id,at_time,operation_id,'success',jsonb_build_object('before',before_state,'after',jsonb_build_object('name',target.name,'email',target.email,'status',target.status),'reason',reason));
 RETURN target_id;
END $$;
REVOKE ALL ON FUNCTION ordyn_private.project_participants(uuid,uuid),ordyn_private.project_assignment_command(uuid,uuid,uuid,boolean,text,uuid),ordyn_private.contact_command(uuid,uuid,uuid,text,jsonb,text,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION ordyn_private.project_participants(uuid,uuid),ordyn_private.project_assignment_command(uuid,uuid,uuid,boolean,text,uuid),ordyn_private.contact_command(uuid,uuid,uuid,text,jsonb,text,uuid) TO business_runtime;
