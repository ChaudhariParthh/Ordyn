-- Organization identity/defaults are a narrow command; no direct organization
-- table write or billing, ownership, status or logo mutation is granted.
CREATE FUNCTION ordyn_private.organization_settings(p_org uuid)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
 SELECT jsonb_build_object('name',o.name,'slug',o.slug,'timezone',o.timezone,
   'defaultCurrency',o.default_currency,'guard',encode(sha256(convert_to(o.updated_at::text,'UTF8')),'hex'))
 FROM public.organizations o
 WHERE o.id=p_org AND ordyn_private.agency_role(p_org) IN ('owner','admin')
$$;

CREATE FUNCTION ordyn_private.organization_update(p_org uuid,p_name text,p_slug text,p_timezone text,p_currency text,p_guard text,p_intent uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE actor text:=ordyn_private.context_actor(); member_role text; prior public.idempotency_records;
  before_settings jsonb; after_settings jsonb; request_hash bytea; operation_id uuid:=gen_random_uuid();
BEGIN
  IF coalesce(ordyn_private.agency_role(p_org),'') NOT IN ('owner','admin') THEN
    RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE='42501';
  END IF;
  PERFORM ordyn_private.quota_lock(p_org);
  member_role:=ordyn_private.agency_role(p_org);
  IF coalesce(member_role,'') NOT IN ('owner','admin') THEN
    RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE='42501';
  END IF;
  IF p_intent IS NULL OR p_guard IS NULL OR p_guard !~ '^[a-f0-9]{64}$'
     OR p_name IS NULL OR p_name<>btrim(p_name) OR length(p_name) NOT BETWEEN 2 AND 120
     OR p_slug IS NULL OR length(p_slug)>63 OR p_slug !~ '^[a-z0-9]+(-[a-z0-9]+)*$'
     OR p_timezone IS NULL OR length(p_timezone)>80 OR NOT EXISTS(SELECT 1 FROM pg_timezone_names WHERE name=p_timezone)
     OR p_currency IS NULL OR NOT EXISTS(SELECT 1 FROM public.currencies WHERE code=p_currency AND enabled)
  THEN RAISE EXCEPTION 'INVALID_INPUT'; END IF;

  request_hash:=sha256(convert_to(jsonb_build_array(p_name,p_slug,p_timezone,p_currency,p_guard)::text,'UTF8'));
  SELECT * INTO prior FROM public.idempotency_records WHERE org_id=p_org AND project_id IS NULL
    AND actor_user_id=actor AND command='organization.update' AND operation_key=p_intent::text;
  IF FOUND THEN
    IF prior.request_digest<>request_hash THEN RAISE EXCEPTION 'IDEMPOTENCY_CONFLICT'; END IF;
    SELECT metadata->'after' INTO STRICT after_settings FROM public.audit_events
      WHERE org_id=p_org AND correlation_id=prior.id AND action='organization.updated';
    RETURN after_settings;
  END IF;

  IF NOT ordyn_private.agency_new_work_allowed(p_org) THEN RAISE EXCEPTION 'SUBSCRIPTION_RESTRICTED'; END IF;
  before_settings:=ordyn_private.organization_settings(p_org);
  IF before_settings->>'guard'<>p_guard THEN RAISE EXCEPTION 'STALE_STATE'; END IF;

  UPDATE public.organizations SET name=p_name,slug=p_slug,timezone=p_timezone,default_currency=p_currency,
    updated_at=greatest(clock_timestamp(),updated_at+interval '1 microsecond') WHERE id=p_org;
  after_settings:=ordyn_private.organization_settings(p_org);
  INSERT INTO public.idempotency_records(id,org_id,actor_user_id,command,operation_key,request_digest,result_type,result_id,result_status,completed_at,expires_at)
    VALUES(operation_id,p_org,actor,'organization.update',p_intent::text,request_hash,'organization',p_org,'updated',clock_timestamp(),clock_timestamp()+interval '30 days');
  INSERT INTO public.audit_events(org_id,id,actor_kind,actor_user_id,actor_role,action,target_type,target_id,occurred_at,correlation_id,outcome,metadata)
    VALUES(p_org,gen_random_uuid(),'human',actor,member_role,'organization.updated','organization',p_org,clock_timestamp(),operation_id,'success',
      jsonb_build_object('before',before_settings,'after',after_settings));
  RETURN after_settings;
END $$;
REVOKE ALL ON FUNCTION ordyn_private.organization_settings(uuid),ordyn_private.organization_update(uuid,text,text,text,text,text,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION ordyn_private.organization_settings(uuid),ordyn_private.organization_update(uuid,text,text,text,text,text,uuid) TO business_runtime;
