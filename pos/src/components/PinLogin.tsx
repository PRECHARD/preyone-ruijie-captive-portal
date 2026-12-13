import { useEffect, useState, type FormEvent } from 'react';
import { api, auth, ApiError, type StaffUser, type TillOperator } from '../api';
import ThemeToggle from './ThemeToggle';
import SharedInput from '../../../shared/ui/src/Input';

const TENANT_KEY = 'pos_tenant';
const LAST_OPERATOR_KEY = 'pos_last_operator';
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function storedTenant(): string {
  try {
    const value = localStorage.getItem(TENANT_KEY) || '';
    return UUID_RE.test(value) ? value : '';
  } catch {
    return '';
  }
}

interface SsoResult {
  token?: string;
  user?: StaffUser;
  requires2fa?: boolean;
  challengeToken?: string;
  maskedEmail?: string;
  error?: string;
}

/** Preyone single sign-on, shared with the invoice/admin consoles. */
async function ssoLogin(email: string, password: string): Promise<SsoResult> {
  const res = await fetch('/api/admin/auth/login', {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password, client: 'pos' }),
  });
  const data = (await res.json().catch(() => ({}))) as SsoResult & { error?: string };
  if (!res.ok) return { error: data.error || 'Sign-in failed' };
  return data;
}

async function verify2fa(challengeToken: string, code: string): Promise<SsoResult> {
  const res = await fetch('/api/admin/auth/verify-2fa', {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ challengeToken, code }),
  });
  const data = (await res.json().catch(() => ({}))) as SsoResult & { error?: string };
  if (!res.ok) return { error: data.error || 'Verification failed' };
  return data;
}

type Mode = 'pin' | 'sso' | 'setup';

/**
 * The one till sign-in. Cashiers unlock with a PIN (on-screen pad or a physical
 * keyboard); managers who have no PIN yet can fall back to Preyone email SSO
 * and optionally set a till PIN afterwards. `compact` is the switch-cashier
 * variant: PIN only, no chrome, no SSO.
 */
