/**
 * Server-side PDF for a Starlink customer invoice.
 *
 * The customer portal renders invoices with jsPDF in the browser, but payment
 * receipt emails must carry the document itself. This module reproduces that
 * A4 document using only the PDF base-14 fonts and the portal's own transparent
 * logo, so the VPS needs no headless browser or extra package.
 *
 * jsPDF coordinates start at the top-left, while a raw PDF content stream uses
 * a bottom-left origin. Every drawing helper below therefore performs the Y
 * flip, keeping the email attachment identical to the portal download.
 */

import fs from 'fs';
import path from 'path';
import zlib from 'zlib';

export interface StarlinkInvoicePdfInput {
  invoiceNumber: string;
  issuedAt: Date | string;
  dueAt?: Date | string | null;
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

// Mirrors KIND_LABEL in admin/src/starlink/InvoicesView.tsx.
const KIND_LABELS: Record<string, string> = {
  wallet_topup: 'Wallet Top-Up',
  data_topup: 'Data Top-Up',
  kit_purchase: 'Kit Purchase',
  plan_change: 'Package Change',
  plan_renewal: 'Package Renewal',
  auto_topup: 'Auto Top-Up',
  service: 'Service',
};

function kindLabel(kind: string): string {
  return KIND_LABELS[kind] || String(kind || '').replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
}

const PAGE_WIDTH = 595.28;
const PAGE_HEIGHT = 841.89;

/**
 * Map Unicode punctuation to its WinAnsi byte (the base-14 fonts are encoded
 * with /WinAnsiEncoding) and replace anything unrepresentable. This keeps the
 * portal's "·" separators and curly quotes intact instead of showing "?".
 */
function toWinAnsi(value: unknown): string {
  return String(value ?? '')
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201c\u201d]/g, '"')
    .replace(/[\u2013\u2014]/g, '-')
    .replace(/\u2026/g, '...')
    .replace(/[^\x20-\x7E\xA0-\xFF]/g, '?');
}

function esc(value: unknown): string {
  return toWinAnsi(value).replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)');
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
  for (const char of toWinAnsi(value)) {
    const index = char.charCodeAt(0) - 32;
    units += index >= 0 && index < widths.length ? widths[index] : 556;
  }
  return (units * size) / 1000;
}

function date(value: Date | string | null | undefined): string {
  if (!value) return '-';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return toWinAnsi(value);
  return toWinAnsi(d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }));
}

function money(amount: number, currency: string): string {
  const value = Number.isFinite(Number(amount)) ? Number(amount) : 0;
  const formatted = value.toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  const code = String(currency || 'USD').toUpperCase();
  return toWinAnsi(code === 'USD' || !code ? `$${formatted}` : `${code} ${formatted}`);
}

function rgb(r: number, g: number, b: number): string {
  return `${(r / 255).toFixed(4)} ${(g / 255).toFixed(4)} ${(b / 255).toFixed(4)}`;
}

const COLOR = {
  navy: rgb(13, 15, 24),
  cyanStrip: rgb(0, 189, 211),
  purple: rgb(168, 85, 247),
  cyanText: rgb(0, 229, 255),
  teal: rgb(0, 150, 173),
  ink: rgb(15, 23, 42),
  slate: rgb(100, 116, 139),
  tableHead: rgb(71, 85, 105),
  panel: rgb(241, 245, 249),
  line: rgb(226, 232, 240),
  strongLine: rgb(148, 163, 184),
  headerSub: rgb(148, 163, 184),
  white: rgb(255, 255, 255),
};

interface DecodedLogo {
  width: number;
  height: number;
  rgb: Buffer;
  alpha: Buffer;
}

let logoCache: DecodedLogo | null | undefined;

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

/**
 * Minimal PNG decoder for the portal's 8-bit RGBA invoice logo. It inflates
 * the IDAT stream and reverses the per-row filters, yielding raw RGB plus an
 * alpha plane that is embedded as a PDF soft mask. Results are cached because
 * decoding a 1000×1380 image on every receipt would be wasteful.
 */
