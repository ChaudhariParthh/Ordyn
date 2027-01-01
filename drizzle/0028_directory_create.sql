-- Narrow tenant-bound creation commands. Nested client creation and project capacity
-- reservation share one transaction, with a stable receipt for exact retries.
CREATE FUNCTION ordyn_private.directory_create(p_org uuid,p_op text,p_input jsonb,p_intent uuid)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE actor text:=ordyn_private.context_actor(); caller_role text; member_id uuid; manager_id uuid;
 target uuid:=gen_random_uuid(); client_id uuid; client_data jsonb; currency public.currencies;
 prior public.idempotency_records; request_hash bytea; operation_id uuid:=gen_random_uuid(); reservation public.usage_reservations;
 title_value text; start_date date; end_date date;
BEGIN
 IF coalesce(ordyn_private.agency_role(p_org),'') NOT IN ('owner','admin','manager') THEN RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE='42501'; END IF;
 PERFORM ordyn_private.quota_lock(p_org);
 caller_role:=ordyn_private.agency_role(p_org);
 IF coalesce(caller_role,'') NOT IN ('owner','admin','manager') OR nullif(current_setting('ordyn.project_id',true),'') IS NOT NULL THEN RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE='42501'; END IF;
 IF NOT ordyn_private.identity_ok(actor,nullif(current_setting('ordyn.session_id',true),''),false) THEN RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE='42501'; END IF;
 IF p_op NOT IN ('clients.create','projects.create') OR p_intent IS NULL OR jsonb_typeof(p_input) IS DISTINCT FROM 'object' THEN RAISE EXCEPTION 'INVALID_INPUT'; END IF;
 IF p_op='clients.create' AND caller_role='manager' THEN RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE='42501'; END IF;
 SELECT id INTO STRICT member_id FROM public.memberships WHERE org_id=p_org AND user_id=actor AND status='enabled';
 request_hash:=sha256(convert_to(p_input::text,'UTF8'));
 SELECT * INTO prior FROM public.idempotency_records WHERE org_id=p_org AND project_id IS NULL AND actor_user_id=actor AND command=p_op AND operation_key=p_intent::text;
 IF FOUND THEN
   IF prior.request_digest<>request_hash THEN RAISE EXCEPTION 'IDEMPOTENCY_CONFLICT'; END IF;
   IF (p_op='projects.create' AND NOT ordyn_private.agency_project(p_org,prior.result_id)) OR (p_op='clients.create' AND NOT ordyn_private.agency_client(p_org,prior.result_id)) THEN RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE='42501'; END IF;
   RETURN prior.result_id;
 END IF;
 IF NOT ordyn_private.agency_new_work_allowed(p_org) THEN RAISE EXCEPTION 'SUBSCRIPTION_RESTRICTED'; END IF;
 IF p_op='clients.create' THEN client_data:=p_input; client_id:=target;
 ELSE
   IF (p_input-'clientId'-'newClient'-'title'-'description'-'currency'-'plannedStart'-'plannedEnd'-'managerMembershipId')<>'{}'::jsonb THEN RAISE EXCEPTION 'INVALID_INPUT'; END IF;
   IF ((p_input->>'clientId') IS NULL)=((p_input->'newClient') IS NULL) THEN RAISE EXCEPTION 'INVALID_INPUT'; END IF;
   title_value:=p_input->>'title';
   IF title_value IS NULL OR length(btrim(title_value)) NOT BETWEEN 1 AND 200 OR title_value<>btrim(title_value) OR length(coalesce(p_input->>'description',''))>5000 THEN RAISE EXCEPTION 'INVALID_INPUT'; END IF;
   SELECT * INTO currency FROM public.currencies WHERE code=p_input->>'currency' AND enabled;
   IF NOT FOUND THEN RAISE EXCEPTION 'INVALID_INPUT'; END IF;
   start_date:=(p_input->>'plannedStart')::date; end_date:=(p_input->>'plannedEnd')::date;
   IF start_date>end_date THEN RAISE EXCEPTION 'INVALID_INPUT'; END IF;
   manager_id:=coalesce((p_input->>'managerMembershipId')::uuid,member_id);
   IF (caller_role='manager' AND manager_id<>member_id) OR NOT EXISTS(SELECT FROM public.memberships WHERE (org_id,id)=(p_org,manager_id) AND status='enabled' AND role IN ('owner','admin','manager')) THEN RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE='42501'; END IF;
   IF p_input->>'clientId' IS NOT NULL THEN
     client_id:=(p_input->>'clientId')::uuid;
     IF NOT EXISTS(SELECT FROM public.clients c WHERE (c.org_id,c.id)=(p_org,client_id) AND c.status='active' AND (caller_role IN ('owner','admin') OR EXISTS(SELECT FROM public.projects p WHERE p.org_id=p_org AND p.client_id=c.id AND p.manager_membership_id=member_id AND ordyn_private.agency_project(p_org,p.id)))) THEN RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE='42501'; END IF;
   ELSE client_id:=gen_random_uuid(); client_data:=p_input->'newClient'; END IF;
 END IF;
 IF client_data IS NOT NULL THEN
   IF jsonb_typeof(client_data)<>'object' OR (client_data-'name'-'businessEmail'-'address'-'externalReference')<>'{}'::jsonb OR client_data->>'name' IS NULL
     OR length(btrim(client_data->>'name')) NOT BETWEEN 1 AND 200 OR client_data->>'name'<>btrim(client_data->>'name')
     OR length(coalesce(client_data->>'businessEmail',''))>254 OR (client_data->>'businessEmail' IS NOT NULL AND client_data->>'businessEmail' !~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$')
     OR length(coalesce(client_data->>'address',''))>1000 OR length(coalesce(client_data->>'externalReference',''))>200 THEN RAISE EXCEPTION 'INVALID_INPUT'; END IF;
   INSERT INTO public.clients(org_id,id,name,business_email,address,external_reference,status,created_by)
   VALUES(p_org,client_id,client_data->>'name',client_data->>'businessEmail',client_data->>'address',client_data->>'externalReference','active',actor);
   INSERT INTO public.audit_events(org_id,id,actor_kind,actor_user_id,actor_role,action,target_type,target_id,occurred_at,correlation_id,outcome,metadata)
   VALUES(p_org,gen_random_uuid(),'human',actor,caller_role,'clients.create','client',client_id,clock_timestamp(),operation_id,'success',jsonb_build_object('status','active'));
 END IF;
 IF p_op='projects.create' THEN
   INSERT INTO public.projects(org_id,id,client_id,title,description,manager_membership_id,currency_code,currency_exponent,planned_start,planned_end,status,created_by)
   VALUES(p_org,target,client_id,title_value,p_input->>'description',manager_id,currency.code,currency.exponent,start_date,end_date,'draft',actor);
   INSERT INTO public.project_agency_access(org_id,project_id,membership_id,granted_by,granted_at) VALUES(p_org,target,manager_id,actor,clock_timestamp());
   reservation:=ordyn_private.quota_reserve(p_org,'project',target,NULL,1,operation_id::text,NULL);
   PERFORM ordyn_private.quota_finalize(p_org,reservation.id,'committed');
   INSERT INTO public.audit_events(org_id,id,project_id,actor_kind,actor_user_id,actor_role,action,target_type,target_id,occurred_at,correlation_id,outcome,metadata)
   VALUES(p_org,gen_random_uuid(),target,'human',actor,caller_role,p_op,'project',target,clock_timestamp(),operation_id,'success',jsonb_build_object('status','draft','managerId',manager_id,'clientId',client_id));
 END IF;
 INSERT INTO public.idempotency_records(id,org_id,actor_user_id,command,operation_key,request_digest,result_type,result_id,result_status,completed_at,expires_at)
 VALUES(operation_id,p_org,actor,p_op,p_intent::text,request_hash,CASE WHEN p_op='clients.create' THEN 'client' ELSE 'project' END,target,'created',clock_timestamp(),clock_timestamp()+interval '30 days');
 RETURN target;
END $$;
REVOKE ALL ON FUNCTION ordyn_private.directory_create(uuid,text,jsonb,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION ordyn_private.directory_create(uuid,text,jsonb,uuid) TO business_runtime;
