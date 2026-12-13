import { Router, Request, Response } from 'express';
import bcrypt from 'bcryptjs';
import crypto from 'crypto';
import rateLimit from 'express-rate-limit';
import { pool } from '../db/pool';
import { recordAuditLog } from './adminAuth';
import {
  sendHomePasswordChangedEmail,
  sendHomePasswordResetEmail,
  sendHomeVerificationEmail,
  sendHomeWelcomeEmail,
} from '../services/homeEmail';

/**
 * Public Preyone Home account lifecycle (`homeautomate.preyone.com`):
 * signup → email verification → sign-in, plus resend/reset mail flows.
 *
 * Deliberately separate from `/api/admin/auth/signup` (staff onboarding):
 * a home signup creates its OWN company (tenant) and a least-privilege
 * Staff account bound to it, pre-approved and gated only by email
 * verification. The staff endpoint must never gain self-serve tenant
 * creation — its company binding is intentionally conservative.
 *
 * Mounted BEFORE the protected homeAutomateRouter on the same prefix; this
 * router only defines `/auth/*`, everything else falls through.
 */
export const homeSignupRouter = Router();

// Mirrors the one on POST /api/admin/auth/login (10 / 15 min / IP).
const signupLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 10,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many attempts. Try again in 15 minutes.' },
});

// Resend/forgot are cheaper to probe than signup, so they get their own,
// stricter bucket and always answer generically (no enumeration).
const mailLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 5,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many requests. Try again in 15 minutes.' },
});

// Same disposable-domain block as the console signup.
const DISPOSABLE_DOMAINS = new Set([
  'aol.com', 'mailinator.com', 'tempmail.com', 'guerrillamail.com',
  '10minutemail.com', 'yopmail.com', 'throwaway.email', 'trashmail.com',
  'sharklasers.com', 'mail.tm', 'temp-mail.org', 'temp-mail.io',
  'getairmail.com', 'emailfake.com', 'mailnator.com', 'dispostable.com',
]);

const str = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');
const normEmail = (v: unknown): string => str(v).toLowerCase();
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
// Same poison value the console reset uses (adminAuth REVOKED_SID): kills the
// SSO mirror token so no outstanding session survives a password reset.
const REVOKED_SID = '__revoked__';

// POST /api/homeautomate/auth/signup
homeSignupRouter.post('/auth/signup', signupLimiter, async (req: Request, res: Response) => {
  const fullName = str(req.body?.fullName);
  const homeName = str(req.body?.homeName);
  const email = normEmail(req.body?.email);
  const phone = str(req.body?.phone);
  const password = typeof req.body?.password === 'string' ? req.body.password : '';

  if (!fullName || !homeName || !email || !phone || !password) {
    res.status(422).json({ error: 'Full name, home name, email, phone and password are all required.' });
    return;
  }
  if (!EMAIL_RE.test(email)) {
    res.status(422).json({ error: 'Please enter a valid email address.' });
    return;
  }
  if (password.length < 8) {
    res.status(422).json({ error: 'Password must be at least 8 characters.' });
    return;
  }
  const domain = email.split('@')[1]?.toLowerCase();
  if (domain && DISPOSABLE_DOMAINS.has(domain)) {
    res.status(422).json({ error: 'Disposable email domains are not allowed. Use a real email address.' });
    return;
  }

  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    const { rows: companyRows } = await client.query<{ id: string }>(
      `INSERT INTO companies (name, email, support_phone, website, currency, product_line)
       VALUES ($1, $2, $3, $4, 'USD', 'home') RETURNING id`,
      [homeName, email, phone, 'https://homeautomate.preyone.com'],
    );
    const companyId = companyRows[0].id;

    const passwordHash = await bcrypt.hash(password, 12);
    const token = crypto.randomBytes(32).toString('hex');
    const { rows } = await client.query<{ id: string }>(
      `INSERT INTO admin_users
         (full_name, email, phone, role, password_hash, approved, email_verified, email_verification_token, portal_company_id)
       VALUES ($1, $2, $3, 'Staff', $4, TRUE, FALSE, $5, $6)
       RETURNING id`,
      [fullName, email, phone, passwordHash, token, companyId],
    );

    await client.query('COMMIT');

    await recordAuditLog(rows[0].id, fullName, 'home_signup', 'admin_user', rows[0].id, `Home account created for ${homeName}`);
    void sendHomeVerificationEmail(email, fullName, token).then((sent) => {
      if (!sent) console.error('[home-signup] verification email was not sent', { userId: rows[0].id });
    });

    res.status(201).json({
      message: 'Account created. Please verify your email to activate your home.',
      email,
    });
  } catch (err: any) {
    await client.query('ROLLBACK').catch(() => undefined);
    if (err?.code === '23505') {
      res.status(409).json({ error: 'This email is already registered. Please log in instead.', reason: 'email_taken' });
      return;
    }
    console.error('Home signup error:', err);
    res.status(500).json({ error: 'Could not create your account. Please try again.' });
  } finally {
    client.release();
  }
});

