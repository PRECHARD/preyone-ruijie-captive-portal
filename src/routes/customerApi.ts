import { Router, Request, Response, NextFunction } from 'express';
import rateLimit from 'express-rate-limit';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { pool } from '../db/pool';
import { normalizeEmail, normalizePhone, resolveOrCreateCustomer, claimVoucherWithPin, getCustomerById, ensureLoyaltyProfile, recordCustomerEvent } from '../services/customerIdentityService';
import { getOrCreateLoyaltyProfile, quoteMonthlyDiscount, getLoyaltyConfig, isPreLitePackage, isMonthlyDiscountEligiblePackage, redeemFreePreliteCredit } from '../services/loyaltyService';

export const customerApiRouter = Router();

const COOKIE_NAME = 'preyone_customer_token';
const JWT_SECRET = process.env.CUSTOMER_JWT_SECRET || process.env.JWT_SECRET || 'preyone-jwt-secret-change-in-production';
const COOKIE_DOMAIN = process.env.CUSTOMER_COOKIE_DOMAIN || (process.env.NODE_ENV === 'production' ? 'mywifi.preyone.com' : undefined);
const ALLOWED_ORIGINS = new Set([
  'https://mywifi.preyone.com',
  ...(process.env.NODE_ENV !== 'production' ? ['http://localhost:5173', 'http://localhost:3000', 'http://127.0.0.1:5173'] : []),
]);

type CustomerAuth = { customerId: string; email: string };

function signCustomer(customerId: string, email: string): string {
  return jwt.sign({ sub: customerId, email, aud: 'mywifi.preyone.com', typ: 'wifi_customer' }, JWT_SECRET, { expiresIn: '30d' });
}

function setCustomerCookie(res: Response, token: string) {
  res.cookie(COOKIE_NAME, token, {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    domain: COOKIE_DOMAIN,
    path: '/',
    maxAge: 30 * 24 * 60 * 60 * 1000,
  });
}

function clearCustomerCookie(res: Response) {
  res.clearCookie(COOKIE_NAME, { httpOnly: true, secure: process.env.NODE_ENV === 'production', sameSite: 'lax', domain: COOKIE_DOMAIN, path: '/' });
}

function readBearer(req: Request): string | null {
  const h = req.headers.authorization;
  if (h && h.startsWith('Bearer ')) return h.slice(7).trim();
  const c = (req as any).cookies?.[COOKIE_NAME];
  return typeof c === 'string' && c ? c : null;
}

function requireCustomerAuth(req: Request, res: Response, next: NextFunction) {
  const token = readBearer(req);
  if (!token) { res.status(401).json({ error: 'Authentication required' }); return; }
  try {
    const payload = jwt.verify(token, JWT_SECRET) as any;
    if (payload?.typ !== 'wifi_customer' || !payload?.sub) { res.status(401).json({ error: 'Invalid session' }); return; }
    (req as any).customerAuth = { customerId: String(payload.sub), email: String(payload.email || '') } as CustomerAuth;
    next();
  } catch {
    res.status(401).json({ error: 'Invalid or expired session' });
  }
}

customerApiRouter.use((req: Request, res: Response, next: NextFunction) => {
  const origin = String(req.headers.origin || '');
  if (origin && ALLOWED_ORIGINS.has(origin)) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
    res.setHeader('Access-Control-Allow-Credentials', 'true');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
    res.setHeader('Access-Control-Allow-Methods', 'GET,POST,PUT,DELETE,OPTIONS');
  }
  if (req.method === 'OPTIONS') { res.status(204).end(); return; }
  next();
});

const authLimiter = rateLimit({ windowMs: 15 * 60 * 1000, max: 30, standardHeaders: true, legacyHeaders: false });
customerApiRouter.use('/auth', authLimiter);

function cleanName(v: unknown): string | null {
  if (typeof v !== 'string') return null;
  const s = v.trim().replace(/\s+/g, ' ').slice(0, 120);
  return s || null;
}

async function getAuthRowByEmail(email: string) {
  const { rows } = await pool.query(
    `SELECT ci.customer_id, ci.value AS email, c.full_name, c.status
       FROM wifi_customer_identities ci
       JOIN wifi_customers c ON c.id = ci.customer_id
      WHERE ci.type='email' AND ci.value=$1
      LIMIT 1`,
    [email]
  );
  return rows[0] || null;
}