export default function PinLogin({
  onLoggedIn,
  compact = false,
}: {
  onLoggedIn: (token: string, user: StaffUser) => void;
  compact?: boolean;
}) {
  const [operators, setOperators] = useState<TillOperator[]>([]);
  const [operator, setOperator] = useState<TillOperator | null>(null);
  const [loadErr, setLoadErr] = useState('');
  const [pin, setPin] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [online, setOnline] = useState(typeof navigator === 'undefined' ? true : navigator.onLine);

  const [mode, setMode] = useState<Mode>('pin');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [challenge, setChallenge] = useState<string | null>(null);
  const [masked, setMasked] = useState('');
  const [otp, setOtp] = useState('');
  const [pendingUser, setPendingUser] = useState<StaffUser | null>(null);
  const [pendingToken, setPendingToken] = useState<string | null>(null);
  const [newPin, setNewPin] = useState('');
  const [confirmPin, setConfirmPin] = useState('');
  const [notice, setNotice] = useState('');

  // Tenant hint. The roster endpoint is pre-auth, so the till proves which
  // company it belongs to with this id (or the server's single-tenant fallback).
  const [tenant, setTenant] = useState(storedTenant);
  const [setupOpen, setSetupOpen] = useState(false);
  const [setupCode, setSetupCode] = useState('');
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    const up = () => setOnline(true);
    const down = () => setOnline(false);
    window.addEventListener('online', up);
    window.addEventListener('offline', down);
    return () => {
      window.removeEventListener('online', up);
      window.removeEventListener('offline', down);
    };
  }, []);

  useEffect(() => {
    let alive = true;
    setLoadErr('');
    api
      .tillOperators(tenant || undefined)
      .then((res) => {
        if (!alive) return;
        setSetupOpen(false);
        setOperators(res.operators);
        // Pre-select the last operator on this till so the usual cashier
        // lands straight on the PIN pad.
        try {
          const lastId = localStorage.getItem(LAST_OPERATOR_KEY);
          const found = lastId ? res.operators.find((op) => op.id === lastId) : undefined;
          if (found) setOperator(found);
        } catch {
          /* private mode: the picker still works */
        }
        if (res.companyId && res.companyId !== tenant) {
          try {
            localStorage.setItem(TENANT_KEY, res.companyId);
          } catch {
            /* private mode: the query param still scopes this session */
          }
          setTenant(res.companyId);
        }
        if (res.operators.length === 0) {
          setLoadErr('No till operators registered. Ask an admin to add staff and set a PIN.');
        }
      })
      .catch((e) => {
        if (!alive) return;
        setOperators([]);
        if (e instanceof ApiError && e.status === 400) {
          setSetupOpen(true);
          setLoadErr('Link this till to your company before selecting an operator.');
        } else {
          setLoadErr('Could not load till operators. Check the connection.');
        }
      });
    return () => {
      alive = false;
    };
  }, [tenant, reloadKey]);

  const rememberOperator = (id: string) => {
    try {
      localStorage.setItem(LAST_OPERATOR_KEY, id);
    } catch {
      /* private mode */
    }
  };

  const connectTill = (e: FormEvent) => {
    e.preventDefault();
    const code = setupCode.trim();
    if (!UUID_RE.test(code)) {
      setLoadErr('That till code is not valid. Copy it from Invoice → Settings → Client Tenants.');
      return;
    }
    try {
      localStorage.setItem(TENANT_KEY, code);
    } catch {
      /* private mode: keep the in-memory value */
    }
    setTenant(code);
    setSetupOpen(false);
    setSetupCode('');
    setReloadKey((n) => n + 1);
  };

  const submit = async (code: string) => {
    if (!operator) return;
    setBusy(true);
    setError('');
    try {
      const res = await api.loginPin(operator.id, code, tenant || undefined);
      rememberOperator(operator.id);
      onLoggedIn(res.token, res.user);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Sign-in failed');
      setPin('');
    } finally {
      setBusy(false);
    }
  };

  const press = (key: string) => {
    if (busy) return;
    if (key === '←') {
      setPin((p) => p.slice(0, -1));
      return;
    }
    if (key === 'OK') {
      if (pin.length >= 4) void submit(pin);
      return;
    }
    setPin((pin + key).slice(0, 8));
  };

  // Physical keyboard entry on the PIN pad (digits, Backspace, Enter). Form
  // fields (till code, SSO, PIN setup) keep their own keyboard behaviour.
  useEffect(() => {
    if (mode !== 'pin' || !operator || setupOpen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      const target = event.target as HTMLElement | null;
      if (target && ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName)) return;
      if (/^[0-9]$/.test(event.key)) {
        event.preventDefault();
        press(event.key);
      } else if (event.key === 'Backspace') {
        event.preventDefault();
        press('←');
      } else if (event.key === 'Enter') {
        event.preventDefault();
        press('OK');
      }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode, operator, setupOpen, pin, busy]);

  const backToPicker = () => {
    setOperator(null);
    setPin('');
    setError('');
  };

  const finishSsoLogin = (token: string, user: StaffUser) => {
    // Operators already on the PIN roster skip the optional setup step.
    const alreadyHasPin = operators.some((op) => op.id === user.id);
    if (!compact && !alreadyHasPin) {
      setPendingToken(token);
      setPendingUser(user);
      setMode('setup');
      setNotice('Optional: set a till PIN for fast unlock on this device.');
      return;
    }
    rememberOperator(user.id);
    onLoggedIn(token, user);
  };

  const submitSso = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    setNotice('');
    try {
      if (challenge) {
        const data = await verify2fa(challenge, otp);
        if (data.error) throw new Error(data.error);
        if (!data.token || !data.user) throw new Error('Sign-in failed');
        finishSsoLogin(data.token, data.user);
        return;
      }
      const data = await ssoLogin(email.trim(), password);
      if (data.error) throw new Error(data.error);
      if (data.requires2fa && data.challengeToken) {
        setChallenge(data.challengeToken);
        setMasked(data.maskedEmail || '');
        setOtp('');
        return;
      }
      if (!data.token || !data.user) throw new Error('Sign-in failed');
      finishSsoLogin(data.token, data.user);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Sign-in failed');
    } finally {
      setBusy(false);
    }
  };

  const savePin = async (e: FormEvent) => {
    e.preventDefault();
    if (!pendingToken || !pendingUser) return;
    if (!/^\d{4,8}$/.test(newPin)) {
      setError('PIN must be 4–8 digits');
      return;
    }
    if (newPin !== confirmPin) {
      setError('PINs do not match');
      return;
    }
    setBusy(true);
    setError('');
    try {
      // Briefly hold the SSO session so setPin can authorise, then hand over.
      auth.save(pendingToken, pendingUser);
      await api.setPin(newPin);
      rememberOperator(pendingUser.id);
      onLoggedIn(pendingToken, pendingUser);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save PIN');
    } finally {
      setBusy(false);
    }
  };

  const skipPinSetup = () => {
    if (pendingToken && pendingUser) {
      rememberOperator(pendingUser.id);
      onLoggedIn(pendingToken, pendingUser);
    }
  };

  const statusRow = (
    <div className="pin-status-row" aria-live="polite">
      <span className={`pin-status${online ? ' ok' : ' warn'}`}>
        <i className="pin-status-dot" />
        {online ? 'Cloud online' : 'Offline'}
      </span>
      <span className={`pin-status${operators.length ? ' ok' : loadErr ? ' warn' : ''}`}>
        <i className="pin-status-dot" />
        {operators.length ? `${operators.length} operator${operators.length === 1 ? '' : 's'}` : loadErr ? 'No roster' : 'Loading…'}
      </span>
    </div>
  );

  const pinBody = (
    <>
      {setupOpen && (
        <form className="pin-setup" onSubmit={connectTill}>
          <div className="pin-hint">Till setup</div>
          <p className="pin-setup-copy">
            Enter the company till code. The house CEO can copy it from Invoice → Settings →
            Client Tenants.
          </p>
          <input
            className="pin-setup-input"
            value={setupCode}
            onChange={(e) => setSetupCode(e.target.value)}
            placeholder="xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx"
            spellCheck={false}
            autoCapitalize="off"
            autoCorrect="off"
            aria-label="Company till code"
          />
          <button type="submit" className="pin-setup-btn">
            Link this till
          </button>
          {tenant && (
            <button
              type="button"
              className="pin-change-tenant"
              onClick={() => setSetupOpen(false)}
            >
              Cancel
            </button>
          )}
        </form>
      )}

      {loadErr && !setupOpen && <div className="err-msg" role="alert">{loadErr}</div>}

      {!setupOpen && (!operator ? (
        <>
          <div className="pin-hint">Select your name</div>
          <div className="op-list">
            {operators.map((op) => (
              <button
                key={op.id}
                type="button"
                className="op-btn"
                onClick={() => {
                  rememberOperator(op.id);
                  setOperator(op);
                }}
              >
                <span>{op.full_name}</span>
                <span className="op-role">{op.role}</span>
              </button>
            ))}
          </div>
          <button
            type="button"
            className="pin-change-tenant"
            onClick={() => {
              setSetupCode(tenant);
              setSetupOpen(true);
            }}
          >
            Company till code
          </button>
        </>
      ) : (
        <>
          <button type="button" className="op-selected" onClick={backToPicker}>
            {operator.full_name} <span className="op-change">(change)</span>
          </button>
          <div className="pin-dots" aria-label={`${pin.length} of at least 4 PIN digits entered`}>
            {Array.from({ length: Math.max(4, pin.length || 4) }, (_, i) => (
              <span key={i} className={`pin-dot ${i < pin.length ? 'filled' : ''}`} />
            ))}
          </div>
          {error && <div className="err-msg" role="alert">{error}</div>}
          <div className="pin-pad">
            {['1', '2', '3', '4', '5', '6', '7', '8', '9', '←', '0', 'OK'].map((k) => (
              <button
                key={k}
                type="button"
                disabled={busy}
                onClick={() => press(k)}
                className={k === 'OK' ? 'pin-ok' : undefined}
                aria-label={k === '←' ? 'Delete digit' : k === 'OK' ? 'Sign in' : undefined}
              >
                {k}
              </button>
            ))}
          </div>
        </>
      ))}
    </>
  );

  if (compact) {
    return (
      <div className="pin-login-wrap compact-login">
        {statusRow}
        <div className="pin-sub">SWITCH CASHIER</div>
        {pinBody}
      </div>
    );
  }

  return (
    <div className="pin-login-screen">
      <ThemeToggle className="pin-theme-toggle" />
      <div className="pin-login-glass">
        {statusRow}

        <img
          src="/images/preyonelogomainzw-email.png"
          alt="Preyone"
          className="pin-logo"
          onError={(e) => ((e.target as HTMLImageElement).style.display = 'none')}
        />
        <div className="pin-brand">PREYONE</div>
        <div className="pin-sub">POINT OF SALE</div>

        {notice && mode === 'setup' && <div className="banner ok" role="status">{notice}</div>}

        {mode === 'pin' && pinBody}

        {mode === 'sso' && (
          <form onSubmit={submitSso} noValidate>
            {error && <div className="err-msg" role="alert">{error}</div>}
            {challenge ? (
              <label className="field-label">
                6-digit code sent to {masked || 'your email'}
                <SharedInput
                  value={otp}
                  onChange={(e) => setOtp(e.target.value.replace(/\D/g, '').slice(0, 6))}
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  maxLength={6}
                  autoFocus
                  required
                />
              </label>
            ) : (
              <>
                <label className="field-label">
                  Email
                  <SharedInput
                    type="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    autoComplete="username"
                    autoFocus
                    required
                  />
                </label>
                <label className="field-label">
                  Password
                  <SharedInput
                    type="password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    autoComplete="current-password"
                    required
                  />
                </label>
              </>
            )}
            <button className="primary-btn" type="submit" disabled={busy}>
              {busy ? 'Signing in…' : challenge ? 'Verify code' : 'Sign in'}
            </button>
            {challenge && (
              <button
                type="button"
                className="link-btn"
                onClick={() => {
                  setChallenge(null);
                  setOtp('');
                }}
              >
                Back
              </button>
            )}
          </form>
        )}

        {mode === 'setup' && pendingUser && (
          <form onSubmit={savePin}>
            {error && <div className="err-msg" role="alert">{error}</div>}
            <p className="hint">Signed in as {pendingUser.fullName}. Create a PIN for fast unlock next time.</p>
            <label className="field-label">
              New PIN (4–8 digits)
              <input
                className="input-otp"
                type="password"
                inputMode="numeric"
                autoComplete="new-password"
                value={newPin}
                onChange={(e) => setNewPin(e.target.value.replace(/\D/g, '').slice(0, 8))}
                required
              />
            </label>
            <label className="field-label">
              Confirm PIN
              <input
                className="input-otp"
                type="password"
                inputMode="numeric"
                autoComplete="new-password"
                value={confirmPin}
                onChange={(e) => setConfirmPin(e.target.value.replace(/\D/g, '').slice(0, 8))}
                required
              />
            </label>
            <button className="primary-btn" type="submit" disabled={busy}>
              {busy ? 'Saving…' : 'Save till PIN'}
            </button>
            <button className="secondary-btn" type="button" onClick={skipPinSetup} disabled={busy}>
              Skip for now
            </button>
          </form>
        )}

        {mode !== 'setup' && (
          <button
            type="button"
            className="pin-change-tenant"
            onClick={() => {
              setError('');
              setMode(mode === 'pin' ? 'sso' : 'pin');
            }}
          >
            {mode === 'pin' ? 'Manager sign-in with email instead' : 'Use cashier PIN instead'}
          </button>
        )}

        <a
          className="pin-recover"
          href="https://invoice.preyone.com/?recover=1"
          target="_blank"
          rel="noreferrer"
        >
          Forgot password?
        </a>
      </div>
    </div>
  );
}
