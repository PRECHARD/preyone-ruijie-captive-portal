/**
 * Server-side PDF for a Starlink customer invoice.
 *
 * The customer portal renders invoices with jsPDF in the browser, but payment
 * receipt emails must carry the document itself. This module mirrors that
 * layout using only the PDF base-14 fonts and one embedded JPEG, so the VPS
 * needs no headless browser or extra package.
 */

import fs from 'fs';
import path from 'path';

export interface StarlinkInvoicePdfInput {
  invoiceNumber: string;
  issuedAt: Date | string;
  paidAt?: Date | string | null;
  status: string;
  customerName: string;
  customerEmail: string;
  customerPhone?: string | null;
  description: string;
  kind: string;
  amount: number;
  currency: string;
  paymentMethod?: string | null;
  reference?: string | null;
  kitLabel?: string | null;
  planName?: string | null;
  notes?: string | null;
}

const KIND_LABELS: Record<string, string> = {
  wallet_topup: 'Wallet top-up',
  data_topup: 'Data top-up',
  kit_purchase: 'Starlink kit purchase',
  plan_change: 'Plan change',
  plan_renewal: 'Plan renewal',
  auto_topup: 'Automatic data top-up',
  service: 'Service payment',
};

function ascii(value: unknown): string {
  return String(value ?? '')
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201c\u201d]/g, '"')
    .replace(/[\u2013\u2014]/g, '-')
    .replace(/[^\x20-\x7E]/g, '?');
}

function esc(value: unknown): string {
  return ascii(value).replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)');
}

// Adobe core-14 Helvetica advance widths for ASCII 32..126.
const REGULAR_WIDTHS = [
  278, 278, 355, 556, 556, 889, 667, 191, 333, 333, 389, 584, 278, 333, 278, 278,
  556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 278, 278, 584, 584, 584, 556,
  1015, 667, 667, 722, 722, 667, 611, 778, 722, 278, 500, 667, 556, 833, 722, 778,
  667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 278, 278, 278, 469, 556,
  333, 556, 556, 500, 556, 556, 278, 556, 556, 222, 222, 500, 222, 833, 556, 556,
  556, 556, 333, 500, 278, 556, 500, 722, 500, 500, 500, 334, 260, 334, 584,
];

const BOLD_WIDTHS = [
  278, 333, 474, 556, 556, 889, 722, 238, 333, 333, 389, 584, 278, 333, 278, 278,
  556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 333, 333, 584, 584, 584, 611,
  975, 722, 722, 722, 722, 667, 611, 778, 722, 278, 556, 722, 611, 833, 722, 778,
  667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 333, 278, 333, 584, 556,
  333, 556, 611, 556, 611, 556, 333, 611, 611, 278, 278, 556, 278, 889, 611, 611,
  611, 611, 389, 556, 333, 611, 556, 778, 556, 556, 500, 389, 280, 389, 584,
];

function measure(value: unknown, size: number, font: 'F1' | 'F2'): number {
  const widths = font === 'F2' ? BOLD_WIDTHS : REGULAR_WIDTHS;
  let units = 0;
  for (const char of ascii(value)) {
    const index = char.charCodeAt(0) - 32;
    units += index >= 0 && index < widths.length ? widths[index] : 556;
  }
  return (units * size) / 1000;
}

function wrap(value: unknown, maxWidth: number, size: number, font: 'F1' | 'F2'): string[] {
  const words = ascii(value).trim().split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let line = '';

  for (const word of words) {
    const candidate = line ? `${line} ${word}` : word;
    if (measure(candidate, size, font) <= maxWidth) {
      line = candidate;
      continue;
    }
    if (line) lines.push(line);
    if (measure(word, size, font) <= maxWidth) {
      line = word;
      continue;
    }
    let chunk = '';
    for (const char of word) {
      if (chunk && measure(chunk + char, size, font) > maxWidth) {
        lines.push(chunk);
        chunk = '';
      }
      chunk += char;
    }
    line = chunk;
  }
  if (line) lines.push(line);
  return lines.length ? lines : [''];
}

function date(value: Date | string | null | undefined): string {
  if (!value) return '-';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return ascii(value);
  return ascii(d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }));
}

function money(amount: number, currency: string): string {
  return ascii(`${currency || 'USD'} ${Number(amount || 0).toFixed(2)}`);
}

function loadLogo(): Buffer | null {
  try {
    const file = path.join(__dirname, '..', '..', 'public', 'images', 'preyone-techy-voucher-invoice.jpg');
    return fs.existsSync(file) ? fs.readFileSync(file) : null;
  } catch {
    return null;
  }
}

