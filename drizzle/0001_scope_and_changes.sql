CREATE TABLE scope_versions (
  org_id uuid NOT NULL, project_id uuid NOT NULL, id uuid NOT NULL,
  version_no integer NOT NULL CHECK(version_no>0), effective_no integer CHECK(effective_no>0), predecessor_id uuid,
  status text NOT NULL CHECK(status IN ('draft','pending','approved','rejected','changes_requested','withdrawn','superseded')),
  summary text NOT NULL, inclusions text NOT NULL, exclusions text NOT NULL, dependencies text NOT NULL,
  agreed_start date, agreed_end date, total_net numeric(20,0) NOT NULL CHECK(total_net>=0),
  currency_code char(3) NOT NULL, currency_exponent smallint NOT NULL,
  canonical_version smallint NOT NULL CHECK(canonical_version>0), terms_hash bytea CHECK(octet_length(terms_hash)=32),
  published_at timestamptz, decision_id uuid, applied_from_quote_id uuid,
  created_at timestamptz NOT NULL DEFAULT now(), created_by text NOT NULL REFERENCES auth_users(id),
  PRIMARY KEY(org_id,project_id,id), FOREIGN KEY(org_id,project_id) REFERENCES projects(org_id,id),
  FOREIGN KEY(org_id,project_id,currency_code,currency_exponent) REFERENCES projects(org_id,id,currency_code,currency_exponent),
  FOREIGN KEY(org_id,project_id,predecessor_id) REFERENCES scope_versions(org_id,project_id,id),
  UNIQUE(org_id,project_id,version_no), UNIQUE(org_id,project_id,effective_no), UNIQUE(org_id,project_id,applied_from_quote_id),
  CHECK(agreed_start<=agreed_end), CHECK(predecessor_id IS DISTINCT FROM id),
  CHECK(status='draft' OR (terms_hash IS NOT NULL AND published_at IS NOT NULL)),
  CHECK((status='approved')=(effective_no IS NOT NULL AND decision_id IS NOT NULL))
);
CREATE UNIQUE INDEX scope_versions_pending ON scope_versions(org_id,project_id) WHERE status='pending';
ALTER TABLE projects ADD CONSTRAINT projects_effective_scope_fk FOREIGN KEY(org_id,id,effective_scope_id) REFERENCES scope_versions(org_id,project_id,id) DEFERRABLE INITIALLY DEFERRED;
CREATE TABLE deliverables (
  org_id uuid NOT NULL, project_id uuid NOT NULL, id uuid NOT NULL,
  stable_number integer NOT NULL CHECK(stable_number>0), archived_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(), created_by text NOT NULL REFERENCES auth_users(id),
  PRIMARY KEY(org_id,project_id,id), FOREIGN KEY(org_id,project_id) REFERENCES projects(org_id,id),
  UNIQUE(org_id,project_id,stable_number)
);
CREATE TABLE review_obligations (
  org_id uuid NOT NULL, project_id uuid NOT NULL, id uuid NOT NULL, deliverable_id uuid NOT NULL,
  obligation_no integer NOT NULL CHECK(obligation_no>0),
  state text NOT NULL CHECK(state IN ('planned','in_review','revisions_requested','rejected','accepted','removed')),
  operative boolean NOT NULL DEFAULT false, accepted_decision_id uuid, prior_obligation_id uuid, correction_authorization_id uuid,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(org_id,project_id,id), FOREIGN KEY(org_id,project_id) REFERENCES projects(org_id,id),
  FOREIGN KEY(org_id,project_id,deliverable_id) REFERENCES deliverables(org_id,project_id,id),
  UNIQUE(org_id,project_id,deliverable_id,obligation_no), UNIQUE(org_id,project_id,deliverable_id,id),
  FOREIGN KEY(org_id,project_id,deliverable_id,prior_obligation_id) REFERENCES review_obligations(org_id,project_id,deliverable_id,id),
  CHECK(prior_obligation_id IS DISTINCT FROM id), CHECK((state='accepted')=(accepted_decision_id IS NOT NULL))
);
CREATE UNIQUE INDEX review_obligations_operative ON review_obligations(org_id,project_id,deliverable_id)
  WHERE operative AND state IN ('planned','in_review','revisions_requested','rejected');
