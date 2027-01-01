-- Versioned submissions use the existing project and organization lock order.
CREATE FUNCTION ordyn_private.project_command_lock(p_org uuid,p_project uuid,p_roles text[],p_client boolean DEFAULT false) RETURNS public.projects
LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
DECLARE p public.projects;
BEGIN
 IF NOT coalesce(CASE WHEN p_client THEN ordyn_private.client_project(p_org,p_project) ELSE ordyn_private.agency_project(p_org,p_project) AND ordyn_private.agency_role(p_org)=ANY(p_roles) END,false) THEN RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE='42501'; END IF;
 PERFORM ordyn_private.quota_lock(p_org);
 IF NOT coalesce(CASE WHEN p_client THEN ordyn_private.client_project(p_org,p_project) ELSE ordyn_private.agency_project(p_org,p_project) AND ordyn_private.agency_role(p_org)=ANY(p_roles) END,false) THEN RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE='42501'; END IF;
 SELECT * INTO STRICT p FROM public.projects WHERE (org_id,id)=(p_org,p_project) FOR UPDATE;
 RETURN p;
END $$;

CREATE FUNCTION ordyn_private.current_approval_grant(p_org uuid,p_project uuid,p_designation text,p_at timestamptz) RETURNS public.approver_grants
LANGUAGE sql STABLE SET search_path=pg_catalog,public AS $$
 SELECT g.* FROM public.approver_grants g
 JOIN public.project_client_access a ON (g.org_id,g.project_id,g.access_id)=(a.org_id,a.project_id,a.id)
 JOIN public.client_contacts c ON (a.org_id,a.client_id,a.contact_id)=(c.org_id,c.client_id,c.id)
 JOIN public.auth_users u ON u.id=g.user_id LEFT JOIN public.user_settings us ON us.user_id=u.id
 WHERE (g.org_id,g.project_id)=(p_org,p_project) AND g.designation=p_designation AND g.revoked_at IS NULL AND g.effective_at<=p_at AND (g.expires_at IS NULL OR g.expires_at>p_at)
 AND a.role='approver' AND a.accepted_by=g.user_id AND a.accepted_at IS NOT NULL AND a.revoked_at IS NULL
 AND c.user_id=g.user_id AND c.status='active' AND u.email_verified AND coalesce(us.account_state,'active')='active'
 AND NOT EXISTS(SELECT FROM public.memberships WHERE org_id=p_org AND user_id=g.user_id AND status='enabled')
$$;

CREATE FUNCTION ordyn_private.project_intent_result(p_org uuid,p_project uuid,p_command text,p_intent uuid,p_digest bytea) RETURNS uuid
LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
DECLARE prior public.idempotency_records;
BEGIN
 IF p_intent IS NULL OR p_digest IS NULL THEN RAISE EXCEPTION 'INVALID_INPUT'; END IF;
 SELECT * INTO prior FROM public.idempotency_records WHERE org_id=p_org AND project_id=p_project AND actor_user_id=ordyn_private.context_actor() AND command=p_command AND operation_key=p_intent::text;
 IF FOUND AND prior.request_digest<>p_digest THEN RAISE EXCEPTION 'IDEMPOTENCY_CONFLICT'; END IF;
 RETURN prior.result_id;
END $$;

CREATE FUNCTION ordyn_private.record_project_intent(p_org uuid,p_project uuid,p_command text,p_intent uuid,p_digest bytea,p_type text,p_id uuid,p_status text,p_event uuid,p_metadata jsonb,p_evidence bytea DEFAULT NULL) RETURNS void
LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
DECLARE operation_id uuid:=gen_random_uuid(); actor text:=ordyn_private.context_actor(); at_time timestamptz:=clock_timestamp();
BEGIN
 INSERT INTO public.idempotency_records(id,org_id,project_id,actor_user_id,command,operation_key,request_digest,result_type,result_id,result_status,completed_at,expires_at)
 VALUES(operation_id,p_org,p_project,actor,p_command,p_intent::text,p_digest,p_type,p_id,p_status,at_time,CASE WHEN p_type='decision' THEN NULL ELSE at_time+interval '30 days' END);
 INSERT INTO public.audit_events(org_id,id,project_id,actor_kind,actor_user_id,actor_role,action,target_type,target_id,occurred_at,correlation_id,outcome,evidence_digest,metadata)
 VALUES(p_org,p_event,p_project,'human',actor,CASE WHEN current_setting('ordyn.portal',true)='client' THEN 'client' ELSE ordyn_private.agency_role(p_org) END,p_command,p_type,p_id,at_time,operation_id,'success',p_evidence,p_metadata);
