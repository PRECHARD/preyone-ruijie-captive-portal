/**
 * End-to-end spec for the portal payment -> voucher issuance -> redemption
 * journey against the REAL database.
 *
 * Run with: npm run test:e2e  (needs `npm run migrate` to have created the
 * schema, exactly like the other e2e specs).
 *
 * What this proves (the parts the checkout redesign touched, and the Ruijie
 * issuance it must never disturb):
 *   * POST /api/payments/initiate (EcoCash seamless + InnBucks multi-rail)
 *     creates a real payments row and hands back a status token.
 *   * A Pesepay SUCCESS webhook completes the payment through the REAL
 *     completePayment(): first by claiming a pre-minted Ruijie pool voucher
 *     (real claimPooledVoucher SQL), and — with the pool drained — by the
 *     Ruijie mint fallback (network edge mocked, DB writes real).
 *   * The issued voucher carries the frozen security stamps (serial,
 *     signature, shelf expiry) and the sale/transaction ledger rows.
 *   * GET /status returns the code + package snapshot; a replayed webhook
 *     does NOT mint a second voucher.
 *   * POST /api/portal/redeem activates the pooled code and builds the
 *     gateway redirect through the untouched redirect.ts.
 *
 * Only the two network edges are mocked: Pesepay initiate/decrypt/verify and
 * Ruijie Cloud's create-voucher call (via the ruijieMint boundary). Every
 * SQL statement, pool claim, mint insert and security stamp is production
 * code against the real schema. All fixture rows are deleted in afterAll.
 */
import 'dotenv/config';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import express from 'express';
import 'express-async-errors';
import request from 'supertest';

vi.hoisted(() => {
  process.env.PESEPAY_INTEGRATION_KEY = 'e2e-integration-key';
  process.env.PESEPAY_ENCRYPTION_KEY = '0123456789abcdef0123456789abcdef';
  if (!process.env.JWT_SECRET) process.env.JWT_SECRET = 'e2e-jwt-secret';
});

// Shared mutable state for the mocked Ruijie mint (vi.mock factories are
// hoisted, so the state has to live in vi.hoisted too).
const mintState = vi.hoisted(() => ({
  mintedCode: '',
  calls: [] as Array<{ tier: string; comment?: string }>,
}));

vi.mock('../src/services/pesepayService', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/services/pesepayService')>();
  return {
    ...actual,
    initiateEcoCashPayment: vi.fn(),
    initiatePesepayPayment: vi.fn(),
    decryptResponse: vi.fn(),
    verifyPaymentStatus: vi.fn().mockResolvedValue({ status: 'PENDING', found: false }),
  };
});

vi.mock('../src/services/ruijieMint', () => ({
  isRuijieCloudConfigured: () => true,
  findRuijieProfile: vi.fn(async () => ({
    ruijie_user_group_id: 'grp-e2e',
    ruijie_profile_uuid: 'prof-e2e',
    ruijie_group_name: 'E2E',
    time_period_min: 1440,
    quota_mb: 5120,
    no_of_device: 1,
    rate_limit_kbps: null,
  })),
  mintRuijieVoucherForTier: vi.fn(async (tier: string, comment?: string) => {
    mintState.calls.push({ tier, comment });
    return {
      codeNo: mintState.mintedCode,
      profile: 'prof-e2e',
      userGroupId: 'grp-e2e',
      expiryTime: 1893456000000,
      comment: comment || '',
    };
  }),
}));

import { pool } from '../src/db/pool';
import { paymentsRouter } from '../src/routes/payments';
import { portalRouter } from '../src/routes/portal';
import { errorHandler } from '../src/middleware/errorHandler';
import {
  initiateEcoCashPayment,
  initiatePesepayPayment,
  decryptResponse,
} from '../src/services/pesepayService';

const SUFFIX = String(Date.now()).slice(-8);
const TIER = `E2E${SUFFIX}`;
const PHONE = `26377${String(Date.now()).slice(-7)}`;
const POOLED_CODE = `e2epool${SUFFIX.toLowerCase()}`;
const MINTED_CODE = `e2emint${SUFFIX.toLowerCase()}`;
const PRICE = 5;

const paymentIds: string[] = [];

function createApp() {
  const app = express();
  app.use(express.json());
  app.use('/api/payments', paymentsRouter);
  app.use('/api/portal', portalRouter);
  // Surface route errors as JSON (like shifts.e2e) instead of an opaque 500.
  app.use(errorHandler);
  return app;
}

