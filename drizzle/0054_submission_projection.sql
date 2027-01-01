-- Read projection includes exact submitted terms and only authorized asset metadata.
CREATE FUNCTION ordyn_private.read_submission(p_org uuid,p_project uuid,p_submission uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE s public.submissions; p public.projects; o public.review_obligations; r public.review_requests; d public.decisions; g public.approver_grants; client boolean:=current_setting('ordyn.portal',true)='client'; role text:=ordyn_private.agency_role(p_org); actor text:=ordyn_private.context_actor(); can_edit boolean; enabled boolean;
BEGIN
 IF NOT coalesce(CASE WHEN client THEN ordyn_private.client_project(p_org,p_project) ELSE ordyn_private.agency_project(p_org,p_project) END,false) THEN RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE='42501'; END IF;
 SELECT * INTO s FROM public.submissions WHERE (org_id,project_id,id)=(p_org,p_project,p_submission);
 IF NOT FOUND OR (s.state='draft' AND (client OR role='finance')) THEN RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE='42501'; END IF;
 SELECT * INTO STRICT p FROM public.projects WHERE (org_id,id)=(p_org,p_project);
 SELECT * INTO STRICT o FROM public.review_obligations WHERE (org_id,project_id,id)=(p_org,p_project,s.obligation_id);
 SELECT * INTO r FROM public.review_requests WHERE (org_id,project_id,submission_id)=(p_org,p_project,p_submission);
 IF r.id IS NOT NULL THEN SELECT * INTO d FROM public.decisions WHERE (org_id,project_id,review_id)=(p_org,p_project,r.id); END IF;
 g:=ordyn_private.current_approval_grant(p_org,p_project,'deliverable',statement_timestamp());
 enabled:=EXISTS(SELECT FROM ordyn_private.subscription_policy(p_org,statement_timestamp()) WHERE new_work);
 can_edit:=NOT client AND role IN ('owner','admin','manager','contributor') AND enabled AND p.status IN ('draft','awaiting_scope','active') AND s.state='draft';
 RETURN jsonb_build_object('document',ordyn_private.submission_document(p_org,p_project,p_submission),'state',s.state,'publishedAt',s.published_at,'hash',encode(s.terms_hash,'hex'),'guard',CASE WHEN s.state='draft' THEN ordyn_private.submission_guard(p_org,p_project,s.id) END,
 'reviewId',r.id,'reviewState',r.state,'pendingReviewId',(SELECT id FROM public.review_requests WHERE (org_id,project_id,obligation_id)=(p_org,p_project,s.obligation_id) AND kind='submission' AND state='pending'),
 'canEdit',can_edit,'canPublish',can_edit AND p.status='active' AND p.effective_scope_id=s.scope_version_id AND o.operative AND o.state NOT IN ('accepted','removed') AND g.id IS NOT NULL AND EXISTS(SELECT FROM public.submission_assets WHERE (org_id,project_id,submission_id)=(p_org,p_project,s.id)) AND NOT EXISTS(SELECT FROM public.submission_assets a JOIN public.attachments f ON (a.org_id,a.project_id,a.attachment_id)=(f.org_id,f.project_id,f.id) WHERE (a.org_id,a.project_id,a.submission_id)=(p_org,p_project,s.id) AND f.state<>'clean'),
 'canWithdraw',NOT client AND (role IN ('owner','admin','manager') OR (role='contributor' AND s.created_by=actor)) AND r.state='pending',
 'canDecide',client AND g.user_id=actor AND o.operative AND o.state='in_review' AND r.state='pending' AND (r.expires_at IS NULL OR r.expires_at>statement_timestamp()) AND EXISTS(SELECT FROM ordyn_private.subscription_policy(p_org,statement_timestamp()) pol WHERE pol.new_work OR (pol.state IN ('expired','cancelled','restricted') AND r.published_at<=pol.restriction_started_at AND statement_timestamp()<pol.decision_until)),
 'acknowledgementText',CASE WHEN s.terms_hash IS NOT NULL THEN ordyn_private.submission_acknowledgement(s.version_no,s.terms_hash) END,
 'assetStates',coalesce((SELECT jsonb_agg(jsonb_build_object('attachmentId',a.attachment_id,'state',f.state,'filename',f.original_filename) ORDER BY a.sort_order) FROM public.submission_assets a JOIN public.attachments f ON (a.org_id,a.project_id,a.attachment_id)=(f.org_id,f.project_id,f.id) WHERE (a.org_id,a.project_id,a.submission_id)=(p_org,p_project,s.id) AND (NOT client OR (f.state='clean' AND f.visibility='shared'))),'[]'::jsonb),
 'receipt',CASE WHEN d.id IS NOT NULL THEN jsonb_build_object('id',d.id,'actorName',d.actor_name,'decidedAt',d.decided_at,'outcome',d.outcome,'reason',d.reason,'acknowledgementText',d.acceptance_statement,'targetHash',encode(d.target_hash,'hex')) END);
END $$;
REVOKE ALL ON FUNCTION ordyn_private.read_submission(uuid,uuid,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION ordyn_private.read_submission(uuid,uuid,uuid) TO business_runtime,client_runtime;
