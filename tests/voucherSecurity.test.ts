import { describe, it, expect, vi, beforeEach, afterAll } from 'vitest';
import express from 'express';
import request from 'supertest';

vi.mock('../src/db/pool', () => ({
  pool: { query: vi.fn(), connect: vi.fn() },
}));

import { pool } from '../src/db/pool';
import {
  attachVoucherVerifyUrl,
  buildVoucherVerifyUrl,
  computeBatchDigest,
  computeShelfExpiresAt,
  generateVoucherSerial,
  getVoucherVerifyBaseUrl,
  isShelfExpired,
  loadShelfDays,
  parseExplicitExpiry,
  prepareVoucherSecurity,
  signVoucher,
  verifyVoucherLinkSignature,
  verifyVoucherSignature,
  voucherSecurityStatus,
} from '../src/services/voucherSecurity';
import {
  publicVerifyRouter,
  renderVoucherVerifyPage,
  voucherPageLimiter,
} from '../src/routes/publicVerify';
import {
  bindDevice,
  unbindDevice,
  __setRuijieConfiguredProbe,
} from '../src/services/deviceBinding';

const ENV_KEYS = ['VOUCHER_SECURITY_SECRET', 'VOUCHER_VERIFY_BASE_URL', 'VOUCHER_SHELF_DAYS', 'JWT_SECRET'];
const envSnapshot: Record<string, string | undefined> = Object.fromEntries(
  ENV_KEYS.map((k) => [k, process.env[k]])
);

beforeEach(() => {
  vi.resetAllMocks();
  __setRuijieConfiguredProbe(() => false);
  process.env.VOUCHER_SECURITY_SECRET = 'unit-test-voucher-secret';
  delete process.env.VOUCHER_VERIFY_BASE_URL;
  delete process.env.VOUCHER_SHELF_DAYS;
  delete process.env.JWT_SECRET;
});

afterAll(() => {
  for (const k of ENV_KEYS) {
    if (envSnapshot[k] === undefined) delete process.env[k];
    else process.env[k] = envSnapshot[k];
  }
});

const ISSUED = new Date('2026-12-01T08:00:00.000Z');

describe('generateVoucherSerial', () => {
  it('is deterministic for the same code and issue date', () => {
    expect(generateVoucherSerial('ab12cd', ISSUED)).toBe(generateVoucherSerial('ab12cd', ISSUED));
    expect(generateVoucherSerial('AB12CD', ISSUED)).toBe(generateVoucherSerial('ab12cd', ISSUED));
  });

  it('matches the printed serial format and varies by code and attempt', () => {
    expect(generateVoucherSerial('ab12cd', ISSUED)).toMatch(/^[A-Z]{3}\d{8}-\d{8}$/);
    expect(generateVoucherSerial('zz99yy', ISSUED)).not.toBe(generateVoucherSerial('ab12cd', ISSUED));
    expect(generateVoucherSerial('ab12cd', ISSUED, 1)).not.toBe(generateVoucherSerial('ab12cd', ISSUED, 0));
  });
});

describe('signVoucher / verifyVoucherSignature', () => {
  const input = {
    code: 'ab12cd',
    serialNo: generateVoucherSerial('ab12cd', ISSUED),
    packageTier: 'PreLite',
    shelfExpiresAt: '2027-03-01T08:00:00.000Z',
  };

  it('round-trips a valid signature', () => {
    const sig = signVoucher(input);
    expect(verifyVoucherSignature({ ...input, signature: sig })).toBe(true);
  });

  it('rejects tampering with any signed field', () => {
    const sig = signVoucher(input);
    expect(verifyVoucherSignature({ ...input, code: 'ab12ce', signature: sig })).toBe(false);
    expect(verifyVoucherSignature({ ...input, serialNo: 'ABD20261201-00000001', signature: sig })).toBe(false);
    expect(verifyVoucherSignature({ ...input, packageTier: 'PreMax', signature: sig })).toBe(false);
    expect(verifyVoucherSignature({ ...input, shelfExpiresAt: '2028-03-01T08:00:00.000Z', signature: sig })).toBe(false);
    expect(verifyVoucherSignature({ ...input, signature: sig.slice(0, -2) + 'ff' })).toBe(false);
  });

  it('rejects empty and truncated signatures without throwing', () => {
    expect(verifyVoucherSignature({ ...input, signature: '' })).toBe(false);
    expect(verifyVoucherSignature({ ...input, signature: null })).toBe(false);
    expect(verifyVoucherSignature({ ...input, signature: 'abc' })).toBe(false);
  });

  it('does not validate under a different secret', () => {
    const sig = signVoucher(input);
    process.env.VOUCHER_SECURITY_SECRET = 'a-different-secret';
    expect(verifyVoucherSignature({ ...input, signature: sig })).toBe(false);
  });
});

