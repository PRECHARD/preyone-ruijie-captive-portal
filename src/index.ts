import dotenv from 'dotenv';
import path from 'path';
dotenv.config({ path: path.resolve(__dirname, '../.env') });
import 'express-async-errors';
import express, { type NextFunction } from 'express';
import cors from 'cors';
import compression from 'compression';
import cookieParser from 'cookie-parser';
import morgan from 'morgan';
import fs from 'fs';
import { createServer } from 'http';

import { authRouter } from './routes/auth';
import { adminRouter } from './routes/admin';
import { posRouter } from './routes/pos';
import { adminAuthRouter } from './routes/adminAuth';
import { paymentsRouter, startPaymentReconciliation } from './routes/payments';
import { subscriptionRouter } from './routes/subscription';
import { budgetRouter } from './routes/budget';
import { siteInvoicesRouter } from './routes/siteInvoices';
import { gatewayRouter, connectAuthRouter } from './routes/gateway';
import { transitRouter } from './routes/transit';
import { transitWebRouter } from './routes/transitWeb';
import { transitPortalRouter } from './routes/transitPortal';
import { systemAdminRouter } from './routes/systemAdmin';
import { starlinkRouter } from './routes/starlink';
import { starlinkAdminRouter } from './routes/starlinkAdmin';
import { homeAutomateRouter } from './routes/homeautomate';
import { homeLeadsRouter } from './routes/homeLeads';
import { homeSignupRouter } from './routes/homeSignup';
import { marketingRouter } from './routes/marketing';
import { ruijieRouter } from './routes/ruijie';
import { currencyRouter } from './routes/currency';
import { accountingRouter } from './routes/accounting';
import { portalRouter } from './routes/portal';
import { alertsRouter } from './routes/alerts';
import { usageRouter } from './routes/usage';
import { customerApiRouter } from './routes/customerApi';
import { voucherAnalyticsRouter } from './routes/voucherAnalytics';
import { reportsRouter } from './routes/reports';
import { publicVerifyRouter, redirectDocumentVerifyShort, renderDocumentVerifyLookup, renderDocumentVerifyPage, renderVoucherVerifyPage, voucherPageLimiter } from './routes/publicVerify';
import { aiSupportRouter } from './routes/aiSupport';
import { ensureKnowledgeSchema } from './db/knowledge';
import { ensureHomeSchema } from './db/ensureHomeSchema';
import { startVoucherMonitor } from './services/voucherMonitorService';
import { startPendingPaymentMonitor } from './services/pendingPaymentMonitor';
import { startCeoNoticeDispatcher } from './services/ceoNoticeService';
import { startVoucherPoolWorker } from './services/voucherPool';
import { startSupportInboxWorker } from './services/supportInbox';
import { brevoWebhookRouter } from './routes/brevoWebhook';
import { startRuijieVoucherStatusWorker } from './services/ruijieVoucherStatusSync';
import { startReportScheduler } from './services/scheduler';
import { ensureStarlinkSchema } from './db/starlink';
import { serveSpaBundle, spaDistDir } from './utils/spaHost';
import { homeRobotsTxt, homeSitemapXml, injectHomeSeo, normalizeHomePath } from './utils/homeSeo';
import { starlinkAdminRedirect } from './utils/starlinkAdminEntry';
import { errorHandler } from './middleware/errorHandler';
import { maintenanceCheck } from './middleware/maintenanceMode';
import { scheduleSessionCleanup } from './services/sessionCleanup';
import { ensureVoucherRuijieSchema, startRuijieAccountingPolling } from './services/ruijieService';
import { startHomeTelemetryRetention } from './jobs/homeTelemetryRetention';
import { scheduleAccessLogCleanup } from './services/accessLogCleanup';
import { scheduleHandoverReminders } from './services/handoverReminder';
import { attachHomeAutomationSocket } from './services/iotHub';
import { scheduleSubscriptionCron } from './jobs/subscriptionCron';
import { scheduleStarlinkRenewals } from './jobs/starlinkRenewals';
import {
  adminApiRateLimit,
  apiRateLimit,
  helmetMiddleware,
  sanitizeRequest,
  securityHeaders,
} from './middleware/security';

const app = express();
const PORT = process.env.PORT ?? 3000;

// Behind nginx/Cloudflare the real client IP must come from trusted proxy headers.
// TRUST_PROXY controls Express trust proxy (number of hops, true/false, or subnet list).
// Default 1 preserves the existing single-hop nginx setup; set TRUST_PROXY=2 (or a
// trusted proxy list) when Cloudflare sits in front of nginx so req.ip is the client.
const trustProxyEnv = process.env.TRUST_PROXY;
const trustProxy: string | number | boolean =
  trustProxyEnv === undefined
    ? 1
    : trustProxyEnv === 'true'
      ? true
      : trustProxyEnv === 'false'
        ? false
        : Number.isFinite(Number(trustProxyEnv))
          ? Number(trustProxyEnv)
          : trustProxyEnv;
app.set('trust proxy', trustProxy);

// Security headers (CSP + HSTS/nosniff/frameguard) live in one audited module:
// src/middleware/security.ts. `formAction: ['*']` MUST stay — the captive
// portal posts to the Ruijie gateway on a private LAN address.
app.use(helmetMiddleware);
app.use(securityHeaders);
// Cross-subdomain CORS: reflect only Preyone origins so the SSO cookie can be
// sent (credentials) without opening the API up to third-party sites.
const PREYONE_ORIGIN_RE = /^https:\/\/(?:[a-z0-9-]+\.)*preyone\.com(\/|$)/i;
const isDevOrigin = (origin: string) =>
  process.env.NODE_ENV !== 'production' &&
  /^https?:\/\/(?:localhost|127\.0\.0\.1)(?::\d+)?(\/|$)/.test(origin);
