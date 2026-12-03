import fs from 'fs';
import { describe, expect, it } from 'vitest';
import {
  PAPER,
  PAPER_STORAGE_KEY,
  loadPaperWidth,
  normalizePaperWidth,
  printPageCss,
  savePaperWidth,
} from '../pos/src/utils/paper';
import {
  estimateReceiptContentBottom,
  estimateReceiptHeight,
  generateReceiptPdf,
  type ReceiptPdfOptions,
} from '../pos/src/utils/receiptPdf';

const read = (path: string) => fs.readFileSync(path, 'utf8').replace(/\r\n/g, '\n');

const sample: ReceiptPdfOptions = {
  docNumber: 'RCP-0125',
  docType: 'receipt',
  verifyCode: 'PVN-4H7X-XN6G-VEME-T11B-EDKC',
  date: '29 Nov 2026, 15:30',
  customerName: 'Walk-in Customer',
  cashierName: 'Prechard',
  items: [
    {
      description: 'Preyone Smart Café - House Blend',
      details: ['Grande, extra hot', 'Oat milk'],
      qty: 2,
      price: 7.5,
      lineTotal: 15,
    },
  ],
  subtotal: 15,
  discountPct: 0,
  taxPct: 15.5,
  total: 15,
  cashTendered: 20,
  change: 5,
  balanceDue: 0,
  amountPaid: 15,
  payments: [{ amount: 15, method: 'cash' }],
  company: {
    name: 'Preyone Smart Café',
    phone: '+263 771 327 202',
    website: 'www.preyone.com',
    email: 'support@preyone.com',
    address: 'Suite 12, Preyone House, Harare, Zimbabwe',
    taxId: 'VAT-12345678',
    registrationNumber: 'REG-98765',
    tagline: 'Innovating with IT Excellence, Driven by Faith, Growing Beyond Boundaries.',
    footerText: 'THANKS FOR YOUR PURCHASE',
  },
};

function memoryStorage(): Storage {
  const map = new Map<string, string>();
  return {
    get length() {
      return map.size;
    },
    clear: () => map.clear(),
    getItem: (key: string) => map.get(key) ?? null,
    key: (index: number) => Array.from(map.keys())[index] ?? null,
    removeItem: (key: string) => void map.delete(key),
    setItem: (key: string, value: string) => void map.set(key, value),
  };
}

