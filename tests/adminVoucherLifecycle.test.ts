import 'express-async-errors';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import express from 'express';
import request from 'supertest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const { mockPoolQuery, mockClientQuery, mockClientRelease, mockPoolConnect } = vi.hoisted(() => {
  const mockPoolQuery = vi.fn();
  const mockClientQuery = vi.fn();
  const mockClientRelease = vi.fn();
  const mockPoolConnect = vi.fn();
  return { mockPoolQuery, mockClientQuery, mockClientRelease, mockPoolConnect };
});

vi.mock('../src/db/pool', () => ({
  pool: { query: mockPoolQuery, connect: mockPoolConnect },
}));

vi.mock('../src/middleware/adminAuth', () => ({
  requireAdminAuth: vi.fn(),
  requireAdminAuthAllowLocked: vi.fn((_req: any, _res: any, next: any) => next()),
  requireRole: () => vi.fn((_req: any, _res: any, next: any) => next()),
}));

vi.mock('../src/middleware/rbac', () => ({
  PERMISSIONS: {
    SYSTEM_DEVELOPER: 'system.developer',
    COMPANY_ADMIN: 'company.admin',
    OPERATIONS_MANAGE: 'operations.manage',
    FINANCE_VIEW: 'finance.view',
    TRANSIT_FIELD_APP: 'transit.field_app',
    ROUTE_TEMPLATES_MANAGE: 'route.templates.manage',
  },
  requirePermission: () => vi.fn((_req: any, _res: any, next: any) => next()),
  scopeVoucherCondition: vi.fn(() => null),
  scopeUserVoucherCodeCondition: vi.fn(() => null),
  loadPermissions: vi.fn(() => Promise.resolve([])),
  FIELD_STAFF_ROLES: ['CONDUCTOR', 'DRIVER', 'TICKET_SELLER'],
}));

vi.mock('../src/routes/adminAuth', async () => {
  const actual: any = await vi.importActual('../src/routes/adminAuth');
  return { ...actual, recordAuditLog: vi.fn().mockResolvedValue(undefined) };
});

import { requireAdminAuth } from '../src/middleware/adminAuth';
import { adminRouter } from '../src/routes/admin';

function createApp() {
  const app = express();
  app.use(express.json());
  app.use('/api/admin', adminRouter);
  return app;
}

function mockAuth(user: { id: string; role: string; fullName: string }) {
  (requireAdminAuth as any).mockImplementation((_req: any, _res: any, next: any) => {
    _req.adminUser = { id: user.id, email: `${user.role}@test`, role: user.role, fullName: user.fullName };
    next();
  });
}

/** The literal the scope loader runs, so tests can assert the emitted SQL. */
const sqlOf = (call: unknown[]) => String((call as any[])[0]);
const paramsOf = (call: unknown[]) => (call as any[])[1] as unknown[];

beforeEach(() => {
  vi.clearAllMocks();
  // clearAllMocks does NOT drain a mockResolvedValueOnce queue, so a row queued
  // by one test would leak into the next and make it assert against stale data.
  mockPoolQuery.mockReset();
  mockClientQuery.mockReset();
  mockClientRelease.mockReset();
  mockPoolConnect.mockReset();
  mockPoolConnect.mockResolvedValue({ query: mockClientQuery, release: mockClientRelease });
});

const VOUCHER_ROW = {
  id: 'v-1',
  code: 'ABC123',
  package_tier: 'PreLite',
  expires_at: null,
  is_disabled: false,
  deleted_at: null,
  used_count: 1,
  max_uses: 1,
};

