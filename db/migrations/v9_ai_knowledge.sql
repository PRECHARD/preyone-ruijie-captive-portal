-- Additive knowledge base for the centralized Preyone AI support assistant.
-- Safe to re-run. Does not alter vouchers, payments, sessions, or auth tables.

CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE TABLE IF NOT EXISTS knowledge_records (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  title         TEXT NOT NULL,
  category      TEXT NOT NULL DEFAULT 'Support',
  target_sites  TEXT[] NOT NULL DEFAULT ARRAY['all']::TEXT[],
  content       TEXT NOT NULL,
  keywords      TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  embedding     JSONB,
  is_active     BOOLEAN NOT NULL DEFAULT TRUE,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_knowledge_records_active ON knowledge_records (is_active);
CREATE INDEX IF NOT EXISTS idx_knowledge_records_updated ON knowledge_records (updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_knowledge_records_sites ON knowledge_records USING GIN (target_sites);
CREATE INDEX IF NOT EXISTS idx_knowledge_records_keywords ON knowledge_records USING GIN (keywords);

INSERT INTO knowledge_records (title, category, target_sites, content, keywords)
SELECT
  'Contact Preyone support',
  'Support',
  ARRAY['all']::TEXT[],
  $kb$Phone and WhatsApp: 0771327202. Use this whenever a question is not answered by a knowledge record. Do not guess prices, voucher durations, or policies. A person on that number can help.$kb$,
  ARRAY['support','whatsapp','phone','help','contact','0771327202']::TEXT[]
WHERE NOT EXISTS (SELECT 1 FROM knowledge_records WHERE title = 'Contact Preyone support');

INSERT INTO knowledge_records (title, category, target_sites, content, keywords)
SELECT
  'How to reconnect WiFi after buying a voucher',
  'WiFi',
  ARRAY['wifi','preyone']::TEXT[],
  $kb$After payment you receive a voucher code. Connect the device to the Preyone UltraNet Wi-Fi network. When the captive portal opens, enter the voucher code. The portal creates a session and sends the device to the gateway so internet access can start. If the portal does not open, open a browser and try to visit any website so the gateway can redirect you. If the code is rejected, check that it has not expired and still has uses left, then contact support on WhatsApp or phone 0771327202. Do not invent a different reconnect procedure.$kb$,
  ARRAY['reconnect','voucher','wifi','internet','portal','code','connect']::TEXT[]
WHERE NOT EXISTS (SELECT 1 FROM knowledge_records WHERE title = 'How to reconnect WiFi after buying a voucher');

INSERT INTO knowledge_records (title, category, target_sites, content, keywords)
SELECT
  'Buying a Wi-Fi voucher',
  'WiFi',
  ARRAY['wifi','preyone']::TEXT[],
  $kb$Wi-Fi vouchers are bought on wifi.preyone.com. Checkout uses Preyone Payment. The customer-facing methods are EcoCash, InnBucks and Omari. Never name the payment gateway. After a successful payment the customer receives a voucher code to enter on the captive portal. Quote package prices, durations and data caps only from the live record titled "Current Wi-Fi voucher packages". If that record is not in the context, do not state a price.$kb$,
  ARRAY['buy','voucher','payment','ecocash','innbucks','omari','wifi','price']::TEXT[]
WHERE NOT EXISTS (SELECT 1 FROM knowledge_records WHERE title = 'Buying a Wi-Fi voucher');

INSERT INTO knowledge_records (title, category, target_sites, content, keywords)
SELECT
  'Starlink billing and payment',
  'Starlink',
  ARRAY['starlink','preyone']::TEXT[],
  $kb$Starlink packages are billed monthly in USD. Customer-facing payment is called Preyone Payment. Accepted methods are EcoCash, InnBucks and Omari. Never name the payment gateway. Quote plan names and prices only from the live record titled "Current Starlink plans". If that record is not in the context, do not state a price. Applications, kit delivery and account changes that are not written in another record must be referred to support on WhatsApp or phone 0771327202.$kb$,
  ARRAY['starlink','billing','invoice','payment','plan','ecocash','innbucks','omari']::TEXT[]
WHERE NOT EXISTS (SELECT 1 FROM knowledge_records WHERE title = 'Starlink billing and payment');

INSERT INTO knowledge_records (title, category, target_sites, content, keywords)
SELECT
  'POS till sign-in and forgotten PIN',
  'POS',
  ARRAY['pos']::TEXT[],
  $kb$The web till at pos.preyone.com signs staff in with a personal PIN. Never ask for, repeat, or reveal a PIN. If a PIN is forgotten, a manager must reset it. Close the shift on the till before leaving. Do not invent till button names or a close-shift click path that is not written in another record. Direct anything else to support on WhatsApp or phone 0771327202.$kb$,
  ARRAY['pos','till','pin','sign-in','login','shift','cashier']::TEXT[]
WHERE NOT EXISTS (SELECT 1 FROM knowledge_records WHERE title = 'POS till sign-in and forgotten PIN');

INSERT INTO knowledge_records (title, category, target_sites, content, keywords)
SELECT
  'Invoice workspace',
  'Billing',
  ARRAY['invoice']::TEXT[],
  $kb$invoice.preyone.com is the Preyone Invoice workspace for documents, clients and settings. Sign in with the company account issued by a manager. Do not ask for or publish passwords. If sign-in fails, or the customer asks for a click-by-click procedure that is not written in another record, direct them to support on WhatsApp or phone 0771327202. Do not invent menu names or tax rules.$kb$,
  ARRAY['invoice','billing','login','document','client']::TEXT[]
WHERE NOT EXISTS (SELECT 1 FROM knowledge_records WHERE title = 'Invoice workspace');

INSERT INTO knowledge_records (title, category, target_sites, content, keywords)
SELECT
  'Preyone app gateway',
  'Support',
  ARRAY['app']::TEXT[],
  $kb$app.preyone.com is the Preyone enterprise gateway. After a single sign-in it launches the modules the account is allowed to open. It is not the public Wi-Fi captive portal. If a module is missing, the account does not have access to it. Do not invent module names. Password resets and access requests go to support on WhatsApp or phone 0771327202.$kb$,
  ARRAY['app','gateway','login','modules','sign-in']::TEXT[]
WHERE NOT EXISTS (SELECT 1 FROM knowledge_records WHERE title = 'Preyone app gateway');

INSERT INTO knowledge_records (title, category, target_sites, content, keywords)
SELECT
  'Which Preyone site to use',
  'Support',
  ARRAY['all','preyone']::TEXT[],
  $kb$preyone.com is the marketing site. Wi-Fi vouchers are bought and redeemed at wifi.preyone.com. Starlink plans and billing are at starlink.preyone.com. The till is at pos.preyone.com. Invoices are at invoice.preyone.com. The signed-in app launcher is at app.preyone.com. The transit staff portal is at transit.preyone.com and is not the admin console. Support is WhatsApp or phone 0771327202.$kb$,
  ARRAY['site','website','wifi','starlink','pos','invoice','app','transit']::TEXT[]
WHERE NOT EXISTS (SELECT 1 FROM knowledge_records WHERE title = 'Which Preyone site to use');

INSERT INTO knowledge_records (title, category, target_sites, content, keywords)
SELECT
  'Transit staff portal',
  'Support',
  ARRAY['transit']::TEXT[],
  $kb$transit.preyone.com is the staff self-service portal. It uses a staff session, not the admin console at admin.preyone.com. Do not invent shift, ticket, or payroll steps that are not written in another record. Direct those questions to a supervisor or to support on WhatsApp or phone 0771327202.$kb$,
  ARRAY['transit','staff','portal','shift','ticket']::TEXT[]
WHERE NOT EXISTS (SELECT 1 FROM knowledge_records WHERE title = 'Transit staff portal');
