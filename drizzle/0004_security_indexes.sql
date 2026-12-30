CREATE INDEX memberships_actor ON memberships(user_id,org_id) WHERE status='enabled';
CREATE INDEX client_access_contact ON project_client_access(org_id,contact_id,project_id) WHERE revoked_at IS NULL;
CREATE INDEX client_contacts_actor ON client_contacts(user_id,org_id,client_id) WHERE status='active';
CREATE INDEX agency_access_member ON project_agency_access(org_id,membership_id,project_id) WHERE revoked_at IS NULL;
CREATE INDEX clients_directory ON clients(org_id,lower(name),id) WHERE status='active';
CREATE INDEX projects_client ON projects(org_id,client_id,status,id);
CREATE INDEX projects_listing ON projects(org_id,status,created_at DESC,id);
CREATE INDEX projects_manager ON projects(org_id,manager_membership_id,id);
CREATE INDEX reviews_inbox ON review_requests(org_id,state,published_at DESC,project_id,id) WHERE state='pending';
CREATE INDEX decisions_history ON decisions(org_id,project_id,decided_at DESC,id);
CREATE INDEX feedback_review ON feedback(org_id,project_id,review_id,created_at,id);
CREATE INDEX revisions_deliverable ON revision_events(org_id,project_id,deliverable_id,created_at,id);
CREATE INDEX changes_listing ON change_requests(org_id,status,created_at DESC,project_id,id);
CREATE INDEX quotes_pending ON quote_versions(org_id,project_id,status,expires_at,id) WHERE status='pending';
CREATE INDEX commitments_history ON commitments(org_id,project_id,effective_at,id);
CREATE INDEX financial_report ON financial_events(org_id,currency_code,event_date,project_id,id);
CREATE INDEX invoice_bucket ON invoice_allocations(org_id,project_id,commitment_id,event_id);
CREATE INDEX receipt_source ON receipt_allocations(org_id,project_id,receipt_event_id,event_id);
CREATE INDEX receipt_invoice ON receipt_allocations(org_id,project_id,invoice_event_id,event_id);
CREATE INDEX reservations_expiry ON usage_reservations(org_id,state,expires_at) WHERE state='reserved';
CREATE INDEX attachment_state ON attachments(org_id,project_id,state,id);
CREATE INDEX attachment_reservation ON attachments(org_id,state,reserved_until) WHERE state='reserved';
CREATE INDEX submission_assets_attachment ON submission_assets(org_id,project_id,attachment_id);
CREATE INDEX notification_inbox ON notifications(org_id,recipient_user_id,created_at DESC,id);
CREATE INDEX jobs_ready ON jobs(available_at,id) WHERE state IN ('ready','retry');
CREATE INDEX jobs_leased ON jobs(lease_until,id) WHERE state='leased';
CREATE INDEX webhook_inbox ON webhook_events(received_at,id) WHERE state IN ('queued','retry');
CREATE INDEX audit_org ON audit_events(org_id,occurred_at DESC,id);
CREATE INDEX audit_project ON audit_events(org_id,project_id,occurred_at DESC,id);
CREATE INDEX exports_expiry ON export_requests(org_id,state,expires_at,id);
CREATE INDEX retention_due ON retention_cases(status,delete_due_at,id);
CREATE INDEX auth_sessions_user ON auth_sessions(user_id,expires_at);
CREATE INDEX auth_accounts_user ON auth_accounts(user_id);
CREATE INDEX auth_verifications_expiry ON auth_verifications(expires_at);
CREATE INDEX auth_verifications_identifier ON auth_verifications(identifier);
CREATE INDEX auth_two_factor_secret ON auth_two_factor(secret);
CREATE INDEX idempotency_expiry ON idempotency_records(expires_at) WHERE expires_at IS NOT NULL;

-- Preview guard sizes. Domain schemas validate structured content and aggregate document size.
DO $$
DECLARE c record;
BEGIN
  FOR c IN SELECT table_name,column_name FROM information_schema.columns
    WHERE table_schema='public' AND data_type='jsonb' LOOP
    EXECUTE format('ALTER TABLE public.%I ADD CHECK (octet_length(%I::text)<=262144)',c.table_name,c.column_name);
  END LOOP;
  FOR c IN SELECT table_name,column_name FROM information_schema.columns
    WHERE table_schema='public' AND data_type='text' AND table_name NOT LIKE 'auth_%' LOOP
    EXECUTE format('ALTER TABLE public.%I ADD CHECK (octet_length(%I)<=32768)',c.table_name,c.column_name);
  END LOOP;
