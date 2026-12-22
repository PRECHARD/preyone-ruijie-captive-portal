import { describe, it, expect, vi, beforeEach } from 'vitest';
import express from 'express';
import request from 'supertest';
import jwt from 'jsonwebtoken';
import * as fs from 'fs';
import * as path from 'path';

// Same seeding/mocking contract as tests/payments.test.ts: payments.ts copies
// JWT_SECRET at import time, and pool/Pesepay are fully mocked so no database
// or network is touched.
vi.hoisted(() => {
  process.env.JWT_SECRET = 'test-jwt-secret';
  process.env.PESEPAY_INTEGRATION_KEY = 'test-integration-key';
  process.env.PESEPAY_ENCRYPTION_KEY = '0123456789abcdef0123456789abcdef';
});

vi.mock('../src/db/pool', () => {
  const mockClientQuery = vi.fn();
  const mockRelease = vi.fn();
  const mockClient = { query: mockClientQuery, release: mockRelease };
  return {
    pool: {
      query: vi.fn(),
      connect: vi.fn().mockResolvedValue(mockClient),
    },
  };
});

vi.mock('../src/services/pesepayService', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/services/pesepayService')>();
  return {
    ...actual,
    initiateEcoCashPayment: vi.fn(),
    initiatePesepayPayment: vi.fn(),
    decryptResponse: vi.fn(),
    verifyPaymentStatus: vi.fn(),
  };
});

vi.mock('../src/services/ruijieService', () => ({
  bypassRuijieFirewall: vi.fn().mockResolvedValue(true),
}));

vi.mock('../src/db/accounting', () => ({
  syncSaleToLedgerAndStock: vi.fn().mockResolvedValue({ ledgerId: 'led-1', stockApplied: true }),
  markStockApplied: vi.fn().mockResolvedValue(undefined),
  ensureStockDecremented: vi.fn().mockResolvedValue({ applied: false, lines: 0 }),
  recordLedgerEntry: vi.fn().mockResolvedValue({ id: 'led-1', created: true }),
}));

vi.mock('../src/middleware/adminAuth', () => ({
  requireAdminAuth: (req: any, res: any, next: any) => {
    const auth = req.headers.authorization;
    if (!auth || !auth.startsWith('Bearer ')) {
      res.status(401).json({ error: 'Unauthorized' });
      return;
    }
    req.adminUser = { id: 'admin-1', email: 'admin@preyone.com', role: 'CEO', fullName: 'Admin', company_id: null };
    next();
  },
}));

import { pool } from '../src/db/pool';
import { paymentsRouter } from '../src/routes/payments';
import {
  initiateEcoCashPayment,
  initiatePesepayPayment,
} from '../src/services/pesepayService';

function createApp() {
  const app = express();
  app.use(express.json());
  app.use('/api/payments', paymentsRouter);
  return app;
}

const PKG = {
  id: 'pkg-1',
  tier_name: 'PreMAX',
  price_amount: '34.99',
  price_currency: 'USD',
  duration_min: 43200,
  data_limit_gb: 100,
  is_uncapped: false,
  bandwidth_mbps_up: 10,
  bandwidth_mbps_down: 10,
  max_devices: 1,
};

// Existing-user happy path through getOrCreateUserByPhone (package lookup,
// user-by-phone select, name refresh, payments insert, reference update).
function queueExistingUserPayment(paymentId: string) {
  (pool.query as any)
    .mockResolvedValueOnce({ rows: [PKG] })
    .mockResolvedValueOnce({ rows: [{ id: 'existing-user' }] })
    .mockResolvedValueOnce({ rows: [] })
    .mockResolvedValueOnce({ rows: [{ id: paymentId }] })
    .mockResolvedValueOnce(undefined);
}

