# AGENTS.md — Preyone UltraNet Captive Portal

## Project Overview
Ruijie captive portal system for Preyone UltraNet Wi-Fi. Voucher-based internet access with gateway integration via RADIUS and ext_login.

## SCOPE LOCK — Preyone Home design genre FROZEN (2026-12-12)

> **DO NOT MODIFY** the files listed in `docs/frozen-home-genre.lock.json` without
> **explicit user approval**. The user locked the `homeautomate.preyone.com`
> "carbon control-room" design on 2026-12-12 after the electric-cyan/amber
> re-theme was deployed and verified end to end.
>
> Frozen scope:
> - `homeautomate/index.html` — boot loader, fonts, SEO/OG meta, AI widget
> - `homeautomate/src/main.tsx` — stylesheet load order
> - `homeautomate/src/styles.css` — dashboard/login theme tokens
> - `homeautomate/src/landing.css` — public marketing surface
> - `homeautomate/src/theme.ts` — runtime brand tokens
>
> Genre: carbon/graphite surfaces, electric cyan `#22d3ee`, sky depth,
> amber `#ffb020` energy accents, signal-green live states, Space Grotesk
> display type + JetBrains Mono telemetry type.
>
> Verify the freeze at any time with `npm run verify:home-genre-lock`. A hash
> mismatch means the lock was broken. To unlock, the user must explicitly
> approve it, then update `docs/frozen-home-genre.lock.json` with the new
> SHA-256 hashes in the same change. Do not silently bypass this lock.

## SCOPE LOCK — /data Data-Usage PWA FROZEN (2026-11-22)

> **DO NOT MODIFY** the files listed in `docs/frozen-data-pwa.lock.json` without
> **explicit user approval**. The user locked this feature on 2026-11-22 after the
> voucher-switching and record-retention work was deployed.
>
> Frozen scope:
> - `/data` usage PWA (`public/data.html`)
> - its success-page hand-off (`public/success.html`)
> - `/api/check-usage` backend (`src/routes/usage.ts`)
> - the lock/contract tests (`tests/dataPortal.test.ts`, `tests/usageRoute.test.ts`)
>
> Verify the freeze at any time with `npm run verify:data-lock`. A hash mismatch
> means the lock was broken. To unlock, the user must explicitly approve it, then
> update `docs/frozen-data-pwa.lock.json` with the new SHA-256 hashes in the same
> change. Do not silently bypass this lock.

## SCOPE LOCK — Invoice A4 document layout FROZEN (2026-12-01)

> **DO NOT MODIFY** the files listed in `docs/frozen-invoice-a4.lock.json` without
> **explicit user approval**. The user locked the invoice A4 single-page print/PDF
> footer layout on 2026-12-01 after the footer clipping, `/verify` removal, and
> document-ID placement work was deployed.

Frozen scope:
- `invoice/src/DocumentSheet.tsx`
- `invoice/src/document.css`
- `invoice/src/pageGeometry.ts`
- `invoice/src/pdf.ts`
- `tests/rcp0125DocumentLayout.test.ts`
- `tests/documentPreviewParity.test.ts`

Verify the freeze at any time with `npm run verify:invoice-lock`.

## SCOPE LOCK — Invoice workspace FROZEN (2026-12-04)

> **DO NOT MODIFY** the invoice SPA or anything listed in
> `docs/frozen-invoice-workspace.lock.json` without **explicit user approval**.
> The user locked all invoice development on 2026-12-04 after the Dashboard
> landing, trade-in deductions and POS receipt-logo fixes were committed,
> pushed and deployed.

Frozen scope: everything under `invoice/` (source, assets, config and lockfile),
plus the workspace-level behaviour:
- opening `/` or any unknown invoice path lands on the Dashboard
- `/documents` remains the explicit register route
- a fresh sign-in always opens on the Dashboard
- trade-in is shown as a negative allowance and deducted from line/subtotal/total

Verify the freeze at any time with `npm run verify:invoice-workspace-lock`.
A hash mismatch means the lock was broken. To unlock, the user must explicitly
approve it, then update `docs/frozen-invoice-workspace.lock.json` with the new
SHA-256 hashes in the same change. Do not silently bypass this lock.

## SCOPE LOCK — POS receipt powered-by footer FROZEN (2026-11-27)

