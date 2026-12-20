import { useEffect, useMemo, useRef, useState } from 'react';
import { api, type PosDocument } from '../api';
import { cashChange, cashQuickAmounts } from '../utils/cashAmounts';
import { formatMoney } from '../utils/money';
import Icon from './Icon';
import Modal from './Modal';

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
  const [intent, setIntent] = useState<{ id: string; token: string; reference: string } | null>(null);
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
    setBusy(true);
    setError('');
    try {
      const created = await api.documentPaymentIntent({
        amount: Math.round(applied * 100) / 100,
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
      setIntent({ id: created.intentId, token: created.statusToken, reference: created.referenceNumber });
      setStatusState('PENDING');
      setStatusText('Prompt sent. Ask the customer to approve.');
      setPhase('waiting');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not start the payment request');
    } finally {
      setBusy(false);
    }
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

  const stateClass =
    statusState === 'SUCCESS' ? 'ok' : statusState === 'FAILED' ? 'bad' : statusState === 'PROCESSING' ? 'live' : 'warn';
  const statusLabel =
    statusState === 'PROCESSING'
      ? 'Awaiting approval'
      : statusState === 'SUCCESS'
        ? 'Confirmed'
        : 'Request sent';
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
              {rail?.label || methodLabel} · {doc.doc_number}
            </span>
            <strong>{money(applied)}</strong>
          </div>
          <div className="up-stage" aria-live="polite">
            <span className={`pay-chip ${stateClass}`}>{statusLabel}</span>
            <div className="pay-radar" aria-hidden>
              <i />
              <i />
              <i />
            </div>
            <h4>Waiting for confirmation</h4>
            <p>{statusText}</p>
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
