# AGENTS.md — Preyone UltraNet Captive Portal

## Project Overview
Ruijie captive portal system for Preyone UltraNet Wi-Fi. Voucher-based internet access with gateway integration via RADIUS and ext_login.

## SCOPE LOCK — Preyone Home design genre FROZEN (2026-12-12)

> **DO NOT MODIFY** the files listed in `docs/frozen-home-genre.lock.json` without
> **explicit user approval**. The user locked the `homeautomate.preyone.com`
> "carbon control-room" design on 2026-12-12 after the electric-cyan/amber
> re-theme was deployed and verified end to end (landing, marketing, login,
> dashboard screenshots + live route/API checks).
>
> Frozen design system: carbon/graphite surfaces, electric cyan `#22d3ee`
> signal color, sky depth, amber `#ffb020` energy/warning accent, Space
> Grotesk display type + JetBrains Mono telemetry type (loaded in
> `homeautomate/index.html`). Error-state reds are intentionally outside the
> genre and must stay readable.
>
> Frozen scope:
> - `homeautomate/index.html` — boot loader, fonts, SEO/OG meta, AI widget
> - `homeautomate/src/main.tsx` — stylesheet load order (styles.css carries the
>   base theme body color/background; landing.css alone renders black text)
> - `homeautomate/src/styles.css` — dashboard/login theme tokens + genre layer
> - `homeautomate/src/landing.css` — public marketing surface + genre layer
> - `homeautomate/src/theme.ts` — runtime brand tokens applied to the dashboard
>
> Verify the freeze at any time with `npm run verify:home-genre-lock`.
> A hash mismatch means the lock was broken. To unlock, the user must explicitly
> approve it, then update `docs/frozen-home-genre.lock.json` with the new
> SHA-256 hashes in the same change. Do not silently bypass this lock.
> Functional (non-design) changes to other `homeautomate/src/*` files remain
> allowed but must preserve this palette/typography.

## SCOPE LOCK — Admin console UNLOCKED for Global Settings Hub (2026-10-15)

> **Status change (2026-10-15):** The admin console was permanently frozen at the 12:00 2026-10-13
> state. The user has now **explicitly unlocked it** to host the new **Global Settings Hub**
> (`admin/src/pages/GlobalSettingsHub.tsx`, section `global-settings`). Admin console edits are
> permitted for this feature only. The admin **auth screens / sign-in / sign-up / 2FA and the
> `Login.css` template remain frozen** — do not touch them.

**Active focus:**
- **Preyone 360 business-suite page** (`site/src/pages/BusinessAppsPage.tsx`, `/business-apps`) —
  plan, status and next steps in `docs/PHASE1-BUSINESS-SUITE.md`
- **Global Settings Hub** (`admin/` — General, POS Hardware & Layout, Fast Food & KDS, Invoicing & Taxes)
- **Invoice system** (`invoice.preyone.com`)
- **POS** (`pos.preyone.com`, `pos/` SPA, thermal printing, till)

### Credentials (prod)
- **Web POS** `https://pos.preyone.com` — Prechard Muvirimi PIN `2468`; Lesly `1122`; Praise `3344`.
- **Invoice** `https://invoice.preyone.com` — `admin@preyone.com` / `Preyone2026!`.

