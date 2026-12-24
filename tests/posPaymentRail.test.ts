import fs from 'fs';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import express from 'express';
import request from 'supertest';

vi.hoisted(() => {
  process.env.JWT_SECRET = 'test-jwt-secret';
  process.env.PESEPAY_INTEGRATION_KEY = 'test-integration-key';
  process.env.PESEPAY_ENCRYPTION_KEY = '0123456789abcdef0123456789abcdef';
});

vi.mock('../src/db/pool', () => ({
  pool: {
    query: vi.fn(),
    connect: vi.fn(),
  },
}));

vi.mock('../src/services/pesepayService', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/services/pesepayService')>();
  return {
    ...actual,
    initiatePesepayPayment: vi.fn(),
  };
});

vi.mock('../src/middleware/adminAuth', () => ({
  requireAdminAuth: (_req: unknown, _res: unknown, next: () => void) => next(),
  requireRole: () => (_req: unknown, _res: unknown, next: () => void) => next(),
}));

vi.mock('../src/db/accounting', () => ({
  syncSaleToLedgerAndStock: vi.fn(async () => {}),
  markStockApplied: vi.fn(async () => {}),
}));

const session = vi.hoisted(() => ({
  companyId: '11111111-1111-4111-8111-111111111111',
  userId: 'user-a',
  role: 'CEO',
}));

vi.mock('../src/middleware/company', () => ({
  requireCompany: (req: any, _res: unknown, next: () => void) => {
    req.company = {
      id: session.companyId,
      name: 'Rail Test Co',
      modules: ['pos', 'invoice'],
      plan_type: 'growth_20',
      plan_name: 'PrePro',
      subscription_status: 'active',
      subscription_expires_at: null,
    };
    next();
  },
  moduleAccess: () => (_req: unknown, _res: unknown, next: () => void) => next(),
}));

import { pool } from '../src/db/pool';
import { posRouter } from '../src/routes/pos';
import { initiatePesepayPayment } from '../src/services/pesepayService';
import {
  isOmariRail,
  mergeRailMeta,
  pickRailMeta,
} from '../pos/src/utils/railAuth';

const TENANT = session.companyId;
const SHIFT = '22222222-2222-4222-8222-222222222222';
const INTENT = '33333333-3333-4333-8333-333333333333';

function createApp() {
  const app = express();
  app.use(express.json());
  app.use((req: any, _res, next) => {
    req.adminUser = {
      id: session.userId,
      email: 'cashier@test',
      role: session.role,
      fullName: 'Cashier',
    };
    next();
  });
  app.use('/api/pos', posRouter);
  return app;
}

