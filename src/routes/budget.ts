// Preyone Budget — accounts, cloud state and the $1/month subscription.
//
// This router is mounted at /api/budget and deliberately owns its own user
// table (budget_users) so it can never interfere with the WiFi voucher users
// or the admin console. Payments use the same Pesepay gateway as the rest of
// Preyone, but a private resultUrl keeps budget callbacks out of the POS /
// Invoice settlement path.

import { Router, Request, Response, NextFunction } from 'express';
import rateLimit from 'express-rate-limit';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import type { PoolClient } from 'pg';
import { v4 as uuidv4 } from 'uuid';
import { pool } from '../db/pool';
import {
  PESEPAY_FAILED_STATUSES,
  PESEPAY_SUCCESS_STATUSES,
  decryptResponse,
  initiatePesepayPayment,
  listAvailableRails,
  normalizeGatewayCurrency,
  verifyPaymentStatus,
} from '../services/pesepayService';
import { sendBudgetPasswordReset, sendBudgetSubscriptionActivated } from '../services/notificationService';

export const budgetRouter = Router();

const PRICE_USD = 1;
const SUBSCRIPTION_DAYS = 30;
const COOKIE_NAME = 'preyone_budget_session';
const JWT_AUDIENCE = 'preyone-budget';
const PLAN_ID = 'budget_1';
const PLAN_NAME = 'Preyone Budget';
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const PHONE_RE = /^\+?[\d\s()-]{6,20}$/;

const JWT_SECRET = process.env.JWT_SECRET || 'preyone-jwt-secret-change-in-production';

function getJwtSecret(): string {
  return JWT_SECRET;
}

function budgetBaseUrl(): string {
  return (process.env.BUDGET_BASE_URL || 'https://budget.preyone.com').replace(/\/$/, '');
}

interface BudgetUserRow {
  id: string;
  email: string;
  password_hash: string;
  full_name: string;
  phone: string | null;
  plan: string;
  subscription_status: string;
  subscription_started_at: string | Date | null;
  subscription_expires_at: string | Date | null;
  last_login_at: string | Date | null;
  created_at: string | Date;
}

function subscriptionActive(user: BudgetUserRow): boolean {
  if (user.subscription_status !== 'active') return false;
  if (!user.subscription_expires_at) return false;
  return new Date(user.subscription_expires_at).getTime() > Date.now();
}

interface SubscriptionView {
  plan: string;
  planName: string;
  price: number;
  currency: 'USD';
  status: 'active' | 'inactive' | 'expired' | 'cancelled';
  active: boolean;
  startedAt: string | null;
  expiresAt: string | null;
}

function subscriptionView(user: BudgetUserRow): SubscriptionView {
  const active = subscriptionActive(user);
  let status = (user.subscription_status || 'inactive') as SubscriptionView['status'];
  if (status === 'active' && !active) status = 'expired';
  return {
    plan: user.plan || PLAN_ID,
    planName: PLAN_NAME,
    price: PRICE_USD,
    currency: 'USD',
    status,
    active,
    startedAt: user.subscription_started_at ? new Date(user.subscription_started_at).toISOString() : null,
    expiresAt: user.subscription_expires_at ? new Date(user.subscription_expires_at).toISOString() : null,
  };
}

function publicUser(user: BudgetUserRow) {
  return {
    id: user.id,
    email: user.email,
    fullName: user.full_name,
    phone: user.phone,
    createdAt: new Date(user.created_at).toISOString(),
  };
}

function paymentMethodLabel(method: string): string {
  const normalized = String(method || '').trim().toLowerCase();
  if (normalized === 'ecocash') return 'EcoCash';
  if (normalized === 'innbucks') return 'InnBucks';
  if (normalized === 'omari') return "O'mari";
  if (normalized === 'voucher') return 'a Preyone voucher';
  return 'Preyone Payment';
}

/** Fire-and-forget activation email; a mail failure must never fail a payment. */
function notifySubscriptionActivated(user: BudgetUserRow, method: string): void {
  if (!user.subscription_expires_at) return;
  void sendBudgetSubscriptionActivated(
    user.email,
    user.full_name,
    new Date(user.subscription_expires_at).toISOString(),
    paymentMethodLabel(method)
  ).catch((error: unknown) => {
    console.error('Budget activation email failed:', error);
  });
}

function gatePayload(user: BudgetUserRow) {
  return {
    user: publicUser(user),
    subscription: subscriptionView(user),
    price: { amount: PRICE_USD, currency: 'USD', label: '$1 / month' },
  };
}

// ---------------------------------------------------------------------------
// Session handling
// ---------------------------------------------------------------------------

