import { pool } from '../db/pool';

type Queryable = { query: (sql: string, params?: any[]) => Promise<{ rows: any[]; rowCount?: number }> };

export interface LoyaltyConfig {
  programStartDate: Date;
  includeDec2026Headstart: boolean;
  monthlyGraceHours: number;
  preliteStampTarget: number;
}

export interface MonthlyDiscountRule {
  code: string;
  listPrice: number;
  discount: number;
  finalPrice: number;
}

export interface LoyaltyProfile {
  customer_id: string;
  consecutive_months: number;
  current_tier_streak: number;
  min_qualifying_price: string | number | null;
  last_monthly_package_code: string | null;
  last_monthly_expires_at: string | null;
  grace_deadline_at: string | null;
  prelite_stamps: number;
  lifetime_prelite_stamps: number;
  free_prelite_credits: number;
}

export interface DiscountQuote {
  eligible: boolean;
  discountType: string | null;
  discountAmount: number;
  listPrice: number;
  finalPrice: number;
  reason: string;
  streakAfter?: number;
}

const MONTHLY_RULES: Record<string, MonthlyDiscountRule> = {
  PreFlow: { code: 'PreFlow', listPrice: 9.99, discount: 1.0, finalPrice: 8.99 },
  PreCore: { code: 'PreCore', listPrice: 14.99, discount: 2.0, finalPrice: 12.99 },
  PreBizPlus: { code: 'PreBizPlus', listPrice: 19.99, discount: 3.0, finalPrice: 16.99 },
  PreFam: { code: 'PreFam', listPrice: 24.99, discount: 5.0, finalPrice: 19.99 },
  PreBizPro: { code: 'PreBizPro', listPrice: 29.99, discount: 5.0, finalPrice: 24.99 },
  PreMax: { code: 'PreMax', listPrice: 34.99, discount: 5.0, finalPrice: 29.99 },
  PreUltra: { code: 'PreUltra', listPrice: 44.99, discount: 5.0, finalPrice: 39.99 },
  PreExecutive: { code: 'PreExecutive', listPrice: 59.99, discount: 5.0, finalPrice: 54.99 },
};

const EXCLUDED_MONTHLY = new Set(['PreLite', 'PreLite Plus', 'PreLink', 'PreLinkPlus', 'PreGo']);

export function getLoyaltyConfig(env: NodeJS.ProcessEnv = process.env): LoyaltyConfig {
  const start = new Date(env.LOYALTY_PROGRAM_START_DATE || '2027-01-03T00:00:00+02:00');
  return {
    programStartDate: Number.isNaN(start.getTime()) ? new Date('2027-01-03T00:00:00+02:00') : start,
    includeDec2026Headstart: String(env.LOYALTY_INCLUDE_DEC_2026_HEADSTART ?? 'true').toLowerCase() !== 'false',
    monthlyGraceHours: Math.max(0, Number(env.LOYALTY_MONTHLY_GRACE_HOURS ?? 72) || 72),
    preliteStampTarget: Math.max(1, Number(env.PRELITE_STAMP_TARGET ?? 15) || 15),
  };
}

export function isMonthlyDiscountEligiblePackage(packageCode: string | null | undefined): boolean {
  const code = String(packageCode || '').trim();
  return !!MONTHLY_RULES[code] && !EXCLUDED_MONTHLY.has(code);
}

export function isPreLitePackage(packageCode: string | null | undefined): boolean {
  return String(packageCode || '').trim().toLowerCase() === 'prelite';
}

export function getMonthlyRule(packageCode: string): MonthlyDiscountRule | null {
  return MONTHLY_RULES[String(packageCode || '').trim()] || null;
}

export async function getOrCreateLoyaltyProfile(db: Queryable, customerId: string): Promise<LoyaltyProfile> {
  await db.query(
    `INSERT INTO wifi_customer_loyalty_profiles (customer_id) VALUES ($1) ON CONFLICT (customer_id) DO NOTHING`,
    [customerId]
  );
  const { rows } = await db.query(`SELECT * FROM wifi_customer_loyalty_profiles WHERE customer_id = $1`, [customerId]);
  return rows[0] as LoyaltyProfile;
}

