CREATE TABLE commitments (
  org_id uuid NOT NULL, project_id uuid NOT NULL, id uuid NOT NULL, decision_id uuid NOT NULL, scope_version_id uuid NOT NULL,
  quote_line_id uuid, kind text NOT NULL CHECK(kind IN ('baseline','change')), signed_net numeric(20,0) NOT NULL,
  currency_code char(3) NOT NULL, reduces_commitment_id uuid, effective_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY(org_id,project_id,id),
  FOREIGN KEY(org_id,project_id,currency_code) REFERENCES projects(org_id,id,currency_code),
  FOREIGN KEY(org_id,project_id,decision_id) REFERENCES decisions(org_id,project_id,id),
  FOREIGN KEY(org_id,project_id,scope_version_id) REFERENCES scope_versions(org_id,project_id,id),
  FOREIGN KEY(org_id,project_id,quote_line_id) REFERENCES quote_lines(org_id,project_id,id),
  FOREIGN KEY(org_id,project_id,reduces_commitment_id) REFERENCES commitments(org_id,project_id,id),
  UNIQUE(org_id,project_id,quote_line_id), CHECK((signed_net<0)=(reduces_commitment_id IS NOT NULL)),
  CHECK(kind<>'baseline' OR (signed_net>=0 AND quote_line_id IS NULL)),
  CHECK(kind<>'change' OR quote_line_id IS NOT NULL OR signed_net=0)
);
CREATE UNIQUE INDEX commitments_baseline ON commitments(org_id,project_id) WHERE kind='baseline';
CREATE UNIQUE INDEX commitments_zero_marker ON commitments(org_id,project_id,decision_id) WHERE kind='change' AND quote_line_id IS NULL;
ALTER TABLE quote_lines ADD FOREIGN KEY(org_id,project_id,reduces_commitment_id) REFERENCES commitments(org_id,project_id,id);
ALTER TABLE quote_dependencies ADD FOREIGN KEY(org_id,project_id,commitment_id) REFERENCES commitments(org_id,project_id,id);
CREATE TABLE financial_events (
  org_id uuid NOT NULL, project_id uuid NOT NULL, id uuid NOT NULL, event_no integer NOT NULL CHECK(event_no>0),
  kind text NOT NULL CHECK(kind IN ('invoice','credit','receipt','receipt_apply','refund','reversal')),
  reference text NOT NULL CHECK(nullif(btrim(reference),'') IS NOT NULL), external_system text,
  event_date date NOT NULL, effective_at timestamptz NOT NULL, currency_code char(3) NOT NULL,
  net numeric(20,0), tax numeric(20,0), gross numeric(20,0) NOT NULL, related_event_id uuid, reason text,
  overpayment_acknowledged boolean NOT NULL DEFAULT false, client_visible boolean NOT NULL DEFAULT false,
  canonical_version smallint NOT NULL CHECK(canonical_version>0),
  created_at timestamptz NOT NULL DEFAULT now(), created_by text NOT NULL REFERENCES auth_users(id),
  PRIMARY KEY(org_id,project_id,id), FOREIGN KEY(org_id,project_id,currency_code) REFERENCES projects(org_id,id,currency_code),
  FOREIGN KEY(org_id,project_id,related_event_id) REFERENCES financial_events(org_id,project_id,id),
  UNIQUE(org_id,project_id,event_no), CHECK((net IS NULL)=(tax IS NULL)), CHECK(net IS NULL OR gross=net+tax),
  CHECK((kind='invoice' AND net IS NOT NULL AND net>=0 AND tax>=0 AND gross>0 AND related_event_id IS NULL)
     OR (kind='credit' AND net IS NOT NULL AND net<=0 AND tax<=0 AND gross<0 AND related_event_id IS NOT NULL)
     OR (kind='receipt' AND gross>0 AND (net IS NULL OR (net>=0 AND tax>=0)) AND related_event_id IS NULL)
     OR (kind='receipt_apply' AND gross>0 AND (net IS NULL OR (net>=0 AND tax>=0)) AND related_event_id IS NOT NULL)
     OR (kind='refund' AND gross<0 AND (net IS NULL OR (net<=0 AND tax<=0)) AND related_event_id IS NOT NULL)
     OR (kind='reversal' AND related_event_id IS NOT NULL)),
  CHECK(kind NOT IN ('credit','refund','reversal') OR nullif(btrim(reason),'') IS NOT NULL)
);
CREATE UNIQUE INDEX financial_events_reference ON financial_events(org_id,project_id,currency_code,kind,lower(btrim(reference)));
CREATE UNIQUE INDEX financial_events_reversal ON financial_events(org_id,project_id,related_event_id) WHERE kind='reversal';
CREATE TABLE invoice_allocations (
  org_id uuid NOT NULL, project_id uuid NOT NULL, id uuid NOT NULL, event_id uuid NOT NULL, commitment_id uuid NOT NULL,
  original_allocation_id uuid, line_no integer NOT NULL CHECK(line_no>0), description text NOT NULL,
  signed_net numeric(20,0) NOT NULL, signed_tax numeric(20,0) NOT NULL, signed_gross numeric(20,0) NOT NULL,
  PRIMARY KEY(org_id,project_id,id), FOREIGN KEY(org_id,project_id) REFERENCES projects(org_id,id),
  FOREIGN KEY(org_id,project_id,event_id) REFERENCES financial_events(org_id,project_id,id),
  FOREIGN KEY(org_id,project_id,commitment_id) REFERENCES commitments(org_id,project_id,id),
  FOREIGN KEY(org_id,project_id,original_allocation_id) REFERENCES invoice_allocations(org_id,project_id,id),
  UNIQUE(org_id,project_id,event_id,line_no), CHECK(signed_gross=signed_net+signed_tax),
  CHECK((signed_net>=0 AND signed_tax>=0) OR (signed_net<=0 AND signed_tax<=0))
);
CREATE TABLE receipt_allocations (
  org_id uuid NOT NULL, project_id uuid NOT NULL, id uuid NOT NULL, event_id uuid NOT NULL, receipt_event_id uuid NOT NULL,
  invoice_event_id uuid NOT NULL, original_allocation_id uuid, line_no integer NOT NULL CHECK(line_no>0),
  signed_gross numeric(20,0) NOT NULL, signed_net numeric(20,0), signed_tax numeric(20,0),
  PRIMARY KEY(org_id,project_id,id), FOREIGN KEY(org_id,project_id) REFERENCES projects(org_id,id),
  FOREIGN KEY(org_id,project_id,event_id) REFERENCES financial_events(org_id,project_id,id),
  FOREIGN KEY(org_id,project_id,receipt_event_id) REFERENCES financial_events(org_id,project_id,id),
  FOREIGN KEY(org_id,project_id,invoice_event_id) REFERENCES financial_events(org_id,project_id,id),
  FOREIGN KEY(org_id,project_id,original_allocation_id) REFERENCES receipt_allocations(org_id,project_id,id),
  UNIQUE(org_id,project_id,event_id,line_no), CHECK((signed_net IS NULL)=(signed_tax IS NULL)),
  CHECK(signed_net IS NULL OR (signed_gross=signed_net+signed_tax AND ((signed_net>=0 AND signed_tax>=0) OR (signed_net<=0 AND signed_tax<=0))))
);
CREATE TABLE plan_versions (
  id uuid PRIMARY KEY, plan_code text NOT NULL CHECK(plan_code IN ('starter','growth','scale')),
  revision integer NOT NULL CHECK(revision>0), active_seat_limit integer NOT NULL CHECK(active_seat_limit>=0),
  active_project_limit integer NOT NULL CHECK(active_project_limit>=0), storage_bytes_limit bigint NOT NULL CHECK(storage_bytes_limit>=0),
  monthly_ai_limit integer NOT NULL CHECK(monthly_ai_limit>=0), available_from timestamptz NOT NULL, retired_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(), UNIQUE(plan_code,revision), CHECK(retired_at>available_from)
);
CREATE TABLE plan_prices (
  id uuid PRIMARY KEY, plan_version_id uuid NOT NULL REFERENCES plan_versions(id), region text NOT NULL CHECK(region IN ('india','international')),
  currency_code char(3) NOT NULL, currency_exponent smallint NOT NULL, amount_minor numeric(20,0) NOT NULL CHECK(amount_minor>=0),
  period text NOT NULL CHECK(period='monthly'), price_revision integer NOT NULL CHECK(price_revision>0),
  effective_from timestamptz NOT NULL, effective_until timestamptz, created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY(currency_code,currency_exponent) REFERENCES currencies(code,exponent),
  UNIQUE(plan_version_id,region,price_revision), UNIQUE(plan_version_id,id), CHECK(effective_until>effective_from),
  CHECK((region='india' AND currency_code='INR') OR (region='international' AND currency_code='USD'))
);
CREATE TABLE billing_price_links (
  id uuid PRIMARY KEY, price_id uuid NOT NULL REFERENCES plan_prices(id), provider text NOT NULL,
  provider_account_ref text NOT NULL, provider_plan_ref text NOT NULL, environment text NOT NULL CHECK(environment IN ('test','live')),
  enabled boolean NOT NULL, UNIQUE(provider,environment,provider_account_ref,provider_plan_ref),
  UNIQUE(price_id,provider,environment,provider_account_ref)
);
CREATE TABLE webhook_events (
  id uuid PRIMARY KEY, provider text NOT NULL, environment text NOT NULL CHECK(environment IN ('test','live')),
  provider_account_ref text NOT NULL, event_id text NOT NULL, kind text NOT NULL, signature_verified boolean NOT NULL,
  body_digest bytea NOT NULL CHECK(octet_length(body_digest)=32), org_id uuid REFERENCES organizations(id),
  received_at timestamptz NOT NULL, occurred_at timestamptz, state text NOT NULL CHECK(state IN ('queued','processed','retry','rejected')),
  processed_at timestamptz, attempts integer NOT NULL DEFAULT 0 CHECK(attempts>=0), sanitized_facts jsonb NOT NULL,
  restricted_payload_encrypted bytea, payload_expires_at timestamptz, error_code text,
  created_at timestamptz NOT NULL DEFAULT now(), UNIQUE(provider,environment,provider_account_ref,event_id),
  UNIQUE(org_id,id), CHECK(state='rejected' OR signature_verified)
);
CREATE TABLE subscriptions (
  org_id uuid NOT NULL REFERENCES organizations(id), id uuid NOT NULL,
  status text NOT NULL CHECK(status IN ('trialing','active','past_due','restricted','cancelled','terminated')),
  provider text, environment text CHECK(environment IN ('test','live')), provider_account_ref text, provider_customer_ref text, provider_subscription_ref text,
  trial_started_at timestamptz, trial_ends_at timestamptz, past_due_since timestamptz, restricted_at timestamptz,
  cancelled_at timestamptz, termination_at timestamptz, current_term_id uuid, next_price_id uuid REFERENCES plan_prices(id),
  cancel_at_period_end boolean NOT NULL DEFAULT false, last_reconciled_at timestamptz, provider_state_version text,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(org_id,id), UNIQUE(provider,environment,provider_account_ref,provider_subscription_ref),
  CHECK(num_nonnulls(provider,environment,provider_account_ref,provider_customer_ref,provider_subscription_ref) IN (0,5)),
  CHECK((trial_started_at IS NULL)=(trial_ends_at IS NULL)), CHECK(trial_ends_at=trial_started_at+interval '14 days')
);
CREATE UNIQUE INDEX subscriptions_current ON subscriptions(org_id) WHERE status<>'terminated';
CREATE UNIQUE INDEX subscriptions_trial_once ON subscriptions(org_id) WHERE trial_started_at IS NOT NULL;
CREATE TABLE subscription_terms (
  org_id uuid NOT NULL REFERENCES organizations(id), id uuid NOT NULL, subscription_id uuid NOT NULL,
  plan_version_id uuid NOT NULL REFERENCES plan_versions(id), price_id uuid,
  mode text NOT NULL CHECK(mode IN ('trial','paid')), period_start timestamptz NOT NULL, period_end timestamptz NOT NULL,
  provider_period_ref text, effective_at timestamptz NOT NULL, provider_event_id uuid, supersedes_term_id uuid,
  created_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY(org_id,id),
  FOREIGN KEY(org_id,subscription_id) REFERENCES subscriptions(org_id,id),
  FOREIGN KEY(plan_version_id,price_id) REFERENCES plan_prices(plan_version_id,id),
  FOREIGN KEY(org_id,provider_event_id) REFERENCES webhook_events(org_id,id),
  UNIQUE(org_id,subscription_id,effective_at), UNIQUE(org_id,subscription_id,id),
  FOREIGN KEY(org_id,subscription_id,supersedes_term_id) REFERENCES subscription_terms(org_id,subscription_id,id),
  CHECK(period_end>period_start), CHECK((mode='trial' AND price_id IS NULL AND period_end=period_start+interval '14 days') OR (mode='paid' AND price_id IS NOT NULL))
);
ALTER TABLE subscriptions ADD FOREIGN KEY(org_id,id,current_term_id) REFERENCES subscription_terms(org_id,subscription_id,id) DEFERRABLE INITIALLY DEFERRED;
CREATE TABLE subscription_billing_events (
  org_id uuid NOT NULL REFERENCES organizations(id), id uuid NOT NULL, subscription_id uuid NOT NULL, webhook_id uuid,
  event_type text NOT NULL, provider_document_ref text, provider_event_ref text, occurred_at timestamptz NOT NULL,
  amount_minor numeric(20,0), currency_code char(3) REFERENCES currencies(code), status text NOT NULL, facts jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY(org_id,id),
  FOREIGN KEY(org_id,subscription_id) REFERENCES subscriptions(org_id,id),
  FOREIGN KEY(org_id,webhook_id) REFERENCES webhook_events(org_id,id),
  UNIQUE(org_id,subscription_id,provider_event_ref), CHECK((amount_minor IS NULL)=(currency_code IS NULL))
);
CREATE TABLE usage_counters (
  org_id uuid NOT NULL REFERENCES organizations(id), id uuid NOT NULL,
  metric text NOT NULL CHECK(metric IN ('agency_seats','active_projects','storage_bytes','ai_successes')),
  period_start timestamptz, period_end timestamptz, committed bigint NOT NULL CHECK(committed>=0), reserved bigint NOT NULL CHECK(reserved>=0),
  updated_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY(org_id,id),
  UNIQUE NULLS NOT DISTINCT(org_id,metric,period_start),
  CHECK((metric='ai_successes' AND period_start IS NOT NULL AND period_end>period_start)
    OR (metric<>'ai_successes' AND period_start IS NULL AND period_end IS NULL))
);
CREATE TABLE attachments (
  org_id uuid NOT NULL REFERENCES organizations(id), id uuid NOT NULL, project_id uuid,
  purpose text NOT NULL CHECK(purpose IN ('submission','organization_logo','export')), provider text NOT NULL CHECK(provider IN ('local','supabase')),
  bucket text NOT NULL, object_key text NOT NULL, original_filename text NOT NULL, declared_bytes bigint NOT NULL CHECK(declared_bytes>=0),
  verified_bytes bigint CHECK(verified_bytes>=0), claimed_mime text, verified_mime text, sha256 bytea CHECK(octet_length(sha256)=32),
  state text NOT NULL CHECK(state IN ('reserved','uploaded','quarantined','scanning','clean','rejected','failed','delete_pending','deleted')),
  visibility text NOT NULL CHECK(visibility IN ('internal','shared')), reserved_until timestamptz, scanner_version text,
  definitions_at timestamptz, scanned_at timestamptz, scan_result text, scan_job_id uuid, storage_deleted_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(), created_by text NOT NULL REFERENCES auth_users(id),
  PRIMARY KEY(org_id,id), FOREIGN KEY(org_id,project_id) REFERENCES projects(org_id,id),
  UNIQUE(provider,bucket,object_key), UNIQUE(org_id,project_id,id),
  CHECK((purpose<>'submission' OR project_id IS NOT NULL) AND (purpose<>'organization_logo' OR project_id IS NULL)),
  CHECK(state<>'clean' OR (verified_bytes IS NOT NULL AND sha256 IS NOT NULL AND verified_mime IS NOT NULL
    AND scan_result IS NOT DISTINCT FROM 'clean' AND scanner_version IS NOT NULL AND definitions_at IS NOT NULL AND scanned_at IS NOT NULL))
);
ALTER TABLE organizations ADD FOREIGN KEY(id,logo_file_id) REFERENCES attachments(org_id,id) DEFERRABLE INITIALLY DEFERRED;
CREATE TABLE usage_reservations (
  org_id uuid NOT NULL REFERENCES organizations(id), id uuid NOT NULL, counter_id uuid NOT NULL,
  kind text NOT NULL CHECK(kind IN ('agency_invite','membership','project','upload','ai')),
  invite_id uuid, membership_id uuid, project_id uuid, attachment_id uuid, assessment_id uuid, assessment_project_id uuid,
  amount bigint NOT NULL CHECK(amount>0), state text NOT NULL CHECK(state IN ('reserved','committed','released','expired')),
  expires_at timestamptz, operation_key text NOT NULL, finalized_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(org_id,id), FOREIGN KEY(org_id,counter_id) REFERENCES usage_counters(org_id,id),
  FOREIGN KEY(org_id,invite_id) REFERENCES invitations(org_id,id), FOREIGN KEY(org_id,membership_id) REFERENCES memberships(org_id,id),
  FOREIGN KEY(org_id,project_id) REFERENCES projects(org_id,id), FOREIGN KEY(org_id,attachment_id) REFERENCES attachments(org_id,id),
  FOREIGN KEY(org_id,assessment_project_id,assessment_id) REFERENCES ai_assessments(org_id,project_id,id),
  UNIQUE(org_id,counter_id,operation_key),
  CHECK((assessment_id IS NULL)=(assessment_project_id IS NULL)),
  CHECK(num_nonnulls(invite_id,membership_id,project_id,attachment_id,assessment_id)=1),
  CHECK((kind='agency_invite')=(invite_id IS NOT NULL) AND (kind='membership')=(membership_id IS NOT NULL)
    AND (kind='project')=(project_id IS NOT NULL) AND (kind='upload')=(attachment_id IS NOT NULL) AND (kind='ai')=(assessment_id IS NOT NULL)),
  CHECK((state='reserved')=(finalized_at IS NULL))
);
CREATE UNIQUE INDEX usage_reservations_active_invite ON usage_reservations(org_id,counter_id,invite_id) WHERE state='reserved' AND invite_id IS NOT NULL;
CREATE UNIQUE INDEX usage_reservations_active_membership ON usage_reservations(org_id,counter_id,membership_id) WHERE state='reserved' AND membership_id IS NOT NULL;
CREATE UNIQUE INDEX usage_reservations_active_project ON usage_reservations(org_id,counter_id,project_id) WHERE state='reserved' AND project_id IS NOT NULL;
CREATE UNIQUE INDEX usage_reservations_active_attachment ON usage_reservations(org_id,counter_id,attachment_id) WHERE state='reserved' AND attachment_id IS NOT NULL;
CREATE UNIQUE INDEX usage_reservations_active_ai ON usage_reservations(org_id,counter_id,assessment_id) WHERE state='reserved' AND assessment_id IS NOT NULL;
CREATE TABLE submission_assets (
  org_id uuid NOT NULL, project_id uuid NOT NULL, id uuid NOT NULL, submission_id uuid NOT NULL, sort_order integer NOT NULL CHECK(sort_order>=0),
  attachment_id uuid, external_url text, label text NOT NULL, observed_digest bytea CHECK(octet_length(observed_digest)=32),
  PRIMARY KEY(org_id,project_id,id), FOREIGN KEY(org_id,project_id) REFERENCES projects(org_id,id),
  FOREIGN KEY(org_id,project_id,submission_id) REFERENCES submissions(org_id,project_id,id),
  FOREIGN KEY(org_id,project_id,attachment_id) REFERENCES attachments(org_id,project_id,id),
  UNIQUE(org_id,project_id,submission_id,sort_order), CHECK(num_nonnulls(attachment_id,external_url)=1),
  CHECK(external_url IS NULL OR external_url ~ '^https?://')
);
CREATE TABLE audit_events (
  org_id uuid NOT NULL REFERENCES organizations(id), id uuid NOT NULL, project_id uuid,
  actor_kind text NOT NULL CHECK(actor_kind IN ('human','system')), actor_user_id text REFERENCES auth_users(id), actor_role text NOT NULL,
  action text NOT NULL, target_type text NOT NULL, target_id uuid, target_identity text, target_version integer,
  occurred_at timestamptz NOT NULL, correlation_id uuid NOT NULL, outcome text NOT NULL, reason_code text,
  evidence_digest bytea CHECK(octet_length(evidence_digest)=32), metadata jsonb NOT NULL,
  PRIMARY KEY(org_id,id), FOREIGN KEY(org_id,project_id) REFERENCES projects(org_id,id),
  CHECK(actor_kind<>'human' OR actor_user_id IS NOT NULL), CHECK(num_nonnulls(target_id,target_identity)<=1)
);
CREATE TABLE notifications (
  org_id uuid NOT NULL REFERENCES organizations(id), id uuid NOT NULL, recipient_user_id text NOT NULL REFERENCES auth_users(id),
  project_id uuid, audience text NOT NULL CHECK(audience IN ('agency','client')),
  type text NOT NULL CHECK(type IN ('invitation','review','decision','change','reminder','billing','retention','security')),
  source_event_id uuid, dedupe_key text NOT NULL, target_kind text NOT NULL, target_id uuid, read_at timestamptz, dismissed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY(org_id,id),
  FOREIGN KEY(org_id,project_id) REFERENCES projects(org_id,id), FOREIGN KEY(org_id,source_event_id) REFERENCES audit_events(org_id,id),
  UNIQUE(org_id,recipient_user_id,dedupe_key), CHECK(audience<>'client' OR project_id IS NOT NULL)
);
CREATE TABLE jobs (
  id uuid PRIMARY KEY, scope text NOT NULL CHECK(scope IN ('tenant','auth','maintenance')), org_id uuid REFERENCES organizations(id), project_id uuid,
  kind text NOT NULL CHECK(kind IN ('email','scan','export','ai','reconcile','reminder','expiry','retention','auth_mail','maintenance')),
  dedupe_key text NOT NULL UNIQUE, target_id uuid, notification_id uuid, webhook_event_id uuid REFERENCES webhook_events(id),
  state text NOT NULL CHECK(state IN ('ready','leased','succeeded','retry','dead','cancelled')), available_at timestamptz NOT NULL,
  lease_until timestamptz, lease_token uuid, attempt_count integer NOT NULL DEFAULT 0 CHECK(attempt_count>=0),
  max_attempts smallint NOT NULL CHECK(max_attempts>0), payload jsonb NOT NULL, last_error_code text, completed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(), UNIQUE(org_id,id),
  FOREIGN KEY(org_id,project_id) REFERENCES projects(org_id,id), FOREIGN KEY(org_id,notification_id) REFERENCES notifications(org_id,id),
  CHECK((scope='tenant' AND org_id IS NOT NULL AND kind NOT IN ('auth_mail','maintenance'))
    OR (scope='auth' AND org_id IS NULL AND project_id IS NULL AND kind='auth_mail')
    OR (scope='maintenance' AND org_id IS NULL AND project_id IS NULL AND kind='maintenance')),
  CHECK((state='leased')=(lease_until IS NOT NULL AND lease_token IS NOT NULL)), CHECK(attempt_count<=max_attempts)
);
ALTER TABLE attachments ADD FOREIGN KEY(org_id,scan_job_id) REFERENCES jobs(org_id,id);
CREATE TABLE job_attempts (
  id uuid PRIMARY KEY, job_id uuid NOT NULL REFERENCES jobs(id), org_id uuid REFERENCES organizations(id), project_id uuid,
  attempt_no integer NOT NULL CHECK(attempt_no>0), channel text NOT NULL CHECK(channel IN ('email','storage','scanner','ai','billing','export','internal')),
  provider text, provider_message_ref text, started_at timestamptz NOT NULL, finished_at timestamptz,
  result text NOT NULL CHECK(result IN ('started','success','transient_failure','permanent_failure','unknown')), error_code text, next_attempt_at timestamptz,
  FOREIGN KEY(org_id,project_id) REFERENCES projects(org_id,id), UNIQUE(job_id,attempt_no),
  CHECK((result='started')=(finished_at IS NULL)), CHECK(finished_at>=started_at)
);
CREATE TABLE idempotency_records (
  id uuid PRIMARY KEY, org_id uuid REFERENCES organizations(id), project_id uuid, actor_user_id text REFERENCES auth_users(id),
  command text NOT NULL, operation_key text NOT NULL, request_digest bytea NOT NULL CHECK(octet_length(request_digest)=32),
  result_type text, result_id uuid, result_status text, completed_at timestamptz, expires_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(), FOREIGN KEY(org_id,project_id) REFERENCES projects(org_id,id),
  UNIQUE NULLS NOT DISTINCT(org_id,project_id,actor_user_id,command,operation_key),
  CHECK(project_id IS NULL OR org_id IS NOT NULL)
);
CREATE TABLE export_requests (
  org_id uuid NOT NULL REFERENCES organizations(id), id uuid NOT NULL, project_id uuid,
  kind text NOT NULL CHECK(kind IN ('evidence','financial','tenant')), filters jsonb NOT NULL,
  state text NOT NULL CHECK(state IN ('requested','running','ready','failed','expired','revoked')),
  snapshot_at timestamptz, result_attachment_id uuid, manifest_digest bytea CHECK(octet_length(manifest_digest)=32),
  expires_at timestamptz, completed_at timestamptz, error_code text, created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(), created_by text NOT NULL REFERENCES auth_users(id),
  PRIMARY KEY(org_id,id), FOREIGN KEY(org_id,project_id) REFERENCES projects(org_id,id),
  FOREIGN KEY(org_id,result_attachment_id) REFERENCES attachments(org_id,id),
  CHECK(state<>'ready' OR (result_attachment_id IS NOT NULL AND manifest_digest IS NOT NULL AND expires_at IS NOT NULL AND completed_at IS NOT NULL))
);
CREATE TABLE retention_cases (
  org_id uuid NOT NULL REFERENCES organizations(id), id uuid NOT NULL, kind text NOT NULL CHECK(kind IN ('termination','owner_deletion','privacy_request')),
  status text NOT NULL CHECK(status IN ('requested','export_window','scheduled','processing','held','completed','cancelled')),
  subject_user_id text REFERENCES auth_users(id), termination_at timestamptz, export_until timestamptz,
  delete_due_at timestamptz, advance_notice_at timestamptz, completed_at timestamptz, reason text,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(), created_by text NOT NULL REFERENCES auth_users(id),
  PRIMARY KEY(org_id,id), CHECK(kind<>'termination' OR (termination_at IS NOT NULL AND export_until>=termination_at+interval '30 days'
    AND delete_due_at>=export_until AND advance_notice_at IS NOT NULL))
);
CREATE UNIQUE INDEX retention_cases_active ON retention_cases(org_id) WHERE kind='termination' AND status NOT IN ('completed','cancelled');
CREATE TABLE retention_holds (
  org_id uuid NOT NULL REFERENCES organizations(id), id uuid NOT NULL, project_id uuid, case_id uuid,
  scope_kind text NOT NULL CHECK(scope_kind IN ('organization','project','limited_records')), protected_manifest jsonb,
  authority_ref text NOT NULL, reason text NOT NULL, authorized_at timestamptz NOT NULL, review_at timestamptz NOT NULL,
  expires_at timestamptz, released_at timestamptz, released_by text REFERENCES auth_users(id),
  created_at timestamptz NOT NULL DEFAULT now(), created_by text NOT NULL REFERENCES auth_users(id),
  PRIMARY KEY(org_id,id), FOREIGN KEY(org_id,project_id) REFERENCES projects(org_id,id),
  FOREIGN KEY(org_id,case_id) REFERENCES retention_cases(org_id,id),
  CHECK(scope_kind<>'project' OR project_id IS NOT NULL), CHECK(scope_kind<>'limited_records' OR protected_manifest IS NOT NULL),
  CHECK((released_at IS NULL)=(released_by IS NULL))
);
CREATE TABLE retention_tombstones (
  id uuid PRIMARY KEY, purged_org_id uuid NOT NULL, purged_project_id uuid, case_reference uuid NOT NULL,
  completed_at timestamptz NOT NULL, purge_manifest_digest bytea NOT NULL CHECK(octet_length(purge_manifest_digest)=32),
  backup_expire_by timestamptz NOT NULL, hold_ref_digest bytea CHECK(octet_length(hold_ref_digest)=32),
  status text NOT NULL CHECK(status IN ('purged','held','released')), CHECK(backup_expire_by>=completed_at)
);