async function cleanup() {
  const codes = [POOLED_CODE, MINTED_CODE];
  const statements: Array<[string, any[]]> = [
    [`DELETE FROM ceo_notice_sales WHERE sale_id IN (SELECT id FROM sales WHERE voucher_code = ANY($1))`, [codes]],
    [`DELETE FROM ceo_notices WHERE voucher_code = ANY($1)`, [codes]],
    [`DELETE FROM access_log WHERE detail LIKE $1 OR detail LIKE $2`, [`%${POOLED_CODE}%`, `%${MINTED_CODE}%`]],
    [`DELETE FROM active_sessions WHERE voucher_code = ANY($1)`, [codes]],
    [`DELETE FROM sales WHERE voucher_code = ANY($1)`, [codes]],
    [`DELETE FROM transactions WHERE voucher_code = ANY($1)`, [codes]],
    [`DELETE FROM ruijie_vouchers WHERE tier_name = $1`, [TIER]],
    [`DELETE FROM vouchers WHERE package_tier = $1`, [TIER]],
    [`DELETE FROM payments WHERE id = ANY($1::uuid[])`, [paymentIds]],
    [`DELETE FROM users WHERE phone = $1 OR voucher_code = ANY($2)`, [PHONE, codes]],
    [`DELETE FROM packages WHERE tier_name = $1`, [TIER]],
  ];
  for (const [sql, params] of statements) {
    try {
      await pool.query(sql, params);
    } catch (err) {
      console.warn(`[e2e cleanup] skipped statement (${(err as Error).message}): ${sql.slice(0, 60)}...`);
    }
  }
}

beforeAll(async () => {
  mintState.mintedCode = MINTED_CODE;
  const sanity = await pool.query(`SELECT to_regclass('public.payments') AS t, to_regclass('public.ruijie_vouchers') AS r`);
  if (!sanity.rows[0]?.t || !sanity.rows[0]?.r) {
    throw new Error('E2E schema missing — run `npm run migrate` first (see vitest.e2e.config.ts).');
  }
  // Additive schema the production code already requires but migrate.ts does
  // not yet create (applied out-of-band on the live DB): the voucher-pool
  // columns and the portal redemption session ledger. Idempotent no-ops on
  // any DB that already has them.
  await pool.query(`ALTER TABLE ruijie_vouchers ADD COLUMN IF NOT EXISTS pool_status TEXT NOT NULL DEFAULT 'available'`);
  await pool.query(`ALTER TABLE ruijie_vouchers ADD COLUMN IF NOT EXISTS assigned_at TIMESTAMPTZ`);
  // Same story for columns migrate.ts adds further down (customer name on
  // payments, voucher security stamps/batching on vouchers) — mirrored here
  // with migrate's exact types so stale local schemas can run this spec.
  await pool.query(`ALTER TABLE payments ADD COLUMN IF NOT EXISTS customer_name TEXT`);
  await pool.query(`ALTER TABLE vouchers ADD COLUMN IF NOT EXISTS serial_no TEXT`);
  await pool.query(`ALTER TABLE vouchers ADD COLUMN IF NOT EXISTS signature TEXT`);
  await pool.query(`ALTER TABLE vouchers ADD COLUMN IF NOT EXISTS shelf_expires_at TIMESTAMPTZ`);
  await pool.query(`ALTER TABLE vouchers ADD COLUMN IF NOT EXISTS batch_id TEXT`);
  await pool.query(`ALTER TABLE vouchers ADD COLUMN IF NOT EXISTS batch_index INTEGER`);
  await pool.query(`ALTER TABLE vouchers ADD COLUMN IF NOT EXISTS batch_count INTEGER`);
  await pool.query(`ALTER TABLE vouchers ADD COLUMN IF NOT EXISTS batch_digest TEXT`);
  await pool.query(`ALTER TABLE vouchers ADD COLUMN IF NOT EXISTS client_mac TEXT`);
  await pool.query(`ALTER TABLE vouchers ADD COLUMN IF NOT EXISTS client_ip INET`);
  await pool.query(`ALTER TABLE access_log ADD COLUMN IF NOT EXISTS request_method TEXT`);
  await pool.query(`ALTER TABLE access_log ADD COLUMN IF NOT EXISTS request_url TEXT`);
  await pool.query(`ALTER TABLE access_log ADD COLUMN IF NOT EXISTS http_status INTEGER`);
  await pool.query(`
    CREATE TABLE IF NOT EXISTS active_sessions (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      session_token TEXT UNIQUE,
      user_id UUID,
      voucher_id UUID,
      voucher_code TEXT,
      client_mac TEXT,
      client_ip INET,
      package_tier TEXT,
      duration_min INTEGER,
      bandwidth_mbps_up INTEGER,
      bandwidth_mbps_down INTEGER,
      data_limit_gb NUMERIC(10,2),
      is_uncapped BOOLEAN NOT NULL DEFAULT FALSE,
      started_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      expires_at TIMESTAMPTZ,
      last_seen_at TIMESTAMPTZ,
      status TEXT NOT NULL DEFAULT 'active',
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )`);
  await cleanup();
  await pool.query(
    `INSERT INTO packages (tier_name, display_name, price_amount, price_currency, billing_period,
       duration_min, data_limit_gb, is_uncapped, bandwidth_mbps_up, bandwidth_mbps_down, max_devices)
     VALUES ($1, 'E2E Portal Payment', $2, 'USD', 'daily', 1440, 5, FALSE, 2, 10, 1)`,
    [TIER, PRICE]
  );
  // One Ruijie-designed pool voucher already minted in Ruijie, waiting in stock.
  await pool.query(
    `INSERT INTO ruijie_vouchers (code_no, tier_name, user_group_id, profile_uuid, ruijie_expiry, source, comment, pool_status)
     VALUES ($1, $2, 'grp-e2e', 'prof-e2e', 1893456000000, 'seed', 'E2E pool seed', 'available')
     ON CONFLICT (code_no) DO NOTHING`,
    [POOLED_CODE, TIER]
  );
});