describe('GET /api/admin/vouchers', () => {
  it('returns the paginated envelope the table expects', async () => {
    mockAuth({ id: 'ceo-1', role: 'CEO', fullName: 'Boss' });
    mockPoolQuery
      .mockResolvedValueOnce({ rows: [{ n: 57 }] })          // count
      .mockResolvedValueOnce({ rows: [{ id: 'v-1', status: 'Active' }] }); // page

    const res = await request(createApp()).get('/api/admin/vouchers');

    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ total: 57, page: 1, pageSize: 25 });
    expect(Array.isArray(res.body.vouchers)).toBe(true);
  });

  it('excludes soft-deleted vouchers', async () => {
    mockAuth({ id: 'ceo-1', role: 'CEO', fullName: 'Boss' });
    mockPoolQuery
      .mockResolvedValueOnce({ rows: [{ n: 0 }] })
      .mockResolvedValueOnce({ rows: [] });

    await request(createApp()).get('/api/admin/vouchers');

    expect(sqlOf(mockPoolQuery.mock.calls[0])).toContain('v.deleted_at IS NULL');
  });

  it('joins the derived status view rather than reading a stored column', async () => {
    mockAuth({ id: 'ceo-1', role: 'CEO', fullName: 'Boss' });
    mockPoolQuery
      .mockResolvedValueOnce({ rows: [{ n: 0 }] })
      .mockResolvedValueOnce({ rows: [] });

    await request(createApp()).get('/api/admin/vouchers');

    const dataSql = sqlOf(mockPoolQuery.mock.calls[1]);
    expect(dataSql).toContain('voucher_status vs');
    expect(dataSql).toContain('vs.status');
  });

  it('scopes Staff to only the vouchers they sold', async () => {
    mockAuth({ id: 'staff-9', role: 'Staff', fullName: 'Staff Jane' });
    mockPoolQuery
      .mockResolvedValueOnce({ rows: [{ n: 0 }] })
      .mockResolvedValueOnce({ rows: [] });

    await request(createApp()).get('/api/admin/vouchers');

    const countSql = sqlOf(mockPoolQuery.mock.calls[0]);
    expect(countSql).toContain('v.sold_by = $1');
    expect(paramsOf(mockPoolQuery.mock.calls[0])).toEqual(['staff-9']);
  });

  it('does not scope Manager or CEO', async () => {
    mockAuth({ id: 'mgr-1', role: 'Manager', fullName: 'Manager Mike' });
    mockPoolQuery
      .mockResolvedValueOnce({ rows: [{ n: 0 }] })
      .mockResolvedValueOnce({ rows: [] });

    await request(createApp()).get('/api/admin/vouchers');

    expect(sqlOf(mockPoolQuery.mock.calls[0])).not.toContain('v.sold_by');
  });

  it('lowercases the search term and matches on code', async () => {
    mockAuth({ id: 'ceo-1', role: 'CEO', fullName: 'Boss' });
    mockPoolQuery
      .mockResolvedValueOnce({ rows: [{ n: 0 }] })
      .mockResolvedValueOnce({ rows: [] });

    await request(createApp()).get('/api/admin/vouchers?search=AbC');

    const countSql = sqlOf(mockPoolQuery.mock.calls[0]);
    expect(countSql).toContain('lower(v.code) LIKE');
    expect(paramsOf(mockPoolQuery.mock.calls[0])).toContain('%abc%');
  });

  it('ignores an unrecognised status filter instead of erroring', async () => {
    mockAuth({ id: 'ceo-1', role: 'CEO', fullName: 'Boss' });
    mockPoolQuery
      .mockResolvedValueOnce({ rows: [{ n: 0 }] })
      .mockResolvedValueOnce({ rows: [] });

    const res = await request(createApp()).get('/api/admin/vouchers?status=%27%3B+DROP+TABLE+vouchers%3B--');

    expect(res.status).toBe(200);
    expect(sqlOf(mockPoolQuery.mock.calls[0])).not.toContain('vs.status =');
  });

  it('status=Online filters to vouchers in use right now (same derivation as device_count)', async () => {
    mockAuth({ id: 'ceo-1', role: 'CEO', fullName: 'Boss' });
    mockPoolQuery
      .mockResolvedValueOnce({ rows: [{ n: 2 }] })
      .mockResolvedValueOnce({ rows: [] });

    const res = await request(createApp()).get('/api/admin/vouchers?status=Online');

    expect(res.status).toBe(200);
    const countSql = sqlOf(mockPoolQuery.mock.calls[0]);
    expect(countSql).toContain('ruijie_active_clients');
    expect(countSql).toContain('FROM voucher_devices vd');
    expect(countSql).not.toContain('vs.status =');
    // Both the count and the data query carry the presence filter.
    expect(sqlOf(mockPoolQuery.mock.calls[1])).toContain('ruijie_active_clients');
  });

  it('rejects a sort key that is not on the whitelist', async () => {
    mockAuth({ id: 'ceo-1', role: 'CEO', fullName: 'Boss' });
    mockPoolQuery
      .mockResolvedValueOnce({ rows: [{ n: 0 }] })
      .mockResolvedValueOnce({ rows: [] });

    const res = await request(createApp()).get('/api/admin/vouchers?sort=deleted_at&dir=asc');
    expect(res.status).toBe(200);
    const dataSql = sqlOf(mockPoolQuery.mock.calls[1]);
    expect(dataSql).toContain('ORDER BY COALESCE(ren.last_renewed_at, v.created_at) ASC');
    expect(dataSql).not.toContain('ORDER BY v.deleted_at');
  });

  it('derives the activation time from the current (post-renewal) cycle', async () => {
    mockAuth({ id: 'ceo-1', role: 'CEO', fullName: 'Boss' });
    mockPoolQuery
      .mockResolvedValueOnce({ rows: [{ n: 0 }] })
      .mockResolvedValueOnce({ rows: [] });

    await request(createApp()).get('/api/admin/vouchers');

    const dataSql = sqlOf(mockPoolQuery.mock.calls[1]);
    // First redemption at/after the last renewal supersedes the stored column,
    // so a renewed + re-activated voucher shows THIS cycle's activation date
    // in the list and detail views — never the original first-ever date.
    expect(dataSql).toContain('vr.created_at >= COALESCE(ren.last_renewed_at');
    expect(dataSql).toContain('AS first_redeemed_at');
  });

  it('clamps pageSize and page into safe bounds', async () => {
    mockAuth({ id: 'ceo-1', role: 'CEO', fullName: 'Boss' });
    mockPoolQuery
      .mockResolvedValueOnce({ rows: [{ n: 0 }] })
      .mockResolvedValueOnce({ rows: [] });

    const res = await request(createApp()).get('/api/admin/vouchers?pageSize=99999&page=-4');

    expect(res.body.page).toBe(1);
    expect(res.body.pageSize).toBe(200);
  });

  it('computes quota bytes on a binary base to match enforcement', async () => {
    mockAuth({ id: 'ceo-1', role: 'CEO', fullName: 'Boss' });
    mockPoolQuery
      .mockResolvedValueOnce({ rows: [{ n: 0 }] })
      .mockResolvedValueOnce({ rows: [] });

    await request(createApp()).get('/api/admin/vouchers');

    expect(sqlOf(mockPoolQuery.mock.calls[1])).toContain('1073741824');
  });
});

