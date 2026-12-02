import { describe, it, expect } from 'vitest';
import { buildStarlinkInvoicePdf } from '../src/services/starlinkInvoicePdf';

const base = {
  invoiceNumber: 'SL-202612-0002',
  issuedAt: '2026-12-02T16:30:28.528Z',
  paidAt: '2026-12-02T16:30:28.528Z',
  status: 'PAID',
  customerName: 'Crispen Mushambi',
  customerEmail: 'crispen@example.com',
  description: 'Starlink plan renewal',
  kind: 'plan_renewal',
  amount: 65,
  currency: 'USD',
  paymentMethod: 'cash',
  reference: 'MANUAL-CASH-1796229028539',
  kitLabel: 'Home · UT-4X2H91P',
};

describe('Starlink invoice PDF', () => {
  it('builds a valid one-page PDF carrying the invoice number', () => {
    const pdf = buildStarlinkInvoicePdf(base);
    const text = pdf.toString('latin1');

    expect(pdf.subarray(0, 8).toString('latin1')).toBe('%PDF-1.4');
    expect(text).toContain('/Type /Page');
    expect(text).toContain('SL-202612-0002');
    expect(text).toContain('$65.00');
    expect(text.trimEnd().endsWith('%%EOF')).toBe(true);
  });

  it('draws the header at the top and the footer at the bottom (no Y-flip)', () => {
    const text = buildStarlinkInvoicePdf(base).toString('latin1');

    // jsPDF/Tm coordinates are bottom-left based. The masthead must sit near the
    // top of the 842pt page and the footer near the bottom.
    const header = text.match(/1 0 0 1 [\d.]+ ([\d.]+) Tm \(PREYONE ENTERPRISES\)/);
    const footer = text.match(/1 0 0 1 [\d.]+ ([\d.]+) Tm \(Invoice SL-202612-0002/);
    expect(header).not.toBeNull();
    expect(footer).not.toBeNull();
    expect(Number(header![1])).toBeGreaterThan(700);
    expect(Number(footer![1])).toBeLessThan(100);
  });

  it('embeds the portal logo at the top-left with a soft mask', () => {
    const text = buildStarlinkInvoicePdf(base).toString('latin1');

    expect(text).toContain('/Im1 Do');
    expect(text).toContain('/SMask 8 0 R');
    expect(text).toContain('/ColorSpace /DeviceGray');
    const placement = text.match(/q [\d.]+ 0 0 52 40 ([\d.]+) cm \/Im1 Do/);
    expect(placement).not.toBeNull();
    expect(Number(placement![1])).toBeGreaterThan(700);
  });

  it('escapes parentheses and non-ASCII so the content stream stays balanced', () => {
    const pdf = buildStarlinkInvoicePdf({
      ...base,
      customerName: 'Tendai (Tee) Moyo — Harare',
      description: 'Top-up (10GB) — promo 50%',
    });
    const text = pdf.toString('latin1');

    expect(text).toContain('\\(Tee\\)');
    expect(text).not.toContain('—');
  });
});
