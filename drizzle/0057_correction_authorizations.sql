-- An accepted deliverable can be reopened only through a new approved correction.
CREATE FUNCTION ordyn_private.correction_document(p_org uuid,p_project uuid,p_correction uuid) RETURNS jsonb
LANGUAGE sql STABLE SET search_path=pg_catalog,public AS $$
 SELECT jsonb_build_object('canonicalVersion',c.canonical_version,'id',c.id,'deliverableId',c.deliverable_id,'scopeVersionId',c.scope_version_id,'priorObligationId',c.prior_obligation_id,'explanation',c.explanation,'correctionTerms',c.correction_terms,'acceptanceCriteria',d.acceptance_criteria)
 FROM public.correction_authorizations c JOIN public.scope_deliverables d ON (d.org_id,d.project_id,d.scope_version_id,d.deliverable_id)=(c.org_id,c.project_id,c.scope_version_id,c.deliverable_id) WHERE (c.org_id,c.project_id,c.id)=(p_org,p_project,p_correction)
$$;
CREATE FUNCTION ordyn_private.correction_guard(p_org uuid,p_project uuid,p_correction uuid) RETURNS text
LANGUAGE sql STABLE SET search_path=pg_catalog,public AS $$ SELECT encode(sha256(convert_to(ordyn_private.correction_document(p_org,p_project,p_correction)::text,'UTF8')),'hex') $$;
CREATE FUNCTION ordyn_private.correction_acknowledgement(p_hash bytea) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path=pg_catalog AS $$ SELECT 'I approve the displayed remediation of the original acceptance criteria (SHA-256 '||encode(p_hash,'hex')||') without changing scope, price, dates or revision allowance.' $$;
CREATE FUNCTION ordyn_private.correction_command(p_org uuid,p_project uuid,p_op text,p_input jsonb,p_intent uuid) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE p public.projects; c public.correction_authorizations; o public.review_obligations; r public.review_requests; g public.approver_grants;
 actor text:=ordyn_private.context_actor(); cmd text; req bytea; prior uuid; target uuid; result_id uuid; event_id uuid:=gen_random_uuid(); at_time timestamptz:=clock_timestamp(); digest text;
