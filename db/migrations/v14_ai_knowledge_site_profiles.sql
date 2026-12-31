-- Additive per-site knowledge for specialized AI assistants.
-- Safe to re-run.

INSERT INTO knowledge_records (title, category, target_sites, content, keywords)
SELECT
  'Creating an invoice in the workspace',
  'Invoice',
  ARRAY['invoice']::TEXT[],
  $kb$To create an invoice in the Preyone Invoice workspace: sign in, open Documents, choose the document type (Invoice or Quote), add the customer, add line items (description, quantity, price), confirm currency and dates, then save. You can also ask the Invoice Assistant to draft an invoice by giving: customer name, items with prices, and currency. The assistant will prepare a draft for you to confirm before it is created.$kb$,
  ARRAY['create','invoice','quote','draft','document','customer','items','workspace']::TEXT[]
WHERE NOT EXISTS (SELECT 1 FROM knowledge_records WHERE title = 'Creating an invoice in the workspace');

INSERT INTO knowledge_records (title, category, target_sites, content, keywords)
SELECT
  'Invoice draft format for the assistant',
  'Invoice',
  ARRAY['invoice']::TEXT[],
  $kb$To draft an invoice with the assistant, include: "Create invoice for <customer name>" then list items like "- Website design - 500 x 1" or "2 x Laptop @ 350". Add currency (USD/ZWG) and optional due date (YYYY-MM-DD). The assistant will show a draft and a Create button. You must be signed in to create the document.$kb$,
  ARRAY['draft','format','create','invoice','assistant','items','price']::TEXT[]
WHERE NOT EXISTS (SELECT 1 FROM knowledge_records WHERE title = 'Invoice draft format for the assistant');

INSERT INTO knowledge_records (title, category, target_sites, content, keywords)
SELECT
  'Starlink plan selection help',
  'Starlink',
  ARRAY['starlink']::TEXT[],
  $kb$Choose a Starlink plan based on use: Residential Lite/Standard/Residential for home use (higher tiers give better speeds/priority), Business Priority plans for teams, sites, and higher performance needs. Current prices are listed in the live Starlink plans record. Payment is through Preyone Payment (EcoCash, InnBucks, Omari).$kb$,
  ARRAY['starlink','plan','choose','residential','business','price']::TEXT[]
WHERE NOT EXISTS (SELECT 1 FROM knowledge_records WHERE title = 'Starlink plan selection help');

INSERT INTO knowledge_records (title, category, target_sites, content, keywords)
SELECT
  'Wi-Fi voucher troubleshooting',
  'WiFi',
  ARRAY['wifi']::TEXT[],
  $kb$If a Wi-Fi voucher does not work: confirm the code was entered exactly as shown, make sure the device is connected to Preyone UltraNet Wi-Fi, open a browser to trigger the captive portal, and try again. If the voucher is expired, already fully used, or the portal does not load, contact support on WhatsApp or phone 0771327202 with the voucher code and the issue.$kb$,
  ARRAY['wifi','voucher','not working','invalid','expired','portal','troubleshoot']::TEXT[]
WHERE NOT EXISTS (SELECT 1 FROM knowledge_records WHERE title = 'Wi-Fi voucher troubleshooting');

INSERT INTO knowledge_records (title, category, target_sites, content, keywords)
SELECT
  'POS shift and sign-in basics',
  'POS',
  ARRAY['pos']::TEXT[],
  $kb$POS staff sign in with their assigned PIN on pos.preyone.com. Keep PINs private. If a PIN is forgotten, a manager must reset it. Start and close shifts from the till as required by your manager. For account access problems, contact support on WhatsApp or phone 0771327202.$kb$,
  ARRAY['pos','shift','signin','pin','till','cashier']::TEXT[]
WHERE NOT EXISTS (SELECT 1 FROM knowledge_records WHERE title = 'POS shift and sign-in basics');