describe('portal checkout rails (POST /api/payments/initiate)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    (pool.query as any).mockReset();
    process.env.PESEPAY_INTEGRATION_KEY = 'test-integration-key';
    process.env.PESEPAY_ENCRYPTION_KEY = '0123456789abcdef0123456789abcdef';
  });

  it('initiates InnBucks through the multi-rail gateway and returns its authorization code', async () => {
    queueExistingUserPayment('pay-inn');
    (initiatePesepayPayment as any).mockResolvedValue({
      success: true,
      referenceNumber: 'PSP-INN-1',
      redirectUrl: 'https://pay.example/innbucks',
      instructions: 'Approve in the InnBucks app',
      authorizationCode: '482913',
    });

    const res = await request(createApp())
      .post('/api/payments/initiate')
      .send({
        payment_rail: 'innbucks',
        tier: 'PreMAX',
        phone: '0771327202',
        fullName: 'Inn Client',
        currency: 'USD',
      });

    expect(res.status).toBe(200);
    expect(res.body.paymentRail).toBe('innbucks');
    expect(res.body.authorizationCode).toBe('482913');
    expect(res.body.pesepayReference).toBe('PSP-INN-1');
    expect(res.body.redirectUrl).toBe('https://pay.example/innbucks');
    expect(initiateEcoCashPayment as any).not.toHaveBeenCalled();
    expect(initiatePesepayPayment as any).toHaveBeenCalledWith(
      expect.objectContaining({
        paymentMethod: 'innbucks',
        phone: '263771327202',
        resultUrl: expect.stringContaining('/api/payments/webhook?token='),
      })
    );
    const insert = (pool.query as any).mock.calls.find((c: any[]) =>
      String(c[0]).includes('INSERT INTO payments')
    );
    expect(insert).toBeTruthy();
    expect(insert[1][5]).toBe('InnBucks (Pesepay)');
  });

  it('initiates O\'mari through the multi-rail gateway without any page PIN step', async () => {
    queueExistingUserPayment('pay-om');
    (initiatePesepayPayment as any).mockResolvedValue({
      success: true,
      referenceNumber: 'PSP-OM-1',
      instructions: 'Enter the PIN in the O\'mari prompt on your phone',
    });

    const res = await request(createApp())
      .post('/api/payments/initiate')
      .send({
        payment_rail: 'omari',
        tier: 'PreMAX',
        phone: '0771327202',
        fullName: 'Omari Client',
        currency: 'USD',
      });

    expect(res.status).toBe(200);
    expect(res.body.paymentRail).toBe('omari');
    expect(res.body.pesepayReference).toBe('PSP-OM-1');
    expect(res.body.authorizationCode).toBeNull();
    expect(res.body.requiresPin).toBe(false);
    expect(initiateEcoCashPayment as any).not.toHaveBeenCalled();
    expect(initiatePesepayPayment as any).toHaveBeenCalledWith(
      expect.objectContaining({ paymentMethod: 'omari', phone: '263771327202' })
    );
    const insert = (pool.query as any).mock.calls.find((c: any[]) =>
      String(c[0]).includes('INSERT INTO payments')
    );
    expect(insert[1][5]).toBe("O'mari (Pesepay)");
  });

  it('keeps EcoCash on its original seamless path', async () => {
    queueExistingUserPayment('pay-eco');
    (initiateEcoCashPayment as any).mockResolvedValue({
      success: true,
      pollUrl: 'https://pay.pesepay.com/poll',
      transactionId: 'PSE-1',
    });

    const res = await request(createApp())
      .post('/api/payments/initiate')
      .send({
        payment_rail: 'ecocash',
        tier: 'PreMAX',
        phone: '0771327202',
        fullName: 'Eco Client',
        currency: 'USD',
      });

    expect(res.status).toBe(200);
    expect(res.body.paymentRail).toBe('ecocash');
    expect(res.body.pesepayPollUrl).toBe('https://pay.pesepay.com/poll');
    expect(res.body.pesepayReference).toBe('PSE-1');
    expect(res.body.authorizationCode).toBeNull();
    expect(initiatePesepayPayment as any).not.toHaveBeenCalled();
    const insert = (pool.query as any).mock.calls.find((c: any[]) =>
      String(c[0]).includes('INSERT INTO payments')
    );
    expect(insert[1][5]).toBe('EcoCash (Pesepay)');
  });
});

