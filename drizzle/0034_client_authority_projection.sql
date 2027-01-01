-- Current authority is visible only to accepted collaborators of this project.
CREATE VIEW public.client_authority WITH (security_barrier=true) AS
 SELECT g.org_id,g.project_id,g.designation,c.name AS representative_name,g.effective_at,g.expires_at
 FROM public.approver_grants g JOIN public.project_client_access a ON (g.org_id,g.project_id,g.access_id)=(a.org_id,a.project_id,a.id)
 JOIN public.client_contacts c ON (a.org_id,a.client_id,a.contact_id)=(c.org_id,c.client_id,c.id)
 WHERE ordyn_private.client_project(g.org_id,g.project_id) AND g.revoked_at IS NULL AND g.effective_at<=statement_timestamp()
 AND (g.expires_at IS NULL OR g.expires_at>statement_timestamp()) AND a.role='approver' AND a.accepted_by=g.user_id AND a.revoked_at IS NULL AND c.status='active' AND c.user_id=g.user_id;
REVOKE ALL ON public.client_authority FROM PUBLIC;
GRANT SELECT ON public.client_authority TO client_runtime;
