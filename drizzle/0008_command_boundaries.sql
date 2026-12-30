-- Agency writers cannot manufacture decision outcomes. Future client command
-- functions must record the authorized decision before transitioning targets.
CREATE FUNCTION ordyn_private.guard_agency_document_transition() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE new_state text;
BEGIN
  IF pg_has_role(session_user,'business_runtime','member') THEN
    new_state:=coalesce(to_jsonb(NEW)->>'status',to_jsonb(NEW)->>'state');
    IF TG_OP='INSERT' AND new_state<>'draft' THEN
      RAISE EXCEPTION 'Agency document must start as a draft' USING ERRCODE='42501';
    ELSIF TG_OP='UPDATE' AND new_state IN ('approved','accepted','rejected','changes_requested','revisions_requested') THEN
      RAISE EXCEPTION 'Agency role cannot record client decision outcomes' USING ERRCODE='42501';
    END IF;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER agency_scope_transition BEFORE INSERT OR UPDATE ON scope_versions FOR EACH ROW EXECUTE FUNCTION ordyn_private.guard_agency_document_transition();
CREATE TRIGGER agency_quote_transition BEFORE INSERT OR UPDATE ON quote_versions FOR EACH ROW EXECUTE FUNCTION ordyn_private.guard_agency_document_transition();
CREATE TRIGGER agency_submission_transition BEFORE INSERT OR UPDATE ON submissions FOR EACH ROW EXECUTE FUNCTION ordyn_private.guard_agency_document_transition();
CREATE TRIGGER agency_correction_transition BEFORE INSERT OR UPDATE ON correction_authorizations FOR EACH ROW EXECUTE FUNCTION ordyn_private.guard_agency_document_transition();

CREATE FUNCTION ordyn_private.guard_created_actor() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
BEGIN
  IF TG_OP='UPDATE' AND NEW.created_by IS DISTINCT FROM OLD.created_by THEN
    RAISE EXCEPTION 'Record creator cannot be rewritten' USING ERRCODE='55000';
  END IF;
  IF TG_OP='INSERT' AND pg_has_role(session_user,'business_runtime','member') AND NEW.created_by IS DISTINCT FROM ordyn_private.context_actor() THEN
    RAISE EXCEPTION 'Record creator does not match current actor' USING ERRCODE='42501';
  END IF;
  RETURN NEW;
END $$;
DO $$
DECLARE t record;
BEGIN
  FOR t IN SELECT table_name FROM information_schema.columns WHERE table_schema='public' AND column_name='created_by' LOOP
    EXECUTE format('CREATE TRIGGER created_actor_guard BEFORE INSERT OR UPDATE ON public.%I FOR EACH ROW EXECUTE FUNCTION ordyn_private.guard_created_actor()',t.table_name);
  END LOOP;
END $$;

CREATE FUNCTION ordyn_private.guard_obligation_evidence() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE obligation public.review_obligations%ROWTYPE;
BEGIN
  SELECT * INTO STRICT obligation FROM public.review_obligations WHERE (org_id,project_id,id)=(NEW.org_id,NEW.project_id,NEW.id);
  IF obligation.state='accepted' AND NOT EXISTS(
    SELECT 1 FROM public.decisions d JOIN public.review_requests r ON (r.org_id,r.project_id,r.id)=(d.org_id,d.project_id,d.review_id)
      JOIN public.submissions s ON (s.org_id,s.project_id,s.id)=(r.org_id,r.project_id,r.submission_id)
    WHERE (d.org_id,d.project_id,d.id)=(obligation.org_id,obligation.project_id,obligation.accepted_decision_id)
      AND d.outcome='approve' AND r.kind='submission' AND r.state='decided' AND s.state='accepted' AND s.obligation_id=obligation.id
  ) THEN RAISE EXCEPTION 'Accepted obligation needs its own delivery decision' USING ERRCODE='23514'; END IF;
  IF obligation.operative AND NOT EXISTS(
    SELECT 1 FROM public.projects p JOIN public.scope_deliverables d ON (d.org_id,d.project_id,d.scope_version_id)=(p.org_id,p.id,p.effective_scope_id)
    WHERE (p.org_id,p.id,d.deliverable_id,d.obligation_id)=(obligation.org_id,obligation.project_id,obligation.deliverable_id,obligation.id) AND d.included
  ) AND NOT EXISTS(
    SELECT 1 FROM public.decisions d JOIN public.review_requests r ON (r.org_id,r.project_id,r.id)=(d.org_id,d.project_id,d.review_id)
      JOIN public.correction_authorizations c ON (c.org_id,c.project_id,c.id)=(r.org_id,r.project_id,r.correction_id)
      JOIN public.projects p ON (p.org_id,p.id,p.effective_scope_id)=(c.org_id,c.project_id,c.scope_version_id)
    WHERE (d.org_id,d.project_id,d.id)=(obligation.org_id,obligation.project_id,obligation.correction_authorization_id)
      AND d.outcome='approve' AND r.kind='correction' AND r.state='decided' AND c.state='approved'
      AND c.deliverable_id=obligation.deliverable_id AND c.prior_obligation_id=obligation.prior_obligation_id
  ) THEN RAISE EXCEPTION 'Operative obligation needs effective approved terms or correction' USING ERRCODE='23514'; END IF;
  RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER obligation_evidence AFTER INSERT OR UPDATE ON review_obligations DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION ordyn_private.guard_obligation_evidence();

REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA ordyn_private FROM PUBLIC;
