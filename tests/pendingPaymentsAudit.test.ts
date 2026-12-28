import { describe, it, expect, vi, beforeEach } from 'vitest';
import fs from 'fs';
import path from 'path';
import {
  buildPendingPaymentCreatedEmail,
  buildPendingPaymentsDigestEmail,
  buildPendingPaymentActivatedEmail,
} from '../src/services/ceoNoticeTemplates';

const rows = [
  {
    voucherCode: '003222',
    packageTier: 'PreLite',
    amount: 1,
    currency: 'USD',
    holderName: 'Tendai Moyo',
    holderPhone: '+263771234567',
    soldAt: '2026-12-28T15:28:02.298Z',
    soldByName: 'Prechard Muvirimi',
    paymentNote: 'Will pay Friday',
  },
  {
    voucherCode: '022305',
    packageTier: 'PreLite',
    amount: 1,
    currency: 'USD',
    soldAt: '2026-12-28T15:28:02.298Z',
    soldByName: 'Prechard Muvirimi',
  },
];

describe('pending-payment email templates (single + bulk coverage)', () => {
  it('sends the same branded collections shell for a single pending sale and a bulk batch', () => {
    const single = buildPendingPaymentCreatedEmail({ rows: [rows[0]], generatedAt: '2026-12-28T16:00:00Z' });
    const batch = buildPendingPaymentCreatedEmail({
      rows,
      batchId: 'b8dbfca7-8797-425e-b88d-b4083076c916',
      outstandingCount: 5,
      outstandingTotal: 5,
      generatedAt: '2026-12-28T16:00:00Z',
    });

    for (const mail of [single, batch]) {
      expect(mail.html).toContain('preyonenoneglow-logo-zoom-800.png');
      expect(mail.html).toContain('Preyone UltraNet WiFi · Collections Command');
      expect(mail.html).toContain('PAYMENT PENDING · RECORDED');
      expect(mail.html).toContain('How to record payment');
      expect(mail.html).toContain('Pending Payments');
      expect(mail.html).toContain('https://admin.preyone.com/#/ultranet/vouchers');
      expect(mail.html).toContain('Mark Batch Paid');
      expect(mail.text).toContain('How to record payment:');
      expect(mail.text).toContain('Pending Payments panel');
      expect(mail.text).not.toMatch(/WiFi \? /);
    }
    expect(single.subject).toContain('003222');
    expect(batch.subject).toContain('2 vouchers');
    expect(batch.html).toContain('b8dbfca7-8797-425e-b88d-b4083076c916');
    expect(batch.html).toContain('5 voucher(s) total');
  });

  it('keeps the daily digest How-to path aligned with the Vouchers Pending Payments panel', () => {
    const mail = buildPendingPaymentsDigestEmail({ rows, generatedAt: '2026-12-28T16:00:00Z' });
    expect(mail.subject).toContain('Pending collections');
    expect(mail.html).toContain('Admin → WiFi Vouchers → Vouchers');
    expect(mail.html).toContain('Pending Payments');
    expect(mail.text).toContain('Admin -> WiFi Vouchers -> Vouchers');
    expect(mail.html).not.toContain('Admin → WiFi → Vouchers');
  });

  it('activation notice renders clean typography and the real collection path', () => {
    const mail = buildPendingPaymentActivatedEmail({
      voucherCode: '508177',
      packageTier: 'PreLite',
      amount: 1,
      currency: 'USD',
      holderName: 'Tendai Moyo',
      holderPhone: '+263771234567',
      soldAt: '2026-12-28T15:28:02.298Z',
      soldByName: 'Prechard Muvirimi',
      activatedAt: '2026-12-28T16:10:00Z',
    });
    expect(mail.html).toContain('PENDING PAYMENT · IN USE');
    expect(mail.html).toContain('Voucher activated — Payment still pending');
    expect(mail.html).toContain('Tendai Moyo · +263771234567');
    expect(mail.html).toContain('Pending Payments');
    expect(mail.html).not.toMatch(/ \? /);
    expect(mail.text).not.toMatch(/ \? /);
  });
});

