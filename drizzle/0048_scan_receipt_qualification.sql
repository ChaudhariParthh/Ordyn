CREATE OR REPLACE FUNCTION ordyn_private.complete_scan(p_job uuid,p_token uuid,p_file uuid,p_bytes bigint,p_digest bytea,p_mime text,p_version text,p_definitions timestamptz,p_result text,p_reason text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE j public.jobs; a public.attachments; binding jsonb; result jsonb; held public.usage_reservations; at_time timestamptz;
BEGIN
 IF p_file IS NULL OR p_bytes IS NULL OR p_digest IS NULL OR octet_length(p_digest)<>32 OR p_mime IS NULL OR p_result IS NULL OR p_token IS NULL THEN RAISE EXCEPTION 'INVALID_INPUT'; END IF;
 SELECT * INTO j FROM public.jobs WHERE id=p_job AND kind='scan' AND target_id=p_file;
 IF NOT FOUND THEN RAISE EXCEPTION 'LEASE_UNAVAILABLE' USING ERRCODE='42501'; END IF;
 -- An exact completion retry can only return the existing receipt, with matching digest and recorded result.
 IF j.state='succeeded' AND EXISTS(SELECT FROM public.job_attempts attempt WHERE attempt.job_id=p_job AND attempt.lease_digest=sha256(convert_to(p_token::text,'UTF8')) AND attempt.result='success') THEN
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
