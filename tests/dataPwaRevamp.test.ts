import { describe, it, expect, vi, beforeEach } from 'vitest';
import express from 'express';
import request from 'supertest';
import { readFileSync } from 'fs';
import path from 'path';

const { mockQuery, mockRuijieConfigured, mockRoster } = vi.hoisted(() => ({
  mockQuery: vi.fn(),
  mockRuijieConfigured: vi.fn(() => false),
  mockRoster: vi.fn(async (): Promise<any> => ({ vouchers: [], fetchedAt: null, stale: false })),
}));

vi.mock('../src/db/pool', () => ({ pool: { query: mockQuery } }));
vi.mock('../src/services/ruijieCloud', () => ({ isRuijieCloudConfigured: mockRuijieConfigured }));
vi.mock('../src/services/ruijieService', () => ({ fetchRuijieAccountingRecords: vi.fn(async () => []) }));
vi.mock('../src/services/ruijieSessionCache', () => ({ getRuijieSessionSnapshot: vi.fn(async () => ({ users: [] })) }));
vi.mock('../src/services/ruijieRoster', () => ({ getRuijieRoster: mockRoster }));

import { usageRouter, __resetUsageCachesForTests } from '../src/routes/usage';

function createApp() {
  const app = express();
  app.use('/api/check-usage', usageRouter);
  return app;
}

/**
 * Route queries by table so the viewer-claim security check (which runs after
 * the voucher lookup) sees a clean claim store and this first device wins.
 */
function mockVoucherDb(voucherRow: any) {
  mockQuery.mockImplementation(async (sql: string) => {
    const s = String(sql);
    if (s.includes('voucher_viewer_claims')) {
      if (s.includes('INSERT INTO voucher_viewer_claims')) {
        return { rows: [{ voucher_code: voucherRow.code }], rowCount: 1 };
      }
      return { rows: [], rowCount: 0 };
    }
    if (s.includes('FROM vouchers v')) return { rows: [voucherRow], rowCount: 1 };
    return { rows: [], rowCount: 0 };
  });
}

const baseRow = {
  code: 'k47nfu',
  package_tier: 'PreLite',
  data_consumed_mb: null,
  data_limit_gb: '5.00',
  is_uncapped: false,
  expires_at: null,
  activated_at: null,
  duration_min: 1440,
  used_count: 0,
  max_uses: 1,
  bound_devices: 0,
};

describe('GET /api/check-usage — holder identity and renewals', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockRuijieConfigured.mockReturnValue(false);
    mockRoster.mockResolvedValue({ vouchers: [], fetchedAt: null, stale: false });
    __resetUsageCachesForTests();
  });

  it('returns the recorded holder name and phone for the PIN owner', async () => {
    mockVoucherDb({
      ...baseRow,
      holder_name: 'Tendai Moyo',
      holder_phone: '263771327202',
      renewal_count: 0,
      last_renewed_at: null,
    });

    const res = await request(createApp()).get('/api/check-usage?voucher=k47nfu');

    expect(res.status).toBe(200);
    expect(res.body.holderName).toBe('Tendai Moyo');
    expect(res.body.holderPhone).toBe('263771327202');
    expect(res.body.renewed).toBe(false);
  });

  it('labels a renewed voucher while the same row carries the new parameters', async () => {
    const renewedAt = '2026-12-20T09:00:00.000Z';
    mockVoucherDb({
      ...baseRow,
      expires_at: '2027-01-20T09:00:00.000Z',
      data_limit_gb: '40.00',
      renewal_count: 2,
      last_renewed_at: renewedAt,
    });

    const res = await request(createApp()).get('/api/check-usage?voucher=k47nfu');

    expect(res.status).toBe(200);
    expect(res.body.renewed).toBe(true);
    expect(res.body.renewalCount).toBe(2);
    expect(res.body.lastRenewedAt).toBe(renewedAt);
    // A renewal extends the same voucher: the response already reports the new
    // cap and expiry, so the PWA shows the reset plan without extra calls.
    expect(res.body.totalMB).toBe(40 * 1024);
    expect(res.body.expiresAt).toBe('2027-01-20T09:00:00.000Z');
  });

  it('reads renewals from the sales ledger, not from a mutated voucher code', async () => {
    mockVoucherDb({ ...baseRow });

    await request(createApp()).get('/api/check-usage?voucher=k47nfu');

    const sql = String(mockQuery.mock.calls[0][0]);
    expect(sql).toContain("s.sale_type = 'renewal'");
    expect(sql).toContain('renewal_count');
    expect(sql).toContain('last_renewed_at');
    expect(sql).toContain('v.holder_phone');
  });
});

describe('/data PWA revamp — holder phone, renewal display and responsiveness', () => {
  const html = readFileSync(path.join(process.cwd(), 'public', 'data.html'), 'utf8');

  it('shows the holder phone beside the holder name', () => {
    expect(html).toContain('id="heroHolderPhone"');
    expect(html).toContain('function fmtHolderPhone');
    expect(html).toContain("$('heroHolderPhone').hidden = !holderPhone");
    expect(html).toContain('.hero-holder__phone');
  });

  it('shows a renewal chip and a quota-reset details row', () => {
    expect(html).toContain('id="chipRenewed"');
    expect(html).toContain('id="detailRenewed"');
    expect(html).toContain('function renewalText');
    expect(html).toContain('quota reset');
    expect(html).toContain("renewedChip.textContent = renewalCount > 1 ? 'RENEWED ×' + renewalCount : 'RENEWED'");
    // Renewal info survives offline through the saved voucher record.
    expect(html).toContain('renewalCount: j.renewalCount != null');
    expect(html).toContain('holderPhone: j.holderPhone != null');
  });

  it('stays responsive: aborts hung polls and pauses polling when backgrounded', () => {
    expect(html).toContain('AbortController');
    expect(html).toContain('ctrl.abort()');
    expect(html).toContain('if (document.hidden) { stopPolling(); return; }');
    expect(html).toContain('startPolling();');
  });

  it('keeps connectivity in one state-driven pill in the sticky bar', () => {
    expect(html).toContain('id="connPill"');
    expect(html).toContain('.conn-pill--online');
    expect(html).toContain('.conn-pill--offline');
    expect(html).toContain("pill.className = 'conn-pill conn-pill--' + state");
    // the wifi mark and the state text live in the same pill...
    expect(html).toMatch(/id="connPill"[\s\S]*?id="wifiState"[\s\S]*?id="netBadge"/);
    // ...and the duplicated ONLINE chip is gone from the hero.
    expect(html).not.toContain('id="chipOnline"');
    // Compact bar collapses to icon + short label.
    expect(html).toContain('id="netBadgeShort"');
    expect(html).toContain('.data-top.is-scrolled .conn-pill .usage-badge { display: none; }');
    expect(html).toContain(".conn-pill__short { display: inline; }");
  });
});