function readToken(req: Request): string | null {
  const cookies = (req as Request & { cookies?: Record<string, string> }).cookies;
  const cookie = cookies?.[COOKIE_NAME];
  if (typeof cookie === 'string' && cookie) return cookie;
  const header = req.headers.authorization;
  if (typeof header === 'string' && header.startsWith('Bearer ')) return header.slice(7).trim() || null;
  return null;
}

async function currentBudgetUser(req: Request): Promise<BudgetUserRow | null> {
  const token = readToken(req);
  if (!token) return null;
  try {
    const payload = jwt.verify(token, getJwtSecret(), {
      algorithms: ['HS256'],
      audience: JWT_AUDIENCE,
    }) as { sub?: string };
    const id = typeof payload.sub === 'string' ? payload.sub : '';
    if (!id) return null;
    const { rows } = await pool.query<BudgetUserRow>(
      `SELECT id, email, password_hash, full_name, phone, plan, subscription_status,
              subscription_started_at, subscription_expires_at, last_login_at, created_at
         FROM budget_users
        WHERE id = $1`,
      [id]
    );
    return rows[0] ?? null;
  } catch {
    return null;
  }
}

function setSessionCookie(res: Response, user: BudgetUserRow): void {
  const token = jwt.sign(
    { sub: user.id, email: user.email, kind: 'budget' },
    getJwtSecret(),
    { algorithm: 'HS256', audience: JWT_AUDIENCE, expiresIn: '30d' }
  );
  res.cookie(COOKIE_NAME, token, {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    path: '/',
    maxAge: 30 * 24 * 60 * 60 * 1000,
  });
}

function clearSessionCookie(res: Response): void {
  res.clearCookie(COOKIE_NAME, { path: '/' });
}

// Parse a cookie even when cookie-parser is not in front of this router.
budgetRouter.use((req: Request, _res: Response, next: NextFunction) => {
  const store = req as Request & { cookies?: Record<string, string> };
  if (!store.cookies) {
    const raw = req.headers.cookie || '';
    const parsed: Record<string, string> = {};
    for (const part of raw.split(';')) {
      const index = part.indexOf('=');
      if (index < 1) continue;
      const key = part.slice(0, index).trim();
      const value = part.slice(index + 1).trim();
      if (key) parsed[key] = decodeURIComponent(value);
    }
    store.cookies = parsed;
  }
  next();
});

function requireJson(req: Request, res: Response, next: NextFunction): void {
  if (['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method)) {
    const contentType = String(req.headers['content-type'] || '').toLowerCase();
    if (!contentType.includes('application/json')) {
      res.status(415).json({ error: 'Content-Type must be application/json' });
      return;
    }
  }
  next();
}

function safeEqual(a: string, b: string): boolean {
  const left = Buffer.from(String(a || ''));
  const right = Buffer.from(String(b || ''));
  if (left.length !== right.length) return false;
  return timingSafeEqual(left, right);
}

// ---------------------------------------------------------------------------
// Rate limits: signup/login are cheap to abuse, autosave is not.
// ---------------------------------------------------------------------------

const signupLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 12,
  message: { error: 'Too many sign-up attempts. Please try again later.' },
  standardHeaders: true,
  legacyHeaders: false,
});

const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 30,
  message: { error: 'Too many sign-in attempts. Please try again later.' },
  standardHeaders: true,
  legacyHeaders: false,
});

const checkoutLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 20,
  message: { error: 'Too many payment attempts. Please try again in a few minutes.' },
  standardHeaders: true,
  legacyHeaders: false,
});

// Password reset sends email and changes credentials, so it is kept strict.
const resetLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 5,
  message: { error: 'Too many password reset requests. Please try again in a few minutes.' },
  standardHeaders: true,
  legacyHeaders: false,
});

function passwordProblem(password: string): string | null {
  if (password.length < 8 || password.length > 72) {
    return 'Password must be between 8 and 72 characters.';
  }
  if (!/[A-Za-z]/.test(password) || !/\d/.test(password)) {
    return 'Password must include at least one letter and one number.';
  }
  return null;
}

// Voucher codes are short enough to guess, so redemption gets its own strict
// limit. Real customers enter one code, not fifteen.
const voucherLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 15,
  message: { error: 'Too many voucher attempts. Please try again in a few minutes.' },
  standardHeaders: true,
  legacyHeaders: false,
});

// ---------------------------------------------------------------------------
// Subscription extension (shared by Pesepay settlement and voucher payment)
// ---------------------------------------------------------------------------

