-- Harden nullable states and protected evidence independently of service logic.
ALTER TABLE usage_counters ADD CHECK(metric<>'ai_successes' OR (period_start IS NOT NULL AND period_end IS NOT NULL));
ALTER TABLE jobs ADD CHECK((lease_until IS NULL)=(lease_token IS NULL));
ALTER TABLE scope_versions ADD CHECK(status<>'draft' OR published_at IS NULL);
ALTER TABLE quote_versions ADD CHECK(status<>'draft' OR published_at IS NULL);
ALTER TABLE submissions ADD CHECK(state<>'draft' OR published_at IS NULL);
ALTER TABLE correction_authorizations ADD CHECK(state<>'draft' OR published_at IS NULL);
ALTER TABLE auth_two_factor ADD CHECK(failed_verification_count>=0);
ALTER TABLE session_assurance ADD CHECK(mfa_verified_at>=authenticated_at);
ALTER TABLE retention_cases ADD CHECK(kind<>'termination' OR (export_until IS NOT NULL AND delete_due_at IS NOT NULL));

CREATE FUNCTION ordyn_private.guard_plan_version() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
BEGIN
  IF EXISTS(SELECT 1 FROM public.subscription_terms WHERE plan_version_id=OLD.id)
    AND (to_jsonb(NEW)-'retired_at') IS DISTINCT FROM (to_jsonb(OLD)-'retired_at') THEN
    RAISE EXCEPTION 'Used plan version is immutable' USING ERRCODE='55000';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER used_plan_immutable BEFORE UPDATE ON plan_versions FOR EACH ROW EXECUTE FUNCTION ordyn_private.guard_plan_version();

CREATE FUNCTION ordyn_private.guard_org_owner() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
BEGIN
  IF EXISTS(SELECT 1 FROM public.organizations WHERE id=NEW.id AND status IN ('active','onboarding'))
    AND NOT EXISTS(SELECT 1 FROM public.memberships WHERE org_id=NEW.id AND role='owner' AND status='enabled') THEN
    RAISE EXCEPTION 'Organization must retain an enabled owner' USING ERRCODE='23514';
  END IF;
  RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER org_owner_required AFTER INSERT OR UPDATE ON organizations DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION ordyn_private.guard_org_owner();
CREATE FUNCTION ordyn_private.lock_membership_org() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
BEGIN
  IF TG_OP='UPDATE' AND (NEW.org_id,NEW.id,NEW.user_id) IS DISTINCT FROM (OLD.org_id,OLD.id,OLD.user_id) THEN
    RAISE EXCEPTION 'Membership identity cannot be reassigned' USING ERRCODE='55000';
  END IF;
  IF TG_OP='DELETE' THEN
    PERFORM 1 FROM public.organizations WHERE id=OLD.org_id FOR UPDATE;
    RETURN OLD;
  END IF;
  PERFORM 1 FROM public.organizations WHERE id=NEW.org_id FOR UPDATE;
  RETURN NEW;
END $$;
CREATE TRIGGER membership_org_lock BEFORE INSERT OR UPDATE OR DELETE ON memberships FOR EACH ROW EXECUTE FUNCTION ordyn_private.lock_membership_org();

CREATE FUNCTION ordyn_private.guard_decision_identity() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
BEGIN
  SELECT u.name,u.email INTO NEW.actor_name,NEW.actor_email
  FROM public.auth_users u LEFT JOIN public.user_settings s ON s.user_id=u.id
    WHERE u.id=NEW.actor_user_id AND u.email_verified AND coalesce(s.account_state,'active')='active';
  IF NOT FOUND THEN RAISE EXCEPTION 'Decision requires verified active identity' USING ERRCODE='23514'; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER decision_identity_snapshot BEFORE INSERT ON decisions FOR EACH ROW EXECUTE FUNCTION ordyn_private.guard_decision_identity();

