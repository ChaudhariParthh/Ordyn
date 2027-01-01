-- Personal settings are global identity data. Keep their replay/audit evidence
-- in the existing private identity event stream, outside tenant ledgers.
ALTER TABLE ordyn_private.identity_events ADD COLUMN operation_key uuid,
  ADD COLUMN metadata jsonb NOT NULL DEFAULT '{}';
CREATE UNIQUE INDEX identity_preference_intent ON ordyn_private.identity_events(actor,event,operation_key)
  WHERE operation_key IS NOT NULL;
REVOKE INSERT ON ordyn_private.identity_events FROM auth_runtime;
GRANT INSERT(actor,event,terms_version,privacy_version) ON ordyn_private.identity_events TO auth_runtime;

CREATE FUNCTION ordyn_private.account_preferences_allowed(p_actor text,p_session text)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
  SELECT ordyn_private.identity_ok(p_actor,p_session,false)
    AND ordyn_private.has_identity_consent(p_actor,p_session)
    AND (NOT EXISTS(SELECT 1 FROM public.memberships m WHERE m.user_id=p_actor AND m.status='enabled' AND m.role IN ('owner','admin'))
      OR EXISTS(SELECT 1 FROM public.auth_users u JOIN public.session_assurance a ON a.user_id=u.id
        WHERE u.id=p_actor AND u.two_factor_enabled AND a.session_id=p_session AND a.mfa_verified_at IS NOT NULL AND a.revoked_at IS NULL))
$$;

CREATE FUNCTION ordyn_private.account_preferences(p_actor text,p_session text)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
 SELECT jsonb_build_object(
   'displayName',u.name,'theme',coalesce(s.theme,'system'),
   'optionalReviewReminderEmail',coalesce(s.notification_preferences->'optionalReviewReminderEmail'='true'::jsonb,false),
   'updatedAt',greatest(u.updated_at,s.updated_at),
   'guard',encode(sha256(convert_to(jsonb_build_array(u.name,extract(epoch FROM u.updated_at),
       s.theme,s.notification_preferences,extract(epoch FROM s.updated_at))::text,'UTF8')),'hex'),
   'themeVersion',CASE WHEN s.user_id IS NOT NULL THEN encode(sha256(convert_to(
       jsonb_build_array(u.id,s.theme,extract(epoch FROM s.updated_at))::text,'UTF8')),'hex') END)
 FROM public.auth_users u LEFT JOIN public.user_settings s ON s.user_id=u.id
 WHERE u.id=p_actor AND ordyn_private.account_preferences_allowed(p_actor,p_session)
$$;

CREATE FUNCTION ordyn_private.account_preferences_update(
  p_actor text,p_session text,p_name text,p_theme text,p_optional_reminders boolean,p_guard text,p_intent uuid
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE before_state jsonb; after_state jsonb; prior ordyn_private.identity_events; request_hash text; at_time timestamptz;
BEGIN
  IF NOT coalesce(ordyn_private.account_preferences_allowed(p_actor,p_session),false)
    THEN RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE='42501'; END IF;
  PERFORM 1 FROM public.auth_users WHERE id=p_actor FOR UPDATE;
  IF NOT coalesce(ordyn_private.account_preferences_allowed(p_actor,p_session),false)
    THEN RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE='42501'; END IF;
  IF p_name IS NULL OR p_name<>btrim(p_name) OR length(p_name) NOT BETWEEN 2 AND 120
    OR coalesce(p_theme,'') NOT IN ('system','light','dark') OR p_optional_reminders IS NULL
    OR p_guard IS NULL OR p_guard !~ '^[a-f0-9]{64}$' OR p_intent IS NULL
    THEN RAISE EXCEPTION 'INVALID_INPUT'; END IF;
  request_hash:=encode(sha256(convert_to(jsonb_build_array(p_name,p_theme,p_optional_reminders,p_guard)::text,'UTF8')),'hex');
  SELECT * INTO prior FROM ordyn_private.identity_events WHERE actor=p_actor AND event='account.preferences.updated' AND operation_key=p_intent;
  IF FOUND THEN
    IF prior.metadata->>'requestHash' IS DISTINCT FROM request_hash THEN RAISE EXCEPTION 'IDEMPOTENCY_CONFLICT'; END IF;
    RETURN prior.metadata->'after';
  END IF;

  before_state:=ordyn_private.account_preferences(p_actor,p_session);
  IF before_state->>'guard' IS DISTINCT FROM p_guard THEN RAISE EXCEPTION 'STALE_STATE'; END IF;
  at_time:=clock_timestamp();
  UPDATE public.auth_users SET name=p_name,updated_at=greatest(at_time,updated_at+interval '1 microsecond')
    WHERE id=p_actor AND name<>p_name;
  INSERT INTO public.user_settings(user_id,theme,notification_preferences,account_state,updated_at)
    VALUES(p_actor,p_theme,jsonb_build_object('optionalReviewReminderEmail',p_optional_reminders),'active',at_time)
    ON CONFLICT(user_id) DO UPDATE SET theme=EXCLUDED.theme,
      notification_preferences=public.user_settings.notification_preferences||EXCLUDED.notification_preferences,
      updated_at=greatest(at_time,public.user_settings.updated_at+interval '1 microsecond');
  after_state:=ordyn_private.account_preferences(p_actor,p_session);
  INSERT INTO ordyn_private.identity_events(actor,event,operation_key,metadata)
    VALUES(p_actor,'account.preferences.updated',p_intent,jsonb_build_object('requestHash',request_hash,'before',before_state,'after',after_state));
  RETURN after_state;
END $$;
REVOKE ALL ON FUNCTION ordyn_private.account_preferences_allowed(text,text),ordyn_private.account_preferences(text,text),
  ordyn_private.account_preferences_update(text,text,text,text,boolean,text,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION ordyn_private.account_preferences(text,text),
  ordyn_private.account_preferences_update(text,text,text,text,boolean,text,uuid) TO auth_runtime;
