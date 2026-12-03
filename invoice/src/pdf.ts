/**
 * Vector PDF export for the A4 document sheet.
 *
 * The on-screen/print path is html + `window.print()`; this module renders the
 * same invoice to a real PDF file so staff can download and e-mail it without
 * going through the browser print dialog. Layout mirrors `DocumentSheet`:
 * brand header, bill-to / details, ruled item table, totals, payment notes and
 * the footer band. The document ID is shown beneath the website in the footer;
 * the public /verify URL is intentionally not printed on the A4 sheet.
 */
import { getFontEmbedCSS, toCanvas } from 'html-to-image';
import { jsPDF } from 'jspdf';
import type { InvoiceTemplate } from './api';
import type { SheetCompany, SheetDoc } from './DocumentSheet';
import { A4_PAGE_HEIGHT_MM, A4_PAGE_MARGIN_MM, A4_SHEET_WIDTH_MM } from './pageGeometry';

const PAGE_W = 210;
const M = 15;
const RIGHT = PAGE_W - M;
const CONTENT_W = PAGE_W - M * 2;
const CONTENT_BOTTOM = 252;

type RGB = [number, number, number];

const INK: RGB = [32, 27, 52];
const MUTED: RGB = [110, 104, 130];
const RULE: RGB = [222, 217, 232];
const LEGACY_ACCENT: RGB = [54, 17, 106];

function hexToRgb(hex?: string | null): RGB | null {
  const value = String(hex || '').trim().replace(/^#/, '');
  if (!/^[0-9a-f]{3}([0-9a-f]{3})?$/i.test(value)) return null;
  const full = value.length === 3 ? value.split('').map((c) => c + c).join('') : value;
  return [parseInt(full.slice(0, 2), 16), parseInt(full.slice(2, 4), 16), parseInt(full.slice(4, 6), 16)];
}

function accentRgb(template?: InvoiceTemplate | null): RGB {
  if (!template || template.id === 1 || String(template.accentColor).toLowerCase() === '#7a0e57') {
    return LEGACY_ACCENT;
  }
  return hexToRgb(template.accentColor) ?? LEGACY_ACCENT;
}

function tint(rgb: RGB, amount: number): RGB {
  const keep = Math.max(0, Math.min(1, amount));
  return [
    Math.round(rgb[0] * keep + 255 * (1 - keep)),
    Math.round(rgb[1] * keep + 255 * (1 - keep)),
    Math.round(rgb[2] * keep + 255 * (1 - keep)),
  ];
}

/** jsPDF's core fonts are WinAnsi; map typographic marks to safe equivalents. */
function plain(value: unknown): string {
  return String(value ?? '')
    .replace(/\u2014|\u2013/g, '-')
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/\u2026/g, '...')
    .replace(/\u00A0/g, ' ')
    .replace(/[\u2022\u00B7]/g, '-')
    .replace(/\u2212/g, '-');
}

function money(value: unknown, currency: string): string {
  const n = Number(value) || 0;
  const formatted = n.toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  return `${String(currency || 'USD').toUpperCase()} ${formatted}`;
}

function fmtDate(iso?: string | null): string {
  if (!iso) return '-';
  const d = new Date(`${String(iso).slice(0, 10)}T00:00:00`);
  if (Number.isNaN(d.getTime())) return plain(iso);
  return d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
}

function safeFilename(name: string): string {
  return plain(name).replace(/[\\/:*?"<>|]+/g, '-').replace(/\s+/g, ' ').trim() || 'document';
}

/**
 * Client-facing download name: "INV-0042 - Acme Trading (Pvt) Ltd.pdf".
 * The document number comes first so files sort chronologically in a folder,
 * and the client name makes a shared file immediately identifiable.
 */
function documentFilename(doc: SheetDoc, extension: string): string {
  const number = safeFilename(doc.number || 'document');
  const client = String(doc.customerName || '').trim() ? safeFilename(String(doc.customerName)) : '';
  return `${client ? `${number} - ${client}` : number}.${extension}`;
}

function withTimeout<T>(promise: Promise<T>, ms: number, message: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = window.setTimeout(() => reject(new Error(message)), ms);
    promise.then(
      (value) => {
        window.clearTimeout(timer);
        resolve(value);
      },
      (err) => {
        window.clearTimeout(timer);
        reject(err);
      }
    );
  });
}

