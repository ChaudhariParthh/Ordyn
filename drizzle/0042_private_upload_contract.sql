-- Local file prep is private and reserves the declared byte count under the
-- organization quota lock. Local promotion is an atomic rename, so it never
-- creates an unaccounted second object. Hosted copy capacity remains gated.
CREATE FUNCTION ordyn_private.reserve_file(p_org uuid,p_project uuid,p_submission uuid,p_purpose text,p_name text,p_bytes bigint,p_mime text,p_digest bytea,p_visibility text,p_intent uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE actor text:=ordyn_private.context_actor(); role text; item public.attachments; prior public.idempotency_records; reservation public.usage_reservations; target uuid:=gen_random_uuid(); operation_id uuid:=gen_random_uuid(); request_hash bytea; expiry timestamptz; key text;
BEGIN
 role:=ordyn_private.agency_role(p_org);
 IF coalesce(role,'') NOT IN ('owner','admin','manager','contributor') OR (p_purpose='organization_logo' AND (role NOT IN ('owner','admin') OR p_project IS NOT NULL)) OR (p_purpose='submission' AND (p_project IS NULL OR NOT ordyn_private.agency_project(p_org,p_project))) THEN RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE='42501'; END IF;
 PERFORM ordyn_private.quota_lock(p_org); role:=ordyn_private.agency_role(p_org);
 IF coalesce(role,'') NOT IN ('owner','admin','manager','contributor') OR (p_purpose='organization_logo' AND role NOT IN ('owner','admin')) OR (p_purpose='submission' AND NOT ordyn_private.agency_project(p_org,p_project)) THEN RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE='42501'; END IF;
 IF p_purpose IS NULL OR p_purpose NOT IN ('submission','organization_logo') OR p_intent IS NULL OR p_name IS NULL OR length(p_name) NOT BETWEEN 1 AND 255 OR p_name~'[[:cntrl:]/\\]' OR p_bytes IS NULL OR p_bytes NOT BETWEEN 1 AND 25000000 OR p_visibility NOT IN ('internal','shared') OR (p_digest IS NOT NULL AND octet_length(p_digest)<>32)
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
CREATE FUNCTION ordyn_private.upload_binding(p_org uuid,p_project uuid,p_file uuid,p_reservation uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE item public.attachments; held public.usage_reservations; role text;
BEGIN
 role:=ordyn_private.agency_role(p_org);
 SELECT * INTO item FROM public.attachments WHERE (org_id,id)=(p_org,p_file) AND project_id IS NOT DISTINCT FROM p_project AND created_by=ordyn_private.context_actor();
 IF NOT FOUND OR coalesce(role,'') NOT IN ('owner','admin','manager','contributor') OR (item.purpose='organization_logo' AND role NOT IN ('owner','admin')) OR (item.project_id IS NOT NULL AND NOT ordyn_private.agency_project(p_org,item.project_id)) THEN RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE='42501'; END IF;
 SELECT * INTO held FROM public.usage_reservations WHERE (org_id,id,attachment_id)=(p_org,p_reservation,p_file);
 IF NOT FOUND OR item.state NOT IN ('reserved','quarantined','scanning','clean') OR (item.state='reserved' AND (held.state<>'reserved' OR item.reserved_until<=clock_timestamp())) THEN RAISE EXCEPTION 'UPLOAD_UNAVAILABLE'; END IF;
 IF item.state='reserved' AND NOT ordyn_private.agency_new_work_allowed(p_org) THEN RAISE EXCEPTION 'SUBSCRIPTION_RESTRICTED'; END IF;
 RETURN jsonb_build_object('id',item.id,'key',item.object_key,'declaredBytes',item.declared_bytes::text,'mime',item.claimed_mime,'digest',encode(item.sha256,'hex'),'state',item.state,'jobId',item.scan_job_id);
END $$;
CREATE FUNCTION ordyn_private.finish_upload(p_org uuid,p_project uuid,p_file uuid,p_reservation uuid,p_bytes bigint,p_mime text,p_digest bytea,p_intent uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE item public.attachments; binding jsonb; new_job uuid:=gen_random_uuid(); actor text:=ordyn_private.context_actor(); operation_id uuid:=gen_random_uuid();
BEGIN
 PERFORM ordyn_private.quota_lock(p_org);
 binding:=ordyn_private.upload_binding(p_org,p_project,p_file,p_reservation);
 SELECT * INTO STRICT item FROM public.attachments WHERE (org_id,id)=(p_org,p_file) FOR UPDATE;
 IF p_intent IS NULL OR p_bytes IS DISTINCT FROM item.declared_bytes OR p_mime IS DISTINCT FROM item.claimed_mime OR p_digest IS NULL OR octet_length(p_digest)<>32 OR (item.sha256 IS NOT NULL AND item.sha256<>p_digest) THEN RAISE EXCEPTION 'INVALID_CONTENT'; END IF;
 IF item.state<>'reserved' THEN RETURN jsonb_build_object('id',item.id,'jobId',item.scan_job_id,'state',item.state); END IF;
 INSERT INTO public.jobs(id,scope,org_id,project_id,kind,dedupe_key,target_id,state,available_at,max_attempts,payload)
 VALUES(new_job,'tenant',p_org,p_project,'scan','attachment.scan:'||p_file,p_file,'ready',clock_timestamp(),5,jsonb_build_object('purpose','scan_attachment','reservationId',p_reservation));
 UPDATE public.attachments SET state='quarantined',verified_bytes=p_bytes,sha256=p_digest,verified_mime=p_mime,scan_job_id=new_job,updated_at=clock_timestamp() WHERE (org_id,id)=(p_org,p_file);
 INSERT INTO public.audit_events(org_id,id,project_id,actor_kind,actor_user_id,actor_role,action,target_type,target_id,occurred_at,correlation_id,outcome,metadata)
 VALUES(p_org,gen_random_uuid(),p_project,'human',actor,ordyn_private.agency_role(p_org),'files.quarantine','attachment',p_file,clock_timestamp(),operation_id,'success',jsonb_build_object('bytes',p_bytes));
 RETURN jsonb_build_object('id',p_file,'jobId',new_job,'state','quarantined');
END $$;
REVOKE ALL ON FUNCTION ordyn_private.reserve_file(uuid,uuid,uuid,text,text,bigint,text,bytea,text,uuid),ordyn_private.upload_binding(uuid,uuid,uuid,uuid),ordyn_private.finish_upload(uuid,uuid,uuid,uuid,bigint,text,bytea,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION ordyn_private.reserve_file(uuid,uuid,uuid,text,text,bigint,text,bytea,text,uuid),ordyn_private.upload_binding(uuid,uuid,uuid,uuid),ordyn_private.finish_upload(uuid,uuid,uuid,uuid,bigint,text,bytea,uuid) TO business_runtime;
