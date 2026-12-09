import { describe, expect, it } from 'vitest';
import {
  buildDepletionNoticeEmail,
  buildSaleNoticeEmail,
  buildTestNoticeEmail,
  isOnlinePaymentMethod,
} from '../src/services/ceoNoticeTemplates';
import {
  DEFAULT_CEO_SALE_THRESHOLD,
  normalizeCeoSaleThreshold,
  parseCeoRecipients,
  requiresCeoNotice,
} from '../src/services/ceoNoticeService';

const soldAt = '2026-12-09T08:15:00.000Z';

function sale(overrides: Record<string, unknown> = {}) {
  return {
    id: '11111111-1111-1111-1111-111111111111',
    voucher_code: 'prego7x',
    amount: 7.99,
    currency: 'USD',
    sale_type: 'new',
    payment_method: 'EcoCash (Pesepay)',
    payment_reference: 'PESE-REF-1',
    sold_at: soldAt,
    sold_by_name: 'Online checkout',
    package_tier: 'PreGo',
    holder_name: 'Tendai Moyo',
    holder_phone: '0771 327 202',
    ...overrides,
  };
}

const totals = { today_amount: 47.95, today_count: 6, month_amount: 1240.5, month_count: 184 };

describe('CEO notice templates', () => {
  it('renders an online sale in the cyan/emerald UltraNet shell', () => {
    const mail = buildSaleNoticeEmail({ kind: 'sale', sales: [sale()], totals });

    expect(mail.subject).toContain('Online payment');
    expect(mail.subject).toContain('$7.99');
    expect(mail.subject).toContain('prego7x');
    expect(mail.html).toContain('#00f0ff');
    expect(mail.html).toContain('#34d399');
    expect(mail.html).toContain('ONLINE PAYMENT');
    expect(mail.html).toContain('PESE-REF-1');
    expect(mail.html).toContain('Tendai Moyo');
    expect(mail.html).toContain('$47.95');
    expect(mail.text).toContain('Voucher: prego7x');
  });

  it('labels a renewal and keeps the sale type visible', () => {
    const mail = buildSaleNoticeEmail({
      kind: 'sale',
      sales: [sale({ sale_type: 'renewal', amount: 4.99, payment_method: 'Cash', sold_by_name: 'Lesly' })],
      totals,
    });

    expect(mail.subject).toContain('Renewal');
    expect(mail.html).toContain('RENEWAL');
    expect(mail.html).toContain('Lesly');
  });

  it('builds one digest for a bulk batch and links every code', () => {
    const sales = [
      sale({ id: 'a', voucher_code: 'aaa111', amount: 7.99 }),
      sale({ id: 'b', voucher_code: 'bbb222', amount: 7.99 }),
      sale({ id: 'c', voucher_code: 'ccc333', amount: 7.99 }),
    ];
    const mail = buildSaleNoticeEmail({
      kind: 'sale',
      sales,
      totals,
      batch: {
        id: 'batch-1',
        count: 3,
        unit_amount: 7.99,
        total_amount: 23.97,
        package_tier: 'PreGo',
        payment_method: 'EcoCash',
        sold_by_name: 'Manager One',
      },
    });

    expect(mail.subject).toContain('Bulk sale');
    expect(mail.subject).toContain('3 vouchers');
    expect(mail.subject).toContain('$23.97');
    expect(mail.html).toContain('BULK SALE');
    expect(mail.html).toContain('aaa111');
    expect(mail.html).toContain('bbb222');
    expect(mail.html).toContain('ccc333');
    expect(mail.html).toContain('Manager One');
  });

  it('warns before depletion with the tier wording and remaining data', () => {
    const warning = buildDepletionNoticeEmail({
      kind: 'depletion',
      voucher_code: 'lowvoucher',
      tier_slot: 80,
      pct: 81,
      used_mb: 20 * 1024 * 0.81,
      total_mb: 20 * 1024,
      remaining_mb: 20 * 1024 * 0.19,
      package_tier: 'PreLink',
      holder_name: 'Rudo',
      holder_phone: '0772 000 000',
      last_sale: sale({ voucher_code: 'lowvoucher', amount: 4.99, package_tier: 'PreLink' }),
    });

    expect(warning.subject).toBe('Voucher lowvoucher at 81% — PreLink');
    expect(warning.html).toContain('about to run out');
    expect(warning.html).toContain('WARNING');
    expect(warning.html).toContain('3.80 GB');

    const critical = buildDepletionNoticeEmail({
      kind: 'depletion',
      voucher_code: 'lowvoucher',
      tier_slot: 95,
      pct: 96,
      used_mb: 19.2 * 1024,
      total_mb: 20 * 1024,
      remaining_mb: 0.8 * 1024,
      package_tier: 'PreLink',
      holder_name: null,
      holder_phone: null,
      last_sale: null,
    });
    expect(critical.html).toContain('CRITICAL');
    expect(critical.html).toContain('No local sale linked');
  });

  it('keeps the sample mail renderable for the admin preview', () => {
    const mail = buildTestNoticeEmail('depletion');
    expect(mail.subject).toContain('prego-demo01');
    expect(mail.html).toContain('Preyone UltraNet WiFi');
    expect(mail.html).toContain('Sent once per threshold crossing');
  });
});