interface LogoImage {
  dataUrl: string;
  ratio: number;
}

/**
 * Rasterise the company logo so jsPDF can embed it. Fetching and drawing via a
 * canvas also converts WebP/SVG marks (which jsPDF cannot embed directly) into
 * a PNG data URL. Failure is non-fatal: the PDF falls back to a monogram.
 */
async function loadLogo(company: SheetCompany): Promise<LogoImage | null> {
  const source = company.logo_url || (company.logo_path ? `/images/${company.logo_path}` : '');
  if (!source) return null;
  let objectUrl: string | null = null;
  try {
    const res = await fetch(source, { credentials: 'include' });
    if (!res.ok) return null;
    const blob = await res.blob();
    if (!blob.type.startsWith('image/')) return null;
    objectUrl = URL.createObjectURL(blob);
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = reject;
      el.src = objectUrl as string;
    });
    const nw = img.naturalWidth || img.width || 0;
    const nh = img.naturalHeight || img.height || 0;
    if (!nw || !nh) return null;
    const scale = Math.min(1, 900 / Math.max(nw, nh));
    const w = Math.max(1, Math.round(nw * scale));
    const h = Math.max(1, Math.round(nh * scale));
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    ctx.drawImage(img, 0, 0, w, h);
    return { dataUrl: canvas.toDataURL('image/png'), ratio: nw / nh };
  } catch {
    return null;
  } finally {
    if (objectUrl) URL.revokeObjectURL(objectUrl);
  }
}

export interface InvoicePdfInput {
  doc: SheetDoc;
  company: SheetCompany;
  template?: InvoiceTemplate | null;
  /** Human label for the document type ("Invoice", "Tax Invoice", ...). */
  title?: string;
  /**
   * The live `.a4-sheet` element to snapshot. When present the PDF is a
   * pixel-for-pixel copy of the preview (same fonts, colours, logo, spacing);
   * the vector renderer below is only a fallback for environments without a
   * DOM (tests) or if the canvas capture is unavailable.
   */
  element?: HTMLElement | null;
}

