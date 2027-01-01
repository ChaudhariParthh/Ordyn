-- Revalidate current account authority at the atomic acceptance boundary.
-- Signing out alone does not invalidate an offer; suspension or loss of
-- verified MFA eligibility does, and the entire role transition rolls back.
CREATE FUNCTION ordyn_private.guard_ownership_acceptance_accounts()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
BEGIN
  IF NEW.status='accepted' AND OLD.status='pending' AND (
    NOT EXISTS(
      SELECT 1 FROM public.memberships m JOIN public.auth_users u ON u.id=m.user_id
      LEFT JOIN public.user_settings s ON s.user_id=u.id
      WHERE (m.org_id,m.id)=(NEW.org_id,NEW.from_membership_id)
      AND m.user_id=NEW.created_by AND m.status='enabled' AND m.role='admin'
      AND u.email_verified AND u.two_factor_enabled AND coalesce(s.account_state,'active')='active')
    OR NOT EXISTS(
      SELECT 1 FROM public.memberships m JOIN public.auth_users u ON u.id=m.user_id
      LEFT JOIN public.user_settings s ON s.user_id=u.id
      WHERE (m.org_id,m.id)=(NEW.org_id,NEW.to_membership_id)
      AND m.user_id=NEW.accepted_by AND m.status='enabled' AND m.role='owner'
      AND u.email_verified AND u.two_factor_enabled AND coalesce(s.account_state,'active')='active')
  ) THEN RAISE EXCEPTION 'STALE_OFFER'; END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION ordyn_private.guard_ownership_acceptance_accounts() FROM PUBLIC;
CREATE TRIGGER ownership_acceptance_accounts BEFORE UPDATE OF status ON public.ownership_transfers
FOR EACH ROW EXECUTE FUNCTION ordyn_private.guard_ownership_acceptance_accounts();
