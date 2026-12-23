import { Router, Request, Response } from 'express';
import rateLimit from 'express-rate-limit';
import { pool } from '../db/pool';
import { requireAdminAuth } from '../middleware/adminAuth';
import { isRuijieCloudConfigured } from '../services/ruijieCloud';
import type { RuijieVoucher } from '../services/ruijieCloud';
import { getRuijieRoster } from '../services/ruijieRoster';
import type { RuijieRoster } from '../services/ruijieRoster';
import {
  DEFAULT_ALERT_THRESHOLDS,
  loadAlertThresholds,
  normalizeAlertThresholds,
  voucherPct,
} from '../services/voucherMonitorService';
import type { AlertThresholds } from '../services/voucherMonitorService';

/**
 * GET /api/admin/voucher-analytics — the data behind the
 * "Voucher Consumption & Status" tab (WiFi Vouchers section).
 *
 * One Ruijie roster pull (5 paged API calls at the API's 200-row page cap for
 * the ~834-voucher roster) joined in-memory with the local alert history, so
 * the tab can show dual-threshold status, live-ness and exactly how many 80/95
 * alerts each PIN has fired — without any new background sync. The tab uses a
 * shorter snapshot max-age (2 min) than idle background readers, so its rows
 * catch up with Ruijie quickly while still fitting the metered API budget.
 * Read-only; same auth as the rest of /api/admin.
 */
export const voucherAnalyticsRouter = Router();

voucherAnalyticsRouter.use(requireAdminAuth);

const analyticsLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 60,
  message: { error: 'Too many requests, please try again later.' },
  standardHeaders: true,
  legacyHeaders: false,
});
voucherAnalyticsRouter.use(analyticsLimiter);

export type ConsumptionStatus = 'ok' | 'low' | 'critical' | 'exhausted' | 'unlimited' | 'idle' | 'disabled' | 'expired';

/**
 * The Consumption tab is an operator's live view, so it accepts a ~2-minute
 * old snapshot even when the global idle roster TTL is set longer. One full
 * pull is 5 page requests at pageSize=200, which fits the metered minute
 * budget without exhausting the daily cap when left open all day.
 */
const CONSUMPTION_ROSTER_MAX_AGE_MS = 120_000;

interface AlertAggregate {
  t80: number;
  t95: number;
  lastAt: Date | null;
}

/** One row of the consumption table (mirrors admin/src/types/wifi.ts). */
export interface ConsumptionRow {
  code: string;
  packageName: string | null;
  holderName: string | null;
  holderPhone: string | null;
  priceAmount: number | null;
  usedMB: number | null;
  totalMB: number | null;
  pct: number | null;
  expiryTime: number | null;
  /** Latest renewal timestamp (epoch-ms) for recency sorting in the Consumption tab. */
  renewedAt?: number | string | Date | null;
  /**
   * When this cycle was activated: the local `vouchers.activated_at` (stamped
   * at renewal, so the current cycle's date — never the original first-ever
   * activation), falling back to Ruijie's roster login time for codes with no
   * local row yet. Null when the voucher has not been activated this cycle.
   */
  activatedAt?: number | string | Date | null;
  status: ConsumptionStatus;
  onlineNow: boolean;
  activeDevices: number;
  maxDevices: number | null;
  alertsSent: { t80: number; t95: number };
  lastAlertAt: Date | null;
  /** false when the row came from the local DB because the roster was unavailable. */
  usageKnown: boolean;
}

/**
 * Fleet-wide data totals for the roster — the single source of truth behind
 * both the Consumption tab telemetry tile and the WiFi Dashboard live quota,
 * so the two screens can never disagree. Mirrored by
 * `summarizeConsumptionTelemetry` in the admin SPA (fallback for older
 * responses that predate this field).
 */