async function getCustomerPasswordHash(customerId: string): Promise<string | null> {
  const { rows } = await pool.query(
    `SELECT metadata->>'password_hash' AS password_hash
       FROM wifi_customer_events
      WHERE customer_id=$1 AND event_type='customer_password_set'
      ORDER BY created_at DESC LIMIT 1`,
    [customerId]
  );
  return rows[0]?.password_hash || null;
}

async function setCustomerPassword(customerId: string, password: string) {
  const hash = await bcrypt.hash(password, 12);
  await recordCustomerEvent(pool, customerId, 'customer_password_set', { password_hash: hash, at: new Date().toISOString() });
  return hash;
}

customerApiRouter.post('/auth/register', async (req: Request, res: Response) => {
  const email = normalizeEmail(req.body?.email);
  const phone = normalizePhone(req.body?.phone);
  const password = typeof req.body?.password === 'string' ? req.body.password : '';
  const fullName = cleanName(req.body?.fullName);
  if (!email) { res.status(400).json({ error: 'Valid email is required.' }); return; }
  if (!password || password.length < 8) { res.status(400).json({ error: 'Password must be at least 8 characters.' }); return; }

  const existing = await getAuthRowByEmail(email);
  if (existing) { res.status(409).json({ error: 'An account with this email already exists.' }); return; }

  const resolved = await resolveOrCreateCustomer({ fullName, email, phone, source: 'mywifi_register', allowCreate: true });
  if (!resolved) { res.status(400).json({ error: 'Could not create account.' }); return; }
  await ensureLoyaltyProfile(pool, resolved.customer.id);
  await setCustomerPassword(resolved.customer.id, password);

  // Email verification is handled by existing Brevo/notification infrastructure in later wiring;
  // for now mark account created and return session (email verify enforcement can be added without breaking API).
  const token = signCustomer(resolved.customer.id, email);
  setCustomerCookie(res, token);
  await recordCustomerEvent(pool, resolved.customer.id, 'customer_registered', { source: 'mywifi_register', email });
  res.status(201).json({ ok: true, customer: { id: resolved.customer.id, fullName: resolved.customer.full_name, email } });
});

customerApiRouter.post('/auth/login', async (req: Request, res: Response) => {
  const email = normalizeEmail(req.body?.email);
  const password = typeof req.body?.password === 'string' ? req.body.password : '';
  if (!email || !password) { res.status(400).json({ error: 'Email and password are required.' }); return; }
  const row = await getAuthRowByEmail(email);
  if (!row) { res.status(401).json({ error: 'Invalid email or password.' }); return; }
  if (row.status !== 'active') { res.status(403).json({ error: 'Account is not active.' }); return; }
  const hash = await getCustomerPasswordHash(row.customer_id);
  if (!hash) { res.status(401).json({ error: 'Invalid email or password.' }); return; }
  const ok = await bcrypt.compare(password, hash);
  if (!ok) { res.status(401).json({ error: 'Invalid email or password.' }); return; }
  const token = signCustomer(row.customer_id, email);
  setCustomerCookie(res, token);
  await recordCustomerEvent(pool, row.customer_id, 'customer_login', { source: 'mywifi_login' });
  res.json({ ok: true, customer: { id: row.customer_id, fullName: row.full_name, email } });
});

customerApiRouter.post('/auth/logout', async (_req: Request, res: Response) => {
  clearCustomerCookie(res);
  res.json({ ok: true });
});

customerApiRouter.post('/auth/claim-start', async (_req: Request, res: Response) => {
  // No SMS/OTP. Claim is completed by PIN + phone last 4.
  res.json({ ok: true, method: 'pin_phone_last4' });
});

customerApiRouter.post('/auth/claim-complete', async (req: Request, res: Response) => {
  const result = await claimVoucherWithPin(pool, {
    voucherCode: String(req.body?.voucherCode || ''),
    phoneLast4: String(req.body?.phoneLast4 || ''),
    email: typeof req.body?.email === 'string' ? req.body.email : null,
    fullName: typeof req.body?.fullName === 'string' ? req.body.fullName : null,
    source: 'mywifi_claim',
  });
  if (!result.ok) { res.status(400).json({ error: result.error || 'Claim failed.' }); return; }

  const email = normalizeEmail(req.body?.email);
  const password = typeof req.body?.password === 'string' ? req.body.password : '';
  if (email && password) {
    if (password.length < 8) { res.status(400).json({ error: 'Password must be at least 8 characters.' }); return; }
    const existing = await getAuthRowByEmail(email);
    if (existing && existing.customer_id !== result.customerId) { res.status(409).json({ error: 'Email already in use.' }); return; }
    await setCustomerPassword(result.customerId!, password);
    const token = signCustomer(result.customerId!, email);
    setCustomerCookie(res, token);
  }

  res.json({ ok: true, voucherCode: result.voucherCode, customerId: result.customerId, accountReady: !!(email && password) });
});

