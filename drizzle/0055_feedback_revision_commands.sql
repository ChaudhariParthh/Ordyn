-- Feedback is append-only, with explicit visibility and no commercial side effects.
CREATE FUNCTION ordyn_private.add_feedback(p_org uuid,p_project uuid,p_input jsonb,p_intent uuid) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE p public.projects; r public.review_requests; s public.submissions; actor text:=ordyn_private.context_actor(); client boolean:=current_setting('ordyn.portal',true)='client'; role text; req bytea; prior uuid; target uuid:=gen_random_uuid(); event_id uuid:=gen_random_uuid();
 body text:=p_input->>'body'; kind text:=p_input->>'kind'; visibility text:=p_input->>'visibility'; parent uuid:=(p_input->>'parentId')::uuid;
BEGIN
 p:=ordyn_private.project_command_lock(p_org,p_project,ARRAY['owner','admin','manager','contributor'],client);
 IF coalesce(kind,'') NOT IN ('comment','revision_request','scope_change_request') OR coalesce(visibility,'') NOT IN ('shared','internal') OR (client AND visibility<>'shared') OR length(btrim(coalesce(body,'')))=0 OR octet_length(body)>8192 THEN RAISE EXCEPTION 'INVALID_INPUT'; END IF;
 req:=sha256(convert_to(p_input::text,'UTF8')); prior:=ordyn_private.project_intent_result(p_org,p_project,'feedback.add',p_intent,req); IF prior IS NOT NULL THEN RETURN prior; END IF;
 IF NOT EXISTS(SELECT FROM ordyn_private.subscription_policy(p_org,clock_timestamp()) WHERE new_work) OR p.status IN ('completed','archived') THEN RAISE EXCEPTION 'RESTRICTED'; END IF;
 SELECT * INTO r FROM public.review_requests WHERE (org_id,project_id,id)=(p_org,p_project,(p_input->>'reviewId')::uuid);
 IF NOT FOUND THEN RAISE EXCEPTION 'STALE_VERSION'; END IF;
 IF r.kind='quote' AND r.state<>'pending' THEN RAISE EXCEPTION 'STALE_VERSION'; END IF;
 IF kind='revision_request' THEN
   SELECT * INTO s FROM public.submissions WHERE (org_id,project_id,id)=(p_org,p_project,r.submission_id);
   IF NOT FOUND OR s.state NOT IN ('published','rejected','revisions_requested') OR EXISTS(SELECT FROM public.submissions later WHERE (later.org_id,later.project_id,later.obligation_id)=(p_org,p_project,s.obligation_id) AND later.version_no>s.version_no AND later.published_at IS NOT NULL AND later.state<>'withdrawn') THEN RAISE EXCEPTION 'STALE_VERSION'; END IF;
 END IF;
 IF parent IS NOT NULL AND NOT EXISTS(SELECT FROM public.feedback f WHERE (f.org_id,f.project_id,f.review_id,f.id)=(p_org,p_project,r.id,parent) AND (visibility='internal' OR f.visibility='shared')) THEN RAISE EXCEPTION 'INVALID_REFERENCE'; END IF;
 IF client THEN
   SELECT CASE a.role WHEN 'approver' THEN 'client_approver' ELSE 'client_reviewer' END INTO role FROM public.project_client_access a WHERE (a.org_id,a.project_id)=(p_org,p_project) AND a.accepted_by=actor AND a.revoked_at IS NULL AND a.accepted_at IS NOT NULL;
 ELSE role:=ordyn_private.agency_role(p_org); END IF;
 INSERT INTO public.feedback(org_id,project_id,id,review_id,parent_feedback_id,kind,body,visibility,author_name,author_role,created_by)
 SELECT p_org,p_project,target,r.id,parent,kind,body,visibility,u.name,role,actor FROM public.auth_users u WHERE u.id=actor;
 PERFORM ordyn_private.record_project_intent(p_org,p_project,'feedback.add',p_intent,req,'feedback',target,'recorded',event_id,jsonb_build_object('reviewId',r.id,'visibility',visibility,'kind',kind));
 IF visibility='shared' AND client THEN
   INSERT INTO public.notifications(org_id,id,project_id,recipient_user_id,audience,type,source_event_id,dedupe_key,target_kind,target_id)
   SELECT p_org,gen_random_uuid(),p_project,m.user_id,'agency','feedback',event_id,'feedback:'||target||':'||m.id,r.kind||'_review',r.id FROM public.memberships m WHERE m.org_id=p_org AND m.status='enabled' AND (m.role IN ('owner','admin') OR m.id=p.manager_membership_id) ON CONFLICT(org_id,recipient_user_id,dedupe_key) DO NOTHING;
 END IF;
 RETURN target;
END $$;