BEGIN
 p:=ordyn_private.project_command_lock(p_org,p_project,ARRAY['owner','admin','manager']);
 IF coalesce(p_op,'') NOT IN ('create','save','publish','withdraw') OR jsonb_typeof(p_input) IS DISTINCT FROM 'object' OR octet_length(p_input::text)>65536 THEN RAISE EXCEPTION 'INVALID_INPUT'; END IF;
 cmd:='corrections.'||p_op; req:=sha256(convert_to(p_input::text,'UTF8')); prior:=ordyn_private.project_intent_result(p_org,p_project,cmd,p_intent,req); IF prior IS NOT NULL THEN RETURN prior; END IF;
 IF p_op<>'withdraw' AND (p.status<>'active' OR NOT ordyn_private.agency_new_work_allowed(p_org)) THEN RAISE EXCEPTION 'RESTRICTED'; END IF;
 IF p_op IN ('create','save') AND (length(btrim(coalesce(p_input->>'explanation','')))=0 OR octet_length(p_input->>'explanation')>8192 OR length(btrim(coalesce(p_input->>'correctionTerms','')))=0 OR octet_length(p_input->>'correctionTerms')>8192) THEN RAISE EXCEPTION 'INVALID_INPUT'; END IF;
 IF p_op='create' THEN
   target:=gen_random_uuid();
   INSERT INTO public.correction_authorizations(org_id,project_id,id,deliverable_id,scope_version_id,prior_obligation_id,explanation,correction_terms,canonical_version,state,created_by)
   VALUES(p_org,p_project,target,(p_input->>'deliverableId')::uuid,(p_input->>'scopeVersionId')::uuid,(p_input->>'priorObligationId')::uuid,p_input->>'explanation',p_input->>'correctionTerms',1,'draft',actor);
 ELSE target:=(p_input->>'correctionId')::uuid; END IF;
 SELECT * INTO c FROM public.correction_authorizations WHERE (org_id,project_id,id)=(p_org,p_project,target);
 IF NOT FOUND THEN RAISE EXCEPTION 'INVALID_REFERENCE'; END IF;
 SELECT * INTO STRICT o FROM public.review_obligations WHERE (org_id,project_id,id)=(p_org,p_project,c.prior_obligation_id);
 IF p_op<>'withdraw' AND (o.state<>'accepted' OR NOT o.operative OR c.scope_version_id IS DISTINCT FROM p.effective_scope_id OR NOT EXISTS(SELECT FROM public.scope_deliverables WHERE (org_id,project_id,scope_version_id,deliverable_id)=(p_org,p_project,p.effective_scope_id,c.deliverable_id) AND included)) THEN RAISE EXCEPTION 'STALE_VERSION'; END IF;
 IF p_op='save' THEN
   IF c.state<>'draft' OR ordyn_private.correction_guard(p_org,p_project,target) IS DISTINCT FROM p_input->>'guard' THEN RAISE EXCEPTION 'STALE_STATE'; END IF;
   UPDATE public.correction_authorizations SET explanation=p_input->>'explanation',correction_terms=p_input->>'correctionTerms' WHERE (org_id,project_id,id)=(p_org,p_project,target);
 ELSIF p_op='publish' THEN
   digest:=ordyn_private.correction_guard(p_org,p_project,target);
   IF c.state<>'draft' OR digest IS DISTINCT FROM p_input->>'expectedDraftDigest' THEN RAISE EXCEPTION 'STALE_VERSION'; END IF;
   IF EXISTS(SELECT FROM public.correction_authorizations WHERE (org_id,project_id,deliverable_id)=(p_org,p_project,c.deliverable_id) AND state='pending') THEN RAISE EXCEPTION 'CHANGE_CONFLICT'; END IF;
   g:=ordyn_private.current_approval_grant(p_org,p_project,'deliverable',clock_timestamp()); IF g.id IS NULL THEN RAISE EXCEPTION 'APPROVER_REQUIRED'; END IF;
   UPDATE public.correction_authorizations SET state='pending',published_at=at_time,terms_hash=decode(digest,'hex') WHERE (org_id,project_id,id)=(p_org,p_project,target);
   result_id:=gen_random_uuid(); INSERT INTO public.review_requests(org_id,project_id,id,kind,correction_id,state,published_at,created_by) VALUES(p_org,p_project,result_id,'correction',target,'pending',at_time,actor);
 ELSIF p_op='withdraw' THEN
   SELECT * INTO r FROM public.review_requests WHERE (org_id,project_id,id)=(p_org,p_project,(p_input->>'reviewId')::uuid) AND correction_id=target AND state='pending';
   IF NOT FOUND OR c.state<>'pending' OR encode(c.terms_hash,'hex') IS DISTINCT FROM p_input->>'termsHash' THEN RAISE EXCEPTION 'STALE_VERSION'; END IF;
   IF length(btrim(coalesce(p_input->>'reason',''))) NOT BETWEEN 1 AND 500 THEN RAISE EXCEPTION 'INVALID_INPUT'; END IF;
   UPDATE public.review_requests SET state='withdrawn',closed_at=at_time,closed_reason=p_input->>'reason' WHERE (org_id,project_id,id)=(p_org,p_project,r.id);
   UPDATE public.correction_authorizations SET state='withdrawn' WHERE (org_id,project_id,id)=(p_org,p_project,target); result_id:=r.id;
 END IF;
 result_id:=coalesce(result_id,target);
 PERFORM ordyn_private.record_project_intent(p_org,p_project,cmd,p_intent,req,CASE WHEN p_op IN ('publish','withdraw') THEN 'review' ELSE 'correction' END,result_id,p_op,event_id,jsonb_build_object('correctionId',target,'reason',p_input->>'reason'),CASE WHEN digest IS NOT NULL THEN decode(digest,'hex') END);
 IF p_op='publish' THEN
   INSERT INTO public.notifications(org_id,id,project_id,recipient_user_id,audience,type,source_event_id,dedupe_key,target_kind,target_id) VALUES(p_org,gen_random_uuid(),p_project,g.user_id,'client','review',event_id,'correction.review:'||result_id,'correction_review',result_id);
 END IF;
 RETURN result_id;
END $$;
CREATE FUNCTION ordyn_private.decide_correction(p_org uuid,p_project uuid,p_input jsonb,p_intent uuid) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE p public.projects; c public.correction_authorizations; r public.review_requests; o public.review_obligations; g public.approver_grants; u public.auth_users;
 actor text:=ordyn_private.context_actor(); req bytea; prior uuid; result_id uuid:=gen_random_uuid(); event_id uuid:=gen_random_uuid(); new_obligation uuid; at_time timestamptz; outcome text:=p_input->>'decision'; reason text:=p_input->>'reason';