function toMoney(n: number): number {
  return Math.round((n + Number.EPSILON) * 100) / 100;
}

export function monthsBetween(a: Date, b: Date): number {
  return (b.getUTCFullYear() - a.getUTCFullYear()) * 12 + (b.getUTCMonth() - a.getUTCMonth());
}

function withinGrace(lastExpiresAt: Date | null, now: Date, graceHours: number): boolean {
  if (!lastExpiresAt) return false;
  const graceMs = graceHours * 60 * 60 * 1000;
  const t = now.getTime();
  return t >= lastExpiresAt.getTime() && t <= lastExpiresAt.getTime() + graceMs;
}

export function quoteMonthlyDiscount(args: {
  packageCode: string;
  listPrice: number;
  profile: LoyaltyProfile | null;
  now?: Date;
  config?: LoyaltyConfig;
  renewal?: boolean;
}): DiscountQuote {
  const cfg = args.config || getLoyaltyConfig();
  const now = args.now || new Date();
  const rule = getMonthlyRule(args.packageCode);
  const listPrice = toMoney(Number(args.listPrice));
  if (!rule || !isMonthlyDiscountEligiblePackage(args.packageCode)) {
    return { eligible: false, discountType: null, discountAmount: 0, listPrice, finalPrice: listPrice, reason: 'not_eligible_package' };
  }
  if (now < cfg.programStartDate) {
    return { eligible: false, discountType: null, discountAmount: 0, listPrice, finalPrice: listPrice, reason: 'program_not_started' };
  }
  const p = args.profile;
  const consecutive = Number(p?.consecutive_months || 0);
  const lastCode = p?.last_monthly_package_code || null;
  const lastExpires = p?.last_monthly_expires_at ? new Date(p.last_monthly_expires_at) : null;
  const graceDeadline = p?.grace_deadline_at ? new Date(p.grace_deadline_at) : null;

  // Must have completed 3 consecutive qualifying monthly payments already.
  // The streak is counted at purchase time: after 3rd qualifying payment, streak becomes 3,
  // so 4th payment gets discount.
  if (consecutive < 3) {
    return { eligible: false, discountType: null, discountAmount: 0, listPrice, finalPrice: listPrice, reason: 'streak_below_3', streakAfter: consecutive + 1 };
  }

  // Must be within continuity window (before expiry OR within 72h grace).
  const inWindow = !!(lastExpires && (now <= lastExpires || (graceDeadline && now <= graceDeadline) || withinGrace(lastExpires, now, cfg.monthlyGraceHours)));
  if (!inWindow) {
    return { eligible: false, discountType: null, discountAmount: 0, listPrice, finalPrice: listPrice, reason: 'streak_window_missed' };
  }

  // Anti-tier-hopping cap: discount capped at the lowest tier in the qualifying window
  // until 3 consecutive months completed at the higher tier.
  const minQualifying = p?.min_qualifying_price == null ? null : Number(p.min_qualifying_price);
  const profileTierStreak = Number(p?.current_tier_streak || 0);
  const sameTierAsLast = !!lastCode && lastCode === rule.code;
  const effectiveTierStreak = sameTierAsLast ? profileTierStreak : 0;
  let discount = rule.discount;
  let discountType = 'monthly_consecutive';
  if (minQualifying != null && Number.isFinite(minQualifying) && listPrice > minQualifying && effectiveTierStreak < 3) {
    // cap discount to the discount of the minimum qualifying tier in window
    const minRule = Object.values(MONTHLY_RULES).find((r) => toMoney(r.listPrice) === toMoney(minQualifying));
    if (minRule) {
      discount = Math.min(discount, minRule.discount);
      discountType = 'monthly_consecutive_capped';
    }
  }

  discount = toMoney(Math.min(discount, listPrice));
  return {
    eligible: discount > 0,
    discountType: discount > 0 ? discountType : null,
    discountAmount: discount,
    listPrice,
    finalPrice: toMoney(listPrice - discount),
    reason: discount > 0 ? 'eligible' : 'no_discount',
    streakAfter: consecutive + 1,
  };
}