describe('POS payment intent rail metadata', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    session.companyId = TENANT;
    (pool.query as any).mockReset();
    (initiatePesepayPayment as any).mockReset();
  });

  function mockCreate(insertedId = INTENT) {
    (pool.query as any).mockImplementation(async (sql: string) => {
      if (/SELECT currency FROM companies/.test(sql)) return { rows: [{ currency: 'USD' }] };
      if (/FROM pos_shifts/.test(sql)) return { rows: [{ id: SHIFT }] };
      if (/FROM pesepay_intents/.test(sql)) return { rows: [] };
      if (/INSERT INTO pesepay_intents/.test(sql)) return { rows: [{ id: insertedId }] };
      return { rows: [], rowCount: 1 };
    });
  }

  it('returns and persists InnBucks code/QR metadata on create', async () => {
    mockCreate();
    (initiatePesepayPayment as any).mockResolvedValue({
      success: true,
      referenceNumber: 'PSE-POS-INN',
      authorizationCode: '654321',
      qrCode: 'innbucks://pay/654321',
      instructions: 'Open InnBucks and enter the code.',
    });

    const res = await request(createApp())
      .post('/api/pos/payments/intent')
      .send({ amount: 12.5, method: 'innbucks', shiftId: SHIFT });

    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({
      success: true,
      intentId: INTENT,
      authorizationCode: '654321',
      requiresPin: false,
      otpSubmitted: false,
      instructions: 'Open InnBucks and enter the code.',
    });
    expect(res.body.qrImage).toMatch(/^data:image\/png;base64,/);
    expect(typeof res.body.statusToken).toBe('string');

    const update = (pool.query as any).mock.calls.find(
      (c: any[]) => typeof c[0] === 'string' && /metadata = COALESCE\(metadata/.test(c[0])
    );
    expect(update).toBeTruthy();
    const saved = JSON.parse(update![1][4]);
    expect(saved.paymentRail).toMatchObject({
      authorizationCode: '654321',
      requiresPin: false,
      instructions: 'Open InnBucks and enter the code.',
    });
    expect(saved.paymentRail.qrImage).toMatch(/^data:image\/png;base64,/);
  });

  it('flags O\'mari till intents as needing the SMS code', async () => {
    mockCreate();
    (initiatePesepayPayment as any).mockResolvedValue({
      success: true,
      referenceNumber: 'PSE-POS-OM',
      requiresPin: true,
      instructions: 'Enter the 6-digit code from SMS.',
    });

    const res = await request(createApp())
      .post('/api/pos/payments/intent')
      .send({ amount: 20, method: 'omari', phone: '+263771234567', shiftId: SHIFT });

    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({
      method: 'omari',
      authorizationCode: null,
      qrImage: null,
      requiresPin: true,
      otpSubmitted: false,
      instructions: 'Enter the 6-digit code from SMS.',
    });
  });

  it('hands back the live intent and its rail metadata on a duplicate request', async () => {
    (pool.query as any).mockImplementation(async (sql: string) => {
      if (/SELECT currency FROM companies/.test(sql)) return { rows: [{ currency: 'USD' }] };
      if (/FROM pos_shifts/.test(sql)) return { rows: [{ id: SHIFT }] };
      if (/FROM pesepay_intents/.test(sql)) {
        return {
          rows: [
            {
              id: INTENT,
              reference: 'PREYONE-POS-LIVE',
              metadata: {
                paymentRail: {
                  authorizationCode: '112233',
                  qrImage: 'data:image/png;base64,AAAA',
                  requiresPin: false,
                  instructions: 'Approve in InnBucks',
                },
              },
            },
          ],
        };
      }
      return { rows: [], rowCount: 1 };
    });

    const res = await request(createApp())
      .post('/api/pos/payments/intent')
      .send({ amount: 12.5, method: 'innbucks', shiftId: SHIFT });

    expect(res.status).toBe(409);
    expect(res.body).toMatchObject({
      code: 'PAYMENT_PENDING',
      intentId: INTENT,
      referenceNumber: 'PREYONE-POS-LIVE',
      authorizationCode: '112233',
      qrImage: 'data:image/png;base64,AAAA',
      requiresPin: false,
      otpSubmitted: false,
      instructions: 'Approve in InnBucks',
    });
    expect(typeof res.body.statusToken).toBe('string');
    expect(initiatePesepayPayment as any).not.toHaveBeenCalled();
  });

  it('returns persisted rail metadata and O\'mari OTP state from the status poll', async () => {
    const now = new Date().toISOString();
    let metadata: Record<string, unknown> = {
      paymentRail: {
        authorizationCode: null,
        qrImage: null,
        requiresPin: true,
        otpSubmitted: false,
        instructions: 'Enter the SMS code.',
      },
    };
    (pool.query as any).mockImplementation(async (sql: string) => {
      if (/FROM pesepay_intents/.test(sql)) {
        return {
          rows: [
            {
              id: INTENT,
              reference: 'PREYONE-POS-OM',
              provider_reference: 'PSE-POS-OM',
              amount: '20.00',
              currency: 'USD',
              payment_method: 'omari',
              purpose: 'pos_sale',
              status: 'pending',
              created_at: now,
              completed_at: null,
              failure_reason: null,
              last_checked_at: now,
              check_count: 0,
              target_id: null,
              shift_id: SHIFT,
              metadata,
            },
          ],
        };
      }
      return { rows: [], rowCount: 1 };
    });

    const before = await request(createApp()).get(`/api/pos/payments/${INTENT}/status`);
    expect(before.status).toBe(200);
    expect(before.body).toMatchObject({
      status: 'PENDING',
      state: 'PENDING',
      label: "Waiting for the O'mari SMS code",
      method: 'omari',
      requiresPin: true,
      otpSubmitted: false,
      instructions: 'Enter the SMS code.',
      authorizationCode: null,
      qrImage: null,
    });

    metadata = {
      paymentRail: {
        requiresPin: true,
        otpSubmitted: true,
        instructions: 'Enter the SMS code.',
      },
    };
    const after = await request(createApp()).get(`/api/pos/payments/${INTENT}/status`);
    expect(after.status).toBe(200);
    expect(after.body).toMatchObject({
      status: 'PENDING',
      state: 'PROCESSING',
      label: 'Waiting for the payer to approve',
      requiresPin: true,
      otpSubmitted: true,
    });
  });
});

