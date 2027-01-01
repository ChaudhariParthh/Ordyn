-- Uploaded bytes remain reserved until scanning or verified deletion.
CREATE OR REPLACE FUNCTION ordyn_private.finish_upload(p_org uuid,p_project uuid,p_file uuid,p_reservation uuid,p_bytes bigint,p_mime text,p_digest bytea,p_intent uuid) RETURNS jsonb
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
 UPDATE public.usage_reservations SET expires_at=NULL,updated_at=clock_timestamp() WHERE (org_id,id,attachment_id)=(p_org,p_reservation,p_file) AND state='reserved';
 UPDATE public.attachments SET state='quarantined',verified_bytes=p_bytes,sha256=p_digest,verified_mime=p_mime,scan_job_id=new_job,updated_at=clock_timestamp() WHERE (org_id,id)=(p_org,p_file);
 INSERT INTO public.audit_events(org_id,id,project_id,actor_kind,actor_user_id,actor_role,action,target_type,target_id,occurred_at,correlation_id,outcome,metadata)
 VALUES(p_org,gen_random_uuid(),p_project,'human',actor,ordyn_private.agency_role(p_org),'files.quarantine','attachment',p_file,clock_timestamp(),operation_id,'success',jsonb_build_object('bytes',p_bytes));
 RETURN jsonb_build_object('id',p_file,'jobId',new_job,'state','quarantined');
END $$;
CREATE FUNCTION ordyn_private.scan_binding(p_job uuid,p_token uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE j public.jobs; a public.attachments;
BEGIN
 SELECT * INTO j FROM public.jobs WHERE id=p_job AND lease_token=p_token AND state='leased' AND lease_until>clock_timestamp() AND kind='scan' AND payload->>'purpose'='scan_attachment';
 IF NOT FOUND THEN RAISE EXCEPTION 'LEASE_UNAVAILABLE' USING ERRCODE='42501'; END IF;
 PERFORM ordyn_private.quota_lock(j.org_id);
 SELECT * INTO j FROM public.jobs WHERE id=p_job AND lease_token=p_token AND state='leased' AND lease_until>clock_timestamp() FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'LEASE_UNAVAILABLE' USING ERRCODE='42501'; END IF;
 SELECT * INTO a FROM public.attachments WHERE (org_id,id,scan_job_id)=(j.org_id,j.target_id,j.id) AND project_id IS NOT DISTINCT FROM j.project_id AND state IN ('quarantined','scanning') FOR UPDATE;
 IF NOT FOUND THEN RETURN NULL; END IF;
 UPDATE public.attachments SET state='scanning',updated_at=clock_timestamp() WHERE (org_id,id)=(a.org_id,a.id);
 RETURN jsonb_build_object('attachmentId',a.id,'key',a.object_key,'digest',encode(a.sha256,'hex'),'bytes',a.verified_bytes::text,'mime',a.verified_mime,'leaseUntil',j.lease_until,'finalKey','clean/'||a.org_id||'/'||coalesce(a.project_id::text,'org')||'/'||a.id);
END $$;
CREATE FUNCTION ordyn_private.complete_scan(p_job uuid,p_token uuid,p_file uuid,p_bytes bigint,p_digest bytea,p_mime text,p_version text,p_definitions timestamptz,p_result text,p_reason text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE j public.jobs; a public.attachments; binding jsonb; result jsonb; held public.usage_reservations; at_time timestamptz;
BEGIN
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
CREATE FUNCTION ordyn_private.renew_scan(p_job uuid,p_token uuid) RETURNS timestamptz
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE deadline timestamptz;
BEGIN
 UPDATE public.jobs j SET lease_until=least(clock_timestamp()+interval '5 minutes',a.started_at+interval '15 minutes'),updated_at=clock_timestamp()
 FROM public.job_attempts a WHERE j.id=p_job AND j.lease_token=p_token AND j.kind='scan' AND j.state='leased' AND j.lease_until>clock_timestamp() AND a.job_id=j.id AND a.attempt_no=j.attempt_count AND a.result='started' AND a.started_at+interval '15 minutes'>clock_timestamp() RETURNING j.lease_until INTO deadline;
 IF NOT FOUND THEN RAISE EXCEPTION 'LEASE_UNAVAILABLE' USING ERRCODE='42501'; END IF;RETURN deadline;
END $$;
CREATE FUNCTION ordyn_private.read_private_file(p_org uuid,p_project uuid,p_file uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE a public.attachments; role text; published boolean; actor text:=ordyn_private.context_actor();
BEGIN
 SELECT * INTO a FROM public.attachments WHERE (org_id,id)=(p_org,p_file) AND project_id IS NOT DISTINCT FROM p_project AND state='clean' AND storage_deleted_at IS NULL;
 IF NOT FOUND THEN RAISE EXCEPTION 'FILE_NOT_CLEAN' USING ERRCODE='42501'; END IF;
 published:=EXISTS(SELECT FROM public.submission_assets sa JOIN public.submissions s ON (sa.org_id,sa.project_id,sa.submission_id)=(s.org_id,s.project_id,s.id) WHERE (sa.org_id,sa.project_id,sa.attachment_id)=(p_org,p_project,p_file) AND sa.observed_digest=a.sha256 AND s.published_at IS NOT NULL AND s.state<>'draft');
 IF current_setting('ordyn.portal',true)='client' THEN
   IF p_project IS NULL OR NOT ordyn_private.client_project(p_org,p_project) OR a.purpose<>'submission' OR a.visibility<>'shared' OR NOT published THEN RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE='42501'; END IF;
 ELSE
   role:=ordyn_private.agency_role(p_org);
   IF role IS NULL OR (p_project IS NOT NULL AND NOT ordyn_private.agency_project(p_org,p_project)) THEN RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE='42501'; END IF;
   IF a.purpose='organization_logo' AND role NOT IN ('owner','admin') AND NOT EXISTS(SELECT FROM public.organizations WHERE id=p_org AND logo_file_id=p_file) THEN RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE='42501'; END IF;
   IF a.purpose='submission' AND role='finance' AND (a.visibility<>'shared' OR NOT published) THEN RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE='42501'; END IF;
   IF a.purpose='export' AND (role NOT IN ('owner','admin','finance') OR NOT EXISTS(SELECT FROM public.export_requests e WHERE e.org_id=p_org AND e.result_attachment_id=p_file AND e.state='ready' AND e.expires_at>clock_timestamp() AND (e.created_by=actor OR role IN ('owner','admin')) AND (role<>'finance' OR e.kind='financial'))) THEN RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE='42501'; END IF;
 END IF;
 RETURN jsonb_build_object('id',a.id,'key',a.object_key,'digest',encode(a.sha256,'hex'),'bytes',a.verified_bytes::text,'mime',a.verified_mime,'filename',a.original_filename);
END $$;
REVOKE ALL ON FUNCTION ordyn_private.scan_binding(uuid,uuid),ordyn_private.complete_scan(uuid,uuid,uuid,bigint,bytea,text,text,timestamptz,text,text),ordyn_private.renew_scan(uuid,uuid),ordyn_private.read_private_file(uuid,uuid,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION ordyn_private.scan_binding(uuid,uuid),ordyn_private.complete_scan(uuid,uuid,uuid,bigint,bytea,text,text,timestamptz,text,text),ordyn_private.renew_scan(uuid,uuid) TO job_runtime;
GRANT EXECUTE ON FUNCTION ordyn_private.read_private_file(uuid,uuid,uuid) TO business_runtime,client_runtime;
