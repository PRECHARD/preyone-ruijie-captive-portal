import { Router, type Request, type Response } from 'express';
import rateLimit from 'express-rate-limit';
import { pool } from '../db/pool';
import {
  documentVerifyUrl,
  normalizeDocumentVerifyCode,
} from '../utils/documentVerifyCode';
import {
  buildVoucherVerifyUrl,
  verifyVoucherLinkSignature,
  voucherSecurityStatus,
  type VoucherSecurityStatus,
} from '../services/voucherSecurity';

export const publicVerifyRouter = Router();

const verifyLimiter = rateLimit({
  windowMs: 60_000,
  max: 60,
  standardHeaders: true,
  legacyHeaders: false,
  message: { valid: false, error: 'Too many verification requests. Try again in a minute.' },
});

interface VerifyItemRecord {
  description: string | null;
  qty: string | number | null;
  price: string | number | null;
  line_total: string | number | null;
  serial_number: string | null;
  trade_in_figure: string | number | null;
}

interface VerifyPaymentRecord {
  amount: string | number | null;
  method: string | null;
  reference: string | null;
  paid_at: string | null;
}

interface VerifyRecord {
  id: string;
  doc_number: string;
  doc_type: string;
  channel: string | null;
  status: string;
  issue_date: string;
  due_date: string | null;
  subtotal: string | number;
  discount_pct: string | number;
  tax_pct: string | number;
  total: string | number;
  amount_paid: string | number;
  currency: string | null;
  notes: string | null;
  created_at: string;
  doc_meta: unknown;
  verify_code: string;
  company_name: string | null;
  company_tagline: string | null;
  company_address: string | null;
  company_email: string | null;
  company_logo_url: string | null;
  company_logo_path: string | null;
  company_terms: string | null;
  company_branding: unknown;
  company_invoice_settings: unknown;
  website: string | null;
  support_phone: string | null;
  customer_name: string | null;
  customer_phone: string | null;
  customer_email: string | null;
  customer_address: string | null;
  items?: VerifyItemRecord[];
  payments?: VerifyPaymentRecord[];
}

async function lookup(code: string): Promise<VerifyRecord | null> {
  const { rows } = await pool.query<VerifyRecord>(
    `SELECT d.id, d.doc_number, d.doc_type, d.channel, d.status,
            to_char(d.issue_date, 'YYYY-MM-DD') AS issue_date,
            to_char(d.due_date, 'YYYY-MM-DD') AS due_date,
            d.subtotal, d.discount_pct, d.tax_pct, d.total, d.amount_paid, d.currency,
            d.notes, d.created_at, d.doc_meta, d.verify_code,
            co.name AS company_name, co.tagline AS company_tagline,
            co.address AS company_address, co.email AS company_email,
            co.logo_url AS company_logo_url, co.logo_path AS company_logo_path,
            co.terms_text AS company_terms, co.branding_json AS company_branding,
            co.invoice_settings AS company_invoice_settings,
            co.website, co.support_phone,
            cu.name AS customer_name, cu.phone AS customer_phone,
            cu.email AS customer_email, cu.address AS customer_address
       FROM pos_documents d
       LEFT JOIN companies co ON co.id = d.company_id
       LEFT JOIN pos_customers cu ON cu.id = d.customer_id
      WHERE d.verify_code = $1
      LIMIT 1`,
    [code]
  );
  const record = rows[0];
  if (!record) return null;
  const [items, payments] = await Promise.all([
    pool.query<VerifyItemRecord>(
      `SELECT description, qty, price, line_total, serial_number, trade_in_figure
         FROM pos_document_items
        WHERE document_id = $1
        ORDER BY position ASC NULLS LAST, id ASC`,
      [record.id]
    ),
    pool.query<VerifyPaymentRecord>(
      `SELECT amount, method, reference, paid_at
         FROM pos_document_payments
        WHERE document_id = $1
        ORDER BY paid_at ASC NULLS LAST, id ASC`,
      [record.id]
    ),
  ]);
  record.items = items.rows;
  record.payments = payments.rows;
  return record;
}

function dateOnly(value: unknown): string {
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  const raw = String(value ?? '');
  return /^\d{4}-\d{2}-\d{2}/.test(raw) ? raw.slice(0, 10) : raw;
}

function jsonRecord(value: unknown): Record<string, unknown> {
  if (!value) return {};
  if (typeof value === 'string') {
    try {
      const parsed = JSON.parse(value);
      return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : {};
    } catch {
      return {};
    }
  }
  return typeof value === 'object' ? (value as Record<string, unknown>) : {};
}

function num(value: unknown): number {
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
}

function round2(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

function fmtPct(value: number): string {
  return Number.isInteger(value) ? String(value) : String(Math.round(value * 100) / 100);
}

function fmtQty(value: number): string {
  if (!Number.isFinite(value)) return '0';
  return Number.isInteger(value) ? String(value) : String(Math.round(value * 1000) / 1000);
}

function fmtMoney(value: number, currency: string): string {
  const cur = (currency || 'USD').toUpperCase();
  try {
    return new Intl.NumberFormat('en-US', {
      style: 'currency',
      currency: cur,
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    }).format(value);
  } catch {
    return `${cur} ${value.toFixed(2)}`;
  }
}

function fmtDay(value: unknown): string {
  if (!value) return '—';
  const raw = value instanceof Date ? value.toISOString() : String(value);
  const dayOnly = /^\d{4}-\d{2}-\d{2}$/.test(raw);
  const d = new Date(dayOnly ? `${raw}T00:00:00Z` : raw);
  if (Number.isNaN(d.getTime())) return raw;
  return d.toLocaleDateString('en-GB', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    timeZone: dayOnly ? 'UTC' : 'Africa/Harare',
  });
}

function fmtDateTime(value: Date): string {
  try {
    const date = value.toLocaleDateString('en-GB', {
      day: '2-digit', month: 'short', year: 'numeric', timeZone: 'Africa/Harare',
    });
    const time = value.toLocaleTimeString('en-GB', {
      hour: '2-digit', minute: '2-digit', hour12: false, timeZone: 'Africa/Harare',
    });
    return `${date}, ${time} CAT`;
  } catch {
    return value.toISOString();
  }
}

