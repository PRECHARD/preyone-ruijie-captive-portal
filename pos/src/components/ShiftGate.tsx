import { useEffect, useState } from 'react';
import { formatMoney } from '../utils/money';
import { api, type Shift } from '../api';
import DenominationCounter, {
  countsForTotal,
  denominationTotal,
  emptyCounts,
  type DenomCounts,
} from './DenominationCounter';

export default function ShiftGate({
  onOpened,
  onError,
}: {
  onOpened: (shift: Shift) => void;
  onError: (message: string) => void;
}) {
  const [counts, setCounts] = useState<DenomCounts>(emptyCounts);
  const [busy, setBusy] = useState(false);
  const [currency, setCurrency] = useState('USD');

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
  const floatTotal = denominationTotal(counts);

  const open = async () => {
    setBusy(true);
    try {
      const shift = await api.openShift(floatTotal);
      onOpened(shift);
    } catch (e) {
      onError(e instanceof Error ? e.message : 'Could not open shift');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="center-card">
      <h2>Open your shift</h2>
      <p className="hint">Count the cash in the drawer by denomination to start selling.</p>
      <div className="denom-presets" role="group" aria-label="Float presets">
        {[0, 50, 100, 200].map((preset) => (
          <button
            key={preset}
            type="button"
            className="ghost-btn small"
            onClick={() => setCounts(countsForTotal(preset))}
          >
            {formatMoney(preset, currency)} float
          </button>
        ))}
      </div>
      <DenominationCounter counts={counts} onCountsChange={setCounts} currency={currency} />
      <button className="primary-btn" disabled={busy} onClick={open}>
        {busy ? 'Opening…' : `Open shift${floatTotal > 0 ? ` · ${formatMoney(floatTotal, currency)}` : ''}`}
      </button>
    </div>
  );
}
