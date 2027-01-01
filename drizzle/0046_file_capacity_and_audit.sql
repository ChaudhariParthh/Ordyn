-- Aggregate local preview capacity and defensive file decision validation.
CREATE OR REPLACE FUNCTION ordyn_private.reserve_file(p_org uuid,p_project uuid,p_submission uuid,p_purpose text,p_name text,p_bytes bigint,p_mime text,p_digest bytea,p_visibility text,p_intent uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE actor text:=ordyn_private.context_actor(); role text; item public.attachments; prior public.idempotency_records; reservation public.usage_reservations; target uuid:=gen_random_uuid(); operation_id uuid:=gen_random_uuid(); request_hash bytea; expiry timestamptz; key text;
BEGIN
 role:=ordyn_private.agency_role(p_org);
 IF coalesce(role,'') NOT IN ('owner','admin','manager','contributor') OR (p_purpose='organization_logo' AND (role NOT IN ('owner','admin') OR p_project IS NOT NULL)) OR (p_purpose='submission' AND (p_project IS NULL OR NOT ordyn_private.agency_project(p_org,p_project))) THEN RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE='42501'; END IF;
 PERFORM ordyn_private.quota_lock(p_org); role:=ordyn_private.agency_role(p_org);
 IF coalesce(role,'') NOT IN ('owner','admin','manager','contributor') OR (p_purpose='organization_logo' AND role NOT IN ('owner','admin')) OR (p_purpose='submission' AND NOT ordyn_private.agency_project(p_org,p_project)) THEN RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE='42501'; END IF;
 IF p_purpose IS NULL OR p_purpose NOT IN ('submission','organization_logo') OR p_intent IS NULL OR p_name IS NULL OR length(p_name) NOT BETWEEN 1 AND 255 OR p_name~'[[:cntrl:]/\\]' OR p_bytes IS NULL OR p_bytes NOT BETWEEN 1 AND 25000000 OR coalesce(p_visibility,'') NOT IN ('internal','shared') OR (p_digest IS NOT NULL AND octet_length(p_digest)<>32)
 OR coalesce(p_mime,'') NOT IN ('image/png','image/jpeg','image/webp','image/gif','application/pdf','text/plain','text/csv','application/zip','video/mp4','video/webm') OR (p_purpose='organization_logo' AND p_mime NOT IN ('image/png','image/jpeg','image/webp')) OR (p_submission IS NOT NULL AND p_purpose<>'submission') THEN RAISE EXCEPTION 'INVALID_INPUT'; END IF;
 IF p_project IS NOT NULL THEN
   PERFORM ordyn_private.lock_project(p_org,p_project);
   IF EXISTS(SELECT FROM public.projects WHERE (org_id,id)=(p_org,p_project) AND status IN ('on_hold','completed','archived')) THEN RAISE EXCEPTION 'STALE_STATE'; END IF;
   IF p_submission IS NOT NULL AND NOT EXISTS(SELECT FROM public.submissions WHERE (org_id,project_id,id)=(p_org,p_project,p_submission) AND state='draft') THEN RAISE EXCEPTION 'STALE_STATE'; END IF;
 END IF;
 request_hash:=sha256(convert_to(jsonb_build_array(p_project,p_submission,p_purpose,p_name,p_bytes,p_mime,encode(p_digest,'hex'),p_visibility)::text,'UTF8'));
 SELECT * INTO prior FROM public.idempotency_records WHERE org_id=p_org AND project_id IS NOT DISTINCT FROM p_project AND actor_user_id=actor AND command='files.reserveUpload' AND operation_key=p_intent::text;
 IF FOUND THEN
   IF prior.request_digest<>request_hash THEN RAISE EXCEPTION 'IDEMPOTENCY_CONFLICT'; END IF;
   SELECT * INTO STRICT item FROM public.attachments WHERE (org_id,id)=(p_org,prior.result_id);
   SELECT * INTO STRICT reservation FROM public.usage_reservations WHERE org_id=p_org AND attachment_id=item.id ORDER BY created_at DESC LIMIT 1;
   RETURN jsonb_build_object('id',item.id,'reservationId',reservation.id,'expiresAt',item.reserved_until,'state',item.state,'declaredBytes',item.declared_bytes::text,'filename',item.original_filename);
 END IF;
 IF NOT ordyn_private.agency_new_work_allowed(p_org) THEN RAISE EXCEPTION 'SUBSCRIPTION_RESTRICTED'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('ordyn.local.private.storage',0));
 IF (SELECT coalesce(sum(greatest(declared_bytes,coalesce(verified_bytes,0))),0) FROM public.attachments WHERE provider='local' AND bucket='private' AND storage_deleted_at IS NULL)+p_bytes>1000000000 THEN RAISE EXCEPTION 'CAPACITY_UNAVAILABLE'; END IF;
 expiry:=clock_timestamp()+interval '15 minutes';key:='quarantine/'||p_org||'/'||coalesce(p_project::text,'org')||'/'||target;
 INSERT INTO public.attachments(org_id,id,project_id,purpose,provider,bucket,object_key,original_filename,declared_bytes,claimed_mime,sha256,state,visibility,reserved_until,created_by)
 VALUES(p_org,target,p_project,p_purpose,'local','private',key,p_name,p_bytes,p_mime,p_digest,'reserved',p_visibility,expiry,actor) RETURNING * INTO item;
 reservation:=ordyn_private.quota_reserve(p_org,'upload',target,NULL,p_bytes,operation_id::text,expiry);
 INSERT INTO public.idempotency_records(id,org_id,project_id,actor_user_id,command,operation_key,request_digest,result_type,result_id,result_status,completed_at,expires_at)
 VALUES(operation_id,p_org,p_project,actor,'files.reserveUpload',p_intent::text,request_hash,'attachment',target,'reserved',clock_timestamp(),clock_timestamp()+interval '30 days');
 INSERT INTO public.jobs(id,scope,org_id,project_id,kind,dedupe_key,target_id,state,available_at,max_attempts,payload)
 VALUES(gen_random_uuid(),'tenant',p_org,p_project,'expiry','attachment.expiry:'||target,target,'ready',expiry,5,jsonb_build_object('purpose','attachment_cleanup','reservationId',reservation.id));
 INSERT INTO public.audit_events(org_id,id,project_id,actor_kind,actor_user_id,actor_role,action,target_type,target_id,occurred_at,correlation_id,outcome,metadata)
 VALUES(p_org,gen_random_uuid(),p_project,'human',actor,role,'files.reserveUpload','attachment',target,clock_timestamp(),operation_id,'success',jsonb_build_object('purpose',p_purpose,'declaredBytes',p_bytes));
 RETURN jsonb_build_object('id',item.id,'reservationId',reservation.id,'expiresAt',item.reserved_until,'state',item.state,'declaredBytes',item.declared_bytes::text,'filename',item.original_filename);
