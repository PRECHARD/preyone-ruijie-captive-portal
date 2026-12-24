import { useEffect, useId, useState } from 'react';
import { isInnBucksRail, isOmariRail } from '../utils/railAuth';

export interface RailAuthResult {
  ok: boolean;
  retryable?: boolean;
  message?: string;
  status?: string;
}

interface PaymentRailAuthProps {
  rail: string;
  /** Intent id / reference: switching payments clears any typed code. */
  resetKey?: string;
  authorizationCode?: string | null;
  qrImage?: string | null;
  requiresPin?: boolean;
  instructions?: string | null;
  otpSubmitted?: boolean;
  onAuthorize: (otp: string) => Promise<RailAuthResult>;
  onTerminalFailure?: (message: string) => void;
}

async function copyToClipboard(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    /* fall through to the legacy path */
  }
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(ta);
    return ok;
  } catch {
    return false;
  }
}

/**
 * Second-step payment UI shared by every POS checkout surface:
 * - O'mari: 6-digit SMS code entry spent through /api/payments/pesepay/authorize.
 *   A rejected code is terminal (the server fails the intent, the cashier
 *   starts a fresh payment); a transport error is retryable with the same code.
 * - InnBucks: short authorization code + scannable QR + approve-in-app hint.
 * - EcoCash: nothing extra (the USSD prompt goes straight to the handset).
 */
export default function PaymentRailAuth({
  rail,
  resetKey,
  authorizationCode,
  qrImage,
  requiresPin,
  instructions,
  otpSubmitted,
  onAuthorize,
  onTerminalFailure,
}: PaymentRailAuthProps) {
  const inputId = useId();
  const errorId = `${inputId}-error`;
  const [otp, setOtp] = useState('');
  const [otpError, setOtpError] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [copyState, setCopyState] = useState<'idle' | 'copied' | 'failed'>('idle');

  useEffect(() => {
    setOtp('');
    setOtpError('');
    setSubmitting(false);
  }, [rail, resetKey, otpSubmitted]);

  useEffect(() => {
    setCopyState('idle');
  }, [authorizationCode]);

  const omari = isOmariRail(rail, requiresPin);
  const innbucks = isInnBucksRail(rail);

  if (omari) {
    // Once the code is accepted the panel disappears and the caller keeps
    // polling the intent until the provider confirms the payment.
    if (otpSubmitted) return null;

    const submitOtp = async () => {
      if (submitting) return;
      const clean = otp.replace(/\D/g, '').slice(0, 6);
      if (!/^\d{6}$/.test(clean)) {
        setOtpError('Enter the 6-digit code sent to your phone by SMS.');
        return;
      }
      setSubmitting(true);
      setOtpError('');
      try {
        const res = await onAuthorize(clean);
        if (res.ok) {
          setOtp('');
          return;
        }
        if (!res.retryable) {
          const message =
            res.message ||
            'The authorization code was not accepted. Please start a new payment to receive a new code.';
          setOtp('');
          onTerminalFailure?.(message);
          return;
        }
        setOtpError(
          res.message || 'We could not reach the payment provider. Please try again.'
        );
      } catch (e) {
        setOtpError(
          e instanceof Error && e.message
            ? e.message
            : 'We could not reach the payment provider. Please try again.'
        );
      } finally {
        setSubmitting(false);
      }
    };

    return (
      <div className="pay-auth" data-testid="omari-otp">
        <div className="pay-auth__pin">
          <span className="pay-auth__eyebrow">O'mari Authorization Code</span>
          <label htmlFor={inputId}>Enter the 6-digit code sent to your phone by SMS</label>
          <input
            id={inputId}
            type="text"
            inputMode="numeric"
            pattern="[0-9]*"
            maxLength={6}
            autoComplete="one-time-code"
            placeholder="6-digit code"
            value={otp}
            className={otpError ? 'invalid' : undefined}
            aria-invalid={otpError ? 'true' : undefined}
            aria-describedby={otpError ? errorId : undefined}
            onChange={(e) => {
              setOtp(e.target.value.replace(/\D/g, '').slice(0, 6));
              if (otpError) setOtpError('');
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                void submitOtp();
              }
            }}
          />
          {otpError && (
            <div className="pay-auth__error" id={errorId} role="alert">
              {otpError}
            </div>
          )}
          <button
            type="button"
            className="pay-auth__submit"
            disabled={submitting}
            onClick={() => void submitOtp()}
          >
            {submitting ? 'Authorizing…' : 'Authorize Payment'}
          </button>
        </div>
      </div>
    );
  }

  if (innbucks) {
    const code = String(authorizationCode || '').trim();
    const qr = String(qrImage || '').trim();
    const hint =
      String(instructions || '').trim() ||
      (code
        ? 'Open your InnBucks app and enter this code to authorize the payment.'
        : 'Open your InnBucks app and approve the payment request.');

    const handleCopy = async () => {
      if (!code) return;
      const ok = await copyToClipboard(code);
      setCopyState(ok ? 'copied' : 'failed');
      if (ok) {
        window.setTimeout(() => setCopyState((s) => (s === 'copied' ? 'idle' : s)), 2200);
      }
    };

    return (
      <div className="pay-auth" data-testid="innbucks-code">
        <div className="pay-auth__code">
          <span className="pay-auth__eyebrow">InnBucks Authorization Code</span>
          {qr && <img className="pay-auth__qr" src={qr} alt="InnBucks payment QR code" />}
          {code && (
            <div className="pay-auth__code-row">
              <code className="pay-auth__code-value">{code}</code>
              <button type="button" className="pay-auth__copy" onClick={() => void handleCopy()}>
                {copyState === 'copied' ? 'Copied ✓' : 'Copy'}
              </button>
            </div>
          )}
          <p className="pay-auth__hint">{hint}</p>
          {copyState === 'failed' && (
            <p className="pay-auth__feedback" role="status">
              Copy failed — select and copy the code manually.
            </p>
          )}
        </div>
      </div>
    );
  }

  return null;
}
