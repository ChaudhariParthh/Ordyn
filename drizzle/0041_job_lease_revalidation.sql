-- Revalidate lease after lock waits and audit each actual expiry transition.
CREATE OR REPLACE FUNCTION ordyn_private.finish_job(p_id uuid,p_token uuid,p_result text,p_error text,p_provider text,p_reference text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE item public.jobs; attempt public.job_attempts; at_time timestamptz:=clock_timestamp(); next_state text; next_time timestamptz; attempt_result text;
BEGIN
 IF p_id IS NULL OR p_token IS NULL OR coalesce(p_result,'') NOT IN ('success','transient_failure','permanent_failure','unknown','cancelled') OR (p_error IS NOT NULL AND p_error!~'^[A-Z0-9_]{1,64}$') OR (p_provider IS NOT NULL AND p_provider!~'^[a-z0-9_-]{1,40}$') OR (p_reference IS NOT NULL AND (length(p_reference)>160 OR p_reference~'[[:space:][:cntrl:]]')) THEN RAISE EXCEPTION 'INVALID_INPUT'; END IF;
 SELECT * INTO item FROM public.jobs WHERE id=p_id FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'LEASE_UNAVAILABLE' USING ERRCODE='42501'; END IF;
 at_time:=clock_timestamp();
 SELECT * INTO attempt FROM public.job_attempts WHERE job_id=p_id AND lease_digest=sha256(convert_to(p_token::text,'UTF8'));
 IF NOT FOUND THEN RAISE EXCEPTION 'LEASE_UNAVAILABLE' USING ERRCODE='42501'; END IF;
 attempt_result:=CASE WHEN p_result='cancelled' THEN 'permanent_failure' ELSE p_result END;
 IF attempt.result<>'started' THEN
   IF attempt.error_code='LEASE_EXPIRED' OR attempt.result IS DISTINCT FROM attempt_result OR (p_result='cancelled') IS DISTINCT FROM (attempt.final_state='cancelled') OR attempt.error_code IS DISTINCT FROM p_error OR attempt.provider IS DISTINCT FROM p_provider OR attempt.provider_message_ref IS DISTINCT FROM p_reference THEN RAISE EXCEPTION 'LEASE_UNAVAILABLE' USING ERRCODE='42501'; END IF;
   RETURN jsonb_build_object('attempt',attempt.attempt_no,'result',p_result,'state',attempt.final_state);
 END IF;
 IF item.state<>'leased' OR item.lease_token<>p_token OR item.lease_until<=at_time OR item.attempt_count<>attempt.attempt_no THEN RAISE EXCEPTION 'LEASE_UNAVAILABLE' USING ERRCODE='42501'; END IF;
 next_state:=CASE WHEN p_result='success' THEN 'succeeded' WHEN p_result='cancelled' THEN 'cancelled' WHEN p_result IN ('transient_failure','unknown') AND item.attempt_count<item.max_attempts THEN 'retry' ELSE 'dead' END;
 IF next_state='retry' THEN next_time:=CASE WHEN p_error='MAIL_CAPACITY' THEN at_time+interval '24 hours' ELSE at_time+make_interval(secs=>least(3600,30*power(2,least(item.attempt_count-1,7))::int)+(random()*10)::int) END; END IF;
 UPDATE public.job_attempts SET result=attempt_result,finished_at=at_time,error_code=p_error,provider=p_provider,provider_message_ref=p_reference,next_attempt_at=next_time,final_state=next_state WHERE id=attempt.id;
 UPDATE public.jobs SET state=next_state,available_at=coalesce(next_time,available_at),lease_until=NULL,lease_token=NULL,updated_at=at_time,last_error_code=p_error,
 completed_at=CASE WHEN next_state='retry' THEN NULL ELSE at_time END,payload=CASE WHEN next_state IN ('succeeded','cancelled') AND kind='auth_mail' THEN '{}'::jsonb ELSE payload END WHERE id=p_id;
 RETURN jsonb_build_object('attempt',attempt.attempt_no,'result',p_result,'state',next_state);
END $$;

CREATE OR REPLACE FUNCTION ordyn_private.reconcile_lifecycle_job(p_id uuid,p_token uuid) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE j public.jobs;
BEGIN
 SELECT * INTO j FROM public.jobs WHERE id=p_id AND lease_token=p_token AND lease_until>clock_timestamp() AND state='leased' AND kind='reconcile' AND payload->>'purpose'='subscription_deadline';
 IF NOT FOUND THEN RAISE EXCEPTION 'LEASE_UNAVAILABLE' USING ERRCODE='42501'; END IF;
 PERFORM ordyn_private.quota_lock(j.org_id);
 SELECT * INTO j FROM public.jobs WHERE id=p_id AND lease_token=p_token AND lease_until>clock_timestamp() AND state='leased' AND kind='reconcile' AND payload->>'purpose'='subscription_deadline' FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'LEASE_UNAVAILABLE' USING ERRCODE='42501'; END IF;
 RETURN ordyn_private.reconcile_subscription_lifecycle(j.org_id,j.target_id);
END $$;
CREATE OR REPLACE FUNCTION ordyn_private.expire_identity_target(p_id uuid,p_token uuid) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE j public.jobs; i public.invitations; held public.usage_reservations;
BEGIN
 SELECT * INTO j FROM public.jobs WHERE id=p_id AND lease_token=p_token AND state='leased' AND lease_until>clock_timestamp() AND kind='expiry';
 IF NOT FOUND THEN RAISE EXCEPTION 'LEASE_UNAVAILABLE' USING ERRCODE='42501'; END IF;
 PERFORM ordyn_private.quota_lock(j.org_id);
 SELECT * INTO j FROM public.jobs WHERE id=p_id AND lease_token=p_token AND state='leased' AND lease_until>clock_timestamp() AND kind='expiry' FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'LEASE_UNAVAILABLE' USING ERRCODE='42501'; END IF;
 IF j.payload->>'purpose'='invitation_expiry' THEN
   SELECT * INTO i FROM public.invitations WHERE (org_id,id)=(j.org_id,j.target_id) AND project_id IS NOT DISTINCT FROM j.project_id FOR UPDATE;
   IF FOUND AND i.status='pending' AND i.expires_at<=clock_timestamp() THEN
     UPDATE public.invitations SET status='expired' WHERE (org_id,id)=(i.org_id,i.id);
     INSERT INTO public.audit_events(org_id,id,project_id,actor_kind,actor_role,action,target_type,target_id,occurred_at,correlation_id,outcome,metadata)
     VALUES(i.org_id,gen_random_uuid(),i.project_id,'system','system','invitation.expired','invitation',i.id,clock_timestamp(),j.id,'success','{}');
     IF i.kind='agency' THEN SELECT * INTO held FROM public.usage_reservations WHERE org_id=i.org_id AND invite_id=i.id AND state='reserved'; IF FOUND THEN PERFORM ordyn_private.quota_finalize(i.org_id,held.id,'released'); END IF; END IF;
   END IF;
 ELSIF j.payload->>'purpose'='ownership_expiry' THEN
   UPDATE public.ownership_transfers SET status='expired' WHERE (org_id,id)=(j.org_id,j.target_id) AND status='pending' AND expires_at<=clock_timestamp();
   IF FOUND THEN INSERT INTO public.audit_events(org_id,id,actor_kind,actor_role,action,target_type,target_id,occurred_at,correlation_id,outcome,metadata)
     VALUES(j.org_id,gen_random_uuid(),'system','system','ownership.expired','ownership_transfer',j.target_id,clock_timestamp(),j.id,'success','{}'); END IF;
 ELSE RAISE EXCEPTION 'INVALID_JOB'; END IF;
 RETURN true;
END $$;
