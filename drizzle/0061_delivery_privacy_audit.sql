-- Apply identical finance asset visibility to metadata and content; retain actual actor role in project audit.
CREATE OR REPLACE FUNCTION ordyn_private.file_status(p_org uuid,p_project uuid,p_file uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE a public.attachments; r text;
BEGIN
 r:=ordyn_private.agency_role(p_org);
 SELECT * INTO a FROM public.attachments WHERE (org_id,id)=(p_org,p_file) AND project_id IS NOT DISTINCT FROM p_project;
 IF NOT FOUND OR r IS NULL OR (p_project IS NOT NULL AND NOT ordyn_private.agency_project(p_org,p_project)) OR (a.purpose='organization_logo' AND r NOT IN ('owner','admin') AND NOT EXISTS(SELECT FROM public.organizations WHERE id=p_org AND logo_file_id=a.id)) OR (r='finance' AND (a.state<>'clean' OR (a.purpose='submission' AND (a.visibility<>'shared' OR NOT EXISTS(SELECT FROM public.submission_assets sa JOIN public.submissions s ON (sa.org_id,sa.project_id,sa.submission_id)=(s.org_id,s.project_id,s.id) WHERE (sa.org_id,sa.project_id,sa.attachment_id)=(p_org,p_project,p_file) AND sa.observed_digest=a.sha256 AND s.published_at IS NOT NULL AND s.state<>'draft'))))) THEN RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE='42501'; END IF;
 RETURN jsonb_build_object('id',a.id,'state',a.state,'filename',a.original_filename,'declaredBytes',a.declared_bytes::text,'verifiedBytes',a.verified_bytes::text,'mime',a.verified_mime,'createdAt',a.created_at);
END $$;
CREATE OR REPLACE FUNCTION ordyn_private.record_project_intent(p_org uuid,p_project uuid,p_command text,p_intent uuid,p_digest bytea,p_type text,p_id uuid,p_status text,p_event uuid,p_metadata jsonb,p_evidence bytea DEFAULT NULL) RETURNS void
LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
DECLARE operation_id uuid:=gen_random_uuid(); actor text:=ordyn_private.context_actor(); at_time timestamptz:=clock_timestamp();
BEGIN
 INSERT INTO public.idempotency_records(id,org_id,project_id,actor_user_id,command,operation_key,request_digest,result_type,result_id,result_status,completed_at,expires_at)
 VALUES(operation_id,p_org,p_project,actor,p_command,p_intent::text,p_digest,p_type,p_id,p_status,at_time,CASE WHEN p_type='decision' THEN NULL ELSE at_time+interval '30 days' END);
 INSERT INTO public.audit_events(org_id,id,project_id,actor_kind,actor_user_id,actor_role,action,target_type,target_id,occurred_at,correlation_id,outcome,evidence_digest,metadata)
 VALUES(p_org,p_event,p_project,'human',actor,CASE WHEN current_setting('ordyn.portal',true)='client' THEN (SELECT CASE a.role WHEN 'approver' THEN 'client_approver' ELSE 'client_reviewer' END FROM public.project_client_access a WHERE (a.org_id,a.project_id)=(p_org,p_project) AND a.accepted_by=actor AND a.accepted_at IS NOT NULL AND a.revoked_at IS NULL) ELSE ordyn_private.agency_role(p_org) END,p_command,p_type,p_id,at_time,operation_id,'success',p_evidence,p_metadata);
END $$;