BEGIN
 p:=ordyn_private.project_command_lock(p_org,p_project,ARRAY[]::text[],true);
 IF coalesce(outcome,'') NOT IN ('approve','reject','request_changes') OR (outcome<>'approve' AND (length(btrim(coalesce(reason,'')))=0 OR octet_length(reason)>8192)) THEN RAISE EXCEPTION 'INVALID_INPUT'; END IF;
 req:=sha256(convert_to(p_input::text,'UTF8')); prior:=ordyn_private.project_intent_result(p_org,p_project,'reviews.decide.correction',p_intent,req); IF prior IS NOT NULL THEN RETURN prior; END IF;
 SELECT * INTO r FROM public.review_requests WHERE (org_id,project_id,id)=(p_org,p_project,(p_input->>'reviewId')::uuid) AND kind='correction' AND correction_id=(p_input->>'targetId')::uuid;
 IF NOT FOUND OR r.state<>'pending' THEN RAISE EXCEPTION 'STALE_VERSION'; END IF;
 IF NOT ordyn_private.published_decision_allowed(p_org,p_project,r.id) THEN RAISE EXCEPTION 'RESTRICTED'; END IF;
 SELECT * INTO STRICT c FROM public.correction_authorizations WHERE (org_id,project_id,id)=(p_org,p_project,r.correction_id);
 SELECT * INTO STRICT o FROM public.review_obligations WHERE (org_id,project_id,id)=(p_org,p_project,c.prior_obligation_id);
 IF p.status NOT IN ('active','on_hold') OR c.state<>'pending' OR NOT o.operative OR o.state<>'accepted' OR p.effective_scope_id IS DISTINCT FROM c.scope_version_id OR encode(c.terms_hash,'hex') IS DISTINCT FROM p_input->>'termsHash' THEN RAISE EXCEPTION 'STALE_VERSION'; END IF;
 IF outcome='approve' AND (p_input->'acknowledged' IS DISTINCT FROM 'true'::jsonb OR p_input->>'acknowledgementText' IS DISTINCT FROM ordyn_private.correction_acknowledgement(c.terms_hash)) THEN RAISE EXCEPTION 'ACKNOWLEDGEMENT_REQUIRED'; END IF;
 at_time:=clock_timestamp();g:=ordyn_private.current_approval_grant(p_org,p_project,'deliverable',at_time); IF g.id IS NULL OR g.user_id<>actor THEN RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE='42501'; END IF;
 SELECT * INTO STRICT u FROM public.auth_users WHERE id=actor;
 INSERT INTO public.decisions(org_id,project_id,id,review_id,authority_grant_id,actor_user_id,actor_name,actor_email,designation,authority_snapshot,target_hash,outcome,reason,acceptance_statement,acknowledged,decided_at)
 VALUES(p_org,p_project,result_id,r.id,g.id,actor,u.name,u.email,'deliverable',jsonb_build_object('grantId',g.id,'effectiveAt',g.effective_at,'expiresAt',g.expires_at,'accessId',g.access_id,'designation',g.designation),c.terms_hash,outcome,reason,CASE WHEN outcome='approve' THEN p_input->>'acknowledgementText' END,outcome='approve',at_time) RETURNING decided_at INTO at_time;
 UPDATE public.review_requests SET state='decided',closed_at=at_time WHERE (org_id,project_id,id)=(p_org,p_project,r.id);
 UPDATE public.correction_authorizations SET state=CASE WHEN outcome='approve' THEN 'approved' ELSE 'rejected' END WHERE (org_id,project_id,id)=(p_org,p_project,c.id);
 IF outcome='approve' THEN
   UPDATE public.review_obligations SET operative=false,updated_at=at_time WHERE (org_id,project_id,id)=(p_org,p_project,o.id);
   new_obligation:=gen_random_uuid();
   INSERT INTO public.review_obligations(org_id,project_id,id,deliverable_id,obligation_no,state,operative,prior_obligation_id,correction_authorization_id)
   VALUES(p_org,p_project,new_obligation,c.deliverable_id,(SELECT max(obligation_no)+1 FROM public.review_obligations WHERE (org_id,project_id,deliverable_id)=(p_org,p_project,c.deliverable_id)),'planned',true,o.id,result_id);
 END IF;
 PERFORM ordyn_private.record_project_intent(p_org,p_project,'reviews.decide.correction',p_intent,req,'decision',result_id,outcome,event_id,jsonb_build_object('reviewId',r.id,'correctionId',c.id,'newObligationId',new_obligation,'authorityGrantId',g.id),c.terms_hash);
 INSERT INTO public.notifications(org_id,id,project_id,recipient_user_id,audience,type,source_event_id,dedupe_key,target_kind,target_id)
 SELECT p_org,gen_random_uuid(),p_project,m.user_id,'agency','decision',event_id,'correction.decision:'||result_id||':'||m.id,'correction_review',r.id FROM public.memberships m WHERE m.org_id=p_org AND m.status='enabled' AND (m.role IN ('owner','admin') OR m.id=p.manager_membership_id) ON CONFLICT(org_id,recipient_user_id,dedupe_key) DO NOTHING;
 RETURN result_id;