CREATE FUNCTION ordyn_private.guard_scope_lineage() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE current_row public.scope_versions%ROWTYPE; prior public.scope_versions%ROWTYPE; quote public.quote_versions%ROWTYPE;
BEGIN
  SELECT * INTO STRICT current_row FROM public.scope_versions WHERE (org_id,project_id,id)=(NEW.org_id,NEW.project_id,NEW.id);
  IF current_row.status<>'approved' THEN RETURN NULL; END IF;
  IF current_row.effective_no=1 THEN
    IF current_row.applied_from_quote_id IS NOT NULL OR NOT EXISTS(SELECT 1 FROM public.commitments c
      WHERE (c.org_id,c.project_id,c.scope_version_id,c.decision_id)=(current_row.org_id,current_row.project_id,current_row.id,current_row.decision_id)
        AND c.kind='baseline' AND c.signed_net=current_row.total_net) THEN
      RAISE EXCEPTION 'Initial approval requires baseline evidence' USING ERRCODE='23514';
    END IF;
  ELSE
    SELECT * INTO prior FROM public.scope_versions WHERE (org_id,project_id,id)=(current_row.org_id,current_row.project_id,current_row.predecessor_id);
    SELECT * INTO quote FROM public.quote_versions WHERE (org_id,project_id,id)=(current_row.org_id,current_row.project_id,current_row.applied_from_quote_id);
    IF prior.id IS NULL OR prior.status<>'approved' OR prior.effective_no<>current_row.effective_no-1 OR quote.id IS NULL
      OR quote.status<>'approved' OR quote.decision_id IS DISTINCT FROM current_row.decision_id OR prior.total_net+quote.net_delta<>current_row.total_net THEN
      RAISE EXCEPTION 'Approved successor must preserve exact predecessor and quote lineage' USING ERRCODE='23514';
    END IF;
    IF NOT EXISTS(SELECT 1 FROM public.commitments c WHERE (c.org_id,c.project_id,c.scope_version_id,c.decision_id)
      =(current_row.org_id,current_row.project_id,current_row.id,current_row.decision_id) AND c.kind='change') THEN
      RAISE EXCEPTION 'Applied change requires commitment evidence including zero marker' USING ERRCODE='23514';
    END IF;
  END IF;
  IF EXISTS(SELECT 1 FROM public.scope_deliverables d
    WHERE (d.org_id,d.project_id,d.scope_version_id)=(current_row.org_id,current_row.project_id,current_row.id)
      AND d.included AND NOT d.revision_unlimited AND d.revision_limit<
        (SELECT coalesce(sum(r.consumed_delta),0) FROM public.revision_events r WHERE (r.org_id,r.project_id,r.deliverable_id)=(d.org_id,d.project_id,d.deliverable_id))
  ) THEN RAISE EXCEPTION 'Scope allowance is below consumed revisions' USING ERRCODE='23514'; END IF;
  RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER scope_lineage AFTER INSERT OR UPDATE ON scope_versions DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION ordyn_private.guard_scope_lineage();

CREATE FUNCTION ordyn_private.guard_round_history() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE round_id uuid; current_round public.revision_rounds%ROWTYPE;
BEGIN
  round_id:=CASE WHEN TG_TABLE_NAME='revision_rounds' THEN NEW.id ELSE (to_jsonb(NEW)->>'round_id')::uuid END;
  SELECT * INTO STRICT current_round FROM public.revision_rounds WHERE (org_id,project_id,id)=(NEW.org_id,NEW.project_id,round_id);
  IF current_round.state IN ('confirmed','reversed') AND NOT EXISTS(
    SELECT 1 FROM public.revision_events WHERE (org_id,project_id,revision_events.round_id)=(NEW.org_id,NEW.project_id,current_round.id) AND kind='confirmation') THEN
    RAISE EXCEPTION 'Confirmed revision round requires event evidence' USING ERRCODE='23514';
  END IF;
  IF current_round.state='reversed' AND NOT EXISTS(
    SELECT 1 FROM public.revision_events WHERE (org_id,project_id,revision_events.round_id)=(NEW.org_id,NEW.project_id,current_round.id) AND kind='reversal') THEN
    RAISE EXCEPTION 'Reversed revision round requires compensation' USING ERRCODE='23514';
  END IF;
  RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER revision_round_history AFTER INSERT OR UPDATE ON revision_rounds DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION ordyn_private.guard_round_history();
CREATE CONSTRAINT TRIGGER revision_event_history AFTER INSERT ON revision_events DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION ordyn_private.guard_round_history();

