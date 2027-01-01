import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import {
  ApiError,
  NETWORK_ERROR,
  SESSION_EVENT,
  api,
  clearToken,
  getToken,
  installSessionHeartbeat,
  receiptSettingsOf,
  type ReceiptSettings,
  type SessionSignal,
  type ArAging,
  type Catalog,
  type Company,
  type CustomerRecord,
  type DocType,
  type DocumentDetail,
  type DocumentEvent,
  type InvoiceTemplate,
  type LegacyCurrencyTotal,
  type PosDocument,
  type ProductRecord,
  type ThemeResponse,
  type ThemeTokens,
} from './api';
import { applyCssVars } from './theme';
import {
  OnlinePaymentModal,
  ReceiptPreview,
  ReceiptSheet,
  RECEIPT_TEMPLATES,
} from './payments';
import { DocumentSheet, TemplateThumb, type SheetDoc } from './DocumentSheet';
import { cashChange, cashQuickAmounts } from './cashAmounts';
import { ConfirmDialog, type ConfirmOptions } from './ConfirmDialog';
import Sidebar, { type View } from './components/Sidebar';
import Modal from './components/Modal';
import Icon from './components/Icon';
import CommandPalette, { type CommandItem } from './components/CommandPalette';
import { formatMoneyCode } from '../../shared/ui/src/money';
import StatusBadge from '../../shared/ui/src/StatusBadge';
import ThemeToggle from './components/ThemeToggle';
import SettingsPage from './pages/Settings';
import AccountingPage from './pages/Accounting';
import DashboardPage, { type DocumentAction } from './pages/Dashboard';
import UpgradeModal from './components/UpgradeModal';
import { WhatsAppFab } from './components/WhatsAppFab';
import './document.css';
import './glass-theme.css';

/* ────────────────────────────── helpers ────────────────────────────── */

const CURRENCIES = ['USD', 'ZWG', 'ZiG', 'ZAR', 'GBP', 'EUR'];

const FALLBACK_TYPES: DocType[] = [
  ['invoice', 'Invoice', 'INV', true, false],
  ['tax_invoice', 'Tax Invoice', 'TIN', true, false],
  ['proforma', 'Proforma', 'PRO', true, false],
  ['quote', 'Quote', 'QUO', false, false],
  ['estimate', 'Estimate', 'EST', false, false],
  ['receipt', 'Receipt', 'RCT', false, false],
  ['sales_receipt', 'Sales Receipt', 'SRC', true, false],
  ['cash_receipt', 'Cash Receipt', 'CRC', false, false],
  ['credit_memo', 'Credit Memo', 'CRM', false, true],
  ['credit_note', 'Credit Note', 'CRN', false, true],
  ['purchase_order', 'Purchase Order', 'PO', false, false],
  ['delivery_note', 'Delivery Note', 'DN', false, false],
].map(([type, label, prefix, ar, credit]) => ({
  type: type as string,
  label: label as string,
  prefix: prefix as string,
  ar: ar as boolean,
  credit: credit as boolean,
}));

function money(value: unknown, currency = 'USD'): string {
  return formatMoneyCode(value, currency);
}

function dateLabel(value?: string | null): string {
  if (!value) return '—';
  const raw = String(value);
  // DATE values arrive as YYYY-MM-DD. Parse those as local midnight so a
  // timezone conversion can never show yesterday's date.
  const d = /^\d{4}-\d{2}-\d{2}$/.test(raw) ? new Date(`${raw}T00:00:00`) : new Date(raw);
  if (Number.isNaN(d.getTime())) return raw;
  return d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
}

/** Local calendar date in the company's trading timezone (Africa/Harare). */
function today(): string {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Africa/Harare',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date());
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? '';
  return `${get('year')}-${get('month')}-${get('day')}`;
}

/** Format a Date using its local calendar components, never UTC. */
function dateOnlyLocal(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function typeLabel(types: DocType[], type: string): string {
  if (type === 'sale') return 'POS Receipt';
  return types.find((t) => t.type === type)?.label ?? type.replace(/_/g, ' ');
}

/**
 * Detail bullets are stored as an ordered list, one entry per line. A stock
 * item's long description is split the same way (newlines or •) so the A4
 * sheet can lay each detail on its own line instead of one crowded paragraph.
 */
function parseDetails(value: string | string[] | null | undefined): string[] {
  const raw = Array.isArray(value)
    ? value
    : String(value || '').split(/\r?\n|\u2022|\u00b7|\u25aa|\u25e6/);
  const seen = new Set<string>();
  const out: string[] = [];
  for (const entry of raw) {
    const text = String(entry ?? '')
      .replace(/^\s*(?:[-\u2013\u2014*]|\d+[.)])\s*/, '')
      .trim()
      .slice(0, 1000);
    if (!text) continue;
    const key = text.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(text);
    // Product specs can run well past 20 lines; never drop a user's edits.
    if (out.length >= 100) break;
  }
  return out;
}

function errorText(err: unknown): string {
  if (err instanceof ApiError && err.status === 0) return NETWORK_ERROR;
  if (err instanceof Error) {
    if (/failed to fetch|networkerror|load failed/i.test(err.message)) return NETWORK_ERROR;
    return err.message;
  }
  return 'Something went wrong';
}

/* ────────────────────────────── chrome ─────────────────────────────── */

function ChannelBadge({ channel, docType }: { channel?: string | null; docType: string }) {
  if (channel !== 'till' && docType !== 'sale') return null;
  return <span className="badge sent pos-origin-badge">POS Receipt</span>;
}

/* ────────────────────────────── auth ────────────────────────────────── */

const AUTH_POINTS = [
  {
    title: 'Issue in seconds',
    body: 'Quotes, tax invoices, credit notes and receipts from one numbered ledger.',
  },
  {
    title: 'Get paid faster',
    body: 'Preyone Payment checkout, part-payments and a live accounts-receivable view.',
  },
  {
    title: 'Built for teams',
    body: 'Role-aware access shared with the Preyone console and point of sale.',
  },
];

function AuthFrame({
  kicker,
  title,
  subtitle,
  children,
}: {
  kicker: string;
  title: string;
  subtitle: string;
  children: ReactNode;
}) {
  return (
    <div className="auth-shell">
      <ThemeToggle className="auth-theme-toggle" />
      <aside className="auth-hero">
        <div className="auth-hero-brand">
          <span className="auth-logo">
            <img src="/images/landingpage-1000.png" alt="Preyone" />
          </span>
          <span className="auth-hero-division">Invoicing &amp; finance</span>
        </div>

        <div className="auth-hero-copy">
          <span className="auth-eyebrow">Business workspace</span>
          <h2>Every quote, invoice and payment — in one calm, auditable ledger.</h2>
          <ul className="auth-points">
            {AUTH_POINTS.map((point) => (
              <li key={point.title}>
                <span className="auth-point-dot" aria-hidden />
                <div>
                  <strong>{point.title}</strong>
                  <span>{point.body}</span>
                </div>
              </li>
            ))}
          </ul>
        </div>

        <div className="auth-hero-foot">
          <span className="auth-secure"><i aria-hidden /> Secure session</span>
          <span>preyone.com</span>
        </div>
      </aside>

      <main className="auth-panel">
        <section className="card auth-card" aria-live="polite">
          <div className="auth-kicker">{kicker}</div>
          <h1>{title}</h1>
          <p>{subtitle}</p>
          {children}
        </section>
        <p className="auth-legal">
          Protected by Preyone single sign-on · Need help?{' '}
          <a href="mailto:support@preyone.com">support@preyone.com</a>
        </p>
      </main>
    </div>
  );
}

/** Visible password field with an accessible reveal toggle. */
function PasswordField({
  label,
  value,
  onChange,
  autoComplete,
  autoFocus,
  children,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  autoComplete: string;
  autoFocus?: boolean;
  children?: ReactNode;
}) {
  const [visible, setVisible] = useState(false);
  return (
    <label className="field">
      <span>{label}</span>
      <span className="input-affix">
        <input
          className="input"
          type={visible ? 'text' : 'password'}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          autoComplete={autoComplete}
          autoFocus={autoFocus}
          required
        />
        <button
          className="input-affix-btn"
          type="button"
          onClick={() => setVisible((v) => !v)}
          aria-label={visible ? 'Hide password' : 'Show password'}
          tabIndex={-1}
        >
          {visible ? 'Hide' : 'Show'}
        </button>
      </span>
      {children}
    </label>
  );
}

function UnlockPanel({
  onUnlocked,
  onSignIn,
}: {
  onUnlocked: () => void;
  onSignIn: (message?: string) => void;
}) {
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!password) {
      setError('Enter your password to unlock this workspace.');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await api.post('/api/admin/auth/unlock', { password });
      onUnlocked();
    } catch (err) {
      if (err instanceof ApiError && err.code !== 'UNLOCK_FAILED') {
        // The 10-hour absolute cap has passed, or the session was revoked:
        // there is nothing left to unlock, so send the user to sign-in.
        onSignIn(err.message);
        return;
      }
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  const switchAccount = async () => {
    setSigningOut(true);
    try {
      const token = getToken();
      await fetch('/api/admin/auth/logout', {
        method: 'POST',
        credentials: 'include',
        headers: token ? { Authorization: `Bearer ${token}` } : {},
      });
    } catch {
      /* local token is still cleared below */
    } finally {
      clearToken();
      onSignIn('Sign in with the account you want to use.');
      setSigningOut(false);
    }
  };

  return (
    <AuthFrame
      kicker="Session locked"
      title="Unlock your workspace"
      subtitle="You were away for a while, so the invoice workspace locked itself. Enter your password — no new email code is needed."
    >
      <form className="auth-form" onSubmit={submit}>
        <span className="auth-state-chip">
          <i aria-hidden /> Inactivity lock · session preserved
        </span>
        {error && <div className="banner error" role="alert">{error}</div>}
        <PasswordField
          label="Password"
          value={password}
          onChange={setPassword}
          autoComplete="current-password"
          autoFocus
        />
        <button className="btn primary" disabled={busy || signingOut} type="submit">
          {busy && <span className="spinner" aria-hidden />}
          {busy ? 'Unlocking…' : 'Unlock workspace'}
        </button>
        <div className="auth-actions">
          <button className="btn ghost" type="button" onClick={switchAccount} disabled={busy || signingOut}>
            {signingOut && <span className="spinner" aria-hidden />}
            {signingOut ? 'Signing out…' : 'Use another account'}
          </button>
        </div>
      </form>
    </AuthFrame>
  );
}