describe('verify URLs', () => {
  it('defaults to the wifi.preyone.com host with a short scannable link', () => {
    expect(getVoucherVerifyBaseUrl()).toBe('https://wifi.preyone.com');
    const url = buildVoucherVerifyUrl({ code: 'AB12CD', serialNo: 'ABC20261201-12345678', signature: 'sig123' });
    // Short by design (128-bit signature prefix, no serial param) so the QR
    // stays low-density enough for phone cameras to lock onto.
    expect(url).toBe('https://wifi.preyone.com/verify/voucher/ab12cd?sig=sig123');
    expect(url).not.toContain('s=');
  });

  it('truncates a full signature to 32 hex chars in the link', () => {
    const full = 'a'.repeat(64);
    const url = buildVoucherVerifyUrl({ code: 'ab12cd', serialNo: 'ABC20261201-12345678', signature: full });
    expect(url).toContain(`?sig=${'a'.repeat(32)}`);
    expect(url).not.toContain('a'.repeat(33));
  });

  it('accepts truncated and legacy full-length link signatures, rejects shorter', () => {
    const input = {
      code: 'ab12cd',
      serialNo: generateVoucherSerial('ab12cd', ISSUED),
      packageTier: 'PreLite',
      shelfExpiresAt: '2027-03-01T08:00:00.000Z',
    };
    const full = signVoucher(input);
    expect(verifyVoucherLinkSignature(input, full.slice(0, 32))).toBe(true);
    expect(verifyVoucherLinkSignature(input, full)).toBe(true); // legacy printed links
    expect(verifyVoucherLinkSignature(input, full.slice(0, 31))).toBe(false);
    expect(verifyVoucherLinkSignature(input, '0'.repeat(32))).toBe(false);
    expect(verifyVoucherLinkSignature({ ...input, code: 'ab12ce' }, full.slice(0, 32))).toBe(false);
  });

  it('honours VOUCHER_VERIFY_BASE_URL without a trailing slash', () => {
    process.env.VOUCHER_VERIFY_BASE_URL = 'https://verify.example.com/';
    expect(getVoucherVerifyBaseUrl()).toBe('https://verify.example.com');
  });
});

describe('shelf life and issuance expiry', () => {
  it('computes the redeem-by deadline from issuance', () => {
    expect(computeShelfExpiresAt(ISSUED, 90).toISOString()).toBe('2027-03-01T08:00:00.000Z');
  });

  it('prepareVoucherSecurity stamps serial, signature and shelf by default', () => {
    const prepared = prepareVoucherSecurity({ code: 'ab12cd', packageTier: 'PreLite', issuedAt: ISSUED, shelfDays: 90 });
    expect(prepared.serial_no).toBe(generateVoucherSerial('ab12cd', ISSUED));
    expect(prepared.shelf_expires_at).toBe('2027-03-01T08:00:00.000Z');
    expect(prepared.expires_at).toBeNull();
    expect(verifyVoucherSignature({
      code: 'ab12cd', serialNo: prepared.serial_no, packageTier: 'PreLite',
      shelfExpiresAt: prepared.shelf_expires_at, signature: prepared.signature,
    })).toBe(true);
  });

  it('lets an explicit staff expiry override the shelf window', () => {
    const prepared = prepareVoucherSecurity({
      code: 'ab12cd', packageTier: 'PreLite', issuedAt: ISSUED, shelfDays: 90,
      explicitExpiresAt: '2027-06-15T00:00:00.000Z',
    });
    expect(prepared.expires_at).toBe('2027-06-15T00:00:00.000Z');
    expect(prepared.shelf_expires_at).toBe('2027-06-15T00:00:00.000Z');
  });

  it('rejects past or invalid explicit expiries at issuance', () => {
    const now = new Date('2026-12-09T00:00:00.000Z');
    expect(parseExplicitExpiry(undefined, now)).toEqual({ ok: true, expiresAt: null });
    expect(parseExplicitExpiry('', now)).toEqual({ ok: true, expiresAt: null });
    expect(parseExplicitExpiry('2026-12-08T00:00:00.000Z', now).ok).toBe(false);
    expect(parseExplicitExpiry('not-a-date', now).ok).toBe(false);
    expect(parseExplicitExpiry('2026-12-10T00:00:00.000Z', now)).toEqual({
      ok: true, expiresAt: '2026-12-10T00:00:00.000Z',
    });
  });
});

