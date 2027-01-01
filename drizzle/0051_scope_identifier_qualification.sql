CREATE OR REPLACE FUNCTION ordyn_private.save_scope_draft(p_org uuid,p_project uuid,p_scope uuid,p_based uuid,p_doc jsonb,p_guard text,p_intent uuid) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE p public.projects; s public.scope_versions; actor text:=ordyn_private.context_actor(); item jsonb; row_no integer:=0; deliverable uuid; obligation uuid; stable_no integer; new_scope uuid:=coalesce(p_scope,gen_random_uuid()); prior public.idempotency_records; request_hash bytea; operation_id uuid:=gen_random_uuid(); unlimited boolean; allowance integer; before_hash text;
BEGIN
 p:=ordyn_private.scope_edit_lock(p_org,p_project);
 IF p_intent IS NULL OR jsonb_typeof(p_doc) IS DISTINCT FROM 'object' OR octet_length(p_doc::text)>262144 OR (p_doc-'summary'-'inclusions'-'exclusions'-'dependencies'-'agreedStart'-'agreedEnd'-'totalNet'-'deliverables')<>'{}'::jsonb
 OR NOT (p_doc ?& ARRAY['summary','inclusions','exclusions','dependencies','agreedStart','agreedEnd','totalNet','deliverables']) OR coalesce(p_doc->>'totalNet','')!~'^(0|[1-9][0-9]{0,19})$'
 OR jsonb_typeof(p_doc->'deliverables') IS DISTINCT FROM 'array' OR jsonb_array_length(p_doc->'deliverables')>200 OR (p_scope IS NOT NULL AND p_based IS NOT NULL) THEN RAISE EXCEPTION 'INVALID_INPUT'; END IF;
 IF EXISTS(SELECT FROM jsonb_each(p_doc) x WHERE x.key IN ('summary','inclusions','exclusions','dependencies') AND (jsonb_typeof(x.value)<>'string' OR octet_length(x.value#>>'{}')>32768)) THEN RAISE EXCEPTION 'INVALID_INPUT'; END IF;
 request_hash:=sha256(convert_to(jsonb_build_array(p_scope,p_based,p_doc,p_guard)::text,'UTF8'));
 SELECT * INTO prior FROM public.idempotency_records WHERE org_id=p_org AND project_id=p_project AND actor_user_id=actor AND command='scopes.saveDraft' AND operation_key=p_intent::text;
 IF FOUND THEN IF prior.request_digest<>request_hash THEN RAISE EXCEPTION 'IDEMPOTENCY_CONFLICT'; END IF;RETURN prior.result_id; END IF;
 IF p.effective_scope_id IS NOT NULL OR p.status NOT IN ('draft','awaiting_scope') OR NOT ordyn_private.agency_new_work_allowed(p_org) THEN RAISE EXCEPTION 'RESTRICTED'; END IF;
 IF p_scope IS NULL THEN
   IF p_based IS NOT NULL AND NOT EXISTS(SELECT FROM public.scope_versions WHERE (org_id,project_id,id)=(p_org,p_project,p_based) AND status IN ('draft','rejected','changes_requested','withdrawn','superseded')) THEN RAISE EXCEPTION 'STALE_STATE'; END IF;
   INSERT INTO public.scope_versions(org_id,project_id,id,version_no,predecessor_id,status,summary,inclusions,exclusions,dependencies,agreed_start,agreed_end,total_net,currency_code,currency_exponent,canonical_version,created_by)
   VALUES(p_org,p_project,new_scope,p.next_scope_version,p_based,'draft',p_doc->>'summary',p_doc->>'inclusions',p_doc->>'exclusions',p_doc->>'dependencies',(p_doc->>'agreedStart')::date,(p_doc->>'agreedEnd')::date,(p_doc->>'totalNet')::numeric,p.currency_code,p.currency_exponent,1,actor);
   UPDATE public.projects SET next_scope_version=next_scope_version+1,updated_at=clock_timestamp() WHERE (org_id,projects.id)=(p_org,p_project);
 ELSE
   SELECT * INTO s FROM public.scope_versions v WHERE (v.org_id,v.project_id,v.id)=(p_org,p_project,p_scope) FOR UPDATE;
   before_hash:=ordyn_private.scope_guard(p_org,p_project,p_scope);
   IF NOT FOUND OR s.status<>'draft' OR p_guard IS DISTINCT FROM before_hash THEN RAISE EXCEPTION 'STALE_STATE'; END IF;
   UPDATE public.scope_versions v SET summary=p_doc->>'summary',inclusions=p_doc->>'inclusions',exclusions=p_doc->>'exclusions',dependencies=p_doc->>'dependencies',agreed_start=(p_doc->>'agreedStart')::date,agreed_end=(p_doc->>'agreedEnd')::date,total_net=(p_doc->>'totalNet')::numeric WHERE (v.org_id,v.project_id,v.id)=(p_org,p_project,p_scope);
   DELETE FROM public.scope_deliverables WHERE (org_id,project_id,scope_version_id)=(p_org,p_project,p_scope);
 END IF;
 FOR item IN SELECT value FROM jsonb_array_elements(p_doc->'deliverables') LOOP
   IF jsonb_typeof(item)<>'object' OR (item-'deliverableId'-'position'-'name'-'description'-'acceptanceCriteria'-'inclusions'-'exclusions'-'dependencies'-'required'-'included'-'dueDate'-'revisionLimit'-'revisionUnlimited')<>'{}'::jsonb
   OR NOT(item ?& ARRAY['position','name','description','acceptanceCriteria','inclusions','exclusions','dependencies','required','included','dueDate','revisionLimit','revisionUnlimited'])
   OR item->>'position' IS DISTINCT FROM row_no::text OR coalesce(length(btrim(item->>'name')),0) NOT BETWEEN 1 AND 200
   OR EXISTS(SELECT FROM jsonb_each(item) x WHERE x.key IN ('name','description','acceptanceCriteria','inclusions','exclusions','dependencies') AND (jsonb_typeof(x.value)<>'string' OR octet_length(x.value#>>'{}')>32768))
   OR jsonb_typeof(item->'required')<>'boolean' OR jsonb_typeof(item->'included')<>'boolean' OR jsonb_typeof(item->'revisionUnlimited')<>'boolean' THEN RAISE EXCEPTION 'INVALID_INPUT'; END IF;
   unlimited:=(item->>'revisionUnlimited')::boolean;
   IF (unlimited AND item->>'revisionLimit' IS NOT NULL) OR (NOT unlimited AND coalesce(item->>'revisionLimit','')!~'^(0|[1-9][0-9]{0,8})$') THEN RAISE EXCEPTION 'INVALID_INPUT'; END IF;
   allowance:=(item->>'revisionLimit')::integer;
   deliverable:=(item->>'deliverableId')::uuid;
   IF deliverable IS NULL THEN
     deliverable:=gen_random_uuid();obligation:=gen_random_uuid();SELECT coalesce(max(stable_number),0)+1 INTO stable_no FROM public.deliverables WHERE org_id=p_org AND project_id=p_project;
     INSERT INTO public.deliverables(org_id,project_id,id,stable_number,created_by) VALUES(p_org,p_project,deliverable,stable_no,actor);
     INSERT INTO public.review_obligations(org_id,project_id,id,deliverable_id,obligation_no,state) VALUES(p_org,p_project,obligation,deliverable,1,'planned');
   ELSE
     SELECT o.id INTO obligation FROM public.review_obligations o WHERE (o.org_id,o.project_id,o.deliverable_id)=(p_org,p_project,deliverable) AND o.obligation_no=1 AND NOT o.operative AND o.state='planned';
     IF NOT FOUND THEN RAISE EXCEPTION 'INVALID_REFERENCE'; END IF;
   END IF;
   INSERT INTO public.scope_deliverables(org_id,project_id,scope_version_id,deliverable_id,obligation_id,sort_order,name,description,acceptance_criteria,inclusions,exclusions,dependencies,required,included,due_date,revision_limit,revision_unlimited)
   VALUES(p_org,p_project,new_scope,deliverable,obligation,row_no,item->>'name',item->>'description',item->>'acceptanceCriteria',item->>'inclusions',item->>'exclusions',item->>'dependencies',(item->>'required')::boolean,(item->>'included')::boolean,(item->>'dueDate')::date,allowance,unlimited);
   row_no:=row_no+1;
 END LOOP;
 IF octet_length(ordyn_private.scope_document(p_org,p_project,new_scope)::text)>262144 THEN RAISE EXCEPTION 'DOCUMENT_TOO_LARGE'; END IF;
 INSERT INTO public.idempotency_records(id,org_id,project_id,actor_user_id,command,operation_key,request_digest,result_type,result_id,result_status,completed_at,expires_at)
 VALUES(operation_id,p_org,p_project,actor,'scopes.saveDraft',p_intent::text,request_hash,'scope',new_scope,'draft',clock_timestamp(),clock_timestamp()+interval '30 days');
 INSERT INTO public.audit_events(org_id,id,project_id,actor_kind,actor_user_id,actor_role,action,target_type,target_id,occurred_at,correlation_id,outcome,metadata)
 VALUES(p_org,gen_random_uuid(),p_project,'human',actor,ordyn_private.agency_role(p_org),'scope.draft.saved','scope',new_scope,clock_timestamp(),operation_id,'success',jsonb_build_object('previousDigest',before_hash,'digest',ordyn_private.scope_guard(p_org,p_project,new_scope)));
 RETURN new_scope;
END $$;
