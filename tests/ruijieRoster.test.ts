import { describe, it, expect, vi, beforeEach } from 'vitest';

const mocks = vi.hoisted(() => ({
  query: vi.fn(),
  connect: vi.fn(),
  getAll: vi.fn(),
  configured: vi.fn(() => true),
  hasBackgroundBudget: vi.fn(),
}));

vi.mock('../src/db/pool', () => ({
  pool: { query: mocks.query, connect: mocks.connect },
}));

vi.mock('../src/services/ruijieCloud', () => ({
  getAllRuijieVouchers: mocks.getAll,
  isRuijieCloudConfigured: mocks.configured,
}));

vi.mock('../src/services/ruijieRateLimiter', () => ({
  hasBackgroundBudget: mocks.hasBackgroundBudget,
}));

import { getRuijieRoster, __resetRuijieRosterForTests } from '../src/services/ruijieRoster';

const SAMPLE = [{ voucherCode: 'g65b6z', status: '2', quotaMb: 40960, usedQuotaMb: 39519 }];
const FRESH = [{ voucherCode: 'fresh', status: '2' }];

function setupPool(options: {
  cachedPayload?: unknown;
  cachedFetchedAt?: Date;
  writeFetchedAt?: Date;
}) {
  const client = {
    query: vi.fn(async (sql: string) => {
      if (/pg_try_advisory_lock/i.test(sql)) return { rows: [{ locked: true }] };
      return { rows: [] };
    }),
    release: vi.fn(),
  };
  mocks.connect.mockResolvedValue(client);
  mocks.query.mockImplementation(async (sql: string) => {
    if (/SELECT payload, fetched_at/i.test(sql)) {
      if (!options.cachedPayload) return { rows: [] };
      return {
        rows: [{
          payload: options.cachedPayload,
          fetched_at: options.cachedFetchedAt ?? new Date(),
        }],
      };
    }
    if (/INSERT INTO ruijie_roster_cache/i.test(sql)) {
      return { rows: [{ fetched_at: options.writeFetchedAt ?? new Date() }] };
    }
    return { rows: [] };
  });
  return client;
}

describe('shared Ruijie roster freshness and quota behaviour', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    __resetRuijieRosterForTests();
    mocks.configured.mockReturnValue(true);
  });

  it('serves a fresh cross-worker snapshot without calling Ruijie', async () => {
    setupPool({ cachedPayload: SAMPLE, cachedFetchedAt: new Date() });

    const roster = await getRuijieRoster({ maxAgeMs: 120_000 });

    expect(roster.stale).toBe(false);
    expect(roster.vouchers).toEqual(SAMPLE);
    expect(mocks.getAll).not.toHaveBeenCalled();
  });

  it('makes the Consumption tab pull at 200/page as interactive work when stale', async () => {
    const old = new Date(Date.now() - 10 * 60_000);
    setupPool({ cachedPayload: SAMPLE, cachedFetchedAt: old });
    mocks.getAll.mockResolvedValue(FRESH);

    const roster = await getRuijieRoster({
      background: false,
      maxAgeMs: 120_000,
    });

    expect(mocks.getAll).toHaveBeenCalledWith({ pageSize: 200, background: false });
    expect(mocks.hasBackgroundBudget).not.toHaveBeenCalled();
    expect(roster.stale).toBe(false);
    expect(roster.vouchers).toEqual(FRESH);
  });

  it('skips a background refresh when there is not enough headroom for 6 calls', async () => {
    const old = new Date(Date.now() - 10 * 60_000);
    setupPool({ cachedPayload: SAMPLE, cachedFetchedAt: old });
    mocks.hasBackgroundBudget.mockResolvedValue(false);

    const roster = await getRuijieRoster({ background: true });

    expect(mocks.hasBackgroundBudget).toHaveBeenCalledWith(6);
    expect(mocks.getAll).not.toHaveBeenCalled();
    expect(roster.stale).toBe(true);
    expect(roster.vouchers).toEqual(SAMPLE);
  });

  it('runs a background refresh inside the background share when headroom exists', async () => {
    const old = new Date(Date.now() - 10 * 60_000);
    setupPool({ cachedPayload: SAMPLE, cachedFetchedAt: old });
    mocks.hasBackgroundBudget.mockResolvedValue(true);
    mocks.getAll.mockResolvedValue(FRESH);

    const roster = await getRuijieRoster({ background: true });

    expect(mocks.getAll).toHaveBeenCalledWith({ pageSize: 200, background: true });
    expect(roster.stale).toBe(false);
    expect(roster.vouchers).toEqual(FRESH);
  });

  it('bypasses a fresh snapshot on an explicit manual refresh', async () => {
    setupPool({ cachedPayload: SAMPLE, cachedFetchedAt: new Date() });
    mocks.getAll.mockResolvedValue(FRESH);

    const roster = await getRuijieRoster({ forceRefresh: true });

    expect(mocks.getAll).toHaveBeenCalledWith({ pageSize: 200, background: false });
    expect(roster.vouchers).toEqual(FRESH);
  });

  it('keeps serving the cached snapshot when the upstream pull fails', async () => {
    const old = new Date(Date.now() - 10 * 60_000);
    setupPool({ cachedPayload: SAMPLE, cachedFetchedAt: old });
    mocks.getAll.mockRejectedValue(new Error('Too many requests'));

    const roster = await getRuijieRoster({ background: false });

    expect(roster.stale).toBe(true);
    expect(roster.vouchers).toEqual(SAMPLE);
    expect(roster.fetchedAt?.getTime()).toBe(old.getTime());
  });
});
