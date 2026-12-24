import { useEffect, useMemo, useRef, useState } from 'react';
import { api, ApiError, type PosDocument } from '../api';
import { cashChange, cashQuickAmounts } from '../utils/cashAmounts';
import { formatMoney } from '../utils/money';
import {
  isInnBucksRail,
  isOmariRail,
  mergeRailMeta,
  pickRailMeta,
  type RailMetaFields,
  type RailMetaSource,
} from '../utils/railAuth';
import Icon from './Icon';
import Modal from './Modal';
import PaymentRailAuth, { type RailAuthResult } from './PaymentRailAuth';

// Same verified Preyone Payment rails the till offers (see CheckoutModal).
// PayGo is intentionally absent (ZiG-only, not offered in the POS).
const RAILS = [
  { key: 'ecocash', label: 'EcoCash', logo: '/images/pay/ecocash.png', phone: true },
  { key: 'innbucks', label: 'InnBucks', logo: '/images/pay/innbucks.png', phone: false },
  { key: 'omari', label: 'O’mari', logo: '/images/pay/omari.webp', phone: true },
];

const OTHERS = [
  { key: 'cash', label: 'Cash' },
  { key: 'card', label: 'Card' },
  { key: 'bank', label: 'Bank' },
  { key: 'other', label: 'Other' },
];

type Phase = 'form' | 'waiting' | 'done';

type DocumentPaymentIntent = RailMetaFields & {
  id: string;
  token: string;
  reference: string;
  method: string;
  amount: number;
};

function initialWaitingText(method: string): string {
  if (isOmariRail(method)) {
    return "Enter the 6-digit code sent to the customer's phone by SMS to complete the payment.";
  }
  if (isInnBucksRail(method)) {
    return 'Use the code or scan the QR in the InnBucks app to approve the payment.';
  }
  return 'Prompt sent. Ask the customer to approve on their phone.';
}

