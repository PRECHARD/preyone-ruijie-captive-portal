import { describe, it, expect, vi } from 'vitest';
import { normalizeEmail, normalizePhone, phoneLast4, claimVoucherWithPin } from '../src/services/customerIdentityService';
import { quoteMonthlyDiscount, nextLoyaltyState } from '../src/services/loyaltyService';
import { recordPreLiteStamp, redeemFreePreliteCredit } from '../src/services/loyaltyService';
import { getLoyaltyConfig } from '../src/services/loyaltyService';

const cfg = getLoyaltyConfig({ LOYALTY_PROGRAM_START_DATE: '2027-01-03T00:00:00+02:00', LOYALTY_MONTHLY_GRACE_HOURS: '72', PRELITE_STAMP_TARGET: '15' } as any);

describe('customer identity normalization', () => {
  it('normalizes email and phone', () => {
    expect(normalizeEmail('  USER@Example.com ')).toBe('user@example.com');
    expect(normalizePhone('0771327202')).toBe('+263771327202');
    expect(normalizePhone('+263771327202')).toBe('+263771327202');
    expect(phoneLast4('0771327202')).toBe('7202');
  });
});

describe('monthly loyalty discount rules', () => {
  const baseProfile: any = {
    consecutive_months: 3,
    current_tier_streak: 3,
    min_qualifying_price: 14.99,
    last_monthly_package_code: 'PreCore',
    last_monthly_expires_at: '2027-04-01T10:00:00Z',
    grace_deadline_at: '2027-04-04T10:00:00Z',
  };

  it('gives 71h grace (pass) and resets at 73h (missed)', () => {
    const pass = quoteMonthlyDiscount({
      packageCode: 'PreCore', listPrice: 14.99, profile: baseProfile,
      now: new Date('2027-04-04T09:00:00Z'), config: cfg,
    });
    expect(pass.eligible).toBe(true);
    expect(pass.finalPrice).toBe(12.99);

    const miss = quoteMonthlyDiscount({
      packageCode: 'PreCore', listPrice: 14.99, profile: baseProfile,
      now: new Date('2027-04-04T11:00:00Z'), config: cfg,
    });
    expect(miss.eligible).toBe(false);
    expect(miss.reason).toBe('streak_window_missed');
  });

  it('applies anti-tier-hopping cap (PreCore window -> PreExecutive capped to $2)', () => {
    const quote = quoteMonthlyDiscount({
      packageCode: 'PreExecutive', listPrice: 59.99, profile: baseProfile,
      now: new Date('2027-04-02T10:00:00Z'), config: cfg,
    });
    expect(quote.eligible).toBe(true);
    expect(quote.discountAmount).toBe(2);
    expect(quote.finalPrice).toBe(57.99);
    expect(quote.discountType).toBe('monthly_consecutive_capped');
  });

  it('unlocks only after 3 consecutive qualifying payments (4th gets discount)', () => {
    const before3 = quoteMonthlyDiscount({
      packageCode: 'PreCore', listPrice: 14.99,
      profile: { ...baseProfile, consecutive_months: 2 },
      now: new Date('2027-04-02T10:00:00Z'), config: cfg,
    });
    expect(before3.eligible).toBe(false);
    expect(before3.reason).toBe('streak_below_3');

    const at3 = quoteMonthlyDiscount({
      packageCode: 'PreCore', listPrice: 14.99,
      profile: { ...baseProfile, consecutive_months: 3 },
      now: new Date('2027-04-02T10:00:00Z'), config: cfg,
    });
    expect(at3.eligible).toBe(true);
    expect(at3.discountAmount).toBe(2);
  });

  it('computes next state on break (resets streak)', () => {
    const next = nextLoyaltyState({
      profile: { ...baseProfile, consecutive_months: 5, last_monthly_expires_at: '2027-04-01T10:00:00Z', grace_deadline_at: '2027-04-04T10:00:00Z' } as any,
      packageCode: 'PreCore', listPrice: 14.99,
      purchasedAt: new Date('2027-04-10T10:00:00Z'), // missed grace
      expiresAt: new Date('2027-05-10T10:00:00Z'),
      config: cfg,
    });
    expect((next as any).consecutive_months).toBe(1);
  });
});