CREATE TABLE scope_deliverables (
  org_id uuid NOT NULL, project_id uuid NOT NULL, scope_version_id uuid NOT NULL, deliverable_id uuid NOT NULL,
  obligation_id uuid NOT NULL, sort_order integer NOT NULL CHECK(sort_order>=0), name text NOT NULL,
  description text NOT NULL, acceptance_criteria text NOT NULL, inclusions text NOT NULL, exclusions text NOT NULL,
  dependencies text NOT NULL, required boolean NOT NULL, included boolean NOT NULL, due_date date,
  revision_limit integer CHECK(revision_limit>=0), revision_unlimited boolean NOT NULL,
  PRIMARY KEY(org_id,project_id,scope_version_id,deliverable_id), FOREIGN KEY(org_id,project_id) REFERENCES projects(org_id,id),
  FOREIGN KEY(org_id,project_id,scope_version_id) REFERENCES scope_versions(org_id,project_id,id),
  FOREIGN KEY(org_id,project_id,deliverable_id) REFERENCES deliverables(org_id,project_id,id),
  FOREIGN KEY(org_id,project_id,deliverable_id,obligation_id) REFERENCES review_obligations(org_id,project_id,deliverable_id,id),
  CHECK(revision_unlimited=(revision_limit IS NULL))
);
CREATE TABLE submissions (
  org_id uuid NOT NULL, project_id uuid NOT NULL, id uuid NOT NULL, deliverable_id uuid NOT NULL,
  obligation_id uuid NOT NULL, scope_version_id uuid NOT NULL, version_no integer NOT NULL CHECK(version_no>0),
  state text NOT NULL CHECK(state IN ('draft','published','superseded','withdrawn','accepted','rejected','revisions_requested')),
  notes text NOT NULL, terms_hash bytea CHECK(octet_length(terms_hash)=32),
  canonical_version smallint NOT NULL CHECK(canonical_version>0), published_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(), created_by text NOT NULL REFERENCES auth_users(id),
  PRIMARY KEY(org_id,project_id,id), FOREIGN KEY(org_id,project_id) REFERENCES projects(org_id,id),
  FOREIGN KEY(org_id,project_id,scope_version_id,deliverable_id) REFERENCES scope_deliverables(org_id,project_id,scope_version_id,deliverable_id),
  FOREIGN KEY(org_id,project_id,deliverable_id,obligation_id) REFERENCES review_obligations(org_id,project_id,deliverable_id,id),
  UNIQUE(org_id,project_id,obligation_id,version_no), UNIQUE(org_id,project_id,id,obligation_id),
  UNIQUE(org_id,project_id,id,deliverable_id),
  CHECK(state='draft' OR (terms_hash IS NOT NULL AND published_at IS NOT NULL))
);
CREATE TABLE correction_authorizations (
  org_id uuid NOT NULL, project_id uuid NOT NULL, id uuid NOT NULL, deliverable_id uuid NOT NULL,
  scope_version_id uuid NOT NULL, prior_obligation_id uuid NOT NULL, explanation text NOT NULL, correction_terms text NOT NULL,
  canonical_version smallint NOT NULL CHECK(canonical_version>0), terms_hash bytea CHECK(octet_length(terms_hash)=32),
  published_at timestamptz, state text NOT NULL CHECK(state IN ('draft','pending','approved','rejected','withdrawn','superseded')),
  created_at timestamptz NOT NULL DEFAULT now(), created_by text NOT NULL REFERENCES auth_users(id),
  PRIMARY KEY(org_id,project_id,id), FOREIGN KEY(org_id,project_id) REFERENCES projects(org_id,id),
  FOREIGN KEY(org_id,project_id,scope_version_id,deliverable_id) REFERENCES scope_deliverables(org_id,project_id,scope_version_id,deliverable_id),
  FOREIGN KEY(org_id,project_id,deliverable_id,prior_obligation_id) REFERENCES review_obligations(org_id,project_id,deliverable_id,id),
  CHECK(state='draft' OR (terms_hash IS NOT NULL AND published_at IS NOT NULL))
);
CREATE UNIQUE INDEX correction_pending ON correction_authorizations(org_id,project_id,deliverable_id) WHERE state='pending';
CREATE TABLE review_requests (
  org_id uuid NOT NULL, project_id uuid NOT NULL, id uuid NOT NULL,
  kind text NOT NULL CHECK(kind IN ('scope','submission','quote','correction')),
  scope_version_id uuid, submission_id uuid, quote_version_id uuid, correction_id uuid, obligation_id uuid,
  state text NOT NULL CHECK(state IN ('pending','decided','withdrawn','superseded','expired')),
  published_at timestamptz NOT NULL, expires_at timestamptz, closed_at timestamptz, closed_reason text,
  created_at timestamptz NOT NULL DEFAULT now(), created_by text NOT NULL REFERENCES auth_users(id),
  PRIMARY KEY(org_id,project_id,id), FOREIGN KEY(org_id,project_id) REFERENCES projects(org_id,id),
  FOREIGN KEY(org_id,project_id,scope_version_id) REFERENCES scope_versions(org_id,project_id,id),
  FOREIGN KEY(org_id,project_id,submission_id,obligation_id) REFERENCES submissions(org_id,project_id,id,obligation_id),
  FOREIGN KEY(org_id,project_id,correction_id) REFERENCES correction_authorizations(org_id,project_id,id),
  UNIQUE(org_id,project_id,scope_version_id), UNIQUE(org_id,project_id,submission_id),
  UNIQUE(org_id,project_id,quote_version_id), UNIQUE(org_id,project_id,correction_id),
  CHECK(num_nonnulls(scope_version_id,submission_id,quote_version_id,correction_id)=1),
  CHECK((kind='scope')=(scope_version_id IS NOT NULL) AND (kind='submission')=(submission_id IS NOT NULL)
    AND (kind='quote')=(quote_version_id IS NOT NULL) AND (kind='correction')=(correction_id IS NOT NULL)),
  CHECK((kind='submission')=(obligation_id IS NOT NULL)), CHECK(expires_at>published_at),
  CHECK((state='pending')=(closed_at IS NULL))
);
CREATE UNIQUE INDEX review_requests_pending_obligation ON review_requests(org_id,project_id,obligation_id) WHERE state='pending' AND kind='submission';
CREATE TABLE decisions (
  org_id uuid NOT NULL, project_id uuid NOT NULL, id uuid NOT NULL, review_id uuid NOT NULL, authority_grant_id uuid NOT NULL,
  actor_user_id text NOT NULL REFERENCES auth_users(id), actor_name text NOT NULL, actor_email text NOT NULL,
  designation text NOT NULL CHECK(designation IN ('scope_commercial','deliverable')), authority_snapshot jsonb NOT NULL,
  target_hash bytea NOT NULL CHECK(octet_length(target_hash)=32), outcome text NOT NULL CHECK(outcome IN ('approve','reject','request_changes')),
  reason text, acceptance_statement text, acknowledged boolean NOT NULL, decided_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(org_id,project_id,id), FOREIGN KEY(org_id,project_id) REFERENCES projects(org_id,id),
  FOREIGN KEY(org_id,project_id,review_id) REFERENCES review_requests(org_id,project_id,id),
  FOREIGN KEY(org_id,project_id,authority_grant_id) REFERENCES approver_grants(org_id,project_id,id),
  UNIQUE(org_id,project_id,review_id),
  CHECK((outcome='approve' AND acknowledged AND nullif(btrim(acceptance_statement),'') IS NOT NULL)
     OR (outcome<>'approve' AND nullif(btrim(reason),'') IS NOT NULL))
);
ALTER TABLE scope_versions ADD FOREIGN KEY(org_id,project_id,decision_id) REFERENCES decisions(org_id,project_id,id) DEFERRABLE INITIALLY DEFERRED;
ALTER TABLE review_obligations ADD FOREIGN KEY(org_id,project_id,accepted_decision_id) REFERENCES decisions(org_id,project_id,id) DEFERRABLE INITIALLY DEFERRED;
ALTER TABLE review_obligations ADD FOREIGN KEY(org_id,project_id,correction_authorization_id) REFERENCES decisions(org_id,project_id,id);
CREATE TABLE feedback (
  org_id uuid NOT NULL, project_id uuid NOT NULL, id uuid NOT NULL, review_id uuid NOT NULL, parent_feedback_id uuid,
  kind text NOT NULL CHECK(kind IN ('comment','revision_request','scope_change_request')),
  body text NOT NULL CHECK(octet_length(body)<=8192), visibility text NOT NULL CHECK(visibility IN ('shared','internal')),
  author_name text NOT NULL, author_role text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(), created_by text NOT NULL REFERENCES auth_users(id),
  PRIMARY KEY(org_id,project_id,id), FOREIGN KEY(org_id,project_id) REFERENCES projects(org_id,id),
  FOREIGN KEY(org_id,project_id,review_id) REFERENCES review_requests(org_id,project_id,id),
  UNIQUE(org_id,project_id,review_id,id), FOREIGN KEY(org_id,project_id,review_id,parent_feedback_id) REFERENCES feedback(org_id,project_id,review_id,id),
  CHECK(parent_feedback_id IS DISTINCT FROM id)
);
CREATE TABLE revision_rounds (
  org_id uuid NOT NULL, project_id uuid NOT NULL, id uuid NOT NULL, submission_id uuid NOT NULL, deliverable_id uuid NOT NULL,
  state text NOT NULL CHECK(state IN ('draft','confirmed','reversed')), round_no integer NOT NULL CHECK(round_no>0),
  confirmed_by text REFERENCES auth_users(id), confirmed_at timestamptz, shared_reason text,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(), created_by text NOT NULL REFERENCES auth_users(id),
  PRIMARY KEY(org_id,project_id,id), FOREIGN KEY(org_id,project_id) REFERENCES projects(org_id,id),
  FOREIGN KEY(org_id,project_id,submission_id,deliverable_id) REFERENCES submissions(org_id,project_id,id,deliverable_id),
  UNIQUE(org_id,project_id,deliverable_id,round_no), UNIQUE(org_id,project_id,id,deliverable_id),
  CHECK((confirmed_by IS NULL)=(confirmed_at IS NULL)), CHECK(state='draft' OR confirmed_at IS NOT NULL)
);
CREATE TABLE revision_items (
  org_id uuid NOT NULL, project_id uuid NOT NULL, round_id uuid NOT NULL, feedback_id uuid NOT NULL,
  classification text NOT NULL CHECK(classification IN ('included','correction','out_of_scope','needs_clarification')),
  classified_by text NOT NULL REFERENCES auth_users(id), classified_at timestamptz NOT NULL, shared_reason text, internal_reason text,
  PRIMARY KEY(org_id,project_id,round_id,feedback_id), FOREIGN KEY(org_id,project_id) REFERENCES projects(org_id,id),
  FOREIGN KEY(org_id,project_id,round_id) REFERENCES revision_rounds(org_id,project_id,id),
  FOREIGN KEY(org_id,project_id,feedback_id) REFERENCES feedback(org_id,project_id,id)
);
CREATE TABLE revision_events (
  org_id uuid NOT NULL, project_id uuid NOT NULL, id uuid NOT NULL, round_id uuid NOT NULL, deliverable_id uuid NOT NULL,
  kind text NOT NULL CHECK(kind IN ('confirmation','reversal')), consumed_delta smallint NOT NULL, reverses_event_id uuid, reason text,
  created_at timestamptz NOT NULL DEFAULT now(), created_by text NOT NULL REFERENCES auth_users(id),
  PRIMARY KEY(org_id,project_id,id), FOREIGN KEY(org_id,project_id) REFERENCES projects(org_id,id),
  FOREIGN KEY(org_id,project_id,round_id,deliverable_id) REFERENCES revision_rounds(org_id,project_id,id,deliverable_id),
  FOREIGN KEY(org_id,project_id,reverses_event_id) REFERENCES revision_events(org_id,project_id,id),
  UNIQUE(org_id,project_id,round_id,kind), UNIQUE(org_id,project_id,reverses_event_id),
  CHECK((kind='confirmation' AND consumed_delta IN (0,1) AND reverses_event_id IS NULL)
      OR (kind='reversal' AND consumed_delta=-1 AND reverses_event_id IS NOT NULL AND nullif(btrim(reason),'') IS NOT NULL))
);
CREATE TABLE change_requests (
  org_id uuid NOT NULL, project_id uuid NOT NULL, id uuid NOT NULL, origin text NOT NULL CHECK(origin IN ('standalone','feedback')),
  feedback_id uuid, deliverable_id uuid, scope_version_id uuid, description text NOT NULL,
  status text NOT NULL CHECK(status IN ('open','under_assessment','included','correction','needs_clarification','quotation_required','quoted','approved','declined','closed','withdrawn')),
  owner_membership_id uuid, human_classification text, assessment_note text, shared_resolution text,
  resolution_round_id uuid, resolved_by text REFERENCES auth_users(id), resolved_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(), created_by text NOT NULL REFERENCES auth_users(id),
  PRIMARY KEY(org_id,project_id,id), FOREIGN KEY(org_id,project_id) REFERENCES projects(org_id,id),
  FOREIGN KEY(org_id,project_id,feedback_id) REFERENCES feedback(org_id,project_id,id),
  FOREIGN KEY(org_id,project_id,deliverable_id) REFERENCES deliverables(org_id,project_id,id),
  FOREIGN KEY(org_id,project_id,scope_version_id) REFERENCES scope_versions(org_id,project_id,id),
  FOREIGN KEY(org_id,owner_membership_id) REFERENCES memberships(org_id,id),
  FOREIGN KEY(org_id,project_id,resolution_round_id) REFERENCES revision_rounds(org_id,project_id,id),
  CHECK((origin='feedback')=(feedback_id IS NOT NULL)), CHECK((resolved_by IS NULL)=(resolved_at IS NULL))
);
CREATE TABLE change_orders (
  org_id uuid NOT NULL, project_id uuid NOT NULL, id uuid NOT NULL, order_number integer NOT NULL CHECK(order_number>0),
  current_version_id uuid, created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
  created_by text NOT NULL REFERENCES auth_users(id), PRIMARY KEY(org_id,project_id,id),
  FOREIGN KEY(org_id,project_id) REFERENCES projects(org_id,id), UNIQUE(org_id,project_id,order_number)
);
CREATE TABLE quote_versions (
  org_id uuid NOT NULL, project_id uuid NOT NULL, id uuid NOT NULL, order_id uuid NOT NULL, version_no integer NOT NULL CHECK(version_no>0),
  base_scope_id uuid NOT NULL, status text NOT NULL CHECK(status IN ('draft','pending','approved','rejected','expired','withdrawn','superseded')),
  currency_code char(3) NOT NULL, currency_exponent smallint NOT NULL,
  net_delta numeric(20,0) NOT NULL, tax_delta numeric(20,0) NOT NULL, gross_delta numeric(20,0) NOT NULL,
  terms text NOT NULL, schedule_impact text NOT NULL, rounding_policy text NOT NULL,
  canonical_version smallint NOT NULL CHECK(canonical_version>0), terms_hash bytea CHECK(octet_length(terms_hash)=32),
  published_at timestamptz, expires_at timestamptz, decision_id uuid,
  created_at timestamptz NOT NULL DEFAULT now(), created_by text NOT NULL REFERENCES auth_users(id),
  PRIMARY KEY(org_id,project_id,id), FOREIGN KEY(org_id,project_id) REFERENCES projects(org_id,id),
  FOREIGN KEY(org_id,project_id,currency_code,currency_exponent) REFERENCES projects(org_id,id,currency_code,currency_exponent),
  FOREIGN KEY(org_id,project_id,order_id) REFERENCES change_orders(org_id,project_id,id),
  FOREIGN KEY(org_id,project_id,base_scope_id) REFERENCES scope_versions(org_id,project_id,id),
  FOREIGN KEY(org_id,project_id,decision_id) REFERENCES decisions(org_id,project_id,id) DEFERRABLE INITIALLY DEFERRED,
  UNIQUE(org_id,project_id,order_id,version_no), UNIQUE(org_id,project_id,order_id,id), UNIQUE(org_id,project_id,decision_id),
  CHECK(gross_delta=net_delta+tax_delta), CHECK(expires_at>published_at),
  CHECK(status='draft' OR (terms_hash IS NOT NULL AND published_at IS NOT NULL AND expires_at IS NOT NULL)),
  CHECK(status<>'approved' OR decision_id IS NOT NULL)
);
CREATE UNIQUE INDEX quote_versions_pending ON quote_versions(org_id,project_id,order_id) WHERE status='pending';
ALTER TABLE change_orders ADD FOREIGN KEY(org_id,project_id,id,current_version_id) REFERENCES quote_versions(org_id,project_id,order_id,id) DEFERRABLE INITIALLY DEFERRED;
ALTER TABLE scope_versions ADD FOREIGN KEY(org_id,project_id,applied_from_quote_id) REFERENCES quote_versions(org_id,project_id,id);
ALTER TABLE review_requests ADD FOREIGN KEY(org_id,project_id,quote_version_id) REFERENCES quote_versions(org_id,project_id,id);
CREATE TABLE quote_requests (
  org_id uuid NOT NULL, project_id uuid NOT NULL, quote_version_id uuid NOT NULL, request_id uuid NOT NULL,
  disposition text NOT NULL CHECK(disposition IN ('included','excluded')), explanation text, live_reservation boolean NOT NULL DEFAULT false,
  PRIMARY KEY(org_id,project_id,quote_version_id,request_id), FOREIGN KEY(org_id,project_id) REFERENCES projects(org_id,id),
  FOREIGN KEY(org_id,project_id,quote_version_id) REFERENCES quote_versions(org_id,project_id,id),
  FOREIGN KEY(org_id,project_id,request_id) REFERENCES change_requests(org_id,project_id,id),
  CHECK(NOT live_reservation OR disposition='included')
);
CREATE UNIQUE INDEX quote_requests_live ON quote_requests(org_id,project_id,request_id) WHERE live_reservation;
CREATE TABLE quote_lines (
  org_id uuid NOT NULL, project_id uuid NOT NULL, id uuid NOT NULL, quote_version_id uuid NOT NULL,
  line_no integer NOT NULL CHECK(line_no>0), description text NOT NULL, quantity numeric(18,6) NOT NULL CHECK(quantity>0),
  unit_price_minor numeric(24,6) NOT NULL, tax_treatment text NOT NULL CHECK(tax_treatment IN ('exclusive','exempt','included')),
  tax_rate numeric(18,8) CHECK(tax_rate>=0), net numeric(20,0) NOT NULL, tax numeric(20,0) NOT NULL, gross numeric(20,0) NOT NULL,
  reduces_commitment_id uuid, deliverable_id uuid,
  PRIMARY KEY(org_id,project_id,id), FOREIGN KEY(org_id,project_id) REFERENCES projects(org_id,id),
  FOREIGN KEY(org_id,project_id,quote_version_id) REFERENCES quote_versions(org_id,project_id,id),
  FOREIGN KEY(org_id,project_id,deliverable_id) REFERENCES deliverables(org_id,project_id,id),
  UNIQUE(org_id,project_id,quote_version_id,line_no), CHECK(gross=net+tax),
  CHECK((tax_treatment='exempt' AND tax=0 AND coalesce(tax_rate,0)=0) OR (tax_treatment<>'exempt' AND tax_rate IS NOT NULL)),
  CHECK((net<0)=(reduces_commitment_id IS NOT NULL))
);
CREATE TABLE quote_amendments (
  org_id uuid NOT NULL, project_id uuid NOT NULL, id uuid NOT NULL, quote_version_id uuid NOT NULL,
  target_kind text NOT NULL CHECK(target_kind IN ('project','deliverable')), deliverable_id uuid,
  operation text NOT NULL CHECK(operation IN ('add','update','remove')), field_group text NOT NULL,
  expected_content jsonb NOT NULL, proposed_content jsonb NOT NULL, expected_hash bytea NOT NULL CHECK(octet_length(expected_hash)=32),
  PRIMARY KEY(org_id,project_id,id), FOREIGN KEY(org_id,project_id) REFERENCES projects(org_id,id),
  FOREIGN KEY(org_id,project_id,quote_version_id) REFERENCES quote_versions(org_id,project_id,id),
  FOREIGN KEY(org_id,project_id,deliverable_id) REFERENCES deliverables(org_id,project_id,id),
  UNIQUE NULLS NOT DISTINCT(org_id,project_id,quote_version_id,target_kind,deliverable_id,field_group),
  CHECK((target_kind='deliverable')=(deliverable_id IS NOT NULL)),
  CHECK((target_kind='project' AND field_group IN ('summary','inclusions','exclusions','dependencies','agreed_dates'))
    OR (target_kind='deliverable' AND field_group IN ('name','description','criteria','inclusions','exclusions','dependencies','dates','allowance','requiredness','obligation','member')))
);
CREATE TABLE quote_dependencies (
  org_id uuid NOT NULL, project_id uuid NOT NULL, id uuid NOT NULL, quote_version_id uuid NOT NULL,
  target_kind text NOT NULL CHECK(target_kind IN ('project','deliverable','commitment','change_request')),
  deliverable_id uuid, commitment_id uuid, request_id uuid, field_group text NOT NULL, expected_hash bytea NOT NULL CHECK(octet_length(expected_hash)=32),
  PRIMARY KEY(org_id,project_id,id), FOREIGN KEY(org_id,project_id) REFERENCES projects(org_id,id),
  FOREIGN KEY(org_id,project_id,quote_version_id) REFERENCES quote_versions(org_id,project_id,id),
  FOREIGN KEY(org_id,project_id,deliverable_id) REFERENCES deliverables(org_id,project_id,id),
  FOREIGN KEY(org_id,project_id,request_id) REFERENCES change_requests(org_id,project_id,id),
  UNIQUE NULLS NOT DISTINCT(org_id,project_id,quote_version_id,target_kind,deliverable_id,commitment_id,request_id,field_group),
  CHECK((target_kind='deliverable')=(deliverable_id IS NOT NULL) AND (target_kind='commitment')=(commitment_id IS NOT NULL)
    AND (target_kind='change_request')=(request_id IS NOT NULL))
);
CREATE TABLE ai_assessments (
  org_id uuid NOT NULL, project_id uuid NOT NULL, id uuid NOT NULL, request_id uuid NOT NULL, scope_version_id uuid NOT NULL,
  allowance_epoch bigint NOT NULL CHECK(allowance_epoch>=0), provider text NOT NULL, model_version text NOT NULL,
  state text NOT NULL CHECK(state IN ('pending','succeeded','failed')), input_digest bytea NOT NULL CHECK(octet_length(input_digest)=32),
  classification text CHECK(classification IN ('potential_out_of_scope','likely_in_scope','potential_correction','needs_clarification')),
  rationale text, confidence_label text, recommended_action text, evidence jsonb, completed_at timestamptz,
  human_disposition text, disposition_by text REFERENCES auth_users(id), disposition_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(), created_by text NOT NULL REFERENCES auth_users(id),
  PRIMARY KEY(org_id,project_id,id), FOREIGN KEY(org_id,project_id) REFERENCES projects(org_id,id),
  FOREIGN KEY(org_id,project_id,request_id) REFERENCES change_requests(org_id,project_id,id),
  FOREIGN KEY(org_id,project_id,scope_version_id) REFERENCES scope_versions(org_id,project_id,id),
  CHECK((state='pending')=(completed_at IS NULL)), CHECK(state<>'succeeded' OR (classification IS NOT NULL AND rationale IS NOT NULL AND evidence IS NOT NULL)),
  CHECK((disposition_by IS NULL)=(disposition_at IS NULL))
);
