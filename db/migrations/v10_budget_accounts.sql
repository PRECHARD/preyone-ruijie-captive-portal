-- Preyone Budget — real accounts, cloud budget state and the $1/month plan.
--
-- Budget users are deliberately separate from the WiFi `users` table and the
-- `admin_users` console. A budget subscription is a single $1/month product, so
-- it does not reuse the POS/Invoice plan tiers (standard_10 … unlimited_30).

CREATE TABLE IF NOT EXISTS budget_users (
  id                    UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  email                 TEXT NOT NULL,
  password_hash         TEXT NOT NULL,
  full_name             TEXT NOT NULL,
  phone                 TEXT,
  plan                  TEXT NOT NULL DEFAULT 'budget_1',
  subscription_status   TEXT NOT NULL DEFAULT 'inactive',
  subscription_started_at TIMESTAMPTZ,
  subscription_expires_at TIMESTAMPTZ,
  last_login_at         TIMESTAMPTZ,
  created_at            TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at            TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT budget_users_email_unique UNIQUE (email),
  CONSTRAINT budget_users_status_check
    CHECK (subscription_status IN ('inactive', 'active', 'expired', 'cancelled'))
);

CREATE INDEX IF NOT EXISTS idx_budget_users_status
  ON budget_users (subscription_status, subscription_expires_at);

-- One JSON document per user. The document is the app's canonical AppState
-- (accounts, categories, transactions, budgets, goals, settings and FX rates),
-- written by the SPA and never interpreted by the API.
CREATE TABLE IF NOT EXISTS budget_states (
  user_id     UUID PRIMARY KEY REFERENCES budget_users(id) ON DELETE CASCADE,
  state       JSONB NOT NULL,
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- One row per checkout attempt. `reference` is the merchant reference sent to
-- Pesepay; `webhook_token` is embedded in the resultUrl so a callback can be
-- matched to a payment this server actually created.
CREATE TABLE IF NOT EXISTS budget_payments (
  id                 UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id            UUID NOT NULL REFERENCES budget_users(id) ON DELETE CASCADE,
  reference          TEXT NOT NULL,
  provider_reference TEXT,
  amount             NUMERIC(10,2) NOT NULL DEFAULT 1,
  currency           TEXT NOT NULL DEFAULT 'USD',
  payment_method     TEXT NOT NULL,
  plan               TEXT NOT NULL DEFAULT 'budget_1',
  status             TEXT NOT NULL DEFAULT 'pending',
  webhook_token      TEXT NOT NULL,
  redirect_url       TEXT,
  poll_url           TEXT,
  error_message      TEXT,
  paid_at            TIMESTAMPTZ,
  created_at         TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at         TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT budget_payments_reference_unique UNIQUE (reference),
  CONSTRAINT budget_payments_status_check
    CHECK (status IN ('pending', 'completed', 'failed', 'cancelled'))
);

CREATE INDEX IF NOT EXISTS idx_budget_payments_user
  ON budget_payments (user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_budget_payments_status
  ON budget_payments (status, created_at);