// GET /api/homeautomate/auth/verify-email?token=…
homeSignupRouter.get('/auth/verify-email', async (req: Request, res: Response) => {
  const token = str(req.query.token);
  if (!token) {
    res.status(400).json({ status: 'failed', error: 'Missing verification token.' });
    return;
  }
  try {
    const { rows } = await pool.query<{ id: string; full_name: string; email: string; portal_company_id: string | null }>(
      `UPDATE admin_users SET email_verified = TRUE, email_verification_token = NULL
        WHERE email_verification_token = $1
        RETURNING id, full_name, email, portal_company_id`,
      [token],
    );
    const user = rows[0];
    if (!user) {
      res.status(400).json({ status: 'failed', error: 'This verification link is invalid or has already been used.' });
      return;
    }
    await recordAuditLog(user.id, user.full_name, 'home_email_verified', 'admin_user', user.id, 'Home email verified');

    let homeName = 'Your home';
    if (user.portal_company_id) {
      const { rows: companyRows } = await pool.query<{ name: string }>(
        'SELECT name FROM companies WHERE id = $1',
        [user.portal_company_id],
      );
      if (companyRows[0]?.name) homeName = companyRows[0].name;
    }
    void sendHomeWelcomeEmail(user.email, user.full_name, homeName).then((sent) => {
      if (!sent) console.error('[home-signup] welcome email was not sent', { userId: user.id });
    });

    res.json({ status: 'verified', message: 'Your email is verified. You can now sign in to Preyone Home.' });
  } catch (err) {
    console.error('Home verify email error:', err);
    res.status(500).json({ status: 'failed', error: 'Verification failed. Please try again or contact support.' });
  }
});

// POST /api/homeautomate/auth/resend-verification — always generic 200.
homeSignupRouter.post('/auth/resend-verification', mailLimiter, async (req: Request, res: Response) => {
  const generic = { message: 'If that address is registered and unverified, a new verification email has been sent.' };
  const email = normEmail(req.body?.email);
  if (!email) {
    res.json(generic);
    return;
  }
  try {
    const { rows } = await pool.query<{ id: string; full_name: string; email: string; approved: boolean; email_verified: boolean; portal_company_id: string | null }>(
      'SELECT id, full_name, email, approved, email_verified, portal_company_id FROM admin_users WHERE email = $1',
      [email],
    );
    const user = rows[0];
    // Only home-realm, approved, unverified accounts get mail — staff recovery
    // stays on the console endpoint with its own template.
    if (user && user.portal_company_id && user.approved && !user.email_verified) {
      const token = crypto.randomBytes(32).toString('hex');
      await pool.query('UPDATE admin_users SET email_verification_token = $1 WHERE id = $2', [token, user.id]);
      await recordAuditLog(user.id, user.full_name, 'home_verification_resent', 'admin_user', user.id, 'Home verification email resent');
      void sendHomeVerificationEmail(user.email, user.full_name, token);
    }
    res.json(generic);
  } catch (err) {
    console.error('Home resend verification error:', err);
    res.json(generic);
  }
});

// POST /api/homeautomate/auth/forgot-password — always generic 200.
homeSignupRouter.post('/auth/forgot-password', mailLimiter, async (req: Request, res: Response) => {
  const generic = { message: 'If that email is registered, a reset link has been sent.' };
  const email = normEmail(req.body?.email);
  if (!email) {
    res.json(generic);
    return;
  }
  try {
    const { rows } = await pool.query<{ id: string; full_name: string; email: string; portal_company_id: string | null }>(
      'SELECT id, full_name, email, portal_company_id FROM admin_users WHERE email = $1',
      [email],
    );
    const user = rows[0];
    if (user && user.portal_company_id) {
      const token = crypto.randomBytes(32).toString('hex');
      const expiresAt = new Date(Date.now() + 60 * 60 * 1000);
      await pool.query(
        'UPDATE admin_users SET reset_token = $1, reset_token_expires_at = $2 WHERE id = $3',
        [token, expiresAt, user.id],
      );
      void sendHomePasswordResetEmail(user.email, user.full_name, token);
    }
    res.json(generic);
  } catch (err) {
    console.error('Home forgot password error:', err);
    res.json(generic);
  }
});

// POST /api/homeautomate/auth/reset-password — mirrors the console reset
// (session revocation + audit) with the home-branded changed notice.
homeSignupRouter.post('/auth/reset-password', async (req: Request, res: Response) => {
  const token = str(req.body?.token);
  const password = typeof req.body?.password === 'string' ? req.body.password : '';
  if (!token || !password) {
    res.status(422).json({ error: 'Token and password are required.' });
    return;
  }
  if (password.length < 8) {
    res.status(422).json({ error: 'Password must be at least 8 characters.' });
    return;
  }
  try {
    const { rows } = await pool.query<{ id: string; full_name: string; email: string }>(
      `SELECT id, full_name, email FROM admin_users
        WHERE reset_token = $1 AND reset_token_expires_at > NOW()`,
      [token],
    );
    const user = rows[0];
    if (!user) {
      res.status(400).json({ error: 'This reset link is invalid or has expired. Request a new one from the sign-in page.' });
      return;
    }
    const passwordHash = await bcrypt.hash(password, 12);
    await pool.query(
      'UPDATE admin_users SET password_hash = $1, reset_token = NULL, reset_token_expires_at = NULL WHERE id = $2',
      [passwordHash, user.id],
    );
    await pool.query('DELETE FROM admin_user_sessions WHERE admin_user_id = $1', [user.id]).catch(() => undefined);
    await pool.query('UPDATE admin_users SET active_sid = $1 WHERE id = $2', [REVOKED_SID, user.id]);
    await recordAuditLog(user.id, user.full_name, 'home_password_reset', 'admin_user', user.id, 'Password reset via email');
    void sendHomePasswordChangedEmail(user.email, user.full_name).then((sent) => {
      if (!sent) console.error('[home-signup] password-changed email was not sent', { userId: user.id });
    });
    res.json({ message: 'Password has been reset. You can now sign in.' });
  } catch (err) {
    console.error('Home reset password error:', err);
    res.status(500).json({ error: 'Failed to reset password. Please try again.' });
  }
});
