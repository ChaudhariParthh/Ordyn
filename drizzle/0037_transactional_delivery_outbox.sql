ALTER TABLE public.job_attempts ADD COLUMN final_state text CHECK(final_state IS NULL OR final_state IN ('succeeded','cancelled','retry','dead'));
CREATE FUNCTION ordyn_private.claim_jobs_filtered(p_limit integer,p_kind text,p_target uuid)
RETURNS TABLE(id uuid,org_id uuid,project_id uuid,kind text,lease_token uuid,lease_until timestamptz)
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE item public.jobs; at_time timestamptz:=clock_timestamp(); due_at timestamptz;
BEGIN
 IF p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 10 OR (p_kind IS NOT NULL AND p_kind NOT IN ('email','scan','export','ai','reconcile','reminder','expiry','retention','auth_mail','maintenance')) THEN RAISE EXCEPTION 'Invalid batch limit' USING ERRCODE='22023'; END IF;
 -- Recover expired leases in a bounded batch. An unknown external outcome
 -- stays visible in the attempt history and must be reconciled by its handler.
 FOR item IN SELECT j.* FROM public.jobs j WHERE j.state='leased' AND j.lease_until<=at_time AND (p_kind IS NULL OR j.kind=p_kind) AND (p_target IS NULL OR j.target_id=p_target) ORDER BY j.lease_until,j.id LIMIT p_limit FOR UPDATE SKIP LOCKED LOOP
   due_at:=CASE WHEN item.attempt_count<item.max_attempts THEN at_time+make_interval(secs=>least(3600,30*power(2,least(item.attempt_count-1,7))::int)+(random()*10)::int) END;
   UPDATE public.job_attempts a SET result='unknown',error_code='LEASE_EXPIRED',finished_at=at_time,next_attempt_at=due_at,final_state=CASE WHEN due_at IS NULL THEN 'dead' ELSE 'retry' END WHERE a.job_id=item.id AND a.attempt_no=item.attempt_count AND a.result='started';
   UPDATE public.jobs j SET state=CASE WHEN due_at IS NULL THEN 'dead' ELSE 'retry' END,available_at=coalesce(due_at,j.available_at),lease_token=NULL,lease_until=NULL,updated_at=at_time,last_error_code='LEASE_EXPIRED',completed_at=CASE WHEN due_at IS NULL THEN at_time END WHERE j.id=item.id;
 END LOOP;
 FOR item IN SELECT j.* FROM public.jobs j WHERE j.state IN ('ready','retry') AND j.available_at<=at_time AND (p_kind IS NULL OR j.kind=p_kind) AND (p_target IS NULL OR j.target_id=p_target) AND j.attempt_count<j.max_attempts ORDER BY j.available_at,j.id LIMIT p_limit FOR UPDATE SKIP LOCKED LOOP
   UPDATE public.jobs j SET state='leased',lease_token=gen_random_uuid(),lease_until=at_time+interval '5 minutes',attempt_count=j.attempt_count+1,updated_at=at_time WHERE j.id=item.id RETURNING j.* INTO item;
   INSERT INTO public.job_attempts(id,job_id,org_id,project_id,attempt_no,channel,started_at,result,lease_digest)
   VALUES(gen_random_uuid(),item.id,item.org_id,item.project_id,item.attempt_count,CASE item.kind WHEN 'email' THEN 'email' WHEN 'auth_mail' THEN 'email' WHEN 'reminder' THEN 'email' WHEN 'scan' THEN 'scanner' WHEN 'export' THEN 'export' WHEN 'ai' THEN 'ai' ELSE 'internal' END,at_time,'started',sha256(convert_to(item.lease_token::text,'UTF8')));
   id:=item.id;org_id:=item.org_id;project_id:=item.project_id;kind:=item.kind;lease_token:=item.lease_token;lease_until:=item.lease_until;RETURN NEXT;
 END LOOP;
END $$;
CREATE OR REPLACE FUNCTION ordyn_private.claim_jobs(p_limit integer)
RETURNS TABLE(id uuid,org_id uuid,project_id uuid,kind text,lease_token uuid,lease_until timestamptz)
LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
 SELECT * FROM ordyn_private.claim_jobs_filtered(p_limit,NULL,NULL)