/** Build the PDF without saving it (exported for tests/tooling). */
export async function buildInvoicePdf({ doc, company, template, title }: InvoicePdfInput): Promise<jsPDF> {
  const pdf = new jsPDF({ unit: 'mm', format: 'a4', compress: true });
  const accent = accentRgb(template);
  const zebra = tint(accent, 0.055);
  const soft = tint(accent, 0.12);
  const logo = template?.showLogo === false ? null : await loadLogo(company);

  const round2 = (value: unknown) => Math.round((Number(value) || 0) * 100) / 100;
  const items = Array.isArray(doc.items) ? doc.items : [];
  const lineTotal = (item: SheetDoc['items'][number]) => {
    const stored = Number(item.line_total);
    if (Number.isFinite(stored)) return round2(stored);
    return round2((Number(item.price) || 0) * (Number(item.qty) || 0) - (Number(item.trade_in_figure) || 0));
  };
  const computedSubtotal = round2(items.reduce((sum, item) => sum + lineTotal(item), 0));
  const storedSubtotal = Number(doc.subtotal);
  const subtotal = items.length
    ? computedSubtotal
    : Number.isFinite(storedSubtotal)
      ? round2(storedSubtotal)
      : 0;
  const discountPct = Number(doc.discountPct) || 0;
  const taxPct = Number(doc.taxPct) || 0;
  const discountAmount = round2((subtotal * discountPct) / 100);
  const net = round2(subtotal - discountAmount);
  const taxAmount = taxPct > 0 ? round2((net * taxPct) / (100 + taxPct)) : 0;
  const netOfTax = round2(net - taxAmount);
  const storedTotal = Number(doc.total);
  const total = items.length
    ? net
    : Number.isFinite(storedTotal)
      ? round2(storedTotal)
      : net;
  const amountPaid = Number(doc.amountPaid) || 0;
  const balance = Math.max(round2(total - amountPaid), 0);
  const paid = doc.status === 'paid' || (total > 0 && amountPaid >= total - 0.005);

  const companyName = plain(company.name || 'Company');
  const addressLines = plain(company.address || '')
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  const inlineBranding =
    company.invoice_settings && typeof company.invoice_settings === 'object'
      ? (company.invoice_settings.branding as Record<string, unknown> | undefined)
      : undefined;
  const taxId = String(inlineBranding?.taxId || company.branding?.taxId || '').trim();
  const registrationNumber = String(
    inlineBranding?.registrationNumber || company.branding?.registrationNumber || ''
  ).trim();
  const bandTaxText = [
    taxId ? `VAT: ${plain(taxId)}` : '',
    registrationNumber ? `Reg: ${plain(registrationNumber)}` : '',
  ]
    .filter(Boolean)
    .join('  |  ');
  const titleText = plain(title || (isQuoteType(doc.docType) ? 'Quotation' : 'Invoice')).toUpperCase();

  let page = 1;
  let y = 0;

  const setInk = (rgb: RGB) => pdf.setTextColor(rgb[0], rgb[1], rgb[2]);
  const setFill = (rgb: RGB) => pdf.setFillColor(rgb[0], rgb[1], rgb[2]);
  const setStroke = (rgb: RGB) => pdf.setDrawColor(rgb[0], rgb[1], rgb[2]);
  const font = (style: 'normal' | 'bold' | 'italic', size: number) => {
    pdf.setFont('helvetica', style);
    pdf.setFontSize(size);
  };

  const drawMonogram = (x: number, yy: number, size: number) => {
    setFill(accent);
    pdf.roundedRect(x, yy, size, size, 2, 2, 'F');
    pdf.setTextColor(255, 255, 255);
    font('bold', size * 1.6);
    pdf.text(companyName.slice(0, 1).toUpperCase(), x + size / 2, yy + size / 2 + size * 0.28, { align: 'center' });
  };

  const drawContinuationHeader = () => {
    setFill(accent);
    pdf.rect(0, 0, PAGE_W, 3, 'F');
    font('bold', 10);
    setInk(INK);
    pdf.text(companyName, M, 14);
    font('normal', 8);
    setInk(MUTED);
    pdf.text(`${titleText}  |  No. ${plain(doc.number)}`, RIGHT, 14, { align: 'right' });
    setStroke(RULE);
    pdf.setLineWidth(0.3);
    pdf.line(M, 18, RIGHT, 18);
    y = 26;
  };

  const drawTableHead = () => {
    setFill(accent);
    pdf.rect(M, y, CONTENT_W, 9, 'F');
    pdf.setTextColor(255, 255, 255);
    font('bold', 7.5);
    pdf.text(isQuoteType(doc.docType) ? 'DESCRIPTION' : 'PRODUCT', M + 3, y + 6);
    pdf.text('PRICE', 133, y + 6, { align: 'right' });
    pdf.text('QTY', 158, y + 6, { align: 'right' });
    pdf.text('TOTAL', RIGHT - 3, y + 6, { align: 'right' });
    y += 9;
  };

  /* ── page 1 header ────────────────────────────────────────────────── */

  let leftY = 16;
  if (logo) {
    const maxW = 70;
    const maxH = 20;
    const ratio = logo.ratio > 0 ? logo.ratio : 1;
    let w = maxW;
    let h = w / ratio;
    if (h > maxH) {
      h = maxH;
      w = h * ratio;
    }
    try {
      pdf.addImage(logo.dataUrl, 'PNG', M, leftY, w, h);
    } catch {
      drawMonogram(M, leftY, 16);
    }
    leftY += h + 6;
  } else {
    drawMonogram(M, leftY, 16);
    leftY += 22;
  }

  font('bold', 12);
  setInk(INK);
  pdf.text(companyName, M, leftY);
  leftY += 5;
  font('normal', 7.6);
  setInk(MUTED);
  for (const line of addressLines.slice(0, 3)) {
    pdf.text(line, M, leftY);
    leftY += 3.8;
  }
  const contact = [company.support_phone, company.email].map(plain).filter(Boolean).join('  |  ');
  if (contact) {
    pdf.text(contact, M, leftY);
    leftY += 3.8;
  }
  if (company.website) {
    pdf.text(plain(company.website), M, leftY);
    leftY += 3.8;
  }

  font('bold', 20);
  setInk(accent);
  pdf.text(titleText, RIGHT, 25, { align: 'right' });

  setFill(accent);
  pdf.roundedRect(RIGHT - 64, 29, 64, 8, 1.5, 1.5, 'F');
  pdf.setTextColor(255, 255, 255);
  font('bold', 8);
  pdf.text(`No. ${plain(doc.number)}`, RIGHT - 3, 34.3, { align: 'right' });

  if (paid) {
    setStroke([22, 138, 88]);
    pdf.setLineWidth(0.5);
    pdf.roundedRect(RIGHT - 26, 40, 26, 7, 1.5, 1.5, 'S');
    setInk([22, 138, 88]);
    font('bold', 8);
    pdf.text('PAID', RIGHT - 13, 44.9, { align: 'center' });
  }

  y = Math.max(leftY, paid ? 50 : 42) + 2;
  setStroke(RULE);
  pdf.setLineWidth(0.4);
  pdf.line(M, y, RIGHT, y);
  y += 10;

  /* ── bill-to + details ────────────────────────────────────────────── */

  const metaTop = y;
  font('bold', 6.8);
  setInk(accent);
  pdf.text('BILL TO', M, metaTop);
  font('bold', 10.5);
  setInk(INK);
  pdf.text(plain(doc.customerName || '-'), M, metaTop + 6);

  const clientLines = [doc.customerAddress, doc.customerEmail, doc.customerPhone]
    .map(plain)
    .filter((v) => v.trim());
  font('normal', 8);
  setInk(MUTED);
  let leftBottom = metaTop + 6;
  for (const raw of clientLines) {
    const lines = pdf.splitTextToSize(raw, 92) as string[];
    for (const line of lines.slice(0, 3)) {
      leftBottom += 4.2;
      pdf.text(line, M, leftBottom);
    }
  }

  const detailX = 118;
  const valueX = RIGHT;
  let detailY = metaTop;
  font('bold', 6.8);
  setInk(accent);
  pdf.text(isQuoteType(doc.docType) ? 'QUOTE DETAILS' : 'INVOICE DETAILS', detailX, detailY);
  detailY += 6;

  const details: Array<[string, string]> = [
    ['Date', fmtDate(doc.issueDate)],
    [isQuoteType(doc.docType) ? 'Valid Until' : 'Due Date', fmtDate(doc.dueDate)],
    ['Status', plain(doc.status).replace(/^\w/, (c) => c.toUpperCase())],
  ];
  if (doc.poNumber) details.push(['PO No.', plain(doc.poNumber)]);
  if (doc.reference) details.push(['Reference', plain(doc.reference)]);

  for (const [label, value] of details) {
    font('normal', 8);
    setInk(MUTED);
    pdf.text(label, detailX, detailY);
    font('bold', 8);
    setInk(INK);
    pdf.text(value, valueX, detailY, { align: 'right' });
    detailY += 5;
  }

  y = Math.max(leftBottom, detailY) + 8;

  /* ── item table ───────────────────────────────────────────────────── */

  drawTableHead();
  const descWidth = 105;

  items.forEach((item, index) => {
    const description = plain(item.description || '-');
    let descLines = pdf.splitTextToSize(description, descWidth) as string[];
    if (descLines.length > 3) descLines = [...descLines.slice(0, 2), `${descLines[2].replace(/\s+\S*$/, '')}...`];
    const tradeIn = Math.abs(Number(item.trade_in_figure) || 0);
    const rowH = Math.max(9, descLines.length * 4.3 + 4.6 + (tradeIn > 0 ? 4.2 : 0));

    if (y + rowH > CONTENT_BOTTOM) {
      pdf.addPage();
      page += 1;
      drawContinuationHeader();
      drawTableHead();
    }

    if (index % 2 === 1) {
      setFill(zebra);
      pdf.rect(M, y, CONTENT_W, rowH, 'F');
    }

    font('normal', 8.5);
    setInk(INK);
    descLines.forEach((line, i) => pdf.text(line, M + 3, y + 5.4 + i * 4.2));

    font('normal', 8.2);
    pdf.text(money(item.price, doc.currency), 133, y + 5.4, { align: 'right' });
    pdf.text(plain(Number(item.qty) || 0), 158, y + 5.4, { align: 'right' });
    font('bold', 8.2);
    pdf.text(money(lineTotal(item), doc.currency), RIGHT - 3, y + 5.4, {
      align: 'right',
    });

    if (tradeIn > 0) {
      const subY = y + rowH - 2.4;
      font('italic', 7.6);
      setInk(MUTED);
      pdf.text('Trade-in allowance', M + 3, subY);
      setInk([185, 28, 28]);
      pdf.text(`-${money(tradeIn, doc.currency)}`, RIGHT - 3, subY, { align: 'right' });
    }

    setStroke([238, 234, 246]);
    pdf.setLineWidth(0.2);
    pdf.line(M, y + rowH, RIGHT, y + rowH);
    y += rowH;
  });

  /* ── totals ───────────────────────────────────────────────────────── */

  const rows: Array<{ label: string; value: string; kind?: 'muted' | 'grand' | 'paid' | 'balance' }> = [
    { label: `Subtotal${taxPct > 0 ? ' (incl. VAT)' : ''}`, value: money(subtotal, doc.currency) },
  ];
  if (discountPct > 0) {
    rows.push({ label: `Discount (${discountPct}%)`, value: `-${money(discountAmount, doc.currency)}`, kind: 'muted' });
  }
  if (taxPct > 0) {
    rows.push({ label: 'Net of VAT', value: money(netOfTax, doc.currency), kind: 'muted' });
    rows.push({ label: `VAT (${taxPct}%) included`, value: money(taxAmount, doc.currency), kind: 'muted' });
  }
  rows.push({ label: 'Total', value: money(total, doc.currency), kind: 'grand' });
  if (amountPaid > 0) {
    rows.push({ label: 'Amount Paid', value: `-${money(amountPaid, doc.currency)}`, kind: 'paid' });
    rows.push({ label: 'Balance Due', value: money(balance, doc.currency), kind: 'balance' });
  }

  const blockW = 79;
  const blockX = RIGHT - blockW;
  const totalsH = rows.reduce((sum, row) => sum + (row.kind === 'grand' ? 11 : 6.4), 6);

  if (y + totalsH > CONTENT_BOTTOM) {
    pdf.addPage();
    page += 1;
    drawContinuationHeader();
  }

  y += 6;
  for (const row of rows) {
    if (row.kind === 'grand') {
      setStroke(accent);
      pdf.setLineWidth(0.5);
      pdf.line(blockX, y - 3, RIGHT, y - 3);
      font('bold', 11);
      setInk(accent);
      pdf.text(row.label, blockX, y + 3);
      pdf.text(row.value, RIGHT, y + 3, { align: 'right' });
      y += 11;
      continue;
    }
    if (row.kind === 'balance') {
      setFill(soft);
      pdf.roundedRect(blockX, y - 2.6, blockW, 8.6, 1.2, 1.2, 'F');
      font('bold', 9.6);
      setInk(accent);
      pdf.text(row.label, blockX + 3, y + 3.2);
      pdf.text(row.value, RIGHT - 3, y + 3.2, { align: 'right' });
      y += 8;
      continue;
    }
    font('normal', row.kind === 'paid' ? 8.4 : 8.6);
    setInk(row.kind === 'muted' || row.kind === 'paid' ? MUTED : INK);
    pdf.text(row.label, blockX, y + 2);
    pdf.text(row.value, RIGHT, y + 2, { align: 'right' });
    y += 6.4;
  }

  /* ── payment notes ────────────────────────────────────────────────── */

  if (doc.notes) {
    const noteLines = pdf.splitTextToSize(plain(doc.notes), CONTENT_W) as string[];
    const noteH = 6 + noteLines.length * 4.1;
    if (y + noteH > CONTENT_BOTTOM) {
      pdf.addPage();
      page += 1;
      drawContinuationHeader();
    }
    y += 9;
    font('bold', 6.8);
    setInk(accent);
    pdf.text('PAYMENT INFORMATION', M, y);
    y += 4.5;
    font('normal', 8.2);
    setInk(MUTED);
    noteLines.forEach((line) => {
      pdf.text(line, M, y);
      y += 4.1;
    });
  }

  /* ── footer (every page) ──────────────────────────────────────────── */

  const totalPages = pdf.getNumberOfPages();
  const terms = plain(company.terms_text || '');
  const termsLines = terms ? (pdf.splitTextToSize(terms, 168) as string[]).slice(0, 3) : [];
  const tagline = plain(company.tagline || '');

  for (let p = 1; p <= totalPages; p += 1) {
    pdf.setPage(p);
    let fy = 256;
    setStroke(RULE);
    pdf.setLineWidth(0.3);
    pdf.line(M, fy, RIGHT, fy);
    fy += 4;

    font('bold', 6.2);
    setInk(MUTED);
    pdf.text('TERMS & CONDITIONS', M, fy);
    fy += 3.4;
    font('normal', 6.2);
    setInk(MUTED);
    for (const line of termsLines) {
      pdf.text(line, M, fy);
      fy += 3.1;
    }
    if (tagline) {
      // RCP-0125: wrap the house tagline inside the A4 content box in the
      // vector fallback too, instead of letting a long line drift off-edge.
      font('italic', 7);
      setInk(accent);
      const taglineLines = pdf.splitTextToSize(tagline, CONTENT_W) as string[];
      taglineLines.slice(0, 2).forEach((line, index) => {
        pdf.text(line, RIGHT, 269 + index * 3, { align: 'right' });
      });
    }

    setFill(accent);
    pdf.roundedRect(M, 275, CONTENT_W, 12.5, 1.6, 1.6, 'F');
    pdf.setTextColor(255, 255, 255);
    const bandDividerX = M + CONTENT_W * 0.75;
    font('bold', 6.2);
    pdf.text(companyName, bandDividerX - 3, 279.6, { align: 'right' });
    if (addressLines.length || bandTaxText) {
      font('normal', 5.6);
      pdf.text(
        [addressLines.slice(0, 2).join('  |  '), bandTaxText].filter(Boolean).join('  |  '),
        bandDividerX - 3,
        282.8,
        { align: 'right' }
      );
    }
    font('normal', 5.8);
    const bandContact = [company.support_phone, company.email].map(plain).filter(Boolean).join('  |  ');
    let contactY = 279.6;
    if (bandContact) {
      pdf.text(bandContact, RIGHT - 3, contactY, { align: 'right' });
      contactY += 3.1;
    }
    if (company.website) {
      pdf.text(plain(company.website), RIGHT - 3, contactY, { align: 'right' });
      contactY += 3.1;
    }
    if (doc.verifyCode) {
      const label = 'DOCUMENT ID';
      const code = plain(doc.verifyCode);
      font('bold', 4.0);
      const labelWidth = pdf.getTextWidth(label);
      font('bold', 4.8);
      const codeWidth = pdf.getTextWidth(code);
      pdf.text(label, RIGHT - 3 - codeWidth - 1.2, contactY, { align: 'right' });
      pdf.text(code, RIGHT - 3, contactY, { align: 'right' });
      contactY += 0.1;
      void labelWidth;
    }
    font('bold', 5.8);
    pdf.text(`Page ${p} of ${totalPages}`, RIGHT - 3, 285.8, { align: 'right' });
  }

  return pdf;
}