describe('PreLite stamp idempotency', () => {
  it('does not double-stamp same sale and awards free credit on 15th', async () => {
    const calls: any[] = [];
    const state = { stamps: 14, credits: 0, lifetime: 14 };
    const db: any = {
      query: vi.fn(async (sql: string, params: any[]) => {
        calls.push(sql);
        if (sql.includes('INSERT INTO wifi_prelite_stamps')) {
          if (params[1] === 'sale-1') return { rowCount: 0, rows: [] }; // duplicate
          return { rowCount: 1, rows: [{ id: 'stamp-x' }] };
        }
        if (sql.includes('prelite_stamps = prelite_stamps + 1')) {
          state.stamps += 1; state.lifetime += 1;
          return { rowCount: 1, rows: [{ prelite_stamps: state.stamps, free_prelite_credits: state.credits }] };
        }
        if (sql.includes('free_prelite_credits = free_prelite_credits + 1')) {
          state.stamps -= 15; state.credits += 1;
          return { rowCount: 1, rows: [{ prelite_stamps: state.stamps, free_prelite_credits: state.credits }] };
        }
        if (sql.includes('SELECT * FROM wifi_customer_loyalty_profiles')) {
          return { rows: [{ customer_id: params[0], prelite_stamps: state.stamps, free_prelite_credits: state.credits, lifetime_prelite_stamps: state.lifetime, consecutive_months: 0, current_tier_streak: 0, min_qualifying_price: null, last_monthly_package_code: null, last_monthly_expires_at: null, grace_deadline_at: null }] };
        }
        if (sql.includes('INSERT INTO wifi_customer_loyalty_profiles')) return { rowCount: 1, rows: [] };
        return { rows: [], rowCount: 0 };
      })
    };

    // duplicate sale should not stamp
    const dup = await recordPreLiteStamp(db, { customerId: 'c1', saleId: 'sale-1', voucherCode: 'v1' });
    expect(dup.stamped).toBe(false);

    // 15th stamp awards credit
    const ok = await recordPreLiteStamp(db, { customerId: 'c1', saleId: 'sale-2', voucherCode: 'v2' });
    expect(ok.stamped).toBe(true);
    expect(ok.awardedFreeCredit).toBe(true);
    expect(ok.freeCredits).toBe(1);
    expect(ok.stamps).toBe(0);
  });

  it('redeems free credit atomically', async () => {
    const db: any = {
      query: vi.fn(async (sql: string) => {
        if (sql.includes('free_prelite_credits - 1')) return { rowCount: 1, rows: [{ free_prelite_credits: 2 }] };
        return { rowCount: 0, rows: [] };
      })
    };
    const res = await redeemFreePreliteCredit(db, { customerId: 'c1' });
    expect(res.ok).toBe(true);
    expect(res.freeCredits).toBe(2);
  });
});

describe('PIN+last4 claim anti-takeover', () => {
  it('rejects wrong last4 and does not link', async () => {
    const db: any = {
      query: vi.fn(async (sql: string) => {
        if (sql.includes('FROM vouchers v')) {
          return { rows: [{ id: 'v1', code: 'abc123', customer_id: null, holder_phone: '+263771327202', user_phone: null }] };
        }
        return { rows: [], rowCount: 0 };
      })
    };
    const res = await claimVoucherWithPin(db, { voucherCode: 'abc123', phoneLast4: '9999' });
    expect(res.ok).toBe(false);
    expect(res.error).toMatch(/did not match/i);
    // should not update voucher
    expect(db.query.mock.calls.some((c: any[]) => String(c[0]).includes('UPDATE vouchers SET customer_id'))).toBe(false);
  });

  it('rejects already-linked voucher', async () => {
    const db: any = {
      query: vi.fn(async (sql: string) => {
        if (sql.includes('FROM vouchers v')) {
          return { rows: [{ id: 'v1', code: 'abc123', customer_id: 'cust-existing', holder_phone: '+263771327202', user_phone: null }] };
        }
        return { rows: [], rowCount: 0 };
      })
    };
    const res = await claimVoucherWithPin(db, { voucherCode: 'abc123', phoneLast4: '7202' });
    expect(res.ok).toBe(false);
    expect(res.error).toMatch(/already linked/i);
  });
});

