-- Account preference updates now use the dedicated verified-session command.
-- Runtime callers must not directly set account_state or bypass guarded auditing.
REVOKE INSERT,UPDATE ON public.user_settings FROM auth_runtime;
