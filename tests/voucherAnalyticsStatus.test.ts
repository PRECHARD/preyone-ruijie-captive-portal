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
