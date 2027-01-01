-- Receipt semantics for attempts created by the preceding migration.
UPDATE public.job_attempts a SET final_state=CASE WHEN a.result='success' THEN 'succeeded' WHEN a.next_attempt_at IS NOT NULL THEN 'retry' WHEN j.state='cancelled' AND a.attempt_no=j.attempt_count THEN 'cancelled' ELSE 'dead' END
FROM public.jobs j WHERE a.job_id=j.id AND a.result<>'started' AND a.final_state IS NULL;
CREATE FUNCTION ordyn_private.notification_visible(p_org uuid,p_project uuid,p_audience text,p_recipient text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
 SELECT p_recipient=ordyn_private.context_actor() AND CASE WHEN p_audience='agency' THEN ordyn_private.agency_role(p_org) IS NOT NULL AND (p_project IS NULL OR ordyn_private.agency_project(p_org,p_project)) WHEN p_audience='client' THEN p_project IS NOT NULL AND ordyn_private.client_project(p_org,p_project) ELSE false END
$$;
CREATE FUNCTION ordyn_private.mark_notifications(p_org uuid,p_id uuid,p_read boolean,p_before timestamptz,p_project uuid)
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE changed integer;
BEGIN
 IF p_read IS NULL OR (p_id IS NULL AND NOT p_read) THEN RAISE EXCEPTION 'INVALID_INPUT'; END IF;
 IF p_id IS NOT NULL AND NOT EXISTS(SELECT FROM public.notifications n WHERE (n.org_id,n.id)=(p_org,p_id) AND n.dismissed_at IS NULL AND ordyn_private.notification_visible(n.org_id,n.project_id,n.audience,n.recipient_user_id)) THEN RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE='42501'; END IF;
 WITH targets AS (SELECT n.id FROM public.notifications n WHERE n.org_id=p_org AND (p_id IS NULL OR n.id=p_id) AND (p_before IS NULL OR n.created_at<=p_before) AND (p_project IS NULL OR n.project_id=p_project) AND n.dismissed_at IS NULL AND (n.read_at IS NULL)=p_read AND ordyn_private.notification_visible(n.org_id,n.project_id,n.audience,n.recipient_user_id) ORDER BY n.created_at DESC,n.id LIMIT 100 FOR UPDATE)
 UPDATE public.notifications n SET read_at=CASE WHEN p_read THEN coalesce(n.read_at,clock_timestamp()) END FROM targets WHERE n.org_id=p_org AND n.id=targets.id;
 GET DIAGNOSTICS changed=ROW_COUNT;RETURN changed;
END $$;
CREATE FUNCTION ordyn_private.notification_path(p_org uuid,p_id uuid) RETURNS text
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE n public.notifications;
BEGIN
 SELECT * INTO n FROM public.notifications WHERE (org_id,id)=(p_org,p_id) AND dismissed_at IS NULL;
 IF NOT FOUND OR NOT ordyn_private.notification_visible(n.org_id,n.project_id,n.audience,n.recipient_user_id) THEN RETURN NULL; END IF;
 IF n.target_kind='ownership_transfer' AND n.audience='agency' AND EXISTS(SELECT FROM public.ownership_transfers t JOIN public.memberships m ON m.org_id=t.org_id AND m.id IN (t.from_membership_id,t.to_membership_id) WHERE (t.org_id,t.id)=(n.org_id,n.target_id) AND m.user_id=n.recipient_user_id AND m.status='enabled') THEN RETURN '/agency/settings/team?org='||p_org; END IF;
 IF n.project_id IS NOT NULL THEN RETURN '/'||n.audience||'/projects/'||n.project_id||'?org='||p_org; END IF;
 RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION ordyn_private.notification_visible(uuid,uuid,text,text),ordyn_private.mark_notifications(uuid,uuid,boolean,timestamptz,uuid),ordyn_private.notification_path(uuid,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION ordyn_private.mark_notifications(uuid,uuid,boolean,timestamptz,uuid),ordyn_private.notification_path(uuid,uuid) TO business_runtime,client_runtime;
