CREATE FUNCTION ordyn_private.agency_member_page(p_org uuid,p_search text,p_role text,p_status text,p_name text,p_id uuid)
RETURNS TABLE(id uuid,name text,email text,role text,status text,guard text,is_self boolean,sort_name text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
 SELECT m.id,u.name,u.email,m.role,m.status,encode(sha256(convert_to(extract(epoch FROM m.updated_at)::text,'UTF8')),'hex'),
   m.user_id=ordyn_private.context_actor(),lower(u.name)
 FROM public.memberships m JOIN public.auth_users u ON u.id=m.user_id
 WHERE m.org_id=p_org AND ordyn_private.agency_role(p_org) IN ('owner','admin')
 AND (p_role IS NULL OR m.role=p_role) AND (p_status IS NULL OR m.status=p_status)
 AND (p_search IS NULL OR position(lower(p_search) in lower(u.name))>0 OR position(lower(p_search) in lower(u.email))>0)
 AND (p_id IS NULL OR (lower(u.name),m.id)>(p_name,p_id))
 ORDER BY lower(u.name),m.id LIMIT 51
$$;
REVOKE ALL ON FUNCTION ordyn_private.agency_member_page(uuid,text,text,text,text,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION ordyn_private.agency_member_page(uuid,text,text,text,text,uuid) TO business_runtime;
