-- Identity service entry points. Auth has no direct organization grants.
CREATE TABLE ordyn_private.auth_windows (
  bucket bytea PRIMARY KEY CHECK(octet_length(bucket)=32),
  hits integer NOT NULL, expires_at timestamptz NOT NULL, retry_at timestamptz
);
CREATE INDEX auth_windows_expiry ON ordyn_private.auth_windows(expires_at);
CREATE FUNCTION ordyn_private.throttle(k bytea, seconds integer, ceiling integer, mode text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE w ordyn_private.auth_windows; t timestamptz:=clock_timestamp();
BEGIN
  -- One short admission lock bounds growth, including random identities.
  PERFORM pg_advisory_xact_lock(740041);
  DELETE FROM ordyn_private.auth_windows WHERE bucket IN
    (SELECT bucket FROM ordyn_private.auth_windows WHERE expires_at<=t ORDER BY expires_at LIMIT 64);
  SELECT * INTO w FROM ordyn_private.auth_windows WHERE bucket=k;
  IF mode='check' THEN RETURN w.bucket IS NULL OR (w.hits<ceiling AND coalesce(w.retry_at,t)<=t); END IF;
  IF w.bucket IS NULL THEN
    IF (SELECT count(*) FROM ordyn_private.auth_windows)>=10000 THEN RETURN false; END IF;
    INSERT INTO ordyn_private.auth_windows VALUES(k,1,t+make_interval(secs=>seconds),NULL);
    RETURN true;
  END IF;
  IF w.hits>=ceiling THEN RETURN false; END IF;
  UPDATE ordyn_private.auth_windows SET hits=hits+1,
    retry_at=CASE WHEN mode='failure' THEN t+make_interval(secs=>least(30,2^hits)) END WHERE bucket=k;
  RETURN true;
END $$;

CREATE TABLE ordyn_private.identity_events (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), actor text NOT NULL, event text NOT NULL,
 recorded_at timestamptz NOT NULL DEFAULT now(), terms_version text, privacy_version text
);
GRANT INSERT ON ordyn_private.identity_events TO auth_runtime;
GRANT SELECT ON ordyn_private.identity_events TO retention_backup;

CREATE FUNCTION ordyn_private.identity_ok(actor text,sid text, privileged boolean)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
 SELECT EXISTS(SELECT FROM auth_sessions s JOIN auth_users u ON u.id=s.user_id
 LEFT JOIN session_assurance a ON a.session_id=s.id LEFT JOIN user_settings us ON us.user_id=u.id
 WHERE s.user_id=actor AND s.id=sid AND s.expires_at>statement_timestamp() AND u.email_verified
 AND coalesce(us.account_state,'active')='active' AND a.revoked_at IS NULL
 AND (NOT u.two_factor_enabled OR a.mfa_verified_at IS NOT NULL)
 AND (NOT privileged OR (u.two_factor_enabled AND a.mfa_verified_at IS NOT NULL
 AND s.created_at>statement_timestamp()-interval '10 minutes' AND a.mfa_verified_at>statement_timestamp()-interval '10 minutes')))
