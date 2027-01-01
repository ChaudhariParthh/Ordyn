-- Directory metadata transitions preserve published commercial terms; closure and
-- project archive/reopen remain separate commands with their financial gates.
CREATE FUNCTION ordyn_private.directory_update(p_org uuid,p_op text,p_target uuid,p_input jsonb,p_guard text,p_intent uuid)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE actor text:=ordyn_private.context_actor(); caller_role text; member_id uuid; manager_id uuid;
 client_row public.clients; project_row public.projects; currency public.currencies;
 prior public.idempotency_records; request_hash bytea; operation_id uuid:=gen_random_uuid();
 before_state jsonb; after_state jsonb; updated timestamptz; reason text; next_status text;
BEGIN
 IF coalesce(ordyn_private.agency_role(p_org),'') NOT IN ('owner','admin','manager') THEN RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE='42501'; END IF;
 PERFORM ordyn_private.quota_lock(p_org);
 caller_role:=ordyn_private.agency_role(p_org);
 IF coalesce(caller_role,'') NOT IN ('owner','admin','manager') OR NOT ordyn_private.identity_ok(actor,nullif(current_setting('ordyn.session_id',true),''),false) THEN RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE='42501'; END IF;
 IF p_op IS NULL OR p_op NOT IN ('clients.update','clients.archive','clients.restore','projects.updateMetadata','projects.pause','projects.resume') OR p_intent IS NULL OR p_target IS NULL OR p_guard IS NULL OR p_guard !~ '^[a-f0-9]{64}$' OR jsonb_typeof(p_input) IS DISTINCT FROM 'object' THEN RAISE EXCEPTION 'INVALID_INPUT'; END IF;
 SELECT id INTO STRICT member_id FROM public.memberships WHERE org_id=p_org AND user_id=actor AND status='enabled';
 IF p_op LIKE 'clients.%' THEN
   IF nullif(current_setting('ordyn.project_id',true),'') IS NOT NULL THEN RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE='42501'; END IF;
   SELECT * INTO client_row FROM public.clients WHERE (org_id,id)=(p_org,p_target) FOR UPDATE;
   IF NOT FOUND OR NOT ordyn_private.agency_client(p_org,p_target) OR (caller_role='manager' AND NOT EXISTS(SELECT 1 FROM public.projects WHERE org_id=p_org AND client_id=p_target AND manager_membership_id=member_id AND ordyn_private.agency_project(p_org,id))) THEN RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE='42501'; END IF;
   updated:=client_row.updated_at;
 ELSE
   IF NOT ordyn_private.agency_project(p_org,p_target) THEN RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE='42501'; END IF;
   SELECT * INTO STRICT project_row FROM public.projects WHERE (org_id,id)=(p_org,p_target) FOR UPDATE;
   updated:=project_row.updated_at;
 END IF;
 request_hash:=sha256(convert_to(jsonb_build_array(p_target,p_input,p_guard)::text,'UTF8'));
 SELECT * INTO prior FROM public.idempotency_records WHERE org_id=p_org AND project_id IS NULL AND actor_user_id=actor AND command=p_op AND operation_key=p_intent::text;
 IF FOUND THEN
   IF prior.request_digest<>request_hash THEN RAISE EXCEPTION 'IDEMPOTENCY_CONFLICT'; END IF;
   RETURN prior.result_id;
 END IF;
 IF encode(sha256(convert_to(extract(epoch FROM updated)::text,'UTF8')),'hex')<>p_guard THEN RAISE EXCEPTION 'STALE_STATE'; END IF;
 IF NOT ordyn_private.agency_new_work_allowed(p_org) THEN RAISE EXCEPTION 'SUBSCRIPTION_RESTRICTED'; END IF;
 IF p_op IN ('clients.archive','clients.restore','projects.pause','projects.resume') THEN
   reason:=p_input->>'reason';
   IF (p_input-'reason')<>'{}'::jsonb OR reason IS NULL OR length(btrim(reason)) NOT BETWEEN 1 AND 500 THEN RAISE EXCEPTION 'INVALID_INPUT'; END IF;
 END IF;
 IF p_op LIKE 'clients.%' THEN
   before_state:=jsonb_build_object('name',client_row.name,'businessEmail',client_row.business_email,'address',client_row.address,'externalReference',client_row.external_reference,'status',client_row.status);
   IF p_op='clients.update' THEN
     IF client_row.status<>'active' OR (p_input-'name'-'businessEmail'-'address'-'externalReference')<>'{}'::jsonb OR p_input='{}'::jsonb
       OR (p_input?'name' AND (p_input->>'name' IS NULL OR length(btrim(p_input->>'name')) NOT BETWEEN 1 AND 200))
       OR length(coalesce(p_input->>'businessEmail',''))>254 OR (p_input->>'businessEmail' IS NOT NULL AND p_input->>'businessEmail' !~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$')
       OR length(coalesce(p_input->>'address',''))>1000 OR length(coalesce(p_input->>'externalReference',''))>200 THEN RAISE EXCEPTION 'INVALID_INPUT'; END IF;
     UPDATE public.clients SET name=coalesce(p_input->>'name',name),business_email=CASE WHEN p_input?'businessEmail' THEN p_input->>'businessEmail' ELSE business_email END,
       address=CASE WHEN p_input?'address' THEN p_input->>'address' ELSE address END,external_reference=CASE WHEN p_input?'externalReference' THEN p_input->>'externalReference' ELSE external_reference END,
       updated_at=greatest(clock_timestamp(),updated_at+interval '1 microsecond') WHERE (org_id,id)=(p_org,p_target) RETURNING * INTO client_row;
   ELSE
     next_status:=CASE WHEN p_op='clients.archive' THEN 'archived' ELSE 'active' END;
     IF next_status=client_row.status THEN RAISE EXCEPTION 'STALE_STATE'; END IF;
     IF next_status='archived' AND EXISTS(SELECT FROM public.projects WHERE org_id=p_org AND client_id=p_target AND status NOT IN ('completed','archived')) THEN RAISE EXCEPTION 'UNRESOLVED_WORK'; END IF;
     -- A manager cannot alter the status of a shared client with projects outside their authority.
     IF caller_role='manager' AND EXISTS(SELECT FROM public.projects WHERE org_id=p_org AND client_id=p_target AND NOT ordyn_private.agency_project(p_org,id)) THEN RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE='42501'; END IF;
     UPDATE public.clients SET status=next_status,updated_at=greatest(clock_timestamp(),updated_at+interval '1 microsecond') WHERE (org_id,id)=(p_org,p_target) RETURNING * INTO client_row;
   END IF;
   after_state:=jsonb_build_object('name',client_row.name,'businessEmail',client_row.business_email,'address',client_row.address,'externalReference',client_row.external_reference,'status',client_row.status);
 ELSE
   before_state:=jsonb_build_object('title',project_row.title,'description',project_row.description,'plannedStart',project_row.planned_start,'plannedEnd',project_row.planned_end,'currency',project_row.currency_code,'managerId',project_row.manager_membership_id,'status',project_row.status);
   IF p_op='projects.updateMetadata' THEN
     IF project_row.status IN ('completed','archived') OR (p_input-'title'-'description'-'currency'-'plannedStart'-'plannedEnd'-'managerMembershipId')<>'{}'::jsonb OR p_input='{}'::jsonb
       OR (p_input?'title' AND (p_input->>'title' IS NULL OR length(btrim(p_input->>'title')) NOT BETWEEN 1 AND 200)) OR length(coalesce(p_input->>'description',''))>5000 THEN RAISE EXCEPTION 'INVALID_INPUT'; END IF;
     manager_id:=coalesce((p_input->>'managerMembershipId')::uuid,project_row.manager_membership_id);
     IF manager_id<>project_row.manager_membership_id AND (caller_role='manager' OR NOT EXISTS(SELECT FROM public.memberships WHERE (org_id,id)=(p_org,manager_id) AND status='enabled' AND role IN ('owner','admin','manager'))) THEN RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE='42501'; END IF;
     SELECT * INTO currency FROM public.currencies WHERE code=coalesce(p_input->>'currency',project_row.currency_code) AND enabled;
     IF NOT FOUND THEN RAISE EXCEPTION 'INVALID_INPUT'; END IF;
     IF currency.code<>project_row.currency_code AND (project_row.currency_locked_at IS NOT NULL OR EXISTS(SELECT FROM public.scope_versions WHERE org_id=p_org AND project_id=p_target)) THEN RAISE EXCEPTION 'CURRENCY_FROZEN'; END IF;
     UPDATE public.projects SET title=coalesce(p_input->>'title',title),description=CASE WHEN p_input?'description' THEN p_input->>'description' ELSE description END,
       planned_start=CASE WHEN p_input?'plannedStart' THEN (p_input->>'plannedStart')::date ELSE planned_start END,
       planned_end=CASE WHEN p_input?'plannedEnd' THEN (p_input->>'plannedEnd')::date ELSE planned_end END,
       currency_code=currency.code,currency_exponent=currency.exponent,manager_membership_id=manager_id,updated_at=greatest(clock_timestamp(),updated_at+interval '1 microsecond')
     WHERE (org_id,id)=(p_org,p_target) RETURNING * INTO project_row;
     IF manager_id::text<>before_state->>'managerId' THEN
       INSERT INTO public.project_agency_access(org_id,project_id,membership_id,granted_by,granted_at) VALUES(p_org,p_target,manager_id,actor,clock_timestamp())
       ON CONFLICT(org_id,project_id,membership_id) DO UPDATE SET granted_by=EXCLUDED.granted_by,granted_at=EXCLUDED.granted_at,revoked_at=NULL WHERE project_agency_access.revoked_at IS NOT NULL;
     END IF;
   ELSE
     IF (p_op='projects.pause' AND project_row.status<>'active') OR (p_op='projects.resume' AND project_row.status<>'on_hold') THEN RAISE EXCEPTION 'STALE_STATE'; END IF;
     next_status:=CASE WHEN p_op='projects.pause' THEN 'on_hold' ELSE 'active' END;
     UPDATE public.projects SET status=next_status,updated_at=greatest(clock_timestamp(),updated_at+interval '1 microsecond') WHERE (org_id,id)=(p_org,p_target) RETURNING * INTO project_row;
   END IF;
   after_state:=jsonb_build_object('title',project_row.title,'description',project_row.description,'plannedStart',project_row.planned_start,'plannedEnd',project_row.planned_end,'currency',project_row.currency_code,'managerId',project_row.manager_membership_id,'status',project_row.status);
 END IF;
 INSERT INTO public.idempotency_records(id,org_id,actor_user_id,command,operation_key,request_digest,result_type,result_id,result_status,completed_at,expires_at)
 VALUES(operation_id,p_org,actor,p_op,p_intent::text,request_hash,CASE WHEN p_op LIKE 'clients.%' THEN 'client' ELSE 'project' END,p_target,'updated',clock_timestamp(),clock_timestamp()+interval '30 days');
 INSERT INTO public.audit_events(org_id,id,project_id,actor_kind,actor_user_id,actor_role,action,target_type,target_id,occurred_at,correlation_id,outcome,metadata)
 VALUES(p_org,gen_random_uuid(),CASE WHEN p_op LIKE 'projects.%' THEN p_target END,'human',actor,caller_role,p_op,CASE WHEN p_op LIKE 'clients.%' THEN 'client' ELSE 'project' END,p_target,clock_timestamp(),operation_id,'success',jsonb_build_object('before',before_state,'after',after_state,'reason',reason));
 RETURN p_target;
END $$;
REVOKE ALL ON FUNCTION ordyn_private.directory_update(uuid,text,uuid,jsonb,text,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION ordyn_private.directory_update(uuid,text,uuid,jsonb,text,uuid) TO business_runtime;