describe('POST /api/admin/vouchers/:id/disable', () => {
  it('disables by default and flips the stored flag', async () => {
    mockAuth({ id: 'ceo-1', role: 'CEO', fullName: 'Boss' });
    mockPoolQuery.mockResolvedValueOnce({ rows: [VOUCHER_ROW] });
    mockClientQuery.mockImplementation(async (sql: string) => {
      if (sql === 'BEGIN' || sql === 'COMMIT' || sql === 'ROLLBACK') return { rows: [], rowCount: 0 };
      if (sql.includes('UPDATE vouchers')) {
        return { rows: [{ id: 'v-1', code: 'ABC123', is_disabled: true }], rowCount: 1 };
      }
      return { rows: [], rowCount: 0 };
    });

    const res = await request(createApp()).post('/api/admin/vouchers/v-1/disable').send({});

    expect(res.status).toBe(200);
    expect(res.body.is_disabled).toBe(true);
    const updateCall = mockClientQuery.mock.calls.find(c => String(c[0]).includes('SET is_disabled = $1'))!;
    expect(sqlOf(updateCall)).toContain('SET is_disabled = $1');
    expect(paramsOf(updateCall)[0]).toBe(true);
  });

  it('re-enables when disabled is explicitly false', async () => {
    mockAuth({ id: 'ceo-1', role: 'CEO', fullName: 'Boss' });
    mockPoolQuery.mockResolvedValueOnce({ rows: [VOUCHER_ROW] });
    mockClientQuery.mockImplementation(async (sql: string) => {
      if (sql === 'BEGIN' || sql === 'COMMIT' || sql === 'ROLLBACK') return { rows: [], rowCount: 0 };
      if (sql.includes('UPDATE vouchers')) {
        return { rows: [{ id: 'v-1', code: 'ABC123', is_disabled: false }], rowCount: 1 };
      }
      return { rows: [], rowCount: 0 };
    });

    const res = await request(createApp()).post('/api/admin/vouchers/v-1/disable').send({ disabled: false });

    expect(res.body.is_disabled).toBe(false);
    const updateCall = mockClientQuery.mock.calls.find(c => String(c[0]).includes('SET is_disabled = $1'))!;
    expect(paramsOf(updateCall)[0]).toBe(false);
  });

  it('404s for an unknown voucher', async () => {
    mockAuth({ id: 'ceo-1', role: 'CEO', fullName: 'Boss' });
    mockPoolQuery.mockResolvedValueOnce({ rows: [] });

    const res = await request(createApp()).post('/api/admin/vouchers/nope/disable').send({});

    expect(res.status).toBe(404);
  });

  it('will not let Staff touch a voucher they did not sell', async () => {
    mockAuth({ id: 'staff-9', role: 'Staff', fullName: 'Staff Jane' });
    mockPoolQuery.mockResolvedValueOnce({ rows: [] });

    const res = await request(createApp()).post('/api/admin/vouchers/v-1/disable').send({});

    expect(res.status).toBe(404);
    expect(sqlOf(mockPoolQuery.mock.calls[0])).toContain('v.sold_by = $2');
  });
});