> **DO NOT MODIFY** the files listed in `docs/frozen-pos-receipt-footer.lock.json`
> without **explicit user approval**. The user locked this transit-matched footer
> on 2026-11-27:
>
> - `Powered by`
> - `PREYONE TECHNOLOGIES`
> - `www.preyone.com`
>
> The footer must keep appearing directly below the receipt thank-you line in
> the modal preview, browser print, downloaded PDF and WhatsApp PDF. Verify with
> `npm run verify:receipt-lock`. A hash mismatch or broken wiring means the lock
> was broken. Unlock only with explicit user approval, updating the manifest with
> the new SHA-256 hashes in the same change.

## SCOPE LOCK — Voucher security FROZEN (2026-12-09)

> **DO NOT MODIFY** the files listed in `docs/frozen-voucher-security.lock.json` without
> **explicit user approval**. The user locked this feature on 2026-12-09 after the
> signed-serials, shelf-life, verify-link and device-lock work was committed,
> pushed, deployed and verified in production (470/470 vouchers backfilled,
> signed verify 200, forged signature 403 with no detail leak).
>
> Frozen scope:
> - core logic (`src/services/voucherSecurity.ts`) — serials, HMAC signatures, shelf life, batch digest
> - device binding (`src/services/deviceBinding.ts`) — first-device primary lock, audited unbind
> - public verification (`src/routes/publicVerify.ts`) — signed voucher verify JSON + HTML on `wifi.preyone.com`
> - card painters (`src/services/voucherPngRenderer.ts`, `admin/src/utils/voucherCard.ts`) — persisted serial + verification QR
> - the lock/contract tests (`tests/voucherSecurity.test.ts`, `admin/src/test/voucherCardSecurity.test.ts`)
>
> Shared wiring (`src/db/migrate.ts`, `src/routes/admin.ts`, `src/routes/payments.ts`,
> `src/routes/auth.ts`, `src/index.ts`) is **not** in this lock, but changes there
> must preserve the contracts these files define — issued signatures depend on the
> exact signed payload, and `VOUCHER_SECURITY_SECRET` must not be introduced/rotated
> against already-issued vouchers (see `.env.example`).
>
> Verify the freeze at any time with `npm run verify:voucher-security-lock`. A hash
> mismatch means the lock was broken. To unlock, the user must explicitly approve
> it, then update `docs/frozen-voucher-security.lock.json` with the new SHA-256
> hashes in the same change. Do not silently bypass this lock.

## SCOPE LOCK — Admin console UNLOCKED for Global Settings Hub (2026-10-15)

> **Status change (2026-10-15):** The admin console was permanently frozen at the 12:00 2026-10-13
> state. The user has now **explicitly unlocked it** to host the new **Global Settings Hub**
> (`admin/src/pages/GlobalSettingsHub.tsx`, section `global-settings`). Admin console edits are
> permitted for this feature only. The admin **auth screens / sign-in / sign-up / 2FA and the
> `Login.css` template remain frozen** — do not touch them.

**Active focus:**
- **Global Settings Hub** (`admin/` — General, POS Hardware & Layout, Fast Food & KDS, Invoicing & Taxes)
- **Invoice system** (`invoice.preyone.com`) — **FROZEN 2026-12-04**; see the invoice workspace lock above
- **POS** (`pos.preyone.com`, `pos/` SPA, thermal printing, till)

### Starlink Customer Portal — UNLOCKED (2026-11-17)

- The Starlink customer portal (`starlink.preyone.com`, `/starlink/*`) is unlocked for a full revamp.
  Scope: `admin/src/starlink/*`, `admin/src/styles/StarlinkPortal.css`, `src/routes/starlink.ts`,
  `src/db/starlink.ts`, and the `/api/starlink/*` backend.
- Keep the dark neon Starlink palette (cyan `#00e5ff` / purple `#a855f7`).
- Packages (USD, monthly, source of truth `src/plans/starlinkPlans.ts`): Residential Lite $45,
  Residential Standard $65, Residential $77, Business Priority Lite $110, Business Priority $135,
  Business Priority Plus $235.
- Customer-facing copy must never name the payment gateway. Use "Preyone Payment". Internal identifiers
  and API paths (`/api/payments/pese/checkout`, `pese_reference`) are not user-visible copy.
- Payments use the same Pesepay gateway as the WiFi portal, with EcoCash, InnBucks and Omari.
- Still frozen: admin auth screens, sign-in/sign-up/2FA, and `Login.css`.

### Credentials (prod)
- **Web POS** `https://pos.preyone.com` — Prechard Muvirimi PIN `2468`; Lesly `1122`; Praise `3344`.
- **Invoice** `https://invoice.preyone.com` — `admin@preyone.com` / `Preyone2026!`.

