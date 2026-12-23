import { describe, it, expect } from 'vitest';
import { consumptionStatus } from '../src/routes/voucherAnalytics';

/**
 * Consumption-tab status for a renewed + re-activated voucher.
 *
 * Renewal resets the Ruijie usage counters, so a voucher the customer is
 * actively using again sits at 0% until traffic is metered. With a live
 * client it must read 'ok' (active), not 'idle' (dead stock) — otherwise
 * freshly renewed, in-use PINs sink to the bottom of the tab.
 */
describe('consumptionStatus with live clients', () => {
  const now = Date.parse('2026-12-09T12:00:00Z');
  const future = now + 86_400_000;

  it('reads ok at 0% when a device is online (renewed + activated)', () => {
    expect(consumptionStatus({ expiryTime: future }, 0, now, undefined, 1)).toBe('ok');
    expect(consumptionStatus({ expiryTime: future }, 0, now, undefined, 3)).toBe('ok');
  });

  it('stays idle at 0% with no live client', () => {
    expect(consumptionStatus({ expiryTime: future }, 0, now, undefined, 0)).toBe('idle');
    expect(consumptionStatus({ expiryTime: future }, 0, now, undefined, null)).toBe('idle');
    expect(consumptionStatus({ expiryTime: future }, 0, now)).toBe('idle');
  });

  it('keeps the existing taxonomy for metered and uncapped rows', () => {
    expect(consumptionStatus({ expiryTime: future }, 12.5, now, undefined, 0)).toBe('ok');
    expect(consumptionStatus({ expiryTime: future }, 85, now)).toBe('low');
    expect(consumptionStatus({ expiryTime: future }, 97, now)).toBe('critical');
    expect(consumptionStatus({ expiryTime: future }, 100, now)).toBe('exhausted');
    // Uncapped (pct null) stays 'unlimited' even with a live client.
    expect(consumptionStatus({ expiryTime: future }, null, now, undefined, 2)).toBe('unlimited');
  });

  it('expired/disableS still outrank live clients', () => {
    expect(consumptionStatus({ expiryTime: now - 1000 }, 0, now, undefined, 2)).toBe('expired');
    expect(
      consumptionStatus({ expiryTime: future, disableStatus: 1 }, 0, now, undefined, 2)
    ).toBe('disabled');
  });
});

/**
 * Ruijie reports status=3 ("expired/finished" in the console) as soon as the
 * bundle is spent, even while expiryTime is still in the future. That voucher
 * is DRAINED, not EXPIRED and not CRIT — same reading as mcx623.
 */
describe('consumptionStatus with Ruijie lifecycle status', () => {
  const now = Date.parse('2026-12-23T12:00:00Z');
  const future = now + 10 * 86_400_000;

  it('reads drained (exhausted) when Ruijie status is 3 before expiry', () => {
    expect(consumptionStatus({ expiryTime: future, status: '3' }, 96.5, now, undefined, 0)).toBe('exhausted');
    expect(consumptionStatus({ expiryTime: future, status: 3 }, 100, now, undefined, 0)).toBe('exhausted');
    expect(consumptionStatus({ expiryTime: future, status: '3' }, null, now, undefined, 0)).toBe('exhausted');
  });

  it('reads expired when status 3 has also passed its expiry timestamp', () => {
    expect(consumptionStatus({ expiryTime: now - 1000, status: '3' }, 100, now)).toBe('expired');
  });

  it('keeps disabled outranking status 3 until expiry passes', () => {
    expect(
      consumptionStatus({ expiryTime: future, status: '3', disableStatus: 1 }, 96.5, now)
    ).toBe('disabled');
  });

  it('reads drained when the time allowance is spent before expiry', () => {
    expect(
      consumptionStatus({ expiryTime: future, status: '2', timePeriodMin: 43200, usedTimeMin: 43200 }, 96.5, now)
    ).toBe('exhausted');
    expect(
      consumptionStatus({ expiryTime: future, status: '2', timePeriodMin: 43200, usedTimeMin: 30098 }, 96.5, now)
    ).toBe('critical');
  });

  it('keeps an active near-full voucher critical until Ruijie marks it finished', () => {
    // g65b6z live on 2026-12-23: status=2, 39519/40960 MB (96.5%), time and
    // expiry still remaining — it is not finished yet.
    expect(
      consumptionStatus(
        { expiryTime: future, status: '2', timePeriodMin: 43200, usedTimeMin: 30098 },
        96.5,
        now,
        undefined,
        0
      )
    ).toBe('critical');
  });
});