END $$;
CREATE FUNCTION ordyn_private.read_correction(p_org uuid,p_project uuid,p_correction uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE c public.correction_authorizations; p public.projects; o public.review_obligations; r public.review_requests; d public.decisions; g public.approver_grants; client boolean:=current_setting('ordyn.portal',true)='client'; role text:=ordyn_private.agency_role(p_org); editable boolean;
BEGIN
 IF NOT coalesce(CASE WHEN client THEN ordyn_private.client_project(p_org,p_project) ELSE ordyn_private.agency_project(p_org,p_project) END,false) THEN RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE='42501'; END IF;
 SELECT * INTO c FROM public.correction_authorizations WHERE (org_id,project_id,id)=(p_org,p_project,p_correction);
 IF NOT FOUND OR (c.state='draft' AND (client OR role NOT IN ('owner','admin','manager'))) THEN RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE='42501'; END IF;
 SELECT * INTO STRICT p FROM public.projects WHERE (org_id,id)=(p_org,p_project);
 SELECT * INTO STRICT o FROM public.review_obligations WHERE (org_id,project_id,id)=(p_org,p_project,c.prior_obligation_id);
 SELECT * INTO r FROM public.review_requests WHERE (org_id,project_id,correction_id)=(p_org,p_project,c.id);
 IF r.id IS NOT NULL THEN SELECT * INTO d FROM public.decisions WHERE (org_id,project_id,review_id)=(p_org,p_project,r.id); END IF;
 g:=ordyn_private.current_approval_grant(p_org,p_project,'deliverable',statement_timestamp());
 editable:=NOT client AND role IN ('owner','admin','manager') AND c.state='draft' AND o.operative AND o.state='accepted' AND p.status='active' AND p.effective_scope_id=c.scope_version_id AND EXISTS(SELECT FROM ordyn_private.subscription_policy(p_org,statement_timestamp()) WHERE new_work);
 RETURN jsonb_build_object('document',ordyn_private.correction_document(p_org,p_project,c.id),'state',c.state,'publishedAt',c.published_at,'hash',encode(c.terms_hash,'hex'),'guard',CASE WHEN c.state='draft' THEN ordyn_private.correction_guard(p_org,p_project,c.id) END,'reviewId',r.id,'canEdit',editable,'canPublish',editable AND g.id IS NOT NULL,'canWithdraw',NOT client AND role IN ('owner','admin','manager') AND r.state='pending','canDecide',client AND g.user_id=ordyn_private.context_actor() AND o.operative AND o.state='accepted' AND p.effective_scope_id=c.scope_version_id AND r.state='pending' AND EXISTS(SELECT FROM ordyn_private.subscription_policy(p_org,statement_timestamp()) pol WHERE pol.new_work OR (pol.state IN ('expired','cancelled','restricted') AND r.published_at<=pol.restriction_started_at AND statement_timestamp()<pol.decision_until)), 'acknowledgementText',CASE WHEN c.terms_hash IS NOT NULL THEN ordyn_private.correction_acknowledgement(c.terms_hash) END,
 'receipt',CASE WHEN d.id IS NOT NULL THEN jsonb_build_object('id',d.id,'actorName',d.actor_name,'decidedAt',d.decided_at,'outcome',d.outcome,'reason',d.reason,'acknowledgementText',d.acceptance_statement,'targetHash',encode(d.target_hash,'hex')) END);
END $$;
REVOKE ALL ON FUNCTION ordyn_private.correction_document(uuid,uuid,uuid),ordyn_private.correction_guard(uuid,uuid,uuid),ordyn_private.correction_acknowledgement(bytea),ordyn_private.correction_command(uuid,uuid,text,jsonb,uuid),ordyn_private.decide_correction(uuid,uuid,jsonb,uuid),ordyn_private.read_correction(uuid,uuid,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION ordyn_private.correction_command(uuid,uuid,text,jsonb,uuid) TO business_runtime;
GRANT EXECUTE ON FUNCTION ordyn_private.decide_correction(uuid,uuid,jsonb,uuid) TO client_runtime;
GRANT EXECUTE ON FUNCTION ordyn_private.read_correction(uuid,uuid,uuid) TO business_runtime,client_runtime;
REVOKE INSERT,UPDATE ON public.correction_authorizations FROM business_runtime;
