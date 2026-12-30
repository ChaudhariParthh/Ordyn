-- Every mutation of commercial rows takes the project lock before inspecting
-- peer rows. Services also lock organization first according to DATABASE §8.2.
CREATE SCHEMA IF NOT EXISTS ordyn_private;
REVOKE ALL ON SCHEMA ordyn_private FROM PUBLIC;

CREATE FUNCTION ordyn_private.lock_project(p_org uuid, p_project uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
BEGIN
  PERFORM 1 FROM public.projects WHERE org_id=p_org AND id=p_project FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Unknown project' USING ERRCODE='23503'; END IF;
END $$;

CREATE FUNCTION ordyn_private.no_mutation() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
BEGIN
  RAISE EXCEPTION 'Historical record is immutable' USING ERRCODE='55000';
END $$;

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['decisions','commitments','revision_events','financial_events','invoice_allocations',
    'receipt_allocations','audit_events','subscription_terms','subscription_billing_events'] LOOP
    EXECUTE format('CREATE TRIGGER immutable_record BEFORE UPDATE OR DELETE ON public.%I FOR EACH ROW EXECUTE FUNCTION ordyn_private.no_mutation()',t);
  END LOOP;
END $$;

-- SQL numeric typmods round scale before constraints. The typed application
-- boundary rejects excess input precision; these checks additionally reject NaN.
DO $$
DECLARE c record;
BEGIN
  FOR c IN SELECT table_name,column_name FROM information_schema.columns
    WHERE table_schema='public' AND data_type='numeric' LOOP
    EXECUTE format('ALTER TABLE public.%I ADD CHECK (%I <> ''NaN''::numeric)',c.table_name,c.column_name);
  END LOOP;
END $$;

CREATE FUNCTION ordyn_private.freeze_document() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE old_state text; new_state text; allowed text[];
BEGIN
  PERFORM ordyn_private.lock_project(OLD.org_id,OLD.project_id);
  IF OLD.published_at IS NULL THEN
    IF TG_OP='DELETE' THEN RETURN OLD; END IF;
    RETURN NEW;
  END IF;
  IF TG_OP='DELETE' THEN RAISE EXCEPTION 'Published document cannot be deleted' USING ERRCODE='55000'; END IF;
  allowed := CASE TG_TABLE_NAME
    WHEN 'scope_versions' THEN ARRAY['status','effective_no','decision_id']
    WHEN 'quote_versions' THEN ARRAY['status','decision_id']
    ELSE ARRAY['state'] END;
  IF to_jsonb(NEW)-allowed IS DISTINCT FROM to_jsonb(OLD)-allowed THEN
    RAISE EXCEPTION 'Published document content cannot change' USING ERRCODE='55000';
  END IF;
  old_state := coalesce(to_jsonb(OLD)->>'status',to_jsonb(OLD)->>'state');
  new_state := coalesce(to_jsonb(NEW)->>'status',to_jsonb(NEW)->>'state');
  IF old_state IN ('pending','published') AND new_state IN ('approved','accepted','rejected','changes_requested','revisions_requested','withdrawn','superseded','expired') THEN
    RETURN NEW;
  ELSIF NEW IS NOT DISTINCT FROM OLD THEN RETURN NEW;
  END IF;
  RAISE EXCEPTION 'Invalid frozen document transition' USING ERRCODE='55000';
END $$;
CREATE TRIGGER freeze_scope BEFORE UPDATE OR DELETE ON scope_versions FOR EACH ROW EXECUTE FUNCTION ordyn_private.freeze_document();
CREATE TRIGGER freeze_quote BEFORE UPDATE OR DELETE ON quote_versions FOR EACH ROW EXECUTE FUNCTION ordyn_private.freeze_document();
CREATE TRIGGER freeze_submission BEFORE UPDATE OR DELETE ON submissions FOR EACH ROW EXECUTE FUNCTION ordyn_private.freeze_document();
CREATE TRIGGER freeze_correction BEFORE UPDATE OR DELETE ON correction_authorizations FOR EACH ROW EXECUTE FUNCTION ordyn_private.freeze_document();

CREATE FUNCTION ordyn_private.freeze_child() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE parent_table text := TG_ARGV[0]; parent_column text := TG_ARGV[1]; frozen boolean;
        row_data jsonb; old_data jsonb; parent_id uuid; row_org uuid; row_project uuid;
BEGIN
  IF TG_OP<>'INSERT' THEN old_data := to_jsonb(OLD); END IF;
  IF TG_OP='DELETE' THEN row_data := old_data; ELSE row_data := to_jsonb(NEW); END IF;
  row_org := (row_data->>'org_id')::uuid; row_project := (row_data->>'project_id')::uuid;
  parent_id := (row_data->>parent_column)::uuid;
  PERFORM ordyn_private.lock_project(row_org,row_project);
  IF TG_OP='UPDATE' AND (row_data->'org_id' IS DISTINCT FROM old_data->'org_id' OR row_data->'project_id' IS DISTINCT FROM old_data->'project_id'
      OR row_data->parent_column IS DISTINCT FROM old_data->parent_column) THEN
    RAISE EXCEPTION 'Document child cannot be moved' USING ERRCODE='55000';
  END IF;
  EXECUTE format('SELECT published_at IS NOT NULL FROM public.%I WHERE org_id=$1 AND project_id=$2 AND id=$3 FOR UPDATE',parent_table)
    INTO frozen USING row_org,row_project,parent_id;
  IF frozen THEN
    IF TG_TABLE_NAME='quote_requests' AND TG_OP='UPDATE'
       AND old_data->>'live_reservation'='true' AND row_data->>'live_reservation'='false'
       AND row_data-'live_reservation'=old_data-'live_reservation' THEN RETURN NEW;
    END IF;
    RAISE EXCEPTION 'Published document children are immutable' USING ERRCODE='55000';
  END IF;
  IF TG_OP='DELETE' THEN RETURN OLD; END IF; RETURN NEW;
END $$;
CREATE TRIGGER freeze_scope_child BEFORE INSERT OR UPDATE OR DELETE ON scope_deliverables FOR EACH ROW EXECUTE FUNCTION ordyn_private.freeze_child('scope_versions','scope_version_id');
CREATE TRIGGER freeze_quote_line BEFORE INSERT OR UPDATE OR DELETE ON quote_lines FOR EACH ROW EXECUTE FUNCTION ordyn_private.freeze_child('quote_versions','quote_version_id');
CREATE TRIGGER freeze_quote_request BEFORE INSERT OR UPDATE OR DELETE ON quote_requests FOR EACH ROW EXECUTE FUNCTION ordyn_private.freeze_child('quote_versions','quote_version_id');
CREATE TRIGGER freeze_quote_amendment BEFORE INSERT OR UPDATE OR DELETE ON quote_amendments FOR EACH ROW EXECUTE FUNCTION ordyn_private.freeze_child('quote_versions','quote_version_id');
CREATE TRIGGER freeze_quote_dependency BEFORE INSERT OR UPDATE OR DELETE ON quote_dependencies FOR EACH ROW EXECUTE FUNCTION ordyn_private.freeze_child('quote_versions','quote_version_id');
CREATE TRIGGER freeze_submission_asset BEFORE INSERT OR UPDATE OR DELETE ON submission_assets FOR EACH ROW EXECUTE FUNCTION ordyn_private.freeze_child('submissions','submission_id');

-- Exact rational rounding for inclusive tax; denominator is a positive integer.
CREATE FUNCTION ordyn_private.round_ratio(n numeric,d numeric) RETURNS numeric
LANGUAGE sql IMMUTABLE STRICT SET search_path=pg_catalog AS $$
  SELECT sign(n)*(div(abs(n),d)+CASE WHEN mod(abs(n),d)*2>=d THEN 1 ELSE 0 END)
$$;
ALTER TABLE quote_lines ADD CONSTRAINT quote_line_rounding CHECK (
  CASE tax_treatment
    WHEN 'exempt' THEN net=round(quantity*unit_price_minor) AND tax=0
    WHEN 'exclusive' THEN net=round(quantity*unit_price_minor) AND tax=round(net*tax_rate)
    WHEN 'included' THEN gross=round(quantity*unit_price_minor)
      AND net=ordyn_private.round_ratio(gross*100000000,100000000+tax_rate*100000000)
    ELSE false END
);

CREATE FUNCTION ordyn_private.guard_project_currency() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
BEGIN
  IF OLD.currency_locked_at IS NOT NULL AND NEW.currency_locked_at IS DISTINCT FROM OLD.currency_locked_at THEN
    RAISE EXCEPTION 'Project currency lock is immutable' USING ERRCODE='55000';
  END IF;
  IF (NEW.currency_code,NEW.currency_exponent) IS DISTINCT FROM (OLD.currency_code,OLD.currency_exponent)
      AND (OLD.currency_locked_at IS NOT NULL OR EXISTS(SELECT 1 FROM public.scope_versions s WHERE s.org_id=OLD.org_id AND s.project_id=OLD.id)) THEN
    RAISE EXCEPTION 'Project currency is frozen' USING ERRCODE='55000';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER project_currency_guard BEFORE UPDATE ON projects FOR EACH ROW EXECUTE FUNCTION ordyn_private.guard_project_currency();

CREATE FUNCTION ordyn_private.guard_client_access() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
BEGIN
  PERFORM ordyn_private.lock_project(NEW.org_id,NEW.project_id);
  IF NEW.revoked_at IS NULL AND NEW.accepted_by IS NOT NULL AND NOT EXISTS(
    SELECT 1 FROM public.client_contacts c JOIN public.auth_users u ON u.id=c.user_id
    WHERE c.org_id=NEW.org_id AND c.client_id=NEW.client_id AND c.id=NEW.contact_id
      AND c.user_id=NEW.accepted_by AND c.status='active' AND u.email_verified
  ) THEN RAISE EXCEPTION 'Accepted client identity mismatch' USING ERRCODE='23514'; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER client_access_identity BEFORE INSERT OR UPDATE ON project_client_access FOR EACH ROW EXECUTE FUNCTION ordyn_private.guard_client_access();
CREATE FUNCTION ordyn_private.guard_grant() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
BEGIN
  PERFORM ordyn_private.lock_project(NEW.org_id,NEW.project_id);
  IF TG_OP='UPDATE' THEN
    IF OLD.revoked_at IS NOT NULL OR NEW.revoked_at IS NULL OR (to_jsonb(NEW)-'revoked_at') IS DISTINCT FROM (to_jsonb(OLD)-'revoked_at') THEN
      RAISE EXCEPTION 'Only one grant revocation permitted' USING ERRCODE='55000';
    END IF;
    RETURN NEW;
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.project_client_access a JOIN public.client_contacts c
      ON (c.org_id,c.client_id,c.id)=(a.org_id,a.client_id,a.contact_id)
    WHERE (a.org_id,a.project_id,a.id)=(NEW.org_id,NEW.project_id,NEW.access_id)
      AND a.role='approver' AND a.accepted_by=NEW.user_id AND a.revoked_at IS NULL
      AND c.status='active' AND c.user_id=NEW.user_id AND a.accepted_at<=NEW.effective_at
  ) OR EXISTS (SELECT 1 FROM public.memberships WHERE org_id=NEW.org_id AND user_id=NEW.user_id AND status='enabled') THEN
    RAISE EXCEPTION 'Grant requires independent active client approver' USING ERRCODE='23514';
  END IF;
  IF NEW.replaced_grant_id IS NOT NULL AND NOT EXISTS(
    SELECT 1 FROM public.approver_grants WHERE (org_id,project_id,id)=(NEW.org_id,NEW.project_id,NEW.replaced_grant_id)
      AND designation=NEW.designation AND revoked_at IS NOT NULL AND revoked_at<=NEW.effective_at) THEN
    RAISE EXCEPTION 'Invalid grant replacement' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER grant_guard BEFORE INSERT OR UPDATE ON approver_grants FOR EACH ROW EXECUTE FUNCTION ordyn_private.guard_grant();