### Host routing (`src/index.ts`)
- `admin.preyone.com` → `admin/dist` (LOCKED)
- `starlink.preyone.com` → `admin/dist` Starlink customer portal (UNLOCKED). Always serves the original customer portal — never redirected to the admin console, even for a signed-in Manager/CEO. The admin Starlink dashboard lives at `admin.preyone.com/#/ultranet/starlink` (tabs: overview, customers, applications, transactions, kits, plans); `admin.preyone.com/starlink/*` maps there, never to `/starlink/portal`.
- `transit.preyone.com` → `transit/dist` staff self-service portal (UNLOCKED). Uses `transit_users` session JWTs via `/api/transit/portal/*`, never admin cookies. Admin/operator transit management stays at `admin.preyone.com`.
- `app.preyone.com` → `app/dist` gateway (LOCKED)
- `pos.preyone.com` → `pos/dist` (POS till SPA — ACTIVE)
- `invoice.preyone.com` → invoice app (ACTIVE)
- `wifi.preyone.com` → captive portal
- `preyone.com` / `www` → `site/dist` main site
- `/api/*` works on any host; `/downloads/*` resolves via `storage/downloads` first.

### Shell quirks
- Use `curl.exe` not `curl`. PowerShell `<` redirection unsupported — write scripts to files, then `bash`.
- `git archive HEAD <paths> --output=<tar>` (needs `HEAD`; a bare path is "not a valid object name").
- The VPS runs compiled `dist/index.js`: after extracting source you MUST `npm run build` (tsc) on the
  server, then `pm2 restart preyone-portal --update-env`.

## CRITICAL: DO NOT MODIFY

The following files and flows are confirmed working and MUST NOT be changed without explicit user approval:

### Voucher Redemption Flow
- **`src/routes/auth.ts`** — `POST /api/auth/signup` handler (lines 42-192)
  - Voucher validation, user creation, session creation, WISPr profile creation
  - Phone/email are optional for quick voucher signup
  - Returns JSON with `redirectUrl` pointing to ext_login
  - Gateway params (`client_mac`, `login_url`, `ssid`, `nas_ip`, `nas_mac`, `url`) are read from
    **`req.query`**, NOT `req.body` — a POST that puts them in the body silently loses them
- User INSERTs (lines 131 and 360) MUST keep the partial-index predicate:
  `ON CONFLICT (email) WHERE email IS NOT NULL AND email != '' DO NOTHING`.
  A bare `ON CONFLICT (email)` cannot be inferred against the partial index
  `idx_users_email_unique` and makes **every** signup fail with `42P10`. This broke all
  redemption in production on 2026-10-04; see `tests/partialIndexConflict.test.ts`.

### Gateway Redirect Logic
- **`src/utils/redirect.ts`** — `buildRuijieSuccessUrl()` function (lines 38-112)
  - Redirects DIRECTLY to ext_login URL (not through /api/auth/extauth)
  - Sets `url`/`redirect` params to originalUrl (the URL user was trying to visit)
  - Also sets `next_url` (required by Ruijie WISPr), same value as `url`/`redirect`
  - DO NOT change this to redirect to success.html or any other URL

### CSP Configuration
- **`src/index.ts`** — `formAction: ["*"]` (line 38)
  - CRITICAL: allows form POSTs to gateway ext_login at 192.168.x.1:2060
  - DO NOT change to `'self'` — it will silently break internet access

### FreeRADIUS Config (on VPS)
- **WIRED UP AND VERIFIED (2026-10-04).** Both RADIUS paths proven end-to-end via `radclient`:
  - Unknown MAC → portal `404 session not found` → **Access-Reject**
  - Live voucher MAC → portal `200` → **Access-Accept**
- Config lives on the HOST at `/opt/preyone-infra/radius-config/` and is **bind-mounted** into the
  container (`clients.conf`, `mods-available/rest`, `mods-enabled/rest`, `sites-available/default`).
  Edit the host files, then `docker compose restart freeradius` from `/opt/preyone-infra`.
- `rlm_rest` requires the `freeradius-rest` package (Debian ships it separately from `freeradius`).
  It is now in `freeradius/Dockerfile` — without it radiusd fails with `Failed to link to module 'rlm_rest'`.
- `mods-available/rest` uses `connect_uri = "https://wifi.preyone.com"` (HTTPS; the container cannot
  reach the portal via `127.0.0.1` or port 5000). Authorize URI is
  `${..connect_uri}/api/radius/auth?username=%{User-Name}&mac=%{Called-Station-ID}`;
  accounting URI is `${..connect_uri}/api/radius/acct?mac=...&status=...&input=...&output=...&session=...`
