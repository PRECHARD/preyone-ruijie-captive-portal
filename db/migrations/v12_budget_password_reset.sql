-- Preyone Budget — password reset.
--
-- Mirrors the WiFi portal pattern (users.reset_password_token): a single-use
-- token, valid for one hour, cleared as soon as the password is changed. The
-- token is only ever stored server-side and emailed to the account address.

ALTER TABLE budget_users
  ADD COLUMN IF NOT EXISTS password_reset_token TEXT,
  ADD COLUMN IF NOT EXISTS password_reset_expires_at TIMESTAMPTZ;

CREATE INDEX IF NOT EXISTS idx_budget_users_reset_token
  ON budget_users (password_reset_token)
  WHERE password_reset_token IS NOT NULL;