export interface ConsumptionTelemetry {
  /** false when no row carries known live usage (roster offline/degraded). */
  known: boolean;
  knownCount: number;
  /** Capped + unlimited bytes consumed across every device/voucher, in MB. */
  totalUsedMB: number;
  cappedUsedMB: number;
  unlimitedUsedMB: number;
  /** Sum of quotas over capped bundles only (unlimited bundles have none). */
  cappedAllocatedMB: number;
  remainingMB: number | null;
  /** cappedUsed / cappedAllocated as a percentage (1dp); null without capped quotas. */
  overallPct: number | null;
  onlineDevices: number;
}

/**
 * Join a Ruijie roster with local holder details and alert history.
 * Extracted from the handler so the live path and the degraded path share the
 * same shapes; `alertsSent` keys are always present.
 */
async function buildLiveRows(
  vouchers: RuijieVoucher[],
  alertMap: Map<string, AlertAggregate>,
  thresholds: AlertThresholds = DEFAULT_ALERT_THRESHOLDS,
  now: number = Date.now()
): Promise<ConsumptionRow[]> {
  const codes = vouchers
    .map((v) => String(v.voucherCode ?? '').trim().toLowerCase())
    .filter(Boolean);
  const localByCode = new Map<string, { holderName: string | null; holderPhone: string | null; priceAmount: number | null; packageTier: string | null; renewedAt: string | Date | null; activatedAt: string | Date | null }>();
  if (codes.length > 0) {
    const { rows: localRows } = await pool.query(
      `SELECT lower(v.code) AS code, v.holder_name, v.holder_phone, v.price_amount, v.package_tier, v.activated_at,
              COALESCE(rn.renewal_count, 0) AS renewal_count, rn.last_renewed_at
         FROM vouchers v
         LEFT JOIN LATERAL (
           SELECT COUNT(*)::int AS renewal_count, MAX(s.sold_at) AS last_renewed_at
             FROM sales s
            WHERE s.voucher_id = v.id AND s.sale_type = 'renewal' AND s.voided_at IS NULL
         ) rn ON TRUE
        WHERE lower(v.code) = ANY($1::text[]) AND v.deleted_at IS NULL`,
      [[...new Set(codes)]]
    );
    for (const row of localRows) {
      localByCode.set(String(row.code), {
        holderName: row.holder_name ?? null,
        holderPhone: row.holder_phone ?? null,
        priceAmount: row.price_amount == null ? null : Number(row.price_amount),
        packageTier: row.package_tier ?? null,
        renewedAt: row.last_renewed_at ?? null,
        activatedAt: row.activated_at ?? null,
      });
    }
  }

  const built = vouchers.map((v): ConsumptionRow => {
    const pct = voucherPct(v);
    const code = v.voucherCode || '';
    const local = localByCode.get(code.toLowerCase());
    const alerts = alertMap.get(code) || { t80: 0, t95: 0, lastAt: null };
    return {
      code,
      packageName: v.packageName ?? local?.packageTier ?? null,
      holderName: local?.holderName ?? null,
      holderPhone: local?.holderPhone ?? null,
      priceAmount: local?.priceAmount ?? null,
      usedMB: v.usedQuotaMb ?? null,
      totalMB: v.quotaMb ?? null,
      pct: pct == null ? null : Math.round(pct * 10) / 10,
      expiryTime: v.expiryTime ?? null,
      renewedAt: local?.renewedAt ?? null,
      // Local activated_at is cycle-scoped (stamped at renewal); the roster's
      // loginTime is only a fallback for codes with no local activation yet.
      activatedAt: local?.activatedAt ?? (v.loginTime ? new Date(v.loginTime).toISOString() : null),
      status: consumptionStatus(v, pct, now, thresholds, v.currentClients ?? null),
      onlineNow: (v.currentClients ?? 0) > 0,
      activeDevices: Math.max(0, Math.trunc(Number(v.currentClients ?? 0))),
      maxDevices: Number.isFinite(Number(v.maxClients)) && Number(v.maxClients) > 0
        ? Math.trunc(Number(v.maxClients))
        : null,
      alertsSent: { t80: alerts.t80, t95: alerts.t95 },
      lastAlertAt: alerts.lastAt,
      usageKnown: true,
    };
  });

  // Depleted + expired codes are dead stock: drop them from the live table
  // instead of letting them pile up at the bottom month after month.
  return sortConsumptionRows(built.filter((row) => !isDrainedAndExpired(row, now)));
}