$$;
CREATE FUNCTION ordyn_private.workspaces(actor text,sid text)
RETURNS TABLE(org uuid,label text,portal text,member_role text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
 SELECT o.id,o.name,'agency',m.role FROM organizations o JOIN memberships m ON m.org_id=o.id
 WHERE m.user_id=actor AND m.status='enabled' AND o.status NOT IN ('retained','deletion_pending')
 AND ordyn_private.identity_ok(actor,sid,false)
 UNION
 SELECT o.id,o.name,'client','client' FROM organizations o JOIN project_client_access a ON a.org_id=o.id
 JOIN client_contacts c ON (c.org_id,c.client_id,c.id)=(a.org_id,a.client_id,a.contact_id)
 WHERE c.user_id=actor AND c.status='active' AND a.accepted_by=actor AND a.revoked_at IS NULL
 AND o.status NOT IN ('retained','deletion_pending') AND ordyn_private.identity_ok(actor,sid,false)
 AND NOT EXISTS(SELECT FROM memberships m WHERE m.org_id=o.id AND m.user_id=actor AND m.status='enabled')
$$;

CREATE FUNCTION ordyn_private.onboard(actor text,sid text,agency text,handle text,zone text,currency text,intent text)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE tenant uuid:=gen_random_uuid(); sub uuid:=gen_random_uuid(); term uuid:=gen_random_uuid();
 plan uuid; prior idempotency_records; digest bytea:=sha256(convert_to(jsonb_build_array(agency,handle,zone,currency)::text,'UTF8'));
BEGIN
 PERFORM 1 FROM auth_users WHERE id=actor FOR UPDATE;
 IF NOT ordyn_private.identity_ok(actor,sid,true) THEN RAISE EXCEPTION 'reauthenticate'; END IF;
 SELECT * INTO prior FROM idempotency_records WHERE actor_user_id=actor AND org_id IS NULL AND command='organization.create' AND operation_key=intent;
 IF FOUND THEN
   IF prior.request_digest<>digest OR NOT EXISTS(SELECT FROM memberships WHERE org_id=prior.result_id AND user_id=actor AND role='owner' AND status='enabled') THEN RAISE EXCEPTION 'conflict'; END IF;
   RETURN prior.result_id;
 END IF;
 SELECT id INTO STRICT plan FROM plan_versions WHERE plan_code='growth' AND available_from<=now() AND retired_at IS NULL ORDER BY revision DESC LIMIT 1;
 INSERT INTO organizations(id,name,slug,timezone,default_currency,status,settings) VALUES(tenant,agency,handle,zone,currency,'active','{}');
 INSERT INTO memberships(org_id,id,user_id,role,status,joined_at,created_by) VALUES(tenant,gen_random_uuid(),actor,'owner','enabled',now(),actor);
 INSERT INTO subscriptions(org_id,id,status,trial_started_at,trial_ends_at,current_term_id)
 VALUES(tenant,sub,'trialing',now(),now()+interval '14 days',term);
 INSERT INTO subscription_terms(org_id,id,subscription_id,plan_version_id,mode,period_start,period_end,effective_at)
 VALUES(tenant,term,sub,plan,'trial',now(),now()+interval '14 days',now());
 INSERT INTO idempotency_records(id,actor_user_id,command,operation_key,request_digest,result_type,result_id,result_status,completed_at)
 VALUES(gen_random_uuid(),actor,'organization.create',intent,digest,'organization',tenant,'created',now());
 INSERT INTO audit_events(org_id,id,actor_kind,actor_user_id,actor_role,action,target_type,target_id,occurred_at,correlation_id,outcome,metadata)
 VALUES(tenant,gen_random_uuid(),'human',actor,'owner','organization.created','organization',tenant,now(),gen_random_uuid(),'success',jsonb_build_object('term',term));
 RETURN tenant;
END $$;

CREATE FUNCTION ordyn_private.redeem(actor text,sid text,digest bytea)
RETURNS TABLE(org uuid,portal text) LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE i invitations; a project_client_access; address text;
BEGIN
 SELECT email INTO address FROM auth_users WHERE id=actor FOR UPDATE;
 SELECT * INTO STRICT i FROM invitations WHERE token_digest=digest FOR UPDATE;
 IF NOT ordyn_private.identity_ok(actor,sid,coalesce(i.agency_role IN ('admin','owner'),false))
 OR i.email<>address OR (i.intended_user_id IS NOT NULL AND i.intended_user_id<>actor)
 OR NOT EXISTS(SELECT FROM organizations WHERE id=i.org_id AND status='active')
 THEN RAISE EXCEPTION 'unavailable'; END IF;
 IF i.status='accepted' AND i.accepted_by=actor THEN
   RETURN QUERY SELECT w.org,w.portal FROM ordyn_private.workspaces(actor,sid) w WHERE w.org=i.org_id AND w.portal=i.kind
   AND (i.kind='agency' OR EXISTS(SELECT FROM project_client_access WHERE org_id=i.org_id AND project_id=i.project_id AND id=i.project_client_access_id AND accepted_by=actor AND revoked_at IS NULL));
   RETURN;
 END IF;
 IF i.status<>'pending' OR i.expires_at<=clock_timestamp() THEN RAISE EXCEPTION 'unavailable'; END IF;
 IF i.kind='client' THEN
   IF EXISTS(SELECT FROM memberships WHERE org_id=i.org_id AND user_id=actor AND status='enabled') THEN RAISE EXCEPTION 'conflict'; END IF;
   SELECT * INTO STRICT a FROM project_client_access WHERE org_id=i.org_id AND project_id=i.project_id AND id=i.project_client_access_id AND revoked_at IS NULL AND accepted_at IS NULL FOR UPDATE;
   UPDATE client_contacts SET user_id=actor,status='active',updated_at=now()
    WHERE org_id=i.org_id AND id=a.contact_id AND client_id=a.client_id AND email=address AND status<>'revoked' AND (user_id IS NULL OR user_id=actor);
   IF NOT FOUND THEN RAISE EXCEPTION 'unavailable'; END IF;
   UPDATE project_client_access SET accepted_at=now(),accepted_by=actor WHERE org_id=i.org_id AND project_id=i.project_id AND id=a.id;
 ELSE
   IF i.agency_role='owner' OR EXISTS(SELECT FROM project_client_access WHERE org_id=i.org_id AND accepted_by=actor AND revoked_at IS NULL)
     OR NOT EXISTS(SELECT FROM memberships WHERE org_id=i.org_id AND user_id=i.created_by AND status='enabled' AND role IN ('owner','admin'))
     THEN RAISE EXCEPTION 'conflict'; END IF;
   INSERT INTO memberships(org_id,id,user_id,role,status,joined_at,created_by)
   VALUES(i.org_id,gen_random_uuid(),actor,i.agency_role,'enabled',now(),i.created_by);
 END IF;
 UPDATE invitations SET status='accepted',accepted_at=now(),accepted_by=actor WHERE org_id=i.org_id AND id=i.id;
 INSERT INTO audit_events(org_id,id,project_id,actor_kind,actor_user_id,actor_role,action,target_type,target_id,occurred_at,correlation_id,outcome,metadata)
 VALUES(i.org_id,gen_random_uuid(),i.project_id,'human',actor,coalesce(i.agency_role,a.role),'invitation.accepted','invitation',i.id,now(),gen_random_uuid(),'success','{"terms":"local-v1","privacy":"local-v1"}');
 RETURN QUERY SELECT i.org_id,i.kind;
END $$;
REVOKE ALL ON FUNCTION ordyn_private.throttle(bytea,integer,integer,text),ordyn_private.identity_ok(text,text,boolean),
 ordyn_private.workspaces(text,text),ordyn_private.onboard(text,text,text,text,text,text,text),ordyn_private.redeem(text,text,bytea) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION ordyn_private.throttle(bytea,integer,integer,text),ordyn_private.identity_ok(text,text,boolean),
 ordyn_private.workspaces(text,text),ordyn_private.onboard(text,text,text,text,text,text,text),ordyn_private.redeem(text,text,bytea) TO auth_runtime;
