-- Existing pending identity records may predate the outbox migration. Discover
-- only due items in bounded batches; preserve accepted/revoked history.
CREATE FUNCTION ordyn_private.enqueue_due_identity(p_limit integer) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE n integer;
BEGIN
 IF p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 10 THEN RAISE EXCEPTION 'INVALID_INPUT'; END IF;
 INSERT INTO public.jobs(id,scope,org_id,project_id,kind,dedupe_key,target_id,state,available_at,max_attempts,payload)
 SELECT gen_random_uuid(),'tenant',d.org_id,d.project_id,'expiry',d.key,d.id,'ready',d.expires_at,5,jsonb_build_object('purpose',d.purpose)
 FROM (SELECT i.org_id,i.project_id,i.id,i.expires_at,'invitation.expiry:'||i.id AS key,'invitation_expiry' AS purpose FROM public.invitations i WHERE i.status='pending' AND i.expires_at<=clock_timestamp()
 UNION ALL SELECT t.org_id,NULL::uuid,t.id,t.expires_at,'ownership.expiry:'||t.id,'ownership_expiry' FROM public.ownership_transfers t WHERE t.status='pending' AND t.expires_at<=clock_timestamp()) d
 WHERE NOT EXISTS(SELECT FROM public.jobs WHERE dedupe_key=d.key) ORDER BY d.expires_at,d.id LIMIT p_limit ON CONFLICT(dedupe_key) DO NOTHING;
 GET DIAGNOSTICS n=ROW_COUNT;RETURN n;
END $$;
REVOKE ALL ON FUNCTION ordyn_private.enqueue_due_identity(integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION ordyn_private.enqueue_due_identity(integer) TO job_claim;
CREATE FUNCTION ordyn_private.enqueue_notification_email() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
BEGIN
 IF NEW.target_kind='ownership_transfer' THEN RETURN NEW; END IF;
 IF NEW.type='reminder' AND NOT EXISTS(SELECT FROM public.user_settings WHERE user_id=NEW.recipient_user_id AND notification_preferences->'optionalReviewReminderEmail'='true'::jsonb) THEN RETURN NEW; END IF;
 INSERT INTO public.jobs(id,scope,org_id,project_id,kind,dedupe_key,target_id,notification_id,state,available_at,max_attempts,payload)
 VALUES(gen_random_uuid(),'tenant',NEW.org_id,NEW.project_id,'email','notification.email:'||NEW.id,NEW.target_id,NEW.id,'ready',clock_timestamp(),5,jsonb_build_object('purpose','notification')) ON CONFLICT(dedupe_key) DO NOTHING;
 RETURN NEW;
END $$;
CREATE TRIGGER notification_delivery_outbox AFTER INSERT ON public.notifications FOR EACH ROW EXECUTE FUNCTION ordyn_private.enqueue_notification_email();
REVOKE ALL ON FUNCTION ordyn_private.enqueue_notification_email() FROM PUBLIC;

CREATE OR REPLACE FUNCTION ordyn_private.prepare_identity_email(p_id uuid,p_token uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE n public.notifications; j public.jobs; i public.invitations; transfer public.ownership_transfers; member public.memberships; address text; purpose text; state_value text;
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
 ELSIF purpose='notification' THEN
   SELECT * INTO n FROM public.notifications WHERE (org_id,id)=(j.org_id,j.notification_id) AND project_id IS NOT DISTINCT FROM j.project_id;
   IF NOT FOUND THEN RETURN NULL; END IF;
   IF n.type='reminder' AND NOT EXISTS(SELECT FROM public.user_settings WHERE user_id=n.recipient_user_id AND notification_preferences->'optionalReviewReminderEmail'='true'::jsonb) THEN RETURN NULL; END IF;
   IF n.audience='agency' THEN
     IF NOT EXISTS(SELECT FROM public.memberships m WHERE m.org_id=n.org_id AND m.user_id=n.recipient_user_id AND m.status='enabled' AND ordyn_private.lifecycle_read_allowed(n.org_id,m.role,'agency') AND (n.project_id IS NULL OR m.role IN ('owner','admin','finance') OR EXISTS(SELECT FROM public.project_agency_access a WHERE (a.org_id,a.project_id,a.membership_id)=(n.org_id,n.project_id,m.id) AND a.revoked_at IS NULL))) THEN RETURN NULL; END IF;
   ELSE
     IF NOT ordyn_private.lifecycle_read_allowed(n.org_id,'client','client') OR NOT EXISTS(SELECT FROM public.project_client_access a JOIN public.client_contacts c ON (a.org_id,a.client_id,a.contact_id)=(c.org_id,c.client_id,c.id) WHERE (a.org_id,a.project_id)=(n.org_id,n.project_id) AND a.accepted_by=n.recipient_user_id AND a.accepted_at IS NOT NULL AND a.revoked_at IS NULL AND c.user_id=n.recipient_user_id AND c.status='active') OR EXISTS(SELECT FROM public.memberships WHERE org_id=n.org_id AND user_id=n.recipient_user_id AND status='enabled') THEN RETURN NULL; END IF;
   END IF;
   SELECT u.email INTO address FROM public.auth_users u LEFT JOIN public.user_settings s ON s.user_id=u.id WHERE u.id=n.recipient_user_id AND u.email_verified AND coalesce(s.account_state,'active')='active';
   IF NOT FOUND THEN RETURN NULL; END IF;
   RETURN jsonb_build_object('purpose',purpose,'email',address,'orgId',n.org_id,'audience',n.audience,'type',n.type);
 END IF;
 RETURN NULL;
END $$;