/**
 * Pure: a voucher whose data bundle is spent (100%) AND whose expiry has
 * passed. Those rows are removed from the Consumption tab automatically —
 * they are neither actionable (nothing left to upsell) nor live (expired).
 */
export function isDrainedAndExpired(
  row: { pct: number | null; expiryTime?: number | null },
  now: number = Date.now()
): boolean {
  const pct = row.pct == null ? null : Number(row.pct);
  if (pct == null || !Number.isFinite(pct) || pct < 100) return false;
  const expiry = Number(row.expiryTime);
  return Number.isFinite(expiry) && expiry > 0 && expiry <= now;
}

/**
 * Pure: map a roster row + pct onto the tab's status taxonomy.
 *
 * Ruijie status 3 means "expired/finished" in the cloud console. It covers
 * both timely expiry and early exhaustion (quota/time finished while the
 * printed expiry timestamp is still in the future, e.g. mcx623).
 * When the expiry timestamp has NOT passed yet, the truthful display is
 * DRAINED (exhausted), not CRIT 95% and not EXPIRED — matching mcx623.
 */
export function consumptionStatus(
  v: {
    quotaMb?: number;
    usedQuotaMb?: number;
    disableStatus?: number;
    expiryTime?: number;
    /** Ruijie cloud lifecycle status: 1=unused, 2=activated, 3=expired/finished. */
    status?: string | number;
    timePeriodMin?: number;
    usedTimeMin?: number;
  },
  pct: number | null,
  now: number = Date.now(),
  thresholds: AlertThresholds = DEFAULT_ALERT_THRESHOLDS,
  currentClients: number | null = null
): ConsumptionStatus {
  const expiry = Number(v.expiryTime);
  if (Number.isFinite(expiry) && expiry > 0 && expiry <= now) return 'expired';
  if (v.disableStatus != null && Number(v.disableStatus) !== 0) return 'disabled';
  // Ruijie marks a voucher finished (status 3) as soon as its bundle/period is
  // spent, even though its expiry timestamp can still be in the future. Its
  // counters sometimes lag at 96%+ while the cloud already says finished.
  if (String(v.status ?? '').trim() === '3') return 'exhausted';
  // The time allowance can be spent before the cloud flips status to 3, and a
  // capped bundle can be spent before the byte counter catches up. Both are
  // DRAINED while the expiry timestamp is still in the future.
  const periodMin = Number(v.timePeriodMin);
  const usedTimeMin = Number(v.usedTimeMin);
  if (
    Number.isFinite(periodMin) && periodMin > 0 &&
    Number.isFinite(usedTimeMin) && usedTimeMin >= periodMin
  ) {
    return 'exhausted';
  }
  if (pct == null) return 'unlimited';
  if (pct >= 100) return 'exhausted';
  const { warn, critical } = normalizeAlertThresholds(thresholds);
  if (pct >= critical) return 'critical';
  if (pct >= warn) return 'low';
  if (pct > 0) return 'ok';
  // 0% used but a device is actually online (e.g. renewed + re-activated and
  // not yet metered): this is a live, healthy voucher, not dead stock. Calling
  // it 'idle' buried freshly activated renewals at the bottom of the tab.
  if (currentClients != null && Number(currentClients) > 0) return 'ok';
  return 'idle';
}

/**
 * The five-tier hierarchy the Consumption tab renders, in order:
 *
 *   1. `critical`/`low` — quota usage at 80%+ (critical at 95%+). Needs an
 *      upsell now, so it always sits on top.
 *   2. `exhausted` — quota-bound bundle fully consumed (100%).
 *   3. `ok` — healthy capped vouchers.
 *   4. `unlimited` — uncapped bundles. No depletion risk, but they are live
 *      sessions, so they sit directly below OK and above inactive stock.
 *   5. `idle`/`disabled`/`expired` — dead stock, always at the bottom.
 *
 * Kept byte-for-byte in step with `consumptionTier` in
 * `admin/src/components/wifi/VoucherConsumptionTab.tsx`.
 */