$$;
REVOKE ALL ON FUNCTION ordyn_private.claim_jobs_filtered(integer,text,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION ordyn_private.claim_jobs_filtered(integer,text,uuid) TO job_claim;
CREATE OR REPLACE FUNCTION ordyn_private.finish_job(p_id uuid,p_token uuid,p_result text,p_error text,p_provider text,p_reference text)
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
   IF attempt.error_code='LEASE_EXPIRED' OR attempt.result IS DISTINCT FROM attempt_result OR (p_result='cancelled') IS DISTINCT FROM (attempt.final_state='cancelled') OR attempt.error_code IS DISTINCT FROM p_error OR attempt.provider IS DISTINCT FROM p_provider OR attempt.provider_message_ref IS DISTINCT FROM p_reference THEN RAISE EXCEPTION 'LEASE_UNAVAILABLE' USING ERRCODE='42501'; END IF;
   RETURN jsonb_build_object('attempt',attempt.attempt_no,'result',p_result,'state',attempt.final_state);
 END IF;
 IF item.state<>'leased' OR item.lease_token<>p_token OR item.lease_until<=at_time OR item.attempt_count<>attempt.attempt_no THEN RAISE EXCEPTION 'LEASE_UNAVAILABLE' USING ERRCODE='42501'; END IF;
 next_state:=CASE WHEN p_result='success' THEN 'succeeded' WHEN p_result='cancelled' THEN 'cancelled' WHEN p_result IN ('transient_failure','unknown') AND item.attempt_count<item.max_attempts THEN 'retry' ELSE 'dead' END;
 IF next_state='retry' THEN next_time:=at_time+make_interval(secs=>least(3600,30*power(2,least(item.attempt_count-1,7))::int)+(random()*10)::int); END IF;
 UPDATE public.job_attempts SET result=attempt_result,finished_at=at_time,error_code=p_error,provider=p_provider,provider_message_ref=p_reference,next_attempt_at=next_time,final_state=next_state WHERE id=attempt.id;
 UPDATE public.jobs SET state=next_state,available_at=coalesce(next_time,available_at),lease_until=NULL,lease_token=NULL,updated_at=at_time,last_error_code=p_error,
 completed_at=CASE WHEN next_state='retry' THEN NULL ELSE at_time END,payload=CASE WHEN next_state IN ('succeeded','cancelled') AND kind='auth_mail' THEN '{}'::jsonb ELSE payload END WHERE id=p_id;
 RETURN jsonb_build_object('attempt',attempt.attempt_no,'result',p_result,'state',next_state);
END $$;
-- Existing authenticated commands write intent receipts before their audit row.
-- The outbox trigger uses only reference IDs; any rollback removes the jobs too.
CREATE FUNCTION ordyn_private.enqueue_identity_delivery() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE i public.invitations; transfer public.ownership_transfers; member public.memberships; key text; recipient_ids uuid[]; notif uuid;
BEGIN
 IF NEW.command IN ('team.invitation','projects.clientAccess') AND NEW.result_type='invitation' THEN
   SELECT * INTO i FROM public.invitations WHERE (org_id,id)=(NEW.org_id,NEW.result_id) AND status='pending';
   IF FOUND THEN
     key:='invitation.email:'||i.id;
     INSERT INTO public.jobs(id,scope,org_id,project_id,kind,dedupe_key,target_id,state,available_at,max_attempts,payload)
     VALUES(gen_random_uuid(),'tenant',i.org_id,i.project_id,'email',key,i.id,'ready',clock_timestamp(),5,jsonb_build_object('purpose','invitation','intent',NEW.operation_key,'actorId',NEW.actor_user_id,'invitationKind',i.kind)) ON CONFLICT(dedupe_key) DO NOTHING;
     INSERT INTO public.jobs(id,scope,org_id,project_id,kind,dedupe_key,target_id,state,available_at,max_attempts,payload)
     VALUES(gen_random_uuid(),'tenant',i.org_id,i.project_id,'expiry','invitation.expiry:'||i.id,i.id,'ready',i.expires_at,5,jsonb_build_object('purpose','invitation_expiry')) ON CONFLICT(dedupe_key) DO NOTHING;
   END IF;
 ELSIF NEW.command='organization.transfer' AND NEW.result_type='ownership_transfer' THEN
   SELECT * INTO transfer FROM public.ownership_transfers WHERE (org_id,id)=(NEW.org_id,NEW.result_id);
   IF FOUND AND transfer.status IN ('pending','accepted','revoked') THEN
     recipient_ids:=CASE WHEN transfer.status='pending' THEN ARRAY[transfer.to_membership_id] ELSE ARRAY[transfer.from_membership_id,transfer.to_membership_id] END;
     FOR member IN SELECT * FROM public.memberships WHERE org_id=transfer.org_id AND id=ANY(recipient_ids) AND status='enabled' LOOP
       key:='ownership.'||transfer.status||':'||transfer.id||':'||member.id;
       notif:=gen_random_uuid();
       INSERT INTO public.notifications(org_id,id,recipient_user_id,audience,type,dedupe_key,target_kind,target_id)
       VALUES(transfer.org_id,notif,member.user_id,'agency','security',key,'ownership_transfer',transfer.id) ON CONFLICT(org_id,recipient_user_id,dedupe_key) DO NOTHING;
       SELECT n.id INTO STRICT notif FROM public.notifications n WHERE n.org_id=transfer.org_id AND n.recipient_user_id=member.user_id AND n.dedupe_key=key;
       INSERT INTO public.jobs(id,scope,org_id,kind,dedupe_key,target_id,notification_id,state,available_at,max_attempts,payload)
       VALUES(gen_random_uuid(),'tenant',transfer.org_id,'email',key,transfer.id,notif,'ready',clock_timestamp(),5,jsonb_build_object('purpose','ownership','status',transfer.status,'recipientMembershipId',member.id)) ON CONFLICT(dedupe_key) DO NOTHING;
     END LOOP;
     IF transfer.status='pending' THEN
       INSERT INTO public.jobs(id,scope,org_id,kind,dedupe_key,target_id,state,available_at,max_attempts,payload)
       VALUES(gen_random_uuid(),'tenant',transfer.org_id,'expiry','ownership.expiry:'||transfer.id,transfer.id,'ready',transfer.expires_at,5,jsonb_build_object('purpose','ownership_expiry')) ON CONFLICT(dedupe_key) DO NOTHING;
     END IF;
   END IF;
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER identity_delivery_outbox AFTER INSERT ON public.idempotency_records FOR EACH ROW EXECUTE FUNCTION ordyn_private.enqueue_identity_delivery();
REVOKE ALL ON FUNCTION ordyn_private.enqueue_identity_delivery() FROM PUBLIC;

-- Recheck the exact leased target and current recipient immediately before SMTP.
-- No message content or secret is persisted. The worker reconstructs links from
-- the original scoped intent and compares the digest to the current invitation.
CREATE FUNCTION ordyn_private.prepare_identity_email(p_id uuid,p_token uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE j public.jobs; i public.invitations; transfer public.ownership_transfers; member public.memberships; address text; purpose text; state_value text;
BEGIN
 SELECT * INTO j FROM public.jobs WHERE id=p_id AND lease_token=p_token AND state='leased' AND lease_until>clock_timestamp() AND kind='email';
 IF NOT FOUND THEN RAISE EXCEPTION 'LEASE_UNAVAILABLE' USING ERRCODE='42501'; END IF;
 purpose:=j.payload->>'purpose';
 IF purpose='invitation' THEN
   SELECT * INTO i FROM public.invitations WHERE (org_id,id)=(j.org_id,j.target_id) AND project_id IS NOT DISTINCT FROM j.project_id AND status='pending' AND expires_at>clock_timestamp();
   IF NOT FOUND OR i.kind<>j.payload->>'invitationKind' OR i.created_by<>j.payload->>'actorId' OR NOT EXISTS(SELECT FROM public.organizations WHERE id=j.org_id AND status='active') THEN RETURN NULL; END IF;
   IF NOT EXISTS(SELECT FROM public.memberships m WHERE m.org_id=i.org_id AND m.user_id=i.created_by AND m.status='enabled' AND (m.role IN ('owner','admin') OR (i.kind='client' AND m.role='manager' AND EXISTS(SELECT FROM public.project_agency_access a WHERE (a.org_id,a.project_id,a.membership_id)=(i.org_id,i.project_id,m.id) AND a.revoked_at IS NULL)))) THEN RETURN NULL; END IF;
   IF i.kind='client' AND NOT EXISTS(SELECT FROM public.project_client_access a JOIN public.client_contacts c ON (a.org_id,a.client_id,a.contact_id)=(c.org_id,c.client_id,c.id) WHERE (a.org_id,a.project_id,a.id)=(i.org_id,i.project_id,i.project_client_access_id) AND a.revoked_at IS NULL AND a.accepted_at IS NULL AND c.status<>'revoked' AND c.email=i.email) THEN RETURN NULL; END IF;
   IF NOT EXISTS(SELECT FROM ordyn_private.subscription_policy(i.org_id,clock_timestamp()) WHERE new_work) THEN RETURN NULL; END IF;
   RETURN jsonb_build_object('purpose',purpose,'email',i.email,'orgId',i.org_id,'projectId',i.project_id,'invitationKind',i.kind,'intent',j.payload->>'intent','actorId',i.created_by,'digest',encode(i.token_digest,'hex'));
 ELSIF purpose='ownership' THEN
   SELECT * INTO transfer FROM public.ownership_transfers WHERE (org_id,id)=(j.org_id,j.target_id);
   state_value:=j.payload->>'status';
   IF NOT FOUND OR transfer.status<>state_value OR (state_value='pending' AND transfer.expires_at<=clock_timestamp()) THEN RETURN NULL; END IF;
   SELECT * INTO member FROM public.memberships WHERE org_id=j.org_id AND id=(j.payload->>'recipientMembershipId')::uuid AND status='enabled' AND id IN (transfer.from_membership_id,transfer.to_membership_id);
   IF NOT FOUND OR (state_value='pending' AND (member.id<>transfer.to_membership_id OR NOT EXISTS(SELECT FROM public.memberships WHERE org_id=j.org_id AND id=transfer.from_membership_id AND role='owner' AND status='enabled'))) THEN RETURN NULL; END IF;
   SELECT u.email INTO address FROM public.auth_users u LEFT JOIN public.user_settings s ON s.user_id=u.id WHERE u.id=member.user_id AND u.email_verified AND coalesce(s.account_state,'active')='active';
   IF NOT FOUND THEN RETURN NULL; END IF;
   RETURN jsonb_build_object('purpose',purpose,'email',address,'orgId',j.org_id,'status',state_value);
 END IF;
 RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION ordyn_private.prepare_identity_email(uuid,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION ordyn_private.prepare_identity_email(uuid,uuid) TO job_runtime;

-- Expiry keeps existing records and releases only the associated reserved seat.
CREATE FUNCTION ordyn_private.expire_identity_target(p_id uuid,p_token uuid) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE j public.jobs; i public.invitations; held public.usage_reservations;
BEGIN
 SELECT * INTO j FROM public.jobs WHERE id=p_id AND lease_token=p_token AND state='leased' AND lease_until>clock_timestamp() AND kind='expiry';
 IF NOT FOUND THEN RAISE EXCEPTION 'LEASE_UNAVAILABLE' USING ERRCODE='42501'; END IF;
 PERFORM ordyn_private.quota_lock(j.org_id);
 IF j.payload->>'purpose'='invitation_expiry' THEN
   SELECT * INTO i FROM public.invitations WHERE (org_id,id)=(j.org_id,j.target_id) AND project_id IS NOT DISTINCT FROM j.project_id FOR UPDATE;
   IF FOUND AND i.status='pending' AND i.expires_at<=clock_timestamp() THEN
     UPDATE public.invitations SET status='expired' WHERE (org_id,id)=(i.org_id,i.id);
     IF i.kind='agency' THEN SELECT * INTO held FROM public.usage_reservations WHERE org_id=i.org_id AND invite_id=i.id AND state='reserved'; IF FOUND THEN PERFORM ordyn_private.quota_finalize(i.org_id,held.id,'released'); END IF; END IF;
   END IF;
 ELSIF j.payload->>'purpose'='ownership_expiry' THEN
   UPDATE public.ownership_transfers SET status='expired' WHERE (org_id,id)=(j.org_id,j.target_id) AND status='pending' AND expires_at<=clock_timestamp();
 ELSE RAISE EXCEPTION 'INVALID_JOB'; END IF;
 RETURN true;
END $$;
REVOKE ALL ON FUNCTION ordyn_private.expire_identity_target(uuid,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION ordyn_private.expire_identity_target(uuid,uuid) TO job_runtime;
