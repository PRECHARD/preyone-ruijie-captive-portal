import { useEffect, useState } from 'react';
import { api, type MethodTotal, type Shift } from '../api';
import { formatMoney } from '../utils/money';
import Modal from './Modal';
import DenominationCounter, {
  denominationTotal,
  emptyCounts,
  type DenomCounts,
} from './DenominationCounter';

export default function XReportModal({
  shift,
  totals,
  onClose,
  onClosed,
  onError,
}: {
  shift: Shift;
  totals: MethodTotal[];
  onClose: () => void;
  onClosed: () => void;
  onError: (message: string) => void;
}) {
  const [stage, setStage] = useState<'view' | 'closing' | 'closed'>('view');
  const [counts, setCounts] = useState<DenomCounts>(emptyCounts);
  const [countTouched, setCountTouched] = useState(false);
  const countedTotal = denominationTotal(counts);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<Shift | null>(null);
  const [currency, setCurrency] = useState('USD');
  const money = (n: number): string => formatMoney(n, currency);

  useEffect(() => {
    let alive = true;
    api
      .company()
      .then((c) => {
        if (alive && c.currency) setCurrency(c.currency);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, []);

  const cashTotal = Number(totals.find((t) => t.method === 'cash')?.total || 0);
  const expectedCash = (Number(shift.opening_float) || 0) + cashTotal;

  const doClose = async () => {
    setBusy(true);
    try {
      const data = await api.closeShift(countedTotal);
      // Drawer audit: record the cash-up kick with the exact ESC/POS bytes so
      // the close event reconciles against the shift record. Best-effort.
      api.drawerAudit({ event: 'close', shiftId: shift.id }).catch(() => {});
      setResult(data.shift);
      setStage('closed');
    } catch (e) {
      onError(e instanceof Error ? e.message : 'Could not close shift');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      onClose={onClose}
      dismissible={stage === 'view'}
      closeOnEscape={stage === 'view'}
      ariaLabel="X-Report for the current shift"
    >
        {stage === 'view' && (
          <>
            <h3 className="modal-title">X-Report · current shift</h3>
            <div style={{ fontSize: '0.78rem', color: 'var(--muted)', marginBottom: '0.8rem' }}>
              Opened {new Date(shift.opened_at).toLocaleString('en-GB', { hourCycle: 'h23', day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' })}
            </div>

            <div className="x-report-row"><span>Opening float</span><strong>{money(shift.opening_float)}</strong></div>
            {totals.map((t) => (
              <div className="x-report-row" key={t.method}>
                <span className="receipt-muted">{t.method} ({t.count})</span>
                <span>{money(t.total)}</span>
              </div>
            ))}
            <hr className="r-rule" />
            <div className="x-report-row">
              <span><strong>Cash expected in drawer</strong></span>
              <strong>{money(expectedCash)}</strong>
            </div>

            <button className="primary-btn" onClick={() => setStage('closing')}>Close shift (Z)</button>
            <button className="secondary-btn" onClick={onClose}>Back to till</button>
          </>
        )}

        {stage === 'closing' && (
          <>
            <h3 className="modal-title">Cash-up</h3>
            <p className="hint">
              Blind count — count the drawer and enter the actual cash total.
              The expected figure stays hidden until you confirm, so the count
              is honest.
            </p>
            <p className="hint">Count by denomination — the total builds itself.</p>
            <DenominationCounter
              counts={counts}
              currency={currency}
              onCountsChange={(next) => {
                setCounts(next);
                setCountTouched(true);
              }}
            />
            <button className="primary-btn" disabled={busy || !countTouched} onClick={doClose}>
              {busy ? 'Closing…' : 'Confirm close'}
            </button>
            <button className="secondary-btn" onClick={() => setStage('view')}>Back</button>
          </>
        )}

        {stage === 'closed' && result && (
          <>
            <h3 className="modal-title">Shift closed</h3>
            <div className="x-report-row"><span>Expected cash</span><strong>{money(result.expected_cash ?? 0)}</strong></div>
            <div className="x-report-row"><span>Counted cash</span><strong>{money(result.counted_cash ?? 0)}</strong></div>
            <hr className="r-rule" />
            <div
              className={`change-box ${Math.abs(result.variance ?? 0) > 0.005 ? 'due' : ''}`}
              style={{ margin: 0 }}
            >
              <span className="lbl">VARIANCE</span>
              <span className="amt">{money(result.variance ?? 0)}</span>
            </div>
            <p className="hint" role="status">
              {(result.variance ?? 0) > 0.005
                ? `The drawer holds ${money(result.variance ?? 0)} more than expected — check for a payment recorded against the wrong shift or an unrecorded payout in reverse.`
                : (result.variance ?? 0) < -0.005
                  ? `The drawer is ${money(Math.abs(result.variance ?? 0))} short. Check the payout/drawer-kick audit in Settings before signing off a shortage.`
                  : 'The drawer balances exactly with the expected cash.'}
            </p>
            <button className="primary-btn" onClick={onClosed}>Done</button>
          </>
        )}
    </Modal>
  );
}