END $$;

CREATE FUNCTION ordyn_private.submission_document(p_org uuid,p_project uuid,p_submission uuid) RETURNS jsonb
LANGUAGE sql STABLE SET search_path=pg_catalog,public AS $$
 SELECT jsonb_build_object('canonicalVersion',s.canonical_version,'id',s.id,'deliverableId',s.deliverable_id,'obligationId',s.obligation_id,'scopeVersionId',s.scope_version_id,'versionNo',s.version_no,'notes',s.notes,
 'criteria',jsonb_build_object('name',d.name,'description',d.description,'acceptanceCriteria',d.acceptance_criteria,'inclusions',d.inclusions,'exclusions',d.exclusions,'dependencies',d.dependencies),
 'assets',coalesce((SELECT jsonb_agg(jsonb_build_object('position',a.sort_order,'label',a.label,'attachmentId',a.attachment_id,'externalUrl',a.external_url,'digest',encode(CASE WHEN s.state='draft' THEN f.sha256 ELSE a.observed_digest END,'hex')) ORDER BY a.sort_order) FROM public.submission_assets a LEFT JOIN public.attachments f ON (f.org_id,f.project_id,f.id)=(a.org_id,a.project_id,a.attachment_id) WHERE (a.org_id,a.project_id,a.submission_id)=(s.org_id,s.project_id,s.id)),'[]'::jsonb))
 FROM public.submissions s JOIN public.scope_deliverables d ON (d.org_id,d.project_id,d.scope_version_id,d.deliverable_id)=(s.org_id,s.project_id,s.scope_version_id,s.deliverable_id)
 WHERE (s.org_id,s.project_id,s.id)=(p_org,p_project,p_submission)
$$;

CREATE FUNCTION ordyn_private.submission_guard(p_org uuid,p_project uuid,p_submission uuid) RETURNS text
LANGUAGE sql STABLE SET search_path=pg_catalog,public AS $$ SELECT encode(sha256(convert_to(ordyn_private.submission_document(p_org,p_project,p_submission)::text,'UTF8')),'hex') $$;

CREATE FUNCTION ordyn_private.submission_command(p_org uuid,p_project uuid,p_op text,p_input jsonb,p_intent uuid) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE p public.projects; s public.submissions; b public.submissions; o public.review_obligations; r public.review_requests; g public.approver_grants;
 actor text:=ordyn_private.context_actor(); caller text; req bytea; command text; prior uuid; target uuid; result_id uuid; event_id uuid:=gen_random_uuid(); at_time timestamptz;
 item jsonb; asset public.attachments; pos integer:=0; link text; label text; digest text; delivery uuid; obligation uuid; scope_id uuid;
