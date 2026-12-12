import { useEffect, useState } from 'react';
import { Icon } from './icons';
import './styles.css';
import './landing.css';

/**
 * Account lifecycle pages in the carbon control-room genre:
 * signup → email verification → sign-in, plus password reset.
 * Backed by the public /api/homeautomate/auth/* endpoints.
 */

function errorText(err: unknown): string {
  return err instanceof Error ? err.message : 'Something went wrong';
}

async function postJson(path: string, body: Record<string, unknown>): Promise<{ message?: string; error?: string }> {
  const res = await fetch(path, {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const data = (await res.json().catch(() => ({}))) as { message?: string; error?: string; reason?: string };
  if (!res.ok) {
    const err = new Error(data.error || `Request failed (${res.status})`) as Error & { reason?: string; status?: number };
    err.reason = data.reason;
    err.status = res.status;
    throw err;
  }
  return data;
}

function BrandAside({ heading, points, foot }: { heading: string; points: string[]; foot: string }) {
  return (
    <aside className="login-aside">
      <div className="ha-brand ha-auth-brand">
        <img className="ha-logo-white" src="/images/preyonenoneglow-logo-400.png" alt="Preyone" width={220} height={64} decoding="async" />
        <span className="ha-brand-divider" aria-hidden />
        <span className="ha-brand-stack">
          <span className="ha-brand-kicker">Preyone 360</span>
          <strong>HOME</strong>
        </span>
      </div>
      <h2>{heading}</h2>
      <ul>
        {points.map((point) => (
          <li key={point}><span className="li-check">✓</span> {point}</li>
        ))}
      </ul>
      <span className="login-aside-foot">{foot}</span>
    </aside>
  );
}

/* ─────────────────────────────── signup ─────────────────────────────── */

export function SignUpPage({ onBack, onLogin }: { onBack: () => void; onLogin: () => void }) {
  const [form, setForm] = useState({ fullName: '', homeName: '', email: '', phone: '', password: '', confirm: '' });
  const [terms, setTerms] = useState(false);
  const [showPw, setShowPw] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [emailTaken, setEmailTaken] = useState(false);
  const [created, setCreated] = useState(false);
  const [resent, setResent] = useState(false);

  const set = (key: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement>) =>
    setForm((prev) => ({ ...prev, [key]: e.target.value }));

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setEmailTaken(false);
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(form.email.trim())) return setError('Please enter a valid email address.');
    if (form.password.length < 8) return setError('Password must be at least 8 characters.');
    if (form.password !== form.confirm) return setError('Passwords do not match.');
    if (!terms) return setError('Please accept the terms to create your account.');
    setBusy(true);
    try {
      await postJson('/api/homeautomate/auth/signup', {
        fullName: form.fullName.trim(),
        homeName: form.homeName.trim(),
        email: form.email.trim(),
        phone: form.phone.trim(),
        password: form.password,
      });
      setCreated(true);
    } catch (err) {
      const e2 = err as Error & { reason?: string };
      if (e2.reason === 'email_taken') setEmailTaken(true);
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  const resend = async () => {
    setResent(false);
    try {
      await postJson('/api/homeautomate/auth/resend-verification', { email: form.email.trim() });
      setResent(true);
    } catch {
      /* generic endpoint always answers; keep UI calm */
      setResent(true);
    }
  };

  return (
    <div className="login-page">
      <BrandAside
        heading="Your intelligent home starts here."
        points={[
          'Smart Starter from $1,500 installed',
          'Premium whole-home from $3,000 installed',
          'Free account — no card required',
          'Verify by email, then sign in instantly',
        ]}
        foot="Preyone 360 · Home automation"
      />
      <div className="login-panel">
        <div className="auth-wrap">
          <div className="glass auth-card">
            <button className="btn ghost login-back" type="button" onClick={onBack}>
              ← Back to home
            </button>
            {created ? (
              <>
                <div className="gate-icon"><Icon name="mail" /></div>
                <h1>Check your inbox</h1>
                <p>
                  We sent a verification link to <strong>{form.email.trim()}</strong>. Open it to activate{' '}
                  <strong>{form.homeName.trim() || 'your home'}</strong>, then sign in to your command centre.
                </p>
                {resent && <div className="banner ok">Verification email resent. Please check your inbox (and spam folder).</div>}
                <div className="gate-actions">
                  <button className="btn primary" type="button" onClick={onLogin}>Go to sign in</button>
                  <button className="btn ghost" type="button" onClick={() => void resend()}>Resend verification email</button>
                </div>
              </>
            ) : (
              <form onSubmit={submit} noValidate={false}>
                <div className="auth-brand ha-auth-brand">
                  <img className="ha-logo-white ha-logo-sm" src="/images/preyonenoneglow-logo-400.png" alt="Preyone" width={150} height={36} decoding="async" />
                  <span className="ha-brand-divider" aria-hidden />
                  <span className="ha-auth-home">HOME</span>
                </div>
                <h1>Create your account</h1>
                <p>Set up your Preyone Home in under a minute. We’ll email a verification link to activate it.</p>
                {error && <div className="banner error">{error}</div>}
                {emailTaken && (
                  <button className="btn ghost login-back" type="button" onClick={onLogin}>
                    This email already has an account — sign in instead →
                  </button>
                )}
                <label className="field">
                  <span>Your name</span>
                  <input className="input" value={form.fullName} onChange={set('fullName')} autoComplete="name" required />
                </label>
                <label className="field">
                  <span>Home name</span>
                  <input className="input" value={form.homeName} onChange={set('homeName')} autoComplete="organization" placeholder="e.g. The Smith Home, Riverside Residence" required />
                </label>
                <label className="field">
                  <span>Email</span>
                  <input className="input" type="email" value={form.email} onChange={set('email')} autoComplete="email" required />
                </label>
                <label className="field">
                  <span>Phone / WhatsApp</span>
                  <input className="input" type="tel" value={form.phone} onChange={set('phone')} autoComplete="tel" required />
                </label>
                <label className="field">
                  <span>Password</span>
                  <div className="ha-pw-row">
                    <input className="input" type={showPw ? 'text' : 'password'} value={form.password} onChange={set('password')} autoComplete="new-password" minLength={8} required />
                    <button className="btn ghost" type="button" onClick={() => setShowPw((v) => !v)} aria-label={showPw ? 'Hide password' : 'Show password'}>
                      {showPw ? 'Hide' : 'Show'}
                    </button>
                  </div>
                  <small className="muted">At least 8 characters.</small>
                </label>
                <label className="field">
                  <span>Confirm password</span>
                  <input className="input" type={showPw ? 'text' : 'password'} value={form.confirm} onChange={set('confirm')} autoComplete="new-password" minLength={8} required />
                </label>
                <label className="ha-terms">
                  <input type="checkbox" checked={terms} onChange={(e) => setTerms(e.target.checked)} required />
                  <span>I accept the Preyone terms and to be contacted about my home automation enquiry.</span>
                </label>
                <button className="btn primary" type="submit" disabled={busy}>
                  {busy ? 'Creating your account…' : 'Create account & verify email'}
                </button>
                <p className="ha-auth-switch">
                  Already have an account?{' '}
                  <button className="ha-link-btn" type="button" onClick={onLogin}>Sign in</button>
                </p>
              </form>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

/* ─────────────────────────── verify email ─────────────────────────── */

type VerifyState = 'checking' | 'verified' | 'failed';

export function VerifyEmailPage({ onLogin, onSignup }: { onLogin: () => void; onSignup: () => void }) {
  const [state, setState] = useState<VerifyState>('checking');
  const [message, setMessage] = useState('');

  useEffect(() => {
    const token = new URLSearchParams(window.location.search).get('token') || '';
    if (!token) {
      setState('failed');
      setMessage('This verification link is missing its token. Open the link from your email again.');
      return;
    }
    let cancelled = false;
    fetch(`/api/homeautomate/auth/verify-email?token=${encodeURIComponent(token)}`, { credentials: 'include' })
      .then(async (res) => {
        const data = (await res.json().catch(() => ({}))) as { message?: string; error?: string };
        if (cancelled) return;
        if (res.ok) {
          setState('verified');
          setMessage(data.message || 'Your email is verified. You can now sign in to Preyone Home.');
        } else {
          setState('failed');
          setMessage(data.error || 'This verification link is invalid or has already been used.');
        }
      })
      .catch(() => {
        if (!cancelled) {
          setState('failed');
          setMessage('We could not reach the verification service. Please try again in a moment.');
        }
      });
    return () => { cancelled = true; };
  }, []);

  return (
    <div className="access-gate">
      <div className="glass auth-card">
        <div className="gate-icon"><Icon name={state === 'verified' ? 'check' : 'mail'} /></div>
        <h1>{state === 'checking' ? 'Verifying your email…' : state === 'verified' ? 'Email verified' : 'Verification link problem'}</h1>
        <p>{state === 'checking' ? 'Hold on while we activate your Preyone Home account.' : message}</p>
        {state === 'verified' && (
          <div className="banner ok">Your home is ready. A welcome email with next steps is on its way.</div>
        )}
        <div className="gate-actions">
          <button className="btn primary" type="button" onClick={onLogin} disabled={state === 'checking'}>
            Sign in to your home
          </button>
          {state === 'failed' && (
            <button className="btn ghost" type="button" onClick={onSignup}>
              Create a new account
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

/* ─────────────────────────── reset password ─────────────────────────── */

export function ResetPasswordPage({ onLogin }: { onLogin: () => void }) {
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [showPw, setShowPw] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const token = new URLSearchParams(window.location.search).get('token') || '';

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!token) return setError('This reset link is missing its token. Request a new one from the sign-in page.');
    if (password.length < 8) return setError('Password must be at least 8 characters.');
    if (password !== confirm) return setError('Passwords do not match.');
    setBusy(true);
    try {
      await postJson('/api/homeautomate/auth/reset-password', { token, password });
      setDone(true);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="access-gate">
      <form className="glass auth-card" onSubmit={submit}>
        <div className="gate-icon"><Icon name="key" /></div>
        <h1>{done ? 'Password updated' : 'Set a new password'}</h1>
        <p>{done ? 'Your password has been reset and every other session was signed out.' : 'Choose a new password for your Preyone Home account.'}</p>
        {error && <div className="banner error">{error}</div>}
        {done ? (
          <div className="gate-actions">
            <button className="btn primary" type="button" onClick={onLogin}>Sign in with new password</button>
          </div>
        ) : (
          <>
            <label className="field">
              <span>New password</span>
              <div className="ha-pw-row">
                <input className="input" type={showPw ? 'text' : 'password'} value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="new-password" minLength={8} required autoFocus />
                <button className="btn ghost" type="button" onClick={() => setShowPw((v) => !v)} aria-label={showPw ? 'Hide password' : 'Show password'}>
                  {showPw ? 'Hide' : 'Show'}
                </button>
              </div>
              <small className="muted">At least 8 characters.</small>
            </label>
            <label className="field">
              <span>Confirm new password</span>
              <input className="input" type={showPw ? 'text' : 'password'} value={confirm} onChange={(e) => setConfirm(e.target.value)} autoComplete="new-password" minLength={8} required />
            </label>
            <button className="btn primary" type="submit" disabled={busy || !token}>
              {busy ? 'Updating…' : 'Update password'}
            </button>
            <div className="gate-actions">
              <button className="btn ghost" type="button" onClick={onLogin}>Back to sign in</button>
            </div>
          </>
        )}
      </form>
    </div>
  );
}