describe('customer PWA payment alert rendering', () => {
  const root = path.resolve(__dirname, '..');
  const dataHtml = fs.readFileSync(path.join(root, 'public/data.html'), 'utf8');
  const indexHtml = fs.readFileSync(path.join(root, 'public/index.html'), 'utf8');

  it('/data renders payment_pending / payment_received as payment notices, not data-low alerts', () => {
    expect(dataHtml).toContain("top.kind === 'payment_pending' || top.kind === 'payment_received'");
    expect(dataHtml).toContain('usage-alert--payment_pending');
    expect(dataHtml).toContain('usage-alert--payment_received');
    expect(dataHtml).toContain('PAYMENT NOTICE');
  });

  it('captive portal banner picks payment copy and links to /data', () => {
    expect(indexHtml).toContain("var isPaymentPending = kind === 'payment_pending'");
    expect(indexHtml).toContain("var isPaymentReceived = kind === 'payment_received'");
    expect(indexHtml).toContain("if (isPaymentPending || isPaymentReceived) buy.href = '/data'");
    expect(indexHtml).toContain('ULTRANET BILLING');
  });
});

vi.mock('../src/db/pool', () => ({
  pool: { query: vi.fn() },
}));
vi.mock('../src/services/ruijieRoster', () => ({
  getRuijieRoster: vi.fn(),
}));
vi.mock('../src/services/ruijieCloud', () => ({
  isRuijieCloudConfigured: () => true,
}));
vi.mock('../src/services/notificationService', () => ({
  sendMail: vi.fn().mockResolvedValue(true),
}));

import { pool } from '../src/db/pool';
import { getRuijieRoster } from '../src/services/ruijieRoster';
import { runPendingPaymentSweep } from '../src/services/pendingPaymentMonitor';

describe('pending-payment monitor: 20% usage reminder', () => {
  beforeEach(() => {
    (pool.query as unknown as ReturnType<typeof vi.fn>).mockReset();
    (getRuijieRoster as unknown as ReturnType<typeof vi.fn>).mockReset();
  });

  it('reads usedQuotaMb/quotaMb from the Ruijie roster and creates the reminder once', async () => {
    (getRuijieRoster as unknown as ReturnType<typeof vi.fn>).mockResolvedValue({
      vouchers: [{ voucherCode: 'abc123', usedQuotaMb: 2500, quotaMb: 10240 }],
      fetchedAt: new Date(),
      stale: false,
    });
    const calls: Array<{ sql: string; params: any[] }> = [];
    (pool.query as unknown as ReturnType<typeof vi.fn>).mockImplementation(async (sql: string, params: any[] = []) => {
      calls.push({ sql, params });
      if (sql.includes('FROM sales s') && sql.includes('LEFT JOIN LATERAL')) {
        return {
          rows: [{
            sale_id: 'sale-1',
            voucher_code: 'abc123',
            amount: 5,
            currency: 'USD',
            sold_at: '2026-12-28T10:00:00Z',
            sold_by_name: 'Staff',
            payment_note: null,
            activation_notice_sent_at: null,
            voucher_id: 'voucher-1',
            used_count: 0,
            package_tier: 'PreLite',
            data_limit_gb: 10,
            is_uncapped: false,
            holder_name: null,
            holder_phone: null,
            used_bytes: null,
            quota_bytes: null,
          }],
        };
      }
      if (sql.includes('INSERT INTO voucher_payment_reminder_state')) {
        return { rows: [{ sale_id: 'sale-1' }] };
      }
      if (sql.includes('INSERT INTO voucher_payment_notices')) {
        return { rows: [] };
      }
      // Digest claim returns no row so the sweep stops after the reminder.
      return { rows: [] };
    });

    await runPendingPaymentSweep();

    const notice = calls.find((c) => c.sql.includes('INSERT INTO voucher_payment_notices'));
    expect(notice).toBeTruthy();
    expect(notice!.params[0]).toBe('abc123');
    expect(String(notice!.params[3])).toContain('used 24%');
    expect(String(notice!.params[3])).toContain('$5.00');
  });
});
