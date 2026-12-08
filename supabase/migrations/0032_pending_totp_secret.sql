-- Somewhere to put a new authenticator secret before it is proven.
--
-- Re-enrolling used to overwrite the live secret and set two_factor_enabled
-- to false in the same statement, so the account lost its second factor the
-- moment setup was called and did not get it back until a code was entered —
-- and never, if enrolment was abandoned.
--
-- The new secret waits here until a code from it verifies, and only then
-- replaces the live one. Until that happens the account keeps the
-- authenticator it already had.

ALTER TABLE public.farmers
  ADD COLUMN IF NOT EXISTS two_factor_pending_secret text,
  ADD COLUMN IF NOT EXISTS two_factor_pending_backup_codes text[];

COMMENT ON COLUMN public.farmers.two_factor_pending_secret
  IS 'Encrypted TOTP secret from an enrolment not yet proven by a code.';
COMMENT ON COLUMN public.farmers.two_factor_pending_backup_codes
  IS 'Hashed backup codes for that enrolment. They replace the live set only when the secret does, so an abandoned setup cannot void working codes.';