### Host routing (`src/index.ts`)
- `admin.preyone.com` / `starlink.preyone.com` → `admin/dist` (LOCKED)
- `app.preyone.com` → `app/dist` gateway (LOCKED)
- `pos.preyone.com` → `pos/dist` (POS till SPA — ACTIVE)
- `invoice.preyone.com` → invoice app (ACTIVE)
- `homeautomate.preyone.com` → `homeautomate/dist` (IoT dashboard SPA — ACTIVE; backend
  `src/routes/homeautomate.ts` + `src/services/iotHub.ts`, tables `iot_devices` /
  `iot_telemetry` / `iot_triggers` / `iot_events`)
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
7. **VPS `.env` MUST use `DB_HOST=127.0.0.1`, never `localhost`.** `localhost`
   resolves to `::1` first on that box. A system PostgreSQL 16 was installed
   on 2026-09-16 and once bound `[::1]:5432`, so the app connected to the
   *wrong* postgres and every login 500'd with `28P01 password
   authentication failed`. Fixed 2026-10-11 by pinning `127.0.0.1` (routes
   through docker-proxy to the real `preyone-db`) **and** masking the system
   postgres. Do not unmask `postgresql` / `postgresql@16-main` on the VPS; if
   you ever reinstall it, keep `DB_HOST=127.0.0.1`. Backups of the old value:
   `/opt/preyone-portal/.env.bak-20261011-124947`.
8. **Ruijie Cloud throttles hard: `{ code: 44, msg: "Too many requests" }`.**
   The tenant quota is small enough that per-worker/per-tab polling exhausts it.
   Rules added 2026-10-27:
   - `src/services/ruijieRoster.ts` is the only sanctioned way to read the
     roster. It stores one snapshot in the `ruijie_roster_cache` table
     (created by `npm run migrate`) shared by all PM2 workers, TTL
     `RUIJIE_ROSTER_TTL_MS` (default 120s), and **serves the last good
     snapshot stale** when the pull fails. Never call `getAllRuijieVouchers()`
     from a polling endpoint — use `getRuijieRoster()`.
   - Reads enter a 60s cooldown after a 44 (`RUIJIE_READ_COOLDOWN_MS`), so
     background sweeps stop hammering and let the quota recover.
   - Voucher minting retries 44s briefly (1.2s, 3.5s) and then falls back to the
     **pre-minted pool** (`claimPooledVoucherForStaff`); only when that tier's
     stock is empty does the sale return **429** with `retryable: true`. Never
     let a `RuijieApiError` reach the global handler, which masks every 5xx as
     "Internal server error" in production. Claims are committed immediately, so
     any request that aborts before creating the voucher row must give them back
     (`releasePooledVouchers`) — otherwise stock is stranded as `assigned`
     forever.
   - `GET /api/admin/voucher-analytics` never 502s on a throttle: it returns
     local vouchers with `degraded: true` / `usageKnown: false` so the
     consumption tab still renders.
9. **The Consumption tab order lives in two places and they must match.**
   `consumptionTier` / `sortConsumptionRows` in `src/routes/voucherAnalytics.ts`
   (server) and `consumptionTier` / `compareConsumptionRows` in
   `admin/src/components/wifi/VoucherConsumptionTab.tsx` (client, defensive).
   Five tiers, in order: critical/low 80%+ → exhausted 100% → ok → unlimited
   (online first, directly below OK) → idle/disabled/expired. Change both, and
   `tests/voucherMonitor.test.ts` + `admin/src/test/VoucherConsumptionTab.test.tsx`.
10. **The monthly revenue target has one canonical endpoint:
   `/api/admin/revenue-target`** (admin router; GET for any authed admin, POST +
   PUT gated by `company.admin`). It is implemented once in
   `src/services/revenueTarget.ts`; `/api/admin/reports/revenue-target` remains
   as an alias and delegates to the same helpers. The value is a `settings` key
   (`monthly_revenue_target`), never a column — do not add a schema field. The
   Dashboard, My Sales and Settings cards all read this path, so a saving bug
   there shows up as "0% / no target set" on the Dashboard. When nothing is
   configured the Dashboard gauge falls back to `DEFAULT_REVENUE_TARGET = 500`
   in `admin/src/pages/Dashboard.tsx` — a display default only, never written.
11. **Customers redeem at `POST /api/portal/redeem`, not `/api/auth/signup`.**
   Signup carries `signupLimiter` = 10 requests / 15 min **per IP**, and every
   guest on a hotspot shares one NAT IP, so the 11th customer of the day got
   "Too many requests, please try again later" — read as "voucher rejected".
   The portal route resolves the PIN against the local `vouchers` table inside
   one transaction (`src/models/voucher.ts`), makes **zero outbound calls**, and
   is limited on failed attempts only (`skipSuccessfulRequests`, 60/min per IP,
   `PORTAL_REDEEM_FAIL_LIMIT_PER_MIN`). Do not add a Ruijie read/mint to it, and
   do not re-point `public/js/portal.js` at signup — it only falls back there
   when the route is missing (404/405) or a proxy is down (501/502/503/504).
   `/api/portal/` is in `RATE_LIMIT_EXEMPT` for the same NAT reason as `/api/auth/`.
   The one upstream touch point is a **post-response, fire-and-forget** MAC
   authorisation (`src/services/ruijieAuthorize.ts`, lazily imported *after*
   `res.json`): 5s timeout, never throws, skipped while the sync breaker is open
   or the pacing window is full, and parked for 15 minutes after a hard rejection.
   `RUIJIE_AUTHORIZE_ON_REDEEM=false` turns it off. The redemption itself still
   answers from local Postgres only — keep it that way.
   The same transaction also writes `active_sessions` (per-device ledger) and
   stamps `vouchers.client_mac` / `client_ip`; `vouchers.status` is still
   **derived** from `used_count`/`max_uses`, never stored.
12. **All background Ruijie calls go through `src/services/ruijieSync.ts`.**
   `throttledRuijieCall()` paces them (>= 6s apart, <= 11/min) and a circuit
   breaker opens for 120s after 3 consecutive throttles (`code 44`, HTTP 429/503
   or a "too many requests" message). `RuijieCircuitOpenError` extends
   `RuijieApiError` with code 44 so existing `isRateLimitError()` branches catch
   it. `voucherPool.refillVoucherPool()` never throws on a throttle: it returns
   `degraded: true` and stops, and `syncVoucherPoolStock()` is the monitor tick
   that only refills a tier at/below `VOUCHER_POOL_LOW_WATERMARK`.
13. **The package catalogue is `src/config/packages.ts`, and it is the seed for
   `packages`.** `npm run migrate` inserts every entry with
   `ON CONFLICT (tier_name) DO NOTHING`. Adding a tier = append it there (never
   rename an existing `tierName` — live vouchers, `voucher_profiles` and
   historical payments key on it). `prePromo_Monthly` is flagged
   `ceoExclusive`: `POST /api/admin/vouchers`, `/vouchers/bulk` and
   `/vouchers/request-approval` answer **403 `ceoOnly: true`** for any non-CEO,
   `POST /api/payments/initiate` refuses it, and every mint picker filters it
   through `admin/src/utils/packages.ts`. Package create/edit also provisions
   the matching Ruijie Cloud User Group (`src/services/ruijieUserGroups.ts`):
   the desired policy is cached in `ruijie_user_group_sync` and pushed through
   `throttledRuijieCall()` on a fire-and-forget call, so a throttled tenant
   degrades to `pending` and never fails the save. Run `npm run migrate` before
   the first package save after deploying — the cache table is new.
   A package is only *sellable* once `voucher_profiles` has an active row
   (`ruijie_user_group_id` + the group's `authProfileId`), otherwise every mint
   fails with `no active Ruijie Cloud profile mapping`. Tiers inserted by
   `npm run migrate` never pass through the package API, so after seeding run
   `npm run sync:ruijie-mappings` (idempotent, maps by exact group name, paced by
   the same queue). The provisioning service reconciles the mapping for
   groups that already exist in Ruijie instead of creating duplicates.

## VPS Access (production)

- SSH: `ssh -i ~/.ssh/id_opencode deploy@158.220.118.91`
- User `deploy` (key auth only, root login disabled). NOPASSWD sudo — use `sudo` for privileged ops.
- Fail2Ban on sshd: if banned, add your IP ASAP with `fail2ban-client set sshd addignoreip <ip>`.
- Ports: 22 SSH, 80/443 HTTP(S) behind nginx, 1812/1813 UDP RADIUS.

### Services on the VPS
| Service | Runs where | Port |
|---------|------------|------|
| Portal (PM2 `preyone-portal`) | `/opt/preyone-portal` | 5000 |
| PostgreSQL | Docker `preyone-db` | 5432 (bound to `127.0.0.1` only) |
| Redis | Docker `preyone-redis` | 6379 |
| FreeRADIUS | Docker `preyone-radius` | 1812/1813 UDP |
| nginx | host | 80/443 (HTTPS via Certbot) |

### Deploy checklist (this project)
1. Build locally: `npm run build` (tsc)
2. Build admin SPA: `cd admin && npm install && npm run build` (vite)
3. Build site SPA: `cd site && npm install && npm run build && npm run optimize` (vite; sharp generates WebP/AVIF images)
3b. Build home-automation SPA: `cd homeautomate && npm install && npm run build` → upload
   `homeautomate/dist` to `/opt/preyone-portal/homeautomate/dist`. This bundle is git-ignored, so a
   normal repo tarball will NOT include it — a missing bundle makes `homeautomate.preyone.com`
   answer **503 "Home Automation build not found"** even though the API and DB tables are live
   (fixed 2026-11-04).
   - Portal CSS is generated: `npm run build:portal-css` concatenates `public/css/portal/*.css`
     into `public/css/portal.css`. **Never hand-edit the generated file** — the deploy rebuild
     drops it (`tests/portalAssets.test.ts` fails if the two diverge).
4. Upload tarball of repo (exclude `.git`, `node_modules`, `android`, `bus-ticket-app`) → `/opt/preyone-portal`, extract (preserve `.env` + `node_modules`)
   - **Never build the file list from `git ls-files`.** `.gitignore` contains `dist/`, so every Vite
     build artifact (`admin/dist/assets/*`, `site/dist/*`, `pos/dist/*`) is invisible to git and gets
     silently dropped. On 2026-10-14 that shipped an `index.html` referencing a bundle that was never
     uploaded — Express's SPA fallback answered `200` with HTML instead of a 404, so `admin.preyone.com`
     looked alive but could not boot. Use `tar --exclude` (`git`, `node_modules`, `android`,
     `bus-ticket-app`) on the working tree; if in doubt, upload `admin/dist` as its own archive.
   - **Always `--exclude=.env` too.** On 2026-10-15 a tarball built without it extracted the local
     dev `.env` over production (checksum `8dd1d520…` → `61e477db…`, restored from
     `.env.bak-20261014-231653`). Also exclude `public/downloads` (61 MB APK), `site/dist` and
     `admin/dist/downloads` to keep the archive small — but KEEP `admin/dist/assets`.
5. On VPS: `cd /opt/preyone-portal && npm run build && npm run migrate && cd site && npm install && npm run build && cd .. && pm2 restart preyone-portal`
   - `npm run migrate` is idempotent and must run BEFORE `pm2 restart` whenever the schema changed —
     the new code hits new tables on its first request. A tokenize pass is safe: new tables/columns
     are `IF NOT EXISTS`.
6. Verify: `curl -I https://preyone.com`, `curl -I https://preyone.com/sitemap.xml`, `curl -I https://wifi.preyone.com`, `curl -I https://admin.preyone.com`, `pm2 status`
   - **Check the admin bundle is real JS, not the SPA fallback**:
     `J=$(curl -s https://admin.preyone.com/ | grep -oE 'assets/index-[^"]+\.js' | head -1); curl -s "https://admin.preyone.com/$J" | head -c 40`
     — getting `<!DOCTYPE` means the asset is missing and the fallback is hiding it. Also grep that
     bundle for a known string from the current UI.

> Note: preyone.com now serves the React SPA from `site/dist` (Express SPA fallback).
> `/sitemap.xml` and `/robots.txt` are generated by Express routes in `src/index.ts` —
> they are registered BEFORE the `app.get('*')` catch-all, do not move them below it.

### Server code conventions
- Migration: `npm run migrate` (src/db/migrate.ts) — NOT `npm run db:migrate`
- `.env` lives on the VPS at `/opt/preyone-portal/.env` — never print secrets, never commit
- DB: PostgreSQL `captive_portal`, user `postgres`, credentials only in `.env`
