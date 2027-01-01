-- Scope links and delivery revalidate current review authority and lifecycle.
CREATE OR REPLACE FUNCTION ordyn_private.read_scope_version(p_org uuid,p_project uuid,p_scope uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE s public.scope_versions; p public.projects; r public.review_requests; d public.decisions; role text; client boolean; actor text:=ordyn_private.context_actor(); current_grant public.approver_grants; editable boolean;
BEGIN
 client:=current_setting('ordyn.portal',true)='client';role:=ordyn_private.agency_role(p_org);
 IF (client AND NOT ordyn_private.client_project(p_org,p_project)) OR (NOT client AND NOT ordyn_private.agency_project(p_org,p_project)) THEN RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE='42501'; END IF;
 SELECT * INTO s FROM public.scope_versions WHERE (org_id,project_id,id)=(p_org,p_project,p_scope);
 IF NOT FOUND OR (s.status='draft' AND (client OR role NOT IN ('owner','admin','manager'))) THEN RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE='42501'; END IF;
 SELECT * INTO STRICT p FROM public.projects WHERE (org_id,id)=(p_org,p_project);
 SELECT * INTO r FROM public.review_requests WHERE (org_id,project_id,scope_version_id)=(p_org,p_project,p_scope);
 IF r.id IS NOT NULL THEN SELECT * INTO d FROM public.decisions WHERE (org_id,project_id,review_id)=(p_org,p_project,r.id); END IF;
 SELECT * INTO current_grant FROM public.approver_grants WHERE (org_id,project_id)=(p_org,p_project) AND designation='scope_commercial' AND revoked_at IS NULL AND effective_at<=statement_timestamp() AND (expires_at IS NULL OR expires_at>statement_timestamp());
 editable:=NOT client AND role IN ('owner','admin','manager') AND p.effective_scope_id IS NULL AND p.status IN ('draft','awaiting_scope') AND EXISTS(SELECT FROM ordyn_private.subscription_policy(p_org,statement_timestamp()) WHERE new_work);
 RETURN jsonb_build_object('document',ordyn_private.scope_document(p_org,p_project,p_scope),'status',s.status,'publishedAt',s.published_at,'hash',encode(s.terms_hash,'hex'),'guard',CASE WHEN s.status='draft' THEN ordyn_private.scope_guard(p_org,p_project,p_scope) END,'currentEffective',p.effective_scope_id=s.id,'effectiveNo',s.effective_no,'reviewId',r.id,'reviewState',r.state,'pendingReviewId',(SELECT id FROM public.review_requests WHERE org_id=p_org AND project_id=p_project AND kind='scope' AND state='pending'),'canEdit',editable AND s.status='draft','canPublish',editable AND s.status='draft' AND current_grant.id IS NOT NULL,'canWithdraw',NOT client AND role IN ('owner','admin','manager') AND r.state='pending','canDecide',client AND current_grant.user_id=actor AND r.state='pending' AND (r.expires_at IS NULL OR r.expires_at>statement_timestamp()) AND EXISTS(SELECT FROM ordyn_private.subscription_policy(p_org,statement_timestamp()) pol WHERE pol.new_work OR (pol.state IN ('expired','cancelled','restricted') AND r.published_at<=pol.restriction_started_at AND statement_timestamp()<pol.decision_until)),'acknowledgementText',CASE WHEN s.terms_hash IS NOT NULL THEN ordyn_private.scope_acknowledgement(s.version_no,s.terms_hash) END,'receipt',CASE WHEN d.id IS NOT NULL THEN jsonb_build_object('id',d.id,'actorName',d.actor_name,'actorEmail',d.actor_email,'decidedAt',d.decided_at,'outcome',d.outcome,'reason',d.reason,'acknowledgementText',d.acceptance_statement,'targetHash',encode(d.target_hash,'hex')) END);
END $$;
CREATE OR REPLACE FUNCTION ordyn_private.notification_path(p_org uuid,p_id uuid) RETURNS text
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE n public.notifications;
BEGIN
 SELECT * INTO n FROM public.notifications WHERE (org_id,id)=(p_org,p_id) AND dismissed_at IS NULL;
 IF NOT FOUND OR NOT ordyn_private.notification_visible(n.org_id,n.project_id,n.audience,n.recipient_user_id) THEN RETURN NULL; END IF;
 IF n.target_kind='ownership_transfer' AND n.audience='agency' AND EXISTS(SELECT FROM public.ownership_transfers t JOIN public.memberships m ON m.org_id=t.org_id AND m.id IN (t.from_membership_id,t.to_membership_id) WHERE (t.org_id,t.id)=(n.org_id,n.target_id) AND m.user_id=n.recipient_user_id AND m.status='enabled') THEN RETURN '/agency/settings/team?org='||p_org; END IF;
 IF n.target_kind='scope_review' THEN
   RETURN (SELECT '/'||n.audience||'/projects/'||r.project_id||'/scope/versions/'||r.scope_version_id||'?org='||p_org FROM public.review_requests r JOIN public.scope_versions s ON (s.org_id,s.project_id,s.id)=(r.org_id,r.project_id,r.scope_version_id) WHERE (r.org_id,r.project_id,r.id)=(p_org,n.project_id,n.target_id) AND r.kind='scope' AND s.status<>'draft');
 END IF;
 IF n.project_id IS NOT NULL THEN RETURN '/'||n.audience||'/projects/'||n.project_id||'?org='||p_org; END IF;
 RETURN NULL;
END $$;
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
   IF n.target_kind='scope_review' AND n.type IN ('review','reminder') AND NOT EXISTS(
     SELECT FROM public.review_requests r JOIN public.approver_grants g ON (g.org_id,g.project_id)=(r.org_id,r.project_id)
     WHERE (r.org_id,r.project_id,r.id)=(n.org_id,n.project_id,n.target_id) AND r.kind='scope' AND r.state='pending'
       AND (r.expires_at IS NULL OR r.expires_at>clock_timestamp()) AND g.designation='scope_commercial'
       AND g.user_id=n.recipient_user_id AND g.revoked_at IS NULL AND g.effective_at<=clock_timestamp() AND (g.expires_at IS NULL OR g.expires_at>clock_timestamp())
       AND EXISTS(SELECT FROM ordyn_private.subscription_policy(n.org_id,clock_timestamp()) pol WHERE pol.new_work OR (pol.state IN ('expired','cancelled','restricted') AND r.published_at<=pol.restriction_started_at AND clock_timestamp()<pol.decision_until))) THEN RETURN NULL; END IF;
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