export function consumptionTier(status: ConsumptionStatus): number {
  switch (status) {
    case 'critical':
    case 'low':
      return 0;
    case 'exhausted':
      return 1;
    case 'ok':
      return 2;
    case 'unlimited':
      return 3;
    case 'idle':
    case 'disabled':
    case 'expired':
    default:
      return 4;
  }
}

/** Dead-stock sub-rank inside the last tier: idle -> disabled -> expired. */
function deadRank(status: ConsumptionStatus): number {
  if (status === 'idle') return 0;
  if (status === 'disabled') return 1;
  if (status === 'expired') return 2;
  return 0;
}

/**
 * Five-tier, urgency-first ordering for the consumption table (pure,
 * unit-tested).
 *
 * Tier order is fixed (critical/low -> drained -> ok -> unlimited -> dead).
 * Inside a tier, vouchers with a live client come first — an online code is the
 * one an operator is being asked about right now — then higher pct, then PIN
 * ascending for a stable order. Dead stock keeps its idle -> disabled ->
 * expired order so a cancelled high-usage code never climbs into the live rows.
 */
export function sortConsumptionRows<T extends {
  status: ConsumptionStatus;
  pct: number | null;
  code: string;
  onlineNow?: boolean;
}>(rows: T[]): T[] {
  return [...rows].sort((a, b) => {
    const byTier = consumptionTier(a.status) - consumptionTier(b.status);
    if (byTier !== 0) return byTier;
    const byDead = deadRank(a.status) - deadRank(b.status);
    if (byDead !== 0) return byDead;
    const aOnline = a.onlineNow === true ? 1 : 0;
    const bOnline = b.onlineNow === true ? 1 : 0;
    if (aOnline !== bOnline) return bOnline - aOnline;
    const ap = a.pct ?? -1;
    const bp = b.pct ?? -1;
    if (bp !== ap) return bp - ap;
    return a.code.localeCompare(b.code);
  });
}

/**
 * Pure: fleet-wide telemetry totals over consumption rows. Rows with unknown
 * live usage (`usageKnown === false`, the degraded local-only path) are
 * excluded rather than counted as zero, so a roster outage reads "unknown"
 * instead of a fake 0 MB. Unlimited bundles (no positive quota) only ever
 * add to the used side.
 */
