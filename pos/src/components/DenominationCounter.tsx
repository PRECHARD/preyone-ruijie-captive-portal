import { formatMoney } from '../utils/money';

/** Notes/coins accepted at the till, largest first. */
export const DENOMINATIONS = [100, 50, 20, 10, 5, 2, 1];

export type DenomCounts = Record<number, string>;

export function emptyCounts(): DenomCounts {
  return {};
}

/** Greedy breakdown used by the float presets (200 = 2×100, …). */
export function countsForTotal(total: number): DenomCounts {
  let remaining = Math.round((Number(total) || 0) * 100) / 100;
  const counts: DenomCounts = {};
  for (const denom of DENOMINATIONS) {
    const n = Math.floor(remaining / denom);
    if (n > 0) {
      counts[denom] = String(n);
      remaining = Math.round((remaining - n * denom) * 100) / 100;
    }
  }
  return counts;
}

export function denominationTotal(counts: DenomCounts): number {
  return (
    Math.round(
      DENOMINATIONS.reduce((sum, d) => sum + d * (Number(counts[d]) || 0), 0) * 100
    ) / 100
  );
}

/**
 * Count-the-drawer entry: one quantity per denomination, summed live.
 * Controlled by the parent (shift open float / blind cash-up count) so the
 * same widget serves both flows without duplicating maths.
 */
export default function DenominationCounter({
  counts,
  onCountsChange,
  currency = 'USD',
}: {
  counts: DenomCounts;
  onCountsChange: (counts: DenomCounts) => void;
  currency?: string;
}) {
  const total = denominationTotal(counts);
  return (
    <div>
      <div className="denom-grid">
        {DENOMINATIONS.map((denom) => (
          <label className="denom-cell" key={denom}>
            <span>{formatMoney(denom, currency)}</span>
            <input
              type="number"
              min="0"
              step="1"
              inputMode="numeric"
              aria-label={`Count of ${formatMoney(denom, currency)} notes or coins`}
              value={counts[denom] ?? ''}
              placeholder="0"
              onChange={(e) =>
                onCountsChange({ ...counts, [denom]: e.target.value.replace(/[^0-9]/g, '') })
              }
            />
          </label>
        ))}
      </div>
      <div className="denom-total" role="status" aria-live="polite">
        <span>Counted total</span>
        <strong>{formatMoney(total, currency)}</strong>
      </div>
    </div>
  );
}