customerApiRouter.post('/auth/forgot-password', async (req: Request, res: Response) => {
  const email = normalizeEmail(req.body?.email);
  if (!email) { res.status(400).json({ error: 'Valid email is required.' }); return; }
  const row = await getAuthRowByEmail(email);
  if (row) {
    const token = jwt.sign({ sub: row.customer_id, email, typ: 'wifi_customer_reset' }, JWT_SECRET, { expiresIn: '1h' });
    await recordCustomerEvent(pool, row.customer_id, 'customer_password_reset_requested', { email });
    const resetUrl = `https://mywifi.preyone.com/reset-password?token=${encodeURIComponent(token)}`;
    try {
      const { buildEmailShell, sendTransactionalEmail } = await import('../services/notificationService');
      const body = `
        <p style="margin:0 0 14px;color:#e5e7eb;font-size:15px;line-height:1.7">We received a request to reset your Preyone WiFi account password.</p>
        <p style="margin:0 0 22px"><a href="${resetUrl}" style="display:inline-block;background:#7c3aed;color:#fff;text-decoration:none;padding:12px 20px;border-radius:10px;font-weight:700">Reset password</a></p>
        <p style="margin:0;color:#94a3b8;font-size:13px;line-height:1.7">This link expires in 1 hour. If you didn’t request this, you can ignore this email.</p>
        <p style="margin:16px 0 0;color:#64748b;font-size:12px;word-break:break-all">${resetUrl}</p>`;
      await sendTransactionalEmail({
        to: email,
        subject: 'Reset your Preyone WiFi password',
        html: buildEmailShell('Reset your password', body),
      });
    } catch (e) {
      console.error('[customerApi] forgot-password email failed:', e);
    }
    if (process.env.NODE_ENV !== 'production') {
      res.json({ ok: true, devResetToken: token });
      return;
    }
  }
  // Always generic response.
  res.json({ ok: true });
});

customerApiRouter.post('/auth/reset-password', async (req: Request, res: Response) => {
  const token = String(req.body?.token || '');
  const password = typeof req.body?.password === 'string' ? req.body.password : '';
  if (!token || password.length < 8) { res.status(400).json({ error: 'Valid token and password (8+ chars) required.' }); return; }
  try {
    const payload = jwt.verify(token, JWT_SECRET) as any;
    if (payload?.typ !== 'wifi_customer_reset' || !payload?.sub) { res.status(400).json({ error: 'Invalid reset token.' }); return; }
    await setCustomerPassword(String(payload.sub), password);
    await recordCustomerEvent(pool, String(payload.sub), 'customer_password_reset_completed', {});
    res.json({ ok: true });
  } catch {
    res.status(400).json({ error: 'Invalid or expired reset token.' });
  }
});

customerApiRouter.get('/me', requireCustomerAuth, async (req: Request, res: Response) => {
  const auth = (req as any).customerAuth as CustomerAuth;
  const customer = await getCustomerById(pool, auth.customerId);
  if (!customer) { res.status(404).json({ error: 'Account not found' }); return; }
  const profile = await getOrCreateLoyaltyProfile(pool, auth.customerId);
  res.json({ ok: true, customer: { id: customer.id, fullName: customer.full_name, email: auth.email, status: customer.status }, loyalty: profile });
});

customerApiRouter.get('/vouchers', requireCustomerAuth, async (req: Request, res: Response) => {
  const auth = (req as any).customerAuth as CustomerAuth;
  const { rows } = await pool.query(
    `SELECT id, code, package_tier, price_amount, duration_min, data_limit_gb, is_uncapped, expires_at, created_at, activated_at, is_disabled
       FROM vouchers
      WHERE customer_id = $1 AND deleted_at IS NULL
      ORDER BY created_at DESC
      LIMIT 200`,
    [auth.customerId]
  );
  res.json({ ok: true, vouchers: rows });
});

customerApiRouter.post('/vouchers/claim', requireCustomerAuth, async (req: Request, res: Response) => {
  const auth = (req as any).customerAuth as CustomerAuth;
  const result = await claimVoucherWithPin(pool, {
    voucherCode: String(req.body?.voucherCode || ''),
    phoneLast4: String(req.body?.phoneLast4 || ''),
    source: 'mywifi_claim_auth',
  });
  if (!result.ok) { res.status(400).json({ error: result.error || 'Claim failed.' }); return; }
  res.json({ ok: true, voucherCode: result.voucherCode });
});