async function extendSubscription(client: PoolClient, userId: string): Promise<BudgetUserRow | null> {
  const { rows } = await client.query<BudgetUserRow>(
    `UPDATE budget_users
        SET subscription_status = 'active',
            plan = $2,
            subscription_started_at = COALESCE(subscription_started_at, NOW()),
            subscription_expires_at =
              GREATEST(COALESCE(subscription_expires_at, NOW()), NOW()) + ($3 || ' days')::interval,
            updated_at = NOW()
      WHERE id = $1
      RETURNING id, email, password_hash, full_name, phone, plan, subscription_status,
                subscription_started_at, subscription_expires_at, last_login_at, created_at`,
    [userId, PLAN_ID, String(SUBSCRIPTION_DAYS)]
  );
  return rows[0] ?? null;
}

class VoucherError extends Error {
  status: number;

  constructor(message: string, status = 400) {
    super(message);
    this.name = 'VoucherError';
    this.status = status;
  }
}

interface BudgetVoucherRow {
  id: string;
  code: string;
  max_uses: number;
  used_count: number;
  expires_at: string | Date | null;
  shelf_expires_at: string | Date | null;
  activated_at: string | Date | null;
  price_amount: string | number | null;
  is_disabled: boolean;
  deleted_at: string | Date | null;
  voided_at: string | Date | null;
}

interface VoucherRedemptionView {
  code: string;
  valueUsd: number;
  daysGranted: number;
}

/**
 * Spend one Preyone voucher on 30 days of Budget.
 *
 * The caller must already be inside a transaction. The voucher row is locked
 * FOR UPDATE so a code cannot be spent twice concurrently (here or on the WiFi
 * portal), one allocation is consumed, and the redemption is recorded before
 * the subscription is extended. Any thrown VoucherError rolls the whole thing
 * back, including signup.
 */
async function applyVoucher(
  client: PoolClient,
  userId: string,
  rawCode: string
): Promise<{ user: BudgetUserRow; voucher: VoucherRedemptionView }> {
  const code = String(rawCode ?? '').trim();
  if (!code) throw new VoucherError('Enter the voucher code from your card or SMS.');
  if (code.length > 64) throw new VoucherError('That voucher code is not valid.');

  const { rows } = await client.query<BudgetVoucherRow>(
    `SELECT id, code, max_uses, used_count, expires_at, shelf_expires_at, activated_at,
            price_amount, is_disabled, deleted_at, voided_at
       FROM vouchers
      WHERE UPPER(code) = $1
      FOR UPDATE`,
    [code.toUpperCase()]
  );
  const voucher = rows[0];
  if (!voucher || voucher.deleted_at) throw new VoucherError('That voucher code was not found.');
  if (voucher.voided_at || voucher.is_disabled) throw new VoucherError('That voucher is no longer active.');
  if (voucher.used_count >= voucher.max_uses) throw new VoucherError('That voucher has already been used.');
  if (voucher.expires_at && new Date(voucher.expires_at).getTime() <= Date.now()) {
    throw new VoucherError('That voucher has expired.');
  }
  if (
    voucher.used_count === 0 &&
    !voucher.activated_at &&
    voucher.shelf_expires_at &&
    new Date(voucher.shelf_expires_at).getTime() <= Date.now()
  ) {
    throw new VoucherError('That voucher has expired.');
  }

  // Budget costs $1, so a cheaper voucher would sell a month for less than the
  // product price. Unpriced vouchers are refused rather than guessed at.
  const value = voucher.price_amount === null ? NaN : Number(voucher.price_amount);
  if (!Number.isFinite(value) || value + 0.005 < PRICE_USD) {
    throw new VoucherError('That voucher is not worth at least $1.00, the monthly Budget price.');
  }

  const already = await client.query('SELECT 1 FROM budget_voucher_redemptions WHERE voucher_id = $1', [
    voucher.id,
  ]);
  if (already.rowCount) throw new VoucherError('That voucher has already paid for Preyone Budget.');

  await client.query('UPDATE vouchers SET used_count = used_count + 1 WHERE id = $1', [voucher.id]);
  try {
    await client.query(
      `INSERT INTO budget_voucher_redemptions (user_id, voucher_id, voucher_code, value_usd, days_granted)
       VALUES ($1, $2, $3, $4, $5)`,
      [userId, voucher.id, voucher.code, value.toFixed(2), SUBSCRIPTION_DAYS]
    );
  } catch (error) {
    if ((error as { code?: string }).code === '23505') {
      throw new VoucherError('That voucher has already paid for Preyone Budget.');
    }
    throw error;
  }

  const user = await extendSubscription(client, userId);
  if (!user) throw new Error('Budget account disappeared during voucher redemption.');

  return {
    user,
    voucher: { code: voucher.code, valueUsd: value, daysGranted: SUBSCRIPTION_DAYS },
  };
}

// ---------------------------------------------------------------------------
// Auth
// ---------------------------------------------------------------------------