describe('POS rail helpers', () => {
  it('normalizes null/empty metadata and merges later status metadata', () => {
    expect(pickRailMeta(null)).toEqual({
      authorizationCode: null,
      qrImage: null,
      requiresPin: false,
      instructions: null,
      otpSubmitted: false,
    });

    const initial = pickRailMeta({
      authorizationCode: ' 123456 ',
      instructions: ' Open InnBucks ',
    });
    expect(initial).toMatchObject({
      authorizationCode: '123456',
      instructions: 'Open InnBucks',
    });

    const merged = mergeRailMeta(
      { ...initial, requiresPin: true },
      { otpSubmitted: true, qrImage: 'data:image/png;base64,AA' }
    );
    expect(merged).toMatchObject({
      authorizationCode: '123456',
      qrImage: 'data:image/png;base64,AA',
      requiresPin: true,
      instructions: 'Open InnBucks',
      otpSubmitted: true,
    });
    expect(isOmariRail("O'mari (Pesepay)")).toBe(true);
    expect(isOmariRail('ecocash', true)).toBe(true);
    expect(isOmariRail('innbucks')).toBe(false);
  });
});

describe('POS payment rail auth UI contract', () => {
  const read = (rel: string) => fs.readFileSync(rel, 'utf8');

  it('exposes the shared authorize endpoint and rail metadata on API types', () => {
    const api = read('pos/src/api.ts');
    expect(api).toContain('pesepayAuthorize:');
    expect(api).toContain("'/payments/pesepay/authorize'");
    for (const field of ['authorizationCode', 'qrImage', 'requiresPin', 'otpSubmitted']) {
      expect(api).toContain(field);
    }
  });

  it('renders the O\'mari 6-digit OTP and InnBucks code/QR panel from one component', () => {
    const auth = read('pos/src/components/PaymentRailAuth.tsx');
    expect(auth).toContain('data-testid="omari-otp"');
    expect(auth).toContain('data-testid="innbucks-code"');
    expect(auth).toContain('inputMode="numeric"');
    expect(auth).toContain('maxLength={6}');
    expect(auth).toContain('autoComplete="one-time-code"');
    expect(auth).toContain('pay-auth__qr');
    expect(auth).toContain('pay-auth__code-value');
    expect(auth).toContain('pay-auth__copy');
    expect(auth).toContain('navigator.clipboard');
    // O'mari panel disappears once the code was accepted; polling continues.
    expect(auth).toContain('if (otpSubmitted) return null;');
  });

  it('wires every POS checkout surface to authorize and merge status metadata', () => {
    for (const rel of [
      'pos/src/components/CheckoutModal.tsx',
      'pos/src/components/PaymentModal.tsx',
      'pos/src/components/UpgradeModal.tsx',
    ]) {
      const src = read(rel);
      expect(src, rel).toContain('PaymentRailAuth');
      expect(src, rel).toContain('pesepayAuthorize');
      expect(src, rel).toContain('mergeRailMeta');
      expect(src, rel).toContain('apiErr.status === 503');
      expect(src, rel).toContain('retryable');
      expect(src, rel).toContain('otpSubmitted');
    }

    const till = read('pos/src/components/CheckoutModal.tsx');
    expect(till).toContain('PAYMENT_PENDING');
    const doc = read('pos/src/components/PaymentModal.tsx');
    expect(doc).toContain('PAYMENT_PENDING');
    expect(doc).toContain('documentPaymentStatus');
    expect(doc).toContain('documentPaymentCancel');
    const upgrade = read('pos/src/components/UpgradeModal.tsx');
    expect(upgrade).toContain('checkoutStatus');
    expect(upgrade).toContain('checkoutCancel');
    expect(upgrade).toContain('isOmariRail(s.paymentMethod)');
  });

  it('styles pay-auth cards for both POS themes', () => {
    const css = read('pos/src/upgradeCheckout.css');
    for (const marker of [
      '.pay-auth__code',
      '.pay-auth__pin',
      '.pay-auth__qr',
      '.pay-auth__code-value',
      '.pay-auth__copy',
      '.pay-auth__submit',
      '.pay-auth__error',
      "[data-preyone-theme] .up-card .pay-auth__pin input[type='text']",
    ]) {
      expect(css).toContain(marker);
    }
  });
});
