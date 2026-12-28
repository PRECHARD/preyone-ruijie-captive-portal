export interface FupPlan {
  tierName: string;
  displayName: string;
  thresholdGB: number;
  cycleDays: number;
}

const GB_PER_MB = 1 / 1024;

export const FUP_COST_GUARD_USD_PER_GB = 0.15;

/**
 * Fair Usage Policy allowances for all unlimited (isUncapped) voucher tiers.
 * Threshold is cumulative upload+download usage recorded by Ruijie for the
 * voucher cycle (where 1 GB = 1,024 MB). Reaching it triggers a customer
 * notice and an admin/email alert; speed enforcement is manual in Ruijie.
 *
 * Algorithm (documented for auditability):
 *   A_price = price_usd * 5.0 GB/$   (conservative anchor from the four
 *            operator-confirmed monthly tiers, avg 5.29 GB/$).
 *   A_speed = speed_mbps * 0.43945 GB/h * 1 h/day * cycle_days.
 *   candidate = max(A_price, A_speed), rounded to a clean 5/10 GB step.
 *   guard: thresholdGB <= price_usd / 0.15  (floor $0.15 revenue/GB).
 * Device count is NOT multiplied (allowance is per voucher, shared across
 * the plan's devices) — matching PreFam/PreBizPlus parity.
 */
export const FUP_POLICY: readonly FupPlan[] = [
  // Weekly / daily
  { tierName: 'PreLinkPlus',     displayName: 'Weekly Unlimited', thresholdGB: 35,  cycleDays: 7 },
  { tierName: 'preStream_Daily', displayName: 'Stream Daily',     thresholdGB: 10,  cycleDays: 1 },
  // Monthly
  { tierName: 'PreCore',         displayName: 'PreCore',          thresholdGB: 80,  cycleDays: 30 },
  { tierName: 'prePromo_Monthly',displayName: 'Promo Monthly',    thresholdGB: 75,  cycleDays: 30 },
  { tierName: 'PreBizPlus',      displayName: 'PreBiz Plus',      thresholdGB: 120, cycleDays: 30 },
  { tierName: 'PreFam',          displayName: 'PreFam',           thresholdGB: 120, cycleDays: 30 },
  { tierName: 'PreBizPro',       displayName: 'PreBiz Pro',       thresholdGB: 150, cycleDays: 30 },
  { tierName: 'PreMax',          displayName: 'Monthly Pro',      thresholdGB: 200, cycleDays: 30 },
  { tierName: 'PreUltra',        displayName: 'Monthly Unlimited',thresholdGB: 250, cycleDays: 30 },
  { tierName: 'PreExecutive',    displayName: 'VIP Tier',         thresholdGB: 400, cycleDays: 30 },
] as const;

const ALIASES: Record<string, string> = {
  'precore': 'PreCore',
  'prebizplus': 'PreBizPlus',
  'prebiz plus': 'PreBizPlus',
  'business': 'PreBizPlus',
  'prefam': 'PreFam',
  'family pack': 'PreFam',
  'prebizpro': 'PreBizPro',
  'prebiz pro': 'PreBizPro',
  'business pro': 'PreBizPro',
  'premax': 'PreMax',
  'monthly pro': 'PreMax',
  'preultra': 'PreUltra',
  'monthly unlimited': 'PreUltra',
  'preexecutive': 'PreExecutive',
  'vip tier': 'PreExecutive',
  'prelinkplus': 'PreLinkPlus',
  'weekly unlimited': 'PreLinkPlus',
  'prestream_daily': 'preStream_Daily',
  'stream daily': 'preStream_Daily',
  'prepromo_monthly': 'prePromo_Monthly',
  'promo monthly': 'prePromo_Monthly',
};

function normTier(value: string | null | undefined): string {
  return String(value ?? '').trim().toLowerCase().replace(/\s+/g, ' ');
}

export function fupForTier(tierName: string | null | undefined): FupPlan | null {
  const n = normTier(tierName);
  if (!n) return null;
  const canonical = ALIASES[n] ?? ALIASES[n.replace(/[\s_-]+/g, '')] ?? null;
  if (canonical) {
    return FUP_POLICY.find((p) => p.tierName === canonical) ?? null;
  }
  // direct case-insensitive match on tierName
  return FUP_POLICY.find((p) => p.tierName.toLowerCase() === n) ?? null;
}

export function usedGBFromMB(usedMB: number | null | undefined): number | null {
  const n = Number(usedMB);
  if (!Number.isFinite(n) || n < 0) return null;
  return n * GB_PER_MB;
}

export function isFupReached(usedMB: number | null | undefined, thresholdGB: number): boolean {
  const gb = usedGBFromMB(usedMB);
  return gb != null && gb >= thresholdGB;
}

export function formatGB(gb: number | null | undefined): string {
  if (gb == null || !Number.isFinite(gb)) return '—';
  const v = Math.round(gb * 10) / 10;
  return Number.isInteger(v) ? String(v) : v.toFixed(1);
}

export interface FupStatus {
  tier: string;
  displayName: string;
  thresholdGB: number;
  cycleDays: number;
  usedGB: number | null;
  reached: boolean;
  url: string;
}

export function fupStatusFor(
  tierName: string | null | undefined,
  usedMB: number | null | undefined
): FupStatus | null {
  const plan = fupForTier(tierName);
  if (!plan) return null;
  const usedGB = usedGBFromMB(usedMB);
  return {
    tier: plan.tierName,
    displayName: plan.displayName,
    thresholdGB: plan.thresholdGB,
    cycleDays: plan.cycleDays,
    usedGB: usedGB == null ? null : Math.round(usedGB * 100) / 100,
    reached: isFupReached(usedMB, plan.thresholdGB),
    url: '/terms.html#fup',
  };
}
