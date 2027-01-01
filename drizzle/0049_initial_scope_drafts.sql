-- Canonical format v1: ordered stable deliverable/obligation identity, exact
-- integer minor units, frozen dates/currency, and no mutable state or actor data.
CREATE FUNCTION ordyn_private.scope_document(p_org uuid,p_project uuid,p_scope uuid) RETURNS jsonb
LANGUAGE sql STABLE SET search_path=pg_catalog,public AS $$
 SELECT jsonb_build_object('canonicalVersion',s.canonical_version,'scopeId',s.id,'versionNo',s.version_no,'currency',s.currency_code,'exponent',s.currency_exponent,
 'summary',s.summary,'inclusions',s.inclusions,'exclusions',s.exclusions,'dependencies',s.dependencies,'agreedStart',s.agreed_start,'agreedEnd',s.agreed_end,'totalNet',s.total_net::text,
 'deliverables',coalesce((SELECT jsonb_agg(jsonb_build_object('deliverableId',d.deliverable_id,'obligationId',d.obligation_id,'position',d.sort_order,'name',d.name,'description',d.description,'acceptanceCriteria',d.acceptance_criteria,'inclusions',d.inclusions,'exclusions',d.exclusions,'dependencies',d.dependencies,'required',d.required,'included',d.included,'dueDate',d.due_date,'revisionLimit',d.revision_limit,'revisionUnlimited',d.revision_unlimited) ORDER BY d.sort_order,d.deliverable_id) FROM public.scope_deliverables d WHERE (d.org_id,d.project_id,d.scope_version_id)=(s.org_id,s.project_id,s.id)),'[]'::jsonb))
 FROM public.scope_versions s WHERE (s.org_id,s.project_id,s.id)=(p_org,p_project,p_scope)
$$;
CREATE FUNCTION ordyn_private.scope_guard(p_org uuid,p_project uuid,p_scope uuid) RETURNS text
LANGUAGE sql STABLE SET search_path=pg_catalog,public AS $$ SELECT encode(sha256(convert_to(ordyn_private.scope_document(p_org,p_project,p_scope)::text,'UTF8')),'hex') $$;
CREATE FUNCTION ordyn_private.scope_edit_lock(p_org uuid,p_project uuid) RETURNS public.projects
LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
DECLARE p public.projects;
BEGIN
 IF coalesce(ordyn_private.agency_role(p_org),'') NOT IN ('owner','admin','manager') OR NOT ordyn_private.agency_project(p_org,p_project) THEN RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE='42501'; END IF;
 PERFORM ordyn_private.quota_lock(p_org);
 IF coalesce(ordyn_private.agency_role(p_org),'') NOT IN ('owner','admin','manager') OR NOT ordyn_private.agency_project(p_org,p_project) THEN RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE='42501'; END IF;
 SELECT * INTO STRICT p FROM public.projects WHERE (org_id,id)=(p_org,p_project) FOR UPDATE;
 RETURN p;