app.use(
  cors({
    origin(origin, callback) {
      if (!origin) return callback(null, false);
      if (PREYONE_ORIGIN_RE.test(origin) || isDevOrigin(origin)) return callback(null, origin);
      return callback(null, false);
    },
    credentials: true,
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization', 'X-Requested-With'],
    maxAge: 86400,
  })
);
app.use(compression());
app.use(morgan('combined'));
app.use(
  express.json({
    limit: '5mb',
    verify: (req: any, _res: any, buf: Buffer) => {
      // Preserve the raw body so the payment webhook can hash it.
      (req as any).rawBody = buf;
    },
  })
);
app.use(express.urlencoded({ extended: true }));
app.use(cookieParser());

// Recursive input sanitisation (control chars, prototype pollution) and the
// baseline API rate limit. Captive-portal guest traffic and payment webhooks are
// exempt — see src/middleware/security.ts.
app.use(sanitizeRequest);
app.use('/api', apiRateLimit);
app.use('/api/admin', adminApiRateLimit);

// Strict content-type enforcement on the mutating admin/POS/subscription
// surfaces: every one of these routes is JSON-only by contract, so a request
// that is not application/json is rejected before it reaches the handler.
function requireJson(req: Request, res: Response, next: NextFunction): void {
  if (['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method)) {
    const ct = String((req.headers as any)['content-type'] || '').toLowerCase();
    if (!ct.includes('application/json')) {
      (res as any).status(415).json({ error: 'Content-Type must be application/json' });
      return;
    }
  }
  next();
}
app.use('/api/admin', requireJson as any);
app.use('/api/pos', requireJson as any);
app.use('/api/subscription', requireJson as any);

app.get('/api/health', (_req, res) => {
  res.json({ ok: true, service: 'preyone-portal', ts: new Date().toISOString() });
});

// ── Gateway routes (work on any host, registered before subdomain routing) ──
app.use(gatewayRouter);

// The firmware's own base path. Observational: logs what it calls and answers
// only the heartbeat, so everything else still falls through to the SPA below.
// Must stay above the app.get('*') catch-all or the log would never fire.
app.use('/connectAuth', connectAuthRouter);

// WISPr XML helper — tells Apple/iOS that this is a captive portal
function wisprXml(loginUrl: string): string {
  return `<?xml version="1.0" encoding="UTF-8"?>
<WISPAccessGatewayParam xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xsi:noNamespaceSchemaLocation="http://www.wi-fi.org/files/wispr/WISPr-1.0.xsd">
  <Redirect>
    <AccessProcedure>1.0</AccessProcedure>
    <AccessLocation>Preyone UltraNet Wi-Fi</AccessLocation>
    <LoginURL>${escapeXml(loginUrl)}</LoginURL>
    <MessageType>100</MessageType>
    <ResponseCode>0</ResponseCode>
  </Redirect>
</WISPAccessGatewayParam>`;
}
function escapeXml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;');
}

const IMAGE_MIME: Record<string, string> = {
  '.avif': 'image/avif',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.ico': 'image/x-icon',
  '.bmp': 'image/bmp',
  '.tif': 'image/tiff',
  '.tiff': 'image/tiff',
};

const optimizedImageStaticOptions = {
  setHeaders: (res: express.Response, filePath: string) => {
    const ext = path.extname(filePath).toLowerCase();
    const type = IMAGE_MIME[ext];
    if (type) {
      // Express's bundled mime table predates .avif/.webp in some installs; be
      // explicit so `nosniff` browsers still decode modern formats.
      res.setHeader('Content-Type', type);
      res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
    }
  },
};

// ── SEO routes ────────────────────────────────────────────────
// Registered BEFORE the subdomain router and the `app.get('*')`
// catch-all so crawlers always receive the raw XML / plain text.

const SITEMAP_URLS = [
  { loc: 'https://preyone.com/', changefreq: 'weekly', priority: '1.0' },
  { loc: 'https://preyone.com/about', changefreq: 'monthly', priority: '0.8' },
  { loc: 'https://preyone.com/services', changefreq: 'monthly', priority: '0.8' },
  { loc: 'https://preyone.com/portfolio', changefreq: 'monthly', priority: '0.8' },
  { loc: 'https://preyone.com/payment', changefreq: 'monthly', priority: '0.9' },

];

app.get('/sitemap.xml', (req, res) => {
  if (req.hostname === 'homeautomate.preyone.com') {
    res.type('application/xml').setHeader('Cache-Control', 'public, max-age=3600');
    res.send(homeSitemapXml());
    return;
  }
  res.type('application/xml');
  const lastmod = new Date().toISOString().slice(0, 10);
  const urls = SITEMAP_URLS.map(
    (u) => `  <url>\n    <loc>${u.loc}</loc>\n    <lastmod>${lastmod}</lastmod>\n    <changefreq>${u.changefreq}</changefreq>\n    <priority>${u.priority}</priority>\n  </url>`
  ).join('\n');
  res.send(
    `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls}\n</urlset>\n`
  );
});

app.get('/robots.txt', (req, res) => {
  res.setHeader('Content-Type', 'text/plain');
  if (req.hostname === 'homeautomate.preyone.com') {
    res.send(homeRobotsTxt());
    return;
  }
  res.send('User-agent: *\nAllow: /\n\nSitemap: https://preyone.com/sitemap.xml\n');
});