afterAll(async () => {
  await cleanup();
  await pool.end();
});

describe('portal payment -> Ruijie voucher issuance -> redemption (e2e)', () => {
  it('EcoCash initiate -> webhook claims the pooled Ruijie voucher with security stamps', async () => {
    (initiateEcoCashPayment as any).mockResolvedValue({
      success: true,
      pollUrl: 'https://pay.example/poll',
      transactionId: 'PSP-E2E-ECO',
    });

    const init = await request(createApp())
      .post('/api/payments/initiate')
      .send({
        payment_rail: 'ecocash',
        tier: TIER,
        phone: PHONE,
        fullName: 'E2E Customer',
        currency: 'USD',
        macAddress: 'AA:BB:CC:DD:EE:01',
      });
    expect(init.status, JSON.stringify(init.body)).toBe(200);
    expect(init.body.paymentRail).toBe('ecocash');
    expect(init.body.statusToken).toBeTruthy();
    paymentIds.push(String(init.body.paymentId));

    (decryptResponse as any).mockReturnValue({
      merchantReference: init.body.reference,
      transactionStatus: 'SUCCESS',
      amount: PRICE,
    });
    const wh = await request(createApp()).post('/api/payments/webhook').send({ payload: 'e2e' });
    expect(wh.status).toBe(200);
    expect(wh.body.voucherCode).toBe(POOLED_CODE);
    // Pool had stock, so the Ruijie mint API must NOT have been called.
    expect(mintState.calls.length).toBe(0);

    const status = await request(createApp()).get(
      `/api/payments/status/${init.body.paymentId}?token=${encodeURIComponent(init.body.statusToken)}`
    );
    expect(status.status).toBe(200);
    expect(status.body.status).toBe('completed');
    expect(status.body.voucherCode).toBe(POOLED_CODE);
    expect(status.body.durationMin).toBe(1440);

    // Real DB consequences of the untouched issuance path.
    const poolRow = await pool.query(
      `SELECT pool_status, payment_id::text AS payment_id, source FROM ruijie_vouchers WHERE code_no = $1`,
      [POOLED_CODE]
    );
    expect(poolRow.rows[0]?.pool_status).toBe('assigned');
    expect(poolRow.rows[0]?.payment_id).toBe(String(init.body.paymentId));
    expect(poolRow.rows[0]?.source).toBe('online');

    const voucher = await pool.query(
      `SELECT serial_no, signature, shelf_expires_at, package_tier, holder_phone
         FROM vouchers WHERE code = $1`,
      [POOLED_CODE]
    );
    expect(voucher.rows[0]?.package_tier).toBe(TIER);
    expect(voucher.rows[0]?.serial_no).toBeTruthy();
    expect(voucher.rows[0]?.signature).toBeTruthy();
    expect(voucher.rows[0]?.shelf_expires_at).toBeTruthy();

    const sale = await pool.query(`SELECT COUNT(*)::int AS c FROM sales WHERE voucher_code = $1`, [POOLED_CODE]);
    expect(sale.rows[0]?.c).toBe(1);

    // Every online voucher records the buyer's name for accounting/forensics,
    // and the status snapshot exposes the recorded serial (never a derived one).
    const holder = await pool.query(`SELECT holder_name, holder_phone, serial_no FROM vouchers WHERE code = $1`, [POOLED_CODE]);
    expect(holder.rows[0]?.holder_name).toBe('E2E Customer');
    expect(holder.rows[0]?.holder_phone).toBe(PHONE);
    expect(status.body.serialNo).toBe(holder.rows[0]?.serial_no);
    expect(status.body.shelfExpiresAt).toBeTruthy();

    // Replayed webhook must not mint/book a second time.
    const replay = await request(createApp()).post('/api/payments/webhook').send({ payload: 'e2e' });
    expect(replay.status).toBe(200);
    const saleAfter = await pool.query(`SELECT COUNT(*)::int AS c FROM sales WHERE voucher_code = $1`, [POOLED_CODE]);
    expect(saleAfter.rows[0]?.c).toBe(1);
  });

  it('InnBucks initiate -> webhook falls back to the Ruijie mint when the pool is drained', async () => {
    (initiatePesepayPayment as any).mockResolvedValue({
      success: true,
      referenceNumber: 'PSP-E2E-INN',
      instructions: 'Approve in the InnBucks app',
      authorizationCode: '112233',
    });

    const init = await request(createApp())
      .post('/api/payments/initiate')
      .send({
        payment_rail: 'innbucks',
        tier: TIER,
        phone: PHONE,
        fullName: 'E2E Customer',
        currency: 'USD',
      });
    expect(init.status, JSON.stringify(init.body)).toBe(200);
    expect(init.body.paymentRail).toBe('innbucks');
    expect(init.body.authorizationCode).toBe('112233');
    paymentIds.push(String(init.body.paymentId));

    (decryptResponse as any).mockReturnValue({
      merchantReference: init.body.reference,
      transactionStatus: 'SUCCESS',
      amount: PRICE,
    });
    const wh = await request(createApp()).post('/api/payments/webhook').send({ payload: 'e2e' });
    expect(wh.status).toBe(200);
    expect(wh.body.voucherCode).toBe(MINTED_CODE);
    expect(mintState.calls.length).toBe(1);
    expect(mintState.calls[0]?.tier).toBe(TIER);

    const issued = await pool.query(
      `SELECT source, user_group_id, profile_uuid, payment_id::text AS payment_id
         FROM ruijie_vouchers WHERE code_no = $1`,
      [MINTED_CODE]
    );
    expect(issued.rows[0]?.source).toBe('online');
    expect(issued.rows[0]?.user_group_id).toBe('grp-e2e');
    expect(issued.rows[0]?.profile_uuid).toBe('prof-e2e');
    expect(issued.rows[0]?.payment_id).toBe(String(init.body.paymentId));

    const voucher = await pool.query(`SELECT serial_no, signature FROM vouchers WHERE code = $1`, [MINTED_CODE]);
    expect(voucher.rows[0]?.serial_no).toBeTruthy();
    expect(voucher.rows[0]?.signature).toBeTruthy();
  });

  it('redeems the issued code through the untouched portal + Ruijie redirect path', async () => {
    const res = await request(createApp())
      .post(
        '/api/portal/redeem?client_mac=AA%3ABB%3ACC%3ADD%3AEE%3A01' +
          '&login_url=https%3A%2F%2Fportal.example%2Flogin&url=https%3A%2F%2Fexample.com%2F'
      )
      .send({ voucherCode: POOLED_CODE, fullName: 'E2E Customer' });

    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.voucherCode).toBe(POOLED_CODE);
    expect(typeof res.body.redirectUrl).toBe('string');
    expect(res.body.redirectUrl.length).toBeGreaterThan(0);

    const voucher = await pool.query(`SELECT used_count FROM vouchers WHERE code = $1`, [POOLED_CODE]);
    expect(Number(voucher.rows[0]?.used_count)).toBeGreaterThanOrEqual(1);
  });
});