function titleCase(value: string): string {
  return String(value || '')
    .replace(/[_-]+/g, ' ')
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

function docTypeLabel(docType: string): string {
  const labels: Record<string, string> = {
    invoice: 'Invoice',
    tax_invoice: 'Tax invoice',
    quote: 'Quotation',
    quotation: 'Quotation',
    receipt: 'Receipt',
    estimate: 'Estimate',
    sale: 'Sale',
    proforma: 'Proforma invoice',
    credit_note: 'Credit note',
    delivery_note: 'Delivery note',
  };
  const key = String(docType || '').toLowerCase();
  return labels[key] || titleCase(key || 'Document');
}

type StatusTone = 'ok' | 'warn' | 'bad' | 'info';

function statusInfo(status: string): { label: string; tone: StatusTone } {
  switch (String(status || '').toLowerCase()) {
    case 'paid':
    case 'active':
      return { label: 'Paid', tone: 'ok' };
    case 'partial':
      return { label: 'Partially paid', tone: 'warn' };
    case 'unpaid':
      return { label: 'Unpaid', tone: 'warn' };
    case 'void':
      return { label: 'Voided', tone: 'bad' };
    case 'draft':
      return { label: 'Draft', tone: 'info' };
    default:
      return { label: titleCase(status || 'Unknown'), tone: 'info' };
  }
}

function documentFacts(record: VerifyRecord) {
  const meta = jsonRecord(record.doc_meta);
  const settings = jsonRecord(record.company_invoice_settings);
  const branding = { ...jsonRecord(record.company_branding), ...jsonRecord(settings.branding) };
  const subtotal = round2(num(record.subtotal));
  const discountPct = num(record.discount_pct);
  const taxPct = num(record.tax_pct);
  const total = round2(num(record.total));
  const amountPaid = round2(num(record.amount_paid));
  const discountAmount = round2(subtotal * discountPct / 100);
  const taxInclusive = settings.taxInclusive === true;
  const metaTaxRaw = meta.taxAmount;
  const metaTax = metaTaxRaw === null || metaTaxRaw === undefined || metaTaxRaw === ''
    ? NaN
    : Number(metaTaxRaw);
  const taxAmount = Number.isFinite(metaTax)
    ? round2(metaTax)
    : taxInclusive
      ? round2(total * taxPct / (100 + taxPct))
      : round2(Math.max(0, subtotal - discountAmount) * taxPct / 100);
  const balance = Math.max(0, round2(total - amountPaid));
  const discountName = String(meta.discountName ?? '').trim();
  const taxLabel = String(settings.taxLabel ?? '').trim() || 'VAT';
  const taxId = String(branding.taxId ?? '').trim();
  const registrationNumber = String(branding.registrationNumber ?? '').trim();
  const reference = String(meta.reference ?? '').trim() || String(meta.poNumber ?? '').trim();
  return {
    meta,
    subtotal,
    discountPct,
    taxPct,
    total,
    amountPaid,
    discountAmount,
    taxAmount,
    balance,
    discountName,
    taxLabel,
    taxInclusive,
    taxId,
    registrationNumber,
    reference,
  };
}

function splitLines(value: unknown): string[] {
  return String(value || '')
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
}

function companyLogoUrl(record: VerifyRecord): string | null {
  const explicit = String(record.company_logo_url || '').trim();
  let url = explicit;
  if (!url) {
    const pathValue = String(record.company_logo_path || '').trim();
    if (pathValue) url = pathValue.startsWith('/') || /^https?:\/\//i.test(pathValue) ? pathValue : `/images/${pathValue}`;
  }
  if (!url) return null;
  // Only same-origin paths or https URLs are allowed in an <img src>.
  if (!/^(\/(?!\/)|https:\/\/)/i.test(url)) return null;
  return url;
}

function payload(code: string, record: VerifyRecord | null) {
  if (!record) {
    return {
      valid: false,
      code,
      reason: 'NOT_FOUND',
      message: 'No Preyone document matches this identifier.',
    };
  }
  const facts = documentFacts(record);
  const status = statusInfo(record.status);
  return {
    valid: record.status !== 'void',
    code: record.verify_code,
    reason: record.status === 'void' ? 'VOIDED' : null,
    document: {
      number: record.doc_number,
      type: record.doc_type,
      typeLabel: docTypeLabel(record.doc_type),
      issueDate: dateOnly(record.issue_date),
      dueDate: record.due_date ? dateOnly(record.due_date) : null,
      status: record.status,
      statusLabel: status.label,
      total: facts.total,
      currency: record.currency || 'USD',
      issuedAt: record.created_at,
      company: record.company_name || 'Preyone Enterprises',
      subtotal: facts.subtotal,
      discountPct: facts.discountPct,
      discountName: facts.discountName || null,
      discountAmount: facts.discountAmount,
      taxPct: facts.taxPct,
      taxAmount: facts.taxAmount,
      taxLabel: facts.taxLabel,
      taxInclusive: facts.taxInclusive,
      amountPaid: facts.amountPaid,
      balanceDue: facts.balance,
      customer: record.customer_name || null,
      items: (record.items || []).map((item) => ({
        description: item.description || '',
        qty: num(item.qty),
        unitPrice: num(item.price),
        lineTotal: num(item.line_total),
        serialNumber: item.serial_number || null,
        tradeIn: num(item.trade_in_figure),
      })),
      payments: (record.payments || []).map((payment) => ({
        amount: num(payment.amount),
        method: payment.method || null,
        reference: payment.reference || null,
        paidAt: payment.paid_at || null,
      })),
    },
    verifyUrl: documentVerifyUrl(record.verify_code),
    checkedAt: new Date().toISOString(),
  };
}

publicVerifyRouter.get('/document/:code', verifyLimiter, async (req: Request, res: Response) => {
  res.setHeader('Cache-Control', 'no-store');
  const code = normalizeDocumentVerifyCode(req.params.code);
  if (!code) {
    res.status(422).json({
      valid: false,
      reason: 'INVALID_FORMAT',
      message: 'That is not a valid Preyone document identifier.',
    });
    return;
  }
  try {
    const record = await lookup(code);
    if (!record) {
      res.status(404).json(payload(code, null));
      return;
    }
    res.json(payload(code, record));
  } catch (err) {
    console.error('Document verification failed:', err);
    res.status(503).json({ valid: false, reason: 'UNAVAILABLE', message: 'Verification is temporarily unavailable.' });
  }
});

function esc(value: unknown): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function pageShell(inner: string, title = 'Verify a Preyone document'): string {
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="theme-color" content="#14002e">
<meta name="robots" content="noindex,nofollow">
<title>${esc(title)}</title>
<link rel="icon" href="https://invoice.preyone.com/favicon.svg" type="image/svg+xml">
<style>
  @font-face { font-family: 'Poppins'; font-style: normal; font-weight: 400; font-display: swap; src: url('/fonts/Poppins-Regular.woff2') format('woff2'); }
  @font-face { font-family: 'Poppins'; font-style: normal; font-weight: 500; font-display: swap; src: url('/fonts/Poppins-Medium.woff2') format('woff2'); }
  @font-face { font-family: 'Poppins'; font-style: normal; font-weight: 600; font-display: swap; src: url('/fonts/Poppins-SemiBold.woff2') format('woff2'); }
  @font-face { font-family: 'Poppins'; font-style: normal; font-weight: 700; font-display: swap; src: url('/fonts/Poppins-Bold.woff2') format('woff2'); }
  :root {
    color-scheme: dark;
    --grad: linear-gradient(100deg,#14002e 0%,#170133 7%,#200644 17%,#300e5f 28%,#36116a 32%,#4a1064 43%,#640e5d 61%,#740e58 77%,#7a0e57 90%);
    --ink: #241b3a; --muted: #6d6786; --accent: #36116a; --plum: #7a0e57;
    --rule: #e8e2f2; --soft: #f7f4fc;
    --ok: #067647; --ok-bg: #ecfdf3; --ok-bd: #abefc6;
    --warn: #b54708; --warn-bg: #fffaeb; --warn-bd: #fedf89;
    --bad: #b42318; --bad-bg: #fef3f2; --bad-bd: #fecdca;
    --info: #36116a; --info-bg: #f4f0ff; --info-bd: #d9cdf5;
  }
  * { box-sizing: border-box; }
  html, body { margin: 0; padding: 0; }
  body {
    min-height: 100vh; padding: 28px 16px 40px;
    font-family: 'Poppins', 'Segoe UI', system-ui, -apple-system, sans-serif;
    color: var(--ink);
    background:
      radial-gradient(900px 520px at 8% -8%, rgba(124,58,237,.38), transparent 64%),
      radial-gradient(820px 480px at 104% 6%, rgba(180,20,127,.34), transparent 62%),
      radial-gradient(760px 460px at 50% 112%, rgba(54,17,106,.55), transparent 70%),
      #0c0618;
    display: flex; justify-content: center; align-items: flex-start;
    -webkit-font-smoothing: antialiased;
  }
  .card {
    width: min(780px, 100%); background: #fff; border-radius: 24px; overflow: hidden;
    box-shadow: 0 34px 90px rgba(0,0,0,.55), 0 0 0 1px rgba(255,255,255,.08);
  }
  .hero { position: relative; padding: 28px 32px 30px; color: #fff; background-image: var(--grad); background-size: 100% 100%; overflow: hidden; }
  .hero::after { content: ''; position: absolute; right: -70px; bottom: -110px; width: 280px; height: 280px; border-radius: 50%; background: radial-gradient(circle, rgba(255,255,255,.16), transparent 70%); pointer-events: none; }
  .hero-top { display: flex; align-items: center; justify-content: space-between; gap: 14px; margin-bottom: 24px; position: relative; z-index: 1; flex-wrap: wrap; }
  .brand { display: flex; align-items: center; gap: 12px; min-width: 0; }
  .brand-logo { height: 38px; width: auto; max-width: 150px; object-fit: contain; background: #fff; border-radius: 10px; padding: 6px 9px; box-shadow: 0 6px 18px rgba(0,0,0,.22); }
  .brand-name { font-size: 12px; font-weight: 600; letter-spacing: .2em; text-transform: uppercase; color: rgba(255,255,255,.88); }
  .pill { display: inline-flex; align-items: center; gap: 7px; padding: 7px 13px; border-radius: 999px; font-size: 11px; font-weight: 600; letter-spacing: .09em; text-transform: uppercase; white-space: nowrap; border: 1px solid transparent; }
  .pill::before { content: ''; width: 7px; height: 7px; border-radius: 50%; background: currentColor; }
  .pill.ok { color: #8af7c7; background: rgba(16,185,129,.16); border-color: rgba(52,211,153,.45); }
  .pill.warn { color: #ffe1a8; background: rgba(245,197,66,.14); border-color: rgba(245,197,66,.45); }
  .pill.bad { color: #ffb3c0; background: rgba(244,63,94,.18); border-color: rgba(244,63,94,.5); }
  .pill.info { color: #efe6ff; background: rgba(255,255,255,.12); border-color: rgba(255,255,255,.35); }
  .eyebrow { margin: 0 0 8px; font-size: 11px; font-weight: 600; letter-spacing: .24em; text-transform: uppercase; color: rgba(255,255,255,.72); position: relative; z-index: 1; }
  h1 { margin: 0; font-size: clamp(26px, 4.6vw, 34px); line-height: 1.1; font-weight: 600; letter-spacing: -.01em; position: relative; z-index: 1; }
  .sub { margin: 10px 0 0; font-size: 13px; line-height: 1.55; color: rgba(255,255,255,.82); max-width: 58ch; position: relative; z-index: 1; }
  .body { padding: 28px 32px 30px; }
  .summary { display: grid; grid-template-columns: 1fr auto; gap: 18px; align-items: end; padding-bottom: 22px; border-bottom: 1px solid var(--rule); }
  .kicker { font-size: 10px; font-weight: 600; letter-spacing: .18em; text-transform: uppercase; color: var(--muted); margin-bottom: 6px; }
  .doc-no { font-size: clamp(22px, 3.2vw, 28px); font-weight: 700; letter-spacing: -.01em; color: var(--ink); line-height: 1.1; word-break: break-word; }
  .doc-type { display: inline-block; margin-top: 9px; padding: 4px 11px; border-radius: 999px; font-size: 11px; font-weight: 600; letter-spacing: .08em; text-transform: uppercase; color: #fff; background-image: var(--grad); }
  .summary .total { text-align: right; }
  .summary .amount { font-size: clamp(24px, 3.6vw, 32px); font-weight: 700; color: var(--accent); line-height: 1.1; font-variant-numeric: tabular-nums; white-space: nowrap; }
  .summary .note { margin-top: 5px; font-size: 11px; color: var(--muted); }
  .panels { display: grid; grid-template-columns: 1fr 1fr; gap: 14px; margin-top: 22px; }
  .panel { padding: 16px; border-radius: 14px; border: 1px solid var(--rule); background: #fff; min-width: 0; }
  .panel h2 { margin: 0 0 8px; font-size: 10px; font-weight: 600; letter-spacing: .18em; text-transform: uppercase; color: var(--muted); }
  .panel .logo { height: 30px; width: auto; max-width: 140px; object-fit: contain; margin-bottom: 8px; display: block; }
  .panel .name { font-size: 15px; font-weight: 600; color: var(--ink); margin: 0 0 4px; word-break: break-word; }
  .panel .line { font-size: 12.5px; line-height: 1.55; color: var(--muted); word-break: break-word; }
  .meta { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 10px; margin-top: 14px; }
  .meta .cell { padding: 12px 14px; border-radius: 12px; background: var(--soft); border: 1px solid var(--rule); min-width: 0; }
  .meta .cell span.lbl { display: block; font-size: 10px; font-weight: 600; letter-spacing: .14em; text-transform: uppercase; color: var(--muted); margin-bottom: 4px; }
  .meta .cell strong { display: block; font-size: 13px; font-weight: 600; color: var(--ink); word-break: break-word; }
  .tag { display: inline-flex; align-items: center; gap: 6px; padding: 3px 9px; border-radius: 999px; font-size: 10.5px; font-weight: 600; letter-spacing: .06em; text-transform: uppercase; border: 1px solid transparent; white-space: nowrap; }
  .tag::before { content: ''; width: 6px; height: 6px; border-radius: 50%; background: currentColor; }
  .tag.ok { color: var(--ok); background: var(--ok-bg); border-color: var(--ok-bd); }
  .tag.warn { color: var(--warn); background: var(--warn-bg); border-color: var(--warn-bd); }
  .tag.bad { color: var(--bad); background: var(--bad-bg); border-color: var(--bad-bd); }
  .tag.info { color: var(--info); background: var(--info-bg); border-color: var(--info-bd); }
  .section { margin-top: 26px; }
  .section h2 { margin: 0 0 10px; font-size: 11px; font-weight: 600; letter-spacing: .18em; text-transform: uppercase; color: var(--muted); }
  .items-wrap { overflow-x: auto; border: 1px solid var(--rule); border-radius: 14px; }
  .items { width: 100%; border-collapse: collapse; min-width: 420px; }
  .items thead th { padding: 10px 14px; text-align: left; font-size: 10.5px; font-weight: 600; letter-spacing: .1em; text-transform: uppercase; color: #fff; background-image: var(--grad); white-space: nowrap; }
  .items thead th.num, .items tbody td.num { text-align: right; font-variant-numeric: tabular-nums; }
  .items tbody td { padding: 11px 14px; font-size: 13px; border-top: 1px solid var(--rule); vertical-align: top; color: var(--ink); }
  .items tbody tr:first-child td { border-top: 0; }
  .items tbody tr:nth-child(even) td { background: #fbf9fe; }
  .items .item-name { font-weight: 600; color: var(--ink); }
  .items .item-sub { margin-top: 2px; font-size: 11.5px; color: var(--muted); }
  .items .qty { white-space: nowrap; }
  .items .empty { padding: 16px 14px; color: var(--muted); font-size: 13px; text-align: center; }
  .totals { margin: 18px 0 0 auto; width: min(360px, 100%); border: 1px solid var(--rule); border-radius: 14px; overflow: hidden; }
  .totals .row { display: flex; justify-content: space-between; gap: 16px; padding: 9px 14px; font-size: 13px; color: var(--ink); border-top: 1px solid var(--rule); }
  .totals .row:first-child { border-top: 0; }
  .totals .row .lbl { color: var(--muted); min-width: 0; }
  .totals .row .lbl small { display: block; font-size: 11px; color: var(--muted); opacity: .9; }
  .totals .row .val { font-weight: 600; font-variant-numeric: tabular-nums; white-space: nowrap; }
  .totals .row.discount .val { color: var(--bad); }
  .totals .row.grand { padding: 12px 14px; color: #fff; background-image: var(--grad); border-top: 0; }
  .totals .row.grand .lbl { color: rgba(255,255,255,.84); font-weight: 600; }
  .totals .row.grand .val { color: #fff; font-size: 17px; font-weight: 700; }
  .totals .row.balance .lbl { font-weight: 600; color: var(--ink); }
  .totals .row.balance .val { color: var(--accent); }
  .notes { margin-top: 20px; padding: 14px 16px; border-radius: 14px; background: var(--soft); border: 1px solid var(--rule); font-size: 13px; line-height: 1.6; color: var(--ink); white-space: pre-line; word-break: break-word; }
  .notes strong { display: block; margin-bottom: 4px; font-size: 10px; font-weight: 600; letter-spacing: .16em; text-transform: uppercase; color: var(--muted); }
  .payments { list-style: none; margin: 0; padding: 0; display: grid; gap: 8px; }
  .payments li { display: flex; justify-content: space-between; gap: 14px; padding: 10px 14px; border: 1px solid var(--rule); border-radius: 12px; font-size: 13px; }
  .payments .pmeta { color: var(--muted); font-size: 11.5px; margin-top: 2px; }
  .payments .pamt { text-align: right; white-space: nowrap; }
  .verify { margin-top: 26px; padding: 16px 18px; border-radius: 16px; border: 1px solid var(--info-bd); background: linear-gradient(160deg, #faf7ff, #f3ecff); display: grid; gap: 10px; }
  .verify h2 { margin: 0; font-size: 10px; font-weight: 600; letter-spacing: .18em; text-transform: uppercase; color: var(--accent); }
  .verify .code { font-family: 'SFMono-Regular', Consolas, 'Liberation Mono', monospace; font-size: 14px; font-weight: 700; letter-spacing: .06em; color: var(--accent); word-break: break-all; }
  .verify p { margin: 0; font-size: 12px; line-height: 1.55; color: var(--muted); }
  .verify .vfoot { display: flex; flex-wrap: wrap; gap: 6px 18px; font-size: 11px; color: var(--muted); padding-top: 10px; border-top: 1px solid var(--info-bd); }
  .verify .vfoot a { color: var(--plum); font-weight: 600; text-decoration: none; word-break: break-all; }
  .verify.void { border-color: var(--bad-bd); background: linear-gradient(160deg, #fffafa, #fef3f2); }
  .verify.void h2, .verify.void .code { color: var(--bad); }
  .verify.void .vfoot { border-top-color: var(--bad-bd); }
  .band { padding: 22px 32px 24px; color: #fff; background-image: var(--grad); background-size: 100% 100%; display: grid; grid-template-columns: 1.1fr .9fr; gap: 14px 24px; align-items: start; }
  .band .bname { margin: 0 0 4px; font-size: 15px; font-weight: 600; }
  .band .bline { display: block; font-size: 12px; line-height: 1.55; color: rgba(255,255,255,.82); word-break: break-word; }
  .band .bright { text-align: right; }
  .band .bverify { display: inline-block; margin-top: 8px; padding-top: 8px; border-top: 1px solid rgba(255,255,255,.22); font-size: 10px; letter-spacing: .06em; text-transform: uppercase; color: rgba(255,255,255,.74); white-space: nowrap; }
  .big-code { margin: 0 0 14px; padding: 12px 14px; border-radius: 12px; background: var(--soft); border: 1px solid var(--rule); font-family: 'SFMono-Regular', Consolas, 'Liberation Mono', monospace; font-size: 15px; font-weight: 700; letter-spacing: .06em; color: var(--accent); word-break: break-all; }
  .hint { margin: 0; font-size: 13px; line-height: 1.6; color: var(--muted); }
  .hint strong { color: var(--ink); }
  .help { margin: 18px 0 0; font-size: 12.5px; line-height: 1.6; color: var(--muted); }
  .help a { color: var(--plum); font-weight: 600; text-decoration: none; }
  .lookup { display: flex; gap: 10px; flex-wrap: wrap; margin-top: 20px; }
  .lookup input { flex: 1 1 240px; min-width: 0; padding: 12px 14px; border-radius: 12px; border: 1px solid var(--rule); background: #fff; color: var(--ink); font: inherit; font-size: 14px; letter-spacing: .05em; text-transform: uppercase; }
  .lookup input:focus { outline: 2px solid var(--info-bd); border-color: var(--accent); }
  .lookup input::placeholder { color: #a79fbd; letter-spacing: .02em; }
  .lookup button { padding: 12px 18px; border: 0; border-radius: 12px; background-image: var(--grad); color: #fff; font: inherit; font-size: 13px; font-weight: 600; letter-spacing: .06em; cursor: pointer; white-space: nowrap; }
  .lookup button:hover { filter: brightness(1.12); }
  @media (max-width: 640px) {
    body { padding: 14px 10px 26px; }
    .hero { padding: 22px 20px 24px; }
    .body { padding: 22px 20px 24px; }
    .band { padding: 20px; grid-template-columns: 1fr; gap: 12px; }
    .band .bright { text-align: left; }
    .panels { grid-template-columns: 1fr; }
    .meta { grid-template-columns: repeat(2, minmax(0, 1fr)); }
    .summary { grid-template-columns: 1fr; align-items: start; }
    .summary .total { text-align: left; }
    .items thead th, .items tbody td { padding: 9px 10px; }
    .items .hide-sm { display: none; }
  }
  @media print {
    body { padding: 0; background: #fff; display: block; }
    .card { width: 100%; border-radius: 0; box-shadow: none; }
    .brand-logo { box-shadow: none; }
  }
</style>
</head>
<body><main class="card">${inner}</main></body>
</html>`;
}

function bandFooter(record: VerifyRecord | null, checkedAt: Date): string {
  const companyName = String(record?.company_name || '').trim() || 'Preyone Enterprises';
  const tagline = String(record?.company_tagline || '').trim() || 'Innovating with IT Excellence, Driven by Faith, Growing Beyond Boundaries.';
  const email = String(record?.company_email || '').trim() || 'info@preyone.com';
  const phone = String(record?.support_phone || '').trim() || '+263 771 327 202';
  const website = String(record?.website || '').trim() || 'www.preyone.com';
  const address = splitLines(record?.company_address).map((line) => `<span class="bline">${esc(line)}</span>`).join('');
  const verifyLine = record
    ? `Verified by ${esc(companyName)} &middot; ${esc(fmtDay(checkedAt))}`
    : `Official document check &middot; ${esc(fmtDay(checkedAt))}`;
  return `<footer class="band">
    <div>
      <p class="bname">${esc(companyName)}</p>
      <span class="bline">${esc(tagline)}</span>
      ${address}
    </div>
    <div class="bright">
      <span class="bline">${esc(phone)}</span>
      <span class="bline">${esc(email)}</span>
      <span class="bline">${esc(website)}</span>
      <span class="bverify">${verifyLine}</span>
    </div>
  </footer>`;
}

function lookupForm(): string {
  return `<form class="lookup" method="get" action="/verify">
      <input type="text" name="code" placeholder="PVN-XXXX-XXXX-XXXX-XXXX-XXXX" autocomplete="off" autocapitalize="characters" spellcheck="false" aria-label="Document ID">
      <button type="submit">Verify document</button>
    </form>`;
}

function documentErrorPage(opts: {
  heading: string;
  pill: string;
  tone: 'warn' | 'bad';
  code?: string;
  hint: string;
  showLookup?: boolean;
}): string {
  const checkedAt = new Date();
  return pageShell(
    `<header class="hero">
      <div class="hero-top">
        <div class="brand"><span class="brand-name">Preyone Enterprises</span></div>
        <span class="pill ${opts.tone}">${esc(opts.pill)}</span>
      </div>
      <p class="eyebrow">Official document verification</p>
      <h1>${esc(opts.heading)}</h1>
      <p class="sub">Every document issued through Preyone carries a unique Document ID that can be checked here.</p>
    </header>
    <div class="body">
      ${opts.code ? `<div class="big-code">${esc(opts.code)}</div>` : ''}
      <p class="hint">${opts.hint}</p>
      ${opts.showLookup === false ? '' : lookupForm()}
      <p class="help">Need help? Contact <a href="mailto:support@preyone.com">support@preyone.com</a> or call +263 771 327 202.</p>
    </div>
    ${bandFooter(null, checkedAt)}`,
    `${opts.heading} · Preyone document verification`
  );
}

/**
 * Short QR entry point: `/v/<COMPACTCODE>` (uppercase alphanumeric payload) keeps
 * the printed QR at version 2 (25 modules) so phone cameras resolve it reliably,
 * then forwards to the canonical `/verify/<code>` page.
 */
export function redirectDocumentVerifyShort(req: Request, res: Response): void {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Robots-Tag', 'noindex');
  const code = normalizeDocumentVerifyCode(req.params.code);
  const raw = code || String(req.params.code || '').trim().slice(0, 64);
  res.redirect(302, `/verify/${encodeURIComponent(raw)}`);
}

export function renderDocumentVerifyLookup(req: Request, res: Response): void {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Robots-Tag', 'noindex');
  const raw = typeof req.query.code === 'string' ? req.query.code.trim() : '';
  if (raw) {
    res.redirect(302, `/verify/${encodeURIComponent(raw)}`);
    return;
  }
  res.status(404).type('html').send(
    documentErrorPage({
      heading: 'Document verification',
      pill: 'Check a document',
      tone: 'warn',
      hint: 'Enter the <strong>Document ID</strong> printed in the footer band of the document, or scan its QR code.',
    })
  );
}

export async function renderDocumentVerifyPage(req: Request, res: Response): Promise<void> {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Robots-Tag', 'noindex');
  const code = normalizeDocumentVerifyCode(req.params.code);
  if (!code) {
    res.status(422).type('html').send(
      documentErrorPage({
        heading: 'Invalid document ID',
        pill: 'Invalid identifier',
        tone: 'bad',
        code: String(req.params.code || '').slice(0, 64),
        hint: 'That does not look like a Preyone document identifier. Check the <strong>Document ID</strong> printed in the footer band of the document and enter it exactly as shown.',
      })
    );
    return;
  }

  let record: VerifyRecord | null = null;
  let lookupFailed = false;
  try {
    record = await lookup(code);
  } catch (err) {
    lookupFailed = true;
    console.error('Document verification page failed:', err);
  }

  if (lookupFailed) {
    res.status(503).type('html').send(
      documentErrorPage({
        heading: 'Verification unavailable',
        pill: 'Temporarily unavailable',
        tone: 'warn',
        code,
        hint: 'We could not reach the Preyone document register right now. Please try again in a minute.',
      })
    );
    return;
  }

  if (!record) {
    res.status(404).type('html').send(
      documentErrorPage({
        heading: 'Document not found',
        pill: 'Not found',
        tone: 'bad',
        code,
        hint: 'No Preyone document matches this identifier. Check the <strong>Document ID</strong> for a typo, or confirm that the document was issued by Preyone Enterprises.',
      })
    );
    return;
  }

  const checkedAt = new Date();
  const voided = record.status === 'void';
  const status = statusInfo(record.status);
  const facts = documentFacts(record);
  const currency = record.currency || 'USD';
  const companyName = String(record.company_name || '').trim() || 'Preyone Enterprises';
  const logoUrl = companyLogoUrl(record);
  const customerName = String(record.customer_name || '').trim();
  const walkIn = record.doc_type === 'receipt' || record.doc_type === 'sale';
  const customerLines = [record.customer_phone, record.customer_email, ...splitLines(record.customer_address)]
    .map((line) => String(line || '').trim())
    .filter(Boolean);
  const items = record.items || [];
  const payments = (record.payments || []).filter((payment) => num(payment.amount) > 0);
  const docTypeText = docTypeLabel(record.doc_type);
  const verifyUrl = documentVerifyUrl(record.verify_code);

  const companyMeta = [
    facts.taxId ? `<div class="line">VAT: ${esc(facts.taxId)}</div>` : '',
    facts.registrationNumber ? `<div class="line">Reg: ${esc(facts.registrationNumber)}</div>` : '',
  ].filter(Boolean).join('');
  const companyAddress = splitLines(record.company_address)
    .map((line) => `<div class="line">${esc(line)}</div>`)
    .join('');

  const itemRows = items.length > 0
    ? items.map((item) => {
        const tradeIn = num(item.trade_in_figure);
        const serial = item.serial_number
          ? `<div class="item-sub">Serial ${esc(item.serial_number)}</div>`
          : '';
        const tradeNote = tradeIn > 0
          ? `<div class="item-sub">Trade-in allowance &minus;${esc(fmtMoney(tradeIn, currency))}</div>`
          : '';
        return `<tr>
          <td><div class="item-name">${esc(item.description || 'Item')}</div>${serial}${tradeNote}</td>
          <td class="num qty">${esc(fmtQty(num(item.qty)))}</td>
          <td class="num hide-sm">${esc(fmtMoney(num(item.price), currency))}</td>
          <td class="num">${esc(fmtMoney(num(item.line_total), currency))}</td>
        </tr>`;
      }).join('')
    : '<tr><td class="empty" colspan="4">No itemised lines are recorded for this document.</td></tr>';

  const totalRows: string[] = [];
  if (facts.subtotal > 0 || items.length > 0) {
    totalRows.push(`<div class="row"><span class="lbl">Subtotal</span><span class="val">${esc(fmtMoney(facts.subtotal, currency))}</span></div>`);
  }
  if (facts.discountPct > 0 || facts.discountAmount > 0) {
    const discountLabel = facts.discountName ? `Discount &middot; ${esc(facts.discountName)}` : 'Discount';
    totalRows.push(`<div class="row discount"><span class="lbl">${discountLabel}<small>${esc(fmtPct(facts.discountPct))}% off</small></span><span class="val">&minus;${esc(fmtMoney(facts.discountAmount, currency))}</span></div>`);
  }
  if (facts.taxPct > 0 || facts.taxAmount > 0) {
    const taxSmall = facts.taxInclusive
      ? `${esc(fmtPct(facts.taxPct))}% &middot; included in total`
      : `${esc(fmtPct(facts.taxPct))}%`;
    totalRows.push(`<div class="row"><span class="lbl">${esc(facts.taxLabel)}<small>${taxSmall}</small></span><span class="val">${esc(fmtMoney(facts.taxAmount, currency))}</span></div>`);
  }
  totalRows.push(`<div class="row grand"><span class="lbl">Total</span><span class="val">${esc(fmtMoney(facts.total, currency))}</span></div>`);
  if (facts.amountPaid > 0) {
    totalRows.push(`<div class="row"><span class="lbl">Amount paid</span><span class="val">${esc(fmtMoney(facts.amountPaid, currency))}</span></div>`);
  }
  if (facts.balance > 0) {
    totalRows.push(`<div class="row balance"><span class="lbl">Balance due</span><span class="val">${esc(fmtMoney(facts.balance, currency))}</span></div>`);
  }

  const paymentRows = payments.map((payment) => {
    const method = titleCase(payment.method || 'Payment');
    const reference = payment.reference ? `<div class="pmeta">Ref ${esc(payment.reference)}</div>` : '';
    const paidAt = payment.paid_at ? `<div class="pmeta">${esc(fmtDay(payment.paid_at))}</div>` : '';
    return `<li>
      <div><strong>${esc(method)}</strong>${reference}</div>
      <div class="pamt"><strong>${esc(fmtMoney(num(payment.amount), currency))}</strong>${paidAt}</div>
    </li>`;
  }).join('');

  const metaCells = [
    ['Issue date', esc(fmtDay(dateOnly(record.issue_date)))],
    ['Due date', esc(record.due_date ? fmtDay(dateOnly(record.due_date)) : '—')],
    ['Status', `<span class="tag ${status.tone}">${esc(status.label)}</span>`],
    [facts.reference ? 'Reference' : 'Currency', esc(facts.reference || currency.toUpperCase())],
  ].map(([label, value]) => `<div class="cell"><span class="lbl">${label}</span><strong>${value}</strong></div>`).join('');

  const totalNote = facts.taxInclusive && facts.taxPct > 0
    ? `${esc(currency.toUpperCase())} &middot; ${esc(facts.taxLabel)} inclusive`
    : esc(currency.toUpperCase());

  res.type('html').send(pageShell(
    `<header class="hero">
      <div class="hero-top">
        <div class="brand">
          ${logoUrl ? `<img class="brand-logo" src="${esc(logoUrl)}" alt="${esc(companyName)}">` : ''}
          <span class="brand-name">${esc(companyName)}</span>
        </div>
        <span class="pill ${voided ? 'bad' : 'ok'}">${voided ? 'Voided record' : 'Authentic record'}</span>
      </div>
      <p class="eyebrow">Official document verification</p>
      <h1>${voided ? 'Document voided' : 'Document verified'}</h1>
      <p class="sub">${voided
        ? `This record exists in the ${esc(companyName)} register but has been voided and is no longer a valid document.`
        : `This document matches a record in the ${esc(companyName)} register. The details below are shown as recorded.`}</p>
    </header>
    <div class="body">
      <section class="summary">
        <div>
          <div class="kicker">Document number</div>
          <div class="doc-no">${esc(record.doc_number)}</div>
          <span class="doc-type">${esc(docTypeText)}</span>
        </div>
        <div class="total">
          <div class="kicker">Total</div>
          <div class="amount">${esc(fmtMoney(facts.total, currency))}</div>
          <div class="note">${totalNote}</div>
        </div>
      </section>

      <section class="panels">
        <div class="panel">
          <h2>Issued by</h2>
          ${logoUrl ? `<img class="logo" src="${esc(logoUrl)}" alt="${esc(companyName)}">` : ''}
          <div class="name">${esc(companyName)}</div>
          ${record.company_tagline ? `<div class="line">${esc(record.company_tagline)}</div>` : ''}
          ${companyAddress}
          ${companyMeta}
        </div>
        <div class="panel">
          <h2>Issued to</h2>
          ${customerName
            ? `<div class="name">${esc(customerName)}</div>${customerLines.map((line) => `<div class="line">${esc(line)}</div>`).join('')}`
            : `<div class="name">${walkIn ? 'Walk-in customer' : 'No customer recorded'}</div>`}
        </div>
      </section>

      <section class="meta">${metaCells}</section>

      <section class="section">
        <h2>Items</h2>
        <div class="items-wrap">
          <table class="items">
            <thead><tr><th>Description</th><th class="num">Qty</th><th class="num hide-sm">Unit price</th><th class="num">Amount</th></tr></thead>
            <tbody>${itemRows}</tbody>
          </table>
        </div>
      </section>

      <div class="totals">${totalRows.join('')}</div>

      ${payments.length > 0 ? `<section class="section">
        <h2>Payments recorded</h2>
        <ul class="payments">${paymentRows}</ul>
      </section>` : ''}

      ${record.notes && String(record.notes).trim()
        ? `<div class="notes"><strong>Payment information</strong>${esc(record.notes)}</div>`
        : ''}

      <section class="verify${voided ? ' void' : ''}">
        <h2>Verification record</h2>
        <div class="code">${esc(record.verify_code)}</div>
        <p>${voided
          ? 'This document has been voided in the Preyone register. It is no longer a valid document.'
          : 'This identifier is stored against an issued Preyone document and cannot be reused.'}</p>
        <div class="vfoot">
          <span>Checked ${esc(fmtDateTime(checkedAt))}</span>
          <a href="${esc(verifyUrl)}">${esc(verifyUrl)}</a>
        </div>
      </section>
    </div>
    ${bandFooter(record, checkedAt)}`,
    `${docTypeText} ${record.doc_number} · ${voided ? 'Voided' : 'Verified'} · ${companyName}`
  ));
}

// ── WiFi voucher verification ──────────────────────────────────────────────
// Read-only by construction: a SELECT, a signature check, and a render. This
// surface never redeems, binds a device, or writes anything — scanning a
// voucher's QR must be safe to do before deciding whether to use it.
//
// The link is signed (HMAC over code+serial+tier+shelf expiry). A code typed
// by hand without its signature gets a generic refusal with NO voucher
// details, so this endpoint cannot be used to probe which codes exist or
// what they contain. The page deliberately exposes no holder, phone, MAC or
// account data — only what is already printed on the voucher card itself.

export const voucherPageLimiter = rateLimit({
  windowMs: 60_000,
  max: 60,
  standardHeaders: true,
  legacyHeaders: false,
  message: { valid: false, error: 'Too many verification requests. Try again in a minute.' },
});

interface VoucherVerifyRecord {
  code: string;
  serial_no: string | null;
  signature: string | null;
  package_tier: string | null;
  price_amount: string | number | null;
  duration_min: number | null;
  data_limit_gb: string | number | null;
  is_uncapped: boolean;
  bandwidth_mbps_up: number | null;
  bandwidth_mbps_down: number | null;
  max_devices: number | null;
  used_count: number;
  max_uses: number;
  data_consumed_mb: string | number | null;
  expires_at: string | null;
  shelf_expires_at: string | null;
  activated_at: string | null;
  is_disabled: boolean;
  deleted_at: string | null;
  created_at: string;
}

const VOUCHER_CODE_RE = /^[a-z0-9][a-z0-9-]{2,31}$/i;

async function lookupVoucher(code: string): Promise<VoucherVerifyRecord | null> {
  const { rows } = await pool.query<VoucherVerifyRecord>(
    `SELECT v.code, v.serial_no, v.signature, v.package_tier, v.price_amount,
            v.duration_min, v.data_limit_gb, v.is_uncapped,
            v.bandwidth_mbps_up, v.bandwidth_mbps_down, v.max_devices,
            v.used_count, v.max_uses, v.data_consumed_mb,
            v.expires_at, v.shelf_expires_at,
            v.activated_at, v.is_disabled, v.deleted_at, v.created_at
       FROM vouchers v
      WHERE lower(v.code) = $1 AND v.deleted_at IS NULL
      LIMIT 1`,
    [code.toLowerCase()]
  );
  return rows[0] ?? null;
}

type VoucherEvaluation =
  | { kind: 'not_found' }
  | { kind: 'invalid_signature' }
  | { kind: 'ok'; row: VoucherVerifyRecord; status: VoucherSecurityStatus };

async function evaluateVoucher(
  code: string,
  serial: string | undefined,
  signature: string | undefined
): Promise<VoucherEvaluation> {
  const row = await lookupVoucher(code);
  if (!row) return { kind: 'not_found' };

  const serialMatches =
    !serial || (row.serial_no != null && serial.toUpperCase() === String(row.serial_no).toUpperCase());
  const signatureMatches =
    row.serial_no != null &&
    verifyVoucherLinkSignature(
      {
        code: row.code,
        serialNo: row.serial_no,
        packageTier: row.package_tier,
        shelfExpiresAt: row.shelf_expires_at,
      },
      signature ?? null
    );

  if (!serialMatches || !signatureMatches) return { kind: 'invalid_signature' };
  return { kind: 'ok', row, status: voucherSecurityStatus(row) };
}

const STATUS_REASON: Record<VoucherSecurityStatus, string | null> = {
  unused: null,
  active: null,
  depleted: 'DEPLETED',
  expired: 'EXPIRED',
  shelf_expired: 'SHELF_EXPIRED',
  disabled: 'DISABLED',
};

function dataFacts(row: VoucherVerifyRecord) {
  const isUncapped = !!row.is_uncapped;
  const limitGb = row.data_limit_gb == null ? null : Number(row.data_limit_gb);
  const usedMb = row.data_consumed_mb == null ? null : Number(row.data_consumed_mb);
  const limitMb = !isUncapped && limitGb != null && Number.isFinite(limitGb) && limitGb > 0 ? limitGb * 1024 : null;
  const remainingMb = limitMb != null && usedMb != null && Number.isFinite(usedMb)
    ? Math.max(0, Math.round((limitMb - usedMb) * 100) / 100)
    : null;
  const usedPct = limitMb != null && usedMb != null && limitMb > 0
    ? Math.min(100, Math.max(0, Math.round((usedMb / limitMb) * 1000) / 10))
    : null;
  return { isUncapped, limitGb, usedMb, limitMb, remainingMb, usedPct };
}

function fmtMb(mb: number | null): string {
  if (mb == null || !Number.isFinite(mb)) return '—';
  if (mb >= 1024) return `${Math.round((mb / 1024) * 100) / 100} GB`;
  return `${Math.round(mb * 100) / 100} MB`;
}

function fmtMoneyAmount(value: unknown): string {
  if (value == null || value === '') return '—';
  const n = Number(value);
  if (!Number.isFinite(n)) return '—';
  return `$${n.toFixed(2)}`;
}

function fmtSpeed(up: number | null, down: number | null): string {
  const u = up != null && Number(up) > 0 ? Number(up) : null;
  const d = down != null && Number(down) > 0 ? Number(down) : null;
  if (u && d) return `${d} Mbps down / ${u} Mbps up`;
  if (d) return `${d} Mbps down`;
  if (u) return `${u} Mbps up`;
  return '—';
}

function voucherPayload(row: VoucherVerifyRecord, status: VoucherSecurityStatus) {
  const d = dataFacts(row);
  return {
    valid: status === 'unused' || status === 'active',
    reason: STATUS_REASON[status],
    status,
    voucher: {
      code: row.code,
      serialNo: row.serial_no,
      packageTier: row.package_tier,
      priceAmount: row.price_amount == null ? null : Number(row.price_amount),
      currency: 'USD',
      issuedAt: row.created_at,
      durationMin: row.duration_min,
      dataLimitGb: row.data_limit_gb == null ? null : Number(row.data_limit_gb),
      isUncapped: !!row.is_uncapped,
      dataUsedMb: d.usedMb,
      dataRemainingMb: d.remainingMb,
      dataUsedPct: d.usedPct,
      bandwidthMbpsUp: row.bandwidth_mbps_up,
      bandwidthMbpsDown: row.bandwidth_mbps_down,
      maxDevices: row.max_devices,
      usedCount: row.used_count,
      maxUses: row.max_uses,
      activatedAt: row.activated_at,
      shelfExpiresAt: row.shelf_expires_at,
      expiresAt: row.expires_at,
    },
    verifyUrl: row.serial_no && row.signature
      ? buildVoucherVerifyUrl({ code: row.code, serialNo: row.serial_no, signature: row.signature })
      : null,
    checkedAt: new Date().toISOString(),
  };
}

publicVerifyRouter.get('/voucher/:code', verifyLimiter, async (req: Request, res: Response) => {
  res.setHeader('Cache-Control', 'no-store');
  const code = String(req.params.code || '').trim();
  if (!VOUCHER_CODE_RE.test(code)) {
    res.status(422).json({
      valid: false,
      reason: 'INVALID_FORMAT',
      message: 'That is not a valid Preyone voucher code.',
    });
    return;
  }
  try {
    const serial = typeof req.query.s === 'string' ? req.query.s : undefined;
    const signature = typeof req.query.sig === 'string' ? req.query.sig : undefined;
    const result = await evaluateVoucher(code, serial, signature);

    if (result.kind === 'not_found') {
      res.status(404).json({
        valid: false,
        code: code.toLowerCase(),
        reason: 'NOT_FOUND',
        message: 'No issued Preyone voucher matches this code.',
      });
      return;
    }
    if (result.kind === 'invalid_signature') {
      res.status(403).json({
        valid: false,
        code: code.toLowerCase(),
        reason: 'SIGNATURE_INVALID',
        message: 'This verification link does not match a voucher we issued. Use the signed QR or link printed with the voucher.',
      });
      return;
    }
    res.json(voucherPayload(result.row, result.status));
  } catch (err) {
    console.error('Voucher verification failed:', err);
    res.status(503).json({ valid: false, reason: 'UNAVAILABLE', message: 'Verification is temporarily unavailable.' });
  }
});

function voucherPageShell(inner: string, script = ''): string {
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Verify a Preyone WiFi voucher</title>
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Montserrat:wght@500;600;700;800;900&display=swap" rel="stylesheet">
<style>
  :root { color-scheme: dark; --bg:#080b14; --card:#0f1422; --line:rgba(148,163,184,.14); --cyan:#00f0ff; --green:#71ff2f; --text:#eef4ff; --muted:#94a7bf; }
  * { box-sizing: border-box; }
  body {
    margin: 0; min-height: 100vh; padding: 28px 16px 40px;
    font-family: 'Montserrat', 'Segoe UI', system-ui, -apple-system, sans-serif;
    color: var(--text);
    background:
      radial-gradient(900px 500px at 12% -10%, rgba(0,240,255,.16), transparent 65%),
      radial-gradient(800px 460px at 105% 8%, rgba(113,255,47,.10), transparent 60%),
      radial-gradient(700px 420px at 50% 110%, rgba(106,13,173,.22), transparent 65%),
      var(--bg);
  }
  .wrap { width: min(980px, 100%); margin: 0 auto; display: grid; gap: 18px; }
  .card {
    border-radius: 24px;
    border: 1px solid rgba(0,240,255,.18);
    background: linear-gradient(180deg, rgba(18,24,40,.96), rgba(10,14,24,.98));
    box-shadow: 0 30px 90px rgba(0,0,0,.45), inset 0 1px 0 rgba(255,255,255,.05);
    overflow: hidden;
  }
  .head {
    padding: 28px 30px 24px;
    border-bottom: 1px solid rgba(0,240,255,.14);
    background: linear-gradient(100deg, #0a0f1d 0%, #082531 55%, #102218 100%);
  }
  .head-top { display: flex; align-items: center; justify-content: space-between; gap: 16px; flex-wrap: wrap; }
  .brand { font-size: 11px; letter-spacing: .22em; text-transform: uppercase; color: #9fd8e8; font-weight: 700; }
  .head-logo { height: 100px; width: auto; max-width: 320px; object-fit: contain; filter: drop-shadow(0 0 14px rgba(0,240,255,.12)); flex-shrink: 0; }
  h1 { margin: 10px 0 0; font-size: clamp(26px, 4vw, 34px); letter-spacing: -.02em; line-height: 1.1; }
  .sub { margin: 10px 0 0; color: #b9cadb; font-size: 14px; line-height: 1.65; max-width: 720px; }
  .body { padding: 24px 30px 30px; }
  .state {
    display: inline-flex; align-items: center; gap: 8px;
    padding: 8px 14px; border-radius: 999px;
    font-size: 11px; font-weight: 800; letter-spacing: .1em; text-transform: uppercase;
  }
  .state.ok { color: #8af7c7; border: 1px solid rgba(52,211,153,.45); background: rgba(16,185,129,.12); }
  .state.warn { color: #ffe1a8; border: 1px solid rgba(245,197,66,.45); background: rgba(245,197,66,.10); }
  .state.bad { color: #ff9fb0; border: 1px solid rgba(244,63,94,.45); background: rgba(244,63,94,.12); }
  .identity { margin-top: 18px; display: flex; flex-wrap: wrap; gap: 10px 18px; align-items: end; }
  .code { margin: 0; font-family: ui-monospace, Consolas, monospace; font-size: clamp(22px,4vw,30px); font-weight: 800; letter-spacing: .08em; color: var(--cyan); word-break: break-all; }
  .serial { font-family: ui-monospace, Consolas, monospace; font-size: 12px; color: #9fd8e8; letter-spacing: .06em; padding-bottom: 4px; }
  .hint { color: #bfd0e2; font-size: 14px; line-height: 1.7; margin: 16px 0 0; max-width: 820px; }
  .layout { display: grid; grid-template-columns: minmax(0, 1.05fr) minmax(0, .95fr); gap: 20px; margin-top: 22px; align-items: start; }
  .panel { border: 1px solid var(--line); border-radius: 18px; background: rgba(255,255,255,.025); padding: 18px; }
  .panel h2 { margin: 0 0 14px; font-size: 11px; font-weight: 800; letter-spacing: .16em; text-transform: uppercase; color: #9fb3c9; }
  .facts { display: grid; grid-template-columns: repeat(2, minmax(0,1fr)); gap: 12px; }
  .fact { padding: 13px 14px; border-radius: 14px; background: rgba(255,255,255,.03); border: 1px solid rgba(148,163,184,.1); min-width: 0; }
  .fact .k { display: block; font-size: 10px; font-weight: 700; letter-spacing: .12em; text-transform: uppercase; color: #8fa6bd; margin-bottom: 6px; }
  .fact .v { display: block; font-size: 15px; font-weight: 700; color: #f8fbff; line-height: 1.35; word-break: break-word; }
  .fact .v.good { color: #86efac; }
  .fact .v.warn { color: #fde68a; }
  .fact .v.bad { color: #fca5a5; }
  .fact.wide { grid-column: span 2; }
  .meter { margin-top: 10px; height: 10px; border-radius: 999px; background: rgba(255,255,255,.08); overflow: hidden; border: 1px solid rgba(148,163,184,.12); }
  .meter > span { display: block; height: 100%; border-radius: 999px; background: linear-gradient(90deg, #71ff2f, #13d8ff); }
  .meter.warn > span { background: linear-gradient(90deg, #f59e0b, #fb7185); }
  .card-preview { display: grid; gap: 14px; }
  .canvas-wrap { border-radius: 18px; overflow: hidden; border: 1px solid rgba(148,163,184,.16); background: #050604; box-shadow: 0 16px 40px rgba(0,0,0,.35); }
  canvas { display: block; width: 100%; height: auto; }
  .actions { display: flex; flex-wrap: wrap; gap: 10px; }
  .btn { appearance: none; border: 1px solid rgba(0,240,255,.28); background: rgba(0,240,255,.08); color: #dffcff; padding: 11px 16px; border-radius: 12px; font: inherit; font-size: 12px; font-weight: 800; letter-spacing: .04em; cursor: pointer; text-decoration: none; }
  .btn:hover { background: rgba(0,240,255,.14); }
  .btn.primary { background: linear-gradient(135deg, #0ea5a5, #2563eb); border-color: rgba(255,255,255,.12); color: #fff; }
  .note { font-size: 12px; color: #93a8bf; line-height: 1.65; margin: 0; }
  .foot { padding: 18px 30px 24px; border-top: 1px solid rgba(0,240,255,.14); color: #7e93a8; font-size: 12px; line-height: 1.7; display:flex; flex-wrap:wrap; gap:6px 18px; justify-content:space-between; }
  .foot a { color: #00F0FF; text-decoration: none; }
  @media (max-width: 900px) { .layout { grid-template-columns: 1fr; } }
  @media (max-width: 640px) { .body,.head,.foot { padding-left: 18px; padding-right: 18px; } .facts { grid-template-columns: 1fr; } .fact.wide { grid-column: span 1; } }
</style>
</head>
<body><main class="wrap">${inner}</main>${script}</body>
</html>`;
}

function fmtVoucherDate(value: string | null | undefined): string {
  if (!value) return '—';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return '—';
  try {
    return d.toLocaleDateString('en-GB', {
      day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Africa/Harare',
    });
  } catch {
    return d.toISOString().slice(0, 10);
  }
}

function fmtDuration(minutes: number | null): string {
  if (!minutes || minutes <= 0) return '—';
  if (minutes >= 43200) return `${Math.round(minutes / 43200)} month(s) from first use`;
  if (minutes >= 1440) return `${Math.round(minutes / 1440)} day(s) from first use`;
  if (minutes >= 60) return `${Math.round(minutes / 60)} hour(s) from first use`;
  return `${minutes} minute(s) from first use`;
}

const STATUS_COPY: Record<VoucherSecurityStatus, { pill: string; tone: 'ok' | 'warn' | 'bad'; heading: string; note: string }> = {
  unused: { pill: 'Authentic · Not yet used', tone: 'ok', heading: 'Voucher verified', note: 'This voucher is genuine and has not been used yet. Service time starts at first connection.' },
  active: { pill: 'Authentic · Active', tone: 'ok', heading: 'Voucher verified', note: 'This voucher is genuine and currently active.' },
  depleted: { pill: 'Authentic · Data depleted', tone: 'warn', heading: 'Voucher data used up', note: 'This voucher is genuine, but its data allowance has been fully used. A top-up/renewal is needed to continue browsing.' },
  shelf_expired: { pill: 'Expired before first use', tone: 'warn', heading: 'Voucher expired', note: 'This voucher was genuine but was not redeemed before its redeem-by date.' },
  expired: { pill: 'Expired', tone: 'bad', heading: 'Voucher expired', note: 'This voucher was genuine but its validity period has ended.' },
  disabled: { pill: 'Disabled', tone: 'bad', heading: 'Voucher disabled', note: 'This voucher exists but has been disabled. Contact Preyone support for help.' },
};

export async function renderVoucherVerifyPage(req: Request, res: Response): Promise<void> {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Robots-Tag', 'noindex');
  const code = String(req.params.code || '').trim();

  const simple = (heading: string, tone: 'ok'|'warn'|'bad', pill: string, codeValue: string, hint: string) =>
    voucherPageShell(`
      <section class="card">
        <header class="head">
          <div class="head-top">
            <div class="brand">Preyone UltraNet WiFi &middot; Official voucher check</div>
            <img class="head-logo" src="/images/preyone-logo-white-name.png" alt="Preyone" />
          </div>
          <h1>${esc(heading)}</h1>
          <p class="sub">Use the signed QR code or link printed with the voucher for the official result.</p>
        </header>
        <div class="body">
          <span class="state ${tone}">${esc(pill)}</span>
          ${codeValue ? `<div class=\"identity\"><div class=\"code\">${esc(codeValue)}</div></div>` : ''}
          <p class="hint">${hint}</p>
        </div>
        <footer class="foot">
          <span>Verified by Preyone UltraNet WiFi &middot; ${esc(new Date().toISOString().slice(0, 10))}</span>
          <span>Need help? <a href=\"mailto:support@preyone.com\">support@preyone.com</a> &middot; +263 771 327 202</span>
        </footer>
      </section>
    `);

  if (!VOUCHER_CODE_RE.test(code)) {
    res.status(422).type('html').send(simple('Voucher verification', 'bad', 'Invalid code', '', 'That does not look like a Preyone voucher code. Check the ACCESS VOUCHER PIN printed on the voucher, or scan its QR code.'));
    return;
  }

  let result: VoucherEvaluation;
  try {
    const serial = typeof req.query.s === 'string' ? req.query.s : undefined;
    const signature = typeof req.query.sig === 'string' ? req.query.sig : undefined;
    result = await evaluateVoucher(code, serial, signature);
  } catch (err) {
    console.error('Voucher verification page failed:', err);
    res.status(503).type('html').send(simple('Voucher verification', 'warn', 'Temporarily unavailable', '', 'Verification is temporarily unavailable. Please try again in a minute, or contact support.'));
    return;
  }

  if (result.kind === 'not_found') {
    res.status(404).type('html').send(simple('Voucher not found', 'bad', 'Not found', code.toLowerCase(), 'No issued Preyone voucher matches this code. It may have been mistyped, or it does not belong to a Preyone record.')); 
    return;
  }

  if (result.kind === 'invalid_signature') {
    // No voucher details on a failed signature - not even the package name.
    res.status(403).type('html').send(simple('Could not be verified', 'bad', 'Signature mismatch', code.toLowerCase(), 'This link does not match a voucher we issued. Use the signed QR code or link printed with the voucher, and do not pay for a code that cannot be verified.'));
    return;
  }

  const { row, status } = result;
  const copy = STATUS_COPY[status];
  const df = dataFacts(row);
  const verifyUrl = row.serial_no && row.signature
    ? buildVoucherVerifyUrl({ code: row.code, serialNo: row.serial_no, signature: row.signature })
    : null;

  const dataValue = df.isUncapped ? 'Unlimited (Uncapped)' : df.limitGb != null ? `${df.limitGb} GB` : '—';
  const usedValue = df.isUncapped ? 'Uncapped plan' : fmtMb(df.usedMb);
  const remainingValue = df.isUncapped ? 'Unlimited' : fmtMb(df.remainingMb);
  const usesValue = `${Number(row.used_count || 0)}${row.max_uses ? ` / ${row.max_uses}` : ''}`;
  const statusClass = status === 'active' || status === 'unused' ? 'good' : status === 'depleted' || status === 'shelf_expired' ? 'warn' : 'bad';

  const facts: Array<[string, string, string?, boolean?]> = [
    ['Package', row.package_tier ? String(row.package_tier) : 'Custom', '', false],
    ['Price', fmtMoneyAmount(row.price_amount), '', false],
    ['Status', copy.pill.replace('Authentic · ', ''), statusClass, false],
    ['Service time', fmtDuration(row.duration_min), '', false],
    ['Data allowance', dataValue, '', false],
    ['Data used', usedValue, status === 'depleted' ? 'warn' : '', false],
    ['Data remaining', remainingValue, status === 'depleted' ? 'warn' : status === 'active' ? 'good' : '', false],
    ['Speed', fmtSpeed(row.bandwidth_mbps_up, row.bandwidth_mbps_down), '', false],
    ['Devices', row.max_devices ? `${row.max_devices} device${Number(row.max_devices) === 1 ? '' : 's'}` : '—', '', false],
    ['Uses', usesValue, '', false],
    ['Issued', fmtVoucherDate(row.created_at), '', false],
    ['First used', row.activated_at ? fmtVoucherDate(row.activated_at) : 'Not used yet', row.activated_at ? '' : 'good', false],
    ['Redeem by', row.shelf_expires_at ? fmtVoucherDate(row.shelf_expires_at) : '—', '', false],
    ['Valid until', row.expires_at ? fmtVoucherDate(row.expires_at) : 'Based on package after first use', '', false],
  ];

  const usageMeter = !df.isUncapped && df.usedPct != null ? `
    <div class="fact wide">
      <span class="k">Data usage</span>
      <span class="v ${status === 'depleted' ? 'warn' : ''}">${esc(String(df.usedPct))}% used${df.limitMb != null ? ` &middot; ${esc(fmtMb(df.usedMb))} of ${esc(fmtMb(df.limitMb))}` : ''}</span>
      <div class="meter ${df.usedPct >= 90 ? 'warn' : ''}"><span style="width:${Math.max(0, Math.min(100, df.usedPct))}%"></span></div>
    </div>` : '';

  const cardData = {
    code: row.code,
    package_tier: row.package_tier,
    price_amount: row.price_amount == null ? null : Number(row.price_amount),
    duration_min: row.duration_min,
    is_uncapped: !!row.is_uncapped,
    data_limit_gb: row.data_limit_gb == null ? null : Number(row.data_limit_gb),
    bandwidth_mbps_up: row.bandwidth_mbps_up,
    bandwidth_mbps_down: row.bandwidth_mbps_down,
    serial_no: row.serial_no,
    verify_url: verifyUrl,
    shelf_expires_at: row.shelf_expires_at,
    expires_at: row.expires_at,
    activated_at: row.activated_at,
    created_at: row.created_at,
  };
  const cardJson = JSON.stringify(cardData).replace(/</g, '\\u003c');

  const script = `
  <script src="/js/voucher-card.js"></script>
  <script>
  (function(){
    var data = ${cardJson};
    var canvas = document.getElementById('voucherCanvas');
    function draw(){
      if (!window.drawVoucherCanvas || !canvas) return;
      window.drawVoucherCanvas(canvas, data, 'Preyone UltraNet').catch(function(){});
    }
    if (document.fonts && document.fonts.ready) { document.fonts.ready.then(draw); } else { setTimeout(draw, 300); }
    window.addEventListener('load', draw);
    var dl = document.getElementById('downloadPng');
    if (dl) dl.addEventListener('click', function(){
      if (!canvas) return;
      var a = document.createElement('a');
      a.download = 'preyone-voucher-' + String(data.code || 'voucher').toLowerCase() + '.png';
      a.href = canvas.toDataURL('image/png');
      a.click();
    });
  })();
  </script>`;

  res.type('html').send(voucherPageShell(`
      <section class="card">
        <header class="head">
          <div class="head-top">
            <div class="brand">Preyone UltraNet WiFi &middot; Official voucher check</div>
            <img class="head-logo" src="/images/preyone-logo-white-name.png" alt="Preyone" />
          </div>
          <h1>${esc(copy.heading)}</h1>
          <p class="sub">${esc(copy.note)}</p>
        </header>
        <div class="body">
          <span class="state ${copy.tone}">${esc(copy.pill)}</span>
          <div class="identity">
            <div class="code">${esc(row.code.toLowerCase())}</div>
            ${row.serial_no ? `<div class=\"serial\">Serial ${esc(row.serial_no)}</div>` : ''}
          </div>
          <p class="hint">This is the official Preyone record for this voucher. Opening this page does not use the voucher. For a valid result, always use the signed QR code or link printed with the voucher.</p>

          <div class="layout">
            <div class="panel">
              <h2>Voucher details</h2>
              <div class="facts">
                ${facts.map(([k,v,cls]) => `<div class=\"fact\"><span class=\"k\">${esc(k)}</span><span class=\"v ${esc(cls || '')}\">${esc(v)}</span></div>`).join('')}
                ${usageMeter}
              </div>
            </div>

            <div class="panel card-preview">
              <h2>Voucher card</h2>
              <div class="canvas-wrap">
                <canvas id="voucherCanvas" width="800" height="450" aria-label="Voucher card preview"></canvas>
              </div>
              <div class="actions">
                <button type="button" class="btn primary" id="downloadPng">Download PNG</button>
                ${verifyUrl ? `<a class=\"btn\" href=\"${esc(verifyUrl)}\">Verification link</a>` : ''}
              </div>
              <p class="note">The card preview shows the voucher's official details. It does not expose private customer account information.</p>
            </div>
          </div>
        </div>
        <footer class="foot">
          <span>Checked ${esc(fmtDateTime(new Date()))}</span>
          <span>Need help? <a href=\"mailto:support@preyone.com\">support@preyone.com</a> &middot; +263 771 327 202</span>
        </footer>
      </section>
    `, script));
}