function findPrintSheets(element?: HTMLElement | null): HTMLElement[] {
  if (element) {
    const root = element.closest('.a4-doc') ?? element.closest('.a4-print-host') ?? element;
    return Array.from(root.querySelectorAll<HTMLElement>('.a4-sheet'));
  }
  const hosts = Array.from(document.querySelectorAll<HTMLElement>('.a4-print-host'));
  const host = hosts.pop();
  return host ? Array.from(host.querySelectorAll<HTMLElement>('.a4-sheet')) : [];
}

export async function downloadInvoicePdf(input: InvoicePdfInput): Promise<void> {
  const filename = documentFilename(input.doc, 'pdf');
  const sheets = findPrintSheets(input.element);

  if (sheets.length === 0) {
    throw new Error('Could not find the rendered invoice to export.');
  }

  // No silent vector fallback: a different-looking PDF is worse than a clear
  // error, and the user must get exactly what the preview shows.
  const pdf = await sheetToPdf(sheets);
  pdf.save(filename);
}

/**
 * Build the same PDF as a Blob for e-mail / WhatsApp sharing.
 * A slightly lower pixel ratio keeps attachments mail-friendly while still
 * printing crisply.
 */
export async function buildDocumentPdf(
  input: InvoicePdfInput & { pixelRatio?: number }
): Promise<{ blob: Blob; filename: string }> {
  const sheets = findPrintSheets(input.element);
  if (sheets.length === 0) throw new Error('Could not find the rendered invoice to export.');
  const pdf = await sheetToPdf(sheets, { pixelRatio: input.pixelRatio ?? 2.2 });
  return {
    blob: pdf.output('blob'),
    filename: documentFilename(input.doc, 'pdf'),
  };
}

