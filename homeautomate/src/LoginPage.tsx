import { useEffect, useState } from 'react';
import { getToken } from './api';
import './styles.css';
import './landing.css';

function errorText(err: unknown): string {
  return err instanceof Error ? err.message : 'Something went wrong';
}


/* ────────────────────────────── login ──────────────────────────────── */

function LoginPanel({ onSignedIn, onBack }: { onSignedIn: () => void; onBack?: () => void }) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [challenge, setChallenge] = useState<string | null>(null);
  const [masked, setMasked] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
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
        <div className="auth-brand">
          <img
            className="ha-logo ha-logo-sm"
            src="/images/preyonenoneglow-logo-400.png"
            alt="Preyone"
            width={130}
            height={26}
            decoding="async"
          />
          <span>Home</span>
        </div>
        <h1>{challenge ? 'Two-factor code' : 'Welcome back'}</h1>
        <p>{challenge ? `Code sent to ${masked || 'your email'}.` : 'Sign in with your Preyone console account.'}</p>
        {error && <div className="banner error">{error}</div>}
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
        ) : (
          <>
            <label className="field">
              <span>Email</span>
              <input className="input" type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="username" required />
            </label>
            <label className="field">
              <span>Password</span>
              <input className="input" type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" required />
            </label>
          </>
        )}
        <button className="btn primary" type="submit" disabled={busy || (challenge !== null && code.length !== 6)}>
          {busy ? 'Please wait…' : challenge ? 'Verify' : 'Sign in'}
        </button>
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


export function LoginPage({ onBack, onSignedIn }: { onBack: () => void; onSignedIn: () => void }) {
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
          className="ha-brand"
          href="/"
          onClick={(e) => {
            e.preventDefault();
            onBack();
          }}
        >
          <img
            className="ha-logo"
            src="/images/preyonenoneglow-logo-400.png"
            alt="Preyone"
            width={168}
            height={36}
            decoding="async"
          />
          <span className="ha-brand-text">
            <small>Home</small>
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
        <LoginPanel onSignedIn={onSignedIn} onBack={onBack} />
      </div>
    </div>
  );
}

