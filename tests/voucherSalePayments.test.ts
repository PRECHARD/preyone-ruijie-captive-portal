import { describe, it, expect, vi, beforeEach } from 'vitest';
import jwt from 'jsonwebtoken';

vi.hoisted(() => {
  process.env.JWT_SECRET = 'test-jwt-secret';
  process.env.PESEPAY_INTEGRATION_KEY = 'test-integration-key';
  process.env.PESEPAY_ENCRYPTION_KEY = '0123456789abcdef0123456789abcdef';
});

const mockPoolQuery = vi.hoisted(() => vi.fn());
const mockClientQuery = vi.hoisted(() => vi.fn());

vi.mock('../src/db/pool', () => ({
  pool: {
    query: mockPoolQuery,
    connect: vi.fn().mockResolvedValue({ query: mockClientQuery, release: vi.fn() }),
  },
}));

vi.mock('../src/services/pesepayService', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/services/pesepayService')>();
  return { ...actual, initiatePesepayPayment: vi.fn() };
});

vi.mock('../src/services/ruijieVoucherAdmin', () => ({
  findRuijieVoucherByCode: vi.fn().mockResolvedValue(null),
  syncRuijieVoucher: vi.fn().mockResolvedValue({ synced: true, skipped: false, updated: false, reset: true, disabled: false }),
}));

vi.mock('../src/services/ceoNoticeService', () => ({
  queueSaleNoticeInTransaction: vi.fn().mockResolvedValue(undefined),
  queueBulkSaleNoticeInTransaction: vi.fn().mockResolvedValue(undefined),
}));

import { initiatePesepayPayment } from '../src/services/pesepayService';
import { applyVoucherSalePayment, initiateVoucherSaleIntent } from '../src/routes/payments';

const mockInitiate = initiatePesepayPayment as any;

const ADMIN = { id: 'mgr-1', email: 'mgr@preyone.com', fullName: 'Lesly Manager', portalCompanyId: null };

function mockPoolForInitiate(liveRows: any[] = []) {
  mockPoolQuery.mockReset();
  mockPoolQuery.mockImplementation(async (sql: string) => {
    if (sql.includes('FROM companies')) return { rows: [{ id: 'co-1' }], rowCount: 1 };
    if (sql.includes('FROM pesepay_intents') && sql.includes("'pending'")) return { rows: liveRows, rowCount: liveRows.length };
    return { rows: [], rowCount: 1 };
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  mockPoolQuery.mockReset();
  mockClientQuery.mockReset();
});

describe('initiateVoucherSaleIntent', () => {
  it('creates the intent and pushes the prompt to the holder phone', async () => {
    mockPoolForInitiate();
    mockInitiate.mockResolvedValue({ success: true, referenceNumber: 'PSP-1', redirectUrl: 'https://pay.example/x' });

    const res = await initiateVoucherSaleIntent({
      adminUser: ADMIN,
      amount: 15,
      rail: 'ecocash',
      purpose: 'voucher_sale',
      targetVoucherId: 'v-1',
      clientName: 'Tendai Moyo',
      clientPhone: '+263771234567',
      reasonForPayment: 'Voucher abc123 — PreLite',
      packageTier: 'PreLite',
      metadata: { packageTier: 'PreLite' },
    });

    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.referenceNumber).toBeUndefined();
    expect(res.redirectUrl).toBe('https://pay.example/x');
    const decoded = jwt.verify(res.statusToken, 'test-jwt-secret', { algorithms: ['HS256'] }) as any;
    expect(decoded.type).toBe('pesepay-status');
    expect(decoded.intentId).toBe(res.intentId);
    expect(mockInitiate).toHaveBeenCalledWith(expect.objectContaining({
      amount: 15,
      currencyCode: 'USD',
      paymentMethod: 'ecocash',
      phone: '+263771234567',
      fullName: 'Tendai Moyo',
    }));
    const insertCall = mockPoolQuery.mock.calls.find((c: any[]) => String(c[0]).includes('INSERT INTO pesepay_intents'))!;
    expect(String(insertCall[0])).toContain("'voucher_sale'");
    expect(insertCall[1]).toContain('mgr-1'); // created_by seller attribution
  });

  it('hands back the live intent instead of pushing a second prompt', async () => {
    mockPoolForInitiate([{ id: 'intent-live', reference: 'PREYONE-VCH-LIVE', redirect_url: 'https://pay.example/live' }]);
    const res = await initiateVoucherSaleIntent({
      adminUser: ADMIN,
      amount: 15,
      rail: 'omari',
      purpose: 'voucher_sale',
      targetVoucherId: 'v-1',
      clientName: 'Tendai Moyo',
      clientPhone: '+263771234567',
      reasonForPayment: 'Voucher abc123 — PreLite',
    });
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.reused).toBe(true);
    expect(res.intentId).toBe('intent-live');
    expect(mockInitiate).not.toHaveBeenCalled();
  });

  it('fails closed when the gateway declines initiation', async () => {
    mockPoolForInitiate();
    mockInitiate.mockResolvedValue({ success: false, error: 'Declined by provider' });
    const res = await initiateVoucherSaleIntent({
      adminUser: ADMIN,
      amount: 15,
      rail: 'innbucks',
      purpose: 'voucher_sale',
      targetVoucherId: 'v-1',
      clientName: 'Tendai Moyo',
      clientPhone: '+263771234567',
      reasonForPayment: 'Voucher abc123 — PreLite',
    });
    expect(res.ok).toBe(false);
    if (res.ok) return;
    expect(res.error).toMatch(/Declined/);
    const failCall = mockPoolQuery.mock.calls.find((c: any[]) => String(c[0]).includes("status = 'failed'"))!;
    expect(failCall).toBeTruthy();
  });
});