END $$;
CREATE FUNCTION ordyn_private.save_scope_draft(p_org uuid,p_project uuid,p_scope uuid,p_based uuid,p_doc jsonb,p_guard text,p_intent uuid) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE p public.projects; s public.scope_versions; actor text:=ordyn_private.context_actor(); item jsonb; row_no integer:=0; deliverable uuid; obligation uuid; stable_no integer; id uuid:=coalesce(p_scope,gen_random_uuid()); prior public.idempotency_records; request_hash bytea; operation_id uuid:=gen_random_uuid(); unlimited boolean; allowance integer; before_hash text;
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
   VALUES(p_org,p_project,id,p.next_scope_version,p_based,'draft',p_doc->>'summary',p_doc->>'inclusions',p_doc->>'exclusions',p_doc->>'dependencies',(p_doc->>'agreedStart')::date,(p_doc->>'agreedEnd')::date,(p_doc->>'totalNet')::numeric,p.currency_code,p.currency_exponent,1,actor);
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
   VALUES(p_org,p_project,id,deliverable,obligation,row_no,item->>'name',item->>'description',item->>'acceptanceCriteria',item->>'inclusions',item->>'exclusions',item->>'dependencies',(item->>'required')::boolean,(item->>'included')::boolean,(item->>'dueDate')::date,allowance,unlimited);
   row_no:=row_no+1;
 END LOOP;
 IF octet_length(ordyn_private.scope_document(p_org,p_project,id)::text)>262144 THEN RAISE EXCEPTION 'DOCUMENT_TOO_LARGE'; END IF;
 INSERT INTO public.idempotency_records(id,org_id,project_id,actor_user_id,command,operation_key,request_digest,result_type,result_id,result_status,completed_at,expires_at)
 VALUES(operation_id,p_org,p_project,actor,'scopes.saveDraft',p_intent::text,request_hash,'scope',id,'draft',clock_timestamp(),clock_timestamp()+interval '30 days');
 INSERT INTO public.audit_events(org_id,id,project_id,actor_kind,actor_user_id,actor_role,action,target_type,target_id,occurred_at,correlation_id,outcome,metadata)
 VALUES(p_org,gen_random_uuid(),p_project,'human',actor,ordyn_private.agency_role(p_org),'scope.draft.saved','scope',id,clock_timestamp(),operation_id,'success',jsonb_build_object('previousDigest',before_hash,'digest',ordyn_private.scope_guard(p_org,p_project,id)));
 RETURN id;