describe('loadShelfDays precedence', () => {
  function mockSettings(rows: Array<{ value: string }>) {
    (pool.query as any).mockImplementation(async (sql: string) => {
      if (String(sql).includes('FROM settings')) return { rows };
      return { rows: [] };
    });
  }

  it('prefers the settings row', async () => {
    mockSettings([{ value: '45' }]);
    process.env.VOUCHER_SHELF_DAYS = '30';
    await expect(loadShelfDays()).resolves.toBe(45);
  });

  it('falls back to env, then the 90-day default', async () => {
    mockSettings([]);
    process.env.VOUCHER_SHELF_DAYS = '30';
    await expect(loadShelfDays()).resolves.toBe(30);
    delete process.env.VOUCHER_SHELF_DAYS;
    await expect(loadShelfDays()).resolves.toBe(90);
  });

  it('ignores a garbage setting instead of breaking issuance', async () => {
    mockSettings([{ value: 'whenever' }]);
    await expect(loadShelfDays()).resolves.toBe(90);
  });
});

describe('shelf status matrix', () => {
  const past = '2026-01-01T00:00:00.000Z';
  const future = '2027-01-01T00:00:00.000Z';
  const now = new Date('2026-12-09T00:00:00.000Z');

  it('expires only stock that was never redeemed', () => {
    expect(isShelfExpired({ shelf_expires_at: past, used_count: 0, activated_at: null }, now)).toBe(true);
    expect(isShelfExpired({ shelf_expires_at: past, used_count: 1, activated_at: '2026-01-02T00:00:00.000Z' }, now)).toBe(false);
    expect(isShelfExpired({ shelf_expires_at: future, used_count: 0, activated_at: null }, now)).toBe(false);
    expect(isShelfExpired({ shelf_expires_at: null, used_count: 0, activated_at: null }, now)).toBe(false);
  });

  it('reports distinct customer-facing statuses', () => {
    expect(voucherSecurityStatus({ shelf_expires_at: past, used_count: 0 }, now)).toBe('shelf_expired');
    expect(voucherSecurityStatus({ shelf_expires_at: past, used_count: 2, activated_at: 'x' }, now)).toBe('active');
    expect(voucherSecurityStatus({ expires_at: past, shelf_expires_at: future }, now)).toBe('expired');
    expect(voucherSecurityStatus({ shelf_expires_at: future }, now)).toBe('unused');
    expect(voucherSecurityStatus({ is_disabled: true, shelf_expires_at: future }, now)).toBe('disabled');
  });
});

describe('batch digest', () => {
  const entries = [
    { code: 'aa11bb', serialNo: 'AAA20261201-11111111' },
    { code: 'cc22dd', serialNo: 'CCC20261201-22222222' },
  ];

  it('is order-independent', () => {
    expect(computeBatchDigest(entries)).toBe(computeBatchDigest([...entries].reverse()));
  });

  it('changes when a code or serial is swapped, dropped or added', () => {
    const digest = computeBatchDigest(entries);
    expect(computeBatchDigest([{ ...entries[0], code: 'aa11bc' }, entries[1]])).not.toBe(digest);
    expect(computeBatchDigest([entries[0]])).not.toBe(digest);
    expect(computeBatchDigest([...entries, { code: 'ee33ff', serialNo: 'EEE20261201-33333333' }])).not.toBe(digest);
  });
});