END $$;
CREATE OR REPLACE FUNCTION ordyn_private.complete_scan(p_job uuid,p_token uuid,p_file uuid,p_bytes bigint,p_digest bytea,p_mime text,p_version text,p_definitions timestamptz,p_result text,p_reason text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE j public.jobs; a public.attachments; binding jsonb; result jsonb; held public.usage_reservations; at_time timestamptz;
BEGIN
 IF p_file IS NULL OR p_bytes IS NULL OR p_digest IS NULL OR octet_length(p_digest)<>32 OR p_mime IS NULL OR p_result IS NULL OR p_token IS NULL THEN RAISE EXCEPTION 'INVALID_INPUT'; END IF;
 SELECT * INTO j FROM public.jobs WHERE id=p_job AND kind='scan' AND target_id=p_file;
 IF NOT FOUND THEN RAISE EXCEPTION 'LEASE_UNAVAILABLE' USING ERRCODE='42501'; END IF;
 -- An exact completion retry can only return the existing receipt, with matching digest and recorded result.
 IF j.state='succeeded' AND EXISTS(SELECT FROM public.job_attempts WHERE job_id=p_job AND lease_digest=sha256(convert_to(p_token::text,'UTF8')) AND result='success') THEN
   SELECT * INTO STRICT a FROM public.attachments WHERE (org_id,id)=(j.org_id,p_file);
   IF a.sha256=p_digest AND a.verified_bytes=p_bytes AND a.verified_mime=p_mime AND a.scan_result=p_result AND a.scanner_version=p_version AND a.definitions_at=p_definitions THEN RETURN jsonb_build_object('accepted',true,'jobState','succeeded'); END IF;
   RAISE EXCEPTION 'STALE_STATE';
 END IF;
 binding:=ordyn_private.scan_binding(p_job,p_token);
 IF binding IS NULL OR binding->>'attachmentId'<>p_file::text OR binding->>'digest'<>encode(p_digest,'hex') OR binding->>'bytes'<>p_bytes::text OR binding->>'mime'<>p_mime OR p_result NOT IN ('clean','infected','error') OR p_version IS NULL OR length(p_version) NOT BETWEEN 1 AND 120 OR p_definitions IS NULL THEN RAISE EXCEPTION 'STALE_STATE'; END IF;
 at_time:=clock_timestamp();
 IF p_definitions>at_time+interval '5 minutes' OR p_definitions<at_time-interval '48 hours' THEN RAISE EXCEPTION 'STALE_DEFINITIONS'; END IF;
 SELECT * INTO STRICT a FROM public.attachments WHERE (org_id,id)=(j.org_id,p_file) FOR UPDATE;
 IF p_result='clean' THEN
   UPDATE public.attachments SET state='clean',object_key=binding->>'finalKey',scanner_version=p_version,definitions_at=p_definitions,scanned_at=at_time,scan_result='clean',updated_at=at_time WHERE (org_id,id)=(a.org_id,a.id);
   SELECT * INTO STRICT held FROM public.usage_reservations WHERE org_id=a.org_id AND attachment_id=a.id AND state='reserved';PERFORM ordyn_private.quota_finalize(a.org_id,held.id,'committed');
   result:=ordyn_private.finish_job(p_job,p_token,'success',NULL,'clamav',NULL);
 ELSIF p_result='infected' THEN
   UPDATE public.attachments SET state='rejected',scanner_version=p_version,definitions_at=p_definitions,scanned_at=at_time,scan_result='infected',updated_at=at_time WHERE (org_id,id)=(a.org_id,a.id);
   result:=ordyn_private.finish_job(p_job,p_token,'success',NULL,'clamav',NULL);
 ELSE
   result:=ordyn_private.finish_job(p_job,p_token,'transient_failure',coalesce(p_reason,'SCAN_ERROR'),'clamav',NULL);
   UPDATE public.attachments SET state=CASE WHEN result->>'state'='dead' THEN 'failed' ELSE 'quarantined' END,scanner_version=p_version,definitions_at=p_definitions,scanned_at=at_time,scan_result='error',updated_at=at_time WHERE (org_id,id)=(a.org_id,a.id);
 END IF;
 INSERT INTO public.audit_events(org_id,id,project_id,actor_kind,actor_role,action,target_type,target_id,occurred_at,correlation_id,outcome,metadata)
 VALUES(a.org_id,gen_random_uuid(),a.project_id,'system','scanner','files.scan','attachment',a.id,at_time,j.id,p_result,jsonb_build_object('scannerVersion',p_version,'definitionsAt',p_definitions));
 RETURN jsonb_build_object('accepted',true,'jobState',result->>'state');
END $$;
CREATE FUNCTION ordyn_private.audit_private_download(p_org uuid,p_project uuid,p_file uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE result jsonb; actor text:=ordyn_private.context_actor(); role text;
BEGIN
 result:=ordyn_private.read_private_file(p_org,p_project,p_file);
 role:=CASE WHEN current_setting('ordyn.portal',true)='client' THEN 'client' ELSE ordyn_private.agency_role(p_org) END;
 INSERT INTO public.audit_events(org_id,id,project_id,actor_kind,actor_user_id,actor_role,action,target_type,target_id,occurred_at,correlation_id,outcome,evidence_digest,metadata)
 VALUES(p_org,gen_random_uuid(),p_project,'human',actor,role,'files.download','attachment',p_file,clock_timestamp(),gen_random_uuid(),'authorized',decode(result->>'digest','hex'),'{}');
 RETURN result;
END $$;
CREATE FUNCTION ordyn_private.guard_organization_logo() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
BEGIN
 IF NEW.logo_file_id IS DISTINCT FROM OLD.logo_file_id AND NEW.logo_file_id IS NOT NULL AND NOT EXISTS(SELECT FROM public.attachments WHERE org_id=NEW.id AND id=NEW.logo_file_id AND purpose='organization_logo' AND project_id IS NULL AND state='clean' AND storage_deleted_at IS NULL) THEN RAISE EXCEPTION 'Logo requires a clean attachment' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER organization_logo_guard BEFORE UPDATE OF logo_file_id ON public.organizations FOR EACH ROW EXECUTE FUNCTION ordyn_private.guard_organization_logo();
REVOKE ALL ON FUNCTION ordyn_private.audit_private_download(uuid,uuid,uuid),ordyn_private.guard_organization_logo() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION ordyn_private.audit_private_download(uuid,uuid,uuid) TO business_runtime,client_runtime;