CREATE TRIGGER grant_no_delete BEFORE DELETE ON approver_grants FOR EACH ROW EXECUTE FUNCTION ordyn_private.no_mutation();

CREATE FUNCTION ordyn_private.guard_review() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE target_state text; target_published timestamptz; target_expiry timestamptz;
BEGIN
  PERFORM ordyn_private.lock_project(NEW.org_id,NEW.project_id);
  IF TG_OP='UPDATE' THEN
    IF OLD.state<>'pending' OR NEW.state='pending' OR
      (to_jsonb(NEW)-ARRAY['state','closed_at','closed_reason']) IS DISTINCT FROM (to_jsonb(OLD)-ARRAY['state','closed_at','closed_reason']) THEN
      RAISE EXCEPTION 'Review request terms are immutable' USING ERRCODE='55000';
    END IF;
    RETURN NEW;
  END IF;
  CASE NEW.kind
    WHEN 'scope' THEN SELECT status,published_at INTO target_state,target_published FROM public.scope_versions WHERE (org_id,project_id,id)=(NEW.org_id,NEW.project_id,NEW.scope_version_id);
    WHEN 'submission' THEN SELECT state,published_at INTO target_state,target_published FROM public.submissions WHERE (org_id,project_id,id)=(NEW.org_id,NEW.project_id,NEW.submission_id);
    WHEN 'quote' THEN SELECT status,published_at,expires_at INTO target_state,target_published,target_expiry FROM public.quote_versions WHERE (org_id,project_id,id)=(NEW.org_id,NEW.project_id,NEW.quote_version_id);
    WHEN 'correction' THEN SELECT state,published_at INTO target_state,target_published FROM public.correction_authorizations WHERE (org_id,project_id,id)=(NEW.org_id,NEW.project_id,NEW.correction_id);
  END CASE;
  IF target_state IS NULL OR target_state NOT IN ('pending','published') OR target_published IS DISTINCT FROM NEW.published_at
      OR (NEW.kind='quote' AND target_expiry IS DISTINCT FROM NEW.expires_at) OR NEW.state<>'pending' THEN
    RAISE EXCEPTION 'Review target is not a matching publication' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER review_guard BEFORE INSERT OR UPDATE ON review_requests FOR EACH ROW EXECUTE FUNCTION ordyn_private.guard_review();
