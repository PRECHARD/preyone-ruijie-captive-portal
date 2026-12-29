import { describe, it, expect, vi, beforeEach } from 'vitest';

const { mockQuery } = vi.hoisted(() => ({ mockQuery: vi.fn() }));
vi.mock('../src/db/pool', () => ({ pool: { query: mockQuery } }));

import { assertOrClaimViewer, getViewerClaim, viewerDeviceLimit } from '../src/services/viewerClaim';

const claims = new Map<string, Set<string>>();
const limits = new Map<string, number>();

function installMockDb() {
  mockQuery.mockImplementation(async (sql: string, params: any[] = []) => {
    const s = String(sql);
    if (s.includes('LEFT JOIN packages')) {
      const code = String(params[0]);
      return { rows: [{ viewer_limit: limits.get(code) ?? 1 }] };
    }
    if (s.includes('INSERT INTO voucher_viewer_claims')) {
      const [code, hash, , limit] = params as [string, string, any, number];
      let set = claims.get(code);
      if (!set) { set = new Set(); claims.set(code, set); }
      if (set.has(hash)) return { rows: [{ voucher_code: code }] };
      if (set.size >= Number(limit)) return { rows: [] };
      set.add(hash);
      return { rows: [{ voucher_code: code }] };
    }
    if (s.includes('UPDATE voucher_viewer_claims')) return { rows: [], rowCount: 1 };
    if (s.includes('MIN(created_at)')) {
      const set = claims.get(String(params[0])) || new Set<string>();
      return {
        rows: [{
          created_at: set.size ? new Date('2026-12-29T05:00:00Z') : null,
          last_seen_at: set.size ? new Date('2026-12-29T06:00:00Z') : null,
          claim_count: set.size,
        }],
      };
    }
    if (s.includes('FROM voucher_viewer_claims')) {
      const set = claims.get(String(params[0])) || new Set<string>();
      return { rows: [...set].map((viewer_hash) => ({ viewer_hash })) };
    }
    return { rows: [] };
  });
}

/**
 * A browser with its own persistent pv_viewer cookie. The first request
 * mints a token (captured from the Set-Cookie mock); later requests from
 * the same browser replay it.
 */
function makeBrowser() {
  let token: string | null = null;
  const res: any = {
    cookie: vi.fn((_name: string, value: string) => { token = value; }),
  };
  const req = () => ({
    headers: {
      'user-agent': 'Mozilla/5.0 (Linux; Android 13) AppleWebKit/537.36 Chrome/130.0 Mobile Safari/537.36',
      ...(token ? { cookie: `pv_viewer=${token}` } : {}),
    },
    protocol: 'https',
  }) as any;
  return { req, res, token: () => token };
}

function curlReq() {
  return {
    headers: { 'user-agent': 'curl/8.23.0' },
    protocol: 'https',
  } as any;
}

const nullRes: any = { cookie: vi.fn() };

describe('viewerClaim — per-voucher device limit', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    claims.clear();
    limits.clear();
    installMockDb();
  });

  it('a 1-device voucher links to the first browser and refuses the second', async () => {
    limits.set('one111', 1);
    const a = makeBrowser();
    const b = makeBrowser();

    expect(await assertOrClaimViewer(a.req(), a.res, 'one111')).toMatchObject({ ok: true, claimed: true });
    expect(await assertOrClaimViewer(b.req(), b.res, 'one111')).toMatchObject({ ok: false, status: 403 });
    // The owner browser keeps working.
    expect(await assertOrClaimViewer(a.req(), a.res, 'one111')).toMatchObject({ ok: true, claimed: false });
    expect((await getViewerClaim('one111'))?.claimCount).toBe(1);
  });

  it('a 2-device voucher can be viewed from two phones at the same time', async () => {
    limits.set('two222', 2);
    const a = makeBrowser();
    const b = makeBrowser();
    const c = makeBrowser();

    expect(await assertOrClaimViewer(a.req(), a.res, 'two222')).toMatchObject({ ok: true, claimed: true });
    expect(await assertOrClaimViewer(b.req(), b.res, 'two222')).toMatchObject({ ok: true, claimed: true });
    expect(await assertOrClaimViewer(c.req(), c.res, 'two222')).toMatchObject({ ok: false, status: 403 });
    expect(await assertOrClaimViewer(b.req(), b.res, 'two222')).toMatchObject({ ok: true, claimed: false });
    expect((await getViewerClaim('two222'))?.claimCount).toBe(2);
  });

  it('non-browser diagnostics never create a claim', async () => {
    limits.set('free333', 1);
    const res = await assertOrClaimViewer(curlReq(), nullRes, 'free333');
    expect(res).toMatchObject({ ok: true, claimed: false });
    expect(claims.get('free333')?.size ?? 0).toBe(0);

    // The customer's own browser can still claim the first slot afterwards.
    const a = makeBrowser();
    expect(await assertOrClaimViewer(a.req(), a.res, 'free333')).toMatchObject({ ok: true, claimed: true });
    // And now a diagnostic read with no matching cookie is refused.
    expect(await assertOrClaimViewer(curlReq(), nullRes, 'free333')).toMatchObject({ ok: false, status: 403 });
  });

  it('viewerDeviceLimit honours an explicit hint and the DB parameter', async () => {
    limits.set('two222', 2);
    await expect(viewerDeviceLimit('two222')).resolves.toBe(2);
    await expect(viewerDeviceLimit('unknown0')).resolves.toBe(1);
    await expect(viewerDeviceLimit('whatever', 3)).resolves.toBe(3);
  });
});