CREATE FUNCTION ordyn_private.revision_guard(p_org uuid,p_project uuid,p_round uuid) RETURNS text
LANGUAGE sql STABLE SET search_path=pg_catalog,public AS $$
 SELECT encode(sha256(convert_to(jsonb_build_object('round',to_jsonb(r),'items',coalesce((SELECT jsonb_agg(to_jsonb(i) ORDER BY i.feedback_id) FROM public.revision_items i WHERE (i.org_id,i.project_id,i.round_id)=(p_org,p_project,p_round)),'[]'::jsonb))::text,'UTF8')),'hex') FROM public.revision_rounds r WHERE (r.org_id,r.project_id,r.id)=(p_org,p_project,p_round)
$$;

CREATE FUNCTION ordyn_private.revision_command(p_org uuid,p_project uuid,p_op text,p_input jsonb,p_intent uuid) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE p public.projects; r public.revision_rounds; s public.submissions; d public.scope_deliverables; e public.revision_events; actor text:=ordyn_private.context_actor();
 command text; req bytea; prior uuid; target uuid; result_id uuid; event_id uuid:=gen_random_uuid(); item jsonb; delta integer; used bigint; shared text; at_time timestamptz:=clock_timestamp();
BEGIN
 p:=ordyn_private.project_command_lock(p_org,p_project,ARRAY['owner','admin','manager']);
 IF p_op IS NULL OR p_op NOT IN ('create','save','confirm','reverse') OR jsonb_typeof(p_input) IS DISTINCT FROM 'object' OR octet_length(p_input::text)>131072 THEN RAISE EXCEPTION 'INVALID_INPUT'; END IF;
 command:='revisions.'||p_op; req:=sha256(convert_to(p_input::text,'UTF8')); prior:=ordyn_private.project_intent_result(p_org,p_project,command,p_intent,req); IF prior IS NOT NULL THEN RETURN prior; END IF;
 IF NOT ordyn_private.agency_new_work_allowed(p_org) OR p.status NOT IN ('active','on_hold') THEN RAISE EXCEPTION 'RESTRICTED'; END IF;
 IF p_op='create' THEN
   SELECT * INTO s FROM public.submissions WHERE (org_id,project_id,id)=(p_org,p_project,(p_input->>'submissionId')::uuid) AND deliverable_id=(p_input->>'deliverableId')::uuid AND published_at IS NOT NULL;
   IF NOT FOUND THEN RAISE EXCEPTION 'STALE_VERSION'; END IF;
   target:=gen_random_uuid();
   INSERT INTO public.revision_rounds(org_id,project_id,id,submission_id,deliverable_id,state,round_no,created_by)
   VALUES(p_org,p_project,target,s.id,s.deliverable_id,'draft',coalesce((SELECT max(round_no) FROM public.revision_rounds WHERE (org_id,project_id,deliverable_id)=(p_org,p_project,s.deliverable_id)),0)+1,actor);
 ELSE target:=(p_input->>'roundId')::uuid; END IF;
 SELECT * INTO r FROM public.revision_rounds WHERE (org_id,project_id,id)=(p_org,p_project,target) FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'INVALID_REFERENCE'; END IF;
 SELECT * INTO d FROM public.scope_deliverables WHERE (org_id,project_id,scope_version_id,deliverable_id)=(p_org,p_project,p.effective_scope_id,r.deliverable_id) AND included;
 IF NOT FOUND THEN RAISE EXCEPTION 'STALE_VERSION'; END IF;
 SELECT coalesce(sum(consumed_delta),0) INTO used FROM public.revision_events WHERE (org_id,project_id,deliverable_id)=(p_org,p_project,r.deliverable_id);
 IF p_op IN ('create','save') THEN
   IF r.state<>'draft' OR (p_op='save' AND ordyn_private.revision_guard(p_org,p_project,target) IS DISTINCT FROM p_input->>'guard') THEN RAISE EXCEPTION 'STALE_STATE'; END IF;
   IF jsonb_typeof(p_input->'items') IS DISTINCT FROM 'array' OR jsonb_array_length(p_input->'items') NOT BETWEEN 1 AND 100 THEN RAISE EXCEPTION 'INVALID_INPUT'; END IF;
   IF NOT d.revision_unlimited AND used>=d.revision_limit AND EXISTS(SELECT FROM jsonb_array_elements(p_input->'items') i WHERE i->>'classification'='included') THEN RAISE EXCEPTION 'ALLOWANCE_EXHAUSTED'; END IF;
   DELETE FROM public.revision_items WHERE (org_id,project_id,round_id)=(p_org,p_project,target);
   FOR item IN SELECT value FROM jsonb_array_elements(p_input->'items') LOOP
     IF coalesce(item->>'classification','') NOT IN ('included','correction','out_of_scope','needs_clarification') OR octet_length(coalesce(item->>'sharedReason',''))>8192 OR octet_length(coalesce(item->>'internalReason',''))>8192 OR NOT EXISTS(SELECT FROM public.feedback f JOIN public.review_requests q ON (q.org_id,q.project_id,q.id)=(f.org_id,f.project_id,f.review_id) WHERE (f.org_id,f.project_id,f.id)=(p_org,p_project,(item->>'feedbackId')::uuid) AND q.submission_id=r.submission_id AND f.kind IN ('revision_request','scope_change_request','comment')) THEN RAISE EXCEPTION 'INVALID_REFERENCE'; END IF;
     IF EXISTS(SELECT FROM public.revision_items i JOIN public.revision_rounds other ON (other.org_id,other.project_id,other.id)=(i.org_id,i.project_id,i.round_id) WHERE (i.org_id,i.project_id,i.feedback_id)=(p_org,p_project,(item->>'feedbackId')::uuid) AND other.state<>'reversed') THEN RAISE EXCEPTION 'CHANGE_CONFLICT'; END IF;
     INSERT INTO public.revision_items(org_id,project_id,round_id,feedback_id,classification,classified_by,classified_at,shared_reason,internal_reason)
     VALUES(p_org,p_project,target,(item->>'feedbackId')::uuid,item->>'classification',actor,at_time,item->>'sharedReason',item->>'internalReason');
   END LOOP;
   UPDATE public.revision_rounds SET updated_at=at_time WHERE (org_id,project_id,id)=(p_org,p_project,target); result_id:=target;
 ELSIF p_op='confirm' THEN
   IF r.state<>'draft' OR ordyn_private.revision_guard(p_org,p_project,target) IS DISTINCT FROM p_input->>'expectedRoundRevision' OR p.allowance_epoch::text IS DISTINCT FROM p_input->>'expectedAllowanceEpoch' THEN RAISE EXCEPTION 'STALE_STATE'; END IF;
   IF NOT EXISTS(SELECT FROM public.revision_items WHERE (org_id,project_id,round_id)=(p_org,p_project,target)) THEN RAISE EXCEPTION 'INVALID_INPUT'; END IF;
   delta:=CASE WHEN EXISTS(SELECT FROM public.revision_items WHERE (org_id,project_id,round_id)=(p_org,p_project,target) AND classification='included') THEN 1 ELSE 0 END;
   IF NOT d.revision_unlimited AND used+delta>d.revision_limit THEN RAISE EXCEPTION 'ALLOWANCE_EXHAUSTED'; END IF;
   shared:=p_input->>'sharedReason'; IF octet_length(coalesce(shared,''))>8192 THEN RAISE EXCEPTION 'INVALID_INPUT'; END IF;
   UPDATE public.revision_rounds SET state='confirmed',confirmed_at=at_time,confirmed_by=actor,shared_reason=shared,updated_at=at_time WHERE (org_id,project_id,id)=(p_org,p_project,target);
   result_id:=gen_random_uuid();
   INSERT INTO public.revision_events(org_id,project_id,id,round_id,deliverable_id,kind,consumed_delta,reason,created_by) VALUES(p_org,p_project,result_id,target,r.deliverable_id,'confirmation',delta,shared,actor);
 ELSE
   SELECT * INTO e FROM public.revision_events WHERE (org_id,project_id,id,round_id)=(p_org,p_project,(p_input->>'confirmationEventId')::uuid,target) AND kind='confirmation' AND consumed_delta=1;
   IF NOT FOUND OR r.state<>'confirmed' THEN RAISE EXCEPTION 'ALREADY_DECIDED'; END IF;
   shared:=p_input->>'reason'; IF length(btrim(coalesce(shared,'')))=0 OR octet_length(shared)>8192 THEN RAISE EXCEPTION 'INVALID_INPUT'; END IF;
   UPDATE public.revision_rounds SET state='reversed',updated_at=at_time WHERE (org_id,project_id,id)=(p_org,p_project,target); result_id:=gen_random_uuid();
   INSERT INTO public.revision_events(org_id,project_id,id,round_id,deliverable_id,kind,consumed_delta,reverses_event_id,reason,created_by) VALUES(p_org,p_project,result_id,target,r.deliverable_id,'reversal',-1,e.id,shared,actor); delta:=-1;
 END IF;
 PERFORM ordyn_private.record_project_intent(p_org,p_project,command,p_intent,req,CASE WHEN p_op IN ('confirm','reverse') THEN 'revision_event' ELSE 'revision_round' END,result_id,p_op,event_id,jsonb_build_object('roundId',target,'consumedDelta',delta,'sharedReason',shared));
 IF p_op IN ('confirm','reverse') THEN
   INSERT INTO public.notifications(org_id,id,project_id,recipient_user_id,audience,type,source_event_id,dedupe_key,target_kind,target_id)
   SELECT DISTINCT p_org,gen_random_uuid(),p_project,a.accepted_by,'client','review',event_id,'revision:'||result_id||':'||a.accepted_by,'revision_round',target FROM public.project_client_access a JOIN public.client_contacts c ON (a.org_id,a.client_id,a.contact_id)=(c.org_id,c.client_id,c.id) WHERE (a.org_id,a.project_id)=(p_org,p_project) AND a.revoked_at IS NULL AND a.accepted_at IS NOT NULL AND c.status='active' AND c.user_id=a.accepted_by ON CONFLICT(org_id,recipient_user_id,dedupe_key) DO NOTHING;
 END IF;
 RETURN result_id;