budgetRouter.post('/auth/signup', requireJson, signupLimiter, async (req: Request, res: Response) => {
  const fullName = String(req.body?.fullName ?? '').trim();
  const email = String(req.body?.email ?? '').trim().toLowerCase();
  const password = String(req.body?.password ?? '');
  const phone = String(req.body?.phone ?? '').trim();

  if (fullName.length < 2 || fullName.length > 120) {
    res.status(400).json({ error: 'Please enter your full name.' });
    return;
  }
  if (!EMAIL_RE.test(email) || email.length > 254) {
    res.status(400).json({ error: 'Please enter a valid email address.' });
    return;
  }
  const passwordIssue = passwordProblem(password);
  if (passwordIssue) {
    res.status(400).json({ error: passwordIssue });
    return;
  }
  if (phone && !PHONE_RE.test(phone)) {
    res.status(400).json({ error: 'Please enter a valid phone number.' });
    return;
  }
  const voucherCode = String(req.body?.voucherCode ?? '').trim();
  if (voucherCode.length > 64) {
    res.status(400).json({ error: 'That voucher code is not valid.' });
    return;
  }

  const client = await pool.connect();
  try {
    const passwordHash = await bcrypt.hash(password, 12);
    await client.query('BEGIN');
    const { rows } = await client.query<BudgetUserRow>(
      `INSERT INTO budget_users (email, password_hash, full_name, phone)
       VALUES ($1, $2, $3, $4)
       RETURNING id, email, password_hash, full_name, phone, plan, subscription_status,
                 subscription_started_at, subscription_expires_at, last_login_at, created_at`,
      [email, passwordHash, fullName, phone || null]
    );
    let user = rows[0];
    let voucher: VoucherRedemptionView | undefined;
    if (voucherCode) {
      const applied = await applyVoucher(client, user.id, voucherCode);
      user = applied.user;
      voucher = applied.voucher;
    }
    await client.query('COMMIT');
    if (voucher) notifySubscriptionActivated(user, 'voucher');
    setSessionCookie(res, user);
    res.status(201).json({ ...gatePayload(user), ...(voucher ? { voucher } : {}) });
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    if (error instanceof VoucherError) {
      res.status(error.status).json({ error: error.message, code: 'VOUCHER_INVALID' });
      return;
    }
    const code = (error as { code?: string }).code;
    if (code === '23505' || code === '23514') {
      res.status(409).json({ error: 'An account with that email already exists.' });
      return;
    }
    console.error('Budget signup failed:', error);
    res.status(500).json({ error: 'Could not create your account. Please try again.' });
  } finally {
    client.release();
  }
});

budgetRouter.post('/auth/login', requireJson, loginLimiter, async (req: Request, res: Response) => {
  const email = String(req.body?.email ?? '').trim().toLowerCase();
  const password = String(req.body?.password ?? '');
  if (!EMAIL_RE.test(email) || !password) {
    res.status(400).json({ error: 'Enter your email and password.' });
    return;
  }

  try {
    const { rows } = await pool.query<BudgetUserRow>(
      `SELECT id, email, password_hash, full_name, phone, plan, subscription_status,
              subscription_started_at, subscription_expires_at, last_login_at, created_at
         FROM budget_users
        WHERE email = $1`,
      [email]
    );
    const user = rows[0];
    if (!user || !(await bcrypt.compare(password, user.password_hash))) {
      res.status(401).json({ error: 'Email or password is incorrect.' });
      return;
    }
    await pool.query(`UPDATE budget_users SET last_login_at = NOW() WHERE id = $1`, [user.id]);
    setSessionCookie(res, user);
    res.json(gatePayload(user));
  } catch (error) {
    console.error('Budget login failed:', error);
    res.status(500).json({ error: 'Could not sign you in. Please try again.' });
  }
});

// Forgot password: always answers the same way so the endpoint cannot be
// used to discover which emails have Budget accounts. The single-use token
// lives for one hour and is cleared the moment the password changes.
budgetRouter.post('/auth/forgot-password', requireJson, resetLimiter, async (req: Request, res: Response) => {
  const email = String(req.body?.email ?? '').trim().toLowerCase();
  if (!email || email.length > 254) {
    res.status(400).json({ error: 'Enter the email address on your account.' });
    return;
  }

  const generic = { message: 'If that account is registered, a reset link has been sent to its email address.' };
  try {
    const { rows } = await pool.query<{ id: string; email: string; full_name: string }>(
      'SELECT id, email, full_name FROM budget_users WHERE email = $1',
      [email]
    );
    const user = rows[0];
    if (user) {
      const token = uuidv4();
      const expiresAt = new Date(Date.now() + 60 * 60 * 1000);
      await pool.query(
        'UPDATE budget_users SET password_reset_token = $1, password_reset_expires_at = $2 WHERE id = $3',
        [token, expiresAt, user.id]
      );
      void sendBudgetPasswordReset(user.email, token, user.full_name).catch(() => undefined);
    }
    res.json(generic);
  } catch (error) {
    console.error('Budget password reset request failed:', error);
    res.json(generic);
  }
});