describe('CEO notice helpers', () => {
  it('treats every non-cash WiFi payment as online', () => {
    expect(isOnlinePaymentMethod('EcoCash (Pesepay)')).toBe(true);
    expect(isOnlinePaymentMethod("O'mari (Pesepay)")).toBe(true);
    expect(isOnlinePaymentMethod('InnBucks')).toBe(true);
    expect(isOnlinePaymentMethod('Cash')).toBe(false);
    expect(isOnlinePaymentMethod('cash (POS)')).toBe(false);
    expect(isOnlinePaymentMethod('')).toBe(false);
  });

  it('emails every online payment even below the cash threshold', () => {
    // wifi.preyone.com sells $1.00 and $1.99 packages online; the amount rule
    // must not suppress those purchases.
    expect(requiresCeoNotice(1.0, 'EcoCash', 4.99)).toBe(true);
    expect(requiresCeoNotice(1.99, 'InnBucks', 4.99)).toBe(true);
    expect(requiresCeoNotice(0.99, 'Omari', 4.99)).toBe(true);
    expect(requiresCeoNotice(1.0, 'Cash', 4.99)).toBe(false);
    expect(requiresCeoNotice(4.99, 'Cash', 4.99)).toBe(true);
    expect(requiresCeoNotice(9.99, 'Cash', 4.99)).toBe(true);
    expect(requiresCeoNotice(9.99, null, 4.99)).toBe(true);
  });

  it('normalizes the threshold and defaults safely', () => {
    expect(normalizeCeoSaleThreshold('4.99')).toBe(4.99);
    expect(normalizeCeoSaleThreshold(5)).toBe(5);
    expect(normalizeCeoSaleThreshold(-1)).toBe(DEFAULT_CEO_SALE_THRESHOLD);
    expect(normalizeCeoSaleThreshold('not-a-number')).toBe(DEFAULT_CEO_SALE_THRESHOLD);
    expect(DEFAULT_CEO_SALE_THRESHOLD).toBe(4.99);
  });

  it('parses, lowercases and dedupes recipients', () => {
    expect(parseCeoRecipients('CEO@preyone.com, ceo@preyone.com; finance@preyone.com')).toEqual([
      'ceo@preyone.com',
      'finance@preyone.com',
    ]);
    expect(parseCeoRecipients('not-an-email, @bad')).toEqual([]);
    expect(parseCeoRecipients(['a@b.co', ' a@b.co '])).toEqual(['a@b.co']);
  });
});