describe('applyVoucherSalePayment', () => {
  const VOUCHER = {
    id: 'v-1', code: 'abc123', package_tier: 'PreLite', price_amount: '15.00',
    duration_min: 1440, is_disabled: true, deleted_at: null, voided_at: null, batch_id: null,
    holder_name: 'Tendai Moyo', holder_phone: '+263771234567',
  };
  const INTENT: any = {
    id: 'intent-1', reference: 'PREYONE-VCH-1', tenant_id: 'co-1', amount: 15, currency: 'USD',
    payment_method: 'ecocash', target_type: 'voucher_sale', target_id: 'v-1', shift_id: null,
    subscription_module: null, plan_tier: 'PreLite', status: 'pending',
    purpose: 'voucher_sale', metadata: { packageTier: 'PreLite' }, created_by: 'mgr-1', provider_reference: null,
  };

  function mockFulfilClient(voucher: any, salesExisting: any[] = []) {
    mockClientQuery.mockImplementation(async (sql: string) => {
      if (sql.includes('FROM vouchers WHERE id = $1')) return { rows: [voucher], rowCount: 1 };
      if (sql.includes('FROM admin_users')) return { rows: [{ full_name: 'Lesly Manager' }], rowCount: 1 };
      if (sql.includes('FROM sales') && sql.includes('payment_reference')) return { rows: salesExisting, rowCount: salesExisting.length };
      if (sql.includes('INSERT INTO sales')) return { rows: [{ id: 'sale-9' }], rowCount: 1 };
      if (sql.includes('UPDATE vouchers')) return { rows: [{ id: voucher.id, expires_at: '2027-01-01T00:00:00Z' }], rowCount: 1 };
      return { rows: [], rowCount: 1 };
    });
  }

  it('enables the pre-minted voucher and books the sale on confirmation', async () => {
    mockFulfilClient(VOUCHER);
    const res = await applyVoucherSalePayment({ query: mockClientQuery } as any, INTENT, 'PSP-9');

    expect(res.enabled).toBe(1);
    expect(res.sale_ids).toEqual(['sale-9']);
    const enableCall = mockClientQuery.mock.calls.find((c: any[]) => String(c[0]).includes('UPDATE vouchers SET is_disabled = FALSE'))!;
    expect(enableCall).toBeTruthy();
    const saleCall = mockClientQuery.mock.calls.find((c: any[]) => String(c[0]).includes('INSERT INTO sales'))!;
    expect(saleCall[1]).toEqual(['v-1', 'abc123', 'mgr-1', 'Lesly Manager', 15, 'USD', 'EcoCash (Pesepay)', 'PSP-9']);
  });

  it('is idempotent when the sale is already booked for this intent', async () => {
    mockFulfilClient(VOUCHER, [{ voucher_id: 'v-1' }]);
    const res = await applyVoucherSalePayment({ query: mockClientQuery } as any, INTENT, 'PSP-9');
    expect(res.already_applied).toBe(true);
    expect(mockClientQuery.mock.calls.some((c: any[]) => String(c[0]).includes('INSERT INTO sales'))).toBe(false);
  });

  it('throws on amount mismatch instead of booking a wrong-priced sale', async () => {
    mockFulfilClient(VOUCHER);
    await expect(
      applyVoucherSalePayment({ query: mockClientQuery } as any, { ...INTENT, amount: 10 }, 'PSP-9')
    ).rejects.toThrow(/amount mismatch/i);
  });

  it('applies a pending renewal (extend from now, renewal sale) on confirmation', async () => {
    mockFulfilClient({ ...VOUCHER, is_disabled: true });
    mockClientQuery.mockImplementation(async (sql: string) => {
      if (sql.includes('FROM vouchers WHERE id = $1')) return { rows: [{ ...VOUCHER, is_disabled: true }], rowCount: 1 };
      if (sql.includes('FROM admin_users')) return { rows: [{ full_name: 'Lesly Manager' }], rowCount: 1 };
      if (sql.includes('FROM sales')) return { rows: [], rowCount: 0 };
      if (sql.includes('INSERT INTO sales')) return { rows: [{ id: 'sale-10' }], rowCount: 1 };
      if (sql.includes('UPDATE vouchers')) return { rows: [{ id: 'v-1', expires_at: '2027-01-15T00:00:00Z' }], rowCount: 1 };
      return { rows: [], rowCount: 1 };
    });

    const res = await applyVoucherSalePayment(
      { query: mockClientQuery } as any,
      { ...INTENT, purpose: 'voucher_renewal', metadata: { durationMin: 1440, resetDataQuota: true, requestedTier: null, priceAmount: 15 } },
      'PSP-10'
    );

    expect(res.renewed).toBe(true);
    expect(res.sale_id).toBe('sale-10');
    const saleCall = mockClientQuery.mock.calls.find((c: any[]) => String(c[0]).includes('INSERT INTO sales'))!;
    expect(String(saleCall[0])).toContain("'renewal'");
    expect(saleCall[1][4]).toBe(15);
  });
});