describe('POST /api/admin/vouchers/:id/extend', () => {
  it('extends the code shelf life from now when expires_at is NULL', async () => {
    mockAuth({ id: 'ceo-1', role: 'CEO', fullName: 'Boss' });
    mockPoolQuery.mockResolvedValueOnce({ rows: [{ ...VOUCHER_ROW, expires_at: null }] });
    mockClientQuery.mockImplementation((sql: string) => {
      if (sql === 'BEGIN' || sql === 'COMMIT') return Promise.resolve({ rows: [] });
      return Promise.resolve({ rows: [{ id: 'v-1', code: 'ABC123', expires_at: '2026-01-01' }], rowCount: 1 });
    });

    const res = await request(createApp())
      .post('/api/admin/vouchers/v-1/extend')
      .send({ minutes: 1440 });

    expect(res.status).toBe(200);
    const updateSql = String(mockClientQuery.mock.calls.find((c: any) => String(c[0]).includes('COALESCE(expires_at'))?.[0]);
    expect(updateSql).toContain('COALESCE(expires_at, NOW())');
  });

  it('casts the interval parameter to text so integer || text never runs', async () => {
    mockAuth({ id: 'ceo-1', role: 'CEO', fullName: 'Boss' });
    mockPoolQuery.mockResolvedValueOnce({ rows: [VOUCHER_ROW] });
    mockClientQuery.mockImplementation((sql: string) => {
      if (sql === 'BEGIN' || sql === 'COMMIT') return Promise.resolve({ rows: [] });
      return Promise.resolve({ rows: [{ id: 'v-1', code: 'ABC123', expires_at: '2026-01-01' }], rowCount: 1 });
    });

    await request(createApp()).post('/api/admin/vouchers/v-1/extend').send({ minutes: 60 });

    const intervalSql = mockClientQuery.mock.calls
      .map((c: any) => String(c[0]))
      .filter((s: string) => s.includes('::interval'));
    expect(intervalSql.length).toBeGreaterThan(0);
    for (const sql of intervalSql) {
      expect(sql).toContain('$1::text');
    }
  });

  it('only touches subscriber sessions when explicitly asked', async () => {
    mockAuth({ id: 'ceo-1', role: 'CEO', fullName: 'Boss' });
    mockPoolQuery.mockResolvedValueOnce({ rows: [VOUCHER_ROW] });
    mockClientQuery.mockImplementation((sql: string) => {
      if (sql === 'BEGIN' || sql === 'COMMIT') return Promise.resolve({ rows: [] });
      if (String(sql).includes('UPDATE users')) return Promise.resolve({ rows: [{ id: 'u-1' }], rowCount: 1 });
      return Promise.resolve({ rows: [{ id: 'v-1', code: 'ABC123', expires_at: '2026-01-01' }], rowCount: 1 });
    });

    const res = await request(createApp())
      .post('/api/admin/vouchers/v-1/extend')
      .send({ minutes: 60, extendSessions: true });

    expect(res.status).toBe(200);
    expect(res.body.sessions_extended).toBe(1);
    const touchedUsers = mockClientQuery.mock.calls.filter((c: any) => String(c[0]).includes('UPDATE users'));
    expect(touchedUsers).toHaveLength(1);
  });

  it('skips the session update entirely when extendSessions is absent', async () => {
    mockAuth({ id: 'ceo-1', role: 'CEO', fullName: 'Boss' });
    mockPoolQuery.mockResolvedValueOnce({ rows: [VOUCHER_ROW] });
    mockClientQuery.mockImplementation((sql: string) => {
      if (sql === 'BEGIN' || sql === 'COMMIT') return Promise.resolve({ rows: [] });
      return Promise.resolve({ rows: [{ id: 'v-1', code: 'ABC123', expires_at: '2026-01-01' }], rowCount: 1 });
    });

    const res = await request(createApp()).post('/api/admin/vouchers/v-1/extend').send({ minutes: 60 });

    expect(res.body.sessions_extended).toBe(0);
    expect(mockClientQuery.mock.calls.filter((c: any) => String(c[0]).includes('UPDATE users'))).toHaveLength(0);
  });

  it('rejects a non-positive or non-numeric duration', async () => {
    mockAuth({ id: 'ceo-1', role: 'CEO', fullName: 'Boss' });
    mockPoolQuery.mockResolvedValueOnce({ rows: [VOUCHER_ROW] });

    for (const body of [{ minutes: 0 }, { minutes: -5 }, { minutes: 'abc' }, {}]) {
      mockPoolQuery.mockClear();
      mockPoolQuery.mockResolvedValueOnce({ rows: [VOUCHER_ROW] });
      const res = await request(createApp()).post('/api/admin/vouchers/v-1/extend').send(body);
      expect(res.status).toBe(422);
    }
  });

  it('caps an absurd duration at one year', async () => {
    mockAuth({ id: 'ceo-1', role: 'CEO', fullName: 'Boss' });
    mockPoolQuery.mockResolvedValueOnce({ rows: [VOUCHER_ROW] });

    const res = await request(createApp())
      .post('/api/admin/vouchers/v-1/extend')
      .send({ minutes: 99999999 });

    expect(res.status).toBe(422);
    expect(res.body.error).toContain('525600');
  });

  it('rolls back when the update throws', async () => {
    mockAuth({ id: 'ceo-1', role: 'CEO', fullName: 'Boss' });
    mockPoolQuery.mockResolvedValueOnce({ rows: [VOUCHER_ROW] });
    mockClientQuery.mockImplementation((sql: string) => {
      if (sql === 'ROLLBACK') return Promise.resolve({ rows: [] });
      if (sql === 'BEGIN') return Promise.resolve({ rows: [] });
      if (String(sql).includes('UPDATE vouchers')) return Promise.reject(new Error('boom'));
      return Promise.resolve({ rows: [] });
    });

    const res = await request(createApp()).post('/api/admin/vouchers/v-1/extend').send({ minutes: 60 });

    expect(res.status).toBe(500);
    expect(mockClientQuery.mock.calls.some((c: any) => String(c[0]) === 'ROLLBACK')).toBe(true);
  });
});

describe('POST /api/admin/vouchers/:id/reset-mac', () => {
  it('deactivates active bindings instead of deleting the audit rows', async () => {
    mockAuth({ id: 'ceo-1', role: 'CEO', fullName: 'Boss' });
    mockPoolQuery
      .mockResolvedValueOnce({ rows: [VOUCHER_ROW] })
      .mockResolvedValueOnce({ rows: [{ mac_address: 'AABBCCDDEEFF' }, { mac_address: '112233445566' }] });

    const res = await request(createApp()).post('/api/admin/vouchers/v-1/reset-mac');

    expect(res.status).toBe(200);
    expect(res.body.released).toBe(2);
    const sql = sqlOf(mockPoolQuery.mock.calls[1]);
    expect(sql).toContain('SET is_active = FALSE');
    expect(sql).toContain('unbound_at = NOW()');
    expect(sql).not.toContain('DELETE FROM');
  });

  it('is a no-op when nothing is bound', async () => {
    mockAuth({ id: 'ceo-1', role: 'CEO', fullName: 'Boss' });
    mockPoolQuery
      .mockResolvedValueOnce({ rows: [VOUCHER_ROW] })
      .mockResolvedValueOnce({ rows: [] });

    const res = await request(createApp()).post('/api/admin/vouchers/v-1/reset-mac');

    expect(res.body.released).toBe(0);
  });
});

describe('DELETE /api/admin/vouchers/:id', () => {
  it('soft deletes rather than cascading away the redemption trail', async () => {
    mockAuth({ id: 'ceo-1', role: 'CEO', fullName: 'Boss' });
    mockPoolQuery
      .mockResolvedValueOnce({ rows: [VOUCHER_ROW] })
      .mockResolvedValueOnce({ rows: [{ code: 'ABC123' }] });

    const res = await request(createApp()).delete('/api/admin/vouchers/v-1');

    expect(res.status).toBe(200);
    const sql = sqlOf(mockPoolQuery.mock.calls[1]);
    expect(sql).toContain('SET deleted_at = NOW()');
    expect(sql).toContain('is_disabled = TRUE');
    expect(sql).not.toMatch(/DELETE\s+FROM\s+vouchers/i);
  });

  it('404s on a second delete because the row is already tombstoned', async () => {
    mockAuth({ id: 'ceo-1', role: 'CEO', fullName: 'Boss' });
    mockPoolQuery.mockResolvedValueOnce({ rows: [] });

    const res = await request(createApp()).delete('/api/admin/vouchers/v-1');

    expect(res.status).toBe(404);
  });
});