describe('attachVoucherVerifyUrl', () => {
  it('adds a signed verify_url to an issued row', () => {
    const prepared = prepareVoucherSecurity({ code: 'ab12cd', packageTier: 'PreLite', issuedAt: ISSUED, shelfDays: 90 });
    const row = attachVoucherVerifyUrl({
      code: 'ab12cd', serial_no: prepared.serial_no, signature: prepared.signature,
      package_tier: 'PreLite', shelf_expires_at: prepared.shelf_expires_at,
    });
    expect(row.verify_url).toContain('https://wifi.preyone.com/verify/voucher/ab12cd?sig=');
    expect(row.verify_url).toContain(`sig=${prepared.signature.slice(0, 32)}`);
    expect(row.verify_url).not.toContain(`sig=${prepared.signature}`);
  });

  it('leaves rows without a serial untouched', () => {
    const row = attachVoucherVerifyUrl({ code: 'ab12cd' });
    expect(row).toEqual({ code: 'ab12cd' });
  });
});

// ── Public verification endpoints (read-only) ──────────────────────────────

function voucherRow(overrides: Record<string, any> = {}) {
  const row: Record<string, any> = {
    code: 'ab12cd',
    serial_no: generateVoucherSerial('ab12cd', ISSUED),
    signature: null,
    package_tier: 'PreLite',
    price_amount: '2.00',
    duration_min: 1440,
    data_limit_gb: '1.50',
    is_uncapped: false,
    bandwidth_mbps_up: 2,
    bandwidth_mbps_down: 5,
    max_devices: 1,
    used_count: 0,
    max_uses: 1,
    expires_at: null,
    shelf_expires_at: '2027-03-01T08:00:00.000Z',
    activated_at: null,
    is_disabled: false,
    deleted_at: null,
    created_at: ISSUED.toISOString(),
    ...overrides,
  };
  row.signature = signVoucher({
    code: row.code,
    serialNo: row.serial_no,
    packageTier: row.package_tier,
    shelfExpiresAt: row.shelf_expires_at,
  });
  return row;
}

let voucherRows: Record<string, any> = {};

function installPoolMock() {
  (pool.query as any).mockImplementation(async (sql: string, params?: any[]) => {
    const q = String(sql);
    if (q.includes('FROM vouchers v')) {
      const row = voucherRows[String(params?.[0] || '').toLowerCase()];
      return { rows: row ? [row] : [] };
    }
    if (q.includes('UPDATE voucher_devices')) return { rows: [], rowCount: 1 };
    return { rows: [] };
  });
}

function createVerifyApp() {
  const app = express();
  app.use('/api/verify', publicVerifyRouter);
  app.get('/verify/voucher/:code', voucherPageLimiter, renderVoucherVerifyPage);
  return app;
}

