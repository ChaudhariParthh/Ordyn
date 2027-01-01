CREATE FUNCTION ordyn_private.remind_review(p_org uuid,p_project uuid,p_review uuid,p_intent uuid) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE p public.projects; r public.review_requests; g public.approver_grants; req bytea; prior uuid; result_id uuid; event_id uuid:=gen_random_uuid(); dedupe text;
BEGIN
 p:=ordyn_private.project_command_lock(p_org,p_project,ARRAY['owner','admin','manager','finance']);
 req:=sha256(convert_to(p_review::text,'UTF8'));prior:=ordyn_private.project_intent_result(p_org,p_project,'reviews.remind',p_intent,req); IF prior IS NOT NULL THEN RETURN prior; END IF;
 SELECT * INTO r FROM public.review_requests WHERE (org_id,project_id,id)=(p_org,p_project,p_review) AND state='pending';
 IF NOT FOUND OR NOT ordyn_private.published_decision_allowed(p_org,p_project,p_review) THEN RAISE EXCEPTION 'STALE_VERSION'; END IF;
 IF ordyn_private.agency_role(p_org)='finance' AND r.kind<>'quote' THEN RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE='42501'; END IF;
 g:=ordyn_private.current_approval_grant(p_org,p_project,CASE WHEN r.kind IN ('scope','quote') THEN 'scope_commercial' ELSE 'deliverable' END,clock_timestamp());
 IF g.id IS NULL THEN RAISE EXCEPTION 'APPROVER_REQUIRED'; END IF;
 dedupe:='review.reminder:'||p_review||':'||g.user_id||':'||date_trunc('minute',clock_timestamp())::text;
 SELECT id INTO result_id FROM public.notifications WHERE org_id=p_org AND recipient_user_id=g.user_id AND dedupe_key=dedupe;
 IF FOUND THEN RETURN result_id; END IF;
 result_id:=gen_random_uuid();
 PERFORM ordyn_private.record_project_intent(p_org,p_project,'reviews.remind',p_intent,req,'notification',result_id,'queued',event_id,jsonb_build_object('reviewId',r.id));
 INSERT INTO public.notifications(org_id,id,project_id,recipient_user_id,audience,type,source_event_id,dedupe_key,target_kind,target_id) VALUES(p_org,result_id,p_project,g.user_id,'client','reminder',event_id,dedupe,r.kind||'_review',r.id);
 RETURN result_id;
END $$;
REVOKE ALL ON FUNCTION ordyn_private.remind_review(uuid,uuid,uuid,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION ordyn_private.remind_review(uuid,uuid,uuid,uuid) TO business_runtime;
