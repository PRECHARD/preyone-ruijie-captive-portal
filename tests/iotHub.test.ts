import { beforeEach, describe, expect, it, vi } from 'vitest';
import jwt from 'jsonwebtoken';

process.env.JWT_SECRET = 'iot-hub-test-secret';

const state = vi.hoisted(() => ({
  users: new Map<string, { portal_company_id: string | null; approved: boolean | null }>(),
  companyCount: 2,
}));

vi.mock('../src/db/pool', () => ({
  pool: {
    query: vi.fn(async (sql: string, params?: unknown[]) => {
      if (sql.includes('admin_users')) {
        const user = state.users.get(String(params?.[0]));
        return { rows: user ? [user] : [] };
      }
      if (sql.includes('FROM companies')) {
        const rows = Array.from({ length: state.companyCount }, (_, i) => ({ id: `company-${i}` }));
        return { rows };
      }
      return { rows: [] };
    }),
  },
}));

import { resolveSocketCompany } from '../src/services/iotHub';

const sign = (payload: Record<string, unknown>) =>
  jwt.sign(payload, 'iot-hub-test-secret', { expiresIn: '10m' });

describe('resolveSocketCompany (home WebSocket auth)', () => {
  beforeEach(() => {
    state.users.clear();
    state.companyCount = 2;
  });

  it('reads the portal company from admin_users for a real session token', async () => {
    // Real admin tokens carry id/role/company_id (transit) — no portalCompanyId.
    state.users.set('user-1', { portal_company_id: 'home-company', approved: true });
    const token = sign({ id: 'user-1', role: 'CEO', company_id: 'transit-company', sid: 's1' });
    await expect(resolveSocketCompany(token)).resolves.toBe('home-company');
  });

  it('rejects unapproved and unknown users instead of falling back', async () => {
    state.users.set('blocked', { portal_company_id: 'home-company', approved: false });
    state.companyCount = 1;
    await expect(resolveSocketCompany(sign({ id: 'blocked', role: 'CEO' }))).resolves.toBeNull();
    await expect(resolveSocketCompany(sign({ id: 'ghost', role: 'CEO' }))).resolves.toBeNull();
  });

  it('allows an unassigned approved account only while one company exists', async () => {
    state.users.set('unassigned', { portal_company_id: null, approved: true });
    const token = sign({ id: 'unassigned', role: 'Staff' });
    state.companyCount = 1;
    await expect(resolveSocketCompany(token)).resolves.toBe('company-0');
    state.companyCount = 2;
    await expect(resolveSocketCompany(token)).resolves.toBeNull();
  });

  it('honours a direct portalCompanyId claim and rejects non-session tokens', async () => {
    await expect(resolveSocketCompany(sign({ id: 'x', portalCompanyId: 'direct' }))).resolves.toBe('direct');
    await expect(resolveSocketCompany(sign({ id: 'x', purpose: '2fa' }))).resolves.toBeNull();
    await expect(resolveSocketCompany(sign({ id: 'x', type: 'status' }))).resolves.toBeNull();
    await expect(resolveSocketCompany('not-a-jwt')).resolves.toBeNull();
    await expect(resolveSocketCompany(null)).resolves.toBeNull();
  });
});