describe('POST /api/admin/vouchers/:id/renew', () => {
  const RENEW_ROW = {
    ...VOUCHER_ROW,
    price_amount: '4.99',
    duration_min: 720,
    data_limit_gb: 5,
    is_uncapped: false,
    bandwidth_mbps_up: 5,
    bandwidth_mbps_down: 5,
    max_devices: 1,
    activated_at: '2026-10-01T10:00:00Z',
  };

  /** Drives the renew transaction: BEGIN → lock → duplicate check → UPDATE → INSERT → COMMIT. */
  function seedTransaction(options: { recent?: Array<{ id: string }>; pkg?: any } = {}) {
    mockPoolQuery.mockResolvedValueOnce({ rows: [RENEW_ROW] });
    if (options.pkg) mockPoolQuery.mockResolvedValueOnce({ rows: [options.pkg] });
    mockClientQuery.mockImplementation((sql: string) => {
      const s = String(sql);
      if (s === 'BEGIN' || s === 'COMMIT' || s === 'ROLLBACK') return Promise.resolve({ rows: [], rowCount: 0 });
      if (s.includes('pg_advisory_xact_lock')) return Promise.resolve({ rows: [{ locked: true }], rowCount: 1 });
      if (s.includes("sale_type = 'renewal'")) {
        return Promise.resolve({ rows: options.recent ?? [], rowCount: (options.recent ?? []).length });
      }
      if (s.includes('INSERT INTO sales')) {
        return Promise.resolve({
          rows: [{ id: 'sale-1', amount: 4.99, currency: 'USD', sale_type: 'renewal', sold_at: '2026-10-14T00:00:00Z' }],
          rowCount: 1,
        });
      }
      if (s.includes('UPDATE vouchers')) {
        return Promise.resolve({
          rows: [{ ...RENEW_ROW, expires_at: '2026-11-14T00:00:00Z', used_count: 0, is_disabled: false }],
          rowCount: 1,
        });
      }
      return Promise.resolve({ rows: [], rowCount: 0 });
    });
  }

  const saleInsert = () =>
    mockClientQuery.mock.calls.map(c => String(c[0])).find(s => s.includes('INSERT INTO sales')) ?? '';
  const voucherUpdate = () =>
    mockClientQuery.mock.calls.map(c => String(c[0])).find(s => s.includes('UPDATE vouchers')) ?? '';
  const updateParams = () =>
    paramsOf(mockClientQuery.mock.calls.find(c => String(c[0]).includes('UPDATE vouchers'))!);

  it('re-arms the code AND books the resale so the revenue cannot slip', async () => {
    mockAuth({ id: 'ceo-1', role: 'CEO', fullName: 'Boss' });
    seedTransaction();

    // Cash renew books immediately; EcoCash renewals are payment-first
    // (initiate + fulfil on confirmation — see tests/voucherSalePayments.test.ts).
    const res = await request(createApp())
      .post('/api/admin/vouchers/v-1/renew')
      .send({ durationMin: 720, priceAmount: 4.99, paymentMethod: 'Cash' });

    expect(res.status).toBe(201);
    expect(res.body.renewed).toBe(true);
    expect(res.body.sale.sale_type).toBe('renewal');

    expect(saleInsert()).toContain('INSERT INTO sales');
    expect(saleInsert()).toContain("'renewal'");
    const insert = mockClientQuery.mock.calls.find(c => String(c[0]).includes('INSERT INTO sales'))!;
    expect(paramsOf(insert)[4]).toBe(4.99);
  });

  it('clears used_count and expiry so a spent/expired PIN is redeemable again', async () => {
    mockAuth({ id: 'ceo-1', role: 'CEO', fullName: 'Boss' });
    seedTransaction();

    await request(createApp()).post('/api/admin/vouchers/v-1/renew').send({ priceAmount: 4.99 });

    const sql = voucherUpdate();
    expect(sql).toMatch(/used_count\s*=\s*0/);
    expect(sql).toContain('is_disabled    = FALSE');
    // Renewing early must add on top of the current expiry, never clobber it.
    expect(sql).toContain('GREATEST(NOW(), COALESCE(expires_at, NOW()))');
    expect(sql).toContain('$1::text');
    // No durationMin in the body → falls back to the voucher's own duration_min.
    expect(updateParams()[0]).toBe(720);
  });

  it('stamps activated_at at renewal so the new cycle carries the current date', async () => {
    mockAuth({ id: 'ceo-1', role: 'CEO', fullName: 'Boss' });
    seedTransaction();

    await request(createApp()).post('/api/admin/vouchers/v-1/renew').send({ priceAmount: 4.99 });

    const sql = voucherUpdate();
    // The renewed cycle's activation anchor is the renewal moment itself —
    // the voucher list, consumption detail and /api/check-usage all read
    // activated_at, so they show this cycle's date, not the original one.
    expect(sql).toMatch(/activated_at\s*=\s*NOW\(\)/);
    expect(sql).toContain('activated_at');
  });

  it('resets the data quota by default and leaves it alone when told not to', async () => {
    mockAuth({ id: 'ceo-1', role: 'CEO', fullName: 'Boss' });
    seedTransaction();
    await request(createApp()).post('/api/admin/vouchers/v-1/renew').send({ priceAmount: 4.99 });
    expect(updateParams()[1]).toBe(true);

    vi.clearAllMocks();
    mockPoolConnect.mockResolvedValue({ query: mockClientQuery, release: mockClientRelease });
    seedTransaction();
    await request(createApp())
      .post('/api/admin/vouchers/v-1/renew')
      .send({ priceAmount: 4.99, resetDataQuota: false });
    expect(updateParams()[1]).toBe(false);
  });

  it('applies a package swap to the voucher alongside the renewal', async () => {
    mockAuth({ id: 'ceo-1', role: 'CEO', fullName: 'Boss' });
    seedTransaction({
      pkg: {
        tier_name: 'PreMax',
        duration_min: 43200,
        data_limit_gb: null,
        is_uncapped: true,
        bandwidth_mbps_up: 15,
        bandwidth_mbps_down: 15,
        max_devices: 2,
        price_amount: '34.99',
      },
    });

    const res = await request(createApp())
      .post('/api/admin/vouchers/v-1/renew')
      .send({ packageTier: 'PreMax' });

    expect(res.status).toBe(201);
    expect(res.body.package_swapped).toBe('PreMax');
    const sql = voucherUpdate();
    expect(sql).toContain('package_tier');
    expect(sql).toContain('bandwidth_mbps_up');
    expect(updateParams()[0]).toBe(43200);
    expect(updateParams()[2]).toBe('PreMax');
    expect(updateParams()[3]).toBeNull();
    expect(updateParams()[4]).toBe(true);
    expect(updateParams()[5]).toBe(15);
    expect(updateParams()[6]).toBe(15);
    expect(updateParams()[7]).toBe(2);
  });

  it('refuses a non-positive amount so a renewal can never book nothing', async () => {
    mockAuth({ id: 'ceo-1', role: 'CEO', fullName: 'Boss' });

    for (const body of [{ priceAmount: 0 }, { priceAmount: -5 }, { priceAmount: 'abc' }]) {
      mockPoolQuery.mockReset();
      mockPoolQuery.mockResolvedValueOnce({ rows: [RENEW_ROW] });
      const res = await request(createApp()).post('/api/admin/vouchers/v-1/renew').send(body);
      expect(res.status).toBe(422);
      expect(mockClientQuery).not.toHaveBeenCalled();
    }
  });

  it('defaults the amount from the voucher so a renewal still books a sale', async () => {
    mockAuth({ id: 'ceo-1', role: 'CEO', fullName: 'Boss' });
    seedTransaction();

    const res = await request(createApp()).post('/api/admin/vouchers/v-1/renew').send({});

    expect(res.status).toBe(201);
    expect(res.body.sale.sale_type).toBe('renewal');
    const insert = mockClientQuery.mock.calls.find(c => String(c[0]).includes('INSERT INTO sales'))!;
    expect(paramsOf(insert)[4]).toBe(4.99);
  });

  it('rejects a non-positive or absurd duration', async () => {
    mockAuth({ id: 'ceo-1', role: 'CEO', fullName: 'Boss' });

    for (const body of [{ durationMin: 0 }, { durationMin: -5 }, { durationMin: 'abc' }, { durationMin: 9999999 }]) {
      mockPoolQuery.mockReset();
      mockPoolQuery.mockResolvedValueOnce({ rows: [RENEW_ROW] });
      const res = await request(createApp())
        .post('/api/admin/vouchers/v-1/renew')
        .send({ ...body, priceAmount: 4.99 });
      expect(res.status).toBe(422);
      expect(mockClientQuery).not.toHaveBeenCalled();
    }
  });

  it('serialises double-clicks and rejects a renewal recorded seconds ago', async () => {
    mockAuth({ id: 'ceo-1', role: 'CEO', fullName: 'Boss' });
    seedTransaction({ recent: [{ id: 'sale-recent' }] });

    const res = await request(createApp())
      .post('/api/admin/vouchers/v-1/renew')
      .send({ priceAmount: 4.99 });

    expect(res.status).toBe(409);
    expect(voucherUpdate()).toBe('');
    expect(saleInsert()).toBe('');
    const lockCall = mockClientQuery.mock.calls.map(c => String(c[0])).find(s => s.includes('pg_advisory_xact_lock'));
    expect(lockCall).toContain('pg_advisory_xact_lock');
  });

  it('404s for an unknown voucher and scopes Staff to their own sales', async () => {
    mockAuth({ id: 'ceo-1', role: 'CEO', fullName: 'Boss' });
    mockPoolQuery.mockResolvedValueOnce({ rows: [] });
    expect((await request(createApp()).post('/api/admin/vouchers/nope/renew').send({ priceAmount: 1 })).status).toBe(404);

    mockAuth({ id: 'staff-9', role: 'Staff', fullName: 'Staff Jane' });
    mockPoolQuery.mockClear();
    mockPoolQuery.mockResolvedValueOnce({ rows: [] });
    const res = await request(createApp()).post('/api/admin/vouchers/v-1/renew').send({ priceAmount: 1 });
    expect(res.status).toBe(404);
    expect(sqlOf(mockPoolQuery.mock.calls[0])).toContain('v.sold_by = $2');
  });
});