budgetRouter.get('/auth/reset-password/verify', async (req: Request, res: Response) => {
  const token = String(req.query?.token ?? '').trim();
  if (!token) {
    res.status(400).json({ error: 'This reset link is invalid or has expired. Request a new one.', code: 'RESET_INVALID' });
    return;
  }
  try {
    const { rows } = await pool.query(
      'SELECT id FROM budget_users WHERE password_reset_token = $1 AND password_reset_expires_at > NOW()',
      [token]
    );
    if (!rows[0]) {
      res.status(400).json({ error: 'This reset link is invalid or has expired. Request a new one.', code: 'RESET_INVALID' });
      return;
    }
    res.json({ valid: true });
  } catch (error) {
    console.error('Budget reset token verify failed:', error);
    res.status(500).json({ error: 'Could not check that reset link. Please try again.' });
  }
});

budgetRouter.post('/auth/reset-password', requireJson, resetLimiter, async (req: Request, res: Response) => {
  const token = String(req.body?.token ?? '').trim();
  const password = String(req.body?.password ?? '');
  const passwordIssue = passwordProblem(password);
  if (passwordIssue) {
    res.status(400).json({ error: passwordIssue });
    return;
  }
  if (!token) {
    res.status(400).json({ error: 'This reset link is invalid or has expired. Request a new one.', code: 'RESET_INVALID' });
    return;
  }

  try {
    const passwordHash = await bcrypt.hash(password, 12);
    const { rows } = await pool.query<{ id: string }>(
      `UPDATE budget_users
          SET password_hash = $2,
              password_reset_token = NULL,
              password_reset_expires_at = NULL,
              updated_at = NOW()
        WHERE password_reset_token = $1 AND password_reset_expires_at > NOW()
        RETURNING id`,
      [token, passwordHash]
    );
    if (!rows[0]) {
      res.status(400).json({ error: 'This reset link is invalid or has expired. Request a new one.', code: 'RESET_INVALID' });
      return;
    }
    res.json({ success: true, message: 'Your password has been updated. Sign in with your new password.' });
  } catch (error) {
    console.error('Budget password reset failed:', error);
    res.status(500).json({ error: 'Could not update your password. Please try again.' });
  }
});

budgetRouter.post('/auth/logout', (_req: Request, res: Response) => {
  clearSessionCookie(res);
  res.json({ success: true });
});

budgetRouter.get('/auth/me', async (req: Request, res: Response) => {
  const user = await currentBudgetUser(req);
  if (!user) {
    res.status(401).json({ error: 'Not signed in' });
    return;
  }
  res.json(gatePayload(user));
});

// ---------------------------------------------------------------------------
// Budget state (the whole AppState document)
// ---------------------------------------------------------------------------

async function loadBudgetState(userId: string) {
  const { rows } = await pool.query<{ state: unknown; updated_at: string }>(
    `SELECT state, updated_at FROM budget_states WHERE user_id = $1`,
    [userId]
  );
  const row = rows[0];
  return row
    ? { state: row.state, updatedAt: new Date(row.updated_at).toISOString() }
    : { state: null, updatedAt: null };
}

budgetRouter.get('/state', async (req: Request, res: Response) => {
  const user = await currentBudgetUser(req);
  if (!user) {
    res.status(401).json({ error: 'Not signed in' });
    return;
  }
  if (!subscriptionActive(user)) {
    res.status(402).json({
      error: 'A $1/month subscription is required to use Preyone Budget.',
      code: 'SUBSCRIPTION_REQUIRED',
      ...gatePayload(user),
    });
    return;
  }
  try {
    res.json(await loadBudgetState(user.id));
  } catch (error) {
    console.error('Budget state load failed:', error);
    res.status(500).json({ error: 'Could not load your budget.' });
  }
});

budgetRouter.put('/state', requireJson, async (req: Request, res: Response) => {
  const user = await currentBudgetUser(req);
  if (!user) {
    res.status(401).json({ error: 'Not signed in' });
    return;
  }
  if (!subscriptionActive(user)) {
    res.status(402).json({
      error: 'A $1/month subscription is required to save your budget.',
      code: 'SUBSCRIPTION_REQUIRED',
      ...gatePayload(user),
    });
    return;
  }

  const state = req.body?.state;
  if (!state || typeof state !== 'object' || Array.isArray(state)) {
    res.status(400).json({ error: 'A valid budget state object is required.' });
    return;
  }

  let serialized: string;
  try {
    serialized = JSON.stringify(state);
  } catch {
    res.status(400).json({ error: 'Budget state could not be serialized.' });
    return;
  }
  if (serialized.length > 4 * 1024 * 1024) {
    res.status(413).json({ error: 'Budget state is too large.' });
    return;
  }

  try {
    const { rows } = await pool.query<{ updated_at: string }>(
      `INSERT INTO budget_states (user_id, state, updated_at)
       VALUES ($1, $2::jsonb, NOW())
       ON CONFLICT (user_id) DO UPDATE
         SET state = EXCLUDED.state, updated_at = NOW()
       RETURNING updated_at`,
      [user.id, serialized]
    );
    res.json({ success: true, updatedAt: new Date(rows[0].updated_at).toISOString() });
  } catch (error) {
    console.error('Budget state save failed:', error);
    res.status(500).json({ error: 'Could not save your budget.' });
  }
});