CREATE TRIGGER review_no_delete BEFORE DELETE ON review_requests FOR EACH ROW EXECUTE FUNCTION ordyn_private.no_mutation();

CREATE FUNCTION ordyn_private.guard_decision() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE r public.review_requests%ROWTYPE; actual_hash bytea; actual_state text; designation_required text;
BEGIN
  PERFORM ordyn_private.lock_project(NEW.org_id,NEW.project_id);
  SELECT * INTO STRICT r FROM public.review_requests WHERE (org_id,project_id,id)=(NEW.org_id,NEW.project_id,NEW.review_id) FOR UPDATE;
  IF r.state<>'pending' OR (r.expires_at IS NOT NULL AND r.expires_at<=clock_timestamp()) THEN
    RAISE EXCEPTION 'Review is no longer pending' USING ERRCODE='23514';
  END IF;
  designation_required := CASE WHEN r.kind IN ('scope','quote') THEN 'scope_commercial' ELSE 'deliverable' END;
  CASE r.kind
    WHEN 'scope' THEN SELECT terms_hash,status INTO actual_hash,actual_state FROM public.scope_versions WHERE (org_id,project_id,id)=(r.org_id,r.project_id,r.scope_version_id);
    WHEN 'submission' THEN SELECT terms_hash,state INTO actual_hash,actual_state FROM public.submissions WHERE (org_id,project_id,id)=(r.org_id,r.project_id,r.submission_id);
    WHEN 'quote' THEN SELECT q.terms_hash,q.status INTO actual_hash,actual_state FROM public.quote_versions q JOIN public.change_orders o
      ON (o.org_id,o.project_id,o.id,o.current_version_id)=(q.org_id,q.project_id,q.order_id,q.id) WHERE (q.org_id,q.project_id,q.id)=(r.org_id,r.project_id,r.quote_version_id);
    WHEN 'correction' THEN SELECT terms_hash,state INTO actual_hash,actual_state FROM public.correction_authorizations WHERE (org_id,project_id,id)=(r.org_id,r.project_id,r.correction_id);
  END CASE;
  IF actual_hash IS DISTINCT FROM NEW.target_hash OR actual_state IS NULL OR actual_state NOT IN ('pending','published')
      OR (r.kind='quote' AND NEW.outcome='request_changes') OR NEW.designation<>designation_required THEN
    RAISE EXCEPTION 'Decision target or designation mismatch' USING ERRCODE='23514';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.approver_grants g JOIN public.project_client_access a ON (a.org_id,a.project_id,a.id)=(g.org_id,g.project_id,g.access_id)
      JOIN public.client_contacts c ON (c.org_id,c.client_id,c.id)=(a.org_id,a.client_id,a.contact_id)
    WHERE (g.org_id,g.project_id,g.id)=(NEW.org_id,NEW.project_id,NEW.authority_grant_id) AND g.user_id=NEW.actor_user_id
      AND g.designation=designation_required AND g.effective_at<=clock_timestamp() AND g.revoked_at IS NULL
      AND a.role='approver' AND a.accepted_by=NEW.actor_user_id AND a.accepted_at IS NOT NULL AND a.revoked_at IS NULL
      AND c.status='active' AND c.user_id=NEW.actor_user_id
  ) OR EXISTS (SELECT 1 FROM public.memberships WHERE org_id=NEW.org_id AND user_id=NEW.actor_user_id AND status='enabled') THEN
    RAISE EXCEPTION 'Decision lacks current authority' USING ERRCODE='23514';
  END IF;
  NEW.decided_at := clock_timestamp();
  RETURN NEW;
END $$;
CREATE TRIGGER decision_guard BEFORE INSERT ON decisions FOR EACH ROW EXECUTE FUNCTION ordyn_private.guard_decision();

-- Publication locks serialize overlapping pending amendments and contract sums.
CREATE FUNCTION ordyn_private.guard_quote_publication() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE sums record;
BEGIN
  PERFORM ordyn_private.lock_project(NEW.org_id,NEW.project_id);
  IF NEW.status<>'pending' OR (TG_OP='UPDATE' AND OLD.status='pending') THEN RETURN NEW; END IF;
  SELECT coalesce(sum(net),0) AS net,coalesce(sum(tax),0) AS tax,coalesce(sum(gross),0) AS gross INTO sums
    FROM public.quote_lines WHERE (org_id,project_id,quote_version_id)=(NEW.org_id,NEW.project_id,NEW.id);
  IF (sums.net,sums.tax,sums.gross) IS DISTINCT FROM (NEW.net_delta,NEW.tax_delta,NEW.gross_delta) THEN
    RAISE EXCEPTION 'Quote line totals do not match' USING ERRCODE='23514';
  END IF;
  IF NEW.expires_at<=clock_timestamp() THEN RAISE EXCEPTION 'Quote has expired' USING ERRCODE='23514'; END IF;
  IF EXISTS(
    SELECT 1 FROM public.quote_amendments a
    JOIN public.quote_amendments b ON (a.org_id,a.project_id,a.target_kind)=(b.org_id,b.project_id,b.target_kind)
      AND a.deliverable_id IS NOT DISTINCT FROM b.deliverable_id
      AND (a.field_group=b.field_group OR a.operation IN ('add','remove') OR b.operation IN ('add','remove'))
    JOIN public.quote_versions q ON (q.org_id,q.project_id,q.id)=(b.org_id,b.project_id,b.quote_version_id)
    WHERE (a.org_id,a.project_id,a.quote_version_id)=(NEW.org_id,NEW.project_id,NEW.id)
      AND q.id<>NEW.id AND q.status='pending' AND q.expires_at>clock_timestamp()
  ) OR EXISTS(
    SELECT 1 FROM public.quote_amendments a JOIN public.quote_dependencies d
      ON (a.org_id,a.project_id,a.target_kind)=(d.org_id,d.project_id,d.target_kind)
      AND a.deliverable_id IS NOT DISTINCT FROM d.deliverable_id
      AND (a.field_group=d.field_group OR a.operation IN ('add','remove'))
    JOIN public.quote_versions qa ON (qa.org_id,qa.project_id,qa.id)=(a.org_id,a.project_id,a.quote_version_id)
    JOIN public.quote_versions qd ON (qd.org_id,qd.project_id,qd.id)=(d.org_id,d.project_id,d.quote_version_id)
    WHERE a.org_id=NEW.org_id AND a.project_id=NEW.project_id AND qa.id<>qd.id
      AND ((qa.id=NEW.id AND qd.status='pending' AND qd.expires_at>clock_timestamp())
        OR (qd.id=NEW.id AND qa.status='pending' AND qa.expires_at>clock_timestamp()))
  ) THEN RAISE EXCEPTION 'Conflicting pending quote amendment' USING ERRCODE='23514'; END IF;
  IF EXISTS (SELECT 1 FROM public.quote_requests a JOIN public.quote_requests b
      ON (a.org_id,a.project_id,a.request_id)=(b.org_id,b.project_id,b.request_id)
      JOIN public.quote_versions q ON (q.org_id,q.project_id,q.id)=(b.org_id,b.project_id,b.quote_version_id)
      WHERE (a.org_id,a.project_id,a.quote_version_id)=(NEW.org_id,NEW.project_id,NEW.id)
        AND a.disposition='included' AND b.disposition='included' AND q.status='approved') THEN
    RAISE EXCEPTION 'Request has already been approved' USING ERRCODE='23514';
  END IF;
  IF EXISTS(SELECT 1 FROM public.quote_requests WHERE (org_id,project_id,quote_version_id)=(NEW.org_id,NEW.project_id,NEW.id)
     AND disposition='included' AND NOT live_reservation) THEN
    RAISE EXCEPTION 'Included request needs a reservation' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER quote_publication BEFORE INSERT OR UPDATE ON quote_versions FOR EACH ROW EXECUTE FUNCTION ordyn_private.guard_quote_publication();