customerApiRouter.get('/loyalty/status', requireCustomerAuth, async (req: Request, res: Response) => {
  const auth = (req as any).customerAuth as CustomerAuth;
  const profile = await getOrCreateLoyaltyProfile(pool, auth.customerId);
  const cfg = getLoyaltyConfig();
  const example = quoteMonthlyDiscount({ packageCode: 'PreCore', listPrice: 14.99, profile, now: new Date(), config: cfg });
  res.json({ ok: true, profile, config: { preliteStampTarget: cfg.preliteStampTarget, monthlyGraceHours: cfg.monthlyGraceHours }, examplePreCore: example });
});

customerApiRouter.post('/loyalty/redeem-prelite', requireCustomerAuth, async (req: Request, res: Response) => {
  const auth = (req as any).customerAuth as CustomerAuth;
  const result = await redeemFreePreliteCredit(pool, { customerId: auth.customerId });
  if (!result.ok) { res.status(400).json({ error: result.error }); return; }

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const pkgRes = await client.query(
      `SELECT tier_name, duration_min, data_limit_gb, is_uncapped, bandwidth_mbps_up, bandwidth_mbps_down, max_devices
         FROM packages WHERE lower(tier_name)=lower('PreLite') AND deleted_at IS NULL LIMIT 1`
    );
    const pkg = pkgRes.rows[0];
    if (!pkg) throw new Error('PreLite package not found');

    let code: string | null = null;
    // Prefer Ruijie mint when configured.
    try {
      const { isRuijieCloudConfigured, mintRuijieVoucherForTier } = await import('../services/ruijieMint');
      if (isRuijieCloudConfigured()) {
        const minted = await mintRuijieVoucherForTier('PreLite', 'Loyalty reward PreLite');
        code = minted.codeNo;
      }
    } catch (e) {
      console.error('[customerApi] Ruijie reward mint failed, falling back to local voucher:', e);
    }

    if (!code) {
      // Local fallback code.
      code = Math.random().toString(36).slice(2, 10).toUpperCase();
    }

    const vRes = await client.query(
      `INSERT INTO vouchers (code, duration_min, max_uses, data_limit_gb, is_uncapped, bandwidth_mbps_up, bandwidth_mbps_down, max_devices, price_amount, package_tier, customer_id, source)
       VALUES ($1,$2,1,$3,$4,$5,$6,$7,0,'PreLite',$8,'loyalty_reward')
       RETURNING id, code, serial_no`,
      [code, pkg.duration_min, pkg.data_limit_gb, pkg.is_uncapped, pkg.bandwidth_mbps_up, pkg.bandwidth_mbps_down, pkg.max_devices ?? 1, auth.customerId]
    );
    const voucher = vRes.rows[0];

    const saleRes = await client.query(
      `INSERT INTO sales (voucher_id, voucher_code, amount, currency, sale_type, payment_method, customer_id, list_price, discount_type, discount_amount, final_price, commission_base_amount, sold_by_name)
       VALUES ($1,$2,0,'USD','new','Loyalty Reward',$3,1.00,'loyalty_reward',1.00,0,0,'System')
       RETURNING id`,
      [voucher.id, voucher.code, auth.customerId]
    );

    await client.query(`UPDATE vouchers SET customer_id=$1 WHERE id=$2`, [auth.customerId, voucher.id]);
    await client.query(`UPDATE sales SET customer_id=$1 WHERE id=$2`, [auth.customerId, saleRes.rows[0].id]);

    await recordCustomerEvent(client, auth.customerId, 'prelite_free_credit_redeemed', { freeCreditsRemaining: result.freeCredits, voucherCode: voucher.code, saleId: saleRes.rows[0].id });
    await client.query('COMMIT');
    res.json({ ok: true, freeCredits: result.freeCredits, voucher: { code: voucher.code, package: 'PreLite', durationMin: pkg.duration_min, dataLimitGb: pkg.data_limit_gb, isUncapped: pkg.is_uncapped } });
  } catch (e: any) {
    await client.query('ROLLBACK').catch(() => undefined);
    // refund credit on failure
    await pool.query(`UPDATE wifi_customer_loyalty_profiles SET free_prelite_credits = free_prelite_credits + 1, updated_at=NOW() WHERE customer_id=$1`, [auth.customerId]).catch(() => undefined);
    console.error('[customerApi] redeem-prelite failed:', e);
    res.status(500).json({ error: 'Could not issue free PreLite voucher. Credit was restored.' });
  } finally {
    client.release();
  }
});