// ---------------------------------------------------------------------------
// Subscription
// ---------------------------------------------------------------------------

budgetRouter.get('/subscription', async (req: Request, res: Response) => {
  const user = await currentBudgetUser(req);
  if (!user) {
    res.status(401).json({ error: 'Not signed in' });
    return;
  }
  res.json(gatePayload(user));
});

budgetRouter.get('/subscription/rails', (_req: Request, res: Response) => {
  const rails = listAvailableRails('USD').map((rail) => ({
    id: rail.rail,
    label:
      rail.rail === 'ecocash' ? 'EcoCash'
      : rail.rail === 'innbucks' ? 'InnBucks'
      : rail.rail === 'omari' ? "O'mari"
      : 'Preyone Payment',
    currency: 'USD',
    min: rail.min,
    max: rail.max,
    requiresPhone: rail.requiresPhone,
  }));
  res.json({ price: { amount: PRICE_USD, currency: 'USD', label: '$1 / month' }, rails });
});

// A Preyone voucher worth at least $1 buys the same 30 days as a $1 payment.
budgetRouter.post('/subscription/redeem-voucher', requireJson, voucherLimiter, async (req: Request, res: Response) => {
  const user = await currentBudgetUser(req);
  if (!user) {
    res.status(401).json({ error: 'Sign in to redeem a voucher.' });
    return;
  }

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const applied = await applyVoucher(client, user.id, String(req.body?.code ?? ''));
    await client.query('COMMIT');
    notifySubscriptionActivated(applied.user, 'voucher');
    res.json({ ...gatePayload(applied.user), voucher: applied.voucher });
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    if (error instanceof VoucherError) {
      res.status(error.status).json({ error: error.message, code: 'VOUCHER_INVALID' });
      return;
    }
    console.error('Budget voucher redemption failed:', error);
    res.status(500).json({ error: 'Could not redeem that voucher. Please try again.' });
  } finally {
    client.release();
  }
});

interface BudgetPaymentRow {
  id: string;
  user_id: string;
  reference: string;
  provider_reference: string | null;
  amount: string;
  currency: string;
  payment_method: string;
  status: string;
  webhook_token: string;
}

async function settleBudgetPayment(
  reference: string,
  providerReference: string | null
): Promise<{ found: boolean; applied: boolean; alreadySettled: boolean; subscription: SubscriptionView | null }> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const { rows } = await client.query<BudgetPaymentRow>(
      `SELECT id, user_id, reference, provider_reference, amount, currency, payment_method,
              status, webhook_token
         FROM budget_payments
        WHERE reference = $1
        FOR UPDATE`,
      [reference]
    );
    const payment = rows[0];
    if (!payment) {
      await client.query('ROLLBACK');
      return { found: false, applied: false, alreadySettled: false, subscription: null };
    }
    if (payment.status === 'completed') {
      const { rows: userRows } = await client.query<BudgetUserRow>(
        `SELECT id, email, password_hash, full_name, phone, plan, subscription_status,
                subscription_started_at, subscription_expires_at, last_login_at, created_at
           FROM budget_users WHERE id = $1`,
        [payment.user_id]
      );
      await client.query('COMMIT');
      return {
        found: true,
        applied: false,
        alreadySettled: true,
        subscription: userRows[0] ? subscriptionView(userRows[0]) : null,
      };
    }

    await client.query(
      `UPDATE budget_payments
          SET status = 'completed',
              paid_at = NOW(),
              updated_at = NOW(),
              provider_reference = COALESCE($2, provider_reference)
        WHERE id = $1`,
      [payment.id, providerReference]
    );

    const updated = await extendSubscription(client, payment.user_id);

    await client.query('COMMIT');
    if (updated) notifySubscriptionActivated(updated, payment.payment_method);
    return {
      found: true,
      applied: true,
      alreadySettled: false,
      subscription: updated ? subscriptionView(updated) : null,
    };
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