CREATE FUNCTION ordyn_private.guard_commitment() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE base_net numeric; reductions numeric; scope_row public.scope_versions%ROWTYPE; line public.quote_lines%ROWTYPE;
BEGIN
  PERFORM ordyn_private.lock_project(NEW.org_id,NEW.project_id);
  SELECT * INTO STRICT scope_row FROM public.scope_versions WHERE (org_id,project_id,id)=(NEW.org_id,NEW.project_id,NEW.scope_version_id);
  IF scope_row.status<>'approved' OR scope_row.decision_id IS DISTINCT FROM NEW.decision_id THEN
    RAISE EXCEPTION 'Commitment needs accepted scope evidence' USING ERRCODE='23514';
  END IF;
  IF NEW.kind='baseline' AND (scope_row.effective_no<>1 OR NEW.signed_net<>scope_row.total_net OR scope_row.applied_from_quote_id IS NOT NULL) THEN
    RAISE EXCEPTION 'Baseline must equal the first approved scope' USING ERRCODE='23514';
  END IF;
  IF NEW.kind='change' THEN
    IF scope_row.applied_from_quote_id IS NULL THEN RAISE EXCEPTION 'Change needs applied quote' USING ERRCODE='23514'; END IF;
    IF NEW.quote_line_id IS NOT NULL THEN
      SELECT * INTO STRICT line FROM public.quote_lines WHERE (org_id,project_id,id)=(NEW.org_id,NEW.project_id,NEW.quote_line_id);
      IF line.quote_version_id<>scope_row.applied_from_quote_id OR line.net<>NEW.signed_net OR line.reduces_commitment_id IS DISTINCT FROM NEW.reduces_commitment_id THEN
        RAISE EXCEPTION 'Commitment does not match its signed quote line' USING ERRCODE='23514';
      END IF;
    ELSIF EXISTS(SELECT 1 FROM public.quote_lines WHERE (org_id,project_id,quote_version_id)=(NEW.org_id,NEW.project_id,scope_row.applied_from_quote_id)) THEN
      RAISE EXCEPTION 'Priced quote requires line commitments' USING ERRCODE='23514';
    END IF;
  END IF;
  IF NEW.signed_net<0 THEN
    SELECT signed_net INTO base_net FROM public.commitments WHERE (org_id,project_id,id)=(NEW.org_id,NEW.project_id,NEW.reduces_commitment_id);
    SELECT coalesce(sum(signed_net),0) INTO reductions FROM public.commitments WHERE (org_id,project_id,reduces_commitment_id)=(NEW.org_id,NEW.project_id,NEW.reduces_commitment_id);
    IF base_net IS NULL OR base_net<=0 OR base_net+reductions+NEW.signed_net<0 THEN
      RAISE EXCEPTION 'Reduction exceeds approved bucket' USING ERRCODE='23514';
    END IF;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER commitment_guard BEFORE INSERT ON commitments FOR EACH ROW EXECUTE FUNCTION ordyn_private.guard_commitment();

-- Deferred check observes the complete scope/decision/ledger transaction.
CREATE FUNCTION ordyn_private.reconcile_scope() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE p_org uuid; p_id uuid; project public.projects%ROWTYPE; effective public.scope_versions%ROWTYPE; ledger numeric;
BEGIN
  p_org := NEW.org_id; p_id := CASE WHEN TG_TABLE_NAME='projects' THEN NEW.id ELSE (to_jsonb(NEW)->>'project_id')::uuid END;
  SELECT * INTO STRICT project FROM public.projects WHERE (org_id,id)=(p_org,p_id);
  SELECT coalesce(sum(signed_net),0) INTO ledger FROM public.commitments WHERE (org_id,project_id)=(p_org,p_id);
  IF project.effective_scope_id IS NULL THEN
    IF ledger<>0 OR EXISTS(SELECT 1 FROM public.commitments WHERE (org_id,project_id)=(p_org,p_id))
      OR EXISTS(SELECT 1 FROM public.scope_versions WHERE (org_id,project_id)=(p_org,p_id) AND status='approved') THEN
      RAISE EXCEPTION 'Approved terms require an effective scope' USING ERRCODE='23514'; END IF;
  ELSE
    SELECT * INTO STRICT effective FROM public.scope_versions WHERE (org_id,project_id,id)=(p_org,p_id,project.effective_scope_id);
    IF effective.status<>'approved' OR effective.total_net<>ledger OR project.currency_locked_at IS NULL OR
      effective.effective_no<>(SELECT max(effective_no) FROM public.scope_versions WHERE (org_id,project_id)=(p_org,p_id)) THEN
      RAISE EXCEPTION 'Effective scope and commitment ledger do not reconcile' USING ERRCODE='23514';
    END IF;
    IF EXISTS (SELECT 1 FROM public.scope_versions s LEFT JOIN public.decisions d ON (d.org_id,d.project_id,d.id)=(s.org_id,s.project_id,s.decision_id)
      LEFT JOIN public.review_requests r ON (r.org_id,r.project_id,r.id)=(d.org_id,d.project_id,d.review_id)
      WHERE (s.org_id,s.project_id)=(p_org,p_id) AND s.status='approved' AND
        (d.outcome IS DISTINCT FROM 'approve' OR r.state IS DISTINCT FROM 'decided'
          OR (s.applied_from_quote_id IS NULL AND r.scope_version_id IS DISTINCT FROM s.id)
          OR (s.applied_from_quote_id IS NOT NULL AND r.quote_version_id IS DISTINCT FROM s.applied_from_quote_id))) THEN
      RAISE EXCEPTION 'Approved scope decision lineage mismatch' USING ERRCODE='23514';
    END IF;
  END IF;
  RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER reconcile_scope_project AFTER INSERT OR UPDATE ON projects DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION ordyn_private.reconcile_scope();
