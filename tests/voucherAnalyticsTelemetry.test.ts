import { describe, it, expect } from 'vitest';
import { summarizeConsumptionTelemetry } from '../src/routes/voucherAnalytics';

/**
 * Fleet-wide telemetry totals behind `summary.telemetry` on
 * GET /api/admin/voucher-analytics. The Consumption tab and the WiFi
 * Dashboard live-quota tile both read these numbers, so they must match:
 * capped and unlimited usage split, unknown-usage rows excluded (never
 * counted as zero), and no overall % without a capped allocation.
 */
function row(overrides: Record<string, unknown> = {}) {
  return {
    usedMB: 100,
    totalMB: 1000,
    usageKnown: true,
    activeDevices: 0,
    onlineNow: false,
    ...overrides,
  } as any;
}

describe('summarizeConsumptionTelemetry', () => {
  it('totals capped + unlimited usage across all devices', () => {
    const t = summarizeConsumptionTelemetry([
      row({ usedMB: 1000, activeDevices: 2 }),
      row({ usedMB: 960 }),
      row({ usedMB: 850 }),
      row({ usedMB: 100 }),
      row({ usedMB: 2048, totalMB: null, activeDevices: 1 }),
    ]);
    expect(t).toMatchObject({
      known: true,
      knownCount: 5,
      totalUsedMB: 4958,
      cappedUsedMB: 2910,
      unlimitedUsedMB: 2048,
      cappedAllocatedMB: 4000,
      remainingMB: 1090,
      overallPct: 72.8,
      onlineDevices: 3,
    });
  });

  it('excludes rows with unknown live usage instead of counting them as zero', () => {
    const t = summarizeConsumptionTelemetry([
      row({ usedMB: 100 }),
      row({ usedMB: 9999, totalMB: 9999, usageKnown: false }),
    ]);
    expect(t.known).toBe(true);
    expect(t.knownCount).toBe(1);
    expect(t.totalUsedMB).toBe(100);
    expect(t.cappedAllocatedMB).toBe(1000);
  });

  it('reports unknown (not 0 MB) when no row has known usage', () => {
    expect(summarizeConsumptionTelemetry([])).toMatchObject({
      known: false, knownCount: 0, totalUsedMB: 0, overallPct: null, remainingMB: null,
    });
    expect(summarizeConsumptionTelemetry([
      row({ usedMB: null, totalMB: null, usageKnown: false }),
    ]).known).toBe(false);
  });

  it('has no overall percentage when nothing is capped', () => {
    const t = summarizeConsumptionTelemetry([
      row({ usedMB: 500, totalMB: null }),
      row({ usedMB: 250, totalMB: 0 }),
    ]);
    expect(t.totalUsedMB).toBe(750);
    expect(t.unlimitedUsedMB).toBe(750);
    expect(t.cappedAllocatedMB).toBe(0);
    expect(t.overallPct).toBeNull();
    expect(t.remainingMB).toBeNull();
  });

  it('clamps remaining at zero when capped bundles are over-used', () => {
    const t = summarizeConsumptionTelemetry([row({ usedMB: 1200, totalMB: 1000 })]);
    expect(t.remainingMB).toBe(0);
    expect(t.overallPct).toBe(120);
  });
});