budgetRouter.post('/subscription/checkout', requireJson, checkoutLimiter, async (req: Request, res: Response) => {
  const user = await currentBudgetUser(req);
  if (!user) {
    res.status(401).json({ error: 'Sign in to subscribe.' });
    return;
  }

  const method = String(req.body?.paymentMethod ?? 'ecocash').trim().toLowerCase();
  const rail = listAvailableRails('USD').find((entry) => entry.rail === method);
  if (!rail) {
    res.status(400).json({ error: 'Unsupported payment method. Choose EcoCash, InnBucks or O\'mari.' });
    return;
  }

  const phone = String(req.body?.phone ?? user.phone ?? '').trim();
  if (rail.requiresPhone && !PHONE_RE.test(phone)) {
    res.status(400).json({ error: 'Enter the mobile number that will approve the payment.' });
    return;
  }

  const currency = normalizeGatewayCurrency('USD');
  if (!currency) {
    res.status(500).json({ error: 'USD payments are not configured.' });
    return;
  }

  const reference = `PBUDGET-${uuidv4().slice(0, 8).toUpperCase()}-${Date.now()}`;
  const webhookToken = randomBytes(24).toString('hex');
  const resultUrl = `${budgetBaseUrl()}/api/budget/payments/callback?reference=${encodeURIComponent(reference)}&token=${webhookToken}`;
  const returnUrl = `${budgetBaseUrl()}/?payment=return&reference=${encodeURIComponent(reference)}`;

  try {
    await pool.query(
      `INSERT INTO budget_payments
         (user_id, reference, amount, currency, payment_method, plan, status, webhook_token)
       VALUES ($1, $2, $3, 'USD', $4, $5, 'pending', $6)`,
      [user.id, reference, PRICE_USD, method, PLAN_ID, webhookToken]
    );

    const gateway = await initiatePesepayPayment({
      amount: PRICE_USD,
      currencyCode: currency,
      paymentMethod: method,
      reasonForPayment: 'Preyone Budget — $1.00 monthly subscription',
      reference,
      phone: phone || undefined,
      email: user.email,
      fullName: user.full_name,
      returnUrl,
      resultUrl,
    });

    if (!gateway.success) {
      await pool.query(
        `UPDATE budget_payments SET status = 'failed', error_message = $2, updated_at = NOW()
          WHERE reference = $1`,
        [reference, gateway.error || 'The payment provider declined the request']
      );
      res.status(400).json({ error: gateway.error || 'Could not start the payment.', reference });
      return;
    }

    await pool.query(
      `UPDATE budget_payments
          SET provider_reference = $2, redirect_url = $3, poll_url = $4, updated_at = NOW()
        WHERE reference = $1`,
      [reference, gateway.referenceNumber || null, gateway.redirectUrl || null, gateway.pollUrl || null]
    );

    res.json({
      success: true,
      reference,
      amount: PRICE_USD,
      currency: 'USD',
      paymentMethod: method,
      redirectUrl: gateway.redirectUrl || null,
      pollUrl: gateway.pollUrl || null,
      instructions: gateway.instructions || null,
    });
  } catch (error) {
    console.error('Budget checkout failed:', error);
    res.status(500).json({ error: 'Could not start the payment. Please try again.' });
  }
});

budgetRouter.get('/subscription/status/:reference', async (req: Request, res: Response) => {
  const user = await currentBudgetUser(req);
  if (!user) {
    res.status(401).json({ error: 'Not signed in' });
    return;
  }

  const reference = String(req.params.reference || '').trim();
  if (!reference) {
    res.status(400).json({ error: 'Missing payment reference.' });
    return;
  }

  try {
    const { rows } = await pool.query<BudgetPaymentRow & { error_message: string | null }>(
      `SELECT id, user_id, reference, provider_reference, amount, currency, payment_method,
              status, webhook_token
         FROM budget_payments
        WHERE reference = $1 AND user_id = $2`,
      [reference, user.id]
    );
    const payment = rows[0];
    if (!payment) {
      res.status(404).json({ error: 'Payment not found.' });
      return;
    }

    if (payment.status !== 'completed') {
      const check = await verifyPaymentStatus(payment.provider_reference || reference);
      const status = String(check.status || '').toUpperCase();
      if (check.found && PESEPAY_SUCCESS_STATUSES.includes(status)) {
        if (check.amount !== undefined && Math.abs(Number(payment.amount) - Number(check.amount)) > 0.01) {
          res.status(400).json({ error: 'The paid amount did not match the $1 subscription.' });
          return;
        }
        await settleBudgetPayment(payment.reference, payment.provider_reference);
      } else if (check.found && PESEPAY_FAILED_STATUSES.includes(status)) {
        await pool.query(
          `UPDATE budget_payments
              SET status = 'failed', error_message = $2, updated_at = NOW()
            WHERE id = $1 AND status = 'pending'`,
          [payment.id, `Payment ${status || 'declined'}`]
        );
      }
    }

    const { rows: userRows } = await pool.query<BudgetUserRow>(
      `SELECT id, email, password_hash, full_name, phone, plan, subscription_status,
              subscription_started_at, subscription_expires_at, last_login_at, created_at
         FROM budget_users WHERE id = $1`,
      [user.id]
    );
    const fresh = userRows[0] ?? user;
    const { rows: paymentRows } = await pool.query<{ status: string; error_message: string | null }>(
      `SELECT status, error_message FROM budget_payments WHERE id = $1`,
      [payment.id]
    );
    const paymentState = paymentRows[0];
    res.json({
      ...gatePayload(fresh),
      reference,
      payment: {
        status: paymentState?.status ?? payment.status,
        error: paymentState?.error_message ?? null,
      },
    });
  } catch (error) {
    console.error('Budget payment status failed:', error);
    res.status(500).json({ error: 'Could not check the payment status.' });
  }
});