CREATE CONSTRAINT TRIGGER reconcile_scope_snapshot AFTER INSERT OR UPDATE ON scope_versions DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION ordyn_private.reconcile_scope();
CREATE CONSTRAINT TRIGGER reconcile_scope_ledger AFTER INSERT ON commitments DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION ordyn_private.reconcile_scope();

CREATE FUNCTION ordyn_private.reconcile_decision() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE r public.review_requests%ROWTYPE;
BEGIN
  SELECT * INTO STRICT r FROM public.review_requests WHERE (org_id,project_id,id)=(NEW.org_id,NEW.project_id,NEW.review_id);
  IF r.state<>'decided' THEN RAISE EXCEPTION 'Decision must close review atomically' USING ERRCODE='23514'; END IF;
  IF NEW.outcome='approve' AND r.kind='quote' AND NOT EXISTS(
    SELECT 1 FROM public.quote_versions q JOIN public.scope_versions s ON (s.org_id,s.project_id,s.applied_from_quote_id)=(q.org_id,q.project_id,q.id)
    WHERE (q.org_id,q.project_id,q.id)=(r.org_id,r.project_id,r.quote_version_id) AND q.status='approved' AND q.decision_id=NEW.id
      AND s.status='approved' AND s.decision_id=NEW.id AND
      q.net_delta=(SELECT coalesce(sum(c.signed_net),0) FROM public.commitments c WHERE (c.org_id,c.project_id,c.decision_id)=(NEW.org_id,NEW.project_id,NEW.id))
      AND NOT EXISTS(SELECT 1 FROM public.quote_requests qr WHERE (qr.org_id,qr.project_id,qr.quote_version_id)=(q.org_id,q.project_id,q.id) AND qr.live_reservation)
      AND NOT EXISTS(SELECT 1 FROM public.quote_lines l WHERE (l.org_id,l.project_id,l.quote_version_id)=(q.org_id,q.project_id,q.id)
        AND NOT EXISTS(SELECT 1 FROM public.commitments c WHERE (c.org_id,c.project_id,c.quote_line_id,c.decision_id)=(l.org_id,l.project_id,l.id,NEW.id)))
  ) THEN RAISE EXCEPTION 'Quote acceptance did not apply atomically' USING ERRCODE='23514'; END IF;
  IF NEW.outcome='approve' AND r.kind='scope' AND NOT EXISTS(
    SELECT 1 FROM public.scope_versions WHERE (org_id,project_id,id)=(r.org_id,r.project_id,r.scope_version_id)
      AND status='approved' AND decision_id=NEW.id
  ) THEN RAISE EXCEPTION 'Scope acceptance did not apply atomically' USING ERRCODE='23514'; END IF;
  RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER reconcile_decision_target AFTER INSERT ON decisions DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION ordyn_private.reconcile_decision();

CREATE FUNCTION ordyn_private.guard_financial_event() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE original public.financial_events%ROWTYPE;
BEGIN
  PERFORM ordyn_private.lock_project(NEW.org_id,NEW.project_id);
  IF NEW.related_event_id IS NOT NULL THEN
    SELECT * INTO STRICT original FROM public.financial_events WHERE (org_id,project_id,id)=(NEW.org_id,NEW.project_id,NEW.related_event_id);
    IF (NEW.kind='credit' AND original.kind<>'invoice') OR (NEW.kind IN ('refund','receipt_apply') AND original.kind<>'receipt') OR
      (NEW.kind='reversal' AND (original.kind='reversal' OR (NEW.net,NEW.tax,NEW.gross) IS DISTINCT FROM (-original.net,-original.tax,-original.gross))) THEN
      RAISE EXCEPTION 'Invalid financial event lineage or reversal' USING ERRCODE='23514';
    END IF;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER financial_event_guard BEFORE INSERT ON financial_events FOR EACH ROW EXECUTE FUNCTION ordyn_private.guard_financial_event();

CREATE FUNCTION ordyn_private.guard_invoice_allocation() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE event public.financial_events%ROWTYPE; source public.invoice_allocations%ROWTYPE; bucket numeric; used numeric; total_available numeric;
        balance record;
BEGIN
  PERFORM ordyn_private.lock_project(NEW.org_id,NEW.project_id);
  SELECT * INTO STRICT event FROM public.financial_events WHERE (org_id,project_id,id)=(NEW.org_id,NEW.project_id,NEW.event_id);
  SELECT signed_net INTO bucket FROM public.commitments WHERE (org_id,project_id,id)=(NEW.org_id,NEW.project_id,NEW.commitment_id);
  IF bucket IS NULL OR bucket<=0 THEN RAISE EXCEPTION 'Allocation needs positive commitment' USING ERRCODE='23514'; END IF;
  IF event.kind='invoice' THEN
    IF NEW.original_allocation_id IS NOT NULL OR NEW.signed_net<0 OR NEW.signed_tax<0 THEN RAISE EXCEPTION 'Invalid invoice allocation' USING ERRCODE='23514'; END IF;
    SELECT bucket+coalesce(sum(signed_net),0) INTO bucket FROM public.commitments WHERE (org_id,project_id,reduces_commitment_id)=(NEW.org_id,NEW.project_id,NEW.commitment_id);
    SELECT coalesce(sum(signed_net),0) INTO used FROM public.invoice_allocations WHERE (org_id,project_id,commitment_id)=(NEW.org_id,NEW.project_id,NEW.commitment_id);
    SELECT coalesce((SELECT sum(signed_net) FROM public.commitments WHERE (org_id,project_id)=(NEW.org_id,NEW.project_id)),0)
      -coalesce((SELECT sum(signed_net) FROM public.invoice_allocations WHERE (org_id,project_id)=(NEW.org_id,NEW.project_id)),0) INTO total_available;
    IF NEW.signed_net>bucket-used OR NEW.signed_net>total_available THEN RAISE EXCEPTION 'Unapproved invoice allocation' USING ERRCODE='23514'; END IF;
  ELSIF event.kind IN ('credit','reversal') THEN
    SELECT * INTO STRICT source FROM public.invoice_allocations WHERE (org_id,project_id,id)=(NEW.org_id,NEW.project_id,NEW.original_allocation_id);
    IF source.event_id<>event.related_event_id OR source.commitment_id<>NEW.commitment_id OR
      (event.kind='credit' AND (NEW.signed_net>0 OR NEW.signed_tax>0)) OR
      (event.kind='reversal' AND (NEW.signed_net,NEW.signed_tax,NEW.signed_gross) IS DISTINCT FROM (-source.signed_net,-source.signed_tax,-source.signed_gross)) THEN
      RAISE EXCEPTION 'Invoice correction source mismatch' USING ERRCODE='23514';
    END IF;
    SELECT source.signed_net+coalesce(sum(signed_net),0)+NEW.signed_net AS net,
           source.signed_tax+coalesce(sum(signed_tax),0)+NEW.signed_tax AS tax
      INTO balance FROM public.invoice_allocations WHERE (org_id,project_id,original_allocation_id)=(NEW.org_id,NEW.project_id,source.id);
    IF (source.signed_net>=0 AND balance.net<0) OR (source.signed_net<=0 AND balance.net>0) OR
       (source.signed_tax>=0 AND balance.tax<0) OR (source.signed_tax<=0 AND balance.tax>0) THEN
      RAISE EXCEPTION 'Invoice correction exceeds original components' USING ERRCODE='23514';
    END IF;
  ELSE RAISE EXCEPTION 'Event cannot fund an invoice allocation' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER invoice_allocation_guard BEFORE INSERT ON invoice_allocations FOR EACH ROW EXECUTE FUNCTION ordyn_private.guard_invoice_allocation();