export function nextLoyaltyState(args: {
  profile: LoyaltyProfile | null;
  packageCode: string;
  listPrice: number;
  purchasedAt: Date;
  expiresAt: Date | null;
  config?: LoyaltyConfig;
}): Partial<LoyaltyProfile> {
  const cfg = args.config || getLoyaltyConfig();
  const p = args.profile;
  const rule = getMonthlyRule(args.packageCode);
  const now = args.purchasedAt;
  const listPrice = toMoney(args.listPrice);

  if (!rule || !isMonthlyDiscountEligiblePackage(args.packageCode)) {
    // Non-qualifying purchase does not advance monthly streak; keep state.
    return {};
  }
  // Pre-start purchases do not count (except optional Dec 2026 headstart window can be handled by operator later).
  if (now < cfg.programStartDate) {
    const decStart = new Date('2026-12-01T00:00:00+02:00');
    const decEnd = new Date('2026-12-31T23:59:59+02:00');
    if (!(cfg.includeDec2026Headstart && now >= decStart && now <= decEnd)) {
      return {};
    }
  }

  const prevConsecutive = Number(p?.consecutive_months || 0);
  const prevLastExpires = p?.last_monthly_expires_at ? new Date(p.last_monthly_expires_at) : null;
  const prevGrace = p?.grace_deadline_at ? new Date(p.grace_deadline_at) : null;
  const prevMin = p?.min_qualifying_price == null ? null : Number(p.min_qualifying_price);
  const prevTierStreak = Number(p?.current_tier_streak || 0);
  const prevCode = p?.last_monthly_package_code || null;

  const inWindow = !prevLastExpires || now <= prevLastExpires || (prevGrace && now <= prevGrace) || withinGrace(prevLastExpires, now, cfg.monthlyGraceHours);
  const consecutive = inWindow ? prevConsecutive + 1 : 1;

  // min qualifying price for the 3-month qualifying window: reset on break; otherwise keep min of window.
  let minQualifying = prevMin;
  if (!inWindow || consecutive === 1) {
    minQualifying = listPrice;
  } else if (consecutive <= 3) {
    minQualifying = minQualifying == null ? listPrice : Math.min(minQualifying, listPrice);
  } else {
    // after unlock window, keep existing min until tier streak at higher tier reaches 3
    minQualifying = minQualifying == null ? listPrice : minQualifying;
  }

  let currentTierStreak = 1;
  if (inWindow && prevCode === args.packageCode) currentTierStreak = prevTierStreak + 1;
  else currentTierStreak = 1;

  // Once 3 consecutive months at same/higher tier achieved, allow that tier's own discount floor.
  if (consecutive >= 3 && currentTierStreak >= 3 && listPrice >= (minQualifying ?? listPrice)) {
    minQualifying = Math.min(minQualifying ?? listPrice, listPrice);
  }

  const expiresAt = args.expiresAt;
  const graceDeadline = expiresAt ? new Date(expiresAt.getTime() + cfg.monthlyGraceHours * 60 * 60 * 1000) : null;

  return {
    consecutive_months: consecutive,
    current_tier_streak: currentTierStreak,
    min_qualifying_price: toMoney(minQualifying ?? listPrice),
    last_monthly_package_code: args.packageCode,
    last_monthly_expires_at: expiresAt ? expiresAt.toISOString() : null,
    grace_deadline_at: graceDeadline ? graceDeadline.toISOString() : null,
  } as any;
}