END $$;
CREATE FUNCTION ordyn_private.publish_scope(p_org uuid,p_project uuid,p_scope uuid,p_digest text,p_supersede uuid,p_intent uuid) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE p public.projects; s public.scope_versions; current_review public.review_requests; approver public.approver_grants; prior public.idempotency_records; actor text:=ordyn_private.context_actor(); op uuid:=gen_random_uuid(); review uuid:=gen_random_uuid(); request_hash bytea; at_time timestamptz; event_id uuid:=gen_random_uuid();
BEGIN
 p:=ordyn_private.scope_edit_lock(p_org,p_project);
 IF p_intent IS NULL OR p_digest IS NULL OR p_digest!~'^[a-f0-9]{64}$' THEN RAISE EXCEPTION 'INVALID_INPUT'; END IF;
 request_hash:=sha256(convert_to(jsonb_build_array(p_scope,p_digest,p_supersede)::text,'UTF8'));
 SELECT * INTO prior FROM public.idempotency_records WHERE org_id=p_org AND project_id=p_project AND actor_user_id=actor AND command='scopes.publish' AND operation_key=p_intent::text;
 IF FOUND THEN IF prior.request_digest<>request_hash THEN RAISE EXCEPTION 'IDEMPOTENCY_CONFLICT'; END IF;RETURN prior.result_id; END IF;
 IF p.effective_scope_id IS NOT NULL OR p.status NOT IN ('draft','awaiting_scope') OR NOT ordyn_private.agency_new_work_allowed(p_org) THEN RAISE EXCEPTION 'RESTRICTED'; END IF;
 SELECT * INTO s FROM public.scope_versions WHERE (org_id,project_id,id)=(p_org,p_project,p_scope) FOR UPDATE;
 IF NOT FOUND OR s.status<>'draft' OR p_digest<>ordyn_private.scope_guard(p_org,p_project,p_scope) THEN RAISE EXCEPTION 'STALE_VERSION'; END IF;
 IF length(btrim(s.summary))=0 OR length(btrim(s.inclusions))=0 OR length(btrim(s.exclusions))=0 OR s.agreed_start IS NULL OR s.agreed_end IS NULL
 OR NOT EXISTS(SELECT FROM public.scope_deliverables WHERE (org_id,project_id,scope_version_id)=(p_org,p_project,p_scope) AND included)
 OR EXISTS(SELECT FROM public.scope_deliverables WHERE (org_id,project_id,scope_version_id)=(p_org,p_project,p_scope) AND included AND (length(btrim(name))=0 OR length(btrim(acceptance_criteria))=0 OR due_date>s.agreed_end OR due_date<s.agreed_start)) THEN RAISE EXCEPTION 'INCOMPLETE_SCOPE'; END IF;
 at_time:=clock_timestamp();
 SELECT g.* INTO approver FROM public.approver_grants g JOIN public.project_client_access a ON (g.org_id,g.project_id,g.access_id)=(a.org_id,a.project_id,a.id) JOIN public.client_contacts c ON (a.org_id,a.client_id,a.contact_id)=(c.org_id,c.client_id,c.id)
 JOIN public.auth_users u ON u.id=g.user_id LEFT JOIN public.user_settings us ON us.user_id=u.id
 WHERE (g.org_id,g.project_id)=(p_org,p_project) AND g.designation='scope_commercial' AND g.revoked_at IS NULL AND g.effective_at<=at_time AND (g.expires_at IS NULL OR g.expires_at>at_time) AND a.role='approver' AND a.accepted_by=g.user_id AND a.revoked_at IS NULL AND c.user_id=g.user_id AND c.status='active' AND u.email_verified AND coalesce(us.account_state,'active')='active'
 AND NOT EXISTS(SELECT FROM public.memberships WHERE org_id=p_org AND user_id=g.user_id AND status='enabled');
 IF NOT FOUND THEN RAISE EXCEPTION 'APPROVER_REQUIRED'; END IF;
 SELECT * INTO current_review FROM public.review_requests WHERE org_id=p_org AND project_id=p_project AND kind='scope' AND state='pending' FOR UPDATE;
 IF current_review.id IS DISTINCT FROM p_supersede THEN RAISE EXCEPTION 'CHANGE_CONFLICT'; END IF;
 IF current_review.id IS NOT NULL THEN
   UPDATE public.review_requests SET state='superseded',closed_at=at_time,closed_reason='Replaced by a new proposal' WHERE (org_id,project_id,id)=(p_org,p_project,current_review.id);
   UPDATE public.scope_versions SET status='superseded' WHERE (org_id,project_id,id)=(p_org,p_project,current_review.scope_version_id);
 END IF;
 UPDATE public.scope_versions SET status='pending',terms_hash=decode(p_digest,'hex'),published_at=at_time WHERE (org_id,project_id,id)=(p_org,p_project,p_scope);
 INSERT INTO public.review_requests(org_id,project_id,id,kind,scope_version_id,state,published_at,created_by) VALUES(p_org,p_project,review,'scope',p_scope,'pending',at_time,actor);
 UPDATE public.projects SET status='awaiting_scope',currency_locked_at=coalesce(currency_locked_at,at_time),updated_at=at_time WHERE (org_id,id)=(p_org,p_project);
 INSERT INTO public.idempotency_records(id,org_id,project_id,actor_user_id,command,operation_key,request_digest,result_type,result_id,result_status,completed_at,expires_at)
 VALUES(op,p_org,p_project,actor,'scopes.publish',p_intent::text,request_hash,'review',review,'pending',at_time,at_time+interval '30 days');
 INSERT INTO public.audit_events(org_id,id,project_id,actor_kind,actor_user_id,actor_role,action,target_type,target_id,target_version,occurred_at,correlation_id,outcome,evidence_digest,metadata)
 VALUES(p_org,event_id,p_project,'human',actor,ordyn_private.agency_role(p_org),'scope.published','scope',p_scope,s.version_no,at_time,op,'success',decode(p_digest,'hex'),jsonb_build_object('reviewId',review,'supersededReviewId',current_review.id));
 INSERT INTO public.notifications(org_id,id,project_id,recipient_user_id,audience,type,source_event_id,dedupe_key,target_kind,target_id)
 VALUES(p_org,gen_random_uuid(),p_project,approver.user_id,'client','review',event_id,'scope.review:'||review,'scope_review',review);
 RETURN review;