export function summarizeConsumptionTelemetry(
  rows: Array<Pick<ConsumptionRow, 'usedMB' | 'totalMB' | 'usageKnown' | 'activeDevices' | 'onlineNow'>>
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

voucherAnalyticsRouter.get('/', async (req: Request, res: Response) => {
  const live = isRuijieCloudConfigured();
  // Configured alert thresholds drive the low/critical taxonomy as well as the
  // push sweep, so the badge an operator sees matches the alert they receive.
  const thresholds = await loadAlertThresholds();
  const forceRefresh = req.query.refresh === '1' || req.query.refresh === 'true';
  let roster: RuijieRoster | null = null;
  if (live) {
    try {
      roster = await getRuijieRoster({
        background: false,
        maxAgeMs: CONSUMPTION_ROSTER_MAX_AGE_MS,
        forceRefresh,
      });
    } catch (err) {
      // Ruijie is unreachable and we have never cached a roster. Fall through
      // to the local vouchers table: the tab must still list the PINs instead
      // of collapsing to a "ruijie_unavailable" empty state.
      console.error('[voucher-analytics] roster unavailable, using local vouchers', err);
    }
  }

  // Alert history aggregate — one query for the whole tab.
  const { rows: alertRows } = await pool.query(
    `SELECT voucher_code, tier, COUNT(*)::int AS hits, MAX(created_at) AS last_at
     FROM voucher_alert_events
     WHERE created_at > NOW() - INTERVAL '30 days'
     GROUP BY voucher_code, tier`
  );
  const alertMap = new Map<string, { t80: number; t95: number; lastAt: Date | null }>();
  for (const row of alertRows) {
    const entry = alertMap.get(row.voucher_code) || { t80: 0, t95: 0, lastAt: null as Date | null };
    if (Number(row.tier) === 95) entry.t95 += Number(row.hits);
    else entry.t80 += Number(row.hits);
    const last = row.last_at ? new Date(row.last_at) : null;
    if (last && (!entry.lastAt || last > entry.lastAt)) entry.lastAt = last;
    alertMap.set(row.voucher_code, entry);
  }

  let rows: ConsumptionRow[];

  if (roster) {
    rows = await buildLiveRows(roster.vouchers, alertMap, thresholds);
  } else {
    // Local-only view: every PIN we know about, with usage unknown. Fields the
    // Ruijie roster normally supplies (used/total/pct/devices) stay null so the
    // UI renders "—" rather than inventing numbers.
    const { rows: localRows } = await pool.query(
      `SELECT v.code, v.package_tier, v.holder_name, v.holder_phone, v.price_amount, v.expires_at, v.is_disabled, v.activated_at,
              COALESCE(rn.renewal_count, 0) AS renewal_count,
              rn.last_renewed_at
         FROM vouchers v
         LEFT JOIN LATERAL (
           SELECT COUNT(*)::int AS renewal_count, MAX(s.sold_at) AS last_renewed_at
             FROM sales s
            WHERE s.voucher_id = v.id AND s.sale_type = 'renewal' AND s.voided_at IS NULL
         ) rn ON TRUE
        WHERE v.deleted_at IS NULL
        ORDER BY COALESCE(rn.last_renewed_at, v.created_at) DESC
        LIMIT 500`
    );
    const now = Date.now();
    rows = sortConsumptionRows(localRows.map((v: any) => {
      const code = String(v.code ?? '');
      const expiry = v.expires_at ? new Date(v.expires_at).getTime() : null;
      const status: ConsumptionStatus = v.is_disabled
        ? 'disabled'
        : expiry != null && Number.isFinite(expiry) && expiry <= now
          ? 'expired'
          : 'idle';
      const alerts = alertMap.get(code) || { t80: 0, t95: 0, lastAt: null as Date | null };
      return {
        code,
        packageName: v.package_tier ?? null,
        holderName: v.holder_name ?? null,
        holderPhone: v.holder_phone ?? null,
        priceAmount: v.price_amount == null ? null : Number(v.price_amount),
        usedMB: null,
        totalMB: null,
        pct: null,
        expiryTime: expiry,
        renewedAt: v.last_renewed_at ?? null,
        activatedAt: v.activated_at ?? null,
        status,
        onlineNow: false,
        activeDevices: 0,
        maxDevices: null,
        alertsSent: { t80: alerts.t80, t95: alerts.t95 },
        lastAlertAt: alerts.lastAt,
        usageKnown: false,
      };
    }));
  }

  const summary = {
    total: rows.length,
    ok: 0, low: 0, critical: 0, exhausted: 0, unlimited: 0, idle: 0, disabled: 0, expired: 0,
    // Fleet-wide totals (all devices) — read by both the Consumption tab and
    // the WiFi Dashboard live-quota tile so they always match.
    telemetry: summarizeConsumptionTelemetry(rows),
  };
  for (const row of rows) summary[row.status] += 1;

  const degraded = live && !roster;
  res.json({
    generatedAt: new Date(),
    live,
    stale: roster?.stale ?? false,
    rosterFetchedAt: roster?.fetchedAt ?? null,
    degraded,
    warning: degraded
      ? 'Ruijie Cloud is temporarily unavailable or rate-limiting us, so live usage is paused. Showing local vouchers — PINs and holders are current, usage will refresh automatically.'
      : null,
    thresholds: { warn: thresholds.warn, critical: thresholds.critical },
    summary,
    rows,
  });
});