END $$;

-- Bootstrap roles are NOLOGIN/NOBYPASSRLS, owned/granted by a separate
-- administrative actor. The owner policy is limited to the non-login migration
-- owner and fixed SECURITY DEFINER functions. FORCE RLS applies even to owner.
REVOKE ALL ON ALL TABLES IN SCHEMA public FROM PUBLIC;
REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA ordyn_private FROM PUBLIC;
GRANT USAGE ON SCHEMA public TO auth_runtime,business_runtime,client_runtime,job_claim,job_runtime,billing_resolver,retention_backup;
GRANT USAGE ON SCHEMA ordyn_private TO auth_runtime,business_runtime,client_runtime,job_claim,job_runtime,billing_resolver;

CREATE FUNCTION ordyn_private.context_actor() RETURNS text LANGUAGE sql STABLE SET search_path=pg_catalog AS $$
  SELECT nullif(current_setting('ordyn.actor_id',true),'')
$$;
CREATE FUNCTION ordyn_private.context_org() RETURNS uuid LANGUAGE sql STABLE SET search_path=pg_catalog AS $$
  SELECT CASE WHEN current_setting('ordyn.org_id',true) ~* '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'
    THEN current_setting('ordyn.org_id',true)::uuid END
$$;
CREATE FUNCTION ordyn_private.valid_session() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
  SELECT EXISTS(SELECT 1 FROM public.auth_sessions s JOIN public.auth_users u ON u.id=s.user_id
    LEFT JOIN public.session_assurance a ON a.session_id=s.id
    LEFT JOIN public.user_settings settings ON settings.user_id=u.id
    WHERE s.id=nullif(current_setting('ordyn.session_id',true),'') AND s.user_id=ordyn_private.context_actor()
      AND u.email_verified AND s.expires_at>statement_timestamp() AND a.revoked_at IS NULL
      AND coalesce(settings.account_state,'active')='active')
$$;
CREATE FUNCTION ordyn_private.agency_role(p_org uuid) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
  SELECT m.role FROM public.memberships m JOIN public.organizations o ON o.id=m.org_id
    WHERE m.org_id=p_org AND m.org_id=ordyn_private.context_org() AND current_setting('ordyn.portal',true)='agency'
      AND m.user_id=ordyn_private.context_actor() AND m.status='enabled' AND o.status NOT IN ('deletion_pending','retained')
      AND ordyn_private.valid_session()
      AND (m.role NOT IN ('owner','admin') OR EXISTS(
        SELECT 1 FROM public.session_assurance a JOIN public.auth_users u ON u.id=a.user_id
        WHERE a.session_id=nullif(current_setting('ordyn.session_id',true),'') AND a.user_id=m.user_id
          AND u.two_factor_enabled AND a.mfa_verified_at IS NOT NULL AND a.revoked_at IS NULL))