export function buildStarlinkInvoicePdf(input: StarlinkInvoicePdfInput): Buffer {
  const commands: string[] = [];

  const NAVY = '0.0508 0.0588 0.0941';
  const INK = '0.0588 0.0902 0.1647';
  const MUTED = '0.3922 0.4549 0.5451';
  const CYAN = '0 0.7412 0.8235';
  const PURPLE = '0.6588 0.3333 0.9686';
  const LINE = '0.8863 0.9098 0.9412';
  const PANEL = '0.9451 0.9608 0.9765';

  const text = (
    x: number,
    y: number,
    size: number,
    font: 'F1' | 'F2',
    value: unknown,
    rgb = INK
  ) => commands.push(`BT ${rgb} rg /${font} ${size} Tf 1 0 0 1 ${x} ${y} Tm (${esc(value)}) Tj ET`);

  const rightText = (
    rightX: number,
    y: number,
    size: number,
    font: 'F1' | 'F2',
    value: unknown,
    rgb = INK
  ) => text(rightX - measure(value, size, font), y, size, font, value, rgb);

  const rect = (x: number, y: number, w: number, h: number, rgb: string) =>
    commands.push(`${rgb} rg ${x} ${y} ${w} ${h} re f`);

  const rule = (x1: number, y: number, x2: number, rgb = LINE, width = 0.7) =>
    commands.push(`${rgb} RG ${width} w ${x1} ${y} m ${x2} ${y} l S`);

  const lines = (
    entries: string[],
    x: number,
    startY: number,
    size: number,
    font: 'F1' | 'F2',
    rgb = INK,
    gap = 13
  ) => {
    entries.forEach((entry, index) => text(x, startY - index * gap, size, font, entry, rgb));
    return startY - entries.length * gap;
  };

  const width = 595;

  // ── Header ──────────────────────────────────────────────────────────
  rect(0, 0, width, 86, NAVY);
  rect(0, 86, width * 0.55, 3, CYAN);
  rect(width * 0.55, 86, width * 0.45, 3, PURPLE);

  const logo = loadLogo();
  let headerX = 40;
  if (logo) {
    const logoH = 46;
    const logoW = 82;
    commands.push(`q ${logoW} 0 0 ${logoH} 40 20 cm /Im1 Do Q`);
    headerX = 134;
  }

  text(headerX, 52, 19, 'F2', 'PREYONE ENTERPRISES', '1 1 1');
  text(headerX, 37, 8.5, 'F1', 'STARLINK CUSTOMER PORTAL  -  starlink.preyone.com', CYAN);
  text(headerX, 24, 8, 'F1', 'USD billing  -  Harare, Zimbabwe', '0.58 0.65 0.72');

  rightText(width - 40, 52, 15, 'F2', 'INVOICE', '1 1 1');
  rightText(width - 40, 38, 9, 'F1', input.invoiceNumber, '1 1 1');
  rightText(width - 40, 25, 8, 'F1', date(input.issuedAt), '0.58 0.65 0.72');

  // ── Billed-to / metadata ────────────────────────────────────────────
  let y = 120;

  text(40, y, 8.5, 'F2', 'BILLED TO', MUTED);
  let billY = lines(wrap(input.customerName, 280, 12, 'F2'), 40, y - 18, 12, 'F2', INK, 14);
  billY = lines(wrap(input.customerEmail, 280, 9, 'F1'), 40, billY - 4, 9, 'F1', MUTED, 12);
  if (input.customerPhone) {
    billY = lines(wrap(input.customerPhone, 280, 9, 'F1'), 40, billY - 2, 9, 'F1', MUTED, 12);
  }

  const metaX = 390;
  text(metaX, y, 8.5, 'F2', 'INVOICE DETAILS', MUTED);
  text(metaX, y - 18, 9, 'F1', 'Status', MUTED);
  rightText(width - 40, y - 18, 9.5, 'F2', input.status, input.status === 'PAID' ? CYAN : INK);
  text(metaX, y - 34, 9, 'F1', 'Issued', MUTED);
  rightText(width - 40, y - 34, 9, 'F1', date(input.issuedAt));
  text(metaX, y - 50, 9, 'F1', 'Paid', MUTED);
  rightText(width - 40, y - 50, 9, 'F1', input.paidAt ? date(input.paidAt) : 'On receipt');

  y = Math.min(billY, y - 60) - 16;

  // ── Line-item table ─────────────────────────────────────────────────
  rect(40, y - 24, width - 80, 24, PANEL);
  text(52, y - 15, 8.5, 'F2', 'DESCRIPTION', MUTED);
  text(430, y - 15, 8.5, 'F2', 'QTY', MUTED);
  rightText(width - 52, y - 15, 8.5, 'F2', 'AMOUNT', MUTED);
  y -= 24;

  const description = `${input.description || KIND_LABELS[input.kind] || 'Starlink payment'} (${KIND_LABELS[input.kind] || input.kind})`;
  const descLines = wrap(description, 330, 10, 'F1');
  const rowHeight = Math.max(28, 14 + descLines.length * 13);
  lines(descLines, 52, y - 17, 10, 'F1', INK, 13);
  text(430, y - 17, 10, 'F1', '1');
  rightText(width - 52, y - 17, 10, 'F1', money(input.amount, input.currency));
  y -= rowHeight;
  rule(40, y, width - 40);

  // ── Totals ──────────────────────────────────────────────────────────
  y -= 20;
  const totalsX = width - 220;
  text(totalsX, y, 9.5, 'F1', 'Subtotal', MUTED);
  rightText(width - 52, y, 9.5, 'F1', money(input.amount, input.currency));
  y -= 16;
  text(totalsX, y, 9.5, 'F1', 'Tax (0%)', MUTED);
  rightText(width - 52, y, 9.5, 'F1', money(0, input.currency));
  y -= 12;
  rule(totalsX, y, width - 40, '0.58 0.65 0.72');
  y -= 20;
  text(totalsX, y, 12, 'F2', 'TOTAL', INK);
  rightText(width - 52, y, 13, 'F2', money(input.amount, input.currency), CYAN);

  // ── Payment details ─────────────────────────────────────────────────
  y -= 34;
  rect(40, y - 54, width - 80, 62, PANEL);
  text(52, y - 6, 8.5, 'F2', 'PAYMENT DETAILS', MUTED);
  text(52, y - 23, 8.5, 'F1', 'Reference', MUTED);
  rightText(width - 52, y - 23, 8.5, 'F2', input.reference || '-');
  text(52, y - 40, 8.5, 'F1', 'Method', MUTED);
  rightText(width - 52, y - 40, 8.5, 'F1', input.paymentMethod || 'Preyone Payment');
  if (input.kitLabel) {
    y -= 74;
    text(52, y, 8.5, 'F1', 'Kit', MUTED);
    rightText(width - 52, y, 8.5, 'F2', input.kitLabel);
  }

  // PAID stamp, drawn before the footer text so it never covers a figure.
  if (input.status === 'PAID') {
    commands.push('q 0.9618 0.2758 -0.2758 0.9618 420 280 cm');
    commands.push('0.98 0.86 0.86 rg -105 -14 210 28 re f');
    commands.push('0.86 0.35 0.35 RG 1.1 w -105 -14 210 28 re S');
    text(0, -13, 30, 'F2', 'PAID', '0.72 0.14 0.14');
    commands.push('Q');
  }

  // ── Footer ──────────────────────────────────────────────────────────
  rule(40, 76, width - 40);
  text(40, 60, 8, 'F1', 'Preyone Enterprises (Pvt) Ltd  -  Harare, Zimbabwe  -  support@preyone.com  -  +263 771 327 202');
  text(40, 46, 7.5, 'F1', 'Computer-generated Starlink invoice and proof of payment.', MUTED);
  rightText(width - 40, 46, 7.5, 'F1', `Invoice ${input.invoiceNumber}`, MUTED);

  const stream = commands.join('\n');
  const xobjects = logo ? ' /XObject << /Im1 7 0 R >>' : '';
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /ProcSet [/PDF /Text /ImageC] /Resources << /Font << /F1 5 0 R /F2 6 0 R >>${xobjects} >> /Contents 4 0 R >>`,
    `<< /Length ${Buffer.byteLength(stream, 'latin1')} >>\nstream\n${stream}\nendstream`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>',
  ];
  if (logo) {
    objects.push(
      `<< /Type /XObject /Subtype /Image /Width 300 /Height 169 /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${logo.length} >>\nstream\n`
    );
  }

  const chunks: Buffer[] = [];
  const offsets: number[] = [];
  let length = 0;
  const append = (value: string | Buffer, recordOffset: boolean) => {
    const buf = typeof value === 'string' ? Buffer.from(value, 'latin1') : value;
    if (recordOffset) offsets.push(length);
    chunks.push(buf);
    length += buf.length;
  };

  append('%PDF-1.4\n', false);
  objects.forEach((body, index) => {
    if (index === 6 && logo) {
      append('7 0 obj\n', true);
      append(body, false);
      append(logo, false);
      append('\nendstream\nendobj\n', false);
      return;
    }
    append(`${index + 1} 0 obj\n${body}\nendobj\n`, true);
  });

  const xrefStart = length;
  append(`xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`, false);
  for (const offset of offsets) append(`${String(offset).padStart(10, '0')} 00000 n \n`, false);
  append(`trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefStart}\n%%EOF\n`, false);
  return Buffer.concat(chunks);
}