/**
 * Regression guard: the prompts these routes came from asked for a stored
 * `status` column and a `/wispr/login` callback. Both would be regressions —
 * see AGENTS.md — so pin the decisions here.
 */
describe('POST /api/admin/vouchers/:id/void + /unvoid', () => {
  const SALE_ROW = { id: 'sale-1', amount: '15.00', handover_id: 'ho-1', handover_status: 'handed_over' };

  function mockVoidClient(voucherRow: any, salesRows: any[]) {
    mockClientQuery.mockImplementation(async (sql: string) => {
      if (sql === 'BEGIN' || sql === 'COMMIT' || sql === 'ROLLBACK') return { rows: [], rowCount: 0 };
      if (sql.includes('FROM vouchers') && sql.includes('FOR UPDATE')) return { rows: [voucherRow], rowCount: 1 };
      if (sql.includes('UPDATE vouchers')) {
        return { rows: [{ id: 'v-1', code: 'ABC123', voided_at: '2026-12-09T00:00:00.000Z' }], rowCount: 1 };
      }
      if (sql.includes('FROM sales')) return { rows: salesRows, rowCount: salesRows.length };
      return { rows: [], rowCount: 1 };
    });
  }

  it('manager void nullifies the code and reverses the handed-over sale in full', async () => {
    mockAuth({ id: 'mgr-1', role: 'Manager', fullName: 'Lesly' });
    mockVoidClient(VOUCHER_ROW, [SALE_ROW]);

    const res = await request(createApp())
      .post('/api/admin/vouchers/v-1/void')
      .send({ reason: 'Sold at wrong price' });

    expect(res.status).toBe(200);
    expect(res.body.voided_at).toBeTruthy();
    expect(res.body.reversed_total).toBe(15);
    expect(res.body.reversed_sales).toEqual(['sale-1']);

    const sqls = mockClientQuery.mock.calls.map((c: any[]) => String(c[0]));
    expect(sqls.some((s) => s.includes('voided_at = NOW()') && s.includes('void_reason'))).toBe(true);
    expect(sqls.some((s) => s.includes('UPDATE users SET session_expires_at = NOW()'))).toBe(true);
    expect(sqls.some((s) => s.includes('UPDATE voucher_devices') && s.includes('is_active = FALSE'))).toBe(true);
    expect(sqls.some((s) => s.includes("pool_status = 'voided'"))).toBe(true);
    expect(sqls.some((s) => s.includes('UPDATE sales SET voided_at = NOW()'))).toBe(true);
    const handoverCall = mockClientQuery.mock.calls.find((c: any[]) => String(c[0]).includes('UPDATE cash_handovers'))!;
    expect(paramsOf(handoverCall)).toEqual([15, 'ho-1']);
  });

  it('requires a reason of at least 3 characters before touching the database', async () => {
    mockAuth({ id: 'mgr-1', role: 'Manager', fullName: 'Lesly' });
    const res = await request(createApp())
      .post('/api/admin/vouchers/v-1/void')
      .send({ reason: 'no' });

    expect(res.status).toBe(422);
    expect(mockPoolConnect).not.toHaveBeenCalled();
  });

  it('409s when the voucher is already voided', async () => {
    mockAuth({ id: 'ceo-1', role: 'CEO', fullName: 'Boss' });
    mockVoidClient({ ...VOUCHER_ROW, voided_at: '2026-12-09T00:00:00.000Z' }, []);

    const res = await request(createApp())
      .post('/api/admin/vouchers/v-1/void')
      .send({ reason: 'duplicate void' });

    expect(res.status).toBe(409);
  });

  it('unvoid restores the voucher and puts the reversed sale back', async () => {
    mockAuth({ id: 'mgr-1', role: 'Manager', fullName: 'Lesly' });
    mockVoidClient({ ...VOUCHER_ROW, voided_at: '2026-12-09T00:00:00.000Z', is_disabled: true }, [SALE_ROW]);

    const res = await request(createApp()).post('/api/admin/vouchers/v-1/unvoid').send({});

    expect(res.status).toBe(200);
    expect(res.body.voided_at).toBeNull();
    expect(res.body.is_disabled).toBe(false);
    expect(res.body.restored_total).toBe(15);
    const sqls = mockClientQuery.mock.calls.map((c: any[]) => String(c[0]));
    expect(sqls.some((s) => s.includes('voided_at = NULL'))).toBe(true);
    expect(sqls.some((s) => s.includes('UPDATE sales SET voided_at = NULL'))).toBe(true);
    const handoverCall = mockClientQuery.mock.calls.find((c: any[]) => String(c[0]).includes('UPDATE cash_handovers'))!;
    expect(paramsOf(handoverCall)).toEqual([15, 'ho-1']);
  });

  it('409s unvoid on a voucher that is not voided', async () => {
    mockAuth({ id: 'ceo-1', role: 'CEO', fullName: 'Boss' });
    mockVoidClient(VOUCHER_ROW, []);

    const res = await request(createApp()).post('/api/admin/vouchers/v-1/unvoid').send({});

    expect(res.status).toBe(409);
  });
});