export async function applyMonthlyLoyaltyForSale(
  db: Queryable,
  args: { customerId: string; packageCode: string; listPrice: number; purchasedAt?: Date; expiresAt?: Date | null; renewal?: boolean }
): Promise<{ quote: DiscountQuote; profileBefore: LoyaltyProfile; profileAfter: LoyaltyProfile }> {
  const cfg = getLoyaltyConfig();
  const now = args.purchasedAt || new Date();
  const profileBefore = await getOrCreateLoyaltyProfile(db, args.customerId);
  const quote = quoteMonthlyDiscount({ packageCode: args.packageCode, listPrice: args.listPrice, profile: profileBefore, now, config: cfg, renewal: args.renewal });
  const next = nextLoyaltyState({ profile: profileBefore, packageCode: args.packageCode, listPrice: args.listPrice, purchasedAt: now, expiresAt: args.expiresAt ?? null, config: cfg });
  if (Object.keys(next).length > 0) {
    await db.query(
      `UPDATE wifi_customer_loyalty_profiles
          SET consecutive_months = COALESCE($2, consecutive_months),
              current_tier_streak = COALESCE($3, current_tier_streak),
              min_qualifying_price = COALESCE($4, min_qualifying_price),
              last_monthly_package_code = COALESCE($5, last_monthly_package_code),
              last_monthly_expires_at = COALESCE($6::timestamptz, last_monthly_expires_at),
              grace_deadline_at = COALESCE($7::timestamptz, grace_deadline_at),
              updated_at = NOW()
        WHERE customer_id = $1`,
      [args.customerId, (next as any).consecutive_months ?? null, (next as any).current_tier_streak ?? null, (next as any).min_qualifying_price ?? null, (next as any).last_monthly_package_code ?? null, (next as any).last_monthly_expires_at ?? null, (next as any).grace_deadline_at ?? null]
    );
  }
  const profileAfter = await getOrCreateLoyaltyProfile(db, args.customerId);
  return { quote, profileBefore, profileAfter };
}

export async function recordPreLiteStamp(
  db: Queryable,
  args: { customerId: string; saleId?: string | null; voucherCode?: string | null }
): Promise<{ stamped: boolean; stamps: number; freeCredits: number; awardedFreeCredit: boolean }> {
  const cfg = getLoyaltyConfig();
  if (args.saleId) {
    const ins = await db.query(
      `INSERT INTO wifi_prelite_stamps (customer_id, sale_id, voucher_code)
       VALUES ($1, $2, $3)
       ON CONFLICT (sale_id) DO NOTHING
       RETURNING id`,
      [args.customerId, args.saleId, args.voucherCode || null]
    );
    if ((ins.rowCount ?? 0) === 0) {
      const p = await getOrCreateLoyaltyProfile(db, args.customerId);
      return { stamped: false, stamps: Number(p.prelite_stamps || 0), freeCredits: Number(p.free_prelite_credits || 0), awardedFreeCredit: false };
    }
  }
  const { rows } = await db.query(
    `UPDATE wifi_customer_loyalty_profiles
        SET prelite_stamps = prelite_stamps + 1,
            lifetime_prelite_stamps = lifetime_prelite_stamps + 1,
            updated_at = NOW()
      WHERE customer_id = $1
      RETURNING prelite_stamps, free_prelite_credits`,
    [args.customerId]
  );
  let stamps = Number(rows[0]?.prelite_stamps || 0);
  let freeCredits = Number(rows[0]?.free_prelite_credits || 0);
  let awardedFreeCredit = false;
  if (stamps >= cfg.preliteStampTarget) {
    const award = await db.query(
      `UPDATE wifi_customer_loyalty_profiles
          SET prelite_stamps = prelite_stamps - $2,
              free_prelite_credits = free_prelite_credits + 1,
              updated_at = NOW()
        WHERE customer_id = $1 AND prelite_stamps >= $2
        RETURNING prelite_stamps, free_prelite_credits`,
      [args.customerId, cfg.preliteStampTarget]
    );
    if ((award.rowCount ?? 0) > 0) {
      stamps = Number(award.rows[0].prelite_stamps || 0);
      freeCredits = Number(award.rows[0].free_prelite_credits || 0);
      awardedFreeCredit = true;
    }
  }
  return { stamped: true, stamps, freeCredits, awardedFreeCredit };
}

export async function redeemFreePreliteCredit(
  db: Queryable,
  args: { customerId: string }
): Promise<{ ok: boolean; error?: string; freeCredits?: number }> {
  const res = await db.query(
    `UPDATE wifi_customer_loyalty_profiles
        SET free_prelite_credits = free_prelite_credits - 1,
            updated_at = NOW()
      WHERE customer_id = $1 AND free_prelite_credits > 0
      RETURNING free_prelite_credits`,
    [args.customerId]
  );
  if ((res.rowCount ?? 0) === 0) return { ok: false, error: 'No free PreLite credit available.' };
  return { ok: true, freeCredits: Number(res.rows[0].free_prelite_credits || 0) };
}
