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
    expect(text).toContain('USD 65.00');
    expect(text.trimEnd().endsWith('%%EOF')).toBe(true);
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