describe('archived vouchers: traceable list + restore', () => {
  it('status=Archived flips the list to soft-deleted rows (traceable by code search)', async () => {
    mockAuth({ id: 'mgr-1', role: 'Manager', fullName: 'Lesly' });
    mockPoolQuery
      .mockResolvedValueOnce({ rows: [{ n: 3 }] })
      .mockResolvedValueOnce({ rows: [{ id: 'v-9', code: 'OLDCODE', deleted_at: '2026-12-01T00:00:00Z' }] });

    const res = await request(createApp()).get('/api/admin/vouchers?status=Archived&search=oldcode');

    expect(res.status).toBe(200);
    expect(res.body.total).toBe(3);
    expect(sqlOf(mockPoolQuery.mock.calls[0])).toContain('v.deleted_at IS NOT NULL');
    expect(sqlOf(mockPoolQuery.mock.calls[0])).not.toContain('v.deleted_at IS NULL');
  });

  it('manager restore clears the tombstone and re-enables (unless voided)', async () => {
    mockAuth({ id: 'mgr-1', role: 'Manager', fullName: 'Lesly' });
    mockPoolQuery
      .mockResolvedValueOnce({ rows: [{ id: 'v-1', code: 'ABC123', deleted_at: '2026-12-01T00:00:00Z', voided_at: null, is_disabled: true }] })
      .mockResolvedValueOnce({ rows: [{ id: 'v-1', code: 'ABC123', is_disabled: false }], rowCount: 1 });

    const res = await request(createApp()).post('/api/admin/vouchers/v-1/restore').send({});

    expect(res.status).toBe(200);
    expect(res.body.deleted_at).toBeNull();
    expect(res.body.is_disabled).toBe(false);
    expect(sqlOf(mockPoolQuery.mock.calls[1])).toContain('deleted_at = NULL');
  });

  it('409s restore on a voucher that is not archived', async () => {
    mockAuth({ id: 'ceo-1', role: 'CEO', fullName: 'Boss' });
    mockPoolQuery.mockResolvedValueOnce({ rows: [{ id: 'v-1', code: 'ABC123', deleted_at: null, voided_at: null, is_disabled: false }] });

    const res = await request(createApp()).post('/api/admin/vouchers/v-1/restore').send({});

    expect(res.status).toBe(409);
  });
});