function decodePng(buffer: Buffer): { width: number; height: number; rgb: Buffer; alpha: Buffer } | null {
  if (buffer.length < 33 || !buffer.subarray(0, 8).equals(PNG_SIGNATURE)) return null;

  let offset = 8;
  let width = 0;
  let height = 0;
  let bitDepth = 0;
  let colorType = 0;
  let interlace = 0;
  const idat: Buffer[] = [];

  while (offset + 12 <= buffer.length) {
    const length = buffer.readUInt32BE(offset);
    const type = buffer.toString('ascii', offset + 4, offset + 8);
    const data = buffer.subarray(offset + 8, offset + 8 + length);
    if (type === 'IHDR' && data.length >= 13) {
      width = data.readUInt32BE(0);
      height = data.readUInt32BE(4);
      bitDepth = data[8];
      colorType = data[9];
      interlace = data[12];
    } else if (type === 'IDAT') {
      idat.push(data);
    } else if (type === 'IEND') {
      break;
    }
    offset += 12 + length;
  }

  if (!width || !height || bitDepth !== 8 || interlace !== 0 || (colorType !== 6 && colorType !== 2)) {
    return null;
  }

  let raw: Buffer;
  try {
    raw = zlib.inflateSync(Buffer.concat(idat));
  } catch {
    return null;
  }

  const channels = colorType === 6 ? 4 : 3;
  const stride = width * channels;
  if (raw.length < height * (stride + 1)) return null;

  const pixels = Buffer.alloc(stride * height);
  let previous = Buffer.alloc(stride);

  for (let row = 0; row < height; row++) {
    const start = row * (stride + 1);
    const filter = raw[start];
    const line = raw.subarray(start + 1, start + 1 + stride);
    const current = pixels.subarray(row * stride, (row + 1) * stride);

    for (let i = 0; i < stride; i++) {
      const left = i >= channels ? current[i - channels] : 0;
      const up = previous[i];
      const upLeft = i >= channels ? previous[i - channels] : 0;
      let value = line[i];

      switch (filter) {
        case 0:
          break;
        case 1:
          value = (value + left) & 0xff;
          break;
        case 2:
          value = (value + up) & 0xff;
          break;
        case 3:
          value = (value + ((left + up) >> 1)) & 0xff;
          break;
        case 4: {
          const p = left + up - upLeft;
          const pa = Math.abs(p - left);
          const pb = Math.abs(p - up);
          const pc = Math.abs(p - upLeft);
          value = (value + (pa <= pb && pa <= pc ? left : pb <= pc ? up : upLeft)) & 0xff;
          break;
        }
        default:
          return null;
      }
      current[i] = value;
    }

    previous = current;
  }

  const rgbOut = Buffer.alloc(width * height * 3);
  const alphaOut = colorType === 6 ? Buffer.alloc(width * height) : null;

  for (let pixel = 0; pixel < width * height; pixel++) {
    const source = pixel * channels;
    rgbOut[pixel * 3] = pixels[source];
    rgbOut[pixel * 3 + 1] = pixels[source + 1];
    rgbOut[pixel * 3 + 2] = pixels[source + 2];
    if (alphaOut) alphaOut[pixel] = pixels[source + 3];
  }

  return {
    width,
    height,
    rgb: rgbOut,
    alpha: alphaOut || Buffer.alloc(width * height, 0xff),
  };
}

function loadLogo(): DecodedLogo | null {
  if (logoCache !== undefined) return logoCache;
  try {
    // Same asset the portal's jsPDF invoice uses.
    const candidates = [
      path.join(__dirname, '..', '..', 'public', 'images', 'Invoicelogo-trim.png'),
      path.join(process.cwd(), 'admin', 'public', 'images', 'Invoicelogo-trim.png'),
      path.join(__dirname, '..', '..', 'admin', 'public', 'images', 'Invoicelogo-trim.png'),
    ];
    for (const file of candidates) {
      if (!fs.existsSync(file)) continue;
      const decoded = decodePng(fs.readFileSync(file));
      if (decoded) {
        logoCache = decoded;
        return decoded;
      }
    }
  } catch {
    // A missing or malformed logo simply leaves the text-only header.
  }
  logoCache = null;
  return null;
}

