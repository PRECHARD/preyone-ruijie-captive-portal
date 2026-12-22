// LOCAL DEMO ONLY — never deployed, never imported by the app.
//
// Serves the real public/ portal (index.html + portal.js + portal.css) with a
// stubbed Pesepay surface so the resilient checkout can be walked through on
// localhost without a database, Ruijie Cloud or real money:
//
//   node scripts/local-portal-demo.mjs        (PORTAL_DEMO_PORT=4173 default)
//
// Simulated behaviour:
//   - POST /api/payments/initiate  -> pending payment (InnBucks also returns
//     authorizationCode 482913 + a redirectUrl, like the real gateway shape)
//   - GET  /api/payments/status/:id -> first poll 503s (bad-network blip the
//     page must survive), then pending, then completed with a demo voucher
//   - everything else under /api/*  -> {}
//
// The point of the demo is the PAGE behaviour: the checkout locks while live,
// survives reloads/reconnects, shows recovery help, and renders the voucher
// card inline. It does not exercise the production backend (covered by
// tests/portalCheckoutResilience.test.ts + tests/payments.test.ts).
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import QRCode from 'qrcode';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const publicDir = path.join(root, 'public');
const port = Number(process.env.PORTAL_DEMO_PORT || 4173);

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.avif': 'image/avif',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.webmanifest': 'application/manifest+json',
  '.txt': 'text/plain; charset=utf-8',
};

const payments = new Map();
let seq = 0;

function sendJson(res, status, body) {
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    'Content-Type': 'application/json',
    'Cache-Control': 'no-store',
  });
  res.end(payload);
}