$$;
CREATE FUNCTION ordyn_private.agency_project(p_org uuid,p_project uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
  SELECT EXISTS(SELECT 1 FROM public.projects p WHERE (p.org_id,p.id)=(p_org,p_project)
    AND (ordyn_private.agency_role(p_org) IN ('owner','admin','finance') OR EXISTS(
      SELECT 1 FROM public.project_agency_access a JOIN public.memberships m ON (m.org_id,m.id)=(a.org_id,a.membership_id)
      WHERE (a.org_id,a.project_id)=(p.org_id,p.id) AND a.revoked_at IS NULL AND m.user_id=ordyn_private.context_actor()
        AND ordyn_private.agency_role(p.org_id) IN ('manager','contributor'))))
$$;
CREATE FUNCTION ordyn_private.agency_client(p_org uuid,p_client uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
  SELECT coalesce(ordyn_private.agency_role(p_org) IN ('owner','admin','finance'),false) OR
    EXISTS(SELECT 1 FROM public.projects p WHERE (p.org_id,p.client_id)=(p_org,p_client) AND ordyn_private.agency_project(p.org_id,p.id))
$$;
CREATE FUNCTION ordyn_private.client_project(p_org uuid,p_project uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
  SELECT p_org=ordyn_private.context_org() AND current_setting('ordyn.portal',true)='client' AND ordyn_private.valid_session()
    AND EXISTS(SELECT 1 FROM public.project_client_access a JOIN public.client_contacts c ON (c.org_id,c.client_id,c.id)=(a.org_id,a.client_id,a.contact_id)
      JOIN public.organizations o ON o.id=a.org_id
      WHERE (a.org_id,a.project_id)=(p_org,p_project) AND o.status NOT IN ('deletion_pending','retained')
        AND c.user_id=ordyn_private.context_actor() AND c.status='active' AND a.accepted_by=c.user_id AND a.accepted_at IS NOT NULL AND a.revoked_at IS NULL)
    AND NOT EXISTS(SELECT 1 FROM public.memberships m WHERE m.org_id=p_org AND m.user_id=ordyn_private.context_actor() AND m.status='enabled')
$$;

DO $$
DECLARE t record; predicate text; write_roles text;
BEGIN
  FOR t IN SELECT table_name, bool_or(column_name='project_id') AS has_project
    FROM information_schema.columns WHERE table_schema='public'
    GROUP BY table_name HAVING bool_or(column_name='org_id') OR table_name='organizations' LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY',t.table_name);
    EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY',t.table_name);
    EXECUTE format('CREATE POLICY owner_internal ON public.%I TO migration_owner USING (true) WITH CHECK (true)',t.table_name);
    EXECUTE format('CREATE POLICY backup_read ON public.%I FOR SELECT TO retention_backup USING (true)',t.table_name);
    EXECUTE format('GRANT SELECT ON public.%I TO retention_backup',t.table_name);
    predicate := CASE
      WHEN t.table_name='organizations' THEN 'ordyn_private.agency_role(id) IS NOT NULL'
      WHEN t.table_name='memberships' THEN 'ordyn_private.agency_role(org_id) IN (''owner'',''admin'') OR (ordyn_private.agency_role(org_id) IS NOT NULL AND user_id=ordyn_private.context_actor())'
      WHEN t.table_name='projects' THEN 'ordyn_private.agency_project(org_id,id)'
      WHEN t.table_name='clients' THEN 'ordyn_private.agency_client(org_id,id)'
      WHEN t.table_name='client_contacts' THEN 'ordyn_private.agency_client(org_id,client_id) AND ordyn_private.agency_role(org_id) IN (''owner'',''admin'',''manager'')'
      WHEN t.table_name='notifications' THEN 'recipient_user_id=ordyn_private.context_actor() AND audience=''agency'' AND ordyn_private.agency_role(org_id) IS NOT NULL AND (project_id IS NULL OR ordyn_private.agency_project(org_id,project_id))'
      WHEN t.table_name IN ('subscriptions','subscription_terms','subscription_billing_events','usage_counters','usage_reservations','ownership_transfers','retention_cases') THEN 'ordyn_private.agency_role(org_id)=''owner'''
      WHEN t.table_name IN ('jobs','job_attempts','webhook_events','retention_holds','idempotency_records') THEN 'false'
      WHEN t.table_name IN ('audit_events','export_requests') THEN 'ordyn_private.agency_role(org_id) IN (''owner'',''admin'')'
      WHEN t.table_name='invitations' THEN 'ordyn_private.agency_role(org_id) IN (''owner'',''admin'') OR (kind=''client'' AND ordyn_private.agency_role(org_id)=''manager'' AND ordyn_private.agency_project(org_id,project_id))'
      WHEN t.table_name IN ('financial_events','invoice_allocations','receipt_allocations','commitments') THEN 'ordyn_private.agency_project(org_id,project_id) AND ordyn_private.agency_role(org_id) IN (''owner'',''admin'',''manager'',''finance'')'
      WHEN t.table_name='ai_assessments' THEN 'ordyn_private.agency_project(org_id,project_id) AND ordyn_private.agency_role(org_id) IN (''owner'',''admin'',''manager'')'
      WHEN t.table_name IN ('feedback','revision_items','revision_rounds','revision_events') THEN 'ordyn_private.agency_project(org_id,project_id) AND ordyn_private.agency_role(org_id)<>''finance'''
      WHEN t.has_project THEN 'ordyn_private.agency_project(org_id,project_id) OR (project_id IS NULL AND ordyn_private.agency_role(org_id) IN (''owner'',''admin''))'
      ELSE 'ordyn_private.agency_role(org_id) IN (''owner'',''admin'')'
    END;
    EXECUTE format('CREATE POLICY agency_read ON public.%I FOR SELECT TO business_runtime USING (%s)',t.table_name,predicate);
    IF predicate<>'false' THEN EXECUTE format('GRANT SELECT ON public.%I TO business_runtime',t.table_name); END IF;

    -- Sensitive authority, membership, subscription and commitment mutations
    -- are exposed through narrow command routines in their implementation tasks.
    write_roles := CASE
      WHEN t.table_name IN ('scope_versions','scope_deliverables','deliverables','review_obligations','correction_authorizations','revision_rounds','revision_items','revision_events')
        THEN '''owner'',''admin'',''manager'''
      WHEN t.table_name IN ('submissions','submission_assets','feedback','change_requests')
        THEN '''owner'',''admin'',''manager'',''contributor'''
      WHEN t.table_name IN ('change_orders','quote_versions','quote_requests','quote_lines','quote_amendments','quote_dependencies')
        THEN '''owner'',''admin'',''manager'',''finance'''
      WHEN t.table_name IN ('financial_events','invoice_allocations','receipt_allocations') THEN '''owner'',''finance'''
      ELSE NULL END;
    IF write_roles IS NOT NULL THEN
      predicate := format('ordyn_private.agency_project(org_id,project_id) AND ordyn_private.agency_role(org_id) IN (%s)',write_roles);
      EXECUTE format('CREATE POLICY agency_insert ON public.%I FOR INSERT TO business_runtime WITH CHECK (%s)',t.table_name,predicate);
      EXECUTE format('GRANT INSERT ON public.%I TO business_runtime',t.table_name);
      IF t.table_name NOT IN ('revision_events','financial_events','invoice_allocations','receipt_allocations','feedback') THEN
        EXECUTE format('CREATE POLICY agency_update ON public.%I FOR UPDATE TO business_runtime USING (%s) WITH CHECK (%s)',t.table_name,predicate,predicate);
        EXECUTE format('GRANT UPDATE ON public.%I TO business_runtime',t.table_name);
      END IF;
    END IF;
  END LOOP;
END $$;

-- A business runtime must never write effective approvals directly. Protected
-- cross-portal commercial commands will own these transitions in T10/T12.
REVOKE UPDATE ON scope_versions,quote_versions FROM business_runtime;
GRANT UPDATE(summary,inclusions,exclusions,dependencies,agreed_start,agreed_end,total_net,canonical_version,terms_hash,published_at,status) ON scope_versions TO business_runtime;
GRANT UPDATE(net_delta,tax_delta,gross_delta,terms,schedule_impact,rounding_policy,canonical_version,terms_hash,published_at,expires_at,status) ON quote_versions TO business_runtime;
-- Any inserted audit row is attributed to the scoped actor by the service.
CREATE POLICY agency_audit_insert ON audit_events FOR INSERT TO business_runtime WITH CHECK (
  ordyn_private.agency_role(org_id) IS NOT NULL AND actor_kind='human' AND actor_user_id=ordyn_private.context_actor()
  AND (project_id IS NULL OR ordyn_private.agency_project(org_id,project_id)));
GRANT INSERT ON audit_events TO business_runtime;

ALTER TABLE user_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE user_settings FORCE ROW LEVEL SECURITY;
CREATE POLICY settings_owner ON user_settings TO migration_owner USING(true) WITH CHECK(true);
CREATE POLICY settings_self ON user_settings TO auth_runtime USING(user_id=ordyn_private.context_actor()) WITH CHECK(user_id=ordyn_private.context_actor());
GRANT SELECT,INSERT,UPDATE ON user_settings TO auth_runtime;
GRANT SELECT,INSERT,UPDATE,DELETE ON auth_users,auth_sessions,auth_accounts,auth_verifications,auth_two_factor,session_assurance TO auth_runtime;
GRANT SELECT ON auth_users,auth_sessions,auth_accounts,auth_verifications,auth_two_factor,session_assurance,user_settings,retention_tombstones TO retention_backup;
CREATE POLICY settings_backup ON user_settings FOR SELECT TO retention_backup USING(true);
GRANT SELECT ON currencies,plan_versions,plan_prices TO business_runtime;

-- Security-barrier views contain only explicitly shared, published fields. Their
-- owner can read base rows under the owner policy; every view independently
-- revalidates the client assignment on each query. No client base-table grants.
CREATE VIEW client_projects WITH (security_barrier=true) AS
  SELECT org_id,id,title,description,status,currency_code,currency_exponent,effective_scope_id
  FROM projects WHERE ordyn_private.client_project(org_id,id);
CREATE VIEW client_scopes WITH (security_barrier=true) AS
  SELECT org_id,project_id,id,version_no,effective_no,predecessor_id,status,summary,inclusions,exclusions,dependencies,
    agreed_start,agreed_end,total_net,currency_code,currency_exponent,published_at,terms_hash
  FROM scope_versions WHERE published_at IS NOT NULL AND status<>'draft' AND ordyn_private.client_project(org_id,project_id);
CREATE VIEW client_scope_deliverables WITH (security_barrier=true) AS
  SELECT d.* FROM scope_deliverables d JOIN scope_versions s ON (s.org_id,s.project_id,s.id)=(d.org_id,d.project_id,d.scope_version_id)
  WHERE s.published_at IS NOT NULL AND s.status<>'draft' AND ordyn_private.client_project(d.org_id,d.project_id);
CREATE VIEW client_submissions WITH (security_barrier=true) AS
  SELECT org_id,project_id,id,deliverable_id,obligation_id,scope_version_id,version_no,state,notes,terms_hash,published_at
  FROM submissions WHERE published_at IS NOT NULL AND state<>'draft' AND ordyn_private.client_project(org_id,project_id);
CREATE VIEW client_submission_assets WITH (security_barrier=true) AS
  SELECT a.org_id,a.project_id,a.id,a.submission_id,a.sort_order,a.label,a.external_url,a.attachment_id,a.observed_digest
  FROM submission_assets a JOIN submissions s ON (s.org_id,s.project_id,s.id)=(a.org_id,a.project_id,a.submission_id)
    LEFT JOIN attachments f ON (f.org_id,f.project_id,f.id)=(a.org_id,a.project_id,a.attachment_id)
  WHERE s.published_at IS NOT NULL AND s.state<>'draft' AND (a.external_url IS NOT NULL OR (f.state='clean' AND f.visibility='shared'))
    AND ordyn_private.client_project(a.org_id,a.project_id);
CREATE VIEW client_reviews WITH (security_barrier=true) AS
  SELECT org_id,project_id,id,kind,scope_version_id,submission_id,quote_version_id,correction_id,obligation_id,state,published_at,expires_at,closed_at
  FROM review_requests WHERE ordyn_private.client_project(org_id,project_id);
CREATE VIEW client_corrections WITH (security_barrier=true) AS
  SELECT org_id,project_id,id,deliverable_id,scope_version_id,prior_obligation_id,explanation,correction_terms,terms_hash,published_at,state
  FROM correction_authorizations WHERE published_at IS NOT NULL AND state<>'draft' AND ordyn_private.client_project(org_id,project_id);
CREATE VIEW client_decisions WITH (security_barrier=true) AS
  SELECT org_id,project_id,id,review_id,actor_name,designation,target_hash,outcome,reason,acceptance_statement,acknowledged,decided_at
  FROM decisions WHERE ordyn_private.client_project(org_id,project_id);
CREATE VIEW client_feedback WITH (security_barrier=true) AS
  SELECT org_id,project_id,id,review_id,parent_feedback_id,kind,body,author_name,author_role,created_at
  FROM feedback WHERE visibility='shared' AND ordyn_private.client_project(org_id,project_id);
CREATE VIEW client_changes WITH (security_barrier=true) AS
  SELECT org_id,project_id,id,description,status,shared_resolution,created_at
  FROM change_requests WHERE ordyn_private.client_project(org_id,project_id) AND (created_by=ordyn_private.context_actor() OR shared_resolution IS NOT NULL);
CREATE VIEW client_quotes WITH (security_barrier=true) AS
  SELECT org_id,project_id,id,order_id,version_no,base_scope_id,status,currency_code,currency_exponent,net_delta,tax_delta,gross_delta,
    terms,schedule_impact,rounding_policy,terms_hash,published_at,expires_at
  FROM quote_versions WHERE published_at IS NOT NULL AND status<>'draft' AND ordyn_private.client_project(org_id,project_id);
CREATE VIEW client_quote_lines WITH (security_barrier=true) AS
  SELECT l.org_id,l.project_id,l.id,l.quote_version_id,l.line_no,l.description,l.quantity,l.unit_price_minor,l.tax_treatment,l.tax_rate,l.net,l.tax,l.gross
  FROM quote_lines l JOIN quote_versions q ON (q.org_id,q.project_id,q.id)=(l.org_id,l.project_id,l.quote_version_id)
  WHERE q.published_at IS NOT NULL AND q.status<>'draft' AND ordyn_private.client_project(l.org_id,l.project_id);
CREATE VIEW client_revision_rounds WITH (security_barrier=true) AS
  SELECT org_id,project_id,id,submission_id,deliverable_id,state,round_no,confirmed_at,shared_reason
  FROM revision_rounds WHERE state<>'draft' AND ordyn_private.client_project(org_id,project_id);
CREATE VIEW client_revision_allowance WITH (security_barrier=true) AS
  SELECT d.org_id,d.project_id,d.deliverable_id,d.revision_limit,d.revision_unlimited,
    coalesce((SELECT sum(r.consumed_delta) FROM revision_events r WHERE (r.org_id,r.project_id,r.deliverable_id)=(d.org_id,d.project_id,d.deliverable_id)),0) AS consumed
  FROM scope_deliverables d JOIN projects p ON (p.org_id,p.id,p.effective_scope_id)=(d.org_id,d.project_id,d.scope_version_id)
  WHERE d.included AND ordyn_private.client_project(d.org_id,d.project_id);
CREATE VIEW client_financial_events WITH (security_barrier=true) AS
  SELECT org_id,project_id,id,kind,reference,event_date,currency_code,net,tax,gross
  FROM financial_events WHERE client_visible AND ordyn_private.client_project(org_id,project_id);
CREATE VIEW client_notifications WITH (security_barrier=true) AS
  SELECT org_id,id,project_id,type,target_kind,target_id,read_at,dismissed_at,created_at
  FROM notifications WHERE audience='client' AND recipient_user_id=ordyn_private.context_actor() AND ordyn_private.client_project(org_id,project_id);
CREATE VIEW published_prices WITH (security_barrier=true) AS
  SELECT v.plan_code,p.region,p.currency_code,p.currency_exponent,p.amount_minor,p.period,
    v.active_seat_limit,v.active_project_limit,v.storage_bytes_limit,v.monthly_ai_limit
  FROM plan_prices p JOIN plan_versions v ON v.id=p.plan_version_id
  WHERE v.available_from<=statement_timestamp() AND (v.retired_at IS NULL OR v.retired_at>statement_timestamp())
    AND p.effective_from<=statement_timestamp() AND (p.effective_until IS NULL OR p.effective_until>statement_timestamp());
GRANT SELECT ON client_projects,client_scopes,client_scope_deliverables,client_submissions,client_submission_assets,client_reviews,
  client_corrections,client_decisions,client_feedback,client_changes,client_quotes,client_quote_lines,client_revision_rounds,
  client_revision_allowance,client_financial_events,client_notifications TO client_runtime;
GRANT SELECT ON published_prices TO business_runtime,client_runtime,auth_runtime;

-- Queue role owns only a bounded claim function; the job handler gets a lease
-- and revalidates exact target/tenant before a future domain command.
CREATE FUNCTION ordyn_private.claim_jobs(p_limit integer)
RETURNS TABLE(id uuid,org_id uuid,project_id uuid,kind text,lease_token uuid,lease_until timestamptz)
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
BEGIN
  IF p_limit NOT BETWEEN 1 AND 10 THEN RAISE EXCEPTION 'Invalid batch limit' USING ERRCODE='22023'; END IF;
  RETURN QUERY WITH due AS (
    SELECT j.id FROM public.jobs j WHERE j.state IN ('ready','retry') AND j.available_at<=clock_timestamp()
      AND j.attempt_count<j.max_attempts ORDER BY j.available_at,j.id LIMIT p_limit FOR UPDATE SKIP LOCKED
  ) UPDATE public.jobs j SET state='leased',lease_token=gen_random_uuid(),lease_until=clock_timestamp()+interval '5 minutes',
      attempt_count=j.attempt_count+1,updated_at=clock_timestamp()
    FROM due WHERE j.id=due.id RETURNING j.id,j.org_id,j.project_id,j.kind,j.lease_token,j.lease_until;
END $$;

REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA ordyn_private FROM PUBLIC;
GRANT EXECUTE ON FUNCTION ordyn_private.context_actor(),ordyn_private.context_org() TO auth_runtime,business_runtime,client_runtime;
GRANT EXECUTE ON FUNCTION ordyn_private.valid_session(),ordyn_private.agency_role(uuid),ordyn_private.agency_project(uuid,uuid),ordyn_private.agency_client(uuid,uuid) TO business_runtime;
GRANT EXECUTE ON FUNCTION ordyn_private.client_project(uuid,uuid) TO client_runtime;
GRANT EXECUTE ON FUNCTION ordyn_private.round_ratio(numeric,numeric) TO business_runtime;
GRANT EXECUTE ON FUNCTION ordyn_private.claim_jobs(integer) TO job_claim;
