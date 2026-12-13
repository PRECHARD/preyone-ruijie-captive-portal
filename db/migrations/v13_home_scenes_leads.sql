-- Preyone Home — scenes, lead capture and product-line semantics.
--
-- Additive only: no existing device, telemetry, voucher or company row is
-- rewritten except the product_line backfill for companies that already
-- identify themselves as Preyone Home tenants.

-- Scenes are named groups of device actions ("Movie night", "Away"). Actions
-- are stored as JSON so the dashboard can add new device kinds without a
-- schema change: [{ "deviceId": "...", "action": "on", "value": 40 }].
CREATE TABLE IF NOT EXISTS iot_scenes (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id   UUID NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  name         TEXT NOT NULL,
  description  TEXT,
  icon         TEXT NOT NULL DEFAULT 'spark',
  actions      JSONB NOT NULL DEFAULT '[]'::jsonb,
  enabled      BOOLEAN NOT NULL DEFAULT TRUE,
  last_run_at  TIMESTAMPTZ,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (company_id, name)
);
CREATE INDEX IF NOT EXISTS idx_iot_scenes_company
  ON iot_scenes (company_id, created_at DESC);

-- Public enquiry form on homeautomate.preyone.com/contact. Leads are not
-- tenant data: they exist before the visitor has an account, so there is no
-- company_id. Only the team's notification email and the admin console read
-- this table.
CREATE TABLE IF NOT EXISTS home_leads (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name        TEXT NOT NULL,
  email       TEXT NOT NULL,
  phone       TEXT,
  location    TEXT,
  home_type   TEXT,
  budget      TEXT,
  message     TEXT,
  source      TEXT NOT NULL DEFAULT 'homeautomate.preyone.com/contact',
  status      TEXT NOT NULL DEFAULT 'new'
              CHECK (status IN ('new', 'contacted', 'qualified', 'won', 'lost')),
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_home_leads_created
  ON home_leads (created_at DESC);
CREATE INDEX IF NOT EXISTS idx_home_leads_status
  ON home_leads (status, created_at DESC);

-- Product line separates a home-automation tenant from a WiFi/POS/Invoice
-- tenant. plan_type still drives module entitlements (unchanged), so this is
-- purely descriptive: it lets the home dashboard say "Preyone Home" instead of
-- inheriting the POS plan label, and lets future billing target the right
-- catalogue without guessing from the company name.
ALTER TABLE companies ADD COLUMN IF NOT EXISTS product_line TEXT NOT NULL DEFAULT 'wifi';

UPDATE companies
   SET product_line = 'home'
 WHERE website LIKE '%homeautomate.preyone.com%'
   AND product_line = 'wifi';