BEGIN
 p:=ordyn_private.project_command_lock(p_org,p_project,ARRAY['owner','admin','manager','contributor']); caller:=ordyn_private.agency_role(p_org);
 IF p_op IS NULL OR p_op NOT IN ('create','save','publish','withdraw') OR jsonb_typeof(p_input) IS DISTINCT FROM 'object' OR octet_length(p_input::text)>131072 THEN RAISE EXCEPTION 'INVALID_INPUT'; END IF;
 command:='submissions.'||p_op; req:=sha256(convert_to(p_input::text,'UTF8'));
 prior:=ordyn_private.project_intent_result(p_org,p_project,command,p_intent,req); IF prior IS NOT NULL THEN RETURN prior; END IF;
 IF p_op<>'withdraw' AND (NOT ordyn_private.agency_new_work_allowed(p_org) OR p.status NOT IN ('draft','awaiting_scope','active')) THEN RAISE EXCEPTION 'RESTRICTED'; END IF;
 at_time:=clock_timestamp();
 IF p_op='create' THEN
   delivery:=(p_input->>'deliverableId')::uuid; obligation:=(p_input->>'obligationId')::uuid; scope_id:=(p_input->>'scopeVersionId')::uuid; target:=gen_random_uuid();
   SELECT * INTO o FROM public.review_obligations WHERE (org_id,project_id,deliverable_id,id)=(p_org,p_project,delivery,obligation);
   IF NOT FOUND OR o.state IN ('accepted','removed') OR (p.effective_scope_id IS NOT NULL AND (NOT o.operative OR p.effective_scope_id<>scope_id)) OR NOT EXISTS(SELECT FROM public.scope_deliverables WHERE (org_id,project_id,scope_version_id,deliverable_id)=(p_org,p_project,scope_id,delivery) AND included) THEN RAISE EXCEPTION 'STALE_VERSION'; END IF;
   IF p_input->>'basedOnSubmissionId' IS NOT NULL THEN
     SELECT * INTO b FROM public.submissions WHERE (org_id,project_id,id)=(p_org,p_project,(p_input->>'basedOnSubmissionId')::uuid);
     IF NOT FOUND OR b.deliverable_id<>delivery OR b.state='draft' THEN RAISE EXCEPTION 'INVALID_REFERENCE'; END IF;
   END IF;
   INSERT INTO public.submissions(org_id,project_id,id,deliverable_id,obligation_id,scope_version_id,version_no,state,notes,canonical_version,created_by)
   VALUES(p_org,p_project,target,delivery,obligation,scope_id,coalesce((SELECT max(version_no) FROM public.submissions WHERE (org_id,project_id,obligation_id)=(p_org,p_project,obligation)),0)+1,'draft','',1,actor);
 ELSE
   target:=(p_input->>'submissionId')::uuid;
 END IF;
 SELECT * INTO s FROM public.submissions WHERE (org_id,project_id,id)=(p_org,p_project,target) FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'STALE_VERSION'; END IF;
 SELECT * INTO STRICT o FROM public.review_obligations WHERE (org_id,project_id,id)=(p_org,p_project,s.obligation_id);
 IF p_op IN ('create','save') THEN
   IF s.state<>'draft' OR (p_op='save' AND ordyn_private.submission_guard(p_org,p_project,target) IS DISTINCT FROM p_input->>'guard') THEN RAISE EXCEPTION 'STALE_STATE'; END IF;
   IF coalesce(jsonb_typeof(p_input->'notes'),'')<>'string' OR octet_length(p_input->>'notes')>32768 OR jsonb_typeof(p_input->'assets') IS DISTINCT FROM 'array' OR jsonb_array_length(p_input->'assets')>50 THEN RAISE EXCEPTION 'INVALID_INPUT'; END IF;
   UPDATE public.submissions SET notes=p_input->>'notes' WHERE (org_id,project_id,id)=(p_org,p_project,target);
   DELETE FROM public.submission_assets WHERE (org_id,project_id,submission_id)=(p_org,p_project,target);
   FOR item IN SELECT value FROM jsonb_array_elements(p_input->'assets') LOOP
     label:=item->>'label'; link:=item->>'externalUrl';
     IF label IS NULL OR length(btrim(label)) NOT BETWEEN 1 AND 200 OR num_nonnulls(item->>'attachmentId',link)<>1 THEN RAISE EXCEPTION 'INVALID_INPUT'; END IF;
     IF link IS NOT NULL THEN
       IF length(link)>2048 OR link!~'^https?://[^/@[:space:]]+([/?#].*)?$' OR link~'[[:cntrl:][:space:]\\]' THEN RAISE EXCEPTION 'INVALID_INPUT'; END IF;
       INSERT INTO public.submission_assets(org_id,project_id,id,submission_id,sort_order,external_url,label) VALUES(p_org,p_project,gen_random_uuid(),target,pos,link,label);
     ELSE
       SELECT * INTO asset FROM public.attachments WHERE (org_id,project_id,id)=(p_org,p_project,(item->>'attachmentId')::uuid) AND purpose='submission' AND visibility='shared' AND state NOT IN ('deleted','delete_pending','rejected','failed');
       IF NOT FOUND THEN RAISE EXCEPTION 'INVALID_REFERENCE'; END IF;
       INSERT INTO public.submission_assets(org_id,project_id,id,submission_id,sort_order,attachment_id,label,observed_digest) VALUES(p_org,p_project,gen_random_uuid(),target,pos,asset.id,label,asset.sha256);
     END IF;
     pos:=pos+1;
   END LOOP;
   result_id:=target;
 ELSIF p_op='publish' THEN
   IF p.status<>'active' OR p.effective_scope_id IS DISTINCT FROM s.scope_version_id OR NOT o.operative OR o.state IN ('accepted','removed') OR s.state<>'draft' OR NOT EXISTS(SELECT FROM public.scope_deliverables WHERE (org_id,project_id,scope_version_id,deliverable_id)=(p_org,p_project,p.effective_scope_id,s.deliverable_id) AND included) THEN RAISE EXCEPTION 'STALE_VERSION'; END IF;
   digest:=ordyn_private.submission_guard(p_org,p_project,target);
   IF digest IS DISTINCT FROM p_input->>'expectedDraftDigest' THEN RAISE EXCEPTION 'STALE_VERSION'; END IF;
   IF NOT EXISTS(SELECT FROM public.submission_assets WHERE (org_id,project_id,submission_id)=(p_org,p_project,target)) THEN RAISE EXCEPTION 'INVALID_INPUT'; END IF;
   IF EXISTS(SELECT FROM public.submission_assets a JOIN public.attachments f ON (a.org_id,a.project_id,a.attachment_id)=(f.org_id,f.project_id,f.id) WHERE (a.org_id,a.project_id,a.submission_id)=(p_org,p_project,target) AND (f.state<>'clean' OR f.visibility<>'shared' OR f.sha256 IS NULL)) THEN RAISE EXCEPTION 'FILE_NOT_CLEAN'; END IF;
   g:=ordyn_private.current_approval_grant(p_org,p_project,'deliverable',clock_timestamp()); IF g.id IS NULL THEN RAISE EXCEPTION 'APPROVER_REQUIRED'; END IF;
   SELECT * INTO r FROM public.review_requests WHERE (org_id,project_id,obligation_id)=(p_org,p_project,s.obligation_id) AND kind='submission' AND state='pending' FOR UPDATE;
   IF r.id IS DISTINCT FROM (p_input->>'supersedePendingReviewId')::uuid THEN RAISE EXCEPTION 'CHANGE_CONFLICT'; END IF;
   IF r.id IS NOT NULL THEN
     UPDATE public.review_requests SET state='superseded',closed_at=at_time,closed_reason='Replaced by new submission' WHERE (org_id,project_id,id)=(p_org,p_project,r.id);
     UPDATE public.submissions SET state='superseded' WHERE (org_id,project_id,id)=(p_org,p_project,r.submission_id);
   END IF;
   UPDATE public.submission_assets a SET observed_digest=f.sha256 FROM public.attachments f WHERE (a.org_id,a.project_id,a.attachment_id)=(f.org_id,f.project_id,f.id) AND (a.org_id,a.project_id,a.submission_id)=(p_org,p_project,target);
   UPDATE public.submissions SET state='published',terms_hash=decode(digest,'hex'),published_at=at_time WHERE (org_id,project_id,id)=(p_org,p_project,target);
   result_id:=gen_random_uuid();
   INSERT INTO public.review_requests(org_id,project_id,id,kind,submission_id,obligation_id,state,published_at,created_by) VALUES(p_org,p_project,result_id,'submission',target,s.obligation_id,'pending',at_time,actor);
   UPDATE public.review_obligations SET state='in_review',updated_at=at_time WHERE (org_id,project_id,id)=(p_org,p_project,s.obligation_id);
 ELSIF p_op='withdraw' THEN
   IF caller='contributor' AND s.created_by<>actor THEN RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE='42501'; END IF;
   SELECT * INTO r FROM public.review_requests WHERE (org_id,project_id,id)=(p_org,p_project,(p_input->>'reviewId')::uuid) AND submission_id=s.id AND state='pending';
   IF NOT FOUND OR s.state<>'published' OR encode(s.terms_hash,'hex') IS DISTINCT FROM p_input->>'termsHash' OR o.state<>'in_review' THEN RAISE EXCEPTION 'STALE_VERSION'; END IF;
   IF length(btrim(coalesce(p_input->>'reason',''))) NOT BETWEEN 1 AND 500 THEN RAISE EXCEPTION 'INVALID_INPUT'; END IF;
   UPDATE public.review_requests SET state='withdrawn',closed_at=at_time,closed_reason=p_input->>'reason' WHERE (org_id,project_id,id)=(p_org,p_project,r.id);
   UPDATE public.submissions SET state='withdrawn' WHERE (org_id,project_id,id)=(p_org,p_project,target);
   UPDATE public.review_obligations SET state=coalesce((SELECT state FROM public.submissions WHERE (org_id,project_id,obligation_id)=(p_org,p_project,s.obligation_id) AND state IN ('rejected','revisions_requested') ORDER BY version_no DESC LIMIT 1),'planned'),updated_at=at_time WHERE (org_id,project_id,id)=(p_org,p_project,s.obligation_id);
   result_id:=r.id;
 END IF;
 PERFORM ordyn_private.record_project_intent(p_org,p_project,command,p_intent,req,CASE WHEN p_op IN ('publish','withdraw') THEN 'review' ELSE 'submission' END,result_id,p_op,event_id,jsonb_build_object('submissionId',target,'reason',CASE WHEN p_op='withdraw' THEN p_input->>'reason' END),CASE WHEN digest IS NOT NULL THEN decode(digest,'hex') END);
 IF p_op='publish' THEN
   INSERT INTO public.notifications(org_id,id,project_id,recipient_user_id,audience,type,source_event_id,dedupe_key,target_kind,target_id) VALUES(p_org,gen_random_uuid(),p_project,g.user_id,'client','review',event_id,'submission.review:'||result_id,'submission_review',result_id);
 END IF;
 RETURN result_id;