// ---------------------------------------------------------------------------
// Pesepay server-to-server callback
// ---------------------------------------------------------------------------

budgetRouter.post('/payments/callback', async (req: Request, res: Response) => {
  const reference = String(req.query?.reference ?? '').trim();
  const token = String(req.query?.token ?? '').trim();
  if (!reference || !token) {
    res.status(400).json({ error: 'Missing payment reference' });
    return;
  }

  try {
    const { rows } = await pool.query<BudgetPaymentRow>(
      `SELECT id, user_id, reference, provider_reference, amount, currency, payment_method,
              status, webhook_token
         FROM budget_payments
        WHERE reference = $1`,
      [reference]
    );
    const payment = rows[0];
    if (!payment) {
      res.status(404).json({ error: 'Payment not found' });
      return;
    }

    const integrationKey = process.env.PESEPAY_INTEGRATION_KEY || process.env.PESEPAY_API_KEY || '';
    const providedKey = req.header('authorization') || '';
    const tokenMatches = safeEqual(token, payment.webhook_token);
    const keyMatches = Boolean(integrationKey) && safeEqual(providedKey, integrationKey);
    if (!tokenMatches && !keyMatches) {
      res.status(401).json({ error: 'Unauthorized' });
      return;
    }

    const payload = req.body?.payload
      ? decryptResponse(req.body.payload, process.env.PESEPAY_ENCRYPTION_KEY || '')
      : req.body;
    if (!payload || typeof payload !== 'object') {
      res.status(400).json({ error: 'Invalid payload' });
      return;
    }

    const candidates = [
      payload.merchantReference,
      payload.merchant_reference,
      payload.referenceNumber,
      payload.reference,
    ].filter((value: unknown): value is string => typeof value === 'string' && value.length > 0);
    if (candidates.length > 0 && !candidates.includes(reference)) {
      res.status(400).json({ error: 'Reference mismatch' });
      return;
    }

    const transactionStatus = String(
      payload.transactionStatus || payload.transaction_status || payload.status || ''
    ).toUpperCase();

    if (!PESEPAY_SUCCESS_STATUSES.includes(transactionStatus)) {
      if (PESEPAY_FAILED_STATUSES.includes(transactionStatus)) {
        await pool.query(
          `UPDATE budget_payments
              SET status = 'failed', error_message = $2, updated_at = NOW()
            WHERE id = $1 AND status = 'pending'`,
          [payment.id, `Payment ${transactionStatus}`]
        );
      }
      res.status(200).json({
        success: true,
        reference,
        status: transactionStatus || 'PENDING',
        applied: false,
      });
      return;
    }

    const receivedAmount = payload.amountDetails?.amount ?? payload.amount;
    if (receivedAmount !== undefined && receivedAmount !== null && receivedAmount !== '') {
      if (Math.abs(Number(payment.amount) - Number(receivedAmount)) > 0.01) {
        res.status(400).json({ error: 'Amount mismatch' });
        return;
      }
    }

    const providerReference = payload.referenceNumber || payload.reference || null;
    const settled = await settleBudgetPayment(reference, providerReference);
    res.json({
      success: true,
      reference,
      applied: settled.applied,
      alreadySettled: settled.alreadySettled,
      subscription: settled.subscription,
    });
  } catch (error) {
    console.error('Budget payment callback failed:', error);
    res.status(500).json({ error: 'Callback processing failed' });
  }
});

// Browser fallback: Pesepay may redirect a stray GET to the resultUrl. Send the
// customer back into the app rather than showing JSON in a tab.
budgetRouter.get('/payments/callback', (req: Request, res: Response) => {
  const reference = String(req.query?.reference ?? '').trim();
  const target = `${budgetBaseUrl()}/?payment=return${reference ? `&reference=${encodeURIComponent(reference)}` : ''}`;
  res.redirect(302, target);
});
