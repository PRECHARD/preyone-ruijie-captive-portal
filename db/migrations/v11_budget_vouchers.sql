-- Preyone Budget — voucher payments.
--
-- A Preyone WiFi voucher worth at least $1 can pay for one 30-day Budget
-- subscription. Redeeming it consumes one voucher allocation (used_count + 1)
-- exactly like a WiFi redemption, so the same code can never pay twice and can
-- never be used for WiFi after being spent here.
--
-- voucher_id is unique: one physical voucher = at most one Budget redemption,
-- no matter how many allocations it originally carried. Multiple different
-- vouchers may be redeemed by the same account over time (renewals stack).

CREATE TABLE IF NOT EXISTS budget_voucher_redemptions (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id       UUID NOT NULL REFERENCES budget_users(id) ON DELETE CASCADE,
  voucher_id    UUID NOT NULL REFERENCES vouchers(id) ON DELETE CASCADE,
  voucher_code  TEXT NOT NULL,
  value_usd     NUMERIC(10,2) NOT NULL,
  days_granted  INTEGER NOT NULL DEFAULT 30,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_budget_voucher_redemptions_voucher
  ON budget_voucher_redemptions (voucher_id);
CREATE INDEX IF NOT EXISTS idx_budget_voucher_redemptions_user
  ON budget_voucher_redemptions (user_id, created_at DESC);
