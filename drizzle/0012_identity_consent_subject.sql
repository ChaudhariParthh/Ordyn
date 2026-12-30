-- Read consent evidence only for the authenticated session.
CREATE OR REPLACE FUNCTION ordyn_private.has_identity_consent(actor text,sid text)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
 SELECT EXISTS (SELECT FROM auth_sessions s WHERE s.id=$2 AND s.user_id=$1 AND s.expires_at>statement_timestamp())
 AND EXISTS (SELECT FROM ordyn_private.identity_events e WHERE e.actor=$1 AND e.terms_version='local-v1' AND e.privacy_version='local-v1')
$$;
REVOKE ALL ON FUNCTION ordyn_private.has_identity_consent(text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION ordyn_private.has_identity_consent(text,text) TO auth_runtime;