describe('GET /api/admin/vouchers/:id/activity', () => {
  const ACT_VOUCHER = { ...VOUCHER_ROW, max_devices: 2, holder_name: 'Tendai Moyo', holder_phone: '+263771234567' };

  function mockActivityQueries() {
    mockPoolQuery.mockImplementation(async (sql: string) => {
      const s = String(sql);
      if (s.includes('FROM vouchers WHERE id = $1')) return { rows: [ACT_VOUCHER], rowCount: 1 };
      if (s.includes('FROM voucher_redemptions')) {
        return { rows: [{ id: 7, full_name: 'Tendai Moyo', mac_address: 'AA:BB:CC:DD:EE:01', ip_address: '192.168.1.50', created_at: '2026-12-09T08:00:00Z' }], rowCount: 1 };
      }
      if (s.includes('FROM voucher_devices')) {
        return { rows: [{ id: 'd1', mac_address: 'AA:BB:CC:DD:EE:01', mac_norm: 'AABBCCDDEE01', label: null, is_active: true, is_primary: true, bound_at: '2026-12-09T08:00:00Z', last_seen_at: '2026-12-09T09:00:00Z', unbound_at: null, unbound_reason: null, user_id: 'u-1' }], rowCount: 1 };
      }
      if (s.includes('FROM users')) {
        return { rows: [{ full_name: 'Tendai Moyo', phone: '+263771234567', mac_address: 'AA:BB:CC:DD:EE:01', ip_address: '192.168.1.50', session_expires_at: '2026-12-10T08:00:00Z', created_at: '2026-12-09T08:00:00Z' }], rowCount: 1 };
      }
      if (s.includes('FROM wispr_profiles')) {
        return { rows: [{ mac_address: 'AA:BB:CC:DD:EE:01', session_start: '2026-12-09T08:00:00Z', session_end: '2026-12-10T08:00:00Z', data_used_bytes: 1048576, data_quota_bytes: 5368709120, bandwidth_up_kbps: 5120, bandwidth_down_kbps: 5120, is_uncapped: false }], rowCount: 1 };
      }
      return { rows: [], rowCount: 0 };
    });
  }

  it('returns activations, bindings, latest account and WISPr session for a Manager', async () => {
    mockAuth({ id: 'mgr-1', role: 'Manager', fullName: 'Lesly' });
    mockActivityQueries();

    const res = await request(createApp()).get('/api/admin/vouchers/v-1/activity');

    expect(res.status).toBe(200);
    expect(res.body.voucher.code).toBe('ABC123');
    expect(res.body.activations).toHaveLength(1);
    expect(res.body.activations[0].mac_address).toBe('AA:BB:CC:DD:EE:01');
    expect(res.body.bindings).toHaveLength(1);
    expect(res.body.bindings[0].is_active).toBe(true);
    expect(res.body.latestUser.voucher_code).toBeUndefined();
    expect(res.body.latestUser.mac_address).toBe('AA:BB:CC:DD:EE:01');
    expect(res.body.wispr.data_used_bytes).toBe(1048576);
    expect(res.body.ruijie.found).toBe(false); // Ruijie not configured in tests
  });

  it('404s for an unknown voucher', async () => {
    mockAuth({ id: 'ceo-1', role: 'CEO', fullName: 'Boss' });
    mockPoolQuery.mockResolvedValueOnce({ rows: [] });

    const res = await request(createApp()).get('/api/admin/vouchers/nope/activity');
    expect(res.status).toBe(404);
  });
});

describe('design invariants', () => {
  const adminSrc = readFileSync(resolve(__dirname, '../src/routes/admin.ts'), 'utf8');

  it('never introduces a /wispr/login callback', () => {
    expect(adminSrc).not.toContain('/wispr/login');
  });

  it('keeps the protected buildRuijieSuccessUrl flow untouched in auth.ts', () => {
    const authSrc = readFileSync(resolve(__dirname, '../src/routes/auth.ts'), 'utf8');
    expect(authSrc).toContain('buildRuijieSuccessUrl');
    // The signup handler must keep reading gateway params from req.query.
    expect(authSrc).toMatch(/req\.query\.client_mac/);
  });
});