END $$;

CREATE FUNCTION ordyn_private.submission_acknowledgement(p_version integer,p_hash bytea) RETURNS text LANGUAGE sql IMMUTABLE SET search_path=pg_catalog AS $$
 SELECT 'I approve submission version '||p_version||' (SHA-256 '||encode(p_hash,'hex')||') against the displayed deliverable acceptance criteria and assets.'
$$;

CREATE FUNCTION ordyn_private.decide_submission(p_org uuid,p_project uuid,p_input jsonb,p_intent uuid) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE p public.projects; s public.submissions; r public.review_requests; o public.review_obligations; g public.approver_grants; u public.auth_users;
 actor text:=ordyn_private.context_actor(); req bytea; prior uuid; result_id uuid:=gen_random_uuid(); event_id uuid:=gen_random_uuid(); at_time timestamptz; outcome text:=p_input->>'decision'; reason text:=p_input->>'reason'; next_state text;
BEGIN
 p:=ordyn_private.project_command_lock(p_org,p_project,ARRAY[]::text[],true);
 IF coalesce(outcome,'') NOT IN ('approve','reject','request_changes') OR (outcome<>'approve' AND (length(btrim(coalesce(reason,'')))=0 OR octet_length(reason)>8192)) THEN RAISE EXCEPTION 'INVALID_INPUT'; END IF;
 req:=sha256(convert_to(p_input::text,'UTF8')); prior:=ordyn_private.project_intent_result(p_org,p_project,'reviews.decide.submission',p_intent,req); IF prior IS NOT NULL THEN RETURN prior; END IF;
 SELECT * INTO r FROM public.review_requests WHERE (org_id,project_id,id)=(p_org,p_project,(p_input->>'reviewId')::uuid) AND kind='submission' AND submission_id=(p_input->>'targetId')::uuid;
 IF NOT FOUND OR r.state<>'pending' THEN RAISE EXCEPTION 'STALE_VERSION'; END IF;
 IF NOT ordyn_private.published_decision_allowed(p_org,p_project,r.id) THEN RAISE EXCEPTION 'RESTRICTED'; END IF;
 SELECT * INTO STRICT s FROM public.submissions WHERE (org_id,project_id,id)=(p_org,p_project,r.submission_id);
 SELECT * INTO STRICT o FROM public.review_obligations WHERE (org_id,project_id,id)=(p_org,p_project,s.obligation_id);
 IF p.status NOT IN ('active','on_hold') OR s.state<>'published' OR NOT o.operative OR o.state<>'in_review' OR encode(s.terms_hash,'hex') IS DISTINCT FROM p_input->>'termsHash' THEN RAISE EXCEPTION 'STALE_VERSION'; END IF;
 IF outcome='approve' AND (p_input->'acknowledged' IS DISTINCT FROM 'true'::jsonb OR p_input->>'acknowledgementText' IS DISTINCT FROM ordyn_private.submission_acknowledgement(s.version_no,s.terms_hash)) THEN RAISE EXCEPTION 'ACKNOWLEDGEMENT_REQUIRED'; END IF;
 at_time:=clock_timestamp(); g:=ordyn_private.current_approval_grant(p_org,p_project,'deliverable',at_time);
 IF g.id IS NULL OR g.user_id<>actor THEN RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE='42501'; END IF;
 SELECT * INTO STRICT u FROM public.auth_users WHERE id=actor;
 INSERT INTO public.decisions(org_id,project_id,id,review_id,authority_grant_id,actor_user_id,actor_name,actor_email,designation,authority_snapshot,target_hash,outcome,reason,acceptance_statement,acknowledged,decided_at)
 VALUES(p_org,p_project,result_id,r.id,g.id,actor,u.name,u.email,'deliverable',jsonb_build_object('grantId',g.id,'effectiveAt',g.effective_at,'expiresAt',g.expires_at,'accessId',g.access_id,'designation',g.designation),s.terms_hash,outcome,reason,CASE WHEN outcome='approve' THEN p_input->>'acknowledgementText' END,outcome='approve',at_time) RETURNING decided_at INTO at_time;
 next_state:=CASE outcome WHEN 'approve' THEN 'accepted' WHEN 'reject' THEN 'rejected' ELSE 'revisions_requested' END;
 UPDATE public.review_requests SET state='decided',closed_at=at_time WHERE (org_id,project_id,id)=(p_org,p_project,r.id);
 UPDATE public.submissions SET state=next_state WHERE (org_id,project_id,id)=(p_org,p_project,s.id);
 UPDATE public.review_obligations SET state=next_state,accepted_decision_id=CASE WHEN outcome='approve' THEN result_id END,updated_at=at_time WHERE (org_id,project_id,id)=(p_org,p_project,o.id);
 PERFORM ordyn_private.record_project_intent(p_org,p_project,'reviews.decide.submission',p_intent,req,'decision',result_id,outcome,event_id,jsonb_build_object('reviewId',r.id,'submissionId',s.id,'authorityGrantId',g.id),s.terms_hash);
 INSERT INTO public.notifications(org_id,id,project_id,recipient_user_id,audience,type,source_event_id,dedupe_key,target_kind,target_id)
 SELECT p_org,gen_random_uuid(),p_project,m.user_id,'agency','decision',event_id,'submission.decision:'||result_id||':'||m.id,'submission_review',r.id FROM public.memberships m WHERE m.org_id=p_org AND m.status='enabled' AND (m.role IN ('owner','admin') OR m.id=p.manager_membership_id) ON CONFLICT(org_id,recipient_user_id,dedupe_key) DO NOTHING;
 RETURN result_id;
END $$;

REVOKE ALL ON FUNCTION ordyn_private.project_command_lock(uuid,uuid,text[],boolean),ordyn_private.current_approval_grant(uuid,uuid,text,timestamptz),ordyn_private.project_intent_result(uuid,uuid,text,uuid,bytea),ordyn_private.record_project_intent(uuid,uuid,text,uuid,bytea,text,uuid,text,uuid,jsonb,bytea),ordyn_private.submission_document(uuid,uuid,uuid),ordyn_private.submission_guard(uuid,uuid,uuid),ordyn_private.submission_acknowledgement(integer,bytea),ordyn_private.submission_command(uuid,uuid,text,jsonb,uuid),ordyn_private.decide_submission(uuid,uuid,jsonb,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION ordyn_private.submission_command(uuid,uuid,text,jsonb,uuid) TO business_runtime;
GRANT EXECUTE ON FUNCTION ordyn_private.decide_submission(uuid,uuid,jsonb,uuid) TO client_runtime;
REVOKE INSERT,UPDATE ON public.submissions,public.submission_assets,public.review_obligations FROM business_runtime;
