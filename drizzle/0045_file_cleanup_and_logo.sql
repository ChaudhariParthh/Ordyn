CREATE OR REPLACE FUNCTION ordyn_private.upload_binding(p_org uuid,p_project uuid,p_file uuid,p_reservation uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE item public.attachments; held public.usage_reservations; role text;
BEGIN
 role:=ordyn_private.agency_role(p_org);
 SELECT * INTO item FROM public.attachments WHERE (org_id,id)=(p_org,p_file) AND project_id IS NOT DISTINCT FROM p_project AND created_by=ordyn_private.context_actor();
 IF NOT FOUND OR coalesce(role,'') NOT IN ('owner','admin','manager','contributor') OR (item.purpose='organization_logo' AND role NOT IN ('owner','admin')) OR (item.project_id IS NOT NULL AND NOT ordyn_private.agency_project(p_org,item.project_id)) THEN RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE='42501'; END IF;
 SELECT * INTO held FROM public.usage_reservations WHERE (org_id,id,attachment_id)=(p_org,p_reservation,p_file);
 IF NOT FOUND OR item.state NOT IN ('reserved','quarantined','scanning','clean') OR (item.state='reserved' AND (held.state<>'reserved' OR item.reserved_until<=clock_timestamp())) THEN RAISE EXCEPTION 'UPLOAD_UNAVAILABLE'; END IF;
 IF item.state='reserved' AND NOT ordyn_private.agency_new_work_allowed(p_org) THEN RAISE EXCEPTION 'SUBSCRIPTION_RESTRICTED'; END IF;
 RETURN jsonb_build_object('id',item.id,'key',item.object_key,'declaredBytes',item.declared_bytes::text,'mime',item.claimed_mime,'digest',encode(item.sha256,'hex'),'state',item.state,'jobId',item.scan_job_id,'expiresAt',item.reserved_until);
END $$;
CREATE FUNCTION ordyn_private.file_status(p_org uuid,p_project uuid,p_file uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE a public.attachments; r text;
BEGIN
 r:=ordyn_private.agency_role(p_org);
 SELECT * INTO a FROM public.attachments WHERE (org_id,id)=(p_org,p_file) AND project_id IS NOT DISTINCT FROM p_project;
 IF NOT FOUND OR r IS NULL OR (p_project IS NOT NULL AND NOT ordyn_private.agency_project(p_org,p_project)) OR (a.purpose='organization_logo' AND r NOT IN ('owner','admin') AND NOT EXISTS(SELECT FROM public.organizations WHERE id=p_org AND logo_file_id=a.id)) OR (r='finance' AND a.state<>'clean') THEN RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE='42501'; END IF;
 RETURN jsonb_build_object('id',a.id,'state',a.state,'filename',a.original_filename,'declaredBytes',a.declared_bytes::text,'verifiedBytes',a.verified_bytes::text,'mime',a.verified_mime,'createdAt',a.created_at);
END $$;
CREATE FUNCTION ordyn_private.cancel_file(p_org uuid,p_project uuid,p_file uuid,p_reason text,p_intent uuid) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE a public.attachments; actor text:=ordyn_private.context_actor(); r text; prior public.idempotency_records; op uuid:=gen_random_uuid(); request_hash bytea;
BEGIN
 r:=ordyn_private.agency_role(p_org);
 IF coalesce(r,'') NOT IN ('owner','admin','manager','contributor') OR (p_project IS NOT NULL AND NOT ordyn_private.agency_project(p_org,p_project)) THEN RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE='42501'; END IF;
 PERFORM ordyn_private.quota_lock(p_org);r:=ordyn_private.agency_role(p_org);
 SELECT * INTO a FROM public.attachments WHERE (org_id,id)=(p_org,p_file) AND project_id IS NOT DISTINCT FROM p_project FOR UPDATE;
 IF NOT FOUND OR coalesce(r,'') NOT IN ('owner','admin','manager','contributor') OR (p_project IS NOT NULL AND NOT ordyn_private.agency_project(p_org,p_project)) OR (a.purpose='organization_logo' AND r NOT IN ('owner','admin')) OR (r='contributor' AND actor<>a.created_by) OR a.purpose='export' THEN RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE='42501'; END IF;
 IF p_intent IS NULL OR p_reason IS NULL OR length(btrim(p_reason)) NOT BETWEEN 1 AND 500 THEN RAISE EXCEPTION 'INVALID_INPUT'; END IF;
 request_hash:=sha256(convert_to(jsonb_build_array(p_file,p_reason)::text,'UTF8'));
 SELECT * INTO prior FROM public.idempotency_records WHERE org_id=p_org AND project_id IS NOT DISTINCT FROM p_project AND actor_user_id=actor AND command='files.cancel' AND operation_key=p_intent::text;
 IF FOUND THEN IF prior.request_digest<>request_hash THEN RAISE EXCEPTION 'IDEMPOTENCY_CONFLICT'; END IF;RETURN p_file; END IF;
 IF EXISTS(SELECT FROM public.submission_assets WHERE (org_id,attachment_id)=(p_org,p_file)) OR EXISTS(SELECT FROM public.organizations WHERE id=p_org AND logo_file_id=p_file) THEN RAISE EXCEPTION 'UNRESOLVED_WORK'; END IF;
 IF a.state NOT IN ('deleted','delete_pending') THEN UPDATE public.attachments SET state='delete_pending',updated_at=clock_timestamp() WHERE (org_id,id)=(p_org,p_file); END IF;
 IF a.state<>'deleted' THEN INSERT INTO public.jobs(id,scope,org_id,project_id,kind,dedupe_key,target_id,state,available_at,max_attempts,payload)
 VALUES(gen_random_uuid(),'tenant',p_org,p_project,'expiry','attachment.cancel:'||p_file,p_file,'ready',clock_timestamp(),5,jsonb_build_object('purpose','attachment_cleanup')) ON CONFLICT(dedupe_key) DO NOTHING; END IF;
 INSERT INTO public.idempotency_records(id,org_id,project_id,actor_user_id,command,operation_key,request_digest,result_type,result_id,result_status,completed_at,expires_at)
 VALUES(op,p_org,p_project,actor,'files.cancel',p_intent::text,request_hash,'attachment',p_file,'delete_pending',clock_timestamp(),clock_timestamp()+interval '30 days');
 INSERT INTO public.audit_events(org_id,id,project_id,actor_kind,actor_user_id,actor_role,action,target_type,target_id,occurred_at,correlation_id,outcome,metadata)
 VALUES(p_org,gen_random_uuid(),p_project,'human',actor,r,'files.cancel','attachment',p_file,clock_timestamp(),op,'success',jsonb_build_object('reason',p_reason));
 RETURN p_file;
END $$;
CREATE FUNCTION ordyn_private.prepare_file_cleanup(p_job uuid,p_token uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE j public.jobs; a public.attachments;
BEGIN
 SELECT * INTO j FROM public.jobs WHERE id=p_job AND lease_token=p_token AND lease_until>clock_timestamp() AND state='leased' AND kind='expiry' AND payload->>'purpose'='attachment_cleanup';
 IF NOT FOUND THEN RAISE EXCEPTION 'LEASE_UNAVAILABLE' USING ERRCODE='42501'; END IF;
 PERFORM ordyn_private.quota_lock(j.org_id);
 SELECT * INTO j FROM public.jobs WHERE id=p_job AND lease_token=p_token AND lease_until>clock_timestamp() AND state='leased' FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'LEASE_UNAVAILABLE' USING ERRCODE='42501'; END IF;
 SELECT * INTO a FROM public.attachments WHERE (org_id,id)=(j.org_id,j.target_id) AND project_id IS NOT DISTINCT FROM j.project_id FOR UPDATE;
 IF NOT FOUND OR a.storage_deleted_at IS NOT NULL OR NOT(a.state='delete_pending' OR a.state='reserved' AND a.reserved_until<=clock_timestamp()) THEN RETURN NULL; END IF;
 IF EXISTS(SELECT FROM public.submission_assets WHERE (org_id,attachment_id)=(a.org_id,a.id)) OR EXISTS(SELECT FROM public.organizations WHERE id=a.org_id AND logo_file_id=a.id) OR EXISTS(SELECT FROM public.retention_holds WHERE org_id=a.org_id AND released_at IS NULL AND (project_id IS NULL OR project_id=a.project_id)) THEN RAISE EXCEPTION 'UNRESOLVED_WORK'; END IF;
 UPDATE public.attachments SET state='delete_pending',updated_at=clock_timestamp() WHERE (org_id,id)=(a.org_id,a.id);
 RETURN jsonb_build_object('attachmentId',a.id,'quarantineKey','quarantine/'||a.org_id||'/'||coalesce(a.project_id::text,'org')||'/'||a.id,'finalKey','clean/'||a.org_id||'/'||coalesce(a.project_id::text,'org')||'/'||a.id);
END $$;
CREATE FUNCTION ordyn_private.confirm_file_deleted(p_job uuid,p_token uuid) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE j public.jobs; a public.attachments; held public.usage_reservations; binding jsonb;
BEGIN
 binding:=ordyn_private.prepare_file_cleanup(p_job,p_token);IF binding IS NULL THEN RETURN false; END IF;
 SELECT * INTO STRICT j FROM public.jobs WHERE id=p_job;
 UPDATE public.attachments SET state='deleted',storage_deleted_at=clock_timestamp(),updated_at=clock_timestamp() WHERE (org_id,id)=(j.org_id,j.target_id) RETURNING * INTO a;
 SELECT * INTO held FROM public.usage_reservations WHERE org_id=a.org_id AND attachment_id=a.id ORDER BY created_at DESC LIMIT 1;
 IF FOUND THEN IF held.state='reserved' THEN PERFORM ordyn_private.quota_finalize(a.org_id,held.id,'released'); ELSE PERFORM ordyn_private.quota_recount(a.org_id,held.counter_id); END IF; END IF;
 INSERT INTO public.audit_events(org_id,id,project_id,actor_kind,actor_role,action,target_type,target_id,occurred_at,correlation_id,outcome,metadata)
 VALUES(a.org_id,gen_random_uuid(),a.project_id,'system','system','files.deleted','attachment',a.id,clock_timestamp(),j.id,'success','{}');
 RETURN true;
END $$;
CREATE FUNCTION ordyn_private.set_organization_logo(p_org uuid,p_file uuid,p_intent uuid) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE actor text:=ordyn_private.context_actor(); r text; op uuid:=gen_random_uuid(); prior public.idempotency_records; request_hash bytea;
BEGIN
 IF coalesce(ordyn_private.agency_role(p_org),'') NOT IN ('owner','admin') THEN RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE='42501'; END IF;
 PERFORM ordyn_private.quota_lock(p_org);r:=ordyn_private.agency_role(p_org);
 IF coalesce(r,'') NOT IN ('owner','admin') OR p_intent IS NULL OR NOT EXISTS(SELECT FROM public.attachments WHERE (org_id,id)=(p_org,p_file) AND purpose='organization_logo' AND project_id IS NULL AND state='clean' AND storage_deleted_at IS NULL) THEN RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE='42501'; END IF;
 request_hash:=sha256(convert_to(p_file::text,'UTF8'));
 SELECT * INTO prior FROM public.idempotency_records WHERE org_id=p_org AND project_id IS NULL AND actor_user_id=actor AND command='organization.logo' AND operation_key=p_intent::text;
 IF FOUND THEN IF prior.request_digest<>request_hash THEN RAISE EXCEPTION 'IDEMPOTENCY_CONFLICT'; END IF;RETURN p_file; END IF;
 IF NOT ordyn_private.agency_new_work_allowed(p_org) THEN RAISE EXCEPTION 'SUBSCRIPTION_RESTRICTED'; END IF;
 UPDATE public.organizations SET logo_file_id=p_file,updated_at=clock_timestamp() WHERE id=p_org;
 INSERT INTO public.idempotency_records(id,org_id,actor_user_id,command,operation_key,request_digest,result_type,result_id,result_status,completed_at,expires_at)
 VALUES(op,p_org,actor,'organization.logo',p_intent::text,request_hash,'attachment',p_file,'clean',clock_timestamp(),clock_timestamp()+interval '30 days');
 INSERT INTO public.audit_events(org_id,id,actor_kind,actor_user_id,actor_role,action,target_type,target_id,occurred_at,correlation_id,outcome,metadata)
 VALUES(p_org,gen_random_uuid(),'human',actor,r,'organization.logo','attachment',p_file,clock_timestamp(),op,'success','{}');
 RETURN p_file;
END $$;
REVOKE ALL ON FUNCTION ordyn_private.file_status(uuid,uuid,uuid),ordyn_private.cancel_file(uuid,uuid,uuid,text,uuid),ordyn_private.prepare_file_cleanup(uuid,uuid),ordyn_private.confirm_file_deleted(uuid,uuid),ordyn_private.set_organization_logo(uuid,uuid,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION ordyn_private.file_status(uuid,uuid,uuid),ordyn_private.cancel_file(uuid,uuid,uuid,text,uuid),ordyn_private.set_organization_logo(uuid,uuid,uuid) TO business_runtime;
GRANT EXECUTE ON FUNCTION ordyn_private.prepare_file_cleanup(uuid,uuid),ordyn_private.confirm_file_deleted(uuid,uuid) TO job_runtime;
