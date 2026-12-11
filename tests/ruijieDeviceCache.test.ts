import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('../src/db/pool', () => ({ pool: { query: vi.fn() } }));

vi.mock('../src/services/ruijieCloud', () => ({
  isRuijieCloudConfigured: vi.fn(() => true),
  isRateLimitError: vi.fn(() => false),
  ruijieReadCooldownMsRemaining: vi.fn(() => 0),
}));

vi.mock('../src/services/ruijieService', () => ({
  listRuijieDevices: vi.fn(),
}));

import { pool } from '../src/db/pool';
import { listRuijieDevices } from '../src/services/ruijieService';
import {
  getRuijieDeviceSnapshot,
  __resetRuijieDeviceCacheForTests,
} from '../src/services/ruijieDeviceCache';

const onlineAp = {
  sn: 'G1VQ7C8019773',
  name: 'Preyone-Ruijie-OD-Velvet',
  alias: 'Preyone-Ruijie-OD-Velvet',
  commonType: 'AP',
  productClass: 'RAP62-OD',
  softwareVersion: 'ReyeeOS 2.420.0.2006',
  onlineStatus: 'ON',
  ip: '192.168.110.56',
};

const staleRow = () => ({
  payload: [onlineAp],
  fetched_at: new Date(Date.now() - 60 * 60 * 1000), // well past the 10-min TTL
});

function mockDb(stored: ReturnType<typeof staleRow> | null) {
  const inserts: unknown[][] = [];
  (pool.query as any).mockImplementation(async (sql: string, params?: unknown[]) => {
    const head = sql.trim().toUpperCase();
    if (head.startsWith('INSERT')) {
      inserts.push(params ?? []);
      return { rows: [{ fetched_at: new Date() }] };
    }
    return { rows: stored ? [stored] : [] };
  });
  return inserts;
}

describe('ruijieDeviceCache — last good inventory is never clobbered', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    __resetRuijieDeviceCacheForTests();
  });

  it('serves the stale snapshot and writes nothing when a refresh returns an empty inventory', async () => {
    const inserts = mockDb(staleRow());
    (listRuijieDevices as any).mockResolvedValue([]);

    const snap = await getRuijieDeviceSnapshot();

    expect(snap.devices.map((d) => d.sn)).toEqual(['G1VQ7C8019773']);
    expect(snap.stale).toBe(true);
    expect(snap.reason).toBe('unavailable');
    expect(inserts).toHaveLength(0);
  });

  it('serves the stale snapshot when the upstream listing throws', async () => {
    const inserts = mockDb(staleRow());
    (listRuijieDevices as any).mockRejectedValue(new Error('Request failed with status code 500'));

    const snap = await getRuijieDeviceSnapshot();

    expect(snap.devices.map((d) => d.sn)).toEqual(['G1VQ7C8019773']);
    expect(snap.stale).toBe(true);
    expect(snap.reason).toBe('unavailable');
    expect(inserts).toHaveLength(0);
  });

  it('writes a successful refresh over the stale snapshot', async () => {
    const inserts = mockDb(staleRow());
    (listRuijieDevices as any).mockResolvedValue([onlineAp]);

    const snap = await getRuijieDeviceSnapshot();

    expect(snap.devices).toHaveLength(1);
    expect(snap.stale).toBe(false);
    expect(snap.reason).toBeNull();
    expect(inserts).toHaveLength(1);
  });

  it('still records a genuinely empty first-ever inventory', async () => {
    const inserts = mockDb(null);
    (listRuijieDevices as any).mockResolvedValue([]);

    const snap = await getRuijieDeviceSnapshot();

    expect(snap.devices).toEqual([]);
    expect(snap.stale).toBe(false);
    expect(inserts).toHaveLength(1);
  });

  it('degrades honestly when there is no cache and upstream fails', async () => {
    mockDb(null);
    (listRuijieDevices as any).mockRejectedValue(new Error('Login timeout'));

    const snap = await getRuijieDeviceSnapshot();

    expect(snap.devices).toEqual([]);
    expect(snap.degraded).toBe(true);
    expect(snap.reason).toBe('unavailable');
  });
});
