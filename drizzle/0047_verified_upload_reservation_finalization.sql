-- Preserve the immutable original reservation deadline. A scan may finish later only if the verified upload job was recorded before the deadline.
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
 UPDATE public.attachments SET state='quarantined',verified_bytes=p_bytes,sha256=p_digest,verified_mime=p_mime,scan_job_id=new_job,updated_at=clock_timestamp() WHERE (org_id,id)=(p_org,p_file);
 INSERT INTO public.audit_events(org_id,id,project_id,actor_kind,actor_user_id,actor_role,action,target_type,target_id,occurred_at,correlation_id,outcome,metadata)
 VALUES(p_org,gen_random_uuid(),p_project,'human',actor,ordyn_private.agency_role(p_org),'files.quarantine','attachment',p_file,clock_timestamp(),operation_id,'success',jsonb_build_object('bytes',p_bytes));
 RETURN jsonb_build_object('id',p_file,'jobId',new_job,'state','quarantined');
END $$;

CREATE OR REPLACE FUNCTION ordyn_private.quota_finalize(p_org uuid,p_reservation uuid,p_state text)
RETURNS public.usage_reservations LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
DECLARE r public.usage_reservations; c public.usage_counters; at_time timestamptz;
BEGIN
  PERFORM ordyn_private.quota_lock(p_org);
  SELECT * INTO STRICT r FROM public.usage_reservations WHERE (org_id,id)=(p_org,p_reservation) FOR UPDATE;
  IF p_state NOT IN ('committed','released') OR p_state IS NULL THEN RAISE EXCEPTION 'INVALID_QUOTA_RESERVATION'; END IF;
  IF r.state=p_state THEN RETURN r; END IF;
  at_time:=clock_timestamp();
  IF r.state<>'reserved' OR (p_state='committed' AND r.expires_at<=at_time AND NOT (r.kind='upload' AND EXISTS(SELECT FROM public.attachments a JOIN public.jobs j ON (a.org_id,a.scan_job_id)=(j.org_id,j.id) WHERE (a.org_id,a.id)=(p_org,r.attachment_id) AND a.state='clean' AND a.verified_bytes IS NOT NULL AND j.kind='scan' AND j.target_id=a.id AND j.created_at<=r.expires_at))) THEN RAISE EXCEPTION 'STALE_QUOTA_RESERVATION'; END IF;
  SELECT * INTO STRICT c FROM public.usage_counters WHERE (org_id,id)=(p_org,r.counter_id);
  -- Finalization follows a verified resource transition in the same transaction.
  CASE r.kind
    WHEN 'agency_invite' THEN
      PERFORM 1 FROM public.invitations i WHERE (i.org_id,i.id)=(p_org,r.invite_id)
        AND ((p_state='committed' AND i.status='accepted' AND EXISTS(
          SELECT 1 FROM public.memberships m WHERE m.org_id=p_org AND m.user_id=i.accepted_by AND m.status='enabled'))
          OR (p_state='released' AND (i.status IN ('revoked','expired') OR (i.status='pending' AND i.expires_at<=at_time))));
    WHEN 'membership' THEN
      PERFORM 1 FROM public.memberships WHERE (org_id,id)=(p_org,r.membership_id)
        AND status=CASE WHEN p_state='committed' THEN 'enabled' ELSE 'revoked' END;
    WHEN 'project' THEN
      PERFORM 1 FROM public.projects WHERE (org_id,id)=(p_org,r.project_id)
        AND ((p_state='committed' AND status IN ('draft','awaiting_scope','active','on_hold'))
          OR (p_state='released' AND status IN ('completed','archived')));
    WHEN 'upload' THEN
      PERFORM 1 FROM public.attachments WHERE (org_id,id)=(p_org,r.attachment_id)
        AND ((p_state='committed' AND state='clean' AND storage_deleted_at IS NULL AND verified_bytes<=r.amount)
          OR (p_state='released' AND storage_deleted_at IS NOT NULL));
    WHEN 'ai' THEN
      PERFORM 1 FROM public.ai_assessments WHERE (org_id,project_id,id)=(p_org,r.assessment_project_id,r.assessment_id)
        AND ((p_state='committed' AND state='succeeded' AND completed_at>=c.period_start AND completed_at<c.period_end)
          OR (p_state='released' AND state='failed'));
  END CASE;
  IF NOT FOUND THEN RAISE EXCEPTION 'INVALID_QUOTA_RESERVATION'; END IF;
  UPDATE public.usage_reservations SET state=p_state,finalized_at=at_time,updated_at=at_time
    WHERE (org_id,id)=(p_org,p_reservation) RETURNING * INTO r;
  PERFORM ordyn_private.quota_recount(p_org,r.counter_id);
  RETURN r;
END $$;

