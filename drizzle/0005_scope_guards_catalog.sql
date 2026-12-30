-- Restrict a request to its selected project when a trusted server supplies one.
CREATE FUNCTION ordyn_private.project_context_matches(p_project uuid) RETURNS boolean
LANGUAGE sql STABLE SET search_path=pg_catalog AS $$
  SELECT coalesce(nullif(current_setting('ordyn.project_id',true),''),p_project::text)=p_project::text
$$;
CREATE OR REPLACE FUNCTION ordyn_private.agency_project(p_org uuid,p_project uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
  SELECT ordyn_private.project_context_matches(p_project) AND EXISTS(SELECT 1 FROM public.projects p WHERE (p.org_id,p.id)=(p_org,p_project)
    AND (ordyn_private.agency_role(p_org) IN ('owner','admin','finance') OR EXISTS(
      SELECT 1 FROM public.project_agency_access a JOIN public.memberships m ON (m.org_id,m.id)=(a.org_id,a.membership_id)
      WHERE (a.org_id,a.project_id)=(p.org_id,p.id) AND a.revoked_at IS NULL AND m.user_id=ordyn_private.context_actor()
        AND ordyn_private.agency_role(p.org_id) IN ('manager','contributor'))))
$$;
CREATE OR REPLACE FUNCTION ordyn_private.client_project(p_org uuid,p_project uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
  SELECT ordyn_private.project_context_matches(p_project) AND p_org=ordyn_private.context_org() AND current_setting('ordyn.portal',true)='client' AND ordyn_private.valid_session()
    AND EXISTS(SELECT 1 FROM public.project_client_access a JOIN public.client_contacts c ON (c.org_id,c.client_id,c.id)=(a.org_id,a.client_id,a.contact_id)
      JOIN public.organizations o ON o.id=a.org_id
      WHERE (a.org_id,a.project_id)=(p_org,p_project) AND o.status NOT IN ('deletion_pending','retained')
        AND c.user_id=ordyn_private.context_actor() AND c.status='active' AND a.accepted_by=c.user_id AND a.accepted_at IS NOT NULL AND a.revoked_at IS NULL)
    AND NOT EXISTS(SELECT 1 FROM public.memberships m WHERE m.org_id=p_org AND m.user_id=ordyn_private.context_actor() AND m.status='enabled')
$$;
REVOKE EXECUTE ON FUNCTION ordyn_private.project_context_matches(uuid) FROM PUBLIC;

CREATE OR REPLACE VIEW client_scope_deliverables WITH (security_barrier=true) AS
  SELECT d.org_id,d.project_id,d.scope_version_id,d.deliverable_id,d.obligation_id,d.sort_order,d.name,d.description,d.acceptance_criteria,
    d.inclusions,d.exclusions,d.dependencies,d.required,d.included,d.due_date,d.revision_limit,d.revision_unlimited
  FROM scope_deliverables d JOIN scope_versions s ON (s.org_id,s.project_id,s.id)=(d.org_id,d.project_id,d.scope_version_id)
  WHERE s.published_at IS NOT NULL AND s.status<>'draft' AND ordyn_private.client_project(d.org_id,d.project_id);

CREATE FUNCTION ordyn_private.guard_submission_lineage() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE original_id uuid; matched boolean;
BEGIN
  SELECT obligation_id INTO original_id FROM public.scope_deliverables
    WHERE (org_id,project_id,scope_version_id,deliverable_id)=(NEW.org_id,NEW.project_id,NEW.scope_version_id,NEW.deliverable_id);
  IF original_id=NEW.obligation_id THEN RETURN NEW; END IF;
  WITH RECURSIVE lineage AS (
    SELECT o.id,o.prior_obligation_id,o.correction_authorization_id,ARRAY[o.id] AS visited
      FROM public.review_obligations o WHERE (o.org_id,o.project_id,o.deliverable_id,o.id)=(NEW.org_id,NEW.project_id,NEW.deliverable_id,NEW.obligation_id)
    UNION ALL
    SELECT o.id,o.prior_obligation_id,o.correction_authorization_id,l.visited||o.id
      FROM lineage l JOIN public.review_obligations o ON (o.org_id,o.project_id,o.deliverable_id,o.id)=(NEW.org_id,NEW.project_id,NEW.deliverable_id,l.prior_obligation_id)
      JOIN public.decisions d ON (d.org_id,d.project_id,d.id)=(NEW.org_id,NEW.project_id,l.correction_authorization_id)
      JOIN public.review_requests r ON (r.org_id,r.project_id,r.id)=(d.org_id,d.project_id,d.review_id)
      JOIN public.correction_authorizations c ON (c.org_id,c.project_id,c.id)=(r.org_id,r.project_id,r.correction_id)
      WHERE d.outcome='approve' AND c.state='approved' AND c.prior_obligation_id=o.id AND c.scope_version_id=NEW.scope_version_id
        AND NOT o.id=ANY(l.visited)
  ) SELECT EXISTS(SELECT 1 FROM lineage WHERE id=original_id) INTO matched;
  IF NOT matched THEN RAISE EXCEPTION 'Submission obligation is not an authorized successor' USING ERRCODE='23514'; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER submission_lineage BEFORE INSERT OR UPDATE ON submissions FOR EACH ROW EXECUTE FUNCTION ordyn_private.guard_submission_lineage();

CREATE FUNCTION ordyn_private.guard_feedback() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
BEGIN
  IF NEW.author_role IN ('approver','reviewer','client_approver','client_reviewer') AND NEW.visibility<>'shared' THEN
    RAISE EXCEPTION 'Client feedback must be shared' USING ERRCODE='23514';
  END IF;
  IF NEW.parent_feedback_id IS NOT NULL AND NEW.visibility='shared' AND EXISTS(
    SELECT 1 FROM public.feedback WHERE (org_id,project_id,id)=(NEW.org_id,NEW.project_id,NEW.parent_feedback_id) AND visibility='internal'
  ) THEN RAISE EXCEPTION 'Internal thread cannot become shared' USING ERRCODE='23514'; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER feedback_guard BEFORE INSERT OR UPDATE ON feedback FOR EACH ROW EXECUTE FUNCTION ordyn_private.guard_feedback();

CREATE FUNCTION ordyn_private.guard_owner_count() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE target_org uuid;
BEGIN
  IF TG_OP='DELETE' THEN target_org:=OLD.org_id; ELSE target_org:=NEW.org_id; END IF;
  PERFORM 1 FROM public.organizations WHERE id=target_org FOR UPDATE;
  IF EXISTS(SELECT 1 FROM public.organizations WHERE id=target_org AND status IN ('active','onboarding'))
    AND NOT EXISTS(SELECT 1 FROM public.memberships WHERE org_id=target_org AND role='owner' AND status='enabled') THEN
    RAISE EXCEPTION 'Organization must retain an enabled owner' USING ERRCODE='23514';
  END IF;
  RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER owner_count AFTER INSERT OR UPDATE OR DELETE ON memberships DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION ordyn_private.guard_owner_count();

CREATE FUNCTION ordyn_private.guard_usage() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE metric_name text;
BEGIN
  SELECT metric INTO metric_name FROM public.usage_counters WHERE (org_id,id)=(NEW.org_id,NEW.counter_id) FOR UPDATE;
  IF metric_name IS DISTINCT FROM (CASE NEW.kind WHEN 'agency_invite' THEN 'agency_seats' WHEN 'membership' THEN 'agency_seats'
    WHEN 'project' THEN 'active_projects' WHEN 'upload' THEN 'storage_bytes' WHEN 'ai' THEN 'ai_successes' END) THEN
    RAISE EXCEPTION 'Usage reservation metric mismatch' USING ERRCODE='23514';
  END IF;
  IF NEW.kind<>'upload' AND NEW.amount<>1 THEN RAISE EXCEPTION 'Count reservation requires one unit' USING ERRCODE='23514'; END IF;
  IF TG_OP='UPDATE' AND (OLD.state<>'reserved' OR NEW.state='reserved' OR
    (to_jsonb(NEW)-ARRAY['state','finalized_at','updated_at']) IS DISTINCT FROM (to_jsonb(OLD)-ARRAY['state','finalized_at','updated_at'])) THEN
    RAISE EXCEPTION 'Usage reservation may finalize once' USING ERRCODE='55000';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER reservation_guard BEFORE INSERT OR UPDATE ON usage_reservations FOR EACH ROW EXECUTE FUNCTION ordyn_private.guard_usage();

CREATE FUNCTION ordyn_private.guard_export() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
BEGIN
  IF NEW.result_attachment_id IS NOT NULL AND NOT EXISTS(
    SELECT 1 FROM public.attachments a WHERE (a.org_id,a.id)=(NEW.org_id,NEW.result_attachment_id)
      AND a.project_id IS NOT DISTINCT FROM NEW.project_id AND a.purpose='export'
      AND (NEW.state<>'ready' OR a.state='clean')
  ) THEN RAISE EXCEPTION 'Export result attachment scope or scan mismatch' USING ERRCODE='23514'; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER export_attachment_guard BEFORE INSERT OR UPDATE ON export_requests FOR EACH ROW EXECUTE FUNCTION ordyn_private.guard_export();

-- The local/provider-neutral queue handler can fetch only the exact live lease.
CREATE FUNCTION ordyn_private.leased_job(p_id uuid,p_token uuid)
RETURNS TABLE(id uuid,scope text,org_id uuid,project_id uuid,kind text,target_id uuid,payload jsonb)
LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
  SELECT j.id,j.scope,j.org_id,j.project_id,j.kind,j.target_id,j.payload
  FROM public.jobs j WHERE j.id=p_id AND j.lease_token=p_token AND j.state='leased' AND j.lease_until>clock_timestamp()
$$;
REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA ordyn_private FROM PUBLIC;
GRANT EXECUTE ON FUNCTION ordyn_private.leased_job(uuid,uuid) TO job_runtime;

-- Immutable provisional launch catalog; no payment provider bindings.
INSERT INTO currencies(code,exponent,enabled,display_name) VALUES ('USD',2,true,'US Dollar'),('INR',2,true,'Indian Rupee');
INSERT INTO plan_versions(id,plan_code,revision,active_seat_limit,active_project_limit,storage_bytes_limit,monthly_ai_limit,available_from)
VALUES
 ('10000000-0000-4000-8000-000000000001','starter',1,3,10,10000000000,50,'2026-01-01T00:00:00Z'),
 ('10000000-0000-4000-8000-000000000002','growth',1,10,50,50000000000,250,'2026-01-01T00:00:00Z'),
 ('10000000-0000-4000-8000-000000000003','scale',1,25,200,200000000000,1000,'2026-01-01T00:00:00Z');
INSERT INTO plan_prices(id,plan_version_id,region,currency_code,currency_exponent,amount_minor,period,price_revision,effective_from)
VALUES
 ('10000000-0000-4000-8000-000000000011','10000000-0000-4000-8000-000000000001','international','USD',2,1900,'monthly',1,'2026-01-01T00:00:00Z'),
 ('10000000-0000-4000-8000-000000000012','10000000-0000-4000-8000-000000000002','international','USD',2,4900,'monthly',1,'2026-01-01T00:00:00Z'),
 ('10000000-0000-4000-8000-000000000013','10000000-0000-4000-8000-000000000003','international','USD',2,9900,'monthly',1,'2026-01-01T00:00:00Z'),
 ('10000000-0000-4000-8000-000000000021','10000000-0000-4000-8000-000000000001','india','INR',2,99900,'monthly',1,'2026-01-01T00:00:00Z'),
 ('10000000-0000-4000-8000-000000000022','10000000-0000-4000-8000-000000000002','india','INR',2,249900,'monthly',1,'2026-01-01T00:00:00Z'),
 ('10000000-0000-4000-8000-000000000023','10000000-0000-4000-8000-000000000003','india','INR',2,499900,'monthly',1,'2026-01-01T00:00:00Z');