describe('POS thermal roll widths', () => {
  it('defines both the 58mm mini roll and the 80mm shop roll', () => {
    expect(PAPER[58].widthMm).toBe(58);
    expect(PAPER[58].cssWidthPx).toBe(219);
    expect(PAPER[58].printPadding).toBe('10px 4mm');
    expect(PAPER[58].vectorMarginMm).toBe(4);
    expect(PAPER[80].widthMm).toBe(80);
    expect(PAPER[80].cssWidthPx).toBe(302);
    expect(PAPER[80].printPadding).toBe('10px 6mm');
    expect(PAPER[80].vectorMarginMm).toBe(6);
  });

  it('normalizes unknown values to the 80mm shop default', () => {
    expect(normalizePaperWidth(58)).toBe(58);
    expect(normalizePaperWidth('58')).toBe(58);
    expect(normalizePaperWidth(80)).toBe(80);
    expect(normalizePaperWidth('nonsense')).toBe(80);
    expect(normalizePaperWidth(null)).toBe(80);
  });

  it('remembers the chosen roll per device', () => {
    const storage = memoryStorage();
    expect(loadPaperWidth(storage)).toBe(80);
    savePaperWidth(58, storage);
    expect(storage.getItem(PAPER_STORAGE_KEY)).toBe('58');
    expect(loadPaperWidth(storage)).toBe(58);
    savePaperWidth(80, storage);
    expect(loadPaperWidth(storage)).toBe(80);
  });

  it('points @page at the selected roll', () => {
    expect(printPageCss(58)).toContain('size: 58mm 297mm');
    expect(printPageCss(80)).toContain('size: 80mm 297mm');
    expect(printPageCss(58)).toContain('margin: 0');
  });

  it('generates a 58mm PDF whose content fits the roll height', () => {
    const opts = { ...sample, paperWidthMm: 58 as const };
    const doc = generateReceiptPdf(opts);
    const height = estimateReceiptHeight(opts);
    const bottom = estimateReceiptContentBottom(opts);

    expect(doc.getNumberOfPages()).toBe(1);
    expect(doc.internal.pageSize.getWidth()).toBeCloseTo(58, 3);
    expect(doc.internal.pageSize.getHeight()).toBeCloseTo(height, 3);
    // Narrow paper wraps more, but the roll still cuts right after the label.
    expect(height).toBeLessThan(200);
    expect(height - bottom).toBeLessThanOrEqual(2.5);
  });

  it('keeps the 80mm PDF at the physical 80mm page', () => {
    const doc = generateReceiptPdf(sample);
    expect(doc.internal.pageSize.getWidth()).toBeCloseTo(80, 3);
  });

  it('bakes the roll choice into the DOM capture', () => {
    const capture = read('pos/src/utils/receiptDomPdf.ts');
    expect(capture).toContain('paperSpec(options.paperWidthMm)');
    expect(capture).toContain('const pageWidthMm = paper.widthMm');
    expect(capture).toContain('const safeMarginMm = paper.pdfMarginMm');
  });

  it('wires the print studio, logo fallback and roll picker into the modal', () => {
    const modal = read('pos/src/components/ReceiptModal.tsx');

    expect(modal).toContain("const FALLBACK_LOGO = '/Preyone.svg'");
    expect(modal).toContain('logoDataUri(url)');
    expect(modal).toContain('Array.from(new Set([logoUrl, FALLBACK_LOGO]');
    expect(modal).toContain('src={logo?.uri || logoUrl}');
    expect(modal).toContain('await settleLogo()');
    expect(modal).toContain('buildReceiptPdfFromElement(element, { paperWidthMm: paper })');
    expect(modal).toContain('paperWidthMm: paper');
    expect(modal).toContain('data-paper={paper}');
    expect(modal).toContain('PAPER_WIDTHS.map((width)');
    expect(modal).toContain('studio-paper-option');
    expect(modal).toContain('applyPrintPage(paper)');
  });

  it('gives viewBox-only SVGs an intrinsic size and keeps a data-URI fallback', () => {
    const modal = read('pos/src/components/ReceiptModal.tsx');

    // /Preyone.svg ships a viewBox but no width/height, so Chrome reports 0x0
    // and the logo silently disappears. Both guards must stay in place.
    expect(modal).toContain('async function withIntrinsicSize(blob: Blob)');
    expect(modal).toContain('const patched = text.replace(/<svg\\b/i');
    expect(modal).toContain('await blobToDataUri(blob)');
    expect(modal).toContain('const dataUri = await blobToDataUri(blob)');
    expect(modal).toContain('el.src = dataUri');
    expect(modal).toContain('return { uri: dataUri, w: nw, h: nh }');
    // The loader must not depend on blob: URLs, which the site CSP blocks.
    expect(modal).not.toContain('URL.createObjectURL');
  });

  it('styles 58mm cards and print sheets without changing the 80mm contract', () => {
    const css = read('pos/src/styles.css');

    expect(css).toContain(".receipt-paper[data-paper='58'] { width: 219px; padding: 10px 8px; }");
    expect(css).toMatch(/#receipt-print-area\[data-paper='58'\] \{[^}]*width: 58mm !important/s);
    expect(css).toContain('padding: 10px 4mm !important');
    expect(css).toContain('.studio-paper-option');
    expect(css).toContain('.studio-print');
    // The original 80mm print contract must survive.
    expect(css).toMatch(/#receipt-print-area \{[^}]*width: 80mm !important/s);
    expect(css).toContain('padding: 10px 6mm !important');
  });

  it('shows the subscription lapse banner and upgrade path on the POS', () => {
    const app = read('pos/src/App.tsx');
    const css = read('pos/src/styles.css');

    expect(app).toContain('api\n      .subscriptionPlans()');
    expect(app).toContain('plan-alert');
    expect(app).toContain('Your Preyone plan has expired or been suspended.');
    expect(app).toContain('Renew now');
    expect(app).toContain('<UpgradeModal');
    expect(css).toContain('.plan-alert {');
    expect(css).toContain("[data-preyone-theme='light'] .plan-alert");
  });

  it('exposes the roll choice in Settings as well as the print studio', () => {
    const settings = read('pos/src/components/SettingsView.tsx');
    expect(settings).toContain('Receipt printer');
    expect(settings).toContain('paper-choice');
    expect(settings).toContain('savePaperWidth(width)');
  });
});