export default function PaymentModal({
  doc,
  onCancel,
  onSaved,
}: {
  doc: PosDocument;
  onCancel: () => void;
  onSaved: (updated: PosDocument & { balanceDue?: number }) => void;
}) {
  const balance = Math.max(Number(doc.total) - Number(doc.amount_paid), 0);
  const currencyCode = String(doc.currency || 'USD').trim().toUpperCase() || 'USD';
  const money = (n: number): string => formatMoney(n, currencyCode);
  const [amount, setAmount] = useState(String(balance.toFixed(2)));
  const [method, setMethod] = useState('cash');
  const [reference, setReference] = useState('');
  const [phone, setPhone] = useState('');
  const [manual, setManual] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const [phase, setPhase] = useState<Phase>('form');
  const [intent, setIntent] = useState<DocumentPaymentIntent | null>(null);
  const [statusText, setStatusText] = useState('Sending request…');
  const [statusState, setStatusState] = useState<'PENDING' | 'PROCESSING' | 'SUCCESS' | 'FAILED'>('PENDING');
  const [elapsed, setElapsed] = useState(0);
  const pollBusy = useRef(false);

  const rail = RAILS.find((r) => r.key === method);
  const other = OTHERS.find((o) => o.key === method);
  const methodLabel = rail?.label || other?.label || method;
  const tendered = Number(amount) || 0;
  const applied = method === 'cash' ? Math.round(Math.min(tendered, balance) * 100) / 100 : tendered;
  const change = method === 'cash' ? cashChange(tendered, applied) : 0;
  const quickAmounts = useMemo(() => cashQuickAmounts(balance), [balance]);
  const exceedsBalance = method !== 'cash' && tendered > balance + 0.005;
  const canSubmit = !busy && tendered > 0 && !exceedsBalance;

  const finish = async () => {
    const fresh = await api.document(doc.id);
    onSaved({ ...fresh, balanceDue: Math.max(Number(fresh.total) - Number(fresh.amount_paid), 0) });
  };

  const check = async (intentId: string, token: string) => {
    if (pollBusy.current) return;
    pollBusy.current = true;
    try {
      const s = await api.documentPaymentStatus(intentId, token);
      const state = s.state || s.status;
      setStatusState(state);
      setStatusText(s.failureReason || s.label || (state === 'SUCCESS' ? 'Payment confirmed' : 'Waiting for approval'));
      setIntent((prev) => (prev && prev.id === intentId ? { ...prev, ...mergeRailMeta(prev, s) } : prev));
      if (s.status === 'SUCCESS') {
        setPhase('done');
        await finish();
      } else if (s.status === 'FAILED') {
        setPhase('form');
        setIntent(null);
        setError(s.failureReason || 'The payment was not completed. You can retry.');
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not check the payment status');
    } finally {
      pollBusy.current = false;
    }
  };

  useEffect(() => {
    if (phase !== 'waiting' || !intent) return;
    const started = Date.now();
    setElapsed(0);
    const tick = window.setInterval(() => setElapsed(Math.floor((Date.now() - started) / 1000)), 1000);
    const poll = window.setInterval(() => void check(intent.id, intent.token), 3000);
    void check(intent.id, intent.token);
    return () => {
      window.clearInterval(tick);
      window.clearInterval(poll);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phase, intent?.id]);

  const requestPayment = async () => {
    if (!rail) return;
    if (rail.phone && !/^\+?\d{9,15}$/.test(phone.replace(/[\s-]/g, ''))) {
      setError(`Enter the customer's ${rail.label} number.`);
      return;
    }
    const requestAmount = Math.round(applied * 100) / 100;
    setBusy(true);
    setError('');
    try {
      const created = await api.documentPaymentIntent({
        amount: requestAmount,
        paymentMethod: rail.key,
        targetId: doc.id,
        currencyCode: (doc.currency || 'USD').toUpperCase(),
        reasonForPayment: `${doc.doc_number} · ${rail.label} payment`,
        phone: phone.trim() || undefined,
        fullName: doc.customer_name || undefined,
      });
      if (!created.intentId || !created.statusToken) {
        setError('The payment provider did not return a trackable reference.');
        return;
      }
      const createdMeta = pickRailMeta(created);
      setIntent({
        id: created.intentId,
        token: created.statusToken,
        reference: created.referenceNumber,
        method: rail.key,
        amount: created.amount || requestAmount,
        ...createdMeta,
        requiresPin: createdMeta.requiresPin || rail.key === 'omari',
      });
      setStatusState('PENDING');
      setStatusText(initialWaitingText(rail.key));
      setPhase('waiting');
    } catch (e) {
      // A duplicate request for the same invoice/amount hands back the live
      // intent and its rail metadata: adopt it instead of pushing a second
      // prompt to the payer.
      const apiErr = e instanceof ApiError ? e : null;
      const liveIntentId = apiErr?.payload?.intentId;
      if (apiErr?.code === 'PAYMENT_PENDING' && typeof liveIntentId === 'string') {
        const payload = apiErr.payload || {};
        const token = typeof payload.statusToken === 'string' ? payload.statusToken : '';
        if (!token) {
          setError('A payment request for this invoice is already waiting. Try again in a moment.');
          return;
        }
        const liveMeta = pickRailMeta(payload as unknown as RailMetaSource);
        setIntent({
          id: liveIntentId,
          token,
          reference: typeof payload.referenceNumber === 'string' ? payload.referenceNumber : '',
          method: rail.key,
          amount: requestAmount,
          ...liveMeta,
          requiresPin: liveMeta.requiresPin || rail.key === 'omari',
        });
        setStatusState('PENDING');
        setStatusText(initialWaitingText(rail.key));
        setPhase('waiting');
      } else {
        setError(e instanceof Error ? e.message : 'Could not start the payment request');
      }
    } finally {
      setBusy(false);
    }
  };

  const authorizeDocumentOtp = async (otp: string): Promise<RailAuthResult> => {
    if (!intent) return { ok: false, retryable: false, message: 'No payment request is active.' };
    const active = intent;
    try {
      const res = await api.pesepayAuthorize({
        intentId: active.id,
        otp,
        token: active.token,
      });
      setIntent((prev) =>
        prev && prev.id === active.id
          ? { ...prev, otpSubmitted: true, reference: res.referenceNumber || prev.reference }
          : prev
      );
      setStatusState('PROCESSING');
      setStatusText("Code accepted. Waiting for O'mari to confirm the payment.");
      return { ok: true, status: res.status, message: res.message };
    } catch (e) {
      const message =
        e instanceof Error && e.message
          ? e.message
          : 'We could not authorize that payment. Please try again.';
      const apiErr = e instanceof ApiError ? e : null;
      if (!apiErr) return { ok: false, retryable: true, message };
      const retryable =
        apiErr.status === 503 || apiErr.payload?.retryable === true || apiErr.status >= 500;
      return { ok: false, retryable, message };
    }
  };

  const handleOtpTerminalFailure = (message: string) => {
    setIntent(null);
    setPhase('form');
    setError(message);
  };

  const submitManual = async () => {
    setBusy(true);
    setError('');
    try {
      const updated = await api.recordPayment(doc.id, {
        amount: Math.round(applied * 100) / 100,
        method,
        reference: reference.trim() || undefined,
        ...(method === 'cash' ? { cashTendered: tendered, change } : {}),
      });
      onSaved(updated);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Payment could not be recorded');
    } finally {
      setBusy(false);
    }
  };

  const cancelRequest = async () => {
    if (intent) {
      await api.documentPaymentCancel(intent.id, intent.token).catch(() => undefined);
    }
    setIntent(null);
    setPhase('form');
  };

  const intentIsOmari = intent ? isOmariRail(intent.method, intent.requiresPin) : false;
  const intentNeedsOtp = Boolean(intent && intentIsOmari && !intent.otpSubmitted);
  const stateClass = intentNeedsOtp
    ? 'live'
    : statusState === 'SUCCESS'
      ? 'ok'
      : statusState === 'FAILED'
        ? 'bad'
        : statusState === 'PROCESSING'
          ? 'live'
          : 'warn';
  const statusLabel = intentNeedsOtp
    ? 'Code needed'
    : statusState === 'PROCESSING'
      ? 'Awaiting approval'
      : statusState === 'SUCCESS'
        ? 'Confirmed'
        : 'Request sent';
  const waitingText = intentIsOmari
    ? intentNeedsOtp
      ? intent?.instructions ||
        "The customer receives a 6-digit code by SMS. Enter it above to authorize the payment."
      : "Code accepted. Waiting for O'mari to confirm the payment."
    : statusText;
  const elapsedLabel = `${Math.floor(elapsed / 60)}:${String(elapsed % 60).padStart(2, '0')}`;
  const docKind = doc.doc_type === 'quotation' ? 'Quotation' : 'Invoice';

  return (
    <Modal
      onClose={onCancel}
      cardClassName="up-card up-pay"
      backdropClassName="up-backdrop"
      ariaLabel="Record payment"
      dismissible={phase === 'form'}
    >
      <header className="up-head">
        <div>
          <span className="up-eyebrow">SECURE PAYMENT · PREYONE PAYMENT</span>
          <h3 className="modal-title">Record payment</h3>
          <p className="up-sub">
            {docKind} {doc.doc_number} · {money(balance)} outstanding
          </p>
        </div>
        <button className="up-close" type="button" onClick={onCancel} aria-label="Close">
          <Icon name="close" />
        </button>
      </header>

      {phase === 'form' && (
        <>
          <div className="up-section-title">Payment amount</div>
          <div className="up-fields up-pay-fields">
            <label className="field">
              <span>{method === 'cash' ? `Cash tendered (${currencyCode})` : `Amount (${currencyCode})`}</span>
              <input
                className="input"
                type="number"
                min="0"
                step="0.01"
                value={amount}
                autoFocus
                onChange={(e) => setAmount(e.target.value)}
              />
            </label>
          </div>

          {exceedsBalance && (
            <div className="banner error" role="alert">
              Amount exceeds the balance due of {money(balance)}.
            </div>
          )}

          {method === 'cash' && (
            <>
              {change > 0 && (
                <div className="change-box">
                  <span className="lbl">CHANGE</span>
                  <span className="amt">{money(change)}</span>
                </div>
              )}
              {balance > 0 && (
                <div className="quick-amts">
                  {quickAmounts.map((v) => (
                    <button key={v} type="button" onClick={() => setAmount(v.toFixed(2))}>
                      {money(v)}
                    </button>
                  ))}
                </div>
              )}
            </>
          )}

          <div className="up-section-title">Choose a payment method</div>
          <div className="up-rails" role="tablist" aria-label="Mobile money">
            {RAILS.map((r) => (
              <button
                key={r.key}
                type="button"
                role="tab"
                aria-selected={method === r.key}
                aria-label={r.label}
                title={r.label}
                className={`up-rail${method === r.key ? ' selected' : ''}`}
                onClick={() => {
                  setMethod(r.key);
                  setManual(false);
                  setError('');
                }}
              >
                <img className="up-rail-logo" src={r.logo} alt={r.label} />
                <span className="up-rail-check" aria-hidden>
                  ✓
                </span>
              </button>
            ))}
          </div>

          <div className="up-currency">
            <span>Other methods</span>
            <div className="method-tabs" role="group" aria-label="Other methods">
              {OTHERS.map((o) => (
                <button
                  key={o.key}
                  type="button"
                  className={method === o.key ? 'on' : ''}
                  aria-pressed={method === o.key}
                  onClick={() => {
                    setMethod(o.key);
                    setManual(false);
                    setError('');
                  }}
                >
                  {o.label}
                </button>
              ))}
            </div>
          </div>

          {rail && (
            <div className="up-fields up-pay-fields up-rail-fields">
              <label className="field">
                <span>{rail.label} number</span>
                <input
                  className="input"
                  value={phone}
                  placeholder={rail.phone ? '+263 77 123 4567' : 'Mobile money number'}
                  onChange={(e) => setPhone(e.target.value)}
                />
              </label>
              {manual && (
                <label className="field">
                  <span>Approval code</span>
                  <input
                    className="input"
                    value={reference}
                    placeholder="e.g. 8H3K2M"
                    onChange={(e) => setReference(e.target.value)}
                  />
                </label>
              )}
            </div>
          )}

          {rail && !manual && (
            <p className="pay-rail-hint">
              A prompt is pushed to the customer's phone. The invoice is only marked paid once the provider confirms.
            </p>
          )}

          {error && (
            <div className="banner error" role="alert">
              {error}
            </div>
          )}

          <div className="up-summary">
            <span>
              {methodLabel} · {doc.doc_number}
            </span>
            <strong>{money(applied)}</strong>
          </div>

          {rail && !manual && (
            <>
              <button className="pay-submit" type="button" disabled={!canSubmit || busy} onClick={() => void requestPayment()}>
                {busy ? 'Sending request…' : `Send ${rail.label} request`}
              </button>
              <button className="link-btn" type="button" onClick={() => setManual(true)}>
                Record an approval code manually
              </button>
            </>
          )}
          {rail && manual && (
            <>
              <button className="pay-submit" type="button" disabled={!canSubmit || busy} onClick={() => void submitManual()}>
                {busy ? 'Recording…' : 'Record manual payment'}
              </button>
              <button className="link-btn" type="button" onClick={() => setManual(false)}>
                Back to live payment request
              </button>
            </>
          )}
          {!rail && (
            <button className="pay-submit" type="button" disabled={!canSubmit || busy} onClick={() => void submitManual()}>
              {busy ? 'Recording…' : `Record ${money(applied)} payment`}
            </button>
          )}

          <p className="up-secure">
            <Icon name="lock" /> Secure payment by Preyone. The invoice is only marked paid once the payment is
            confirmed.
          </p>
        </>
      )}

      {phase === 'waiting' && intent && (
        <>
          <div className="up-summary">
            <span>
              {RAILS.find((r) => r.key === intent.method)?.label || methodLabel} · {doc.doc_number}
            </span>
            <strong>{money(intent.amount)}</strong>
          </div>
          <div className="up-stage" aria-live="polite">
            <span className={`pay-chip ${stateClass}`}>{statusLabel}</span>
            <div className="pay-radar" aria-hidden>
              <i />
              <i />
              <i />
            </div>
            <h4>{intentNeedsOtp ? "Enter the O'mari SMS code" : 'Waiting for confirmation'}</h4>
            <p>{waitingText}</p>
            <PaymentRailAuth
              rail={intent.method}
              resetKey={intent.id}
              authorizationCode={intent.authorizationCode}
              qrImage={intent.qrImage}
              requiresPin={intent.requiresPin}
              instructions={intent.instructions}
              otpSubmitted={intent.otpSubmitted}
              onAuthorize={authorizeDocumentOtp}
              onTerminalFailure={handleOtpTerminalFailure}
            />
            <div className="up-ref">
              <span>Reference</span>
              <strong>{intent.reference}</strong>
            </div>
            <div className="up-ref">
              <span>Elapsed</span>
              <strong>{elapsedLabel}</strong>
            </div>
            <div className="up-actions">
              <button type="button" className="secondary-btn" onClick={() => void check(intent.id, intent.token)}>
                Check status now
              </button>
              <button type="button" className="ghost-btn" onClick={() => void cancelRequest()}>
                Cancel request
              </button>
            </div>
          </div>
          {error && (
            <div className="banner error" role="alert">
              {error}
            </div>
          )}
        </>
      )}
    </Modal>
  );
}
