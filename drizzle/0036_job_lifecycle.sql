-- A lease is both a claim and a durable attempt receipt. Raw lease tokens are
-- short lived; completion retries authenticate against the recorded digest.
ALTER TABLE public.job_attempts ADD COLUMN lease_digest bytea CHECK(lease_digest IS NULL OR octet_length(lease_digest)=32);
CREATE OR REPLACE FUNCTION ordyn_private.claim_jobs(p_limit integer)
RETURNS TABLE(id uuid,org_id uuid,project_id uuid,kind text,lease_token uuid,lease_until timestamptz)
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE item public.jobs; at_time timestamptz:=clock_timestamp(); due_at timestamptz;
BEGIN
 IF p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 10 THEN RAISE EXCEPTION 'Invalid batch limit' USING ERRCODE='22023'; END IF;
 -- Recover expired leases in a bounded batch. An unknown external outcome
 -- stays visible in the attempt history and must be reconciled by its handler.
 FOR item IN SELECT j.* FROM public.jobs j WHERE j.state='leased' AND j.lease_until<=at_time ORDER BY j.lease_until,j.id LIMIT p_limit FOR UPDATE SKIP LOCKED LOOP
   due_at:=CASE WHEN item.attempt_count<item.max_attempts THEN at_time+make_interval(secs=>least(3600,30*power(2,least(item.attempt_count-1,7))::int)+(random()*10)::int) END;
   UPDATE public.job_attempts a SET result='unknown',error_code='LEASE_EXPIRED',finished_at=at_time,next_attempt_at=due_at WHERE a.job_id=item.id AND a.attempt_no=item.attempt_count AND a.result='started';
   UPDATE public.jobs j SET state=CASE WHEN due_at IS NULL THEN 'dead' ELSE 'retry' END,available_at=coalesce(due_at,j.available_at),lease_token=NULL,lease_until=NULL,updated_at=at_time,last_error_code='LEASE_EXPIRED',completed_at=CASE WHEN due_at IS NULL THEN at_time END WHERE j.id=item.id;
 END LOOP;
 FOR item IN SELECT j.* FROM public.jobs j WHERE j.state IN ('ready','retry') AND j.available_at<=at_time AND j.attempt_count<j.max_attempts ORDER BY j.available_at,j.id LIMIT p_limit FOR UPDATE SKIP LOCKED LOOP
   UPDATE public.jobs j SET state='leased',lease_token=gen_random_uuid(),lease_until=at_time+interval '5 minutes',attempt_count=j.attempt_count+1,updated_at=at_time WHERE j.id=item.id RETURNING j.* INTO item;
   INSERT INTO public.job_attempts(id,job_id,org_id,project_id,attempt_no,channel,started_at,result,lease_digest)
   VALUES(gen_random_uuid(),item.id,item.org_id,item.project_id,item.attempt_count,CASE item.kind WHEN 'email' THEN 'email' WHEN 'auth_mail' THEN 'email' WHEN 'reminder' THEN 'email' WHEN 'scan' THEN 'scanner' WHEN 'export' THEN 'export' WHEN 'ai' THEN 'ai' ELSE 'internal' END,at_time,'started',sha256(convert_to(item.lease_token::text,'UTF8')));
   id:=item.id;org_id:=item.org_id;project_id:=item.project_id;kind:=item.kind;lease_token:=item.lease_token;lease_until:=item.lease_until;RETURN NEXT;
 END LOOP;
END $$;
CREATE FUNCTION ordyn_private.finish_job(p_id uuid,p_token uuid,p_result text,p_error text,p_provider text,p_reference text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE item public.jobs; attempt public.job_attempts; at_time timestamptz:=clock_timestamp(); next_state text; next_time timestamptz; attempt_result text;
BEGIN
 IF p_id IS NULL OR p_token IS NULL OR coalesce(p_result,'') NOT IN ('success','transient_failure','permanent_failure','unknown','cancelled') OR (p_error IS NOT NULL AND p_error!~'^[A-Z0-9_]{1,64}$') OR (p_provider IS NOT NULL AND p_provider!~'^[a-z0-9_-]{1,40}$') OR (p_reference IS NOT NULL AND (length(p_reference)>160 OR p_reference~'[[:space:][:cntrl:]]')) THEN RAISE EXCEPTION 'INVALID_INPUT'; END IF;
 SELECT * INTO item FROM public.jobs WHERE id=p_id FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'LEASE_UNAVAILABLE' USING ERRCODE='42501'; END IF;
 SELECT * INTO attempt FROM public.job_attempts WHERE job_id=p_id AND lease_digest=sha256(convert_to(p_token::text,'UTF8'));
 IF NOT FOUND THEN RAISE EXCEPTION 'LEASE_UNAVAILABLE' USING ERRCODE='42501'; END IF;
 attempt_result:=CASE WHEN p_result='cancelled' THEN 'permanent_failure' ELSE p_result END;
 IF attempt.result<>'started' THEN
   IF attempt.error_code='LEASE_EXPIRED' OR attempt.result IS DISTINCT FROM attempt_result OR attempt.error_code IS DISTINCT FROM p_error OR attempt.provider IS DISTINCT FROM p_provider OR attempt.provider_message_ref IS DISTINCT FROM p_reference THEN RAISE EXCEPTION 'LEASE_UNAVAILABLE' USING ERRCODE='42501'; END IF;
   RETURN jsonb_build_object('attempt',attempt.attempt_no,'result',p_result,'state',CASE WHEN p_result='success' THEN 'succeeded' WHEN p_result='cancelled' THEN 'cancelled' WHEN attempt.next_attempt_at IS NOT NULL THEN 'retry' ELSE 'dead' END);
 END IF;
 IF item.state<>'leased' OR item.lease_token<>p_token OR item.lease_until<=at_time OR item.attempt_count<>attempt.attempt_no THEN RAISE EXCEPTION 'LEASE_UNAVAILABLE' USING ERRCODE='42501'; END IF;
 next_state:=CASE WHEN p_result='success' THEN 'succeeded' WHEN p_result='cancelled' THEN 'cancelled' WHEN p_result IN ('transient_failure','unknown') AND item.attempt_count<item.max_attempts THEN 'retry' ELSE 'dead' END;
 IF next_state='retry' THEN next_time:=at_time+make_interval(secs=>least(3600,30*power(2,least(item.attempt_count-1,7))::int)+(random()*10)::int); END IF;
 UPDATE public.job_attempts SET result=attempt_result,finished_at=at_time,error_code=p_error,provider=p_provider,provider_message_ref=p_reference,next_attempt_at=next_time WHERE id=attempt.id;
 UPDATE public.jobs SET state=next_state,available_at=coalesce(next_time,available_at),lease_until=NULL,lease_token=NULL,updated_at=at_time,last_error_code=p_error,
 completed_at=CASE WHEN next_state='retry' THEN NULL ELSE at_time END,payload=CASE WHEN next_state IN ('succeeded','cancelled') AND kind='auth_mail' THEN '{}'::jsonb ELSE payload END WHERE id=p_id;
 RETURN jsonb_build_object('attempt',attempt.attempt_no,'result',p_result,'state',next_state);
END $$;
REVOKE ALL ON FUNCTION ordyn_private.finish_job(uuid,uuid,text,text,text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION ordyn_private.finish_job(uuid,uuid,text,text,text,text) TO job_runtime;
