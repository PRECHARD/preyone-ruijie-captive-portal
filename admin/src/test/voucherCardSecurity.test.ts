import { describe, it, expect, vi, beforeAll, beforeEach } from 'vitest';

vi.mock('qrcode', () => ({
  default: {
    toDataURL: vi.fn(async () => 'data:image/png;base64,qr'),
  },
}));

import QRCode from 'qrcode';
import { drawVoucherCanvas, voucherSerial, type VoucherCardData } from '../utils/voucherCard';

/**
 * Voucher-card security rendering.
 *
 * Two contracts the card painter must keep:
 *   1. The printed serial is the SAME on every reprint — the server-persisted
 *      serial when present, a deterministic derivation otherwise. (It used to
 *      roll a random suffix per render.)
 *   2. When the server supplies a signed verify_url, the card draws the
 *      verification QR encoding exactly that URL; without one, no QR is drawn
 *      and the card is unchanged.
 */

const fillTextCalls: string[] = [];
const drawImageCalls: unknown[][] = [];

beforeAll(() => {
  // jsdom has no canvas backend: stub just enough for drawVoucherCanvas
  // (same approach as voucherShare.test.ts), recording the calls we assert on.
  const ctxStub = () => ({
    save: vi.fn(), restore: vi.fn(),
    beginPath: vi.fn(), closePath: vi.fn(), rect: vi.fn(), clip: vi.fn(),
    moveTo: vi.fn(), lineTo: vi.fn(), quadraticCurveTo: vi.fn(), bezierCurveTo: vi.fn(),
    arc: vi.fn(), arcTo: vi.fn(), ellipse: vi.fn(),
    fill: vi.fn(), stroke: vi.fn(), fillRect: vi.fn(), strokeRect: vi.fn(), clearRect: vi.fn(),
    fillText: vi.fn((text: string) => { fillTextCalls.push(String(text)); }),
    strokeText: vi.fn(),
    drawImage: vi.fn((...args: unknown[]) => { drawImageCalls.push(args); }),
    measureText: () => ({ width: 40 }),
    createLinearGradient: () => ({ addColorStop: vi.fn() }),
    createRadialGradient: () => ({ addColorStop: vi.fn() }),
    translate: vi.fn(), rotate: vi.fn(), scale: vi.fn(), setLineDash: vi.fn(),
    roundRect: vi.fn(),
  });

  HTMLCanvasElement.prototype.getContext = function () {
    return ctxStub() as unknown as CanvasRenderingContext2D;
  } as unknown as typeof HTMLCanvasElement.prototype.getContext;
  HTMLCanvasElement.prototype.toDataURL = () => 'data:image/png;base64,';

  class FakeImage {
    naturalWidth = 100;
    naturalHeight = 90;
    onload: (() => void) | null = null;
    onerror: (() => void) | null = null;
    set src(_v: string) { setTimeout(() => this.onload?.(), 0); }
  }
  vi.stubGlobal('Image', FakeImage);
});

beforeEach(() => {
  fillTextCalls.length = 0;
  drawImageCalls.length = 0;
  vi.clearAllMocks();
});

const baseData: VoucherCardData = {
  code: 'ab12cd',
  package_tier: 'PreLite',
  price_amount: '2.00',
  duration_min: 1440,
  is_uncapped: false,
  data_limit_gb: 1.5,
  bandwidth_mbps_up: 2,
  bandwidth_mbps_down: 5,
  created_at: '2026-12-01T08:00:00.000Z',
};

describe('voucherSerial', () => {
  it('prefers the server-persisted serial', () => {
    expect(voucherSerial('ab12cd', 'ABC20261201-12345678', '2026-12-01')).toBe('ABC20261201-12345678');
  });

  it('is deterministic across renders for legacy rows', () => {
    const first = voucherSerial('ab12cd', null, '2026-12-01T08:00:00.000Z');
    const second = voucherSerial('ab12cd', null, '2026-12-01T08:00:00.000Z');
    expect(first).toBe(second);
    expect(first).toMatch(/^[A-Z]{3}\d{8}-\d{8}$/);
    expect(voucherSerial('zz99yy', null, '2026-12-01T08:00:00.000Z')).not.toBe(first);
  });
});

describe('drawVoucherCanvas verification QR', () => {
  it('draws a QR encoding the signed verify URL', async () => {
    const verifyUrl = 'https://wifi.preyone.com/verify/voucher/ab12cd?s=ABC20261201-12345678&sig=abc123';
    await drawVoucherCanvas(document.createElement('canvas'), {
      ...baseData,
      serial_no: 'ABC20261201-12345678',
      verify_url: verifyUrl,
    }, 'Tester');

    expect(QRCode.toDataURL).toHaveBeenCalledWith(verifyUrl, expect.anything());
    expect(fillTextCalls).toContain('SN: ABC20261201-12345678');
    expect(fillTextCalls).toContain('SCAN TO VERIFY');
    // Logo image + QR image at minimum.
    expect(drawImageCalls.length).toBeGreaterThanOrEqual(2);
  });

  it('draws no QR when the voucher has no signed verify URL', async () => {
    await drawVoucherCanvas(document.createElement('canvas'), {
      ...baseData,
      serial_no: 'ABC20261201-87654321',
    }, 'Tester');

    expect(QRCode.toDataURL).not.toHaveBeenCalled();
    expect(fillTextCalls).not.toContain('SCAN TO VERIFY');
    expect(fillTextCalls).toContain('SN: ABC20261201-87654321');
  });
});