CREATE FUNCTION ordyn_private.guard_receipt_allocation() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE event public.financial_events%ROWTYPE; source public.receipt_allocations%ROWTYPE; balance record; invoice_balance numeric; already_applied numeric;
BEGIN
  PERFORM ordyn_private.lock_project(NEW.org_id,NEW.project_id);
  SELECT * INTO STRICT event FROM public.financial_events WHERE (org_id,project_id,id)=(NEW.org_id,NEW.project_id,NEW.event_id);
  IF NOT EXISTS(SELECT 1 FROM public.financial_events WHERE (org_id,project_id,id)=(NEW.org_id,NEW.project_id,NEW.receipt_event_id) AND kind='receipt')
    OR NOT EXISTS(SELECT 1 FROM public.financial_events WHERE (org_id,project_id,id)=(NEW.org_id,NEW.project_id,NEW.invoice_event_id) AND kind='invoice') THEN
    RAISE EXCEPTION 'Allocation requires original receipt and invoice' USING ERRCODE='23514';
  END IF;
  IF event.kind IN ('receipt','receipt_apply') THEN
    IF NEW.receipt_event_id<>(CASE WHEN event.kind='receipt' THEN event.id ELSE event.related_event_id END)
      OR NEW.signed_gross<=0 OR NEW.original_allocation_id IS NOT NULL THEN RAISE EXCEPTION 'Invalid receipt allocation' USING ERRCODE='23514'; END IF;
    SELECT coalesce(sum(gross),0) INTO invoice_balance FROM public.financial_events f
      WHERE (f.org_id,f.project_id)=(NEW.org_id,NEW.project_id) AND
       (f.id=NEW.invoice_event_id OR (f.kind IN ('credit','reversal') AND f.related_event_id=NEW.invoice_event_id)
        OR (f.kind='reversal' AND f.related_event_id IN (SELECT id FROM public.financial_events WHERE (org_id,project_id,related_event_id)=(NEW.org_id,NEW.project_id,NEW.invoice_event_id) AND kind='credit')));
    SELECT coalesce(sum(signed_gross),0) INTO already_applied FROM public.receipt_allocations WHERE (org_id,project_id,invoice_event_id)=(NEW.org_id,NEW.project_id,NEW.invoice_event_id);
    IF NEW.signed_gross+already_applied>invoice_balance AND NOT event.overpayment_acknowledged THEN
      RAISE EXCEPTION 'Overpayment requires acknowledgement' USING ERRCODE='23514';
    END IF;
  ELSIF event.kind IN ('refund','reversal') THEN
    SELECT * INTO STRICT source FROM public.receipt_allocations WHERE (org_id,project_id,id)=(NEW.org_id,NEW.project_id,NEW.original_allocation_id);
    IF (source.receipt_event_id,source.invoice_event_id) IS DISTINCT FROM (NEW.receipt_event_id,NEW.invoice_event_id)
      OR (event.kind='refund' AND (NEW.receipt_event_id<>event.related_event_id OR NEW.signed_gross>=0))
      OR (event.kind='reversal' AND (source.event_id<>event.related_event_id OR
        (NEW.signed_gross,NEW.signed_net,NEW.signed_tax) IS DISTINCT FROM (-source.signed_gross,-source.signed_net,-source.signed_tax))) THEN
      RAISE EXCEPTION 'Receipt correction source mismatch' USING ERRCODE='23514';
    END IF;
    SELECT source.signed_gross+coalesce(sum(signed_gross),0)+NEW.signed_gross AS gross,
      source.signed_net+coalesce(sum(signed_net),0)+NEW.signed_net AS net,
      source.signed_tax+coalesce(sum(signed_tax),0)+NEW.signed_tax AS tax INTO balance
      FROM public.receipt_allocations WHERE (org_id,project_id,original_allocation_id)=(NEW.org_id,NEW.project_id,source.id);
    IF (source.signed_gross>0 AND balance.gross<0) OR (source.signed_gross<0 AND balance.gross>0)
      OR (source.signed_net>=0 AND balance.net<0) OR (source.signed_net<=0 AND balance.net>0)
      OR (source.signed_tax>=0 AND balance.tax<0) OR (source.signed_tax<=0 AND balance.tax>0) THEN
      RAISE EXCEPTION 'Receipt correction exceeds original components' USING ERRCODE='23514';
    END IF;
  ELSE RAISE EXCEPTION 'Event cannot allocate receipts' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER receipt_allocation_guard BEFORE INSERT ON receipt_allocations FOR EACH ROW EXECUTE FUNCTION ordyn_private.guard_receipt_allocation();

CREATE FUNCTION ordyn_private.reconcile_financial() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE v_event_id uuid; event public.financial_events%ROWTYPE; origin public.financial_events%ROWTYPE; allocation record; balance record;
        original_kind text; receipt_id uuid;
