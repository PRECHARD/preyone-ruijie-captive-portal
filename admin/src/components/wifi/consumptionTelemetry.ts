import type { ConsumptionTelemetry, VoucherConsumptionRow } from '../../types/wifi';

/**
 * Shared fleet-wide telemetry for the voucher roster — the client mirror of
 * `summarizeConsumptionTelemetry` in `src/routes/voucherAnalytics.ts` (which
 * sends the same figures as `summary.telemetry`). Used by the Consumption
 * tab as a fallback for older responses, and by the WiFi Dashboard's live
 * quota, so both screens always show identical totals from one formula.
 */

export function fmtMB(mb: number | null): string {
  if (mb == null) return '—';
  if (mb >= 1024) return `${(mb / 1024).toFixed(mb >= 10240 ? 0 : 1)} GB`;
  return `${Math.round(mb)} MB`;
}

export function fmtPct(pct: number | null): string {
  if (pct == null) return '∞';
  return `${Math.round(pct * 10) / 10}%`;
}

/**
 * Pure: total data used across all devices/vouchers. Rows with unknown live
 * usage (`usageKnown === false`, the degraded local-only path) are excluded
 * rather than counted as zero. Unlimited bundles (no positive quota) only
 * ever add to the used side.
 */
export function summarizeConsumptionTelemetry(
  rows: Array<Pick<VoucherConsumptionRow, 'usedMB' | 'totalMB' | 'usageKnown' | 'activeDevices' | 'onlineNow'>>
): ConsumptionTelemetry {
  let knownCount = 0;
  let cappedUsedMB = 0;
  let cappedAllocatedMB = 0;
  let unlimitedUsedMB = 0;
  let onlineDevices = 0;
  for (const r of rows) {
    if (r.usageKnown === false) continue;
    knownCount += 1;
    const used = Number(r.usedMB) || 0;
    if (r.totalMB == null || !(Number(r.totalMB) > 0)) {
      unlimitedUsedMB += used;
    } else {
      cappedUsedMB += used;
      cappedAllocatedMB += Number(r.totalMB);
    }
    onlineDevices += r.activeDevices ?? (r.onlineNow ? 1 : 0);
  }
  return {
    known: knownCount > 0,
    knownCount,
    totalUsedMB: cappedUsedMB + unlimitedUsedMB,
    cappedUsedMB,
    unlimitedUsedMB,
    cappedAllocatedMB,
    remainingMB: cappedAllocatedMB > 0 ? Math.max(cappedAllocatedMB - cappedUsedMB, 0) : null,
    overallPct: cappedAllocatedMB > 0
      ? Math.round((cappedUsedMB / cappedAllocatedMB) * 1000) / 10
      : null,
    onlineDevices,
  };
}
