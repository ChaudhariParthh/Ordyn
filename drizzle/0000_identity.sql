-- PostgreSQL 18, all timestamps are instants unless declared date.
CREATE TABLE auth_users (
  id text PRIMARY KEY, name text NOT NULL, email text NOT NULL UNIQUE,
  email_verified boolean NOT NULL DEFAULT false, image text,
  two_factor_enabled boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (email = lower(btrim(email)))
);
CREATE TABLE auth_sessions (
  id text PRIMARY KEY, user_id text NOT NULL REFERENCES auth_users(id) ON DELETE CASCADE,
  token text NOT NULL UNIQUE, expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
  ip_address text, user_agent text, UNIQUE (id,user_id)
);
CREATE TABLE auth_accounts (
  id text PRIMARY KEY, user_id text NOT NULL REFERENCES auth_users(id) ON DELETE CASCADE,
  provider_id text NOT NULL, account_id text NOT NULL, password text,
  access_token text, refresh_token text, id_token text, access_token_expires_at timestamptz,
  refresh_token_expires_at timestamptz, scope text,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(provider_id,account_id)
);
CREATE TABLE auth_verifications (
  id text PRIMARY KEY, identifier text NOT NULL, value text NOT NULL, expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE auth_two_factor (
  id text PRIMARY KEY, user_id text NOT NULL UNIQUE REFERENCES auth_users(id) ON DELETE CASCADE,
  secret text NOT NULL, backup_codes text NOT NULL,
  verified boolean DEFAULT true, failed_verification_count integer DEFAULT 0, locked_until timestamptz
);
CREATE TABLE user_settings (
  user_id text PRIMARY KEY REFERENCES auth_users(id),
  theme text NOT NULL DEFAULT 'system' CHECK(theme IN ('system','light','dark')),
  notification_preferences jsonb NOT NULL DEFAULT '{}',
  account_state text NOT NULL CHECK(account_state IN ('active','disabled','deletion_requested')),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE session_assurance (
  session_id text PRIMARY KEY, user_id text NOT NULL REFERENCES auth_users(id),
  mfa_verified_at timestamptz, authenticated_at timestamptz NOT NULL, revoked_at timestamptz,
  FOREIGN KEY(session_id,user_id) REFERENCES auth_sessions(id,user_id) ON DELETE CASCADE
);
CREATE TABLE currencies (
  code char(3) PRIMARY KEY, exponent smallint NOT NULL CHECK(exponent BETWEEN 0 AND 4),
  enabled boolean NOT NULL, display_name text NOT NULL, CHECK(code ~ '^[A-Z]{3}$'),
  UNIQUE(code,exponent)
);
CREATE TABLE organizations (
  id uuid PRIMARY KEY, name text NOT NULL, slug text NOT NULL UNIQUE CHECK(slug=lower(btrim(slug))),
  timezone text NOT NULL, default_currency char(3) NOT NULL REFERENCES currencies(code),
  status text NOT NULL CHECK(status IN ('onboarding','active','suspended','terminated','deletion_pending','retained')),
  logo_file_id uuid, settings jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE memberships (
  org_id uuid NOT NULL REFERENCES organizations(id), id uuid NOT NULL,
  user_id text NOT NULL REFERENCES auth_users(id),
  role text NOT NULL CHECK(role IN ('owner','admin','manager','contributor','finance')),
  status text NOT NULL CHECK(status IN ('enabled','revoked')), joined_at timestamptz NOT NULL,
  revoked_at timestamptz, created_by text NOT NULL REFERENCES auth_users(id),
  updated_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY(org_id,id), UNIQUE(org_id,user_id),
  CHECK((status='revoked')=(revoked_at IS NOT NULL))
);
CREATE INDEX memberships_enabled_owner ON memberships(org_id,id) WHERE role='owner' AND status='enabled';
CREATE TABLE clients (
  org_id uuid NOT NULL REFERENCES organizations(id), id uuid NOT NULL,
  name text NOT NULL, business_email text, address text, external_reference text,
  status text NOT NULL CHECK(status IN ('active','archived')),
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
  created_by text NOT NULL REFERENCES auth_users(id), PRIMARY KEY(org_id,id)
);
CREATE TABLE client_contacts (
  org_id uuid NOT NULL REFERENCES organizations(id), id uuid NOT NULL, client_id uuid NOT NULL,
  user_id text REFERENCES auth_users(id), email text NOT NULL CHECK(email=lower(btrim(email))),
  name text NOT NULL, status text NOT NULL CHECK(status IN ('invited','active','revoked')),
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
  created_by text NOT NULL REFERENCES auth_users(id), PRIMARY KEY(org_id,id),
  FOREIGN KEY(org_id,client_id) REFERENCES clients(org_id,id),
  UNIQUE(org_id,client_id,email), UNIQUE(org_id,client_id,user_id), UNIQUE(org_id,client_id,id)
);
CREATE TABLE projects (
  org_id uuid NOT NULL REFERENCES organizations(id), id uuid NOT NULL, client_id uuid NOT NULL,
  title text NOT NULL, description text, manager_membership_id uuid NOT NULL,
  currency_code char(3) NOT NULL REFERENCES currencies(code),
  currency_exponent smallint NOT NULL CHECK(currency_exponent BETWEEN 0 AND 4), currency_locked_at timestamptz,
  planned_start date, planned_end date,
  status text NOT NULL CHECK(status IN ('draft','awaiting_scope','active','on_hold','completed','archived')),
  pre_archive_status text CHECK(pre_archive_status IN ('draft','awaiting_scope','active','on_hold','completed')),
  effective_scope_id uuid, next_scope_version integer NOT NULL DEFAULT 1 CHECK(next_scope_version>0),
  allowance_epoch bigint NOT NULL DEFAULT 0 CHECK(allowance_epoch>=0),
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
  created_by text NOT NULL REFERENCES auth_users(id), PRIMARY KEY(org_id,id),
  FOREIGN KEY(org_id,client_id) REFERENCES clients(org_id,id),
  FOREIGN KEY(org_id,manager_membership_id) REFERENCES memberships(org_id,id),
  FOREIGN KEY(currency_code,currency_exponent) REFERENCES currencies(code,exponent),
  UNIQUE(org_id,id,client_id), UNIQUE(org_id,id,currency_code), UNIQUE(org_id,id,currency_code,currency_exponent),
  CHECK(planned_start<=planned_end)
);
CREATE TABLE project_agency_access (
  org_id uuid NOT NULL, project_id uuid NOT NULL, membership_id uuid NOT NULL,
  granted_by text NOT NULL REFERENCES auth_users(id), granted_at timestamptz NOT NULL, revoked_at timestamptz,
  PRIMARY KEY(org_id,project_id,membership_id),
  FOREIGN KEY(org_id,project_id) REFERENCES projects(org_id,id),
  FOREIGN KEY(org_id,membership_id) REFERENCES memberships(org_id,id),
  CHECK(revoked_at>=granted_at)
);
CREATE TABLE project_client_access (
  org_id uuid NOT NULL, project_id uuid NOT NULL, id uuid NOT NULL,
  client_id uuid NOT NULL, contact_id uuid NOT NULL, role text NOT NULL CHECK(role IN ('approver','reviewer')),
  granted_by text NOT NULL REFERENCES auth_users(id), granted_at timestamptz NOT NULL,
  accepted_by text REFERENCES auth_users(id), accepted_at timestamptz, revoked_at timestamptz,
  PRIMARY KEY(org_id,project_id,id), FOREIGN KEY(org_id,project_id,client_id) REFERENCES projects(org_id,id,client_id),
  FOREIGN KEY(org_id,client_id,contact_id) REFERENCES client_contacts(org_id,client_id,id),
  UNIQUE(org_id,project_id,contact_id), CHECK((accepted_by IS NULL)=(accepted_at IS NULL)),
  CHECK(accepted_at>=granted_at), CHECK(revoked_at>=granted_at)
);
CREATE TABLE invitations (
  org_id uuid NOT NULL REFERENCES organizations(id), id uuid NOT NULL,
  kind text NOT NULL CHECK(kind IN ('agency','client')), email text NOT NULL CHECK(email=lower(btrim(email))),
  intended_user_id text REFERENCES auth_users(id),
  agency_role text CHECK(agency_role IN ('owner','admin','manager','contributor','finance')),
  project_id uuid, project_client_access_id uuid,
  token_digest bytea NOT NULL UNIQUE CHECK(octet_length(token_digest)=32), expires_at timestamptz NOT NULL,
  status text NOT NULL CHECK(status IN ('pending','accepted','revoked','expired')),
  accepted_by text REFERENCES auth_users(id), accepted_at timestamptz, revoked_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(), created_by text NOT NULL REFERENCES auth_users(id),
  PRIMARY KEY(org_id,id), FOREIGN KEY(org_id,project_id,project_client_access_id) REFERENCES project_client_access(org_id,project_id,id),
  CHECK((kind='agency' AND agency_role IS NOT NULL AND project_id IS NULL AND project_client_access_id IS NULL)
     OR (kind='client' AND agency_role IS NULL AND project_id IS NOT NULL AND project_client_access_id IS NOT NULL)),
  CHECK((accepted_by IS NULL)=(accepted_at IS NULL)),
  CHECK((status='accepted')=(accepted_at IS NOT NULL)), CHECK((status='revoked')=(revoked_at IS NOT NULL))
);
CREATE UNIQUE INDEX invitations_pending_agency ON invitations(org_id,email,kind) WHERE status='pending' AND kind='agency';
CREATE UNIQUE INDEX invitations_pending_client ON invitations(org_id,project_id,project_client_access_id) WHERE status='pending' AND kind='client';
CREATE TABLE approver_grants (
  org_id uuid NOT NULL, project_id uuid NOT NULL, id uuid NOT NULL, access_id uuid NOT NULL,
  user_id text NOT NULL REFERENCES auth_users(id), designation text NOT NULL CHECK(designation IN ('scope_commercial','deliverable')),
  effective_at timestamptz NOT NULL, revoked_at timestamptz, replaced_grant_id uuid, reason text, grantor_role text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(), created_by text NOT NULL REFERENCES auth_users(id),
  PRIMARY KEY(org_id,project_id,id), FOREIGN KEY(org_id,project_id) REFERENCES projects(org_id,id),
  FOREIGN KEY(org_id,project_id,access_id) REFERENCES project_client_access(org_id,project_id,id),
  FOREIGN KEY(org_id,project_id,replaced_grant_id) REFERENCES approver_grants(org_id,project_id,id),
  CHECK(revoked_at>=effective_at), CHECK(replaced_grant_id IS DISTINCT FROM id)
);
CREATE UNIQUE INDEX approver_grants_live ON approver_grants(org_id,project_id,designation) WHERE revoked_at IS NULL;
CREATE TABLE ownership_transfers (
  org_id uuid NOT NULL REFERENCES organizations(id), id uuid NOT NULL,
  from_membership_id uuid NOT NULL, to_membership_id uuid NOT NULL,
  status text NOT NULL CHECK(status IN ('pending','accepted','revoked','expired')),
  expires_at timestamptz NOT NULL, accepted_at timestamptz, accepted_by text REFERENCES auth_users(id),
  created_at timestamptz NOT NULL DEFAULT now(), created_by text NOT NULL REFERENCES auth_users(id),
  PRIMARY KEY(org_id,id), FOREIGN KEY(org_id,from_membership_id) REFERENCES memberships(org_id,id),
  FOREIGN KEY(org_id,to_membership_id) REFERENCES memberships(org_id,id),
  CHECK(from_membership_id<>to_membership_id), CHECK((accepted_at IS NULL)=(accepted_by IS NULL)),
  CHECK((status='accepted')=(accepted_at IS NOT NULL))
);
CREATE UNIQUE INDEX ownership_transfers_pending ON ownership_transfers(org_id) WHERE status='pending';
