-- Separate table-specific trigger branches to avoid evaluating fields from
-- another row type in PostgreSQL's trigger expression planner.
CREATE OR REPLACE FUNCTION ordyn_private.guard_attachment_reference() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
BEGIN
  IF TG_TABLE_NAME='submissions' THEN
    IF NEW.state='published' AND EXISTS(
      SELECT 1 FROM public.submission_assets a LEFT JOIN public.attachments f ON (f.org_id,f.project_id,f.id)=(a.org_id,a.project_id,a.attachment_id)
      WHERE (a.org_id,a.project_id,a.submission_id)=(NEW.org_id,NEW.project_id,NEW.id) AND a.attachment_id IS NOT NULL
      AND (f.state IS DISTINCT FROM 'clean' OR a.observed_digest IS DISTINCT FROM f.sha256 OR f.visibility<>'shared')
    ) THEN RAISE EXCEPTION 'Submission contains unverified or private asset' USING ERRCODE='23514'; END IF;
  ELSIF TG_TABLE_NAME='attachments' THEN
    IF OLD.state='clean' AND EXISTS(
      SELECT 1 FROM public.submission_assets a JOIN public.submissions s ON (s.org_id,s.project_id,s.id)=(a.org_id,a.project_id,a.submission_id)
      WHERE a.org_id=OLD.org_id AND a.attachment_id=OLD.id AND s.published_at IS NOT NULL
    ) AND (NEW.state,NEW.object_key,NEW.sha256,NEW.verified_bytes,NEW.visibility) IS DISTINCT FROM
      (OLD.state,OLD.object_key,OLD.sha256,OLD.verified_bytes,OLD.visibility) THEN
      RAISE EXCEPTION 'Published asset cannot change' USING ERRCODE='55000';
    END IF;
  END IF;
  RETURN NEW;
END $$;
GRANT SELECT ON currencies,plan_versions,plan_prices,billing_price_links TO retention_backup;
REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA ordyn_private FROM PUBLIC;