END $$;

CREATE FUNCTION ordyn_private.read_revision(p_org uuid,p_project uuid,p_round uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE r public.revision_rounds; p public.projects; d public.scope_deliverables; client boolean:=current_setting('ordyn.portal',true)='client'; role text:=ordyn_private.agency_role(p_org); used bigint; delta integer;
BEGIN
 IF NOT coalesce(CASE WHEN client THEN ordyn_private.client_project(p_org,p_project) ELSE ordyn_private.agency_project(p_org,p_project) AND role<>'finance' END,false) THEN RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE='42501'; END IF;
 SELECT * INTO r FROM public.revision_rounds WHERE (org_id,project_id,id)=(p_org,p_project,p_round);
 IF NOT FOUND OR (client AND r.state='draft') THEN RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE='42501'; END IF;
 SELECT * INTO STRICT p FROM public.projects WHERE (org_id,id)=(p_org,p_project);
 SELECT * INTO d FROM public.scope_deliverables WHERE (org_id,project_id,scope_version_id,deliverable_id)=(p_org,p_project,p.effective_scope_id,r.deliverable_id);
 SELECT coalesce(sum(consumed_delta),0) INTO used FROM public.revision_events WHERE (org_id,project_id,deliverable_id)=(p_org,p_project,r.deliverable_id);
 delta:=CASE WHEN EXISTS(SELECT FROM public.revision_items WHERE (org_id,project_id,round_id)=(p_org,p_project,r.id) AND classification='included') THEN 1 ELSE 0 END;
 RETURN jsonb_build_object('id',r.id,'deliverableId',r.deliverable_id,'submissionId',r.submission_id,'roundNo',r.round_no,'state',r.state,'confirmedAt',r.confirmed_at,'sharedReason',r.shared_reason,'guard',CASE WHEN NOT client AND r.state='draft' THEN ordyn_private.revision_guard(p_org,p_project,r.id) END,'allowanceEpoch',p.allowance_epoch::text,'potentialDelta',delta,'allowance',jsonb_build_object('limit',d.revision_limit,'unlimited',d.revision_unlimited,'consumed',used,'remaining',CASE WHEN NOT d.revision_unlimited THEN d.revision_limit-used END),
 'items',coalesce((SELECT jsonb_agg(jsonb_strip_nulls(jsonb_build_object('feedbackId',i.feedback_id,'classification',i.classification,'sharedReason',i.shared_reason,'internalReason',CASE WHEN NOT client THEN i.internal_reason END)) ORDER BY i.feedback_id) FROM public.revision_items i JOIN public.feedback f ON (i.org_id,i.project_id,i.feedback_id)=(f.org_id,f.project_id,f.id) WHERE (i.org_id,i.project_id,i.round_id)=(p_org,p_project,r.id) AND (NOT client OR f.visibility='shared')),'[]'::jsonb),
 'events',coalesce((SELECT jsonb_agg(jsonb_build_object('id',id,'kind',kind,'delta',consumed_delta,'reason',reason,'createdAt',created_at) ORDER BY created_at,id) FROM public.revision_events e WHERE (e.org_id,e.project_id,e.round_id)=(p_org,p_project,r.id)),'[]'::jsonb));
END $$;
REVOKE ALL ON FUNCTION ordyn_private.add_feedback(uuid,uuid,jsonb,uuid),ordyn_private.revision_guard(uuid,uuid,uuid),ordyn_private.revision_command(uuid,uuid,text,jsonb,uuid),ordyn_private.read_revision(uuid,uuid,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION ordyn_private.add_feedback(uuid,uuid,jsonb,uuid),ordyn_private.read_revision(uuid,uuid,uuid) TO business_runtime,client_runtime;
GRANT EXECUTE ON FUNCTION ordyn_private.revision_command(uuid,uuid,text,jsonb,uuid) TO business_runtime;
REVOKE INSERT,UPDATE ON public.feedback,public.revision_events,public.revision_rounds,public.revision_items FROM business_runtime;