CREATE FUNCTION ordyn_private.guard_published_revision_round() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
BEGIN
  PERFORM ordyn_private.lock_project(OLD.org_id,OLD.project_id);
  IF OLD.state='draft' THEN IF TG_OP='DELETE' THEN RETURN OLD; END IF; RETURN NEW; END IF;
  IF TG_OP='UPDATE' AND OLD.state='confirmed' AND NEW.state='reversed'
    AND (to_jsonb(NEW)-ARRAY['state','updated_at'])=(to_jsonb(OLD)-ARRAY['state','updated_at']) THEN RETURN NEW; END IF;
  RAISE EXCEPTION 'Confirmed revision round history cannot be rewritten' USING ERRCODE='55000';
END $$;
CREATE TRIGGER frozen_round BEFORE UPDATE OR DELETE ON revision_rounds FOR EACH ROW EXECUTE FUNCTION ordyn_private.guard_published_revision_round();

CREATE FUNCTION ordyn_private.guard_receipt_components() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE v_event_id uuid; event public.financial_events%ROWTYPE; origin public.financial_events%ROWTYPE; receipt_id uuid;
        cash record; applied record; event_alloc record;
BEGIN
  v_event_id:=CASE WHEN TG_TABLE_NAME='financial_events' THEN NEW.id ELSE (to_jsonb(NEW)->>'event_id')::uuid END;
  SELECT * INTO STRICT event FROM public.financial_events WHERE (org_id,project_id,id)=(NEW.org_id,NEW.project_id,v_event_id);
  IF event.kind IN ('invoice','credit') THEN RETURN NULL; END IF;
  IF event.kind='reversal' THEN
    SELECT * INTO STRICT origin FROM public.financial_events WHERE (org_id,project_id,id)=(event.org_id,event.project_id,event.related_event_id);
    IF origin.kind IN ('invoice','credit') THEN RETURN NULL; END IF;
  END IF;
  receipt_id:=CASE WHEN event.kind='receipt' THEN event.id WHEN event.kind<>'reversal' THEN event.related_event_id
    WHEN origin.kind='receipt' THEN origin.id ELSE origin.related_event_id END;
  SELECT count(*) FILTER(WHERE f.net IS NULL) AS unknown,coalesce(sum(f.net),0) AS net,coalesce(sum(f.tax),0) AS tax INTO cash
    FROM public.financial_events f WHERE (f.org_id,f.project_id)=(event.org_id,event.project_id)
      AND (f.id=receipt_id OR (f.kind='refund' AND f.related_event_id=receipt_id) OR (f.kind='reversal'
        AND (f.related_event_id=receipt_id OR f.related_event_id IN(SELECT id FROM public.financial_events
          WHERE (org_id,project_id,related_event_id)=(event.org_id,event.project_id,receipt_id) AND kind='refund'))));
  SELECT count(*) FILTER(WHERE signed_net IS NULL) AS unknown,coalesce(sum(signed_net),0) AS net,coalesce(sum(signed_tax),0) AS tax INTO applied
    FROM public.receipt_allocations WHERE (org_id,project_id,receipt_event_id)=(event.org_id,event.project_id,receipt_id);
  IF cash.unknown=0 AND applied.unknown=0 AND (cash.net<0 OR cash.tax<0 OR applied.net<0 OR applied.tax<0 OR applied.net>cash.net OR applied.tax>cash.tax) THEN
    RAISE EXCEPTION 'Receipt net/tax components exceed recorded bounds' USING ERRCODE='23514';
  END IF;
  IF event.kind='receipt_apply' AND event.net IS NOT NULL THEN
    SELECT count(*) FILTER(WHERE signed_net IS NULL) AS unknown,coalesce(sum(signed_net),0) AS net,coalesce(sum(signed_tax),0) AS tax INTO event_alloc
      FROM public.receipt_allocations WHERE (org_id,project_id,event_id)=(event.org_id,event.project_id,event.id);
    IF event_alloc.unknown<>0 OR (event_alloc.net,event_alloc.tax) IS DISTINCT FROM (event.net,event.tax) THEN
      RAISE EXCEPTION 'Receipt application components do not reconcile' USING ERRCODE='23514';
    END IF;
  END IF;
  RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER financial_component_bounds AFTER INSERT ON financial_events DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION ordyn_private.guard_receipt_components();
CREATE CONSTRAINT TRIGGER receipt_component_bounds AFTER INSERT ON receipt_allocations DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION ordyn_private.guard_receipt_components();

REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA ordyn_private FROM PUBLIC;