describe('GET /api/verify/voucher/:code', () => {
  beforeEach(() => {
    voucherRows = { ab12cd: voucherRow() };
    installPoolMock();
  });

  it('verifies a signed unused voucher without leaking personal data', async () => {
    const row = voucherRows.ab12cd;
    const res = await request(createVerifyApp())
      .get(`/api/verify/voucher/ab12cd?s=${row.serial_no}&sig=${row.signature}`);
    expect(res.status).toBe(200);
    expect(res.body.valid).toBe(true);
    expect(res.body.status).toBe('unused');
    expect(res.body.voucher.serialNo).toBe(row.serial_no);
    expect(res.body.voucher.shelfExpiresAt).toBe(row.shelf_expires_at);
    expect(JSON.stringify(res.body)).not.toContain('holder');
    expect(JSON.stringify(res.body)).not.toContain('mac');
  });

  it('verifies the short QR link format (32-char signature, no serial param)', async () => {
    const row = voucherRows.ab12cd;
    const res = await request(createVerifyApp())
      .get(`/api/verify/voucher/ab12cd?sig=${row.signature.slice(0, 32)}`);
    expect(res.status).toBe(200);
    expect(res.body.valid).toBe(true);
    expect(res.body.verifyUrl).toContain(`?sig=${row.signature.slice(0, 32)}`);
    expect(res.body.verifyUrl).not.toContain('s=');
  });

  it('refuses an unsigned or badly-signed link and reveals no voucher details', async () => {
    const unsigned = await request(createVerifyApp()).get('/api/verify/voucher/ab12cd');
    expect(unsigned.status).toBe(403);
    expect(unsigned.body.reason).toBe('SIGNATURE_INVALID');
    expect(unsigned.body.voucher).toBeUndefined();

    const forged = await request(createVerifyApp())
      .get(`/api/verify/voucher/ab12cd?s=${voucherRows.ab12cd.serial_no}&sig=${'0'.repeat(64)}`);
    expect(forged.status).toBe(403);
    expect(forged.body.voucher).toBeUndefined();
  });

  it('reports unknown codes as not found', async () => {
    const res = await request(createVerifyApp()).get('/api/verify/voucher/zz0000?sig=whatever');
    expect(res.status).toBe(404);
    expect(res.body.reason).toBe('NOT_FOUND');
  });

  it('distinguishes shelf-expired stock from redeemed vouchers', async () => {
    voucherRows = {
      ab12cd: voucherRow({ shelf_expires_at: '2026-01-01T00:00:00.000Z' }),
    };
    installPoolMock();
    const row = voucherRows.ab12cd;
    const res = await request(createVerifyApp())
      .get(`/api/verify/voucher/ab12cd?s=${row.serial_no}&sig=${row.signature}`);
    expect(res.status).toBe(200);
    expect(res.body.valid).toBe(false);
    expect(res.body.reason).toBe('SHELF_EXPIRED');
  });

  it('still verifies a redeemed voucher past its shelf date', async () => {
    voucherRows = {
      ab12cd: voucherRow({
        shelf_expires_at: '2026-01-01T00:00:00.000Z',
        used_count: 1,
        activated_at: '2026-06-01T00:00:00.000Z',
      }),
    };
    installPoolMock();
    const row = voucherRows.ab12cd;
    const res = await request(createVerifyApp())
      .get(`/api/verify/voucher/ab12cd?s=${row.serial_no}&sig=${row.signature}`);
    expect(res.status).toBe(200);
    expect(res.body.valid).toBe(true);
    expect(res.body.status).toBe('active');
  });
});

describe('GET /verify/voucher/:code (HTML page)', () => {
  beforeEach(() => {
    voucherRows = { ab12cd: voucherRow() };
    installPoolMock();
  });

  it('renders an authentic unused voucher with its redeem-by date', async () => {
    const row = voucherRows.ab12cd;
    const res = await request(createVerifyApp())
      .get(`/verify/voucher/ab12cd?s=${row.serial_no}&sig=${row.signature}`);
    expect(res.status).toBe(200);
    expect(res.text).toContain('Voucher verified');
    expect(res.text).toContain('ab12cd');
    expect(res.text).toContain('Redeem by');
    expect(res.text).toContain('PreLite');
  });

  it('renders a generic refusal for a bad signature — no package details', async () => {
    const res = await request(createVerifyApp()).get('/verify/voucher/ab12cd?sig=deadbeef');
    expect(res.status).toBe(403);
    expect(res.text).toContain('Could not be verified');
    expect(res.text).not.toContain('PreLite');
  });

  it('renders not-found for unknown codes', async () => {
    const res = await request(createVerifyApp()).get('/verify/voucher/zz0000?sig=x');
    expect(res.status).toBe(404);
    expect(res.text).toContain('Not found');
  });
});

// ── Device binding: primary lock + audited unbind ─────────────────────────

