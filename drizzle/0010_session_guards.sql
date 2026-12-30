-- A session minted by a social callback is only a first factor.
CREATE OR REPLACE FUNCTION ordyn_private.valid_session() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
 SELECT ordyn_private.identity_ok(ordyn_private.context_actor(),nullif(current_setting('ordyn.session_id',true),''),false)
$$;

CREATE FUNCTION ordyn_private.invite_summary(actor text,sid text,digest bytea)
RETURNS TABLE(label text,project text,designation text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
 SELECT o.name,p.title,coalesce(i.agency_role,a.role)
 FROM invitations i JOIN organizations o ON o.id=i.org_id JOIN auth_users u ON u.id=actor
 LEFT JOIN projects p ON (p.org_id,p.id)=(i.org_id,i.project_id)
 LEFT JOIN project_client_access a ON (a.org_id,a.project_id,a.id)=(i.org_id,i.project_id,i.project_client_access_id)
 WHERE i.token_digest=digest AND i.status='pending' AND i.expires_at>statement_timestamp()
 AND i.email=u.email AND (i.intended_user_id IS NULL OR i.intended_user_id=u.id)
 AND o.status='active' AND a.revoked_at IS NULL AND ordyn_private.identity_ok(actor,sid,false)
$$;
REVOKE ALL ON FUNCTION ordyn_private.invite_summary(text,text,bytea) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION ordyn_private.invite_summary(text,text,bytea) TO auth_runtime;

CREATE FUNCTION ordyn_private.invalidate_privilege_change() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
BEGIN
 IF OLD.role<>NEW.role OR OLD.status<>NEW.status THEN
   DELETE FROM auth_sessions WHERE user_id=NEW.user_id;
 END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION ordyn_private.invalidate_privilege_change() FROM PUBLIC;
CREATE TRIGGER membership_session_reset AFTER UPDATE OF role,status ON memberships
FOR EACH ROW EXECUTE FUNCTION ordyn_private.invalidate_privilege_change();