// OTP clipboard helper. Mail clients (Gmail, Outlook, iOS Mail, Samsung Email)
// strip <script> from message bodies, so a copy button inside the email can
// never touch the clipboard. This hosted page is the one place a real copy can
// happen, on every platform. The code travels in the URL fragment, which
// browsers never send to the server, so it cannot land in access logs,
// Referer headers or a link scanner's cache.
const COPY_CODE_PAGE = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<meta name="robots" content="noindex,nofollow">
<meta name="referrer" content="no-referrer">
<title>Copy your Preyone code</title>
<style>
  :root { color-scheme: dark; }
  * { box-sizing: border-box; -webkit-tap-highlight-color: transparent; }
  body { margin: 0; min-height: 100vh; display: flex; align-items: center; justify-content: center; padding: 24px;
         background: #050505; color: #f8fbff;
         font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Arial, sans-serif; }
  .card { width: 100%; max-width: 430px; background: #0a0d17; border: 1px solid #1c2438; border-radius: 18px;
          padding: 30px 22px 26px; text-align: center; box-shadow: 0 18px 60px rgba(0,0,0,.55); }
  .brand { font-size: 11px; letter-spacing: .18em; text-transform: uppercase; color: #8b93a7; }
  h1 { margin: 12px 0 6px; font-size: 21px; line-height: 1.3; }
  .sub { margin: 0; font-size: 14px; line-height: 1.55; color: #94a3b8; }
  .code { margin: 22px 0; padding: 20px 8px 20px 18px; border-radius: 14px; background: #111827; border: 1px solid #263049;
          font-family: 'SFMono-Regular', Consolas, Menlo, monospace; font-size: 42px; font-weight: 700;
          letter-spacing: .22em; user-select: all; -webkit-user-select: all; word-break: break-all; }
  .code.ok { background: #0f2118; border-color: #2f7d4f; }
  button { width: 100%; border: 0; border-radius: 12px; padding: 17px; font-size: 16px; font-weight: 700; color: #fff;
           background: #6a0dad; background-image: linear-gradient(135deg,#6a0dad,#ff00ff); cursor: pointer;
           font-family: inherit; -webkit-appearance: none; appearance: none; touch-action: manipulation; }
  button:active { transform: translateY(1px); }
  button.done { background-image: none; background: #1f7a4d; }
  .status { margin: 14px 0 0; font-size: 12.5px; line-height: 1.55; color: #64748b; }
  .foot { margin: 20px 0 0; font-size: 11px; line-height: 1.5; color: #475569; }
</style>
</head>
<body>
<main class="card">
  <div class="brand">Preyone UltraNet</div>
  <h1>Your sign-in code</h1>
  <p class="sub">Tap Copy code to copy it, then paste it on the sign-in screen.</p>
  <div class="code" id="code" aria-live="polite">&mdash;&mdash;&mdash;&mdash;&mdash;&mdash;</div>
  <button id="copy" type="button">Copy code</button>
  <p class="status" id="status" aria-live="polite">If copying is blocked, press and hold the code above and choose Copy.</p>
  <p class="foot">This code expires in 15 minutes. You can close this page.</p>
</main>
<script>
(function () {
  var raw = (location.hash || '').replace(/^#/, '');
  var code = raw.replace(/[^0-9A-Za-z]/g, '').slice(0, 12);
  var el = document.getElementById('code');
  var btn = document.getElementById('copy');
  var status = document.getElementById('status');

  function setCode(next) {
    code = next;
    el.textContent = next;
    el.className = 'code';
    btn.className = '';
    btn.textContent = 'Copy code';
    status.textContent = 'If copying is blocked, press and hold the code above and choose Copy.';
  }

  if (code) {
    setCode(code);
  } else {
    status.textContent = 'Open this page from the "Copy code" button in your email.';
  }

  // Works on iPhone/iPad Safari and in-app browsers where the async
  // clipboard API is unavailable or denied.
  function legacyCopy(text) {
    var ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.top = '0';
    ta.style.left = '0';
    ta.style.width = '1px';
    ta.style.height = '1px';
    ta.style.padding = '0';
    ta.style.border = '0';
    ta.style.outline = 'none';
    ta.style.boxShadow = 'none';
    ta.style.background = 'transparent';
    ta.style.fontSize = '16px';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    var ok = false;
    try {
      ta.focus();
      ta.select();
      if (/ipad|iphone|ipod/i.test(navigator.userAgent)) {
        ta.contentEditable = 'true';
        ta.readOnly = false;
        var range = document.createRange();
        range.selectNodeContents(ta);
        var sel = window.getSelection();
        sel.removeAllRanges();
        sel.addRange(range);
        ta.setSelectionRange(0, 999999);
      } else {
        ta.setSelectionRange(0, text.length);
      }
      ok = document.execCommand('copy');
    } catch (e) {
      ok = false;
    }
    document.body.removeChild(ta);
    return ok;
  }

  function manual() {
    try {
      var range = document.createRange();
      range.selectNodeContents(el);
      var sel = window.getSelection();
      sel.removeAllRanges();
      sel.addRange(range);
      status.textContent = 'Press and hold the highlighted code, then choose Copy.';
    } catch (e) {
      status.textContent = 'Press and hold the code above, then choose Copy.';
    }
  }

  function done() {
    btn.textContent = 'Copied';
    btn.className = 'done';
    el.className = 'code ok';
    status.textContent = 'Copied. Paste it on the sign-in screen.';
    if (navigator.vibrate) { try { navigator.vibrate(30); } catch (e) {} }
  }

  function writeClipboard() {
    var pending;
    try {
      pending = navigator.clipboard.writeText(code);
    } catch (e) {
      pending = null;
    }
    return pending && typeof pending.then === 'function' ? pending : null;
  }

  function copy() {
    if (!code) { return; }
    if (navigator.clipboard && navigator.clipboard.writeText) {
      var pending = writeClipboard();
      if (pending) {
        pending.then(done, function () {
          if (legacyCopy(code)) { done(); } else { manual(); }
        });
        return;
      }
    }
    if (legacyCopy(code)) { done(); } else { manual(); }
  }

  // Try to copy the moment the page opens. Most browsers only allow this
  // after a tap, in which case the Copy code button below completes it.
  function autoCopy() {
    if (!code) { return; }
    if (navigator.clipboard && navigator.clipboard.writeText) {
      var pending = writeClipboard();
      if (pending) {
        pending.then(done, function () {
          if (legacyCopy(code)) { done(); }
        });
        return;
      }
    }
    if (legacyCopy(code)) { done(); }
  }

  btn.addEventListener('click', copy);
  window.addEventListener('hashchange', function () {
    var next = (location.hash || '').replace(/^#/, '').replace(/[^0-9A-Za-z]/g, '').slice(0, 12);
    if (next) {
      setCode(next);
      autoCopy();
    }
  });

  if (code) {
    autoCopy();
  }
})();
</script>
</body>
</html>`;

app.get('/copy-code', (_req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('X-Robots-Tag', 'noindex, nofollow');
  res.type('html').send(COPY_CODE_PAGE);
});

// PWA usage portal. Registered BEFORE the subdomain middleware so it resolves
// on every host — the wifi.preyone.com branch ends in a sendFile fallback that
// never calls next(), which would shadow a later route and serve the captive
// landing page at /data instead of the usage page.
//
// It must not carry X-Captive-Portal: that header makes browsers treat the
// page as a portal interstitial and suppress beforeinstallprompt, so the
// install button would never appear. Cache-Control is no-cache (not no-store)
// because the service worker is allowed to cache the shell; only the usage
// payload is live.
app.get('/data', (_req, res) => {
  res.setHeader('Cache-Control', 'no-cache');
  res.sendFile(path.join(__dirname, '..', 'public', 'data.html'));
});

// Advertise /connect (voucher form) rather than /login (account sign-in), so OS
// captive-portal detection drops a phone straight onto the redemption page.
const portalLoginUrl = 'http://wifi.preyone.com/connect?gw=true';

// Captive portal detection — serves WISPr XML so Apple/Android/Windows
// devices detect the captive portal and show the OS-level login popup.
// These must be BEFORE the subdomain middleware so they're not caught by static serving.
app.get('/generate_204', (_req, res) => {
  res.redirect('/login?gw=true');
});
app.get('/hotspot-detect.html', (_req, res) => {
  res.set('Content-Type', 'text/xml');
  res.send(wisprXml(portalLoginUrl));
});
app.get('/ncsi.txt', (_req, res) => {
  res.set('Content-Type', 'text/xml');
  res.send(wisprXml(portalLoginUrl));
});
app.get('/connecttest.txt', (_req, res) => {
  res.set('Content-Type', 'text/xml');
  res.send(wisprXml(portalLoginUrl));
});
app.get('/wispr', (_req, res) => {
  res.set('Content-Type', 'text/xml');
  res.send(wisprXml(portalLoginUrl));
});

// ── Shared brand assets ───────────────────────────────────────
// Company logos, invoice marks and email artwork all live in
// `public/images` and are referenced as `/images/<file>` from every SPA. Only
// the captive portal + main site ever mounted a static tree, so on invoice /
// POS / home-automate a missing `/images` mount fell through to that host's SPA
// fallback and answered `200 text/html` — the browser then rendered a broken
// image (and the Settings preview looked empty). Serve the real files from
// every host, and answer a real 404 (never index.html) when one is absent.
//
// Each SPA also ships its own design artwork in `<app>/dist/images`, so the
// roots are layered in order: company uploads first, then the bundles' own
// images. `express.static` calls `next()` on a miss, so the next root gets a
// turn and the traversal/range/mime handling stays stock.
const imageRoots = [
  path.join(__dirname, '..', 'public', 'images'),
  path.join(__dirname, '..', 'admin', 'dist', 'images'),
  path.join(__dirname, '..', 'site', 'dist', 'images'),
  path.join(__dirname, '..', 'homeautomate', 'dist', 'images'),
];
for (const root of imageRoots) {
  app.use(
    '/images',
    express.static(root, {
      dotfiles: 'ignore',
      index: false,
      ...optimizedImageStaticOptions,
    })
  );
}
app.use('/images', (_req, res) => {
  res.status(404).type('text/plain').send('Image not found');
});

// ── Public document verification ──
// Registered before the subdomain router so the same URL works on every
// Preyone host (and on the canonical preyone.com domain printed on documents).
// Signed WiFi voucher verification — registered FIRST so /verify/voucher/…
// never resolves as a document code, and before host routing so the printed
// wifi.preyone.com links work on every host. Read-only (see publicVerify.ts).
app.get('/verify/voucher/:code', voucherPageLimiter, renderVoucherVerifyPage);
app.get('/verify', renderDocumentVerifyLookup);
app.get('/verify/:code', renderDocumentVerifyPage);
app.get('/v/:code', redirectDocumentVerifyShort);

// Embeddable support widget. Registered before host routing so app.preyone.com
// (which serves app/dist, not public/) still exposes the documented URL, and
// every other portal can load the same file without a SPA rebuild.
function sendAiWidget(req: express.Request, res: express.Response): void {
  const file = req.path.endsWith('.js') ? 'ai-widget.js' : 'ai-widget-test.html';
  if (file.endsWith('.js')) {
    res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
    res.setHeader('Cache-Control', 'public, max-age=300');
    res.setHeader('Access-Control-Allow-Origin', '*');
  } else {
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache');
  }
  res.sendFile(path.join(__dirname, '..', 'public', file));
}
app.get('/ai-widget.js', sendAiWidget);
app.get('/ai-widget-test.html', sendAiWidget);

// ── Subdomain-based routing ──
app.use((req, res, next) => {
  const host = req.hostname;

  // API routes always work regardless of subdomain
  if (req.path.startsWith('/api/')) return next();

  // APK download at /downloads/*.
  //
  // `app-release.apk` is a SYMLINK into ../storage/downloads, pointing at the
  // currently promoted build. express.static (via `send`) refuses to follow
  // symlinks, and the admin SPA fallback answers every unmatched path with
  // index.html — so a broken or missing link silently served the SPA shell with
  // a 200 and text/html. A user tapping "Download" then got an unopenable file
  // with no error. This resolves the real path and, crucially, verifies the
  // target is a real file before serving it, so a dangling link now returns 404
  // instead of a fake 200.
  if (req.path.startsWith('/downloads/')) {
    const rel = req.path.replace(/^\/+/, '');
    // storage/downloads is the source of truth; admin/dist/downloads is a
    // symlink into it. The symlink is NOT relied upon because `vite build`
    // empties admin/dist, silently destroying it — that is how the live
    // download regressed to serving index.html. Both are checked, storage
    // first, so a rebuild cannot break the download.
    const candidates = [
      path.join(__dirname, '..', 'storage', rel),
      path.join(__dirname, '..', 'admin', 'dist', rel),
    ];
    for (const candidate of candidates) {
      if (!fs.existsSync(candidate)) continue;
      const real = fs.realpathSync(candidate);
      if (fs.existsSync(real) && fs.statSync(real).isFile()) {
        res.setHeader('Cache-Control', 'no-cache');
        return res.sendFile(real);
      }
    }
    res.status(404).type('text/plain').send('Download not available.');
    return;
  }

  // Admin Starlink management must not fall through into the customer portal.
  // /starlink/portal on the admin host (and a signed-in manager on
  // starlink.preyone.com) used to boot the customer shell, which rewrote the
  // URL to /starlink/portal and hid the designed dashboard tabs.
  const starlinkAdminTarget = starlinkAdminRedirect(req);
  if (starlinkAdminTarget) {
    res.redirect(302, starlinkAdminTarget);
    return;
  }

  // admin.preyone.com → serve admin SPA static + fallback
  if (host === 'admin.preyone.com') {
    const adminDist = path.join(__dirname, '..', 'admin', 'dist');
    if (fs.existsSync(adminDist)) {
      // no-cache on .html is essential: browsers heuristically cache an
      // un-headered index.html and keep loading the OLD hashed JS/CSS after
      // a deploy — that is exactly how the aurora login "reverted". Covers
      // both express.static serving / → index.html AND the SPA fallback
      // below. Hashed assets pass through untouched.
      const noCacheHtml = (res: express.Response, filePath: string) => {
        if (filePath.endsWith('.html')) {
          res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
        }
      };
      const adminStatic = express.static(adminDist, { setHeaders: noCacheHtml });
      return adminStatic(req, res, () => {
        // SPA fallback: serve index.html for all non-file paths
        noCacheHtml(res, 'index.html');
        res.sendFile(path.join(adminDist, 'index.html'));
      });
    }
    return res.status(503).send('Admin build not found');
  }

  // starlink.preyone.com → Starlink customer portal (admin SPA bundle; the
  // SPA branches to the portal on /starlink/* paths — see admin/src/main.tsx).
  if (host === 'starlink.preyone.com') {
    const adminDist = path.join(__dirname, '..', 'admin', 'dist');
    if (fs.existsSync(adminDist)) {
      const adminStatic = express.static(adminDist);
      return adminStatic(req, res, () => {
        res.sendFile(path.join(adminDist, 'index.html'));
      });
    }
    return res.status(503).send('Starlink portal build not found');
  }

  // wifi.preyone.com → captive portal
  if (host === 'wifi.preyone.com') {
    // The PWA manifest and service worker are not portal interstitials. Serving
    // them through the static branch below stamped X-Captive-Portal on them,
    // which suppresses beforeinstallprompt and made install/update flaky. They
    // also must stay cacheable enough for the browser's SW update check.
    if (req.path === '/manifest.json' || req.path === '/sw.js') {
      res.setHeader('Cache-Control', 'no-cache');
      if (req.path === '/sw.js') res.setHeader('Service-Worker-Allowed', '/');
      return res.sendFile(path.join(__dirname, '..', 'public', req.path.slice(1)));
    }
    // Tell OS this is a captive portal (triggers popup on iOS/Android/Windows)
    res.setHeader('X-Captive-Portal', 'true');
    res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
    // Let known non-static routes pass through to their route handlers
    if (['/login', '/account', '/manage-account', '/forgot-password', '/reset-password', '/connect'].includes(req.path)) {
      return next();
    }
    // Strip Range header — the gateway preserves original request headers (e.g. from video streaming)
    // and express.static throws RangeNotSatisfiableError on index.html
    delete req.headers['range'];
    delete req.headers['if-range'];
    return express.static(path.join(__dirname, '..', 'public'), optimizedImageStaticOptions)(req, res, () => {
      res.sendFile(path.join(__dirname, '..', 'public', 'index.html'));
    });
  }

  // preyone.com → main site (React SPA build)
  if (host === 'preyone.com' || host === 'www.preyone.com') {
    // /starlink/* deep links belong to the Starlink customer portal, which
    // ships inside the admin SPA bundle — route them there before the site SPA.
    if (req.path.startsWith('/starlink')) {
      const adminDist = path.join(__dirname, '..', 'admin', 'dist');
      if (fs.existsSync(adminDist)) {
        return express.static(adminDist)(req, res, () => {
          res.sendFile(path.join(adminDist, 'index.html'));
        });
      }
      return res.status(503).send('Starlink portal build not found');
    }
    const siteDist = path.join(__dirname, '..', 'site', 'dist');
    if (fs.existsSync(siteDist)) {
      // The APK is also downloadable from the main site, so the download must
      // resolve against admin/dist (where the symlink lives) rather than the
      // site bundle. The block above already handled it; this is the fallback
      // for the case where a reverse proxy routed it here with the path intact.
      if (req.path.startsWith('/downloads/')) {
        res.status(404).type('text/plain').send('Download not available.');
        return;
      }
      return express.static(siteDist, optimizedImageStaticOptions)(req, res, () => {
        // SPA fallback: serve index.html for all non-file paths
        res.sendFile(path.join(siteDist, 'index.html'));
      });
    }
    return res.status(503).send('Preyone site build not found. Run `cd site && npm run build`.');
  }

  // pos.preyone.com → POS terminal SPA (self-serve ordering / till)
  if (host === 'pos.preyone.com') {
    const posDist = path.join(__dirname, '..', 'pos', 'dist');
    if (fs.existsSync(posDist)) {
      delete req.headers['range'];
      delete req.headers['if-range'];
      return express.static(posDist)(req, res, () => {
        res.sendFile(path.join(posDist, 'index.html'));
      });
    }
    return res.status(503).send('POS build not found. Run `cd pos && npm run build`.');
  }

  // invoice.preyone.com → Preyone Invoice workspace SPA (Documents / Clients /
  // Settings). nginx proxies this host to the portal on :5000; the SPA lives in
  // invoice/dist. The separate preyone-invoice PM2 on :4000 is the legacy
  // office engine and is not what this vhost serves.
  if (host === 'invoice.preyone.com' || host === 'invoices.preyone.com') {
    const invoiceDist = path.join(__dirname, '..', 'invoice', 'dist');
    if (fs.existsSync(invoiceDist)) {
      delete req.headers['range'];
      delete req.headers['if-range'];
      return express.static(invoiceDist)(req, res, () => {
        res.sendFile(path.join(invoiceDist, 'index.html'));
      });
    }
    return res.status(503).send('Invoice build not found. Run `cd invoice && npm run build`.');
  }

  // app.preyone.com → enterprise gateway (single-login module launcher)
  if (host === 'app.preyone.com') {
    const appDist = path.join(__dirname, '..', 'app', 'dist');
    if (fs.existsSync(appDist)) {
      delete req.headers['range'];
      delete req.headers['if-range'];
      return express.static(appDist)(req, res, () => {
        res.sendFile(path.join(appDist, 'index.html'));
      });
    }
    return res.status(503).send('Gateway build not found. Run `cd app && npm run build`.');
  }

  // homeautomate.preyone.com → Home Automation / IoT dashboard SPA. Same
  // contract as the other hosts: built bundle, env override, clear 503.
  if (host === 'homeautomate.preyone.com') {
    const homeDist = spaDistDir('HOMEAUTOMATE_DIST', path.join('homeautomate', 'dist'));
    const homeSeoPath = normalizeHomePath(req.path);
    // Route-specific meta + JSON-LD for crawlers that do not execute JS.
    // File requests (assets/images) skip this and use the static handler.
    if (req.method === 'GET' && !path.extname(homeSeoPath)) {
      const indexPath = path.join(homeDist, 'index.html');
      if (fs.existsSync(indexPath)) {
        const html = injectHomeSeo(fs.readFileSync(indexPath, 'utf8'), homeSeoPath, {
          verification: process.env.GOOGLE_SITE_VERIFICATION,
        });
        res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
        res.type('html').send(html);
        return;
      }
    }
    if (serveSpaBundle(req, res, homeDist)) return;
    return res
      .status(503)
      .send('Home Automation build not found. Run `cd homeautomate && npm run build` or set HOMEAUTOMATE_DIST to an external bundle.');
  }

  // transit.preyone.com → staff self-service portal. Separate bundle from the
  // admin console so transit staff never receive admin cookies/tokens.
  if (host === 'transit.preyone.com') {
    if (serveSpaBundle(req, res, spaDistDir('TRANSIT_DIST', path.join('transit', 'dist')))) return;
    return res
      .status(503)
      .send('Transit portal build not found. Run `cd transit && npm run build` or set TRANSIT_DIST.');
  }

  // Any IP or unknown host → captive portal (with proper static file serving)
  res.setHeader('X-Captive-Portal', 'true');
  res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
  // Strip Range header — the gateway preserves original request headers (e.g. from video streaming)
  // and express.static throws RangeNotSatisfiableError on index.html
  delete req.headers['range'];
  delete req.headers['if-range'];
  return express.static(path.join(__dirname, '..', 'public'), optimizedImageStaticOptions)(req, res, () => {
    res.sendFile(path.join(__dirname, '..', 'public', 'index.html'));
  });
});

// Maintenance mode check (blocks portal routes, skips admin & static)
app.use(maintenanceCheck);

app.use('/api/auth', authRouter);
app.use('/api/admin/auth', adminAuthRouter);
app.use('/api/admin', adminRouter);
app.use('/api/v1/admin', systemAdminRouter);
app.use('/api/v1/transit', transitWebRouter);
app.use('/api/payments', paymentsRouter);
// Mail-relay delivery events (sent / delivered / bounced) for support mail.
app.use('/api/webhooks/brevo', brevoWebhookRouter);
// 3-tier plan browsing + Pesepay hosted checkout for Upgrade My Plan.
app.use('/api/subscription', subscriptionRouter);
app.use('/api/budget', budgetRouter);
// Public Starlink checkout for the marketing site. No session: the invoice is
// created from a server-side plan catalog and settled by the Pesepay callback.
app.use('/api/site', siteInvoicesRouter);
// Staff-facing portal API. Mounted before the device-bound app router so
// /portal/* can never be mistaken for an app endpoint.
app.use('/api/transit/portal', transitPortalRouter);
app.use('/api/transit', transitRouter);
app.use('/api/pos', posRouter);
app.use('/api/accounting', accountingRouter);
app.use('/api/portal', portalRouter);
app.use('/api/alerts', alertsRouter);
// PWA usage portal (/data) — public, rate-limited, reads only the caller's own
// voucher. Mounted at the exact /api/check-usage path the portal fetches.
app.use('/api/check-usage', usageRouter);
// Standalone customer PWA API (mywifi.preyone.com) — isolated auth/cookies.
app.use('/api/customer/v1', customerApiRouter);
app.use('/api/admin/voucher-analytics', voucherAnalyticsRouter);
app.use('/api/admin/reports', reportsRouter);
app.use('/api/admin/starlink', starlinkAdminRouter);
app.use('/api/starlink', starlinkRouter);
// Home automation (homeautomate.preyone.com): device CRUD, telemetry, triggers
// and the StarLink uptime feed. The live push channel is the WebSocket upgrade
// handler attached to the HTTP server below (/api/homeautomate/stream).
// Public home account lifecycle (signup/verify/reset) mounts FIRST on the same
// prefix: it only defines /auth/* and falls through to the protected router.
app.use('/api/homeautomate', homeSignupRouter);
// Public contact-form lead capture (no account exists yet). Only defines
// /leads; everything else falls through to the authenticated router.
app.use('/api/homeautomate', homeLeadsRouter);
app.use('/api/homeautomate', homeAutomateRouter);
// Public marketing copy for the Home Automation SPA pages (/platform, /scenes,
// /solutions/*, /how-it-works, /contact). Read-only static JSON; mounted with an
// exact path list so it cannot shadow any other /api route.
app.use('/api', marketingRouter);
// Ruijie Cloud maint-API proxy — admin-auth guarded inside the router.
// Mounted under /api/ so the subdomain middleware (line ~169) is bypassed and
// it cannot collide with gatewayRouter's /api/radius + /api/gateway paths.
app.use('/api/ruijie', ruijieRouter);
// Multi-currency exchange rates (company-scoped)
app.use('/api/currency', currencyRouter);
// Public document identifier lookup (no session; rate-limited in the router)
app.use('/api/verify', publicVerifyRouter);
// Central support assistant. Chat is public and rate-limited inside the router.
// Record CRUD uses the existing admin auth middleware. Mounted on its own path
// so it cannot shadow /api/admin, payments, or the captive-portal routes.
app.use('/api/ai-support', aiSupportRouter);

// Standard route aliases
app.get('/login', (_req, res) => res.sendFile(path.join(__dirname, '..', 'public', 'account-login.html')));
app.get('/account', (_req, res) => res.sendFile(path.join(__dirname, '..', 'public', 'manage-account.html')));
app.get('/manage-account', (_req, res) => res.sendFile(path.join(__dirname, '..', 'public', 'manage-account.html')));
app.get('/forgot-password', (_req, res) => res.sendFile(path.join(__dirname, '..', 'public', 'forgot-password.html')));
app.get('/reset-password', (_req, res) => res.sendFile(path.join(__dirname, '..', 'public', 'reset-password.html')));

// Self-service connect. This is the URL the gateway's "Portal URL" should point
// at: the customer lands straight on the voucher box instead of the account
// sign-in form at /login. Any gateway query string (?client_mac=…&login_url=…&ssid=…)
// is preserved because the page forwards location.search to /api/auth/signup,
// which needs those params to build the ext_login authorization URL.
app.get('/connect', (_req, res) => {
  res.setHeader('X-Captive-Portal', 'true');
  res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
  res.sendFile(path.join(__dirname, '..', 'public', 'index.html'));
});

// Fallback for unmatched routes.
// API misses must stay JSON: serving portal index.html here is exactly how
// invoice.preyone.com showed "Unexpected token '<' ... <!DOCTYPE" when a
// signed-in boot hit a missing /api/pos/* handler (SPA parsed HTML as JSON).
app.get('*', (req, res) => {
  if (req.path.startsWith('/api/') || req.path === '/api') {
    res.status(404).json({ error: 'Not found' });
    return;
  }
  res.sendFile(path.join(__dirname, '..', 'public', 'index.html'));
});

// Error handler (must be last)
app.use(errorHandler);

// Crash in production if JWT secrets are unset or insecure defaults.
// No fallbacks — refuse boot until valid strong secrets are configured.
function failProdSecret(label: string): void {
  console.error(`FATAL: ${label} must be set to a strong random value in production. Refusing to boot.`);
  console.error('Set it in the server .env file and restart. Do not use a default/fallback value.');
  process.exit(1);
}

if (process.env.NODE_ENV === 'production') {
  const secStrictLabel = (v?: string) => v && String(v).length >= 24 && v !== 'preyone-jwt-secret-change-in-production' && v !== 'preyone-transit-jwt-secret-change-in-production';

  if (!secStrictLabel(process.env.JWT_SECRET)) {
    failProdSecret('JWT_SECRET');
  }
  const transitSecret = process.env.TRANSIT_JWT_SECRET || process.env.JWT_SECRET;
  if (!secStrictLabel(transitSecret)) {
    failProdSecret('TRANSIT_JWT_SECRET');
  }
  // NOTE: there is deliberately no PAYMENTS_WEBHOOK_SECRET guard here.
  // Requiring an out-of-band signature made us 401 every real payment callback:
  // a payment on 2026-09-22 was retried 24 times and rejected every time, so the
  // customer was charged and never received a voucher.
  // Pesepay callbacks are instead authenticated by AES-CBC decryption with the
  // pre-shared PESEPAY_ENCRYPTION_KEY, backed by a per-payment 32-byte secret
  // token embedded in the resultUrl we hand Pesepay — see payments.ts.
}

// Also warn loudly (without blocking dev) when falling back to a default.
if (!process.env.JWT_SECRET || process.env.JWT_SECRET === 'preyone-jwt-secret-change-in-production') {
  console.warn('WARNING: JWT_SECRET not set or using the insecure default. Set a strong JWT_SECRET in .env.');
}

// Start server. A plain `app.listen` cannot be upgraded to a WebSocket, so the
// Express app is wrapped in an http.Server and the home-automation hub attaches
// its /api/homeautomate/stream upgrade handler to it.
const server = createServer(app);
try {
  attachHomeAutomationSocket(server);
} catch (err) {
  console.error('Home automation socket failed to attach:', err);
}

server.listen(PORT, () => {
  console.log(`Captive portal running on http://0.0.0.0:${PORT}`);

  // Starlink customer portal: create its additive tables (IF NOT EXISTS) at
  // boot so the portal works without a separate migrate step. Never blocks boot.
  ensureStarlinkSchema()
    .then(() => console.log('Starlink portal schema ready.'))
    .catch((err) => console.error('Starlink schema ensure failed:', err));

  ensureKnowledgeSchema()
    .then(() => console.log('AI support knowledge schema ready.'))
    .catch((err) => console.error('AI support schema ensure failed:', err));

  // Preyone Home: scenes + leads + product_line, additive and idempotent.
  ensureHomeSchema()
    .then(() => console.log('Preyone Home schema ready.'))
    .catch((err) => console.error('Preyone Home schema ensure failed:', err));

  // Keep iot_telemetry bounded (daily prune, 90-day default retention).
  try {
    startHomeTelemetryRetention();
  } catch (err) {
    console.error('Home telemetry retention failed to start:', err);
  }

  // Ruijie Cloud: additive voucher columns (ADD COLUMN IF NOT EXISTS) so the
  // /api/ruijie routes work without a manual migrate step. Never blocks boot.
  ensureVoucherRuijieSchema()
    .then(() => console.log('Ruijie voucher sync schema ready.'))
    .catch((err) => console.error('Ruijie voucher schema ensure failed:', err));

  // Periodic accounting reconciliation (skips itself when Ruijie keys are
  // missing or RUIJIE_ACCOUNTING_INTERVAL_MIN<=0 — local DB flows unaffected).
  try {
    startRuijieAccountingPolling();
  } catch (err) {
    console.error('Ruijie accounting polling failed to start:', err);
  }

  // Mirrors Ruijie Cloud lifecycle onto local vouchers so the Vouchers tab
  // shows the same lifecycle for online-paid and staff-issued codes.
  try {
    startRuijieVoucherStatusWorker();
  } catch (err) {
    console.error('Ruijie voucher status sync failed to start:', err);
  }

  // In PM2 cluster mode every worker runs this file. Background jobs must run
  // once per cluster unless they are explicitly safe/idempotent under concurrency.
  const schedulerRole = process.env.SCHEDULER_ROLE || 'leader';
  const instanceId = process.env.NODE_APP_INSTANCE;
  const isLeaderWorker = instanceId === undefined || instanceId === '0';
  const runBackgroundJobs = schedulerRole === 'all' || (schedulerRole !== 'off' && isLeaderWorker);

  if (!runBackgroundJobs) {
    console.log(`Background jobs skipped on worker ${instanceId ?? 'single'} (SCHEDULER_ROLE=${schedulerRole}).`);
  } else {
    if (process.env.ENABLE_SESSION_CLEANUP !== 'false') {
      const intervalMinutes = Number(process.env.SESSION_CLEANUP_INTERVAL_MIN ?? 15);
      scheduleSessionCleanup(intervalMinutes);
      console.log(`Session cleanup scheduled every ${intervalMinutes} minute(s).`);
    }

    if (process.env.ENABLE_ACCESS_LOG_CLEANUP !== 'false') {
      const intervalMinutes = Number(process.env.ACCESS_LOG_CLEANUP_INTERVAL_MIN ?? 60);
      const retentionDays = Number(process.env.ACCESS_LOG_RETENTION_DAYS ?? 30);
      scheduleAccessLogCleanup(intervalMinutes, retentionDays);
      console.log(`Access log cleanup scheduled every ${intervalMinutes} minute(s), retaining ${retentionDays} day(s).`);
    }

    if (process.env.ENABLE_HANDOVER_REMINDERS !== 'false') {
      const intervalMinutes = Number(process.env.HANDOVER_REMINDER_INTERVAL_MIN ?? 60);
      scheduleHandoverReminders(intervalMinutes);
      console.log(`Handover reminders scheduled every ${intervalMinutes} minute(s).`);
    }

    // Hybrid multi-tier voucher alerts (80% / 95%). In-process timer; the
    // (voucher, tier) claim in the DB makes it exactly-once across clusters.
    startVoucherMonitor();
    startPendingPaymentMonitor();

    // CEO ledger notices: queue rows are written by the sale hooks; this
    // worker drains them with retries. Disable with CEO_NOTICE_DISPATCH_DISABLED=1.
    startCeoNoticeDispatcher();

    // Keep a small pre-minted Ruijie stock per active tier. The advisory lock
    // makes the sweep safe across all PM2 cluster workers.
    startVoucherPoolWorker();

    // Support inbox acknowledgement: off unless SUPPORT_IMAP_* is configured.
    startSupportInboxWorker();

    // Month-End / Staff report email: 3rd of every month at 08:00 (previous
    // month), with an hourly catch-up so a restart cannot skip a month.
    startReportScheduler();

    // Re-check abandoned Pesepay checkouts so a paid customer still gets their
    // voucher when both the webhook and the browser tab went away.
    try {
      startPaymentReconciliation();
    } catch (err) {
      console.error('Payment reconciliation failed to start:', err);
    }

    // 3-tier subscription dunning: 3-day warning, 1-day urgent notice and
    // suspension on expiry, every day at midnight.
    if (process.env.ENABLE_SUBSCRIPTION_CRON !== 'false') {
      scheduleSubscriptionCron();
      console.log('Subscription dunning scheduled daily at midnight.');
    }

    // Starlink plan renewals: issue renewal invoices 3 days before each due date.
    if (process.env.ENABLE_SUBSCRIPTION_CRON !== 'false') {
      scheduleStarlinkRenewals();
    }
  }
});

export default app;
