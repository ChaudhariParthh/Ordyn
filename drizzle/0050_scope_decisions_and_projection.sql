CREATE FUNCTION ordyn_private.scope_acknowledgement(p_version integer,p_hash bytea) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path=pg_catalog AS $$ SELECT 'I approve scope version '||p_version||' (SHA-256 '||encode(p_hash,'hex')||') and accept the displayed deliverables, exclusions, revision allowances, dates and net value.' $$;
CREATE FUNCTION ordyn_private.decide_scope(p_org uuid,p_project uuid,p_review uuid,p_scope uuid,p_hash text,p_outcome text,p_reason text,p_ack boolean,p_statement text,p_intent uuid) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE p public.projects; s public.scope_versions; r public.review_requests; g public.approver_grants; u public.auth_users; actor text:=ordyn_private.context_actor(); prior public.idempotency_records; request_hash bytea; operation_id uuid:=gen_random_uuid(); new_decision uuid:=gen_random_uuid(); at_time timestamptz; event_id uuid:=gen_random_uuid();
BEGIN
 IF NOT ordyn_private.client_project(p_org,p_project) THEN RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE='42501'; END IF;
 PERFORM ordyn_private.quota_lock(p_org);
 IF NOT ordyn_private.client_project(p_org,p_project) THEN RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE='42501'; END IF;
 SELECT * INTO STRICT p FROM public.projects WHERE (org_id,id)=(p_org,p_project) FOR UPDATE;
 IF p_intent IS NULL OR p_hash IS NULL OR p_hash!~'^[a-f0-9]{64}$' OR coalesce(p_outcome,'') NOT IN ('approve','reject','request_changes') OR (p_outcome<>'approve' AND (p_reason IS NULL OR length(btrim(p_reason))<1 OR octet_length(p_reason)>8192)) THEN RAISE EXCEPTION 'INVALID_INPUT'; END IF;
 request_hash:=sha256(convert_to(jsonb_build_array(p_review,p_scope,p_hash,p_outcome,p_reason,p_ack,p_statement)::text,'UTF8'));
 SELECT * INTO prior FROM public.idempotency_records WHERE org_id=p_org AND project_id=p_project AND actor_user_id=actor AND command='reviews.decide.scope' AND operation_key=p_intent::text;
 IF FOUND THEN IF prior.request_digest<>request_hash THEN RAISE EXCEPTION 'IDEMPOTENCY_CONFLICT'; END IF; RETURN prior.result_id; END IF;
 SELECT * INTO r FROM public.review_requests WHERE (org_id,project_id,id)=(p_org,p_project,p_review) AND kind='scope' FOR UPDATE;
 IF NOT FOUND OR r.scope_version_id<>p_scope THEN RAISE EXCEPTION 'STALE_VERSION'; END IF;
 IF r.state<>'pending' THEN RAISE EXCEPTION 'ALREADY_DECIDED'; END IF;
 IF NOT ordyn_private.published_decision_allowed(p_org,p_project,p_review) THEN RAISE EXCEPTION 'RESTRICTED'; END IF;
 SELECT * INTO STRICT s FROM public.scope_versions WHERE (org_id,project_id,id)=(p_org,p_project,p_scope) FOR UPDATE;
 IF p.effective_scope_id IS NOT NULL OR s.status<>'pending' OR s.terms_hash<>decode(p_hash,'hex') THEN RAISE EXCEPTION 'STALE_VERSION'; END IF;
 IF p_outcome='approve' AND (p_ack IS DISTINCT FROM true OR p_statement IS DISTINCT FROM ordyn_private.scope_acknowledgement(s.version_no,s.terms_hash)) THEN RAISE EXCEPTION 'ACKNOWLEDGEMENT_REQUIRED'; END IF;
 at_time:=clock_timestamp();
 SELECT gr.* INTO g FROM public.approver_grants gr JOIN public.project_client_access a ON (gr.org_id,gr.project_id,gr.access_id)=(a.org_id,a.project_id,a.id) JOIN public.client_contacts c ON (a.org_id,a.client_id,a.contact_id)=(c.org_id,c.client_id,c.id)
 WHERE (gr.org_id,gr.project_id)=(p_org,p_project) AND gr.designation='scope_commercial' AND gr.user_id=actor AND gr.effective_at<=at_time AND gr.revoked_at IS NULL AND (gr.expires_at IS NULL OR gr.expires_at>at_time) AND a.role='approver' AND a.accepted_by=actor AND a.revoked_at IS NULL AND c.status='active' AND c.user_id=actor;
 IF NOT FOUND THEN RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE='42501'; END IF;
 SELECT * INTO STRICT u FROM public.auth_users WHERE id=actor;
 INSERT INTO public.decisions(org_id,project_id,id,review_id,authority_grant_id,actor_user_id,actor_name,actor_email,designation,authority_snapshot,target_hash,outcome,reason,acceptance_statement,acknowledged,decided_at)
 VALUES(p_org,p_project,new_decision,p_review,g.id,actor,u.name,u.email,'scope_commercial',jsonb_build_object('grantId',g.id,'effectiveAt',g.effective_at,'expiresAt',g.expires_at,'accessId',g.access_id,'designation',g.designation),s.terms_hash,p_outcome,p_reason,CASE WHEN p_outcome='approve' THEN p_statement END,p_outcome='approve',at_time) RETURNING decided_at INTO at_time;
 UPDATE public.review_requests SET state='decided',closed_at=at_time WHERE (org_id,project_id,id)=(p_org,p_project,p_review);
 IF p_outcome='approve' THEN
   UPDATE public.scope_versions SET status='approved',effective_no=1,decision_id=new_decision WHERE (org_id,project_id,id)=(p_org,p_project,p_scope);
   INSERT INTO public.commitments(org_id,project_id,id,decision_id,scope_version_id,kind,signed_net,currency_code,effective_at) VALUES(p_org,p_project,gen_random_uuid(),new_decision,p_scope,'baseline',s.total_net,s.currency_code,at_time);
   UPDATE public.review_obligations o SET operative=true,updated_at=at_time FROM public.scope_deliverables d WHERE (o.org_id,o.project_id,o.id)=(d.org_id,d.project_id,d.obligation_id) AND (d.org_id,d.project_id,d.scope_version_id)=(p_org,p_project,p_scope) AND d.included;
   UPDATE public.projects SET status='active',effective_scope_id=p_scope,currency_locked_at=coalesce(currency_locked_at,at_time),updated_at=at_time WHERE (org_id,id)=(p_org,p_project);
 ELSE
   UPDATE public.scope_versions SET status=CASE WHEN p_outcome='reject' THEN 'rejected' ELSE 'changes_requested' END WHERE (org_id,project_id,id)=(p_org,p_project,p_scope);
   UPDATE public.projects SET status='draft',updated_at=at_time WHERE (org_id,id)=(p_org,p_project);
 END IF;
 INSERT INTO public.idempotency_records(id,org_id,project_id,actor_user_id,command,operation_key,request_digest,result_type,result_id,result_status,completed_at,expires_at) VALUES(operation_id,p_org,p_project,actor,'reviews.decide.scope',p_intent::text,request_hash,'decision',new_decision,p_outcome,at_time,NULL);
 INSERT INTO public.audit_events(org_id,id,project_id,actor_kind,actor_user_id,actor_role,action,target_type,target_id,target_version,occurred_at,correlation_id,outcome,evidence_digest,metadata) VALUES(p_org,event_id,p_project,'human',actor,'client_approver','scope.decision','scope',p_scope,s.version_no,at_time,operation_id,p_outcome,s.terms_hash,jsonb_build_object('decisionId',new_decision,'authorityGrantId',g.id));
 INSERT INTO public.notifications(org_id,id,project_id,recipient_user_id,audience,type,source_event_id,dedupe_key,target_kind,target_id)
 SELECT p_org,gen_random_uuid(),p_project,m.user_id,'agency','decision',event_id,'scope.decision:'||new_decision||':'||m.id,'scope_review',p_review FROM public.memberships m WHERE m.org_id=p_org AND m.status='enabled' AND (m.role IN ('owner','admin') OR m.id=p.manager_membership_id) ON CONFLICT(org_id,recipient_user_id,dedupe_key) DO NOTHING;
 RETURN new_decision;