BEGIN
  v_event_id := CASE WHEN TG_TABLE_NAME='financial_events' THEN NEW.id ELSE (to_jsonb(NEW)->>'event_id')::uuid END;
  SELECT * INTO STRICT event FROM public.financial_events WHERE (org_id,project_id,id)=(NEW.org_id,NEW.project_id,v_event_id);
  IF event.kind='reversal' THEN
    SELECT * INTO STRICT origin FROM public.financial_events WHERE (org_id,project_id,id)=(event.org_id,event.project_id,event.related_event_id);
    original_kind := origin.kind;
  END IF;
  IF event.kind IN ('invoice','credit') OR original_kind IN ('invoice','credit') THEN
    SELECT coalesce(sum(signed_net),0) AS net,coalesce(sum(signed_tax),0) AS tax,coalesce(sum(signed_gross),0) AS gross INTO allocation
      FROM public.invoice_allocations WHERE (org_id,project_id,event_id)=(event.org_id,event.project_id,event.id);
    IF (allocation.net,allocation.tax,allocation.gross) IS DISTINCT FROM (event.net,event.tax,event.gross) THEN
      RAISE EXCEPTION 'Invoice allocations do not reconcile' USING ERRCODE='23514';
    END IF;
    IF event.kind='reversal' AND EXISTS(
      SELECT 1 FROM public.invoice_allocations src WHERE (src.org_id,src.project_id,src.event_id)=(event.org_id,event.project_id,origin.id)
      AND NOT EXISTS(SELECT 1 FROM public.invoice_allocations rev WHERE (rev.org_id,rev.project_id,rev.event_id,rev.original_allocation_id)=(event.org_id,event.project_id,event.id,src.id))
    ) THEN RAISE EXCEPTION 'Reversal must mirror all invoice allocations' USING ERRCODE='23514'; END IF;
    -- A reversal of an invoice with uncorrected dependent receipts is invalid.
    IF event.kind='reversal' AND original_kind='invoice' AND
      (SELECT coalesce(sum(signed_gross),0) FROM public.receipt_allocations WHERE (org_id,project_id,invoice_event_id)=(event.org_id,event.project_id,origin.id))<>0 THEN
      RAISE EXCEPTION 'Settle dependent receipt allocations before invoice reversal' USING ERRCODE='23514';
    END IF;
  ELSE
    SELECT coalesce(sum(signed_gross),0) AS gross INTO allocation FROM public.receipt_allocations WHERE (org_id,project_id,event_id)=(event.org_id,event.project_id,event.id);
    IF (event.kind='receipt_apply' AND allocation.gross<>event.gross)
      OR (event.kind='receipt' AND (allocation.gross<0 OR allocation.gross>event.gross))
      OR (event.kind='refund' AND (allocation.gross>0 OR allocation.gross<event.gross)) THEN
      RAISE EXCEPTION 'Receipt allocations do not reconcile' USING ERRCODE='23514';
    END IF;
    IF event.kind='reversal' AND EXISTS(
      SELECT 1 FROM public.receipt_allocations src WHERE (src.org_id,src.project_id,src.event_id)=(event.org_id,event.project_id,origin.id)
      AND NOT EXISTS(SELECT 1 FROM public.receipt_allocations rev WHERE (rev.org_id,rev.project_id,rev.event_id,rev.original_allocation_id)=(event.org_id,event.project_id,event.id,src.id))
    ) THEN RAISE EXCEPTION 'Reversal must mirror all receipt allocations' USING ERRCODE='23514'; END IF;
    receipt_id := CASE WHEN event.kind='receipt' THEN event.id WHEN event.kind<>'reversal' THEN event.related_event_id
      WHEN original_kind='receipt' THEN origin.id ELSE origin.related_event_id END;
    SELECT coalesce(sum(f.gross),0) AS cash INTO balance FROM public.financial_events f
      WHERE (f.org_id,f.project_id)=(event.org_id,event.project_id) AND
      (f.id=receipt_id OR (f.kind='refund' AND f.related_event_id=receipt_id) OR
       (f.kind='reversal' AND (f.related_event_id=receipt_id OR f.related_event_id IN
          (SELECT id FROM public.financial_events WHERE (org_id,project_id,related_event_id)=(event.org_id,event.project_id,receipt_id) AND kind='refund'))));
    SELECT coalesce(sum(signed_gross),0) AS gross INTO allocation FROM public.receipt_allocations WHERE (org_id,project_id,receipt_event_id)=(event.org_id,event.project_id,receipt_id);
    IF balance.cash<0 OR allocation.gross<0 OR allocation.gross>balance.cash THEN
      RAISE EXCEPTION 'Receipt allocation exceeds actual cash' USING ERRCODE='23514';
    END IF;
  END IF;
  RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER reconcile_event AFTER INSERT ON financial_events DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION ordyn_private.reconcile_financial();
CREATE CONSTRAINT TRIGGER reconcile_invoice AFTER INSERT ON invoice_allocations DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION ordyn_private.reconcile_financial();
CREATE CONSTRAINT TRIGGER reconcile_receipt AFTER INSERT ON receipt_allocations DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION ordyn_private.reconcile_financial();

CREATE FUNCTION ordyn_private.guard_revision_event() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE limit_value integer; unlimited boolean; used numeric; classification_delta integer;
BEGIN
  PERFORM ordyn_private.lock_project(NEW.org_id,NEW.project_id);
  IF NEW.kind='confirmation' THEN
    SELECT CASE WHEN EXISTS(SELECT 1 FROM public.revision_items WHERE (org_id,project_id,round_id)=(NEW.org_id,NEW.project_id,NEW.round_id) AND classification='included') THEN 1 ELSE 0 END INTO classification_delta;
    IF NEW.consumed_delta<>classification_delta OR NOT EXISTS(
      SELECT 1 FROM public.revision_rounds WHERE (org_id,project_id,id)=(NEW.org_id,NEW.project_id,NEW.round_id) AND state='confirmed') THEN
      RAISE EXCEPTION 'Revision confirmation must match classifications' USING ERRCODE='23514';
    END IF;
  ELSE
    IF NOT EXISTS(SELECT 1 FROM public.revision_events WHERE (org_id,project_id,id,round_id,deliverable_id)=(NEW.org_id,NEW.project_id,NEW.reverses_event_id,NEW.round_id,NEW.deliverable_id) AND kind='confirmation' AND consumed_delta=1) THEN
      RAISE EXCEPTION 'Reversal needs consumed round' USING ERRCODE='23514';
    END IF;
  END IF;
  SELECT sd.revision_limit,sd.revision_unlimited INTO limit_value,unlimited FROM public.projects p JOIN public.scope_deliverables sd
    ON (sd.org_id,sd.project_id,sd.scope_version_id)=(p.org_id,p.id,p.effective_scope_id)
    WHERE (p.org_id,p.id,sd.deliverable_id)=(NEW.org_id,NEW.project_id,NEW.deliverable_id) AND sd.included;
  SELECT coalesce(sum(consumed_delta),0) INTO used FROM public.revision_events WHERE (org_id,project_id,deliverable_id)=(NEW.org_id,NEW.project_id,NEW.deliverable_id);
  IF unlimited IS NULL OR used+NEW.consumed_delta<0 OR (NOT unlimited AND used+NEW.consumed_delta>limit_value) THEN
    RAISE EXCEPTION 'Revision allowance exceeded' USING ERRCODE='23514';
  END IF;
  UPDATE public.projects SET allowance_epoch=allowance_epoch+1 WHERE (org_id,id)=(NEW.org_id,NEW.project_id);
  RETURN NEW;
