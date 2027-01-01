-- Delegate authority was already checked against database time at every decision.
-- Durable expiry closes the historical grant and informs enabled agency admins.
CREATE UNIQUE INDEX audit_authority_expiry_once ON public.audit_events(org_id,project_id,target_id) WHERE action='authority.expired';
CREATE FUNCTION ordyn_private.notify_authority_expiry(p_org uuid,p_project uuid,p_grant uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE g public.approver_grants; event_id uuid;
BEGIN
 SELECT * INTO g FROM public.approver_grants WHERE (org_id,project_id,id)=(p_org,p_project,p_grant);
 IF NOT FOUND OR g.expires_at IS NULL OR g.expires_at>clock_timestamp() OR g.revoked_at IS NULL OR g.revoked_at<g.expires_at THEN RETURN; END IF;
 INSERT INTO public.audit_events(org_id,id,project_id,actor_kind,actor_role,action,target_type,target_id,occurred_at,correlation_id,outcome,metadata)
 VALUES(p_org,gen_random_uuid(),p_project,'system','system','authority.expired','approver_grant',p_grant,g.expires_at,p_grant,'success',jsonb_build_object('designation',g.designation,'expiredAt',g.expires_at))
 ON CONFLICT(org_id,project_id,target_id) WHERE action='authority.expired' DO NOTHING RETURNING id INTO event_id;
 IF event_id IS NULL THEN RETURN; END IF;
 INSERT INTO public.notifications(org_id,id,recipient_user_id,project_id,audience,type,source_event_id,dedupe_key,target_kind,target_id)
 SELECT p_org,gen_random_uuid(),m.user_id,p_project,'agency','security',event_id,'authority.expired:'||p_grant||':'||m.id,'authority_expiry',p_grant
 FROM public.memberships m WHERE m.org_id=p_org AND m.status='enabled' AND m.role IN ('owner','admin')
 ON CONFLICT(org_id,recipient_user_id,dedupe_key) DO NOTHING;
END $$;
CREATE FUNCTION ordyn_private.queue_authority_expiry() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
BEGIN
 IF TG_OP='INSERT' THEN
   IF NEW.expires_at IS NOT NULL THEN
     INSERT INTO public.jobs(id,scope,org_id,project_id,kind,dedupe_key,target_id,state,available_at,max_attempts,payload)
     VALUES(gen_random_uuid(),'tenant',NEW.org_id,NEW.project_id,'expiry','authority.expiry:'||NEW.id,NEW.id,'ready',NEW.expires_at,5,jsonb_build_object('purpose','authority_expiry')) ON CONFLICT(dedupe_key) DO NOTHING;
   END IF;
 ELSIF OLD.revoked_at IS NULL AND NEW.revoked_at IS NOT NULL THEN
   PERFORM ordyn_private.notify_authority_expiry(NEW.org_id,NEW.project_id,NEW.id);
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER authority_expiry_outbox AFTER INSERT OR UPDATE OF revoked_at ON public.approver_grants FOR EACH ROW EXECUTE FUNCTION ordyn_private.queue_authority_expiry();
INSERT INTO public.jobs(id,scope,org_id,project_id,kind,dedupe_key,target_id,state,available_at,max_attempts,payload)
 SELECT gen_random_uuid(),'tenant',g.org_id,g.project_id,'expiry','authority.expiry:'||g.id,g.id,'ready',g.expires_at,5,jsonb_build_object('purpose','authority_expiry') FROM public.approver_grants g
 WHERE g.expires_at IS NOT NULL AND (g.revoked_at IS NULL OR g.revoked_at>=g.expires_at) ON CONFLICT(dedupe_key) DO NOTHING;
REVOKE ALL ON FUNCTION ordyn_private.notify_authority_expiry(uuid,uuid,uuid),ordyn_private.queue_authority_expiry() FROM PUBLIC;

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
 ELSIF j.payload->>'purpose'='authority_expiry' THEN
   UPDATE public.approver_grants SET revoked_at=expires_at WHERE (org_id,project_id,id)=(j.org_id,j.project_id,j.target_id) AND revoked_at IS NULL AND expires_at<=clock_timestamp();
   PERFORM ordyn_private.notify_authority_expiry(j.org_id,j.project_id,j.target_id);
 ELSE RAISE EXCEPTION 'INVALID_JOB'; END IF;
 RETURN true;
END $$;