function stubBindingClient(opts: { existing?: boolean; activeCount?: number }) {
  const clientQuery = vi.fn(async (sql: string, _params?: any[]) => {
    const q = String(sql).trim();
    if (q === 'BEGIN' || q === 'COMMIT' || q === 'ROLLBACK') return { rows: [] };
    if (q.includes('FROM vouchers WHERE id = $1 FOR UPDATE')) {
      return { rows: [{ id: 'v-1', package_tier: 'PreLite', max_devices: 2 }] };
    }
    if (q.includes('FROM voucher_devices') && q.includes('mac_norm = $2')) {
      return { rows: opts.existing ? [{ id: 'd-1', is_active: true }] : [] };
    }
    if (q.includes('count(*)::int AS n FROM voucher_devices')) {
      return { rows: [{ n: opts.activeCount ?? 0 }] };
    }
    if (q.includes('INSERT INTO voucher_devices')) return { rows: [] };
    if (q.startsWith('UPDATE voucher_devices')) return { rows: [], rowCount: 1 };
    throw new Error('unstubbed client query: ' + q.slice(0, 70));
  });
  (pool.connect as any).mockResolvedValue({ query: clientQuery, release: vi.fn() });
  return clientQuery;
}

describe('bindDevice primary-device lock', () => {
  it('marks the first bound device primary', async () => {
    const clientQuery = stubBindingClient({ activeCount: 0 });
    const outcome = await bindDevice({
      voucherId: 'v-1', voucherCode: 'ab12cd', tierName: 'PreLite', maxDevices: 2, mac: 'AA:BB:CC:DD:EE:FF',
    });
    expect(outcome.ok).toBe(true);
    const insert = clientQuery.mock.calls.find((c) => String(c[0]).includes('INSERT INTO voucher_devices'));
    expect(insert).toBeTruthy();
    expect((insert![1] as any[]).at(-1)).toBe(true);
  });

  it('does not mark later devices primary', async () => {
    const clientQuery = stubBindingClient({ activeCount: 1 });
    const outcome = await bindDevice({
      voucherId: 'v-1', voucherCode: 'ab12cd', tierName: 'PreLite', maxDevices: 2, mac: '11:22:33:44:55:66',
    });
    expect(outcome.ok).toBe(true);
    const insert = clientQuery.mock.calls.find((c) => String(c[0]).includes('INSERT INTO voucher_devices'));
    expect((insert![1] as any[]).at(-1)).toBe(false);
  });

  it('reconnect binds with correctly numbered parameters and restores primary', async () => {
    const clientQuery = stubBindingClient({ existing: true, activeCount: 1 });
    const outcome = await bindDevice({
      voucherId: 'v-1', voucherCode: 'ab12cd', tierName: 'PreLite', maxDevices: 2, mac: 'AA:BB:CC:DD:EE:FF',
    });
    expect(outcome.ok).toBe(true);
    const update = clientQuery.mock.calls.find((c) => String(c[0]).trim().startsWith('UPDATE voucher_devices'));
    expect(update).toBeTruthy();
    expect(String(update![0])).toContain('is_primary');
    expect(update![1]).toHaveLength(3); // id, userId, voucherId — $1..$3 all bound
  });
});

describe('unbindDevice audit stamps', () => {
  it('records who released the slot and why', async () => {
    installPoolMock();
    const removed = await unbindDevice('v-1', 'AA:BB:CC:DD:EE:FF', {
      unboundBy: 'admin-9',
      unboundReason: 'Customer replaced phone',
    });
    expect(removed).toBe(true);
    const call = (pool.query as any).mock.calls.find((c: any[]) =>
      String(c[0]).includes('UPDATE voucher_devices'));
    expect(call).toBeTruthy();
    expect(String(call[0])).toContain('unbound_by = $3');
    expect(String(call[0])).toContain('is_primary = FALSE');
    expect(call[1]).toEqual(['v-1', 'AABBCCDDEEFF', 'admin-9', 'Customer replaced phone']);
  });

  it('rejects an unusable MAC without touching the database', async () => {
    const before = (pool.query as any).mock.calls.length;
    expect(await unbindDevice('v-1', 'nope')).toBe(false);
    expect((pool.query as any).mock.calls.length).toBe(before);
  });
});