describe('payment status snapshot for resumable checkout', () => {
  beforeEach(() => {
    (pool.query as any).mockReset();
  });

  it('includes the package snapshot the inline voucher card renders from', async () => {
    const token = jwt.sign({ paymentId: 'pay-1', type: 'status' }, process.env.JWT_SECRET as string, {
      algorithm: 'HS256',
    });
    (pool.query as any).mockResolvedValue({
      rows: [
        {
          id: 'pay-1',
          status: 'completed',
          pesepay_reference: 'REF-1',
          amount: 34.99,
          completed_at: new Date().toISOString(),
          voucher_code: 'CT-ABCD2345',
          tier_name: 'PreMAX',
          error_message: null,
          currency: 'USD',
          payment_method: 'InnBucks (Pesepay)',
          phone_number: '263771327202',
          duration_min: 43200,
          data_limit_gb: '100',
          is_uncapped: false,
          bandwidth_mbps_up: 10,
          bandwidth_mbps_down: 10,
        },
      ],
    });

    const res = await request(createApp()).get(
      `/api/payments/status/pay-1?token=${encodeURIComponent(token)}`
    );

    expect(res.status).toBe(200);
    expect(res.body.durationMin).toBe(43200);
    expect(res.body.dataLimitGb).toBe(100);
    expect(res.body.isUncapped).toBe(false);
    expect(res.body.currency).toBe('USD');
    expect(res.body.paymentMethod).toBe('InnBucks (Pesepay)');
  });
});

describe('portal checkout resilience (static contract)', () => {
  const root = path.resolve(__dirname, '..');
  const portalJs = fs.readFileSync(path.join(root, 'public/js/portal.js'), 'utf8');
  const modalCss = fs.readFileSync(path.join(root, 'public/css/portal/_modal.css'), 'utf8');
  const portalCss = fs.readFileSync(path.join(root, 'public/css/portal.css'), 'utf8');
  const indexHtml = fs.readFileSync(path.join(root, 'public/index.html'), 'utf8');

  it('persists the pending payment on-device and resumes it on load', () => {
    expect(portalJs).toContain('preyone:pending-payment:v1');
    expect(portalJs).toContain('saveStoredPendingPayment');
    expect(portalJs).toContain('loadStoredPendingPayment');
  });

  it('renders the voucher inline and only navigates when the customer taps Connect', () => {
    expect(portalJs).toContain('pay-success-wrap');
    expect(portalJs).toContain('pay-success-code');
    expect(portalJs).toContain('Connect now');
    // The dead PIN-on-page flow (no such backend endpoint) must stay gone.
    expect(portalJs).not.toContain('/api/payments/authorize');
    expect(portalJs).not.toContain('showAuthPin');
  });

  it('polls resiliently: timeout, backoff and reconnect re-checks', () => {
    expect(portalJs).toContain('AbortController');
    expect(portalJs).toContain('visibilitychange');
    expect(portalJs).toContain("addEventListener('online'");
    expect(portalJs).toContain('PAYMENT_POLL_WINDOW_MS');
  });

  it('guards a live payment against accidental dismissal and offers prompt recovery', () => {
    expect(portalJs).toContain('pay-leave-confirm');
    expect(portalJs).toContain('pay-wait-help');
    expect(portalJs).toContain("Didn't get the prompt?");
    expect(modalCss).toContain('.pay-wait-help');
    expect(modalCss).toContain('.pay-leave');
    expect(portalCss).toContain('.pay-wait-help');
  });

  it('ships bumped portal asset versions for the checkout changes', () => {
    expect(indexHtml).toContain('/js/portal.js?v=36');
    expect(indexHtml).toContain('/css/portal.css?v=54');
  });

  it('renders a fixed +263 prefix chip with a designed placeholder on phone fields', () => {
    expect(portalJs).toContain('phone-field__prefix');
    expect(portalJs).toContain('zwPhoneWithCountryCode');
    expect(portalJs).toContain('placeholder="77 132 7202"');
    expect(indexHtml).toContain('phone-field__prefix');
    expect(modalCss).toContain('.phone-field__prefix');
    expect(modalCss).toContain('.phone-field input[type="tel"]::placeholder');
    expect(portalCss).toContain('.phone-field__prefix');
  });
});