END $$;
CREATE FUNCTION ordyn_private.withdraw_scope(p_org uuid,p_project uuid,p_review uuid,p_scope uuid,p_digest text,p_reason text,p_intent uuid) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE p public.projects; r public.review_requests; s public.scope_versions; actor text:=ordyn_private.context_actor(); prior public.idempotency_records; req bytea; op uuid:=gen_random_uuid(); at_time timestamptz:=clock_timestamp();
BEGIN
 p:=ordyn_private.scope_edit_lock(p_org,p_project);
 IF p_intent IS NULL OR p_reason IS NULL OR length(btrim(p_reason)) NOT BETWEEN 1 AND 500 OR p_digest IS NULL OR p_digest!~'^[a-f0-9]{64}$' THEN RAISE EXCEPTION 'INVALID_INPUT'; END IF;
 req:=sha256(convert_to(jsonb_build_array(p_review,p_scope,p_digest,p_reason)::text,'UTF8'));
 SELECT * INTO prior FROM public.idempotency_records WHERE org_id=p_org AND project_id=p_project AND actor_user_id=actor AND command='scopes.withdraw' AND operation_key=p_intent::text;
 IF FOUND THEN IF prior.request_digest<>req THEN RAISE EXCEPTION 'IDEMPOTENCY_CONFLICT'; END IF;RETURN prior.result_id; END IF;
 SELECT * INTO r FROM public.review_requests WHERE (org_id,project_id,id)=(p_org,p_project,p_review) AND kind='scope' FOR UPDATE;
 IF NOT FOUND OR r.state<>'pending' OR r.scope_version_id<>p_scope THEN RAISE EXCEPTION 'STALE_VERSION'; END IF;
 SELECT * INTO STRICT s FROM public.scope_versions WHERE (org_id,project_id,id)=(p_org,p_project,p_scope);
 IF s.status<>'pending' OR s.terms_hash<>decode(p_digest,'hex') THEN RAISE EXCEPTION 'STALE_VERSION'; END IF;
 UPDATE public.review_requests SET state='withdrawn',closed_at=at_time,closed_reason=p_reason WHERE (org_id,project_id,id)=(p_org,p_project,p_review);
 UPDATE public.scope_versions SET status='withdrawn' WHERE (org_id,project_id,id)=(p_org,p_project,p_scope);
 UPDATE public.projects SET status='draft',updated_at=at_time WHERE (org_id,id)=(p_org,p_project) AND effective_scope_id IS NULL;
 INSERT INTO public.idempotency_records(id,org_id,project_id,actor_user_id,command,operation_key,request_digest,result_type,result_id,result_status,completed_at,expires_at) VALUES(op,p_org,p_project,actor,'scopes.withdraw',p_intent::text,req,'review',p_review,'withdrawn',at_time,at_time+interval '30 days');
 INSERT INTO public.audit_events(org_id,id,project_id,actor_kind,actor_user_id,actor_role,action,target_type,target_id,occurred_at,correlation_id,outcome,metadata) VALUES(p_org,gen_random_uuid(),p_project,'human',actor,ordyn_private.agency_role(p_org),'scope.withdrawn','scope',p_scope,at_time,op,'success',jsonb_build_object('reason',p_reason));
 RETURN p_review;
END $$;
REVOKE ALL ON FUNCTION ordyn_private.scope_document(uuid,uuid,uuid),ordyn_private.scope_guard(uuid,uuid,uuid),ordyn_private.scope_edit_lock(uuid,uuid),ordyn_private.save_scope_draft(uuid,uuid,uuid,uuid,jsonb,text,uuid),ordyn_private.publish_scope(uuid,uuid,uuid,text,uuid,uuid),ordyn_private.withdraw_scope(uuid,uuid,uuid,uuid,text,text,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION ordyn_private.save_scope_draft(uuid,uuid,uuid,uuid,jsonb,text,uuid),ordyn_private.publish_scope(uuid,uuid,uuid,text,uuid,uuid),ordyn_private.withdraw_scope(uuid,uuid,uuid,uuid,text,text,uuid) TO business_runtime;
