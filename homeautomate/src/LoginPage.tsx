import { useEffect, useState } from 'react';
import { getToken } from './api';
import './styles.css';
import './landing.css';

function errorText(err: unknown): string {
  return err instanceof Error ? err.message : 'Something went wrong';
}


/* ────────────────────────────── login ──────────────────────────────── */

function LoginPanel({ onSignedIn, onBack, onSignup }: { onSignedIn: () => void; onBack?: () => void; onSignup?: () => void }) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPw, setShowPw] = useState(false);
  const [code, setCode] = useState('');
  const [challenge, setChallenge] = useState<string | null>(null);
  const [masked, setMasked] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [forgot, setForgot] = useState(false);
  const [forgotSent, setForgotSent] = useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      if (forgot) {
        const res = await fetch('/api/homeautomate/auth/forgot-password', {
          method: 'POST',
          credentials: 'include',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ email: email.trim() }),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.error || 'Could not send the reset link.');
        setForgotSent(true);
        return;
      }
      const path = challenge ? '/api/admin/auth/verify-2fa' : '/api/admin/auth/login';
      const body = challenge ? { challengeToken: challenge, code } : { email, password };
      const res = await fetch(path, {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Sign-in failed');
      if (data.requires2fa) {
        setChallenge(data.challengeToken);
        setMasked(data.maskedEmail || '');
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

  return (
    <div className="auth-wrap">
      <form className="glass auth-card" onSubmit={submit}>
        {onBack && (
          <button className="btn ghost login-back" type="button" onClick={onBack}>
            ← Back to home
          </button>
        )}
        <div className="auth-brand ha-auth-brand">
          <img
            className="ha-logo-white ha-logo-sm"
            src="/images/preyonenoneglow-logo-400.png"
            alt="Preyone"
            width={150}
            height={36}
            decoding="async"
          />
          <span className="ha-brand-divider" aria-hidden />
          <span className="ha-auth-home">HOME</span>
        </div>
        <h1>{challenge ? 'Two-factor code' : forgot ? (forgotSent ? 'Check your inbox' : 'Reset your password') : 'Welcome back'}</h1>
        <p>
          {challenge
            ? `Code sent to ${masked || 'your email'}.`
            : forgot
              ? forgotSent
                ? 'If that email is registered, a reset link is on its way. It expires in 1 hour.'
                : 'Enter your account email and we will send you a secure reset link.'
              : 'Sign in with your Preyone Home account.'}
        </p>
        {error && <div className="banner error">{error}</div>}
        {forgotSent && !challenge && <div className="banner ok">Reset link sent. Please check your inbox (and spam folder).</div>}
        {challenge ? (
          <label className="field">
            <span>6-digit code</span>
            <input
              className="input"
              value={code}
              onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
              inputMode="numeric"
              autoComplete="one-time-code"
              pattern="[0-9]{6}"
              maxLength={6}
              autoFocus
              required
            />
          </label>
        ) : forgot ? (
          <label className="field">
            <span>Email</span>
            <input className="input" type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="username" required autoFocus />
          </label>
        ) : (
          <>
            <label className="field">
              <span>Email</span>
              <input className="input" type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="username" required />
            </label>
            <label className="field">
              <span>Password</span>
              <div className="ha-pw-row">
                <input className="input" type={showPw ? 'text' : 'password'} value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" required />
                <button className="btn ghost" type="button" onClick={() => setShowPw((v) => !v)} aria-label={showPw ? 'Hide password' : 'Show password'}>
                  {showPw ? 'Hide' : 'Show'}
                </button>
              </div>
            </label>
          </>
        )}
        <button className="btn primary" type="submit" disabled={busy || (challenge !== null && code.length !== 6)}>
          {busy ? 'Please wait…' : challenge ? 'Verify' : forgot ? 'Send reset link' : 'Sign in'}
        </button>
        {!challenge && !forgot && (
          <p className="ha-auth-switch">
            <button className="ha-link-btn" type="button" onClick={() => { setForgot(true); setForgotSent(false); setError(null); }}>
              Forgot password?
            </button>
          </p>
        )}
        {forgot && (
          <button
            className="btn ghost login-back"
            type="button"
            onClick={() => { setForgot(false); setForgotSent(false); setError(null); }}
          >
            ← Back to sign in
          </button>
        )}
        {!challenge && !forgot && onSignup && (
          <p className="ha-auth-switch">
            New to Preyone Home?{' '}
            <button className="ha-link-btn" type="button" onClick={onSignup}>Create your account</button>
          </p>
        )}
        {challenge && (
          <button
            className="btn ghost login-back"
            type="button"
            onClick={() => {
              setChallenge(null);
              setCode('');
              setError(null);
            }}
          >
            ← Use a different account
          </button>
        )}
      </form>
    </div>
  );
}


export function LoginPage({ onBack, onSignedIn, onSignup }: { onBack: () => void; onSignedIn: () => void; onSignup?: () => void }) {
  // A wildcard SSO cookie or a stored bearer may already be live; in that case
  // skip the form and hand straight over to the dashboard.
  useEffect(() => {
    let cancelled = false;
    const token = getToken();
    const headers: Record<string, string> = token ? { Authorization: `Bearer ${token}` } : {};
    fetch('/api/admin/auth/me', { credentials: 'include', headers })
      .then((res) => {
        if (cancelled) return;
        if (res.ok) onSignedIn();
        else if (token) localStorage.removeItem('gateway_token');
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <div className="login-page">
      <aside className="login-aside">
        <a
          className="ha-brand ha-auth-brand"
          href="/"
          onClick={(e) => {
            e.preventDefault();
            onBack();
          }}
        >
          <img
            className="ha-logo-white"
            src="/images/preyonenoneglow-logo-400.png"
            alt="Preyone"
            width={220}
            height={64}
            decoding="async"
          />
          <span className="ha-brand-divider" aria-hidden />
          <span className="ha-brand-stack">
            <span className="ha-brand-kicker">Preyone 360</span>
            <strong>HOME</strong>
          </span>
        </a>
        <h2>The intelligent home starts here.</h2>
        <p>
          Sign in to manage devices, scenes, energy and your Starlink gateway from one
          live command centre.
        </p>
        <ul>
          <li><span className="li-check">✓</span> Real-time device control</li>
          <li><span className="li-check">✓</span> Automation scenes &amp; triggers</li>
          <li><span className="li-check">✓</span> Energy and gateway telemetry</li>
          <li><span className="li-check">✓</span> Two-factor protected access</li>
        </ul>
        <span className="login-aside-foot">Preyone 360 · Home automation</span>
      </aside>
      <div className="login-panel">
        <LoginPanel onSignedIn={onSignedIn} onBack={onBack} onSignup={onSignup} />
      </div>
    </div>
  );
}