function readJson(req) {
  return new Promise((resolve) => {
    let data = '';
    req.on('data', (chunk) => {
      data += chunk;
      if (data.length > 1_000_000) req.destroy();
    });
    req.on('end', () => {
      try {
        resolve(data ? JSON.parse(data) : {});
      } catch {
        resolve({});
      }
    });
  });
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url || '/', `http://127.0.0.1:${port}`);
  const pathname = decodeURIComponent(url.pathname);

  if (pathname === '/manage-account') {
    res.writeHead(302, { Location: '/' });
    res.end();
    return;
  }

  if (pathname === '/api/payments/initiate' && req.method === 'POST') {
    const body = await readJson(req);
    const rail = ['ecocash', 'innbucks', 'omari'].includes(body.payment_rail)
      ? body.payment_rail
      : 'ecocash';
    seq += 1;
    const id = `demo-${seq}`;
    const record = {
      id,
      rail,
      tier: body.tier || body.package_id || 'PreLite',
      phone: body.phone || body.account_identifier || '',
      amount: Number(body.amount || 1),
      polls: 0,
    };
    payments.set(id, record);
    await new Promise((r) => setTimeout(r, 700));
    console.log(`[demo] initiate ${rail} -> ${id} (tier=${record.tier})`);
    sendJson(res, 200, {
      paymentId: id,
      reference: `PREY-DEMO-${seq}`,
      pesepayReference: 'PSP-DEMO-1',
      pesepayPollUrl: 'https://demo.invalid/poll',
      status: 'pending',
      statusToken: `demo-token-${id}`,
      amount: record.amount,
      phone: record.phone,
      paymentRail: rail,
      redirectUrl: rail === 'innbucks' ? 'https://example.com/innbucks-approval' : null,
      instructions:
        rail === 'innbucks'
          ? 'Open your InnBucks app and approve the payment request.'
          : null,
      authorizationCode: rail === 'innbucks' ? '482913' : null,
      requiresPin: false,
      message: `Approve the ${rail} request on your phone to complete the payment.`,
    });
    return;
  }

  const statusMatch = pathname.match(/^\/api\/payments\/status\/(.+)$/);
  if (statusMatch && req.method === 'GET') {
    const record = payments.get(statusMatch[1]);
    if (!record) {
      sendJson(res, 404, { error: 'Payment not found' });
      return;
    }
    record.polls += 1;
    if (record.polls === 1) {
      console.log(`[demo] status ${record.id} poll #1 -> 503 (simulated network blip)`);
      sendJson(res, 503, { error: 'demo network blip' });
      return;
    }
    const base = {
      paymentId: record.id,
      amount: record.amount,
      tier: record.tier,
      currency: 'USD',
      paymentMethod: `${record.rail} (Pesepay)`,
      durationMin: 1440,
      dataLimitGb: 5,
      isUncapped: false,
      bandwidthMbpsUp: 2,
      bandwidthMbpsDown: 10,
      reference: 'PSP-DEMO-1',
      supportRequired: false,
      // Signed verify URL (as the real /status returns once the voucher has a
      // signature) so the inline voucher card can paint its QR locally.
      verifyUrl: `https://wifi.preyone.com/verify/voucher/demo7x2k9?sig=${'abcdef0123456789abcdef0123456789'}`,
    };
    if (record.polls >= 5) {
      console.log(`[demo] status ${record.id} poll #${record.polls} -> completed`);
      sendJson(res, 200, {
        ...base,
        status: 'completed',
        voucherCode: 'demo7x2k9',
        completedAt: new Date().toISOString(),
        holderName: 'Demo Customer',
      });
      return;
    }
    console.log(`[demo] status ${record.id} poll #${record.polls} -> pending`);
    sendJson(res, 200, { ...base, status: 'pending', voucherCode: null, completedAt: null });
    return;
  }

  if (pathname === '/api/portal/voucher-qr' && req.method === 'GET') {
    const code = String(url.searchParams.get('code') || '').toLowerCase();
    const sig = String(url.searchParams.get('sig') || '');
    if (!code || !sig) {
      sendJson(res, 400, { error: 'A voucher code and signature are required.' });
      return;
    }
    const verifyUrl = `https://wifi.preyone.com/verify/voucher/${encodeURIComponent(code)}?sig=${encodeURIComponent(sig.slice(0, 32))}`;
    const qr = QRCode.create(verifyUrl, { errorCorrectionLevel: 'M' });
    const { size, data } = qr.modules;
    if (url.searchParams.get('format') === 'json') {
      const rows = [];
      for (let row = 0; row < size; row++) {
        let line = '';
        for (let col = 0; col < size; col++) line += data[row * size + col] ? '1' : '0';
        rows.push(line);
      }
      sendJson(res, 200, { size, rows });
      return;
    }
    const png = await QRCode.toBuffer(verifyUrl, {
      type: 'png', errorCorrectionLevel: 'M', margin: 2, width: 240,
      color: { dark: '#0a0f1d', light: '#ffffff' },
    });
    res.writeHead(200, { 'Content-Type': 'image/png', 'Cache-Control': 'no-store' });
    res.end(png);
    return;
  }

  if (pathname === '/api/check-usage' && req.method === 'GET') {
    const voucher = String(url.searchParams.get('voucher') || '').toLowerCase();
    if (!voucher) {
      sendJson(res, 400, { error: 'missing_credentials' });
      return;
    }
    // Sample record for the demo: renewed voucher with recorded holder.
    sendJson(res, 200, {
      active: true,
      voucherCode: voucher,
      packageTier: 'PreFlow',
      holderName: 'Tendai Moyo',
      holderPhone: '263771327202',
      renewalCount: 2,
      lastRenewedAt: new Date(Date.now() - 3600 * 1000).toISOString(),
      renewed: true,
      bytesUsed: 8 * 1024 * 1024 * 1024,
      bytesTotal: 40 * 1024 * 1024 * 1024,
      usedMB: 8192,
      remainingMB: 32768,
      totalMB: 40960,
      percentUsed: 20,
      isUncapped: false,
      unlimited: false,
      dataLimitGb: 40,
      usageSource: 'ruijie_voucher',
      onlineNow: true,
      boundDevices: 1,
      durationMin: 1440,
      usedCount: 2,
      maxUses: 1,
      expiresAt: new Date(Date.now() + 20 * 86400 * 1000).toISOString(),
      activatedAt: new Date(Date.now() - 4 * 86400 * 1000).toISOString(),
    });
    return;
  }

  if (pathname === '/api/check-usage/history' && req.method === 'GET') {
    sendJson(res, 200, {
      voucher: { code: 'demox1', tier: 'PreFlow', isUncapped: false, unlimited: false },
      sessions: [{ at: new Date(Date.now() - 7200 * 1000).toISOString(), device: '•••• 1A2B' }],
      alerts: [],
    });
    return;
  }

  if (pathname.startsWith('/api/')) {
    sendJson(res, 200, {});
    return;
  }

  // Static portal files (index.html is the portal page).
  const rel = pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, '');
  const filePath = path.join(publicDir, rel);
  if (!filePath.startsWith(publicDir)) {
    res.writeHead(403);
    res.end('Forbidden');
    return;
  }
  fs.readFile(filePath, (err, contents) => {
    if (err) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Not found (demo server)');
      return;
    }
    res.writeHead(200, {
      'Content-Type': MIME[path.extname(filePath).toLowerCase()] || 'application/octet-stream',
      'Cache-Control': 'no-store',
    });
    res.end(contents);
  });
});

server.listen(port, '127.0.0.1', () => {
  console.log(`[demo] Preyone portal checkout demo: http://127.0.0.1:${port}/`);
  console.log('[demo] Pick a package, Buy now, choose a rail, Pay. Try reloading mid-payment.');
});
