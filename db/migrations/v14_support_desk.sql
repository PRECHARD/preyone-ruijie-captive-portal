-- Support desk state that must survive restarts and be shared by every
-- cluster worker: console settings and mail-delivery events.
-- Additive and safe to re-run. Does not alter vouchers, payments, auth or any
-- existing table.

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- One row (id = 1) holding the console's mail settings.
CREATE TABLE IF NOT EXISTS support_mail_settings (
  id                INT PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  signature         TEXT NOT NULL DEFAULT '',
  signature_enabled BOOLEAN NOT NULL DEFAULT TRUE,
  notify_enabled    BOOLEAN NOT NULL DEFAULT FALSE,
  updated_by        UUID,
  updated_at        TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

INSERT INTO support_mail_settings (id) VALUES (1) ON CONFLICT (id) DO NOTHING;

-- Delivery lifecycle reported by the mail relay (sent, delivered, bounced,
-- opened...). The console reads this to raise desktop notifications.
CREATE TABLE IF NOT EXISTS support_mail_events (
  id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  event      TEXT NOT NULL,
  email      TEXT,
  message_id TEXT,
  subject    TEXT,
  reason     TEXT,
  payload    JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_support_mail_events_created ON support_mail_events (created_at DESC);
CREATE INDEX IF NOT EXISTS idx_support_mail_events_message ON support_mail_events (message_id);
