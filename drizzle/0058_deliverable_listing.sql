-- Bounded current deliverable list for both portals. Client readers see only
-- approved included commitments and the shared operative review state.
CREATE FUNCTION ordyn_private.read_deliverables(p_org uuid,p_project uuid,p_deliverable uuid,p_after uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE p public.projects; role text:=ordyn_private.agency_role(p_org); client boolean:=current_setting('ordyn.portal',true)='client'; target_scope uuid; may_write boolean;
BEGIN
 IF NOT coalesce(CASE WHEN client THEN ordyn_private.client_project(p_org,p_project) ELSE ordyn_private.agency_project(p_org,p_project) END,false) THEN RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE='42501'; END IF;
 SELECT * INTO STRICT p FROM public.projects WHERE (org_id,id)=(p_org,p_project);
 target_scope:=p.effective_scope_id;
 IF target_scope IS NULL AND NOT client AND role IN ('owner','admin','manager','contributor') THEN
   SELECT id INTO target_scope FROM public.scope_versions WHERE (org_id,project_id)=(p_org,p_project) AND status IN ('draft','pending') ORDER BY (status='pending') DESC,version_no DESC LIMIT 1;
 END IF;
 may_write:=NOT client AND role IN ('owner','admin','manager','contributor') AND p.status IN ('draft','awaiting_scope','active') AND EXISTS(SELECT FROM ordyn_private.subscription_policy(p_org,statement_timestamp()) WHERE new_work);
 RETURN jsonb_build_object('projectName',p.title,'scopeId',target_scope,'effective',target_scope IS NOT NULL AND target_scope=p.effective_scope_id,'canWrite',may_write,'canManage',NOT client AND role IN ('owner','admin','manager'),'agencyRole',CASE WHEN NOT client THEN role END,
 'deliverables',coalesce((SELECT jsonb_agg(row_data ORDER BY id) FROM (
  SELECT d.deliverable_id AS id,jsonb_build_object('id',d.deliverable_id,'name',d.name,'description',d.description,'acceptanceCriteria',d.acceptance_criteria,'scopeVersionId',d.scope_version_id,'obligationId',o.id,'obligationState',o.state,'operative',o.operative,'dueDate',d.due_date,'required',d.required,'allowance',jsonb_build_object('limit',d.revision_limit,'unlimited',d.revision_unlimited,'consumed',coalesce(balance.used,0),'remaining',CASE WHEN NOT d.revision_unlimited THEN d.revision_limit-coalesce(balance.used,0) END)) AS row_data
  FROM public.scope_deliverables d
  JOIN LATERAL (SELECT ob.* FROM public.review_obligations ob WHERE (ob.org_id,ob.project_id,ob.deliverable_id)=(d.org_id,d.project_id,d.deliverable_id) AND (ob.id=d.obligation_id OR ob.operative) ORDER BY ob.operative DESC,ob.obligation_no DESC LIMIT 1) o ON true
  LEFT JOIN LATERAL (SELECT sum(consumed_delta) AS used FROM public.revision_events e WHERE (e.org_id,e.project_id,e.deliverable_id)=(d.org_id,d.project_id,d.deliverable_id)) balance ON true
  WHERE (d.org_id,d.project_id,d.scope_version_id)=(p_org,p_project,target_scope) AND d.included AND (p_deliverable IS NULL OR d.deliverable_id=p_deliverable) AND (p_after IS NULL OR d.deliverable_id>p_after)
  ORDER BY d.deliverable_id LIMIT 51
 ) listing),'[]'::jsonb));
END $$;
REVOKE ALL ON FUNCTION ordyn_private.read_deliverables(uuid,uuid,uuid,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION ordyn_private.read_deliverables(uuid,uuid,uuid,uuid) TO business_runtime,client_runtime;
