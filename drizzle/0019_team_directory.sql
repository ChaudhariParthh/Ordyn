-- Limited owner/admin directory projection. No auth account/session or token
-- fields are exposed. Active members sort first.
CREATE FUNCTION ordyn_private.agency_team_members(p_org uuid)
RETURNS TABLE(id uuid,name text,email text,role text,status text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
  SELECT m.id,u.name,u.email,m.role,m.status
  FROM public.memberships m JOIN public.auth_users u ON u.id=m.user_id
  WHERE m.org_id=p_org AND ordyn_private.agency_role(p_org) IN ('owner','admin')
  ORDER BY (m.status='enabled') DESC,lower(u.name),m.id LIMIT 51
$$;
REVOKE ALL ON FUNCTION ordyn_private.agency_team_members(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION ordyn_private.agency_team_members(uuid) TO business_runtime;