customerApiRouter.get('/consents', requireCustomerAuth, async (req: Request, res: Response) => {
  const auth = (req as any).customerAuth as CustomerAuth;
  const { rows } = await pool.query(`SELECT * FROM wifi_customer_consents WHERE customer_id=$1 ORDER BY created_at DESC LIMIT 100`, [auth.customerId]);
  res.json({ ok: true, consents: rows });
});

customerApiRouter.post('/consents', requireCustomerAuth, async (req: Request, res: Response) => {
  const auth = (req as any).customerAuth as CustomerAuth;
  const purpose = String(req.body?.purpose || '').trim();
  const granted = !!req.body?.granted;
  const allowed = new Set(['loyalty_alerts', 'promotional_offers', 'usage_notifications']);
  if (!allowed.has(purpose)) { res.status(400).json({ error: 'Invalid purpose' }); return; }
  const { rows } = await pool.query(
    `INSERT INTO wifi_customer_consents (customer_id, purpose, granted, policy_version, source, ip_address, user_agent, withdrawn_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *`,
    [auth.customerId, purpose, granted, String(req.body?.policyVersion || 'v1'), 'mywifi_pwa', req.ip, String(req.headers['user-agent'] || '').slice(0, 200), granted ? null : new Date().toISOString()]
  );
  await recordCustomerEvent(pool, auth.customerId, 'consent_updated', { purpose, granted });
  res.json({ ok: true, consent: rows[0] });
});

customerApiRouter.post('/push/subscribe', requireCustomerAuth, async (req: Request, res: Response) => {
  const auth = (req as any).customerAuth as CustomerAuth;
  const endpoint = typeof req.body?.subscription?.endpoint === 'string' ? req.body.subscription.endpoint : '';
  const p256dh = typeof req.body?.subscription?.keys?.p256dh === 'string' ? req.body.subscription.keys.p256dh : '';
  const authKey = typeof req.body?.subscription?.keys?.auth === 'string' ? req.body.subscription.keys.auth : '';
  if (!endpoint.startsWith('https://') || !p256dh || !authKey) { res.status(400).json({ error: 'Invalid subscription' }); return; }
  const ua = String(req.headers['user-agent'] || '').slice(0, 200);
  await pool.query(
    `INSERT INTO push_subscriptions (voucher_code, endpoint, p256dh, auth, user_agent, last_used_at, customer_id, device_id)
     VALUES ('__customer__', $1, $2, $3, $4, NOW(), $5, $6)
     ON CONFLICT (endpoint) DO UPDATE SET p256dh=EXCLUDED.p256dh, auth=EXCLUDED.auth, user_agent=EXCLUDED.user_agent, last_used_at=NOW(), customer_id=EXCLUDED.customer_id, device_id=EXCLUDED.device_id`,
    [endpoint, p256dh, authKey, ua, auth.customerId, typeof req.body?.deviceId === 'string' ? req.body.deviceId.slice(0, 120) : null]
  );
  await recordCustomerEvent(pool, auth.customerId, 'push_subscribed', { endpointHost: (() => { try { return new URL(endpoint).host; } catch { return null; } })() });
  res.json({ ok: true });
});

// Public signed unsubscribe (from promotional email).
customerApiRouter.get('/consents/unsubscribe', async (req: Request, res: Response) => {
  const token = String(req.query.token || '');
  const { verifyUnsubscribeToken } = await import('../services/promotionsService');
  const parsed = verifyUnsubscribeToken(token);
  if (!parsed) { res.status(400).send('Invalid or expired unsubscribe link.'); return; }
  await pool.query(
    `INSERT INTO wifi_customer_consents (customer_id, purpose, granted, policy_version, source, withdrawn_at)
     VALUES ($1,$2,false,'v1','email_unsubscribe',NOW())`,
    [parsed.customerId, parsed.purpose]
  );
  await recordCustomerEvent(pool, parsed.customerId, 'consent_unsubscribed', { purpose: parsed.purpose, source: 'email_link' });
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.send(`<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Unsubscribed</title></head><body style="font-family:system-ui;background:#0D0F18;color:#eef4ff;display:grid;place-items:center;min-height:100vh;margin:0"><div style="max-width:520px;padding:28px;border:1px solid rgba(148,163,184,.2);border-radius:18px;background:#111827"><h2 style="margin:0 0 10px">You’re unsubscribed</h2><p style="color:#94a7bf;line-height:1.7">You will no longer receive promotional offers for this Preyone WiFi account. You can re-enable them anytime in My WiFi settings.</p></div></body></html>`);
});