export function buildStarlinkInvoicePdf(input: StarlinkInvoicePdfInput): Buffer {
  const commands: string[] = [];

  // Drawing helpers work in jsPDF's top-left space and flip Y into PDF space.
  const flip = (y: number) => PAGE_HEIGHT - y;

  const text = (
    x: number,
    y: number,
    size: number,
    font: 'F1' | 'F2',
    value: unknown,
    color = COLOR.ink
  ) => commands.push(`BT ${color} rg /${font} ${size} Tf 1 0 0 1 ${x} ${flip(y)} Tm (${esc(value)}) Tj ET`);

  const rightText = (
    rightX: number,
    y: number,
    size: number,
    font: 'F1' | 'F2',
    value: unknown,
    color = COLOR.ink
  ) => text(rightX - measure(value, size, font), y, size, font, value, color);

  // rect(x, y, w, h) uses the top-left corner and extends downwards, exactly
  // like jsPDF's doc.rect.
  const rect = (x: number, y: number, w: number, h: number, color: string) =>
    commands.push(`${color} rg ${x} ${flip(y + h)} ${w} ${h} re f`);

  const rule = (x1: number, y: number, x2: number, color = COLOR.line, width = 0.7) =>
    commands.push(`${color} RG ${width} w ${x1} ${flip(y)} m ${x2} ${flip(y)} l S`);

  const width = PAGE_WIDTH;
  const height = PAGE_HEIGHT;

  // ── Header (mirrors pdfHeader in InvoicesView.tsx) ───────────────────
  rect(0, 0, width, 86, COLOR.navy);
  rect(0, 86, width, 3, COLOR.cyanStrip);
  rect(width * 0.55, 86, width * 0.45, 3, COLOR.purple);

  const logo = loadLogo();
  let headerX = 40;
  if (logo) {
    const logoH = 52;
    const logoW = (logoH * logo.width) / logo.height;
    commands.push(`q ${logoW} 0 0 ${logoH} 40 ${flip(17 + logoH)} cm /Im1 Do Q`);
    headerX = 40 + logoW + 14;
  }

  text(headerX, 40, 21, 'F2', 'PREYONE ENTERPRISES', COLOR.white);
  text(headerX, 56, 9, 'F1', 'STARLINK CUSTOMER PORTAL  \u00b7  starlink.preyone.com', COLOR.cyanText);
  text(headerX, 70, 9, 'F1', 'USD billing \u00b7 Preyone Payment payment gateway', COLOR.headerSub);

  rightText(width - 40, 40, 14, 'F2', 'INVOICE', COLOR.white);
  rightText(width - 40, 56, 9, 'F1', input.invoiceNumber, COLOR.headerSub);
  rightText(width - 40, 70, 9, 'F1', date(input.issuedAt), COLOR.headerSub);

  // ── Billed-to / metadata ────────────────────────────────────────────
  let y = 118;

  text(40, y + 6, 10, 'F1', 'Billed to', COLOR.ink);
  text(40, y + 24, 12, 'F2', input.customerName, COLOR.ink);
  text(40, y + 38, 9, 'F1', input.customerEmail, COLOR.slate);
  if (input.customerPhone) {
    text(40, y + 50, 9, 'F1', input.customerPhone, COLOR.slate);
  }

  const labelX = width - 190;
  const valueX = width - 140;
  text(labelX, y + 6, 10, 'F2', 'Status', COLOR.ink);
  text(labelX, y + 30, 10, 'F2', 'Issued', COLOR.ink);
  text(labelX, y + 54, 10, 'F2', 'Due', COLOR.ink);
  text(valueX, y + 6, 10, 'F1', input.status, COLOR.ink);
  text(valueX, y + 30, 10, 'F1', date(input.issuedAt), COLOR.ink);
  text(valueX, y + 54, 10, 'F1', input.dueAt ? date(input.dueAt) : 'On receipt', COLOR.ink);

  // ── Line-item table ─────────────────────────────────────────────────
  y += 78;
  rect(40, y, width - 80, 24, COLOR.panel);
  text(52, y + 16, 9, 'F2', 'DESCRIPTION', COLOR.tableHead);
  text(width - 210, y + 16, 9, 'F2', 'QTY', COLOR.tableHead);
  rightText(width - 52, y + 16, 9, 'F2', 'AMOUNT', COLOR.tableHead);

  y += 24;
  const description = `${input.description || kindLabel(input.kind)} (${kindLabel(input.kind)})`;
  text(52, y + 18, 10, 'F1', description, COLOR.ink);
  text(width - 210, y + 18, 10, 'F1', '1', COLOR.ink);
  rightText(width - 52, y + 18, 10, 'F1', money(input.amount, input.currency), COLOR.ink);
  rule(40, y + 30, width - 40);

  // ── Totals ──────────────────────────────────────────────────────────
  y += 54;
  const totalsX = width - 200;
  text(totalsX, y, 10, 'F1', 'Subtotal', COLOR.slate);
  rightText(width - 52, y, 10, 'F1', money(input.amount, input.currency), COLOR.slate);
  text(totalsX, y + 18, 10, 'F1', 'Tax (0%)', COLOR.slate);
  rightText(width - 52, y + 18, 10, 'F1', money(0, input.currency), COLOR.slate);
  rule(totalsX, y + 28, width - 40, COLOR.strongLine);
  text(totalsX, y + 48, 13, 'F2', 'TOTAL', COLOR.ink);
  rightText(width - 52, y + 48, 13, 'F2', money(input.amount, input.currency), COLOR.teal);

  // ── Payment details ─────────────────────────────────────────────────
  y += 76;
  if (input.reference) {
    text(40, y, 9, 'F1', `Preyone Payment reference: ${input.reference}`, COLOR.slate);
    y += 14;
  }
  if (input.paidAt) {
    text(40, y, 9, 'F1', `Paid on ${date(input.paidAt)}`, COLOR.slate);
    y += 14;
  }
  text(40, y, 9, 'F1', 'Settled through Preyone Payment (EcoCash \u00b7 InnBucks \u00b7 Omari) in USD.', COLOR.slate);

  // ── Footer (mirrors pdfFooter in InvoicesView.tsx) ──────────────────
  rule(40, height - 46, width - 40);
  text(40, height - 32, 8, 'F1', `Invoice ${input.invoiceNumber} \u00b7 Preyone Enterprises (Pvt) Ltd \u00b7 Generated by Starlink Portal`, COLOR.slate);
  rightText(width - 40, height - 32, 8, 'F1', `Generated ${new Date().toLocaleString('en-GB')}`, COLOR.slate);

  // ── Assemble the PDF ────────────────────────────────────────────────
  const stream = Buffer.from(commands.join('\n'), 'latin1');
  const objects: Array<string | Buffer> = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '',
    Buffer.concat([
      Buffer.from(
        `<< /Length ${stream.length} >>\nstream\n`,
        'latin1'
      ),
      stream,
      Buffer.from('\nendstream', 'latin1'),
    ]),
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>',
  ];

  if (logo) {
    const rgbData = zlib.deflateSync(logo.rgb);
    const alphaData = zlib.deflateSync(logo.alpha);
    objects[2] =
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${PAGE_WIDTH.toFixed(2)} ${PAGE_HEIGHT.toFixed(2)}] ` +
      '/ProcSet [/PDF /Text /ImageC] /Resources << /Font << /F1 5 0 R /F2 6 0 R >> ' +
      '/XObject << /Im1 7 0 R >> >> /Contents 4 0 R >>';
    objects.push(
      Buffer.concat([
        Buffer.from(
          `<< /Type /XObject /Subtype /Image /Width ${logo.width} /Height ${logo.height} ` +
            `/ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /FlateDecode ` +
            `/SMask 8 0 R /Length ${rgbData.length} >>\nstream\n`,
          'latin1'
        ),
        rgbData,
        Buffer.from('\nendstream', 'latin1'),
      ])
    );
    objects.push(
      Buffer.concat([
        Buffer.from(
          `<< /Type /XObject /Subtype /Image /Width ${logo.width} /Height ${logo.height} ` +
            `/ColorSpace /DeviceGray /BitsPerComponent 8 /Filter /FlateDecode ` +
            `/Length ${alphaData.length} >>\nstream\n`,
          'latin1'
        ),
        alphaData,
        Buffer.from('\nendstream', 'latin1'),
      ])
    );
  } else {
    objects[2] =
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${PAGE_WIDTH.toFixed(2)} ${PAGE_HEIGHT.toFixed(2)}] ` +
      '/ProcSet [/PDF /Text] /Resources << /Font << /F1 5 0 R /F2 6 0 R >> >> /Contents 4 0 R >>';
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
    append(`${index + 1} 0 obj\n`, true);
    append(body, false);
    append('\nendobj\n', false);
  });

  const xrefStart = length;
  append(`xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`, false);
  for (const offset of offsets) append(`${String(offset).padStart(10, '0')} 00000 n \n`, false);
  append(`trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefStart}\n%%EOF\n`, false);

  return Buffer.concat(chunks);
}