function LoginPanel({ onSignedIn, initialNotice }: { onSignedIn: () => void; initialNotice?: string | null }) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [challenge, setChallenge] = useState<string | null>(null);
  const [masked, setMasked] = useState('');
  const [expiresAt, setExpiresAt] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [resending, setResending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(initialNotice ?? null);
  const [expired, setExpired] = useState(false);
  const [notVerified, setNotVerified] = useState(false);
  const [verifying, setVerifying] = useState(false);
  const [recovery, setRecovery] = useState<'none' | 'form' | 'sent'>(() => {
    try {
      return new URLSearchParams(window.location.search).get('recover') === '1' ? 'form' : 'none';
    } catch {
      return 'none';
    }
  });
  const [recoveryEmail, setRecoveryEmail] = useState('');
  const [recoveryBusy, setRecoveryBusy] = useState(false);

  const resetToSignIn = (message?: string) => {
    setChallenge(null);
    setCode('');
    setMasked('');
    setExpiresAt(null);
    setExpired(false);
    setNotVerified(false);
    setNotice(null);
    setError(message ?? null);
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (challenge && !/^\d{6}$/.test(code)) {
      setError('Enter the 6-digit code from the email.');
      return;
    }
    setBusy(true);
    setError(null);
    setNotice(null);
    setNotVerified(false);
    try {
      const path = challenge ? '/api/admin/auth/verify-2fa' : '/api/admin/auth/login';
      const body = challenge ? { challengeToken: challenge, code } : { email, password, client: 'invoice' };
      const res = await fetch(path, {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        // The challenge itself is gone: keeping the form up would only fail on
        // every retry, so send the user back to the password step.
        if (data.code === 'CHALLENGE_EXPIRED' || data.code === 'TOO_MANY_ATTEMPTS') {
          resetToSignIn(data.error || 'Please sign in again.');
          return;
        }
        if (data.code === 'CODE_EXPIRED') setExpired(true);
        if (data.code === 'EMAIL_NOT_VERIFIED') setNotVerified(true);
        throw new Error(data.error || 'Sign-in failed');
      }
      if (data.requires2fa) {
        setChallenge(data.challengeToken);
        setMasked(data.maskedEmail || '');
        setExpiresAt(data.expiresAt || null);
        setCode('');
        setError(null);
        setNotice(null);
        return;
      }
      if (data.token) localStorage.setItem('gateway_token', data.token);
      onSignedIn();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  const resendVerification = async () => {
    setVerifying(true);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch('/api/admin/auth/resend-verification', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Could not send the verification email');
      setNotice(data.message || 'Check your inbox for a new verification link.');
    } catch (err) {
      setError(errorText(err));
    } finally {
      setVerifying(false);
    }
  };

  const resend = async () => {
    if (!challenge) return;
    setResending(true);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch('/api/admin/auth/resend-2fa', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ challengeToken: challenge }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        if (data.code === 'CHALLENGE_EXPIRED') {
          resetToSignIn(data.error || 'Please sign in again.');
          return;
        }
        throw new Error(data.error || 'Could not resend the code');
      }
      // A resend also refreshes the challenge token, so a code requested near
      // the end of the window is not handed back with a token about to die.
      if (data.challengeToken) setChallenge(data.challengeToken);
      if (data.maskedEmail) setMasked(data.maskedEmail);
      if (data.expiresAt) setExpiresAt(data.expiresAt);
      setCode('');
      setExpired(false);
      setNotice(data.message || 'A new code has been sent.');
    } catch (err) {
      setError(errorText(err));
    } finally {
      setResending(false);
    }
  };

  const expiryLabel = expiresAt
    ? new Date(expiresAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
    : null;

  const sendRecovery = async (e: React.FormEvent) => {
    e.preventDefault();
    setRecoveryBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch('/api/admin/auth/forgot-password', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: (recoveryEmail || email).trim(), client: 'invoice' }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Could not send the reset link');
      setRecovery('sent');
      setNotice(data.message || 'If that email is registered, a reset link has been sent.');
    } catch (err) {
      setError(errorText(err));
    } finally {
      setRecoveryBusy(false);
    }
  };

  const recoveryMode = !challenge && recovery !== 'none';
  const backToSignIn = () => {
    setRecovery('none');
    setNotice(null);
    setError(null);
  };

  return (
    <AuthFrame
      kicker={challenge ? 'Identity check' : recoveryMode ? 'Account recovery' : 'Finance workspace'}
      title={
        challenge
          ? 'Two-factor code'
          : recoveryMode
            ? 'Reset your password'
            : 'Sign in to Invoicing'
      }
      subtitle={
        challenge
          ? `Enter the 6-digit code sent to ${masked || 'your email'}.`
          : recoveryMode
            ? 'Enter the email on your Preyone account and we will send a one-hour reset link.'
            : 'One Preyone account unlocks invoicing, POS, admin and every business app.'
      }
    >
      <form className="auth-form" onSubmit={recoveryMode ? sendRecovery : submit} noValidate>
        {notice && <div className="banner ok">{notice}</div>}
        {error && <div className="banner error" role="alert">{error}</div>}
        {challenge && expired && !error && (
          <div className="banner error">That code has expired. Request a new one.</div>
        )}
        {notVerified && !challenge && (
          <button className="btn ghost auth-inline-action" type="button" onClick={resendVerification} disabled={verifying}>
            {verifying && <span className="spinner" aria-hidden />}
            {verifying ? 'Sending link…' : 'Resend verification email'}
          </button>
        )}

        {challenge ? (
          <>
            <label className="field">
              <span>6-digit code</span>
              <input
                className="input input-otp"
                value={code}
                onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                inputMode="numeric"
                autoComplete="one-time-code"
                pattern="\d{6}"
                maxLength={6}
                autoFocus
                required
              />
            </label>
            {expiryLabel && (
              <p className="auth-hint">
                {expired ? 'That code expired at ' : 'Code expires at '}
                {expiryLabel}. Didn&apos;t get it? Resend below.
              </p>
            )}
            <button className="btn primary" disabled={busy || resending} type="submit">
              {busy && <span className="spinner" aria-hidden />}
              {busy ? 'Please wait…' : 'Verify and continue'}
            </button>
            <div className="auth-actions">
              <button className="btn ghost" type="button" onClick={resend} disabled={busy || resending}>
                {resending && <span className="spinner" aria-hidden />}
                {resending ? 'Sending…' : 'Resend code'}
              </button>
              <button
                className="btn ghost"
                type="button"
                onClick={() => resetToSignIn()}
                disabled={busy || resending}
              >
                Use another account
              </button>
            </div>
          </>
        ) : recoveryMode ? (
          <>
            {recovery === 'sent' ? (
              <button className="btn primary" type="button" onClick={backToSignIn}>
                Back to sign in
              </button>
            ) : (
              <>
                <label className="field">
                  <span>Work email</span>
                  <input
                    className="input"
                    type="email"
                    value={recoveryEmail}
                    onChange={(e) => setRecoveryEmail(e.target.value)}
                    autoComplete="username"
                    placeholder="you@company.com"
                    autoFocus
                    required
                  />
                </label>
                <button className="btn primary" disabled={recoveryBusy} type="submit">
                  {recoveryBusy && <span className="spinner" aria-hidden />}
                  {recoveryBusy ? 'Sending…' : 'Send reset link'}
                </button>
                <button className="btn ghost auth-inline-action" type="button" onClick={backToSignIn}>
                  Back to sign in
                </button>
              </>
            )}
          </>
        ) : (
          <>
            <label className="field">
              <span>Work email</span>
              <input
                className="input"
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                autoComplete="username"
                placeholder="you@company.com"
                autoFocus
                required
              />
            </label>
            <PasswordField label="Password" value={password} onChange={setPassword} autoComplete="current-password" />
            <button className="btn primary" disabled={busy} type="submit">
              {busy && <span className="spinner" aria-hidden />}
              {busy ? 'Signing in…' : 'Continue'}
            </button>
            <button
              type="button"
              className="auth-link"
              onClick={() => {
                setRecovery('form');
                setRecoveryEmail(email);
                setError(null);
                setNotice(null);
              }}
            >
              Forgot password?
            </button>
            <p className="auth-foot-hint">
              We&apos;ll email a one-time code to confirm it&apos;s you. No password is ever stored in the browser.
            </p>
          </>
        )}
      </form>
    </AuthFrame>
  );
}

/** Public reset screen reached from the emerald reset email. */
function ResetPasswordPanel({ token, onDone }: { token: string; onDone: () => void }) {
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (password.length < 8) {
      setError('Use at least 8 characters.');
      return;
    }
    if (password !== confirm) {
      setError('The two passwords do not match.');
      return;
    }
    setBusy(true);
    try {
      const res = await fetch('/api/admin/auth/reset-password', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token, password }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Could not reset the password');
      setDone(true);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <AuthFrame
      kicker="Account recovery"
      title={done ? 'Password updated' : 'Set a new password'}
      subtitle={
        done
          ? 'Your password has been changed and every old session was signed out. Sign in with the new password.'
          : 'Choose a new password for your Preyone Invoice / POS account.'
      }
    >
      {done ? (
        <button className="btn primary" type="button" onClick={onDone}>
          Back to sign in
        </button>
      ) : (
        <form className="auth-form" onSubmit={submit} noValidate>
          {error && <div className="banner error" role="alert">{error}</div>}
          <PasswordField
            label="New password"
            value={password}
            onChange={setPassword}
            autoComplete="new-password"
            autoFocus
          />
          <PasswordField
            label="Confirm new password"
            value={confirm}
            onChange={setConfirm}
            autoComplete="new-password"
          />
          <p className="auth-hint">At least 8 characters. Use a password you do not reuse elsewhere.</p>
          <button className="btn primary" disabled={busy} type="submit">
            {busy && <span className="spinner" aria-hidden />}
            {busy ? 'Updating…' : 'Update password'}
          </button>
        </form>
      )}
    </AuthFrame>
  );
}

/* ───────────────────────────── composer ────────────────────────────── */

interface DraftLine {
  key: number;
  description: string;
  details: string;
  qty: string;
  price: string;
  trade_in_figure?: string;
  productId?: string | null;
}

function Composer({
  catalog,
  onClose,
  onCreated,
  onOpenSettings,
  initialType,
}: {
  catalog: Catalog;
  onClose: () => void;
  onCreated: (id: string) => void;
  onOpenSettings: () => void;
  initialType?: string;
}) {
  const types = catalog.documentTypes.length ? catalog.documentTypes : FALLBACK_TYPES;
  const templates = catalog.templates;
  const [docType, setDocType] = useState(
    initialType && types.some((type) => type.type === initialType)
      ? initialType
      : types[0]?.type ?? 'invoice'
  );
  const [docNumber, setDocNumber] = useState('');
  const [customerName, setCustomerName] = useState('');
  const [customerEmail, setCustomerEmail] = useState('');
  const [customerAddress, setCustomerAddress] = useState('');
  const [issueDate, setIssueDate] = useState(today());
  const [netDays, setNetDays] = useState('30');
  const [currency, setCurrency] = useState(catalog.company.currency || 'USD');
  const [exchangeRate, setExchangeRate] = useState('1');
  const [taxPct, setTaxPct] = useState(String(Number(catalog.company.tax_pct) || 0));
  const [discountAmount, setDiscountAmount] = useState('0');
  const [discountName, setDiscountName] = useState('');
  const [poNumber, setPoNumber] = useState('');
  const [reference, setReference] = useState('');
  const [notes, setNotes] = useState('');
  const [lines, setLines] = useState<DraftLine[]>([
    { key: 1, description: '', details: '', qty: '1', price: '0' },
  ]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const nextKey = useRef(2);

  // Client records + stock picker: the composer can link a stored customer and
  // pull stock lines straight from the POS catalogue instead of retyping them.
  const [customerMode, setCustomerMode] = useState<'existing' | 'new'>('new');
  const [customerId, setCustomerId] = useState('');
  const [customers, setCustomers] = useState<CustomerRecord[]>([]);
  const [products, setProducts] = useState<ProductRecord[]>([]);
  const [newStockOpen, setNewStockOpen] = useState(false);
  const [newStock, setNewStock] = useState({
    name: '',
    description: '',
    sku: '',
    price: '0',
    stockQty: '0',
  });
  const [stockBusy, setStockBusy] = useState(false);
  const [stockError, setStockError] = useState<string | null>(null);

  // Autosave composer draft so a session interruption does not lose work.
  useEffect(() => {
    try {
      const raw = localStorage.getItem('invoice-composer-draft-v1');
      if (!raw) return;
      const d = JSON.parse(raw) as any;
      if (d && typeof d === 'object') {
        if (typeof d.docType === 'string') setDocType(d.docType);
        if (typeof d.docNumber === 'string') setDocNumber(d.docNumber);
        if (typeof d.customerName === 'string') setCustomerName(d.customerName);
        if (typeof d.customerEmail === 'string') setCustomerEmail(d.customerEmail);
        if (typeof d.customerAddress === 'string') setCustomerAddress(d.customerAddress);
        if (typeof d.issueDate === 'string') setIssueDate(d.issueDate);
        if (typeof d.netDays === 'string') setNetDays(d.netDays);
        if (typeof d.currency === 'string') setCurrency(d.currency);
        if (typeof d.exchangeRate === 'string') setExchangeRate(d.exchangeRate);
        if (typeof d.taxPct === 'string') setTaxPct(d.taxPct);
        if (typeof d.discountAmount === 'string') setDiscountAmount(d.discountAmount);
        if (typeof d.discountName === 'string') setDiscountName(d.discountName);
        if (typeof d.poNumber === 'string') setPoNumber(d.poNumber);
        if (typeof d.reference === 'string') setReference(d.reference);
        if (typeof d.notes === 'string') setNotes(d.notes);
        if (Array.isArray(d.lines) && d.lines.length > 0) setLines(d.lines);
        if (typeof d.customerMode === 'string') setCustomerMode(d.customerMode);
        if (typeof d.customerId === 'string') setCustomerId(d.customerId);
      }
    } catch {}
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    try {
      const payload = {
        docType, docNumber, customerName, customerEmail, customerAddress,
        issueDate, netDays, currency, exchangeRate, taxPct, discountAmount, discountName,
        poNumber, reference, notes, lines, customerMode, customerId,
      };
      localStorage.setItem('invoice-composer-draft-v1', JSON.stringify(payload));
    } catch {}
  }, [docType, docNumber, customerName, customerEmail, customerAddress, issueDate, netDays, currency, exchangeRate, taxPct, discountAmount, discountName, poNumber, reference, notes, lines, customerMode, customerId]);

  useEffect(() => {
    let alive = true;
    void api
      .get<CustomerRecord[]>('/api/pos/customers')
      .then((rows) => {
        if (alive) setCustomers(rows);
      })
      .catch(() => undefined);
    void api
      .get<ProductRecord[]>('/api/pos/products')
      .then((rows) => {
        if (alive) setProducts(rows);
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, []);

  const subtotal = useMemo(
    () =>
      Math.round(
        lines.reduce((sum, l) => {
          const gross = (Number(l.qty) || 0) * (Number(l.price) || 0);
          const tradeIn = Math.abs(Number(l.trade_in_figure) || 0);
          return sum + Math.round((gross - tradeIn) * 100) / 100;
        }, 0) * 100
      ) / 100,
    [lines]
  );
  const discount = Math.min(Math.max(Number(discountAmount) || 0, 0), subtotal);
  const discountPct = subtotal > 0 ? (discount / subtotal) * 100 : 0;
  const total = subtotal - discount;
  const taxPortion = total - total / (1 + (Number(taxPct) || 0) / 100);

  // The document design is a workspace setting, not a per-document choice. The
  // composer only displays the template the company has locked in Settings so
  // every issued document matches the brand; the server also defaults to it.
  const lockedTemplate =
    templates.find((t) => t.id === Number(catalog.company.invoice_template_id)) ?? templates[0];

  const previewDueDate = useMemo(() => {
    if (!issueDate) return null;
    const d = new Date(`${issueDate}T00:00:00`);
    if (Number.isNaN(d.getTime())) return null;
    d.setDate(d.getDate() + (Number(netDays) || 0));
    return dateOnlyLocal(d);
  }, [issueDate, netDays]);

  // The live A4 proof. It uses the exact same component as the saved document
  // and print view, so what the user sees while typing is what gets issued.
  const sortedLines = [...lines].sort((a, b) => {
    const pa = Number(a.price) || 0;
    const pb = Number(b.price) || 0;
    if (pb !== pa) return pb - pa;
    return (Number(b.qty) || 0) - (Number(a.qty) || 0);
  });

  const previewDoc: SheetDoc = {
    docType,
    number: docNumber.trim() || `${types.find((t) => t.type === docType)?.prefix ?? 'DOC'}-0000`,
    status: 'draft',
    verifyCode: 'PVN-••••-••••-••••-••••-••••',
    issueDate,
    dueDate: ['invoice', 'tax_invoice', 'sales_receipt', 'proforma'].includes(docType) ? previewDueDate : null,
    customerName: customerName.trim() || 'Customer name',
    customerAddress: customerAddress.trim() || undefined,
    customerEmail: customerEmail.trim() || undefined,
    items: sortedLines.map((l) => {
      const tradeIn = Math.abs(Number(l.trade_in_figure) || 0);
      return {
        description: l.description.trim() || 'Line item description',
        details: parseDetails(l.details),
        qty: Number(l.qty) || 0,
        price: Number(l.price) || 0,
        trade_in_figure: tradeIn,
        line_total:
          Math.round(((Number(l.qty) || 0) * (Number(l.price) || 0) - tradeIn) * 100) / 100,
      };
    }),
    notes: notes.trim() || undefined,
    poNumber: poNumber.trim() || undefined,
    reference: reference.trim() || undefined,
    subtotal,
    discountPct: Number(discountPct) || 0,
    discountName: discountName.trim() || undefined,
    taxPct: Number(taxPct) || 0,
    total,
    amountPaid: 0,
    currency,
  };

  const setLine = (key: number, patch: Partial<DraftLine>) =>
    setLines((prev) => prev.map((l) => (l.key === key ? { ...l, ...patch } : l)));

  const chooseCustomer = (value: string) => {
    if (!value || value === '__new') {
      setCustomerMode('new');
      setCustomerId('');
      setCustomerName('');
      setCustomerEmail('');
      setCustomerAddress('');
      return;
    }
    const record = customers.find((c) => c.id === value);
    if (!record) return;
    setCustomerMode('existing');
    setCustomerId(record.id);
    setCustomerName(record.name || '');
    setCustomerEmail(record.email || '');
    setCustomerAddress(record.address || '');
  };

  const appendStockLine = (product: ProductRecord) => {
    const key = nextKey.current++;
    const line: DraftLine = {
      key,
      description: product.name,
      details: product.description || '',
      qty: '1',
      price: String(Number(product.price) || 0),
      productId: product.id,
    };
    setLines((prev) => {
      const onlyBlank =
        prev.length === 1 &&
        !prev[0].description.trim() &&
        !prev[0].productId &&
        (Number(prev[0].price) || 0) === 0;
      return onlyBlank ? [line] : [...prev, line];
    });
  };

  const addFromStock = (productId: string) => {
    const product = products.find((p) => p.id === productId);
    if (product) appendStockLine(product);
  };

  const createStockItem = async () => {
    const name = newStock.name.trim();
    if (!name) {
      setStockError('Stock item name is required.');
      return;
    }
    setStockBusy(true);
    setStockError(null);
    try {
      const created = await api.post<ProductRecord>('/api/pos/products', {
        name,
        description: newStock.description.trim() || undefined,
        sku: newStock.sku.trim() || undefined,
        price: Number(newStock.price) || 0,
        stockQty: Number(newStock.stockQty) || 0,
        trackStock: true,
      });
      setProducts((prev) =>
        [created, ...prev.filter((p) => p.id !== created.id)].sort((a, b) => a.name.localeCompare(b.name))
      );
      appendStockLine(created);
      setNewStock({ name: '', description: '', sku: '', price: '0', stockQty: '0' });
      setNewStockOpen(false);
    } catch (err) {
      setStockError(errorText(err));
    } finally {
      setStockBusy(false);
    }
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const clean = lines.filter((l) => l.description.trim());
    if (clean.length === 0) {
      setError('Add at least one line item with a description.');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const created = await api.post<PosDocument>('/api/pos/documents', {
        docType,
        docNumber: docNumber.trim() || undefined,
        customerId: customerMode === 'existing' && customerId ? customerId : undefined,
        customer:
          customerMode === 'new' && customerName.trim()
            ? {
                name: customerName.trim(),
                email: customerEmail.trim() || undefined,
                address: customerAddress.trim() || undefined,
              }
            : undefined,
        issueDate,
        netDays: Number(netDays) || 0,
        currency,
        exchangeRate: Number(exchangeRate) || 1,
        taxPct: Number(taxPct) || 0,
        discountPct: Number(discountPct) || 0,
        discountName: discountName.trim() || undefined,
        templateId: lockedTemplate?.id,
        poNumber: poNumber || undefined,
        reference: reference || undefined,
        notes: notes || undefined,
        status: 'draft',
        items: [...clean]
          .sort((a, b) => {
            const pa = Number(a.price) || 0;
            const pb = Number(b.price) || 0;
            if (pb !== pa) return pb - pa;
            return (Number(b.qty) || 0) - (Number(a.qty) || 0);
          })
          .map((l) => ({
            description: l.description.trim(),
            details: parseDetails(l.details),
            qty: Number(l.qty) || 1,
            price: Number(l.price) || 0,
            trade_in_figure: Number(l.trade_in_figure) || 0,
            productId: l.productId || undefined,
          })),
      });
      try { localStorage.removeItem('invoice-composer-draft-v1'); } catch {}
      onCreated(created.id);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  const [discardConfirm, setDiscardConfirm] = useState<ConfirmOptions | null>(null);
  const isDirty = Boolean(
    customerName.trim() ||
      customerEmail.trim() ||
      customerAddress.trim() ||
      docNumber.trim() ||
      poNumber.trim() ||
      reference.trim() ||
      notes.trim() ||
      lines.some(
        (l) =>
          l.description.trim() ||
          l.details.trim() ||
          l.productId ||
          Number(l.price) !== 0 ||
          Number(l.qty) !== 1 ||
          Number(l.trade_in_figure) !== 0
      )
  );
  const requestClose = () => {
    if (busy) return;
    if (!isDirty) {
      onClose();
      return;
    }
    setDiscardConfirm({
      title: 'Discard this draft?',
      message: 'This document has not been saved yet. Closing now will lose everything you have typed.',
      confirmLabel: 'Discard draft',
      tone: 'danger',
      onConfirm: () => onClose(),
    });
  };

  return (
    <>
    <Modal
      onClose={requestClose}
      dismissible={!busy}
      closeOnEscape={!busy}
      labelledBy="composer-title"
    >
      <form className="sheet wide" onSubmit={submit}>
        <div className="sheet-head">
          <div>
            <h2 id="composer-title" className="sheet-title">New {typeLabel(types, docType)}</h2>
            <p className="sheet-sub">Drafts never touch stock — issue them from here, send, then take payment.</p>
          </div>
          <button type="button" className="icon-btn" onClick={requestClose} aria-label="Close" disabled={busy}>
            <Icon name="close" />
          </button>
        </div>

        {error && <div className="banner error" role="alert">{error}</div>}

        <div className="composer-layout">
          <div>
            <div className="panel-title" style={{ marginBottom: 6 }}>Document template</div>
            <p className="muted small" style={{ marginTop: 0, marginBottom: 10 }}>
              Locked to your workspace design so every document matches your brand. Change it
              any time in Settings.
            </p>
            <div className="template-locked" aria-label="Document template, configured in Settings">
              <span className="template-locked-thumb" aria-hidden>
                {lockedTemplate && <TemplateThumb template={lockedTemplate} />}
              </span>
              <span className="template-locked-copy">
                <span className="template-locked-top">
                  <span className="template-locked-name">
                    {lockedTemplate ? `${lockedTemplate.id}. ${lockedTemplate.name}` : 'House template'}
                  </span>
                  <span className="template-locked-badge">Locked</span>
                </span>
                <span className="template-locked-desc">
                  {lockedTemplate?.description || 'The design selected in Settings for this workspace.'}
                </span>
                <button type="button" className="template-locked-link" onClick={onOpenSettings}>
                  Configured in Settings — change it there →
                </button>
              </span>
            </div>

            <div className="form-grid">
              <label className="field">
                <span>Document type</span>
                <select className="select" value={docType} onChange={(e) => setDocType(e.target.value)}>
                  {types.map((t) => (
                    <option key={t.type} value={t.type}>
                      {t.label} ({t.prefix})
                    </option>
                  ))}
                </select>
              </label>
              <label className="field">
                <span>Document number</span>
                <input
                  className="input"
                  value={docNumber}
                  onChange={(e) => setDocNumber(e.target.value)}
                  maxLength={40}
                  spellCheck={false}
                  placeholder={`Auto · ${types.find((t) => t.type === docType)?.prefix ?? 'DOC'}-0000`}
                />
                <small className="muted small">Leave blank for the next number.</small>
              </label>
              <label className="field span-2">
                <span>Client record</span>
                <select
                  className="select"
                  value={customerMode === 'existing' ? customerId : '__new'}
                  onChange={(e) => chooseCustomer(e.target.value)}
                >
                  <option value="__new">+ New client</option>
                  {customers.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                      {c.email ? ` · ${c.email}` : ''}
                    </option>
                  ))}
                </select>
                <small className="muted small">
                  {customerMode === 'existing'
                    ? 'Address and e-mail are pulled from the selected client record.'
                    : 'A new client record is created when you save this draft.'}
                </small>
              </label>
              <label className="field span-2">
            <span>Bill to — customer</span>
            <input
              className="input"
              value={customerName}
              onChange={(e) => setCustomerName(e.target.value)}
              placeholder="Acme Trading (Pvt) Ltd"
            />
          </label>
          <label className="field">
            <span>Customer email</span>
            <input className="input" type="email" value={customerEmail} onChange={(e) => setCustomerEmail(e.target.value)} />
          </label>
          <label className="field">
            <span>Customer address</span>
            <textarea spellCheck={true}
              className="textarea"
              rows={2}
              value={customerAddress}
              onChange={(e) => setCustomerAddress(e.target.value)}
            />
          </label>
          <label className="field">
            <span>Issue date</span>
            <input className="input" type="date" value={issueDate} onChange={(e) => setIssueDate(e.target.value)} />
          </label>
          <label className="field">
            <span>Payment terms (days)</span>
            <input className="input" type="number" min={0} max={365} value={netDays} onChange={(e) => setNetDays(e.target.value)} />
          </label>
          <label className="field">
            <span>Currency</span>
            <select className="select" value={currency} onChange={(e) => setCurrency(e.target.value)}>
              {CURRENCIES.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          </label>
          <label className="field">
            <span>Exchange rate → USD</span>
            <input className="input" type="number" step="0.000001" value={exchangeRate} onChange={(e) => setExchangeRate(e.target.value)} />
          </label>
          <label className="field">
            <span>Tax % (inclusive)</span>
            <input className="input" type="number" step="0.01" min={0} value={taxPct} onChange={(e) => setTaxPct(e.target.value)} />
          </label>
          <label className="field">
            <span>Discount name</span>
            <input className="input" placeholder="e.g. Promo / Staff discount" value={discountName} onChange={(e) => setDiscountName(e.target.value)} />
          </label>
          <label className="field">
            <span>Discount (amount)</span>
            <input className="input" type="number" step="0.01" min={0} value={discountAmount} onChange={(e) => setDiscountAmount(e.target.value)} />
          </label>
          <label className="field">
            <span>PO number</span>
            <input className="input" value={poNumber} onChange={(e) => setPoNumber(e.target.value)} />
          </label>
          <label className="field">
            <span>Your reference</span>
            <input className="input" value={reference} onChange={(e) => setReference(e.target.value)} />
          </label>
        </div>

        <div style={{ marginTop: 22 }}>
          <div className="panel-title" style={{ marginBottom: 10 }}>Line items</div>

          <div className="stock-tools">
            <label className="field">
              <span>Add from stock</span>
              <select
                className="select"
                value=""
                onChange={(e) => {
                  addFromStock(e.target.value);
                  e.target.value = '';
                }}
              >
                <option value="">Select an existing stock item…</option>
                {products.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                    {p.description ? ` — ${String(p.description).replace(/\s*[\r\n]+\s*/g, ' · ')}` : ''}
                    {p.sku ? ` · ${p.sku}` : ''} · {Number(p.stock_qty) || 0} in stock ·{' '}
                    {money(Number(p.price) || 0, currency)}
                  </option>
                ))}
              </select>
            </label>
            <button
              type="button"
              className="btn ghost"
              onClick={() => {
                setStockError(null);
                setNewStockOpen((open) => !open);
              }}
            >
              {newStockOpen ? (
                'Close new stock'
              ) : (
                <>
                  <Icon name="plus" /> New stock item
                </>
              )}
            </button>
          </div>

          {newStockOpen && (
            <div className="stock-new-panel">
              <div className="form-grid">
                <label className="field span-2">
                  <span>Stock item name</span>
                  <input
                    className="input"
                    value={newStock.name}
                    onChange={(e) => setNewStock((s) => ({ ...s, name: e.target.value }))}
                    placeholder="Heavy duty extension cable 5m"
                  />
                </label>
                <label className="field span-2">
                  <span>Description (optional)</span>
                  <textarea spellCheck={true}
                    className="textarea"
                    rows={Math.min(8, Math.max(2, newStock.description.split(/\r?\n/).length + 1))}
                    value={newStock.description}
                    onChange={(e) => setNewStock((s) => ({ ...s, description: e.target.value }))}
                    placeholder={'One detail per line — e.g.\n5 m heavy duty cable\n16 A rated\n2-year warranty'}
                  />
                </label>
                <label className="field">
                  <span>SKU (optional)</span>
                  <input
                    className="input"
                    value={newStock.sku}
                    onChange={(e) => setNewStock((s) => ({ ...s, sku: e.target.value }))}
                  />
                </label>
                <label className="field">
                  <span>Unit price</span>
                  <input
                    className="input"
                    type="number"
                    min={0}
                    step="0.01"
                    value={newStock.price}
                    onChange={(e) => setNewStock((s) => ({ ...s, price: e.target.value }))}
                  />
                </label>
                <label className="field">
                  <span>Opening stock</span>
                  <input
                    className="input"
                    type="number"
                    min={0}
                    step="0.01"
                    value={newStock.stockQty}
                    onChange={(e) => setNewStock((s) => ({ ...s, stockQty: e.target.value }))}
                  />
                </label>
              </div>
              {stockError && <div className="banner error" role="alert">{stockError}</div>}
              <div className="stock-new-actions">
                <button
                  type="button"
                  className="btn primary"
                  disabled={stockBusy}
                  onClick={() => void createStockItem()}
                >
                  {stockBusy ? 'Adding stock item…' : 'Add stock item'}
                </button>
              </div>
            </div>
          )}

          {lines.map((line) => {
            const detailCount = parseDetails(line.details).length;
            return (
              <div className="line-card" key={line.key}>
                <div className="line-row">
                  <label className="field">
                    <span>Description</span>
                    <input
                      className="input"
                      value={line.description}
                      onChange={(e) => setLine(line.key, { description: e.target.value })}
                      placeholder="Consulting — October"
                    />
                  </label>
                  <label className="field">
                    <span>Qty</span>
                    <input className="input" type="number" min={0} step="0.01" value={line.qty} onChange={(e) => setLine(line.key, { qty: e.target.value })} />
                  </label>
                  <label className="field">
                    <span>Price</span>
                    <input className="input" type="number" min={0} step="0.01" value={line.price} onChange={(e) => setLine(line.key, { price: e.target.value })} />
                  </label>
                  <label className="field">
                    <span>Trade-in</span>
                    <input className="input" type="number" step="0.01" value={line.trade_in_figure || ''} onChange={(e) => setLine(line.key, { trade_in_figure: e.target.value })} />
                  </label>
                  <div className="line-total">{money((Number(line.qty) || 0) * (Number(line.price) || 0) - (Number(line.trade_in_figure) || 0), currency)}</div>
                  <button
                    type="button"
                    className="icon-btn"
                    aria-label="Remove line"
                    onClick={() => setLines((prev) => (prev.length > 1 ? prev.filter((l) => l.key !== line.key) : prev))}
                  >
                    −
                  </button>
                </div>
                <label className="line-details-field">
                  <span className="line-details-head">
                    <span>Detail bullets</span>
                    <span className={`line-details-count${detailCount ? ' has' : ''}`}>
                      {detailCount ? `${detailCount} bullet${detailCount === 1 ? '' : 's'}` : 'optional'}
                    </span>
                  </span>
                  <textarea spellCheck={true}
                    className="textarea line-details-input"
                    rows={Math.min(10, Math.max(5, detailCount + 2))}
                    value={line.details}
                    onChange={(e) => setLine(line.key, { details: e.target.value })}
                    placeholder={'One detail per line — e.g.\n5 m heavy duty cable\n16 A rated\n2-year warranty'}
                  />
                </label>
              </div>
            );
          })}
          <button
            type="button"
            className="btn ghost"
            onClick={() => {
              const key = nextKey.current++;
              setLines((prev) => [...prev, { key, description: '', details: '', qty: '1', price: '0', trade_in_figure: '' }]);
            }}
          >
            + Add line
          </button>

          <div className="calc-pills" aria-live="polite">
            <span className="calc-pill">
              {lines.filter((l) => l.description.trim()).length} line
              {lines.filter((l) => l.description.trim()).length === 1 ? '' : 's'}
            </span>
            <span className="calc-pill">
              Discount{discountName.trim() ? ` (${discountName.trim()})` : ''} {discountPct.toFixed(2)}% ({money(discount, currency)})
            </span>
            <span className="calc-pill">Tax included {money(taxPortion, currency)}</span>
            <span className="calc-pill strong">{money(total, currency)} due</span>
          </div>

          <div className="summary-box">
            <div className="summary-row">
              <span>Subtotal</span>
              <span className="mono">{money(subtotal, currency)}</span>
            </div>
            <div className="summary-row">
              <span>Discount</span>
              <span className="mono">− {money(discount, currency)}</span>
            </div>
            <div className="summary-row">
              <span>Included tax</span>
              <span className="mono">{money(taxPortion, currency)}</span>
            </div>
            <div className="summary-row total">
              <span>Total</span>
              <span className="mono">{money(total, currency)}</span>
            </div>
            {currency !== 'USD' && (
              <div className="summary-row small">
                <span>USD equivalent</span>
                <span className="mono">{money(total / (Number(exchangeRate) || 1), 'USD')}</span>
              </div>
            )}
          </div>
        </div>

            <label className="field" style={{ marginTop: 18 }}>
              <span>Notes / payment instructions</span>
              <textarea spellCheck={true} className="textarea" value={notes} onChange={(e) => setNotes(e.target.value)} />
            </label>

            <div className="form-actions">
              <button type="button" className="btn ghost" onClick={requestClose} disabled={busy}>
                Cancel
              </button>
              <button className="btn primary" disabled={busy} type="submit">
                {busy ? 'Creating…' : 'Create draft'}
              </button>
            </div>
          </div>

          <aside className="composer-preview no-print">
            <div className="panel-title" style={{ marginBottom: 4 }}>
              Live A4 proof
            </div>
            <p className="muted small" style={{ marginTop: 0, marginBottom: 10 }}>
              {lockedTemplate ? `${lockedTemplate.id}. ${lockedTemplate.name}` : 'House template'} · updates as you type
            </p>
            <div className="a4-preview-shell">
              <DocumentSheet doc={previewDoc} company={catalog.company} template={lockedTemplate} />
            </div>
          </aside>
        </div>
      </form>
    </Modal>

      {/* Print the draft exactly as previewed, from a body-level copy so the
          sheet is never clipped by the modal's scroll container. */}
      {createPortal(
        <div className="a4-print-host">
          <DocumentSheet doc={previewDoc} company={catalog.company} template={lockedTemplate} printRoot />
        </div>,
        document.body
      )}

      {discardConfirm && (
        <ConfirmDialog options={discardConfirm} onClose={() => setDiscardConfirm(null)} />
      )}
    </>
  );
}

/* ──────────────────────────── document view ────────────────────────── */

function blobToBase64(blob: Blob): Promise<string> {
  return blob.arrayBuffer().then((buffer) => {
    const bytes = new Uint8Array(buffer);
    let binary = '';
    const chunk = 0x8000;
    for (let i = 0; i < bytes.length; i += chunk) {
      binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
    }
    return btoa(binary);
  });
}

/**
 * Send the rendered document (the exact preview PDF) by e-mail or WhatsApp.
 * E-mail goes through the workspace SMTP; WhatsApp uses the native share sheet
 * when it can carry a file, otherwise downloads the PDF and opens the chat.
 */
function SendDocumentModal({
  doc,
  company,
  sheet,
  template,
  types,
  initialChannel,
  onClose,
  onSent,
}: {
  doc: DocumentDetail;
  company: Company;
  sheet: SheetDoc;
  template?: InvoiceTemplate | null;
  types: DocType[];
  initialChannel: 'email' | 'whatsapp';
  onClose: () => void;
  onSent: () => void;
}) {
  const label = typeLabel(types, doc.doc_type);
  const customerName = doc.customer?.name || doc.customer_name || 'Customer';
  const totalText = money(Number(doc.total) || 0, doc.currency || 'USD');
  const balance = Math.max((Number(doc.total) || 0) - (Number(doc.amount_paid) || 0), 0);

  const [channel, setChannel] = useState<'email' | 'whatsapp'>(initialChannel);
  const [email, setEmail] = useState(doc.customer?.email || '');
  const [phone, setPhone] = useState(doc.customer?.phone || '');
  const [note, setNote] = useState(
    () =>
      `Dear ${customerName},\n\nPlease find attached ${label} ${doc.doc_number} for ${totalText}.` +
      (balance > 0.005 ? ` Balance due: ${money(balance, doc.currency || 'USD')}.` : '') +
      `\n\nKind regards,\n${company.name || 'Preyone'}`
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);

  const preparePdf = async () => {
    const { buildDocumentPdf } = await import('./pdf');
    return buildDocumentPdf({
      doc: sheet,
      company,
      template,
      title: label,
      pixelRatio: 2.2,
    });
  };

  const sendEmail = async () => {
    setError(null);
    setStatus(null);
    const to = email.trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(to)) {
      setError('Enter a valid recipient e-mail address.');
      return;
    }
    setBusy(true);
    try {
      const { blob, filename } = await preparePdf();
      if (blob.size > 3.3 * 1024 * 1024) {
        throw new Error('This PDF is too large to e-mail. Use WhatsApp or download and share it.');
      }
      const pdfBase64 = await blobToBase64(blob);
      await api.post(`/api/pos/documents/${doc.id}/email`, {
        to,
        message: note,
        filename,
        pdfBase64,
      });
      setStatus(`E-mailed ${filename} to ${to}.`);
      onSent();
      window.setTimeout(onClose, 1600);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  const sendWhatsApp = async () => {
    setError(null);
    setStatus(null);
    setBusy(true);
    // Probe synchronously so the fallback chat tab is opened by the click
    // itself; browsers block window.open() after an await.
    let canShareFiles = false;
    try {
      canShareFiles = !!navigator.canShare?.({
        files: [new File([new Blob()], 'probe.pdf', { type: 'application/pdf' })],
      });
    } catch {
      canShareFiles = false;
    }
    let chatWindow: Window | null = null;
    if (!canShareFiles) {
      try {
        chatWindow = window.open('about:blank', '_blank');
        if (chatWindow) chatWindow.opener = null;
      } catch {
        chatWindow = null;
      }
    }
    try {
      const { blob, filename } = await preparePdf();
      const file = new File([blob], filename, { type: 'application/pdf' });
      const text = note.trim();
      let shared = false;
      try {
        if (canShareFiles) {
          await navigator.share({
            files: [file],
            title: `${label} ${doc.doc_number}`,
            text,
          });
          shared = true;
        }
      } catch (err) {
        if ((err as Error)?.name === 'AbortError') {
          setBusy(false);
          return;
        }
      }

      if (shared) {
        chatWindow?.close();
        await api
          .post(`/api/pos/documents/${doc.id}/send`, { to: phone.replace(/\D/g, '') || null })
          .catch(() => undefined);
        setStatus('Shared. Choose WhatsApp in the share sheet.');
        onSent();
        return;
      }

      // Fallback for desktops without file sharing: download the PDF, then
      // open the WhatsApp chat so it can be attached in one drag.
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = filename;
      anchor.rel = 'noopener';
      anchor.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 5000);

      const digits = phone.replace(/\D/g, '').replace(/^00/, '');
      const waUrl = `https://wa.me/${digits}?text=${encodeURIComponent(text)}`;
      if (chatWindow && !chatWindow.closed) {
        chatWindow.location.href = waUrl;
      } else {
        window.open(waUrl, '_blank', 'noopener,noreferrer');
      }
      setStatus('PDF downloaded — attach it in the WhatsApp chat that just opened.');
    } catch (err) {
      chatWindow?.close();
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      className="overlay send-overlay"
      onMouseDown={(e) => e.target === e.currentTarget && !busy && onClose()}
    >
      <div className="send-panel" role="dialog" aria-modal="true" aria-label={`Send ${label}`}>
        <div className="send-head">
          <div>
            <div className="send-eyebrow">Send document</div>
            <h3>
              {label} · {doc.doc_number}
            </h3>
            <p className="send-sub">
              {customerName} · {totalText}
              {balance > 0.005 ? ` · ${money(balance, doc.currency || 'USD')} due` : ' · Paid'}
            </p>
          </div>
          <button className="btn ghost" type="button" onClick={onClose} disabled={busy}>
            Close
          </button>
        </div>

        <div className="send-tabs" role="tablist" aria-label="Delivery channel">
          <button
            type="button"
            role="tab"
            aria-selected={channel === 'email'}
            className={channel === 'email' ? 'active' : ''}
            onClick={() => setChannel('email')}
          >
            Email
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={channel === 'whatsapp'}
            className={channel === 'whatsapp' ? 'active' : ''}
            onClick={() => setChannel('whatsapp')}
          >
            WhatsApp
          </button>
        </div>

        {channel === 'email' ? (
          <label className="field">
            <span>Recipient e-mail</span>
            <input
              className="input"
              type="email"
              inputMode="email"
              autoComplete="email"
              placeholder="client@company.com"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
            />
          </label>
        ) : (
          <label className="field">
            <span>WhatsApp number</span>
            <input
              className="input"
              type="tel"
              inputMode="tel"
              placeholder="+263 77 123 4567"
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
            />
            <small className="muted small">Include the country code, e.g. +263.</small>
          </label>
        )}

        <label className="field">
          <span>Message</span>
          <textarea spellCheck={true}
            className="textarea"
            rows={7}
            value={note}
            onChange={(e) => setNote(e.target.value)}
          />
        </label>

        {error && <div className="banner error" role="alert">{error}</div>}
        {status && <div className="banner ok">{status}</div>}

        <div className="send-actions">
          <button className="btn" type="button" onClick={onClose} disabled={busy}>
            Cancel
          </button>
          <button
            className="btn primary"
            type="button"
            onClick={() => void (channel === 'email' ? sendEmail() : sendWhatsApp())}
            disabled={busy}
          >
            {busy ? 'Preparing PDF…' : channel === 'email' ? 'Send e-mail' : 'Send with WhatsApp'}
          </button>
        </div>
      </div>
    </div>
  );
}

interface EditDocLine {
  key: number;
  description: string;
  details: string;
  qty: string;
  price: string;
  trade_in_figure?: string;
  productId?: string | null;
}

interface EditDocState {
  customerName: string;
  customerEmail: string;
  customerPhone: string;
  customerAddress: string;
  issueDate: string;
  dueDate: string;
  notes: string;
  taxPct: string;
  discountAmount: string;
  discountName: string;
  poNumber: string;
  reference: string;
  items: EditDocLine[];
}

function DocumentDrawer({
  id,
  templates,
  types,
  company,
  onClose,
  onChanged,
  onOpenDocument,
  action,
  onActionDone,
}: {
  id: string;
  templates: InvoiceTemplate[];
  types: DocType[];
  company: Company;
  onClose: () => void;
  onChanged: () => void | Promise<void>;
  onOpenDocument?: (id: string) => void;
  action?: DocumentAction | null;
  onActionDone?: () => void;
}) {
  const [doc, setDoc] = useState<DocumentDetail | null>(null);
  const [events, setEvents] = useState<DocumentEvent[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [payAmount, setPayAmount] = useState('');
  const [payMethod, setPayMethod] = useState('cash');
  const [payRef, setPayRef] = useState('');
  const [onlineOpen, setOnlineOpen] = useState(false);
  const [receiptOpen, setReceiptOpen] = useState(false);
  const [pdfBusy, setPdfBusy] = useState(false);
  const [sendChannel, setSendChannel] = useState<'email' | 'whatsapp' | null>(null);
  const [editingNumber, setEditingNumber] = useState(false);
  const [numberDraft, setNumberDraft] = useState('');
  const [confirm, setConfirm] = useState<ConfirmOptions | null>(null);
  const [canManage, setCanManage] = useState(false);
  const [editMode, setEditMode] = useState(false);
  const [editSaving, setEditSaving] = useState(false);
  const [edit, setEdit] = useState<EditDocState | null>(null);
  const [savedAt, setSavedAt] = useState<number | null>(null);

  // Autosave edit-drawer progress so session interruptions do not lose work.
  useEffect(() => {
    if (!editMode || !edit) return;
    try {
      localStorage.setItem(`invoice-edit-draft-${id}`, JSON.stringify(edit));
    } catch {}
  }, [editMode, edit, id]);
  const printHostRef = useRef<HTMLDivElement>(null);

  const load = useCallback(async () => {
    try {
      const [detail, timeline] = await Promise.all([
        api.get<DocumentDetail>(`/api/pos/documents/${id}`),
        api.get<DocumentEvent[]>(`/api/pos/documents/${id}/events`).catch(() => []),
      ]);
      setDoc(detail);
      setEvents(timeline);
      setNumberDraft(detail.doc_number);
      setError(null);
    } catch (err) {
      setError(errorText(err));
    }
  }, [id]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    let alive = true;
    void api
      .get<{ role?: string | null }>('/api/admin/auth/me')
      .then((me) => {
        if (alive) setCanManage(me.role === 'CEO' || me.role === 'Manager');
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, []);

  useEffect(() => {
    if (!savedAt) return;
    const timer = window.setTimeout(() => setSavedAt(null), 6000);
    return () => window.clearTimeout(timer);
  }, [savedAt]);

  const startEdit = () => {
    if (!doc) return;
    const rawMeta = (doc.doc_meta ?? {}) as Record<string, unknown>;
    const rawDoc = doc as unknown as { tax_pct?: string | number; discount_pct?: string | number; subtotal?: string | number };
    const baseEdit: EditDocState = {
      customerName: doc.customer?.name || doc.customer_name || '',
      customerEmail: doc.customer?.email || '',
      customerPhone: doc.customer?.phone || '',
      customerAddress: doc.customer?.address || '',
      issueDate: String(doc.issue_date || '').slice(0, 10),
      dueDate: doc.due_date ? String(doc.due_date).slice(0, 10) : '',
      notes: doc.notes || '',
      taxPct: String(Number(rawDoc.tax_pct) || 0),
      discountAmount: String(Math.round(((Number(rawDoc.subtotal) || 0) * (Number(rawDoc.discount_pct) || 0) / 100) * 100) / 100 || 0),
      discountName: String((rawMeta.discountName || rawMeta.discount_name || '') as string),
      poNumber: String(rawMeta.poNumber || rawMeta.po_number || ''),
      reference: String(rawMeta.reference || ''),
      items: doc.items.map((item, index) => ({
        key: index + 1,
        description: item.description,
        details: (item.details || []).join('\n'),
        qty: String(item.qty),
        price: String(item.price),
        trade_in_figure: Number(item.trade_in_figure) ? String(item.trade_in_figure) : '',
        productId: item.product_id || null,
      })),
    };
    try {
      const raw = localStorage.getItem(`invoice-edit-draft-${id}`);
      if (raw) {
        const saved = JSON.parse(raw) as any;
        if (saved && typeof saved === 'object' && Array.isArray(saved.items)) {
          setEdit({ ...baseEdit, ...saved, items: saved.items });
          setEditMode(true);
          setError(null);
          return;
        }
      }
    } catch {}
    setEdit(baseEdit);
    setEditMode(true);
    setError(null);
  };

  const saveEdits = async () => {
    if (!doc || !edit) return;
    const issueDate = edit.issueDate.trim();
    if (!issueDate) {
      setError('Issue date is required.');
      return;
    }
    const locked = Number(doc.amount_paid) > 0;
    const customerName = edit.customerName.trim();
    const items = edit.items
      .filter((line) => line.description.trim())
      .map((line) => ({
        description: line.description.trim(),
        details: parseDetails(line.details),
        qty: Number(line.qty) || 1,
        price: Number(line.price) || 0,
        trade_in_figure: Number(line.trade_in_figure) || 0,
        productId: line.productId || undefined,
      }));
    if (!locked && items.length === 0) {
      setError('Add at least one line item with a description.');
      return;
    }
    // A blank client name means a walk-in document. Do not send an empty
    // customer object: the server would have no record to link and the whole
    // save used to be rejected.
    const customer = customerName
      ? {
          name: customerName,
          email: edit.customerEmail.trim(),
          phone: edit.customerPhone.trim(),
          address: edit.customerAddress.trim(),
        }
      : undefined;

    setEditSaving(true);
    setError(null);
    try {
      const saved = await api.put<PosDocument>(`/api/pos/documents/${doc.id}`, {
        ...(locked
          ? {}
          : {
              items,
              taxPct: Number(edit.taxPct) || 0,
              discountPct: (() => { const sub = edit.items.reduce((sum, l) => sum + ((Number(l.qty)||0)*(Number(l.price)||0) - Math.abs(Number(l.trade_in_figure)||0)), 0); const amt = Math.min(Number(edit.discountAmount)||0, sub); return sub>0 ? (amt/sub)*100 : 0; })(),
              discountName: edit.discountName.trim() || undefined,
            }),
        ...(customer ? { customer } : {}),
        issueDate,
        // An empty due date is a deliberate clear, not "leave unchanged".
        dueDate: edit.dueDate,
        notes: edit.notes,
        poNumber: edit.poNumber,
        reference: edit.reference,
      });

      // Paint the saved values immediately. The follow-up GET only reconciles
      // server-computed fields such as tax amounts; it can never leave the
      // drawer showing the pre-edit document.
      setDoc((prev) => {
        if (!prev) return prev;
        const nextItems = locked
          ? prev.items
          : items.map((line, index) => ({
              ...(prev.items[index] || {}),
              description: line.description,
              details: line.details,
              qty: line.qty,
              price: line.price,
              line_total: Math.round(((line.qty * line.price) - (Number(line.trade_in_figure) || 0)) * 100) / 100,
              trade_in_figure: Number(line.trade_in_figure) || 0,
              product_id: line.productId ?? null,
            }));
        return {
          ...prev,
          ...saved,
          customer: customer
            ? {
                ...(prev.customer || {}),
                id: saved.customer_id || prev.customer?.id || '',
                name: customer.name,
                email: customer.email || null,
                phone: customer.phone || null,
                address: customer.address || null,
              }
            : prev.customer,
          items: nextItems,
        };
      });
      try { localStorage.removeItem(`invoice-edit-draft-${id}`); } catch {}
      setEditMode(false);
      setSavedAt(Date.now());
      await load();
      await onChanged();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setEditSaving(false);
    }
  };

  const balance = doc ? Number(doc.total) - Number(doc.amount_paid) : 0;
  const cashTenderedNow = Number(payAmount) || 0;
  // Never let a zero/negative balance silently swallow the typed amount: that
  // used to post amount 0 and surface as "Payment amount must be positive".
  const cashApplied =
    payMethod === 'cash'
      ? Math.round(Math.min(cashTenderedNow, Math.max(balance, 0)) * 100) / 100
      : Math.round(cashTenderedNow * 100) / 100;
  const cashDueChange = payMethod === 'cash' ? cashChange(cashTenderedNow, cashApplied) : 0;
  const cashQuick = useMemo(() => cashQuickAmounts(balance), [balance]);

  // Persisted cash audit fields on the document itself. Legacy rows have no
  // tender fields and deliberately keep their original printed layout.
  const cashRows = (doc?.payments || []).filter((p) => p.method === 'cash');
  const hasCashAudit = cashRows.some((p) => p.cashTendered != null || p.cash_tendered != null);
  const cashAuditValue = (p: (typeof cashRows)[number], key: 'cashTendered' | 'cash_tendered') => {
    const value = p[key];
    return value == null ? Number(p.amount) || 0 : Number(value) || 0;
  };
  const paidCashTendered = hasCashAudit
    ? Math.round(cashRows.reduce((sum, p) => sum + cashAuditValue(p, 'cashTendered'), 0) * 100) / 100
    : 0;
  const paidCashChange = hasCashAudit
    ? Math.round(
        cashRows.reduce((sum, p) => {
          const tendered = cashAuditValue(p, 'cashTendered');
          const changeValue = p.change ?? p.change_amount;
          return sum + (changeValue == null ? Math.max(0, tendered - (Number(p.amount) || 0)) : Number(changeValue) || 0);
        }, 0) * 100
      ) / 100
    : 0;
  // Once money is recorded the items and totals are locked; metadata remains
  // editable. A credit note/refund is the correct correction path.
  const itemsLocked = !!doc && Number(doc.amount_paid) > 0;
  const template = templates.find((t) => t.id === Number(doc?.template_id)) ?? templates[0];

  const raw = doc as unknown as { discount_pct?: string | number; tax_pct?: string | number } | null;
  const meta = (doc?.doc_meta ?? {}) as Record<string, unknown>;
  const conversionMeta =
    meta.conversion && typeof meta.conversion === 'object' && !Array.isArray(meta.conversion)
      ? (meta.conversion as { invoiceId?: string; invoiceNumber?: string; convertedAt?: string })
      : null;
  const sourceMeta =
    meta.source && typeof meta.source === 'object' && !Array.isArray(meta.source)
      ? (meta.source as { documentId?: string; documentNumber?: string; docType?: string })
      : null;
  const convertible =
    !!doc &&
    ['quotation', 'quote', 'estimate', 'proforma'].includes(doc.doc_type) &&
    doc.status !== 'void' &&
    !conversionMeta?.invoiceId;
  const drawerSheet: SheetDoc | null = doc
    ? {
        docType: doc.doc_type,
        number: doc.doc_number,
        status: doc.status,
        verifyCode: doc.verify_code,
        issueDate: doc.issue_date,
        dueDate: doc.due_date,
        customerName: doc.customer?.name || doc.customer_name || 'Walk-in customer',
        customerAddress: doc.customer?.address || null,
        customerEmail: doc.customer?.email || null,
        customerPhone: doc.customer?.phone || null,
        items: doc.items.map((it) => ({
          description: it.description,
          details: it.details || [],
          qty: it.qty,
          price: it.price,
          line_total: it.line_total,
          trade_in_figure: it.trade_in_figure,
        })),
        notes: doc.notes,
        poNumber: (meta.poNumber as string) || (meta.po_number as string) || null,
        reference: (meta.reference as string) || null,
        subtotal: Number(doc.subtotal) || 0,
        discountPct: Number(raw?.discount_pct) || 0,
        discountName: (meta.discountName as string) || (meta.discount_name as string) || null,
        taxPct: Number(raw?.tax_pct) || 0,
        total: Number(doc.total) || 0,
        amountPaid: Number(doc.amount_paid) || 0,
        cashTendered: paidCashTendered || undefined,
        cashChange: paidCashChange || undefined,
        currency: doc.currency || 'USD',
      }
    : null;

  // The drawer proof follows the same scaled A4 component as the composer's
  // live proof. While editing, it is derived from the draft state so it updates
  // on every keystroke; saved/PDF output still uses `drawerSheet` above.
  const proofSheet: SheetDoc | null = (() => {
    if (!doc) return null;
    if (!editMode || !edit) return drawerSheet;
    const items = [...edit.items]
      .filter((line) => line.description.trim())
      .sort((a, b) => {
        const pa = Number(a.price) || 0;
        const pb = Number(b.price) || 0;
        if (pb !== pa) return pb - pa;
        return (Number(b.qty) || 0) - (Number(a.qty) || 0);
      })
      .map((line) => {
        const tradeIn = Math.abs(Number(line.trade_in_figure) || 0);
        return {
          description: line.description.trim() || 'Line item description',
          details: parseDetails(line.details),
          qty: Number(line.qty) || 0,
          price: Number(line.price) || 0,
          trade_in_figure: tradeIn,
          line_total: Math.round(((Number(line.qty) || 0) * (Number(line.price) || 0) - tradeIn) * 100) / 100,
        };
      });
    const subtotal =
      Math.round(
        items.reduce((sum, line) => sum + line.line_total, 0) * 100
      ) / 100;
    const discount = Math.min(Math.max(Number(edit.discountAmount) || 0, 0), subtotal);
    const discountPct = subtotal > 0 ? (discount / subtotal) * 100 : 0;
    return {
      docType: doc.doc_type,
      number: doc.doc_number,
      status: doc.status,
      verifyCode: doc.verify_code,
      issueDate: edit.issueDate,
      dueDate: edit.dueDate || null,
      customerName: edit.customerName.trim() || 'Walk-in customer',
      customerAddress: edit.customerAddress.trim() || null,
      customerEmail: edit.customerEmail.trim() || null,
      customerPhone: edit.customerPhone.trim() || null,
      items,
      notes: edit.notes.trim() || null,
      poNumber: edit.poNumber.trim() || null,
      reference: edit.reference.trim() || null,
      subtotal,
      discountPct: discountPct,
      discountName: edit.discountName.trim() || undefined,
      taxPct: Number(edit.taxPct) || 0,
      total: subtotal - discount,
      amountPaid: Number(doc.amount_paid) || 0,
      cashTendered: paidCashTendered || undefined,
      cashChange: paidCashChange || undefined,
      currency: doc.currency || 'USD',
    };
  })();

  const act = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    setError(null);
    try {
      await fn();
      await load();
      onChanged();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  const saveNumber = async () => {
    if (!doc) return;
    const next = numberDraft.trim();
    if (!next) {
      setError('Document number cannot be empty.');
      return;
    }
    if (next === doc.doc_number) {
      setEditingNumber(false);
      return;
    }
    await act(async () => {
      await api.put(`/api/pos/documents/${doc.id}`, { docNumber: next });
      setEditingNumber(false);
    });
  };

  const askDeleteDraft = () => {
    if (!doc) return;
    setConfirm({
      title: 'Delete this draft?',
      message: `Draft ${doc.doc_number} will be permanently removed. Issued, paid or voided documents can never be deleted.`,
      confirmLabel: 'Delete draft',
      tone: 'danger',
      onConfirm: async () => {
        await api.del(`/api/pos/documents/${doc.id}`);
        onChanged();
        onClose();
      },
    });
  };

  const askVoid = () => {
    if (!doc) return;
    setConfirm({
      title: 'Void this document?',
      message:
        'The document will be marked void and kept for audit. Documents with payments cannot be voided — issue a credit note instead.',
      confirmLabel: 'Void document',
      tone: 'danger',
      input: {
        label: 'Reason for voiding',
        placeholder: 'e.g. wrong customer or duplicate document',
        required: true,
      },
      onConfirm: async (reason) => {
        await api.post(`/api/pos/documents/${doc.id}/void`, { reason });
        await load();
        onChanged();
      },
    });
  };

  const askConvert = () => {
    if (!doc) return;
    setConfirm({
      title: `Issue an invoice from ${doc.doc_number}?`,
      message:
        'A new invoice takes the next number in your live invoice series. Every line, detail bullet, customer, currency and tax setting is copied across. The quotation stays on file and is marked as converted.',
      confirmLabel: 'Issue invoice',
      tone: 'primary',
      onConfirm: async () => {
        const invoice = await api.post<PosDocument & { alreadyConverted?: boolean }>(
          `/api/pos/documents/${doc.id}/issue-invoice`,
          {}
        );
        await onChanged();
        if (invoice?.id) {
          onOpenDocument?.(invoice.id);
        } else {
          await load();
        }
      },
    });
  };

  const savePdf = async () => {
    if (!drawerSheet || !doc) return;
    setPdfBusy(true);
    setError(null);
    try {
      const { downloadInvoicePdf } = await import('./pdf');
      await downloadInvoicePdf({
        doc: drawerSheet,
        company,
        template,
        title: typeLabel(types, doc.doc_type),
        element: printHostRef.current?.querySelector<HTMLElement>('.a4-sheet') ?? null,
      });
    } catch (err) {
      setError(errorText(err));
    } finally {
      setPdfBusy(false);
    }
  };

  // Quick actions from the dashboard open the drawer with an intent. Wait for
  // the document and its print host to render, then run the action once.
  const autoActionRef = useRef<string | null>(null);
  useEffect(() => {
    autoActionRef.current = null;
  }, [id, action]);
  useEffect(() => {
    if (!action || !doc || !drawerSheet) return;
    if (autoActionRef.current === action) return;
    autoActionRef.current = action;
    if (action === 'pdf') void savePdf();
    else setSendChannel(action);
    onActionDone?.();
  }, [action, doc, drawerSheet, onActionDone, savePdf]);

  const recordPayment = () => {
    if (!doc) return;
    if (balance <= 0.005) {
      setError(
        'This document has no outstanding balance to pay. Set its line prices in "Edit document", save it, then record the payment.'
      );
      return;
    }
    if (cashApplied <= 0) {
      setError('Enter an amount to apply to this document.');
      return;
    }
    return act(async () => {
      await api.post(`/api/pos/documents/${id}/payments`, {
        amount: cashApplied,
        method: payMethod,
        reference: payRef || undefined,
        ...(payMethod === 'cash'
          ? { cashTendered: cashTenderedNow, change: cashDueChange }
          : {}),
      });
      setPayAmount('');
      setPayRef('');
    });
  };

  return (
    <>
      <Modal
        onClose={onClose}
        dismissible={!editMode}
        closeOnEscape={!editMode}
        labelledBy="drawer-title"
      >
        <div className="sheet wide">
        <div className="sheet-head">
          <div>
            <h2 id="drawer-title" className="sheet-title">
              {doc ? (
                editingNumber ? (
                  <span className="doc-number-edit">
                    <input
                      className="input"
                      value={numberDraft}
                      onChange={(e) => setNumberDraft(e.target.value)}
                      maxLength={40}
                      spellCheck={false}
                      autoFocus
                      aria-label="Document number"
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          void saveNumber();
                        }
                        if (e.key === 'Escape') setEditingNumber(false);
                      }}
                    />
                    <button className="btn primary" type="button" disabled={busy} onClick={() => void saveNumber()}>
                      {busy ? 'Saving…' : 'Save'}
                    </button>
                    <button className="btn ghost" type="button" onClick={() => setEditingNumber(false)}>
                      Cancel
                    </button>
                  </span>
                ) : (
                  <>
                    <span className="mono">{doc.doc_number}</span>
                    {canManage && doc.status !== 'void' && (
                      <button
                        className="icon-btn"
                        type="button"
                        title="Edit document number"
                        aria-label="Edit document number"
                        onClick={() => {
                          setNumberDraft(doc.doc_number);
                          setEditingNumber(true);
                        }}
                      >
                        <Icon name="edit" />
                      </button>
                    )}
                  </>
                )
              ) : (
                'Loading…'
              )}{' '}
              {doc && <StatusBadge status={doc.status} />}
              {doc && <ChannelBadge channel={doc.channel} docType={doc.doc_type} />}
            </h2>
            <p className="sheet-sub">
              {doc ? `${typeLabel(types, doc.doc_type)} · ${dateLabel(doc.issue_date)}` : ''}
              {doc?.verify_code && (
                <>
                  {' · '}
                  <span className="mono" title="Public document ID">
                    {doc.verify_code}
                  </span>
                </>
              )}
            </p>
          </div>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Close">
            <Icon name="close" />
          </button>
        </div>

        {error && <div className="banner error" role="alert">{error}</div>}
        {savedAt && !error && <div className="banner ok" role="status">All changes saved.</div>}
        {!doc && !error && <div className="skeleton" style={{ height: 120 }} />}

        {doc && (
          <>
            {(conversionMeta?.invoiceNumber || sourceMeta?.documentNumber) && (
              <div className={`doc-link-banner${conversionMeta?.invoiceNumber ? ' is-converted' : ''}`}>
                <span className="doc-link-orb" aria-hidden />
                <div className="doc-link-copy">
                  <strong>
                    {conversionMeta?.invoiceNumber ? 'Converted to invoice' : 'Issued from quotation'}
                  </strong>
                  <span>
                    {conversionMeta?.invoiceNumber ? (
                      <>
                        Invoice <b className="mono">{conversionMeta.invoiceNumber}</b> now carries this
                        receivable. The quotation is retained for your audit trail.
                      </>
                    ) : (
                      <>
                        This invoice was generated from quotation{' '}
                        <b className="mono">{sourceMeta?.documentNumber}</b>.
                      </>
                    )}
                  </span>
                </div>
                {conversionMeta?.invoiceId && onOpenDocument && (
                  <button className="btn ghost" type="button" onClick={() => onOpenDocument(conversionMeta.invoiceId!)}>
                    Open invoice
                  </button>
                )}
                {sourceMeta?.documentId && onOpenDocument && (
                  <button className="btn ghost" type="button" onClick={() => onOpenDocument(sourceMeta.documentId!)}>
                    View quotation
                  </button>
                )}
              </div>
            )}

            <div className="topbar-actions" style={{ marginBottom: 18 }}>
              {canManage && doc.status !== 'void' && !editMode && (
                <button className={`btn${convertible ? '' : ' primary'}`} type="button" onClick={startEdit}>
                  Edit document
                </button>
              )}
              {canManage && convertible && !editMode && (
                <button className="btn primary" type="button" disabled={busy} onClick={askConvert}>
                  Convert to invoice
                </button>
              )}
              {balance > 0.005 && doc.status !== 'void' && (
                <button className="btn primary" type="button" onClick={() => setOnlineOpen(true)}>
                  Take payment
                </button>
              )}
              {Number(doc.amount_paid) > 0 && (
                <button className="btn" type="button" onClick={() => setReceiptOpen(true)}>
                  Receipt
                </button>
              )}
              <button className="btn" type="button" onClick={() => setSendChannel('email')}>
                Email
              </button>
              <button className="btn" type="button" onClick={() => setSendChannel('whatsapp')}>
                WhatsApp
              </button>
              <button
                className="btn print-action"
                onClick={() => window.print()}
                type="button"
                title="Print this document"
                aria-label="Print this document"
              >
                <svg className="print-icon" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                  <defs>
                    <linearGradient id="preyone-print-grad" x1="3" y1="3" x2="21" y2="21" gradientUnits="userSpaceOnUse">
                      <stop stopColor="#c084fc" />
                      <stop offset="0.55" stopColor="#a855f7" />
                      <stop offset="1" stopColor="#22d3ee" />
                    </linearGradient>
                  </defs>
                  <path d="M7.2 8.4V4.4h9.6v4" stroke="url(#preyone-print-grad)" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
                  <rect x="3.1" y="8.4" width="17.8" height="8.5" rx="2.3" stroke="url(#preyone-print-grad)" strokeWidth="1.5" />
                  <path d="M6.7 14.1h10.6v5.1H6.7z" stroke="url(#preyone-print-grad)" strokeWidth="1.5" strokeLinejoin="round" />
                  <path d="M17.6 11.2h.01" stroke="#22d3ee" strokeWidth="2.1" strokeLinecap="round" />
                  <path d="M1.4 12.6h1.2M21.4 12.6h1.2" stroke="#22d3ee" strokeWidth="1.3" strokeLinecap="round" />
                  <path d="M8.8 16.5h5.5" stroke="#c084fc" strokeWidth="1.2" strokeLinecap="round" />
                </svg>
                <span>Print</span>
              </button>
              <button className="btn" type="button" disabled={pdfBusy} onClick={() => void savePdf()}>
                {pdfBusy ? 'Preparing PDF…' : 'Download PDF'}
              </button>
              <button
                className="btn"
                type="button"
                disabled={busy || doc.status === 'void'}
                onClick={() => act(() => api.post(`/api/pos/documents/${doc.id}/send`, {}))}
              >
                Mark sent
              </button>
              {canManage && (
                <button
                  className="btn danger"
                  type="button"
                  disabled={busy || doc.status === 'void'}
                  onClick={askVoid}
                >
                  Void
                </button>
              )}
              {canManage && doc.status === 'draft' && (
                <button className="btn danger" type="button" disabled={busy} onClick={askDeleteDraft}>
                  Delete draft
                </button>
              )}
            </div>

            {editMode && edit && (
              <div className="card doc-edit no-print">
                <div className="panel-head">
                  <div className="panel-title">Edit document</div>
                  <div className="panel-tools">
                    <button
                      className="btn ghost"
                      type="button"
                      onClick={() => {
                        setEditMode(false);
                        setError(null);
                      }}
                    >
                      Cancel
                    </button>
                    <button
                      className="btn primary"
                      type="button"
                      disabled={editSaving}
                      onClick={() => void saveEdits()}
                    >
                      {editSaving ? 'Saving…' : 'Save changes'}
                    </button>
                  </div>
                </div>
                <div className="doc-edit-body">
                  {itemsLocked && (
                    <div className="banner error">
                      Payments are recorded on this document, so its items and totals are locked.
                      You can still edit the client, dates and notes. Use a credit note or refund to
                      change the amount.
                    </div>
                  )}

                  <div className="form-grid">
                    <label className="field span-2">
                      <span>Client name</span>
                      <input
                        className="input"
                        value={edit.customerName}
                        onChange={(e) => setEdit({ ...edit, customerName: e.target.value })}
                      />
                    </label>
                    <label className="field">
                      <span>Client email</span>
                      <input
                        className="input"
                        type="email"
                        value={edit.customerEmail}
                        onChange={(e) => setEdit({ ...edit, customerEmail: e.target.value })}
                      />
                    </label>
                    <label className="field">
                      <span>Client phone</span>
                      <input
                        className="input"
                        type="tel"
                        value={edit.customerPhone}
                        onChange={(e) => setEdit({ ...edit, customerPhone: e.target.value })}
                      />
                    </label>
                    <label className="field">
                      <span>Client address</span>
                      <textarea spellCheck={true}
                        className="textarea"
                        rows={2}
                        value={edit.customerAddress}
                        onChange={(e) => setEdit({ ...edit, customerAddress: e.target.value })}
                      />
                    </label>
                    <label className="field">
                      <span>Issue date</span>
                      <input
                        className="input"
                        type="date"
                        value={edit.issueDate}
                        onChange={(e) => setEdit({ ...edit, issueDate: e.target.value })}
                      />
                    </label>
                    <label className="field">
                      <span>Due date</span>
                      <input
                        className="input"
                        type="date"
                        value={edit.dueDate}
                        onChange={(e) => setEdit({ ...edit, dueDate: e.target.value })}
                      />
                    </label>
                    <label className="field">
                      <span>Tax % (inclusive)</span>
                      <input
                        className="input"
                        type="number"
                        step="0.01"
                        min={0}
                        disabled={itemsLocked}
                        value={edit.taxPct}
                        onChange={(e) => setEdit({ ...edit, taxPct: e.target.value })}
                      />
                    </label>
                    <label className="field">
                      <span>Discount name</span>
                      <input
                        className="input"
                        placeholder="e.g. Promo / Staff discount"
                        disabled={itemsLocked}
                        value={edit.discountName}
                        onChange={(e) => setEdit({ ...edit, discountName: e.target.value })}
                      />
                    </label>
                    <label className="field">
                      <span>Discount (amount)</span>
                      <input
                        className="input"
                        type="number"
                        step="0.01"
                        min={0}
                        disabled={itemsLocked}
                        value={edit.discountAmount}
                        onChange={(e) => setEdit({ ...edit, discountAmount: e.target.value })}
                      />
                    </label>
                    <label className="field">
                      <span>PO number</span>
                      <input
                        className="input"
                        value={edit.poNumber}
                        onChange={(e) => setEdit({ ...edit, poNumber: e.target.value })}
                      />
                    </label>
                    <label className="field">
                      <span>Reference</span>
                      <input
                        className="input"
                        value={edit.reference}
                        onChange={(e) => setEdit({ ...edit, reference: e.target.value })}
                      />
                    </label>
                  </div>

                  {!itemsLocked && (
                    <div className="doc-edit-items">
                      <div className="panel-title">Line items</div>
                      {edit.items.map((line) => (
                        <div className="line-card doc-edit-line" key={line.key}>
                          <div className="line-row">
                            <label className="field">
                              <span>Description</span>
                              <input
                                className="input"
                                value={line.description}
                                onChange={(e) =>
                                  setEdit((prev) =>
                                    prev
                                      ? {
                                          ...prev,
                                          items: prev.items.map((item) =>
                                            item.key === line.key
                                              ? { ...item, description: e.target.value }
                                              : item
                                          ),
                                        }
                                      : prev
                                  )
                                }
                              />
                            </label>
                            <label className="field">
                              <span>Qty</span>
                              <input
                                className="input"
                                type="number"
                                min={0}
                                step="0.01"
                                value={line.qty}
                                onChange={(e) =>
                                  setEdit((prev) =>
                                    prev
                                      ? {
                                          ...prev,
                                          items: prev.items.map((item) =>
                                            item.key === line.key ? { ...item, qty: e.target.value } : item
                                          ),
                                        }
                                      : prev
                                  )
                                }
                              />
                            </label>
                            <label className="field">
                              <span>Price</span>
                              <input
                                className="input"
                                type="number"
                                min={0}
                                step="0.01"
                                value={line.price}
                                onChange={(e) =>
                                  setEdit((prev) =>
                                    prev
                                      ? {
                                          ...prev,
                                          items: prev.items.map((item) =>
                                            item.key === line.key
                                              ? { ...item, price: e.target.value }
                                              : item
                                          ),
                                        }
                                      : prev
                                  )
                                }
                              />
                            </label>
                            <label className="field">
                              <span>Trade-in</span>
                              <input
                                className="input"
                                type="number"
                                step="0.01"
                                value={line.trade_in_figure || ''}
                                onChange={(e) =>
                                  setEdit((prev) =>
                                    prev
                                      ? {
                                          ...prev,
                                          items: prev.items.map((item) =>
                                            item.key === line.key
                                              ? { ...item, trade_in_figure: e.target.value }
                                              : item
                                          ),
                                        }
                                      : prev
                                  )
                                }
                              />
                            </label>
                            <div className="line-total">
                              {money(
                                (Number(line.qty) || 0) * (Number(line.price) || 0) -
                                  (Number(line.trade_in_figure) || 0),
                                doc.currency || 'USD'
                              )}
                            </div>
                            <button
                              className="icon-btn"
                              type="button"
                              aria-label="Remove line"
                              onClick={() =>
                                setEdit((prev) =>
                                  prev && prev.items.length > 1
                                    ? { ...prev, items: prev.items.filter((item) => item.key !== line.key) }
                                    : prev
                                )
                              }
                            >
                              −
                            </button>
                          </div>
                          <label className="line-details-field">
                            <span className="line-details-head">
                              <span>Detail bullets</span>
                              <span className={`line-details-count${parseDetails(line.details).length ? ' has' : ''}`}>
                                {parseDetails(line.details).length || 'optional'}
                              </span>
                            </span>
                            <textarea spellCheck={true}
                              className="textarea line-details-input"
                              rows={5}
                              value={line.details}
                              onChange={(e) =>
                                setEdit((prev) =>
                                  prev
                                    ? {
                                        ...prev,
                                        items: prev.items.map((item) =>
                                          item.key === line.key ? { ...item, details: e.target.value } : item
                                        ),
                                      }
                                    : prev
                                )
                              }
                              placeholder={'One detail per line — e.g.\n5 m heavy duty cable\n16 A rated'}
                            />
                          </label>
                        </div>
                      ))}
                      <button
                        className="btn ghost"
                        type="button"
                        onClick={() =>
                          setEdit((prev) =>
                            prev
                              ? {
                                  ...prev,
                                  items: [
                                    ...prev.items,
                                    {
                                      key: Math.max(...prev.items.map((item) => item.key), 0) + 1,
                                      description: '',
                                      details: '',
                                      qty: '1',
                                      price: '0',
                                    },
                                  ],
                                }
                              : prev
                          )
                        }
                      >
                        + Add line
                      </button>
                    </div>
                  )}

                  <label className="field" style={{ marginTop: 18 }}>
                    <span>Notes / payment instructions</span>
                    <textarea spellCheck={true}
                      className="textarea"
                      value={edit.notes}
                      onChange={(e) => setEdit({ ...edit, notes: e.target.value })}
                    />
                  </label>
                </div>
              </div>
            )}

            <div className="split">
              <div>
                <div className="card drawer-doc-card no-print">
                  <div className="drawer-proof-head">
                    <div className="panel-title">Live A4 proof</div>
                    <div className="muted small">
                      {template ? `${template.id}. ${template.name}` : 'House template'} ·{' '}
                      {editMode ? 'updates as you type' : 'final document'}
                    </div>
                  </div>
                  <div className="a4-preview-shell drawer-proof">
                    {proofSheet && (
                      <DocumentSheet doc={proofSheet} company={company} template={template} />
                    )}
                  </div>
                  <div className="drawer-doc-caption">
                    A4 · {money(balance, doc.currency || 'USD')} balance
                  </div>
                </div>
              </div>

              <div>
                <div className="card" style={{ padding: 16, marginBottom: 16 }}>
                  <div className="panel-title" style={{ marginBottom: 10 }}>Record payment</div>
                  <div className="form-grid">
                    <label className="field">
                      <span>Amount</span>
                      <input className="input" type="number" step="0.01" value={payAmount} onChange={(e) => setPayAmount(e.target.value)} />
                    </label>
                    <label className="field">
                      <span>Method</span>
                      <select className="select" value={payMethod} onChange={(e) => setPayMethod(e.target.value)}>
                        {['cash', 'card', 'ecocash', 'innbucks', 'bank', 'pesepay', 'other'].map((m) => (
                          <option key={m} value={m}>
                            {m === 'pesepay' ? 'Preyone Payment' : m}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label className="field span-2">
                      <span>Reference</span>
                      <input className="input" value={payRef} onChange={(e) => setPayRef(e.target.value)} />
                    </label>
                  </div>
                  {payMethod === 'cash' && (
                    <>
                      {cashDueChange > 0 && (
                        <div className="cash-change-line">
                          <span>CHANGE</span>
                          <strong className="num">{money(cashDueChange)}</strong>
                        </div>
                      )}
                      {balance > 0 && (
                        <div className="cash-quick-row" role="group" aria-label="Quick cash amounts">
                          {cashQuick.map((v) => (
                            <button key={v} type="button" onClick={() => setPayAmount(v.toFixed(2))}>
                              {money(v)}
                            </button>
                          ))}
                        </div>
                      )}
                    </>
                  )}
                  {balance <= 0.005 && (
                    <p className="muted small" style={{ marginTop: 10 }}>
                      No balance is due on this document. Set its line prices under <strong>Edit document</strong>,
                      save it, then record the payment.
                    </p>
                  )}
                  <button
                    className="btn primary"
                    type="button"
                    disabled={
                      busy || balance <= 0.005 || !(Number(payAmount) > 0) || doc.status === 'void'
                    }
                    onClick={() => void recordPayment()}
                    style={{ marginTop: 12, width: '100%', justifyContent: 'center' }}
                  >
                    Apply payment
                  </button>
                </div>

                <div className="card" style={{ padding: 16, marginBottom: 16 }}>
                  <div className="panel-title" style={{ marginBottom: 10 }}>Timeline</div>
                  {events.length === 0 ? (
                    <div className="muted small">No events recorded yet.</div>
                  ) : (
                    <div className="timeline">
                      {events.map((event) => (
                        <div className="timeline-item" key={event.id}>
                          <span className="timeline-dot" />
                          <div>
                            <div style={{ fontWeight: 600 }}>{event.event.replace(/_/g, ' ')}</div>
                            <div className="muted small">
                              {dateLabel(event.created_at)}
                              {event.actor_name ? ` · ${event.actor_name}` : ''}
                            </div>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                {doc.payments.length > 0 && (
                  <div className="card" style={{ padding: 16 }}>
                    <div className="panel-title" style={{ marginBottom: 10 }}>Payments</div>
                    <div className="drawer-list">
                      {doc.payments.map((p) => {
                        const tendered = p.cashTendered ?? p.cash_tendered;
                        const changeValue = p.change ?? p.change_amount;
                        return (
                          <div key={p.id}>
                            <div className="drawer-item">
                              <span>{p.method}</span>
                              <span className="mono">{money(p.amount, doc.currency || 'USD')}</span>
                            </div>
                            {tendered != null && (
                              <div className="drawer-item-sub">
                                Cash tendered {money(tendered, doc.currency || 'USD')}
                                {changeValue != null ? ` · Change ${money(changeValue, doc.currency || 'USD')}` : ''}
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>
            </div>
          </>
        )}
        </div>
      </Modal>

      {onlineOpen && doc && (
        <OnlinePaymentModal
          doc={doc}
          onClose={() => setOnlineOpen(false)}
          onPaid={() => {
            void load();
            onChanged();
          }}
          onReceipt={() => {
            setOnlineOpen(false);
            void load().then(() => setReceiptOpen(true));
          }}
        />
      )}

      {receiptOpen && doc && (
        <ReceiptPreview doc={doc} company={company} onClose={() => setReceiptOpen(false)} />
      )}

      {sendChannel && doc && drawerSheet && (
        <SendDocumentModal
          doc={doc}
          company={company}
          sheet={drawerSheet}
          template={template}
          types={types}
          initialChannel={sendChannel}
          onClose={() => setSendChannel(null)}
          onSent={() => {
            onChanged();
            void load();
          }}
        />
      )}

      {/* The same sheet again, portalled straight to <body>, so Print/PDF is
          never clipped by the drawer's scroll container. */}
      {drawerSheet &&
        createPortal(
          <div className="a4-print-host" ref={printHostRef}>
            <DocumentSheet doc={drawerSheet} company={company} template={template} printRoot />
          </div>,
          document.body
        )}

      {confirm && <ConfirmDialog options={confirm} onClose={() => setConfirm(null)} />}
    </>
  );
}

/* ───────────────────────────── settings ────────────────────────────── */

function readImageFile(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    if (!/^image\/(png|jpe?g|webp)$/i.test(file.type)) {
      reject(new Error('Choose a PNG, JPG or WebP image.'));
      return;
    }
    if (file.size > 2 * 1024 * 1024) {
      reject(new Error('Logo must be smaller than 2 MB.'));
      return;
    }
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(reader.error || new Error('Could not read that image.'));
    reader.readAsDataURL(file);
  });
}

function LogoPicker({
  label,
  value,
  busy,
  hint,
  clearLabel,
  onPick,
  onClear,
}: {
  label: string;
  value?: string | null;
  busy?: boolean;
  hint?: string;
  clearLabel?: string;
  onPick: (file: File) => void;
  onClear?: () => void;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  return (
    <div className="logo-picker">
      <div className="logo-picker-label">{label}</div>
      <div className="logo-picker-body">
        <div className="logo-picker-preview">
          {value ? <img src={value} alt={`${label} preview`} /> : <span>No logo uploaded</span>}
        </div>
        <div className="logo-picker-actions">
          <button
            className="btn"
            type="button"
            disabled={busy}
            onClick={() => inputRef.current?.click()}
          >
            {busy ? 'Uploading…' : value ? 'Replace logo' : 'Upload logo'}
          </button>
          {value && onClear && (
            <button className="btn ghost" type="button" disabled={busy} onClick={onClear}>
              {clearLabel || 'Remove logo'}
            </button>
          )}
          <span className="muted small">{hint || 'PNG, JPG or WebP · max 2 MB'}</span>
          <input
            ref={inputRef}
            type="file"
            accept="image/png,image/jpeg,image/webp"
            hidden
            onChange={(e) => {
              const file = e.target.files?.[0];
              e.target.value = '';
              if (file) onPick(file);
            }}
          />
        </div>
      </div>
    </div>
  );
}

function SettingsPanel({
  catalog,
  onCatalog,
  designOnly = false,
}: {
  catalog: Catalog;
  onCatalog: (next: Catalog) => void;
  /** When embedded in the Settings hub, hide the duplicate brand/tax card. */
  designOnly?: boolean;
}) {
  const [templateId, setTemplateId] = useState(Number(catalog.company.invoice_template_id) || 1);
  const [themeId, setThemeId] = useState(Number(catalog.company.pos_theme_id) || 1);
  const [currency, setCurrency] = useState(catalog.company.currency || 'USD');
  const [taxPct, setTaxPct] = useState(String(Number(catalog.company.tax_pct) || 0));
  const [tagline, setTagline] = useState(catalog.company.tagline || '');
  const [terms, setTerms] = useState(catalog.company.terms_text || '');
  const [designTab, setDesignTab] = useState<'invoice' | 'receipt'>('invoice');
  const [receipt, setReceipt] = useState<ReceiptSettings>(() => ({ ...receiptSettingsOf(catalog.company) }));
  const [logoBusy, setLogoBusy] = useState<'invoice' | 'receipt' | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);

  const selectedTemplate = catalog.templates.find((t) => t.id === templateId) ?? catalog.templates[0];
  const sampleDue = (() => {
    const d = new Date(`${today()}T00:00:00`);
    d.setDate(d.getDate() + 30);
    return dateOnlyLocal(d);
  })();

  // Proof for the picker: the same A4 component that renders issued documents
  // and the print view, fed a representative invoice.
  const sampleDoc: SheetDoc = {
    docType: 'invoice',
    number: 'INV-0042',
    status: 'draft',
    issueDate: today(),
    dueDate: sampleDue,
    customerName: 'Acme Trading (Pvt) Ltd',
    customerAddress: '14 Borrowdale Road\nHarare',
    customerEmail: 'accounts@acme.co.zw',
    items: [
      { description: 'Managed Wi-Fi — October', qty: 1, price: 850 },
      { description: 'Additional access point', qty: 2, price: 125 },
      { description: 'On-site installation', qty: 1, price: 150 },
    ],
    notes: 'Payment by bank transfer. Reference the invoice number.',
    subtotal: 1250,
    taxPct: Number(taxPct) || 0,
    total: 1250,
    amountPaid: 0,
    currency,
  };

  const sampleReceiptDoc = {
    id: 'sample-receipt',
    doc_number: 'RCPT-0042',
    doc_type: 'receipt',
    status: 'paid',
    issue_date: today(),
    total: 1250,
    amount_paid: 1250,
    currency,
    customer_name: 'Acme Trading (Pvt) Ltd',
    customer: {
      id: 'sample-customer',
      name: 'Acme Trading (Pvt) Ltd',
      email: 'accounts@acme.co.zw',
      address: '14 Borrowdale Road\nHarare',
    },
    items: [
      { id: 'sample-1', description: 'Managed Wi-Fi — October', qty: 1, price: 850, line_total: 850 },
      { id: 'sample-2', description: 'Additional access point', qty: 2, price: 125, line_total: 250 },
      { id: 'sample-3', description: 'On-site installation', qty: 1, price: 150, line_total: 150 },
    ],
    payments: [
      { id: 'sample-payment', amount: 1250, method: 'Bank transfer', paid_at: today() },
    ],
    doc_meta: {},
    created_at: new Date().toISOString(),
  } as unknown as DocumentDetail;

  const save = async () => {
    setBusy(true);
    setNotice(null);
    try {
      const saved = await api.patch<Company>('/api/pos/invoice-settings', {
        templateId,
        currency,
        taxPct: Number(taxPct) || 0,
        tagline,
        termsText: terms,
      });
      onCatalog({ ...catalog, company: { ...catalog.company, ...saved, invoice_template_id: templateId } });
      setNotice({ kind: 'ok', text: 'Invoice design saved.' });
    } catch (err) {
      setNotice({ kind: 'error', text: errorText(err) });
    } finally {
      setBusy(false);
    }
  };

  const persistReceipt = async (next: ReceiptSettings, message: string) => {
    const saved = await api.patch<Company>('/api/pos/invoice-settings', { receiptSettings: next });
    const invoiceSettings = {
      ...(catalog.company.invoice_settings || {}),
      receipt: next,
    };
    setReceipt(next);
    onCatalog({
      ...catalog,
      company: { ...catalog.company, ...saved, invoice_settings: invoiceSettings },
    });
    setNotice({ kind: 'ok', text: message });
  };

  const saveReceipt = async () => {
    setBusy(true);
    setNotice(null);
    try {
      await persistReceipt(receipt, 'Receipt design saved.');
    } catch (err) {
      setNotice({ kind: 'error', text: errorText(err) });
    } finally {
      setBusy(false);
    }
  };

  const uploadLogo = async (slot: 'invoice' | 'receipt', file: File) => {
    setLogoBusy(slot);
    setNotice(null);
    try {
      const dataUrl = await readImageFile(file);
      const res = await api.post<{ logoUrl: string; filename: string; slot?: string }>(
        '/api/admin/company/logo',
        { dataUrl, slot }
      );
      if (slot === 'receipt') {
        const next = { ...receipt, logoUrl: res.logoUrl };
        setReceipt(next);
        onCatalog({
          ...catalog,
          company: {
            ...catalog.company,
            invoice_settings: { ...(catalog.company.invoice_settings || {}), receipt: next },
          },
        });
        setNotice({ kind: 'ok', text: 'Receipt logo updated.' });
      } else {
        onCatalog({
          ...catalog,
          company: { ...catalog.company, logo_url: res.logoUrl, logo_path: res.filename },
        });
        setNotice({ kind: 'ok', text: 'Invoice logo updated.' });
      }
    } catch (err) {
      setNotice({ kind: 'error', text: errorText(err) });
    } finally {
      setLogoBusy(null);
    }
  };

  const clearReceiptLogo = async () => {
    setBusy(true);
    setNotice(null);
    try {
      await persistReceipt(
        { ...receipt, logoUrl: '' },
        'Receipt logo now follows the company logo.'
      );
    } catch (err) {
      setNotice({ kind: 'error', text: errorText(err) });
    } finally {
      setBusy(false);
    }
  };

  const pickTheme = async (id: number) => {
    setThemeId(id);
    try {
      const res = await api.patch<ThemeResponse>('/api/pos/theme', { themeId: id });
      applyCssVars(res.css);
      onCatalog({ ...catalog, company: { ...catalog.company, pos_theme_id: id } });
      setNotice({ kind: 'ok', text: `Theme “${res.theme.name}” applied to every workspace.` });
    } catch (err) {
      setNotice({ kind: 'error', text: errorText(err) });
    }
  };

  // Template picks save immediately so the embedded designer needs no second
  // save button (the standalone panel still keeps its own Save defaults).
  const pickTemplate = async (id: number) => {
    setTemplateId(id);
    try {
      const saved = await api.patch<Company>('/api/pos/invoice-settings', { templateId: id });
      onCatalog({ ...catalog, company: { ...catalog.company, ...saved, invoice_template_id: id } });
      setNotice({ kind: 'ok', text: 'Document template saved for every new document.' });
    } catch (err) {
      setNotice({ kind: 'error', text: errorText(err) });
    }
  };

  const invoiceLogo =
    catalog.company.logo_url ||
    (catalog.company.logo_path ? `/images/${catalog.company.logo_path}` : '');

  return (
    <div>
      {notice && <div className={`banner ${notice.kind === 'ok' ? 'ok' : 'error'}`}>{notice.text}</div>}

      <div className="settings-design-tabs" role="tablist" aria-label="Document design">
        <button
          type="button"
          role="tab"
          aria-selected={designTab === 'invoice'}
          className={`settings-design-tab${designTab === 'invoice' ? ' is-active' : ''}`}
          onClick={() => setDesignTab('invoice')}
        >
          <span>Invoice</span>
          <small>A4 document</small>
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={designTab === 'receipt'}
          className={`settings-design-tab${designTab === 'receipt' ? ' is-active' : ''}`}
          onClick={() => setDesignTab('receipt')}
        >
          <span>Receipt</span>
          <small>Payment proof</small>
        </button>
      </div>

      {designTab === 'invoice' && (
        <>
          <div className="card" style={{ padding: 20, marginBottom: 18 }}>
            <div className="panel-head" style={{ padding: 0, border: 'none', marginBottom: 14 }}>
              <div>
                <div className="panel-title">Invoice logo &amp; information</div>
                <p className="muted small" style={{ margin: '4px 0 0' }}>
                  Used on invoices, quotations and credit notes. Legal company details live in Company &amp; branding.
                </p>
              </div>
              <button className="btn primary" type="button" disabled={busy} onClick={() => void save()}>
                {busy && <span className="spinner" aria-hidden />}
                {busy ? 'Saving…' : 'Save invoice design'}
              </button>
            </div>

            <LogoPicker
              label="Invoice logo"
              value={invoiceLogo}
              busy={logoBusy === 'invoice'}
              onPick={(file) => void uploadLogo('invoice', file)}
              hint="PNG, JPG or WebP · max 2 MB"
            />

            <div className="form-grid" style={{ marginTop: 16 }}>
              {!designOnly && (
                <>
                  <label className="field">
                    <span>Default currency</span>
                    <select className="select" value={currency} onChange={(e) => setCurrency(e.target.value)}>
                      {CURRENCIES.map((c) => (
                        <option key={c} value={c}>
                          {c}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="field">
                    <span>Default tax %</span>
                    <input className="input" type="number" step="0.01" value={taxPct} onChange={(e) => setTaxPct(e.target.value)} />
                  </label>
                </>
              )}
              <label className="field span-2">
                <span>Invoice tagline</span>
                <input
                  className="input"
                  value={tagline}
                  maxLength={120}
                  onChange={(e) => setTagline(e.target.value)}
                  placeholder="Connecting People. Powering Business."
                />
              </label>
              <label className="field span-2">
                <span>Terms &amp; conditions</span>
                <textarea spellCheck={true} className="textarea" rows={3} value={terms} onChange={(e) => setTerms(e.target.value)} />
              </label>
            </div>
          </div>

          <div className="card" style={{ padding: 20, marginBottom: 18 }}>
            <div className="panel-title" style={{ marginBottom: 4 }}>PDF templates</div>
            <p className="muted small" style={{ marginTop: 0, marginBottom: 14 }}>
              One A4 house design, 20 finishes. Every template keeps the same structure — gradient masthead,
              ruled item table and footer band — and only the palette, wordmark and density change.
            </p>
            <div className="settings-templates">
              <div className="template-grid">
                {catalog.templates.map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    className={`template-card ${templateId === t.id ? 'selected' : ''}`}
                    onClick={() => void pickTemplate(t.id)}
                    title={t.description}
                  >
                    <TemplateThumb template={t} />
                    <h4>{t.name}</h4>
                    <p>{t.description}</p>
                  </button>
                ))}
              </div>
              <aside className="settings-preview">
                <div className="settings-preview-head">
                  <div>
                    <div className="panel-title" style={{ marginBottom: 2 }}>
                      {selectedTemplate ? selectedTemplate.name : 'House template'}
                    </div>
                    <div className="muted small">A4 proof · updates with the template, logo and copy</div>
                  </div>
                  <span className="muted small">{selectedTemplate ? `#${selectedTemplate.id}` : ''}</span>
                </div>
                <div className="a4-preview-shell">
                  <DocumentSheet
                    doc={sampleDoc}
                    company={{
                      ...catalog.company,
                      tagline: tagline || catalog.company.tagline,
                      terms_text: terms || catalog.company.terms_text,
                    }}
                    template={selectedTemplate}
                  />
                </div>
                <div className="muted small" style={{ marginTop: 8 }}>
                  Save invoice design to keep this template and copy for every new document.
                </div>
              </aside>
            </div>
          </div>
        </>
      )}

      {designTab === 'receipt' && (
        <div className="settings-two-col">
          <div className="card" style={{ padding: 20 }}>
            <div className="panel-head" style={{ padding: 0, border: 'none', marginBottom: 14 }}>
              <div>
                <div className="panel-title">Receipt logo &amp; information</div>
                <p className="muted small" style={{ margin: '4px 0 0' }}>
                  Shown on every payment receipt, print proof and PDF.
                </p>
              </div>
              <button className="btn primary" type="button" disabled={busy} onClick={() => void saveReceipt()}>
                {busy && <span className="spinner" aria-hidden />}
                {busy ? 'Saving…' : 'Save receipt design'}
              </button>
            </div>

            <div className="receipt-template-grid" role="list" aria-label="Receipt templates">
              {RECEIPT_TEMPLATES.map((t) => {
                const active = Math.floor(Number(receipt.design) || 1) === t.id;
                return (
                  <button
                    key={t.id}
                    type="button"
                    role="listitem"
                    className={`receipt-template-chip${active ? ' is-active' : ''}`}
                    onClick={() => setReceipt({ ...receipt, design: t.id })}
                    title={t.blurb}
                  >
                    <span
                      className="receipt-template-swatch"
                      style={{ background: t.paper, borderColor: t.accent }}
                      aria-hidden
                    >
                      <i style={{ background: t.accent }} />
                      <i style={{ background: t.accent, opacity: 0.35 }} />
                    </span>
                    <span className="receipt-template-copy">
                      <strong>{t.name}</strong>
                      <small>{t.blurb}</small>
                    </span>
                  </button>
                );
              })}
            </div>

            <LogoPicker
              label="Receipt logo"
              value={receipt.logoUrl || ''}
              busy={logoBusy === 'receipt'}
              onPick={(file) => void uploadLogo('receipt', file)}
              onClear={() => void clearReceiptLogo()}
              clearLabel="Use company logo"
              hint="Defaults to the invoice logo when empty"
            />

            <div className="form-grid" style={{ marginTop: 16 }}>
              <label className="field span-2">
                <span>Receipt brand name</span>
                <input
                  className="input"
                  value={receipt.brandName || ''}
                  maxLength={160}
                  onChange={(e) => setReceipt({ ...receipt, brandName: e.target.value.slice(0, 160) })}
                  placeholder={catalog.company.name}
                />
              </label>
              <label className="field span-2">
                <span>Tagline</span>
                <input
                  className="input"
                  value={receipt.tagline || ''}
                  maxLength={240}
                  onChange={(e) => setReceipt({ ...receipt, tagline: e.target.value.slice(0, 240) })}
                  placeholder={catalog.company.tagline || 'Connecting People. Powering Business.'}
                />
              </label>
              <label className="field span-2">
                <span>Address</span>
                <textarea spellCheck={true}
                  className="textarea"
                  rows={2}
                  value={receipt.address || ''}
                  onChange={(e) => setReceipt({ ...receipt, address: e.target.value })}
                  placeholder={catalog.company.address || '14 Borrowdale Road, Harare'}
                />
              </label>
              <label className="field">
                <span>Phone</span>
                <input
                  className="input"
                  value={receipt.phone || ''}
                  onChange={(e) => setReceipt({ ...receipt, phone: e.target.value })}
                  placeholder={catalog.company.support_phone || '+263 77 000 0000'}
                />
              </label>
              <label className="field">
                <span>Email</span>
                <input
                  className="input"
                  type="email"
                  value={receipt.email || ''}
                  onChange={(e) => setReceipt({ ...receipt, email: e.target.value })}
                  placeholder={catalog.company.email || 'info@preyone.com'}
                />
              </label>
              <label className="field">
                <span>Website</span>
                <input
                  className="input"
                  value={receipt.website || ''}
                  onChange={(e) => setReceipt({ ...receipt, website: e.target.value })}
                  placeholder={catalog.company.website || 'www.preyone.com'}
                />
              </label>
              <label className="field">
                <span>Footer note</span>
                <input
                  className="input"
                  value={receipt.footerNote || ''}
                  onChange={(e) => setReceipt({ ...receipt, footerNote: e.target.value })}
                  placeholder={catalog.company.receipt_footer || 'Payment received with thanks.'}
                />
              </label>
              <label className="field span-2">
                <span>Thank-you message</span>
                <input
                  className="input"
                  value={receipt.thankYou || ''}
                  onChange={(e) => setReceipt({ ...receipt, thankYou: e.target.value })}
                  placeholder="Thank you for your business — preyone.com"
                />
              </label>
            </div>

            <div className="settings-toggle-row">
              <label>
                <input
                  type="checkbox"
                  checked={receipt.showLogo !== false}
                  onChange={(e) => setReceipt({ ...receipt, showLogo: e.target.checked })}
                />
                Show logo
              </label>
              <label>
                <input
                  type="checkbox"
                  checked={receipt.showAddress !== false}
                  onChange={(e) => setReceipt({ ...receipt, showAddress: e.target.checked })}
                />
                Show address
              </label>
              <label>
                <input
                  type="checkbox"
                  checked={receipt.showContact !== false}
                  onChange={(e) => setReceipt({ ...receipt, showContact: e.target.checked })}
                />
                Show contact details
              </label>
            </div>
          </div>

          <aside className="receipt-settings-preview">
            <div className="panel-title" style={{ marginBottom: 4 }}>Receipt preview</div>
            <p className="muted small" style={{ marginTop: 0, marginBottom: 12 }}>
              Live proof of payment · updates as you type.
            </p>
            <ReceiptSheet doc={sampleReceiptDoc} company={catalog.company} settings={receipt} />
            <div className="muted small" style={{ marginTop: 10 }}>
              The printed and PDF receipts use this exact design.
            </div>
          </aside>
        </div>
      )}

      <div className="card" style={{ padding: 20 }}>
        <div className="panel-title" style={{ marginBottom: 4 }}>Workspace theme</div>
        <p className="muted small" style={{ marginTop: 0, marginBottom: 14 }}>
          One choice, every Preyone surface: POS and invoicing update instantly.
        </p>
        <div className="theme-grid">
          {catalog.themes.map((t: ThemeTokens) => (
            <button
              key={t.id}
              type="button"
              className={`theme-chip ${themeId === t.id ? 'selected' : ''}`}
              onClick={() => void pickTheme(Number(t.id))}
            >
              <span className="theme-swatch">
                <i style={{ background: t.bg }} />
                <i style={{ background: t.primary }} />
                <i style={{ background: t.accent }} />
                <i style={{ background: t.secondary }} />
              </span>
              <span>{t.name}</span>
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}

/* ─────────────────────────────── app ───────────────────────────────── */

function ZarLedgerPage() {
  const [rows, setRows] = useState<LegacyCurrencyTotal[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    void api
      .get<LegacyCurrencyTotal[]>('/api/pos/legacy-totals')
      .then((data) => {
        if (alive) setRows(data);
      })
      .catch((err) => {
        if (alive) {
          setRows([]);
          setError(errorText(err));
        }
      });
    return () => {
      alive = false;
    };
  }, []);

  const zar = rows?.find((row) => row.currency === 'ZAR');
  const sales = Number(zar?.sales_total) || 0;
  const funds = Number(zar?.funds_total) || 0;
  const balance = Number(zar?.balance_total) || 0;

  return (
    <div className="glass-page zar-page">
      <div className="topbar">
        <div>
          <span className="page-eyebrow">Rand ledger · ZAR</span>
          <h1 className="page-title">Rand ledger</h1>
          <p className="page-sub">
            Historical ZAR totals imported from the ZIM client workbook. Kept separate from USD
            accounting so the two currencies never mix.
          </p>
        </div>
        <div className="topbar-actions">
          <span className="status-chip status-chip--zar">
            <span className="status-dot" aria-hidden />
            ZAR ledger
          </span>
        </div>
      </div>

      {error && <div className="banner error" role="alert">{error}</div>}

      {!rows ? (
        <div className="skeleton" style={{ height: 160 }} />
      ) : !zar ? (
        <div className="card panel">
          <div className="empty">No rand totals have been imported yet.</div>
        </div>
      ) : (
        <>
          <div className="stats zar-kpis">
            <div className="stat">
              <div className="stat-label">ZAR sales</div>
              <div className="stat-value">{money(sales, 'ZAR')}</div>
              <div className="stat-foot">historical rand sales total</div>
            </div>
            <div className="stat">
              <div className="stat-label">Funds received</div>
              <div className="stat-value">{money(funds, 'ZAR')}</div>
              <div className="stat-foot">historical rand funds recorded</div>
            </div>
            <div className="stat">
              <div className="stat-label">Balance</div>
              <div className={`stat-value ${balance > 0 ? 'warn' : ''}`}>{money(balance, 'ZAR')}</div>
              <div className="stat-foot">rand sales less funds received</div>
            </div>
          </div>

          <div className="card panel" style={{ marginTop: 18 }}>
            <div className="panel-head">
              <div className="panel-title">Source record</div>
            </div>
            <div className="drawer-list zar-source">
              <div className="drawer-item">
                <span>Imported from</span>
                <span>{zar.source || 'Preyone ZIM Clients Account Record'}</span>
              </div>
              <div className="drawer-item">
                <span>As of</span>
                <span>{zar.as_of ? dateLabel(zar.as_of) : '—'}</span>
              </div>
              <div className="drawer-item">
                <span>Currency</span>
                <span>ZAR</span>
              </div>
            </div>
            <p className="muted small zar-note" style={{ margin: '12px 0 0' }}>
              ZAR totals are recorded here as their own currency tab and are not added to the USD
              ledger/P&amp;L. USD invoices and payments remain in the Documents and Accounting tabs.
            </p>
          </div>
        </>
      )}
    </div>
  );
}

const AR_BUCKETS: Array<{ key: keyof ArAging['buckets']; label: string; tone?: string }> = [
  { key: 'current', label: 'Current' },
  { key: 'd1_30', label: '1–30 days', tone: 'warn' },
  { key: 'd31_60', label: '31–60 days', tone: 'warn' },
  { key: 'd61_90', label: '61–90 days', tone: 'danger' },
  { key: 'd90plus', label: '90+ days', tone: 'danger' },
];

/** The invoice SPA is served by the Express fallback, so `/settings` is a real URL. */
function viewFromPath(pathname: string): View {
  const clean = pathname.replace(/\/+$/, '').toLowerCase();
  if (clean.endsWith('/dashboard')) return 'dashboard';
  if (clean.endsWith('/documents')) return 'documents';
  if (clean.endsWith('/settings')) return 'settings';
  if (clean.endsWith('/aging')) return 'aging';
  if (clean.endsWith('/accounting') || clean.endsWith('/financing')) return 'accounting';
  if (clean.endsWith('/zar') || clean.endsWith('/rand')) return 'zar';
  // Opening the workspace (including the bare root served after sign-in) lands
  // on the Dashboard. The documents register is reached explicitly at
  // /documents or by choosing it in the sidebar.
  return 'dashboard';
}

function pathForView(view: View): string {
  if (view === 'dashboard') return '/dashboard';
  if (view === 'documents') return '/documents';
  if (view === 'settings') return '/settings';
  if (view === 'aging') return '/aging';
  if (view === 'accounting') return '/accounting';
  if (view === 'zar') return '/zar';
  return '/dashboard';
}

/** Register filter state, mirrored into the URL (`/documents?type=…&q=…`). */
interface RegisterFilters {
  type: string;
  status: string;
  channel: 'all' | 'till' | 'office' | 'online';
  q: string;
}

const REGISTER_STATUSES = ['all', 'draft', 'sent', 'unpaid', 'partial', 'paid', 'void'];
const REGISTER_CHANNELS: RegisterFilters['channel'][] = ['all', 'till', 'office', 'online'];

function filtersFromSearch(search: string): RegisterFilters {
  const params = new URLSearchParams(search);
  const status = params.get('status') || 'all';
  const channel = params.get('channel') || 'all';
  return {
    type: params.get('type') || 'all',
    status: REGISTER_STATUSES.includes(status) ? status : 'all',
    channel: REGISTER_CHANNELS.includes(channel as RegisterFilters['channel'])
      ? (channel as RegisterFilters['channel'])
      : 'all',
    q: params.get('q') || '',
  };
}

function filtersToSearch(filters: RegisterFilters): string {
  const params = new URLSearchParams();
  if (filters.type !== 'all') params.set('type', filters.type);
  if (filters.status !== 'all') params.set('status', filters.status);
  if (filters.channel !== 'all') params.set('channel', filters.channel);
  if (filters.q.trim()) params.set('q', filters.q.trim());
  return params.toString();
}

const SAVED_VIEWS_KEY = 'invoice_saved_views';

interface SavedView extends RegisterFilters {
  name: string;
}

function loadSavedViews(): SavedView[] {
  try {
    const raw = JSON.parse(localStorage.getItem(SAVED_VIEWS_KEY) || '[]') as unknown;
    if (!Array.isArray(raw)) return [];
    return raw.filter(
      (v): v is SavedView =>
        typeof v === 'object' &&
        v !== null &&
        typeof (v as SavedView).name === 'string' &&
        (v as SavedView).name.trim() !== ''
    );
  } catch {
    return [];
  }
}

function persistSavedViews(views: SavedView[]): void {
  try {
    localStorage.setItem(SAVED_VIEWS_KEY, JSON.stringify(views));
  } catch {
    /* private mode: views live for this tab only */
  }
}

export default function App() {
  const [catalog, setCatalog] = useState<Catalog | null>(null);
  const [loading, setLoading] = useState(true);
  const [authError, setAuthError] = useState(false);
  const [planBlocked, setPlanBlocked] = useState<string | null>(null);
  const [planStatus, setPlanStatus] = useState<{ status: string | null; expiresAt: string | null }>({
    status: null,
    expiresAt: null,
  });
  const [upgradeOpen, setUpgradeOpen] = useState(false);
  const [locked, setLocked] = useState(false);
  const [authNotice, setAuthNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [view, setView] = useState<View>(() => viewFromPath(window.location.pathname));
  // Deliberately not `/reset-password`: the WiFi portal owns that global route.
  const resetPath = typeof window !== 'undefined' && window.location.pathname === '/recover-password';
  const resetToken = useMemo(
    () => (resetPath ? new URLSearchParams(window.location.search).get('token') : null),
    [resetPath]
  );
  const [docs, setDocs] = useState<PosDocument[]>([]);
  const [docsLoading, setDocsLoading] = useState(false);
  const [docsHasMore, setDocsHasMore] = useState(false);
  const [docsLoadingMore, setDocsLoadingMore] = useState(false);
  const [debouncedQuery, setDebouncedQuery] = useState('');
  const [aging, setAging] = useState<ArAging | null>(null);
  const initialFilters = useMemo(() => filtersFromSearch(window.location.search), []);
  const [typeFilter, setTypeFilter] = useState(initialFilters.type);
  const [statusFilter, setStatusFilter] = useState(initialFilters.status);
  const [channelFilter, setChannelFilter] = useState<RegisterFilters['channel']>(initialFilters.channel);
  const [query, setQuery] = useState(initialFilters.q);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [savedViews, setSavedViews] = useState<SavedView[]>(() => loadSavedViews());
  const [saveViewConfirm, setSaveViewConfirm] = useState<ConfirmOptions | null>(null);
  const [savedNotice, setSavedNotice] = useState<string | null>(null);
  const [composerOpen, setComposerOpen] = useState(false);
  const [composerType, setComposerType] = useState<string | undefined>(undefined);
  const [openDocId, setOpenDocId] = useState<string | null>(null);
  const [openDocAction, setOpenDocAction] = useState<DocumentAction | null>(null);

  const openComposer = useCallback((type?: string) => {
    setComposerType(type);
    setComposerOpen(true);
  }, []);

  const openDocument = useCallback((id: string, action?: DocumentAction) => {
    setOpenDocId(id);
    setOpenDocAction(action ?? null);
  }, []);

  const navigate = useCallback((next: View) => {
    setView(next);
    const path = pathForView(next);
    if (window.location.pathname !== path) {
      window.history.pushState({}, '', path);
    }
  }, []);

  useEffect(() => {
    const onPop = () => {
      setView(viewFromPath(window.location.pathname));
      const filters = filtersFromSearch(window.location.search);
      setTypeFilter(filters.type);
      setStatusFilter(filters.status);
      setChannelFilter(filters.channel);
      setQuery(filters.q);
    };
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);

  // Ctrl/Cmd+K opens the command palette from anywhere in the workspace.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        setPaletteOpen((open) => !open);
      }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, []);


  const types = catalog?.documentTypes.length ? catalog.documentTypes : FALLBACK_TYPES;
  const templates = catalog?.templates ?? [];
  const planLapsed =
    planStatus.status === 'suspended' ||
    planStatus.status === 'expired' ||
    (Boolean(planStatus.expiresAt) && new Date(planStatus.expiresAt as string).getTime() <= Date.now());

  const boot = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const me = await api.get<{
        subscribed_modules?: string[];
        plan_name?: string | null;
        subscription_status?: string | null;
        subscription_expires_at?: string | null;
      }>('/api/admin/auth/me');
      const status = me.subscription_status ?? null;
      const expiresAt = me.subscription_expires_at ?? null;
      const lapsed =
        status === 'suspended' ||
        status === 'expired' ||
        (Boolean(expiresAt) && new Date(expiresAt as string).getTime() <= Date.now());
      setPlanStatus({ status, expiresAt });
      // One root attribute drives every A4 sheet (including PDF/print clones):
      // finished invoices carry the plan notice until the tenant renews.
      document.documentElement.dataset.preyonePlan = lapsed ? 'blocked' : '';
      if (!(me.subscribed_modules ?? []).includes('invoice')) {
        setPlanBlocked(me.plan_name || 'your plan');
        setLoading(false);
        return;
      }
      setPlanBlocked(null);
      // The catalog is the workspace itself; the palette is cosmetic. A theme
      // 500 (or a slow theme read) must never keep a signed-in user out of the
      // ledger — that is what turned a reserved-word bug into "Failed to fetch".
      const cat = await api.get<Catalog>('/api/pos/catalog');
      setCatalog(cat);
      try {
        const theme = await api.get<ThemeResponse>('/api/pos/theme');
        applyCssVars(theme.css);
      } catch {
        /* keep the stylesheet's house palette */
      }
      setAuthError(false);
      setLocked(false);
      setAuthNotice(null);
    } catch (err) {
      if (err instanceof ApiError) {
        if (err.status === 423) {
          // State A: the shared session is inactivity-locked. The password
          // unlock screen keeps the 2FA-free session (no new email code).
          setLocked(true);
          return;
        }
        if (err.status === 401 || err.status === 403) {
          // A bearer that no longer works must not shadow the next sign-in.
          // A first-time visitor also lands here with a plain 401; never show
          // the word "Unauthorized" as if it were a helpful message.
          clearToken();
          setAuthNotice(null);
          setAuthError(true);
          return;
        }
      }
      setError(errorText(err));
    } finally {
      setLoading(false);
    }
  }, []);

  // Debounce the search box so every keystroke does not fire a request.
  useEffect(() => {
    const timer = window.setTimeout(() => setDebouncedQuery(query.trim()), 300);
    return () => window.clearTimeout(timer);
  }, [query]);

  // Mirror the register filters into the URL (replaceState, so typing does
  // not spam history). Shared links and refresh restore the exact view.
  useEffect(() => {
    if (view !== 'documents') return;
    const qs = filtersToSearch({
      type: typeFilter,
      status: statusFilter,
      channel: channelFilter,
      q: debouncedQuery,
    });
    const next = `/documents${qs ? `?${qs}` : ''}`;
    if (`${window.location.pathname}${window.location.search}` !== next) {
      window.history.replaceState({}, '', next);
    }
  }, [view, typeFilter, statusFilter, channelFilter, debouncedQuery]);

  const DOCS_PAGE_SIZE = 200;

  const loadDocs = useCallback(async () => {
    setDocsLoading(true);
    try {
      const params = new URLSearchParams();
      if (typeFilter !== 'all') params.set('type', typeFilter);
      if (statusFilter !== 'all') params.set('status', statusFilter);
      if (channelFilter !== 'all') params.set('channel', channelFilter);
      if (debouncedQuery) params.set('q', debouncedQuery);
      params.set('limit', String(DOCS_PAGE_SIZE));
      const rows = await api.get<PosDocument[]>(`/api/pos/documents?${params.toString()}`);
      setDocs(rows);
      setDocsHasMore(rows.length === DOCS_PAGE_SIZE);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setDocsLoading(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [channelFilter, debouncedQuery, statusFilter, typeFilter]);

  const loadMoreDocs = useCallback(async () => {
    if (docsLoadingMore || !docsHasMore) return;
    const last = docs[docs.length - 1];
    if (!last?.created_at || !last?.id) return;
    setDocsLoadingMore(true);
    try {
      const params = new URLSearchParams();
      if (typeFilter !== 'all') params.set('type', typeFilter);
      if (statusFilter !== 'all') params.set('status', statusFilter);
      if (channelFilter !== 'all') params.set('channel', channelFilter);
      if (debouncedQuery) params.set('q', debouncedQuery);
      params.set('limit', String(DOCS_PAGE_SIZE));
      params.set('before', last.created_at);
      params.set('beforeId', last.id);
      const rows = await api.get<PosDocument[]>(`/api/pos/documents?${params.toString()}`);
      setDocs((prev) => {
        const seen = new Set(prev.map((d) => d.id));
        return [...prev, ...rows.filter((d) => !seen.has(d.id))];
      });
      setDocsHasMore(rows.length === DOCS_PAGE_SIZE);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setDocsLoadingMore(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [channelFilter, debouncedQuery, docs, docsHasMore, docsLoadingMore, statusFilter, typeFilter]);

  const loadAging = useCallback(async () => {
    try {
      setAging(await api.get<ArAging>('/api/pos/reports/ar-aging'));
    } catch (err) {
      setError(errorText(err));
    }
  }, []);

  useEffect(() => {
    // A reset link is public and must not attempt /me first: it would bounce
    // the user into the login flow before they can set the new password.
    if (!resetPath) void boot();
  }, [boot, resetPath]);

  // Any 401/423 raised by a nested call (documents, payments, theme edits) is
  // promoted to a first-class auth state instead of a red banner over stale
  // data — the workspace can never look "signed in" while the API refuses it.
  useEffect(() => {
    const onSession = (event: Event) => {
      const state = (event as CustomEvent<SessionSignal>).detail;
      if (state === 'locked') {
        setLocked(true);
        setAuthError(false);
        return;
      }
      clearToken();
      setCatalog(null);
      setLocked(false);
      setAuthNotice('Your session ended. Sign in to pick up where you left off.');
      setAuthError(true);
    };
    window.addEventListener(SESSION_EVENT, onSession);
    return () => window.removeEventListener(SESSION_EVENT, onSession);
  }, []);

  useEffect(() => {
    if (!catalog) return;
    // Begin sliding the admin session on real interaction. Without this the
    // invoice SPA was locked after 15 minutes even while the user was working.
    installSessionHeartbeat();
    void loadDocs();
  }, [catalog, loadDocs]);

  useEffect(() => {
    if (!catalog) return;
    void loadAging();
  }, [catalog, loadAging]);

  const refreshAll = useCallback(async () => {
    await Promise.all([loadDocs(), loadAging()]);
  }, [loadDocs, loadAging]);

  const totals = useMemo(() => {
    const outstanding = docs.reduce((sum, d) => sum + Math.max(0, Number(d.total) - Number(d.amount_paid)), 0);
    const paid = docs.reduce((sum, d) => sum + Number(d.amount_paid), 0);
    const billed = paid + outstanding;
    return { outstanding, paid, count: docs.length, collectionRate: billed > 0 ? Math.round((paid / billed) * 100) : 0 };
  }, [docs]);

  const filtersActive =
    query.trim() !== '' || typeFilter !== 'all' || statusFilter !== 'all' || channelFilter !== 'all';
  const clearFilters = () => {
    setQuery('');
    setTypeFilter('all');
    setStatusFilter('all');
    setChannelFilter('all');
  };

  const applySavedView = (view: SavedView) => {
    setTypeFilter(view.type || 'all');
    setStatusFilter(view.status || 'all');
    setChannelFilter(view.channel || 'all');
    setQuery(view.q || '');
    setSavedNotice(`View “${view.name}” applied`);
  };

  const deleteSavedView = (name: string) => {
    const next = savedViews.filter((v) => v.name !== name);
    setSavedViews(next);
    persistSavedViews(next);
    setSavedNotice(`Saved view “${name}” deleted`);
  };

  const askSaveView = () => {
    setSaveViewConfirm({
      title: 'Save this view?',
      message: 'Name the current filter combination so you can return to it in one click.',
      confirmLabel: 'Save view',
      input: { label: 'View name', placeholder: 'e.g. Overdue invoices', required: true },
      onConfirm: (name) => {
        const trimmed = name.trim();
        if (!trimmed) return;
        const filters: RegisterFilters = {
          type: typeFilter,
          status: statusFilter,
          channel: channelFilter,
          q: debouncedQuery,
        };
        const next = [
          ...savedViews.filter((v) => v.name.toLowerCase() !== trimmed.toLowerCase()),
          { name: trimmed, ...filters },
        ];
        setSavedViews(next);
        persistSavedViews(next);
        setSavedNotice(`Saved view “${trimmed}”`);
      },
    });
  };

  const commandItems: CommandItem[] = [
    { id: 'new-invoice', group: 'Create', label: 'New invoice', hint: 'Document', action: () => openComposer('invoice') },
    { id: 'new-quote', group: 'Create', label: 'New quote', hint: 'Document', action: () => openComposer('quote') },
    { id: 'new-receipt', group: 'Create', label: 'Record receipt', hint: 'Document', action: () => openComposer('receipt') },
    { id: 'save-view', group: 'Create', label: 'Save current register view', hint: 'Documents', action: askSaveView },
    { id: 'go-dashboard', group: 'Go to', label: 'Dashboard', action: () => navigate('dashboard') },
    { id: 'go-documents', group: 'Go to', label: 'All documents', action: () => navigate('documents') },
    { id: 'go-outstanding', group: 'Go to', label: 'Outstanding documents', action: () => { navigate('documents'); setStatusFilter('unpaid'); } },
    { id: 'go-aging', group: 'Go to', label: 'AR aging', action: () => navigate('aging') },
    { id: 'go-accounting', group: 'Go to', label: 'Accounting & Financing', action: () => navigate('accounting') },
    { id: 'go-zar', group: 'Go to', label: 'Rand ledger (ZAR)', action: () => navigate('zar') },
    { id: 'go-settings', group: 'Go to', label: 'Settings & Branding', action: () => navigate('settings') },
    {
      id: 'open-pos',
      group: 'Go to',
      label: 'Open POS till',
      hint: 'pos.preyone.com',
      action: () => window.open('https://pos.preyone.com', '_blank', 'noopener,noreferrer'),
    },
    ...docs.slice(0, 8).map((d) => ({
      id: `doc-${d.id}`,
      group: 'Recent documents',
      label: `${d.doc_number} · ${d.customer_name || 'Walk-in'}`,
      hint: typeLabel(types, d.doc_type),
      action: () => openDocument(d.id),
    })),
  ];

  const documentsHeadline =
    statusFilter === 'unpaid' ? 'Outstanding' : statusFilter === 'paid' ? 'Paid ledger' : 'Documents';
  const documentsEyebrow =
    statusFilter === 'unpaid'
      ? 'Receivables · outstanding'
      : statusFilter === 'paid'
        ? 'Receivables · paid ledger'
        : 'Workspace ledger';
  const documentsSub =
    statusFilter === 'unpaid'
      ? 'Open balances, filtered to documents still awaiting collection.'
      : statusFilter === 'paid'
        ? 'Settled documents and the payments behind them.'
        : 'Every quote, invoice, credit note and receipt for this company.';

  if (resetPath) {
    return resetToken ? (
      <ResetPasswordPanel
        token={resetToken}
        onDone={() => {
          window.location.assign('/');
        }}
      />
    ) : (
      <LoginPanel
        initialNotice="That reset link is missing or has expired. Request a new one below."
        onSignedIn={() => {
          window.location.assign('/');
        }}
      />
    );
  }

  if (locked) {
    return (
      <UnlockPanel
        onUnlocked={() => {
          setLocked(false);
          void boot();
        }}
        onSignIn={(message) => {
          clearToken();
          setLocked(false);
          setAuthNotice(message ?? null);
          setAuthError(true);
        }}
      />
    );
  }

  if (authError) {
    return (
      <LoginPanel
        initialNotice={authNotice}
        onSignedIn={() => {
          setAuthNotice(null);
          // A fresh sign-in always opens on the Dashboard, never the document
          // register, regardless of which URL the login screen was reached on.
          navigate('dashboard');
          void boot();
        }}
      />
    );
  }

  if (planBlocked) {
    return (
      <div className="app-shell" style={{ display: 'block', padding: 32 }}>
        <h1>Invoice is not on your plan</h1>
        <p>{planBlocked} does not include Invoice. Upgrade to PreBiz or higher to create invoices and quotations.</p>
        <UpgradeModal onClose={() => undefined} onUpgraded={() => { setPlanBlocked(null); void boot(); }} />
      </div>
    );
  }

  // Never paint the authenticated shell before we know a session exists.
  // Without this, a refresh briefly flashes the workspace (or its skeleton)
  // before the 401 redirect swaps in the sign-in panel.
  if (!getToken()) {
    return (
      <LoginPanel
        initialNotice={authNotice}
        onSignedIn={() => {
          setAuthNotice(null);
          // A fresh sign-in always opens on the Dashboard, never the document
          // register, regardless of which URL the login screen was reached on.
          navigate('dashboard');
          void boot();
        }}
      />
    );
  }

  if (loading) {
    return (
      <div className="app-shell">
        <Sidebar
          company={null}
          view="dashboard"
          typeFilter="all"
          statusFilter="all"
          types={FALLBACK_TYPES}
        />
        <main className="main">
          <div className="skeleton" style={{ width: 220, height: 28, marginBottom: 18 }} />
          <div className="stats">
            {[0, 1, 2, 3].map((i) => (
              <div className="stat" key={i}>
                <div className="skeleton" style={{ width: '55%' }} />
                <div className="skeleton" style={{ width: '75%', height: 24, marginTop: 12 }} />
              </div>
            ))}
          </div>
        </main>
      </div>
    );
  }

  // A boot that never received its catalog must not fall through to an empty
  // ledger under a red banner. One calm, retryable screen is the entire UX.
  if (!catalog) {
    return (
      <AuthFrame
        kicker="Connection interrupted"
        title="We couldn’t load your ledger"
        subtitle="The workspace is safe. Reconnect and we’ll pick up exactly where you left off."
      >
        <div className="auth-form">
          <div className="banner error">{error ?? NETWORK_ERROR}</div>
          <button className="btn primary" type="button" onClick={() => void boot()} disabled={loading}>
            {loading ? <span className="spinner" aria-hidden /> : null}
            {loading ? 'Reconnecting…' : 'Try again'}
          </button>
        </div>
      </AuthFrame>
    );
  }

  return (
    <div className="app-shell">
      <Sidebar
        company={catalog.company}
        view={view}
        typeFilter={typeFilter}
        statusFilter={statusFilter}
        channelFilter={channelFilter}
        types={types}
        onView={navigate}
        onAllDocuments={() => {
          navigate('documents');
          setTypeFilter('all');
          setStatusFilter('all');
          setChannelFilter('all');
        }}
        onType={(type) => {
          navigate('documents');
          setTypeFilter((prev) => (prev === type ? 'all' : type));
          setChannelFilter('all');
        }}
        onStatus={(status) => {
          navigate('documents');
          setStatusFilter((prev) => (prev === status ? 'all' : status));
          setChannelFilter('all');
        }}
        onPosReceipts={() => {
          navigate('documents');
          setTypeFilter('all');
          setStatusFilter('all');
          setChannelFilter('till');
        }}
        onNewDocument={() => openComposer()}
      />

      <main className="main glass-shell">
        {planLapsed && (
          <div className="plan-alert" role="alert">
            <span className="plan-alert-icon" aria-hidden>!</span>
            <div className="plan-alert-copy">
              <strong>Your Preyone plan has expired or been suspended.</strong>
              <span>
                New invoices are blocked and every finished document carries an
                “Unlimited Plan reached” notice until you renew.
              </span>
            </div>
            <button className="btn primary" type="button" onClick={() => setUpgradeOpen(true)}>
              Pay &amp; upgrade now
            </button>
          </div>
        )}
        {view !== 'settings' && view !== 'accounting' && view !== 'zar' && view !== 'dashboard' && (
        <div className="topbar">
          <div>
            <span className="page-eyebrow">
              {view === 'documents' ? documentsEyebrow : 'Receivables · aging'}
            </span>
            <h1 className="page-title">
              {view === 'documents' ? documentsHeadline : 'Accounts receivable'}
            </h1>
            <p className="page-sub">
              {view === 'documents'
                ? documentsSub
                : 'Outstanding balances by days overdue, recalculated from due dates.'}
            </p>
          </div>
          <div className="topbar-actions">
            <span className="status-chip" title="Preyone Payment USD checkout is available on this workspace">
              <span className="status-dot" aria-hidden />
              {catalog?.company.currency || 'USD'} ledger
            </span>
            <button
              className="btn ghost"
              type="button"
              onClick={() => setPaletteOpen(true)}
              title="Open the command palette (Ctrl+K)"
            >
              Commands · Ctrl K
            </button>
            <button className="btn ghost" type="button" onClick={refreshAll} disabled={docsLoading}>
              {docsLoading ? <span className="spinner" aria-hidden /> : <span className="btn-glyph" aria-hidden><Icon name="refresh" /></span>}
              {docsLoading ? 'Syncing…' : 'Refresh'}
            </button>
            <button className="btn primary" type="button" onClick={() => openComposer()}>
              <span className="btn-plus" aria-hidden>+</span>
              New document
            </button>
          </div>
        </div>
        )}

        {error && view !== 'accounting' && view !== 'zar' && view !== 'dashboard' && (
          <div className="banner error">{error}</div>
        )}

        {view !== 'settings' && view !== 'accounting' && view !== 'zar' && view !== 'dashboard' && view !== 'aging' && (
          <div className="stats">
            <div className="stat">
              <div className="stat-label">Documents</div>
              <div className="stat-value">{totals.count}</div>
              <div className="stat-foot">in the current view</div>
            </div>
            <div className="stat">
              <div className="stat-label">Outstanding</div>
              <div className={`stat-value ${totals.outstanding > 0 ? 'warn' : ''}`}>{money(totals.outstanding, catalog?.company.currency)}</div>
              <div className="stat-foot">unpaid balance</div>
            </div>
            <div className="stat">
              <div className="stat-label">Collected</div>
              <div className="stat-value">{money(totals.paid, catalog?.company.currency)}</div>
              <div className="stat-meter" aria-hidden>
                <i style={{ width: `${totals.collectionRate}%` }} />
              </div>
              <div className="stat-foot">
                {totals.collectionRate}% of billed · payments applied
              </div>
            </div>
            <div className="stat">
              <div className="stat-label">AR over 60 days</div>
              <div className={`stat-value ${aging && aging.buckets.d61_90 + aging.buckets.d90plus > 0 ? 'danger' : ''}`}>
                {money((aging?.buckets.d61_90 ?? 0) + (aging?.buckets.d90plus ?? 0), catalog?.company.currency)}
              </div>
              <div className="stat-foot">needs follow-up</div>
            </div>
          </div>
        )}

        {view === 'dashboard' && (
          <DashboardPage
            company={catalog.company}
            onNewDocument={openComposer}
            onOpenDocument={openDocument}
            onView={navigate}
          />
        )}
        {view === 'accounting' && <AccountingPage />}
        {view === 'zar' && <ZarLedgerPage />}

        {view === 'documents' && (
          <div className="card panel">
            <div className="panel-head">
              <div className="panel-title">
                {channelFilter === 'till'
                  ? 'POS receipts'
                  : typeFilter !== 'all'
                    ? typeLabel(types, typeFilter)
                    : statusFilter === 'unpaid'
                      ? 'Outstanding documents'
                      : statusFilter === 'paid'
                        ? 'Paid documents'
                        : 'All documents'}
              </div>
              <div className="panel-tools">
                <span style={{ position: 'relative', flex: '1 1 200px', minWidth: 0 }}>
                  <input
                    className="input"
                    type="search"
                    aria-label="Search documents by number, document ID or customer"
                    placeholder="Search number, document ID or customer…"
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    style={query ? { paddingRight: 44, width: '100%' } : { width: '100%' }}
                  />
                  {query && (
                    <button
                      type="button"
                      className="search-clear-btn"
                      aria-label="Clear search"
                      onClick={() => setQuery('')}
                    >
                      <Icon name="close" />
                    </button>
                  )}
                </span>
                <select
                  className="select"
                  aria-label="Filter by status"
                  value={statusFilter}
                  onChange={(e) => setStatusFilter(e.target.value)}
                >
                  {['all', 'draft', 'sent', 'unpaid', 'partial', 'paid', 'void'].map((s) => (
                    <option key={s} value={s}>
                      {s === 'all' ? 'Any status' : s}
                    </option>
                  ))}
                </select>
                <select
                  className="select"
                  aria-label="Filter by document type"
                  value={typeFilter}
                  onChange={(e) => setTypeFilter(e.target.value)}
                >
                  <option value="all">All types</option>
                  {types.map((t) => (
                    <option key={t.type} value={t.type}>
                      {t.label}
                    </option>
                  ))}
                </select>
                <select
                  className="select"
                  aria-label="Filter by source"
                  value={channelFilter}
                  onChange={(e) => setChannelFilter(e.target.value as 'all' | 'till' | 'office' | 'online')}
                >
                  <option value="all">All sources</option>
                  <option value="till">POS receipts</option>
                  <option value="office">Office documents</option>
                  <option value="online">Online</option>
                </select>
              </div>
            </div>

            <div className="saved-views-row">
              <span className="saved-views-label">Views</span>
              {savedViews.map((saved) => (
                <span className="saved-view-chip" key={saved.name}>
                  <button type="button" onClick={() => applySavedView(saved)}>
                    {saved.name}
                  </button>
                  <button
                    type="button"
                    className="saved-view-delete"
                    aria-label={`Delete saved view ${saved.name}`}
                    onClick={() => deleteSavedView(saved.name)}
                  >
                    <Icon name="close" />
                  </button>
                </span>
              ))}
              <button type="button" className="btn ghost" onClick={askSaveView}>
                Save current view
              </button>
              {savedNotice && (
                <span className="muted small" role="status">
                  {savedNotice}
                </span>
              )}
            </div>

            {docsLoading && docs.length === 0 ? (
              <div className="doc-skeletons" role="status" aria-label="Loading documents">
                {Array.from({ length: 6 }, (_, i) => (
                  <div className="doc-skeleton-row" key={i} aria-hidden>
                    {Array.from({ length: 8 }, (_, j) => (
                      <div className="skeleton" key={j} />
                    ))}
                  </div>
                ))}
              </div>
            ) : docs.length === 0 ? (
              filtersActive ? (
                <div className="empty">
                  No documents match{' '}
                  {query.trim() ? <>“{query.trim()}”</> : 'the current filters'}.{' '}
                  <button className="btn" type="button" onClick={clearFilters}>
                    Clear filters
                  </button>
                </div>
              ) : (
                <div className="empty">
                  No documents yet. <button className="btn" type="button" onClick={() => openComposer()}>Create the first one</button>
                </div>
              )
            ) : (
              <div className="table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th>Number</th>
                      <th>Type</th>
                      <th>Customer</th>
                      <th>Issued</th>
                      <th>Due</th>
                      <th className="num">Total</th>
                      <th className="num">Balance</th>
                      <th>Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {docs.map((d) => (
                      <tr
                        key={d.id}
                        tabIndex={0}
                        role="button"
                        aria-label={`Open ${d.doc_number}`}
                        onClick={() => openDocument(d.id)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' || e.key === ' ') {
                            e.preventDefault();
                            openDocument(d.id);
                          }
                        }}
                      >
                        <td className="mono">{d.doc_number}</td>
                        <td>
                          <div style={{ display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' }}>
                            <span>{typeLabel(types, d.doc_type)}</span>
                            <ChannelBadge channel={d.channel} docType={d.doc_type} />
                          </div>
                        </td>
                        <td>{d.customer_name || 'Walk-in'}</td>
                        <td>{dateLabel(d.issue_date)}</td>
                        <td>{dateLabel(d.due_date)}</td>
                        <td className="num mono">{money(d.total, d.currency || 'USD')}</td>
                        <td className="num mono">{money(Number(d.total) - Number(d.amount_paid), d.currency || 'USD')}</td>
                        <td><StatusBadge status={d.status} /></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            {docs.length > 0 && (
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 12,
                  flexWrap: 'wrap',
                  padding: '14px 18px',
                }}
              >
                <span className="muted small" role="status">
                  Showing {docs.length} document{docs.length === 1 ? '' : 's'}
                  {docsHasMore ? ' — older documents are one click away' : ''}
                </span>
                {docsHasMore && (
                  <button
                    className="btn ghost"
                    type="button"
                    onClick={() => void loadMoreDocs()}
                    disabled={docsLoadingMore || docsLoading}
                  >
                    {docsLoadingMore ? 'Loading older documents…' : 'Load older documents'}
                  </button>
                )}
              </div>
            )}
          </div>
        )}

        {view === 'aging' && (
          <>
            <div className="stats">
              {AR_BUCKETS.map((bucket) => (
                <div className="stat" key={bucket.key}>
                  <div className="stat-label">{bucket.label}</div>
                  <div className={`stat-value ${bucket.tone ?? ''}`}>{money(aging?.buckets[bucket.key] ?? 0, catalog?.company.currency)}</div>
                  <div className="stat-foot">{bucket.key === 'current' ? 'not yet due' : 'overdue'}</div>
                </div>
              ))}
            </div>
            <div className="card panel">
              <div className="panel-head">
                <div className="panel-title">Outstanding invoices</div>
                <div className="panel-tools">
                  <span className="muted small">Total {money(aging?.total ?? 0, catalog?.company.currency)}</span>
                </div>
              </div>
              {!aging || aging.detail.length === 0 ? (
                <div className="empty">Nothing outstanding — every invoice is settled.</div>
              ) : (
                <div className="table-wrap">
                  <table>
                    <thead>
                      <tr>
                        <th>Invoice</th>
                        <th>Customer</th>
                        <th>Due</th>
                        <th className="num">Days overdue</th>
                        <th className="num">Balance</th>
                        <th>Bucket</th>
                      </tr>
                    </thead>
                    <tbody>
                      {aging.detail.map((d) => (
                        <tr
                          key={d.id}
                          tabIndex={0}
                          role="button"
                          aria-label={`Open ${d.doc_number}`}
                          onClick={() => openDocument(d.id)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter' || e.key === ' ') {
                              e.preventDefault();
                              openDocument(d.id);
                            }
                          }}
                        >
                          <td className="mono">{d.doc_number}</td>
                          <td>{d.customer_name || 'Walk-in'}</td>
                          <td>{dateLabel(d.due_date || d.issue_date)}</td>
                          <td className="num">{d.daysOverdue}</td>
                          <td className="num mono">{money(d.balance, d.currency || 'USD')}</td>
                          <td>
                            {(() => {
                              const bucket = AR_BUCKETS.find((b) => b.key === d.bucket);
                              const tone =
                                bucket?.tone === 'danger'
                                  ? 'danger'
                                  : bucket?.tone === 'warn'
                                    ? 'warn'
                                    : 'current';
                              return (
                                <span className={`bucket-pill bucket-pill--${tone}`}>
                                  {bucket?.label ?? d.bucket}
                                </span>
                              );
                            })()}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </>
        )}

        {view === 'settings' && catalog && (
          <SettingsPage
            catalog={catalog}
            onCatalog={setCatalog}
            documentDesign={<SettingsPanel catalog={catalog} onCatalog={setCatalog} designOnly />}
          />
        )}
      </main>

      {catalog && (
        <CommandPalette
          open={paletteOpen}
          onClose={() => setPaletteOpen(false)}
          items={commandItems}
        />
      )}

      {saveViewConfirm && (
        <ConfirmDialog options={saveViewConfirm} onClose={() => setSaveViewConfirm(null)} />
      )}

      {upgradeOpen && (
        <UpgradeModal
          onClose={() => setUpgradeOpen(false)}
          onUpgraded={() => {
            setUpgradeOpen(false);
            void boot();
          }}
        />
      )}

      {composerOpen && catalog && (
        <Composer
          catalog={catalog}
          initialType={composerType}
          onClose={() => {
            setComposerOpen(false);
            setComposerType(undefined);
          }}
          onOpenSettings={() => {
            setComposerOpen(false);
            setComposerType(undefined);
            navigate('settings');
          }}
          onCreated={(id) => {
            setComposerOpen(false);
            setComposerType(undefined);
            // A newly issued document must be visible when the drawer closes,
            // even if the list was filtering to a different type or status.
            setTypeFilter('all');
            setStatusFilter('all');
            setQuery('');
            refreshAll();
            openDocument(id);
          }}
        />
      )}

      {openDocId && catalog && (
        <DocumentDrawer
          id={openDocId}
          templates={templates}
          types={types}
          company={catalog.company}
          action={openDocAction}
          onActionDone={() => setOpenDocAction(null)}
          onOpenDocument={openDocument}
          onClose={() => {
            setOpenDocId(null);
            setOpenDocAction(null);
          }}
          onChanged={refreshAll}
        />
      )}
      <WhatsAppFab />
    </div>
  );
}