END $$;
CREATE TRIGGER revision_event_guard BEFORE INSERT ON revision_events FOR EACH ROW EXECUTE FUNCTION ordyn_private.guard_revision_event();
CREATE FUNCTION ordyn_private.guard_revision_item() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE item record; current_round public.revision_rounds%ROWTYPE;
BEGIN
  IF TG_OP='DELETE' THEN item:=OLD; ELSE item:=NEW; END IF;
  PERFORM ordyn_private.lock_project(item.org_id,item.project_id);
  SELECT * INTO STRICT current_round FROM public.revision_rounds WHERE (org_id,project_id,id)=(item.org_id,item.project_id,item.round_id);
  IF current_round.state<>'draft' THEN RAISE EXCEPTION 'Confirmed classification is immutable' USING ERRCODE='55000'; END IF;
  IF TG_OP='DELETE' THEN RETURN OLD; END IF;
  IF TG_OP='UPDATE' AND (NEW.org_id,NEW.project_id,NEW.round_id,NEW.feedback_id) IS DISTINCT FROM (OLD.org_id,OLD.project_id,OLD.round_id,OLD.feedback_id) THEN
    RAISE EXCEPTION 'Revision item cannot move' USING ERRCODE='55000';
  END IF;
  IF NOT EXISTS(SELECT 1 FROM public.feedback f JOIN public.review_requests r ON (r.org_id,r.project_id,r.id)=(f.org_id,f.project_id,f.review_id)
    WHERE (f.org_id,f.project_id,f.id)=(item.org_id,item.project_id,item.feedback_id) AND r.submission_id=current_round.submission_id)
     OR EXISTS(SELECT 1 FROM public.revision_items ri JOIN public.revision_rounds rr ON (rr.org_id,rr.project_id,rr.id)=(ri.org_id,ri.project_id,ri.round_id)
      WHERE (ri.org_id,ri.project_id,ri.feedback_id)=(item.org_id,item.project_id,item.feedback_id) AND ri.round_id<>item.round_id AND rr.state<>'reversed') THEN
    RAISE EXCEPTION 'Feedback does not belong to the round or is already assigned' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER revision_item_guard BEFORE INSERT OR UPDATE OR DELETE ON revision_items FOR EACH ROW EXECUTE FUNCTION ordyn_private.guard_revision_item();

CREATE FUNCTION ordyn_private.guard_attachment_reference() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
BEGIN
  IF TG_TABLE_NAME='submissions' AND NEW.state='published' AND EXISTS(
    SELECT 1 FROM public.submission_assets a LEFT JOIN public.attachments f ON (f.org_id,f.project_id,f.id)=(a.org_id,a.project_id,a.attachment_id)
      WHERE (a.org_id,a.project_id,a.submission_id)=(NEW.org_id,NEW.project_id,NEW.id) AND a.attachment_id IS NOT NULL
      AND (f.state IS DISTINCT FROM 'clean' OR a.observed_digest IS DISTINCT FROM f.sha256 OR f.visibility<>'shared')
  ) THEN RAISE EXCEPTION 'Submission contains unverified or private asset' USING ERRCODE='23514'; END IF;
  IF TG_TABLE_NAME='attachments' AND TG_OP='UPDATE' AND OLD.state='clean' AND
    EXISTS(SELECT 1 FROM public.submission_assets a JOIN public.submissions s ON (s.org_id,s.project_id,s.id)=(a.org_id,a.project_id,a.submission_id)
      WHERE a.org_id=OLD.org_id AND a.attachment_id=OLD.id AND s.published_at IS NOT NULL)
    AND (NEW.state,NEW.object_key,NEW.sha256,NEW.verified_bytes,NEW.visibility) IS DISTINCT FROM (OLD.state,OLD.object_key,OLD.sha256,OLD.verified_bytes,OLD.visibility) THEN
    RAISE EXCEPTION 'Published asset cannot change' USING ERRCODE='55000';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER submission_scan_guard BEFORE INSERT OR UPDATE ON submissions FOR EACH ROW EXECUTE FUNCTION ordyn_private.guard_attachment_reference();
CREATE TRIGGER published_attachment_guard BEFORE UPDATE ON attachments FOR EACH ROW EXECUTE FUNCTION ordyn_private.guard_attachment_reference();

CREATE FUNCTION ordyn_private.guard_job_attempt() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
BEGIN
  IF NOT EXISTS(SELECT 1 FROM public.jobs WHERE id=NEW.job_id AND org_id IS NOT DISTINCT FROM NEW.org_id AND project_id IS NOT DISTINCT FROM NEW.project_id) THEN
    RAISE EXCEPTION 'Job attempt scope mismatch' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER job_attempt_scope BEFORE INSERT OR UPDATE ON job_attempts FOR EACH ROW EXECUTE FUNCTION ordyn_private.guard_job_attempt();

CREATE FUNCTION ordyn_private.guard_plan_price() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
BEGIN
  PERFORM 1 FROM public.plan_versions WHERE id=NEW.plan_version_id FOR UPDATE;
  IF EXISTS(SELECT 1 FROM public.plan_prices p WHERE p.plan_version_id=NEW.plan_version_id AND p.region=NEW.region AND p.id<>NEW.id
    AND tstzrange(p.effective_from,p.effective_until,'[)') && tstzrange(NEW.effective_from,NEW.effective_until,'[)')) THEN
    RAISE EXCEPTION 'Overlapping plan prices' USING ERRCODE='23514';
  END IF;
  IF TG_OP='UPDATE' AND EXISTS(SELECT 1 FROM public.subscription_terms WHERE price_id=OLD.id)
    AND (to_jsonb(NEW)-'effective_until') IS DISTINCT FROM (to_jsonb(OLD)-'effective_until') THEN
    RAISE EXCEPTION 'Used price is immutable' USING ERRCODE='55000';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER price_guard BEFORE INSERT OR UPDATE ON plan_prices FOR EACH ROW EXECUTE FUNCTION ordyn_private.guard_plan_price();
CREATE FUNCTION ordyn_private.guard_trial_term() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
BEGIN
  IF NEW.mode='trial' AND NOT EXISTS(SELECT 1 FROM public.plan_versions WHERE id=NEW.plan_version_id AND plan_code='growth') THEN
    RAISE EXCEPTION 'Trial requires Growth plan' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER trial_term_guard BEFORE INSERT ON subscription_terms FOR EACH ROW EXECUTE FUNCTION ordyn_private.guard_trial_term();
