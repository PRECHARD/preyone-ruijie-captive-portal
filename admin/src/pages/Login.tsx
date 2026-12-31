import { useState, useEffect } from 'react';
import { useAuth, type LoginChallenge } from '../context/AuthContext';
import { SESSION_EXPIRED_KEY } from '../sessionPolicy';
import { FiAlertOctagon } from 'react-icons/fi';
import './Login.css';
import '../styles/transit.css';

type View = 'login' | 'signup' | 'forgot' | 'reset' | 'gate';

export default function Login() {
  const { login, verify2fa, signup } = useAuth();
  const [view, setView] = useState<View>('login');
  const [error, setError] = useState('');
  const [successMsg, setSuccessMsg] = useState('');
  const [signedUp, setSignedUp] = useState<{ fullName: string; role: string; pendingApproval: boolean } | null>(null);
  // In-flight marker for the primary CTA — button flips to "Signing in…" /
  // "Creating Account…" with a spinner until the request settles.
  const [busy, setBusy] = useState(false);

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);

  const [sName, setSName] = useState('');
  const [sEmail, setSEmail] = useState('');
  const [sPhone, setSPhone] = useState('');
  const [sRole, setSRole] = useState('Staff');
  const [sPassword, setSPassword] = useState('');
  const [showSPassword, setShowSPassword] = useState(false);
  const [sConfirmPassword, setSConfirmPassword] = useState('');

  const [resetToken, setResetToken] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showNewPassword, setShowNewPassword] = useState(false);
  const [resetting, setResetting] = useState(false);
  const [sendingReset, setSendingReset] = useState(false);

  // 2FA step: set once the password is accepted and an emailed OTP is pending.
  const [challenge, setChallenge] = useState<LoginChallenge | null>(null);
  const [otp, setOtp] = useState('');
  const [resendIn, setResendIn] = useState(0);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const token = params.get('token');
    if (token) {
      setResetToken(token);
      setView('reset');
    }
    if (localStorage.getItem(SESSION_EXPIRED_KEY)) {
      localStorage.removeItem(SESSION_EXPIRED_KEY);
      setError('Your session reached the 10-hour limit. Sign in again with your password and email code.');
    }
  }, []);

  useEffect(() => {
    if (!challenge || resendIn <= 0) return;
    const t = window.setInterval(() => setResendIn((s) => (s > 0 ? s - 1 : 0)), 1000);
    return () => window.clearInterval(t);
  }, [challenge, resendIn]);

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setBusy(true);
    try {
      const pending = await login(email, password);
      if (pending) {
        setChallenge(pending);
        setOtp('');
        setResendIn(60);
      }
    } catch (err: any) {
      // Field staff (DRIVER / CONDUCTOR) are blocked with a high-visibility gate.
      if (err?.message && /field staff/i.test(err.message)) {
        setView('gate');
        return;
      }
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  const handleVerifyOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!challenge || otp.length !== 6) return;
    setError('');
    setBusy(true);
    try {
      await verify2fa(challenge.challengeToken, otp);
    } catch (err: any) {
      const msg = err?.message || 'Verification failed';
      setError(msg);
      // Dead challenge: drop back to the password form for a clean retry.
      if (/expired|sign in again|no longer active|too many/i.test(msg)) {
        setChallenge(null);
        setOtp('');
      }
    } finally {
      setBusy(false);
    }
  };

  const handleResendOtp = async () => {
    if (!challenge || resendIn > 0) return;
    setError('');
    setSuccessMsg('');
    try {
      const res = await fetch('/api/admin/auth/resend-2fa', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ challengeToken: challenge.challengeToken }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Could not resend the code');
      setResendIn(60);
      setSuccessMsg('A new code is on its way.');
    } catch (err: any) {
      setError(err.message);
    }
  };

  const handleSignup = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setSuccessMsg('');
    if (sPassword !== sConfirmPassword) {
      setError('Passwords do not match');
      return;
    }
    setBusy(true);
    try {
      const result = await signup({ fullName: sName, email: sEmail, phone: sPhone, role: sRole, password: sPassword });
      setSignedUp({ fullName: sName, role: sRole, pendingApproval: !!result.pendingApproval });
    } catch (err: any) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  const handleForgotPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setSuccessMsg('');
    if (!email.trim()) { setError('Enter your email address'); return; }
    setSendingReset(true);
    try {
      const res = await fetch('/api/admin/auth/forgot-password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: email.trim() }),
      });
      const data = await res.json();
      setSuccessMsg(data.message || 'Check your email for the reset link.');
    } catch (err: any) {
      setError('Something went wrong. Try again.');
    } finally {
      setSendingReset(false);
    }
  };

  const handleResetPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setSuccessMsg('');
    if (newPassword.length < 6) { setError('Password must be at least 6 characters'); return; }
    if (newPassword !== confirmPassword) { setError('Passwords do not match'); return; }
    setResetting(true);
    try {
      const res = await fetch('/api/admin/auth/reset-password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token: resetToken, password: newPassword }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Reset failed');
      setSuccessMsg('Password reset successfully! You can now sign in.');
      setTimeout(() => { setView('login'); setSuccessMsg(''); }, 2500);
    } catch (err: any) {
      setError(err.message);
    } finally {
      setResetting(false);
    }
  };

  const switchView = (v: View) => { setView(v); setError(''); setSuccessMsg(''); };

  return (
    <div className="auth-screen">
      <div className="auth-shell">
        <aside className="auth-aside" aria-label="Preyone brand">
          <div className="auth-aside-inner">
            <img src="/images/preyone-logo-white-name.png" alt="Preyone" className="auth-aside-logo" />
            <p className="auth-kicker">Admin Console</p>
            <h2 className="auth-aside-title">Operations, network, and sales in one place.</h2>
            <p className="auth-aside-copy">
              Sign in to manage UltraNet services, vouchers, customers, and team workflows securely.
            </p>
            <ul className="auth-aside-points">
              <li><span className="auth-aside-dot" aria-hidden="true" />Secure staff access with verification</li>
              <li><span className="auth-aside-dot" aria-hidden="true" />Real-time network and sales operations</li>
              <li><span className="auth-aside-dot" aria-hidden="true" />Built for the Preyone team</li>
            </ul>
          </div>
          <div className="auth-aside-foot">© {new Date().getFullYear()} Preyone · Authorized access only</div>
        </aside>

        <main className="auth-main">
          <div className="auth-card">
            <div className="auth-nav">
              <div className="auth-nav-brand">
                <img src="/images/preyone-logo-white-name.png" alt="Preyone" className="auth-logo" />
                <span className="auth-nav-label">Admin Console</span>
              </div>
            </div>
            <div className="auth-body">
          {view === 'gate' && (
            <div className="tx-gate" style={{ margin: '6vh auto 0' }}>
              <div className="tx-gate-icon"><FiAlertOctagon /></div>
              <div className="tx-gate-title">Access Denied</div>
              <p className="tx-gate-desc">Drivers and Conductors must use the Preyone Transit Mobile App.</p>
              <button className="tx-gate-btn" onClick={() => switchView('login')}>Back to Sign In</button>
            </div>
          )}

          {!challenge && view !== 'forgot' && view !== 'reset' && view !== 'gate' && (
            <>
              <div className="auth-tabs" role="tablist">
                <button className={'auth-tab' + (view === 'login' ? ' active' : '')} onClick={() => { switchView('login'); setSignedUp(null); }}>Sign In</button>
                <button className={'auth-tab' + (view === 'signup' ? ' active' : '')} onClick={() => { switchView('signup'); setSignedUp(null); }}>Sign Up</button>
              </div>
              <p className="auth-tagline">
                {view === 'login'
                  ? 'One identity across every Preyone product.'
                  : 'Your account activates instantly or after Manager approval.'}
              </p>
            </>
          )}

          {signedUp && (
            <div className="auth-success-screen">
              <div className="auth-success-icon">
                <svg viewBox="0 0 24 24" width="48" height="48" fill="none" stroke="currentColor" strokeWidth="2"><path d="M22 11.08V12a10 10 0 1 1-5.93-9.14"/><polyline points="22 4 12 14.01 9 11.01"/></svg>
              </div>
              <h2 className="auth-success-title">Account Created</h2>
              <p className="auth-success-name">Welcome, {signedUp.fullName}</p>
              <div className="auth-success-role">{signedUp.role}</div>
              {signedUp.pendingApproval ? (
                <>
                  <p className="auth-success-desc">Your Staff account is pending approval. A Manager or CEO must activate your account before you can sign in. We'll notify you once approved.</p>
                  <div className="auth-success-note">📧 Check your email for confirmation</div>
                </>
              ) : (
                <>
                  <p className="auth-success-desc">Your {signedUp.role} account is ready. You can now sign in with your credentials.</p>
                  <div className="auth-success-note">✅ No approval required</div>
                </>
              )}
              <button className="auth-btn" onClick={() => { setSignedUp(null); switchView('login'); }}>Sign In</button>
            </div>
          )}

          {!signedUp && view === 'login' && challenge && (
            <form onSubmit={handleVerifyOtp} className="auth-form">
              <div className="auth-step-head">
                <h3 className="auth-step-title">Verification</h3>
                <p className="auth-step-desc">
                  We emailed a 6-digit code to <strong>{challenge.maskedEmail}</strong>. It expires in 5 minutes.
                </p>
              </div>
              <div className="auth-field">
                <label htmlFor="otp">Verification Code</label>
                <input
                  id="otp"
                  type="text"
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  maxLength={6}
                  value={otp}
                  onChange={e => setOtp(e.target.value.replace(/\D/g, '').slice(0, 6))}
                  placeholder="000000"
                  className="auth-otp"
                  autoFocus
                  required
                />
              </div>
              {error && <div className="auth-error" role="alert">{error}</div>}
              {successMsg && <div className="auth-success">{successMsg}</div>}
              <button type="submit" className="auth-btn" disabled={busy || otp.length !== 6}>
                {busy ? (<><span className="auth-btn-spinner" aria-hidden="true" />Verifying…</>) : 'Verify & Sign In'}
              </button>
              <button type="button" className="auth-link-btn" onClick={handleResendOtp} disabled={resendIn > 0}>
                {resendIn > 0 ? `Resend code in ${resendIn}s` : 'Resend Code'}
              </button>
              <button type="button" className="auth-link-btn" onClick={() => { setChallenge(null); setOtp(''); setError(''); setSuccessMsg(''); }}>
                Back to Sign In
              </button>
            </form>
          )}

          {!signedUp && view === 'login' && !challenge && (
            <form onSubmit={handleLogin} className="auth-form">
              <div className="auth-step-head">
                <h1 className="auth-step-title">Welcome back</h1>
                <p className="auth-step-desc">Sign in to your Preyone account.</p>
              </div>
              <div className="auth-field">
                <label htmlFor="login-email">Email</label>
                <input id="login-email" type="email" value={email} onChange={e => setEmail(e.target.value)} placeholder="admin@preyone.com" required />
              </div>
              <div className="auth-field">
                <label htmlFor="login-password">Password</label>
                <div className="password-wrapper">
                  <input id="login-password" type={showPassword ? 'text' : 'password'} value={password} onChange={e => setPassword(e.target.value)} placeholder="Enter your password" required />
                  <button type="button" className="password-toggle" onClick={() => setShowPassword(!showPassword)} tabIndex={-1} aria-label={showPassword ? 'Hide password' : 'Show password'}>
                    {showPassword ? (
                      <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94"/><path d="M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19"/><line x1="1" y1="1" x2="23" y2="23"/><path d="M14.12 14.12a3 3 0 1 1-4.24-4.24"/></svg>
                    ) : (
                      <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/></svg>
                    )}
                  </button>
                </div>
              </div>
              {error && <div className="auth-error" role="alert">{error}</div>}
              <button type="submit" className="auth-btn" disabled={busy}>
                {busy ? (<><span className="auth-btn-spinner" aria-hidden="true" />Signing in…</>) : 'Sign In'}
              </button>
              <button type="button" className="auth-link-btn" onClick={() => { switchView('forgot'); setEmail(''); }}>Forgot Password?</button>
            </form>
          )}

          {!signedUp && view === 'signup' && (
            <form onSubmit={handleSignup} className="auth-form">
              <div className="auth-step-head">
                <h1 className="auth-step-title">Create account</h1>
                <p className="auth-step-desc">Join the Preyone console.</p>
              </div>
              <div className="auth-field">
                <label htmlFor="su-name">Full Name</label>
                <input id="su-name" type="text" value={sName} onChange={e => setSName(e.target.value)} placeholder="Your full name" required />
              </div>
              <div className="auth-field">
                <label htmlFor="su-email">Email</label>
                <input id="su-email" type="email" value={sEmail} onChange={e => setSEmail(e.target.value)} placeholder="you@preyone.com" required />
              </div>
              <div className="auth-field">
                <label htmlFor="su-phone">Phone Number</label>
                <input id="su-phone" type="tel" value={sPhone} onChange={e => setSPhone(e.target.value)} placeholder="+263 7XX XXX XXX" required />
              </div>
              <div className="auth-field">
                <label>User Role</label>
                <div className="segmented" role="radiogroup" aria-label="User role">
                  {['Staff', 'Manager', 'CEO'].map(r => (
                    <button key={r} type="button" role="radio" aria-checked={sRole === r} className={'segmented-option' + (sRole === r ? ' active' : '')} onClick={() => setSRole(r)}>{r}</button>
                  ))}
                </div>
              </div>
              <div className="auth-field">
                <label htmlFor="su-password">Password</label>
                <div className="password-wrapper">
                  <input id="su-password" type={showSPassword ? 'text' : 'password'} value={sPassword} onChange={e => setSPassword(e.target.value)} placeholder="Create a strong password" required minLength={6} />
                  <button type="button" className="password-toggle" onClick={() => setShowSPassword(!showSPassword)} tabIndex={-1} aria-label={showSPassword ? 'Hide password' : 'Show password'}>
                    {showSPassword ? (
                      <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94"/><path d="M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19"/><line x1="1" y1="1" x2="23" y2="23"/><path d="M14.12 14.12a3 3 0 1 1-4.24-4.24"/></svg>
                    ) : (
                      <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/></svg>
                    )}
                  </button>
                </div>
              </div>
              <div className="auth-field">
                <label htmlFor="su-confirm">Confirm Password</label>
                <div className="password-wrapper">
                  <input id="su-confirm" type={showSPassword ? 'text' : 'password'} value={sConfirmPassword} onChange={e => setSConfirmPassword(e.target.value)} placeholder="Re-enter your password" required minLength={6} />
                </div>
              </div>
              {error && <div className="auth-error" role="alert">{error}</div>}
              {successMsg && <div className="auth-success">{successMsg}</div>}
              <button type="submit" className="auth-btn" disabled={busy}>
                {busy ? (<><span className="auth-btn-spinner" aria-hidden="true" />Creating Account…</>) : 'Create Account'}
              </button>
            </form>
          )}

          {view === 'forgot' && (
            <form onSubmit={handleForgotPassword} className="auth-form">
              <div className="auth-step-head">
                <h3 className="auth-step-title">Reset Password</h3>
                <p className="auth-step-desc">Enter your email and we'll send you a password reset link.</p>
              </div>
              <div className="auth-field">
                <label htmlFor="forgot-email">Email</label>
                <input id="forgot-email" type="email" value={email} onChange={e => setEmail(e.target.value)} placeholder="admin@preyone.com" required />
              </div>
              {error && <div className="auth-error">{error}</div>}
              {successMsg && <div className="auth-success">{successMsg}</div>}
              <button type="submit" className="auth-btn" disabled={sendingReset}>{sendingReset ? 'Sending...' : 'Send Reset Link'}</button>
              <button type="button" className="auth-link-btn" onClick={() => switchView('login')}>Back to Sign In</button>
            </form>
          )}

          {view === 'reset' && (
            <form onSubmit={handleResetPassword} className="auth-form">
              <div className="auth-step-head">
                <h3 className="auth-step-title">Set New Password</h3>
                <p className="auth-step-desc">Enter your new password below.</p>
              </div>
              <div className="auth-field">
                <label htmlFor="reset-password">New Password</label>
                <div className="password-wrapper">
                  <input id="reset-password" type={showNewPassword ? 'text' : 'password'} value={newPassword} onChange={e => setNewPassword(e.target.value)} placeholder="New password" required minLength={6} />
                  <button type="button" className="password-toggle" onClick={() => setShowNewPassword(!showNewPassword)} tabIndex={-1}>
                    {showNewPassword ? (
                      <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94"/><path d="M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19"/><line x1="1" y1="1" x2="23" y2="23"/><path d="M14.12 14.12a3 3 0 1 1-4.24-4.24"/></svg>
                    ) : (
                      <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/></svg>
                    )}
                  </button>
                </div>
              </div>
              <div className="auth-field">
                <label htmlFor="reset-confirm">Confirm Password</label>
                <div className="password-wrapper">
                  <input id="reset-confirm" type={showNewPassword ? 'text' : 'password'} value={confirmPassword} onChange={e => setConfirmPassword(e.target.value)} placeholder="Confirm new password" required minLength={6} />
                </div>
              </div>
              {error && <div className="auth-error">{error}</div>}
              {successMsg && <div className="auth-success">{successMsg}</div>}
              <button type="submit" className="auth-btn" disabled={resetting}>{resetting ? 'Resetting...' : 'Reset Password'}</button>
            </form>
          )}
        </div>
          </div>
          <p className="auth-main-foot">Protected system · Activity may be monitored</p>
        </main>
      </div>
    </div>
  );
}