- `rest` is the first module in the `authorize` section of `sites-available/default` (before `pap`,
  so it is not pre-empted). Gateway clients are still **commented out** pending the gateway WAN IP.
- Container runs `/usr/sbin/freeradius` (no `radiusd` binary exists); the healthcheck was fixed to
  `/usr/sbin/freeradius -C` and the container now reports `healthy`.
- Backups: `/opt/preyone-infra/backups/radius-20261004-090227/`
- Verify with `freeradius -C` (must exit 0) before restarting

### Gateway Config (EG105G-P)
- Auth Mode: External Portal / Web Authentication
- RADIUS: **158.220.118.91**:1812 (auth), :1813 (acct)  ← changed from stale `173.249.7.190`
- ext_login: port 2060
- Gateway must be rebooted after RADIUS config changes
- Gateway is currently still in **WiFiDog** mode (sends no `login_url`); WISPr not yet selected

## Architecture

```
Phone → Ruijie AP (WiFi) → EG105G-P Gateway → VPS (158.220.118.91)
                                    |
                              FreeRADIUS 3.2.1
                                    |
                              Node.js Portal (PM2)
                                    |
                              PostgreSQL
```

## Auth Flow (Working)
1. Phone connects → gateway intercepts HTTP → redirects to portal
2. User enters voucher → POST /api/auth/signup → session + WISPr created
3. Server returns ext_login URL → phone navigates to it
4. Gateway ext_login authorizes MAC → redirects to original URL
5. Gateway reboot → RADIUS auth → FreeRADIUS returns Accept → internet works

## Key Gotchas
1. CSP `formAction: 'self'` silently blocks POST to gateway ext_login
2. Gateway needs reboot after RADIUS config changes
3. portal.js `redirectToSuccess()` corrupts ext_login URLs (adds duplicate params)
4. ext_login `url`/`redirect` must be the ORIGINAL URL, not success.html
5. Ruijie AP `login_url` varies per AP model
6. FreeRADIUS auth requests come from gateway, not our portal

## VPS Access (production)

- SSH: `ssh -i ~/.ssh/id_opencode deploy@158.220.118.91`
- User `deploy` (key auth only, root login disabled). NOPASSWD sudo — use `sudo` for privileged ops.
- Fail2Ban on sshd: if banned, add your IP ASAP with `fail2ban-client set sshd addignoreip <ip>`.
- Ports: 22 SSH, 80/443 HTTP(S) behind nginx, 1812/1813 UDP RADIUS.

### Services on the VPS
| Service | Runs where | Port |
|---------|------------|------|
| Portal (PM2 `preyone-portal`) | `/opt/preyone-portal` | 5000 |
| PostgreSQL | Docker `preyone-db` | 5432 |
| Redis | Docker `preyone-redis` | 6379 |
| FreeRADIUS | Docker `preyone-radius` | 1812/1813 UDP |
| nginx | host | 80/443 (HTTPS via Certbot) |

### Deploy checklist (this project)
1. Build locally: `npm run build` (tsc)
2. Build admin SPA: `cd admin && npm install && npm run build` (vite)
3. Build site SPA: `cd site && npm install && npm run build && npm run optimize` (vite; sharp generates WebP/AVIF images)
4. Build transit portal SPA: `cd transit && npm install && npm run build` (vite)
5. Upload tarball of repo (exclude `.git`, `node_modules`, `android`, `bus-ticket-app`) → `/opt/preyone-portal`, extract (preserve `.env` + `node_modules`)
6. On VPS: `cd /opt/preyone-portal && npm run migrate && npm run build && cd site && npm install && npm run build && cd .. && cd transit && npm install && npm run build && cd .. && pm2 restart preyone-portal --update-env`
7. Verify: `curl -I https://preyone.com`, `curl -I https://preyone.com/sitemap.xml`, `curl -I https://wifi.preyone.com`, `curl -I https://transit.preyone.com`, `pm2 status`

> Note: preyone.com now serves the React SPA from `site/dist` (Express SPA fallback).
> `/sitemap.xml` and `/robots.txt` are generated by Express routes in `src/index.ts` —
> they are registered BEFORE the `app.get('*')` catch-all, do not move them below it.

### Server code conventions
- Migration: `npm run migrate` (src/db/migrate.ts) — NOT `npm run db:migrate`
- `.env` lives on the VPS at `/opt/preyone-portal/.env` — never print secrets, never commit
- DB: PostgreSQL `captive_portal`, user `postgres`, credentials only in `.env`