END $$;
-- The narrow read projection exposes a frozen document and its receipt only to
-- an authorized project participant; commercial drafts remain agency-only.
CREATE FUNCTION ordyn_private.read_scope_version(p_org uuid,p_project uuid,p_scope uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE s public.scope_versions; p public.projects; r public.review_requests; d public.decisions; role text; client boolean; actor text:=ordyn_private.context_actor(); current_grant public.approver_grants; editable boolean;
BEGIN
 client:=current_setting('ordyn.portal',true)='client';role:=ordyn_private.agency_role(p_org);
 IF (client AND NOT ordyn_private.client_project(p_org,p_project)) OR (NOT client AND NOT ordyn_private.agency_project(p_org,p_project)) THEN RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE='42501'; END IF;
 SELECT * INTO s FROM public.scope_versions WHERE (org_id,project_id,id)=(p_org,p_project,p_scope);
 IF NOT FOUND OR (s.status='draft' AND (client OR role NOT IN ('owner','admin','manager'))) THEN RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE='42501'; END IF;
 SELECT * INTO STRICT p FROM public.projects WHERE (org_id,id)=(p_org,p_project);
 SELECT * INTO r FROM public.review_requests WHERE (org_id,project_id,scope_version_id)=(p_org,p_project,p_scope);
 IF r.id IS NOT NULL THEN SELECT * INTO d FROM public.decisions WHERE (org_id,project_id,review_id)=(p_org,p_project,r.id); END IF;
 SELECT * INTO current_grant FROM public.approver_grants WHERE (org_id,project_id)=(p_org,p_project) AND designation='scope_commercial' AND revoked_at IS NULL AND effective_at<=statement_timestamp() AND (expires_at IS NULL OR expires_at>statement_timestamp());
 editable:=NOT client AND role IN ('owner','admin','manager') AND p.effective_scope_id IS NULL AND p.status IN ('draft','awaiting_scope') AND EXISTS(SELECT FROM ordyn_private.subscription_policy(p_org,statement_timestamp()) WHERE new_work);
 RETURN jsonb_build_object('document',ordyn_private.scope_document(p_org,p_project,p_scope),'status',s.status,'publishedAt',s.published_at,'hash',encode(s.terms_hash,'hex'),'guard',CASE WHEN s.status='draft' THEN ordyn_private.scope_guard(p_org,p_project,p_scope) END,'currentEffective',p.effective_scope_id=s.id,'effectiveNo',s.effective_no,'reviewId',r.id,'reviewState',r.state,'pendingReviewId',(SELECT id FROM public.review_requests WHERE org_id=p_org AND project_id=p_project AND kind='scope' AND state='pending'),'canEdit',editable AND s.status='draft','canPublish',editable AND s.status='draft' AND current_grant.id IS NOT NULL,'canWithdraw',NOT client AND role IN ('owner','admin','manager') AND r.state='pending','canDecide',client AND current_grant.user_id=actor AND r.state='pending' AND (r.expires_at IS NULL OR r.expires_at>statement_timestamp()),'acknowledgementText',CASE WHEN s.terms_hash IS NOT NULL THEN ordyn_private.scope_acknowledgement(s.version_no,s.terms_hash) END,'receipt',CASE WHEN d.id IS NOT NULL THEN jsonb_build_object('id',d.id,'actorName',d.actor_name,'actorEmail',d.actor_email,'decidedAt',d.decided_at,'outcome',d.outcome,'reason',d.reason,'acknowledgementText',d.acceptance_statement,'targetHash',encode(d.target_hash,'hex')) END);
END $$;
REVOKE ALL ON FUNCTION ordyn_private.scope_acknowledgement(integer,bytea),ordyn_private.decide_scope(uuid,uuid,uuid,uuid,text,text,text,boolean,text,uuid),ordyn_private.read_scope_version(uuid,uuid,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION ordyn_private.decide_scope(uuid,uuid,uuid,uuid,text,text,text,boolean,text,uuid) TO client_runtime;
GRANT EXECUTE ON FUNCTION ordyn_private.read_scope_version(uuid,uuid,uuid) TO business_runtime,client_runtime;
-- All writes to initial scope snapshots now pass through the guarded commands.
REVOKE INSERT ON public.scope_versions,public.scope_deliverables,public.deliverables,public.review_obligations FROM business_runtime;
REVOKE UPDATE(summary,inclusions,exclusions,dependencies,agreed_start,agreed_end,total_net,canonical_version,terms_hash,published_at,status) ON public.scope_versions FROM business_runtime;
REVOKE UPDATE ON public.scope_deliverables,public.deliverables,public.review_obligations FROM business_runtime;