/**
 * Snapshot each rendered A4 page with html-to-image and lay the bitmaps over
 * PDF pages. DocumentSheet has already split long invoices into `.a4-sheet`
 * pages, so every page — including the footer and the final totals — is
 * captured exactly as it prints.
 */
export async function sheetToPdf(
  input: HTMLElement | HTMLElement[],
  options: { pixelRatio?: number } = {}
): Promise<jsPDF> {
  const sheets = (Array.isArray(input) ? input : [input]).filter(Boolean);
  if (sheets.length === 0) throw new Error('Could not find the rendered invoice to export.');

  const host = sheets[0].closest('.a4-print-host') as HTMLElement | null;
  const previousStyle = host?.getAttribute('style') ?? null;

  if (host) {
    // The print host is kept off-screen for layout measurement; expose it for
    // the duration of the capture without ever flashing it over the app.
    host.style.display = 'block';
    host.style.position = 'fixed';
    host.style.left = '-10000px';
    host.style.top = '0';
    host.style.width = `${A4_SHEET_WIDTH_MM}mm`;
    host.style.zIndex = '-1';
    host.style.pointerEvents = 'none';
    host.style.background = '#fff';
  }

  try {
    await document.fonts?.ready?.catch(() => undefined);

    // One font embed pass for every page; the stylesheets are identical.
    const fontEmbedCSS = await withTimeout(getFontEmbedCSS(sheets[0]), 10_000, 'timeout').catch(() => '');
    const pdf = new jsPDF({ unit: 'mm', format: 'a4', compress: true });
    let outputPages = 0;

    for (const sheet of sheets) {
      await Promise.all(
        Array.from(sheet.querySelectorAll('img')).map(
          (img) =>
            new Promise<void>((resolve) => {
              if (img.complete) return resolve();
              img.addEventListener('load', () => resolve(), { once: true });
              img.addEventListener('error', () => resolve(), { once: true });
            })
        )
      );

      // Never pass width/height/windowWidth/windowHeight: html-to-image resizes
      // the clone to those values, which stretches the sheet when the numbers
      // differ from the element's real box.
      const rect = sheet.getBoundingClientRect();
      const cssWidth = rect.width || sheet.scrollWidth || 794;
      const cssHeight = rect.height || sheet.scrollHeight || 1123;

      // ~300 DPI at the A4 content width for a crisp page, then back off for
      // very long invoices so the canvas cannot exhaust memory.
      const targetWidthPx = (A4_SHEET_WIDTH_MM / 25.4) * 300;
      let pixelRatio = Math.min(3, Math.max(2, targetWidthPx / Math.max(cssWidth, 1)));
      pixelRatio = Math.min(pixelRatio, Math.sqrt(28_000_000 / Math.max(cssWidth * cssHeight, 1)));
      pixelRatio = Math.max(1.5, pixelRatio);
      if (options.pixelRatio) pixelRatio = Math.max(1, Math.min(4, options.pixelRatio));

      // html-to-image renders the real DOM in an SVG <foreignObject>; the
      // browser paints it with the same layout engine as the preview.
      const canvas = await withTimeout(
        toCanvas(sheet, {
          pixelRatio,
          backgroundColor: '#ffffff',
          fontEmbedCSS,
          cacheBust: true,
        }),
        45_000,
        'PDF capture timed out. Try again or use Print / PDF.'
      );

      const contentWidthMm = A4_SHEET_WIDTH_MM;
      const contentHeightMm = A4_PAGE_HEIGHT_MM - A4_PAGE_MARGIN_MM * 2;
      const mmPerPx = contentWidthMm / canvas.width;
      const naturalHeightMm = canvas.height * mmPerPx;

      // One rendered `.a4-sheet` is exactly one PDF page. If a sheet is a few
      // pixels taller than the content box, scale it down instead of slicing it.
      if (outputPages > 0) pdf.addPage();
      if (naturalHeightMm <= contentHeightMm + 0.5) {
        pdf.addImage(
          canvas.toDataURL('image/png'),
          'PNG',
          A4_PAGE_MARGIN_MM,
          A4_PAGE_MARGIN_MM,
          contentWidthMm,
          naturalHeightMm,
          undefined,
          'FAST'
        );
      } else {
        const scale = contentHeightMm / naturalHeightMm;
        const widthMm = contentWidthMm * scale;
        pdf.addImage(
          canvas.toDataURL('image/png'),
          'PNG',
          A4_PAGE_MARGIN_MM + (contentWidthMm - widthMm) / 2,
          A4_PAGE_MARGIN_MM,
          widthMm,
          contentHeightMm,
          undefined,
          'FAST'
        );
      }
      outputPages += 1;
    }

    return pdf;
  } finally {
    if (host) {
      if (previousStyle === null) host.removeAttribute('style');
      else host.setAttribute('style', previousStyle);
    }
  }
}

function isQuoteType(type: string): boolean {
  return ['quote', 'quotation', 'estimate', 'proforma', 'purchase_order'].includes(String(type));
}
