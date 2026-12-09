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

interface VerifyRecord {
  doc_number: string;
  doc_type: string;
  issue_date: string;
  status: string;
  total: string | number;
  currency: string | null;
  created_at: string;
  verify_code: string;
  company_name: string | null;
  website: string | null;
  support_phone: string | null;
}

async function lookup(code: string): Promise<VerifyRecord | null> {
  const { rows } = await pool.query<VerifyRecord>(
    `SELECT d.doc_number, d.doc_type, to_char(d.issue_date, 'YYYY-MM-DD') AS issue_date,
            d.status, d.total, d.currency, d.created_at, d.verify_code,
            co.name AS company_name, co.website, co.support_phone
       FROM pos_documents d
       LEFT JOIN companies co ON co.id = d.company_id
      WHERE d.verify_code = $1
      LIMIT 1`,
    [code]
  );
  return rows[0] ?? null;
}

function dateOnly(value: unknown): string {
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  const raw = String(value ?? '');
  return /^\d{4}-\d{2}-\d{2}/.test(raw) ? raw.slice(0, 10) : raw;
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
  return {
    valid: record.status !== 'void',
    code: record.verify_code,
    reason: record.status === 'void' ? 'VOIDED' : null,
    document: {
      number: record.doc_number,
      type: record.doc_type,
      issueDate: dateOnly(record.issue_date),
      status: record.status,
      total: Number(record.total) || 0,
      currency: record.currency || 'USD',
      issuedAt: record.created_at,
      company: record.company_name || 'Preyone Enterprises',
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

function pageShell(inner: string): string {
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Verify a Preyone document</title>
<style>
  :root { color-scheme: dark; }
  * { box-sizing: border-box; }
  body {
    margin: 0; min-height: 100vh; padding: 28px 16px;
    font-family: 'Segoe UI', system-ui, -apple-system, sans-serif;
    color: #f5f0ff;
    background:
      radial-gradient(900px 500px at 12% -10%, rgba(124,58,237,.28), transparent 65%),
      radial-gradient(800px 460px at 105% 8%, rgba(217,70,239,.18), transparent 60%),
      #0c0618;
    display: grid; place-items: center;
  }
  .card {
    width: min(620px, 100%);
    border-radius: 22px;
    border: 1px solid rgba(168,85,247,.32);
    background: linear-gradient(160deg, rgba(28,15,50,.94), rgba(13,7,31,.96));
    box-shadow: 0 30px 90px rgba(0,0,0,.55), inset 0 1px 0 rgba(255,255,255,.06);
    overflow: hidden;
  }
  .head {
    padding: 26px 28px 22px;
    border-bottom: 1px solid rgba(168,85,247,.18);
    background: linear-gradient(100deg, #14002e, #7a0e57 70%, #b4147f);
  }
  .brand { font-size: 11px; letter-spacing: .22em; text-transform: uppercase; opacity: .78; }
  h1 { margin: 8px 0 0; font-size: 24px; letter-spacing: -.02em; }
  .body { padding: 26px 28px 30px; }
  .state {
    display: inline-flex; align-items: center; gap: 8px;
    padding: 7px 12px; border-radius: 999px;
    font-size: 12px; font-weight: 700; letter-spacing: .08em; text-transform: uppercase;
  }
  .state.ok { color: #8af7c7; border: 1px solid rgba(52,211,153,.45); background: rgba(16,185,129,.12); }
  .state.bad { color: #ff9fb0; border: 1px solid rgba(244,63,94,.45); background: rgba(244,63,94,.12); }
  .code {
    margin: 18px 0 6px; font-family: ui-monospace, Consolas, monospace;
    font-size: 17px; font-weight: 700; letter-spacing: .08em; color: #e9dcff;
    word-break: break-all;
  }
  .hint { color: #a79bc4; font-size: 13px; line-height: 1.55; }
  dl { display: grid; grid-template-columns: 120px 1fr; gap: 10px 14px; margin: 22px 0 0; font-size: 14px; }
  dt { color: #a79bc4; }
  dd { margin: 0; font-weight: 600; }
  .total { font-size: 30px; font-weight: 800; color: #fff; margin-top: 20px; }
  .foot { padding: 16px 28px 22px; border-top: 1px solid rgba(168,85,247,.18); color: #7d7297; font-size: 11px; }
  .foot a { color: #c9a7ff; text-decoration: none; }
  @media (max-width: 480px) { dl { grid-template-columns: 96px 1fr; } h1 { font-size: 21px; } }
</style>
</head>
<body><main class="card">${inner}</main></body>
</html>`;
}

export async function renderDocumentVerifyPage(req: Request, res: Response): Promise<void> {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Robots-Tag', 'noindex');
  const code = normalizeDocumentVerifyCode(req.params.code);
  if (!code) {
    res.status(422).type('html').send(pageShell(`
      <header class="head"><div class="brand">Preyone Enterprises</div><h1>Document verification</h1></header>
      <div class="body">
        <span class="state bad">Invalid identifier</span>
        <p class="hint">That does not look like a Preyone document identifier. Check the <strong>Document ID</strong> printed in the bottom-left of the document.</p>
      </div>
      <footer class="foot">Need help? <a href="mailto:support@preyone.com">support@preyone.com</a></footer>
    `));
    return;
  }

  let record: VerifyRecord | null = null;
  try {
    record = await lookup(code);
  } catch (err) {
    console.error('Document verification page failed:', err);
  }

  if (!record) {
    res.status(404).type('html').send(pageShell(`
      <header class="head"><div class="brand">Preyone Enterprises</div><h1>Document verification</h1></header>
      <div class="body">
        <span class="state bad">Not found</span>
        <div class="code">${esc(code)}</div>
        <p class="hint">No Preyone document matches this identifier. It may have been mistyped, or it does not belong to a Preyone record.</p>
      </div>
      <footer class="foot">Need help? <a href="mailto:support@preyone.com">support@preyone.com</a></footer>
    `));
    return;
  }

  const voided = record.status === 'void';
  const total = new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency: record.currency || 'USD',
    minimumFractionDigits: 2,
  }).format(Number(record.total) || 0);

  res.type('html').send(pageShell(`
    <header class="head">
      <div class="brand">Preyone Enterprises · Official document check</div>
      <h1>${voided ? 'Document voided' : 'Document verified'}</h1>
    </header>
    <div class="body">
      <span class="state ${voided ? 'bad' : 'ok'}">${voided ? 'Voided record' : 'Authentic record'}</span>
      <div class="code">${esc(record.verify_code)}</div>
      <p class="hint">This identifier is stored against an issued Preyone document and cannot be reused.</p>
      <dl>
        <dt>Document</dt><dd>${esc(record.doc_number)}</dd>
        <dt>Type</dt><dd>${esc(record.doc_type.replace(/_/g, ' '))}</dd>
        <dt>Issued</dt><dd>${esc(dateOnly(record.issue_date))}</dd>
        <dt>Status</dt><dd>${esc(record.status)}</dd>
        <dt>Company</dt><dd>${esc(record.company_name || 'Preyone Enterprises')}</dd>
      </dl>
      <div class="total">${esc(total)}</div>
    </div>
    <footer class="foot">
      Verified by Preyone Enterprises · ${esc(new Date().toISOString().slice(0, 10))}<br>
      <a href="${esc(documentVerifyUrl(record.verify_code))}">${esc(documentVerifyUrl(record.verify_code))}</a>
    </footer>
  `));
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
            v.used_count, v.max_uses, v.expires_at, v.shelf_expires_at,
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
  expired: 'EXPIRED',
  shelf_expired: 'SHELF_EXPIRED',
  disabled: 'DISABLED',
};

function voucherPayload(row: VoucherVerifyRecord, status: VoucherSecurityStatus) {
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

function voucherPageShell(inner: string): string {
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Verify a Preyone WiFi voucher</title>
<style>
  :root { color-scheme: dark; }
  * { box-sizing: border-box; }
  body {
    margin: 0; min-height: 100vh; padding: 28px 16px;
    font-family: 'Segoe UI', system-ui, -apple-system, sans-serif;
    color: #eef6ff;
    background:
      radial-gradient(900px 500px at 12% -10%, rgba(0,240,255,.14), transparent 65%),
      radial-gradient(800px 460px at 105% 8%, rgba(16,185,129,.12), transparent 60%),
      #0D0F18;
    display: grid; place-items: center;
  }
  .card {
    width: min(620px, 100%);
    border-radius: 22px;
    border: 1px solid rgba(0,240,255,.25);
    background: linear-gradient(160deg, rgba(13,15,24,.96), rgba(10,15,29,.97));
    box-shadow: 0 30px 90px rgba(0,0,0,.55), inset 0 1px 0 rgba(255,255,255,.06);
    overflow: hidden;
  }
  .head {
    padding: 26px 28px 22px;
    border-bottom: 1px solid rgba(0,240,255,.16);
    background: linear-gradient(100deg, #0a0f1d, #062a33 70%, #06392a);
  }
  .brand { font-size: 11px; letter-spacing: .22em; text-transform: uppercase; color: #9fd8e8; opacity: .85; }
  h1 { margin: 8px 0 0; font-size: 24px; letter-spacing: -.02em; }
  .body { padding: 26px 28px 30px; }
  .state {
    display: inline-flex; align-items: center; gap: 8px;
    padding: 7px 12px; border-radius: 999px;
    font-size: 12px; font-weight: 700; letter-spacing: .08em; text-transform: uppercase;
  }
  .state.ok { color: #8af7c7; border: 1px solid rgba(52,211,153,.45); background: rgba(16,185,129,.12); }
  .state.warn { color: #ffe1a8; border: 1px solid rgba(245,197,66,.45); background: rgba(245,197,66,.10); }
  .state.bad { color: #ff9fb0; border: 1px solid rgba(244,63,94,.45); background: rgba(244,63,94,.12); }
  .code {
    margin: 18px 0 2px; font-family: ui-monospace, Consolas, monospace;
    font-size: 20px; font-weight: 700; letter-spacing: .08em; color: #00F0FF;
    word-break: break-all;
  }
  .serial { font-family: ui-monospace, Consolas, monospace; font-size: 12px; color: #9fd8e8; letter-spacing: .06em; }
  .hint { color: #b8c7dd; font-size: 13px; line-height: 1.55; }
  dl { display: grid; grid-template-columns: 140px 1fr; gap: 10px 14px; margin: 22px 0 0; font-size: 14px; }
  dt { color: #8fa6bd; }
  dd { margin: 0; font-weight: 600; }
  .foot { padding: 16px 28px 22px; border-top: 1px solid rgba(0,240,255,.14); color: #7e93a8; font-size: 11px; }
  .foot a { color: #00F0FF; text-decoration: none; }
  @media (max-width: 480px) { dl { grid-template-columns: 110px 1fr; } h1 { font-size: 21px; } }
</style>
</head>
<body><main class="card">${inner}</main></body>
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

const STATUS_COPY: Record<VoucherSecurityStatus, { pill: string; tone: 'ok' | 'warn' | 'bad'; heading: string }> = {
  unused: { pill: 'Authentic — not yet redeemed', tone: 'ok', heading: 'Voucher verified' },
  active: { pill: 'Authentic — active', tone: 'ok', heading: 'Voucher verified' },
  shelf_expired: { pill: 'Expired before first use', tone: 'warn', heading: 'Voucher expired' },
  expired: { pill: 'Expired', tone: 'bad', heading: 'Voucher expired' },
  disabled: { pill: 'Disabled', tone: 'bad', heading: 'Voucher disabled' },
};

export async function renderVoucherVerifyPage(req: Request, res: Response): Promise<void> {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Robots-Tag', 'noindex');
  const code = String(req.params.code || '').trim();

  const shell = (heading: string, inner: string) =>
    voucherPageShell(`
      <header class="head">
        <div class="brand">Preyone UltraNet WiFi · Official voucher check</div>
        <h1>${esc(heading)}</h1>
      </header>
      <div class="body">${inner}</div>
      <footer class="foot">
        Verified by Preyone UltraNet WiFi · ${esc(new Date().toISOString().slice(0, 10))}<br>
        Need help? <a href="mailto:support@preyone.com">support@preyone.com</a> · +263 771 327 202
      </footer>
    `);

  if (!VOUCHER_CODE_RE.test(code)) {
    res.status(422).type('html').send(shell('Voucher verification', `
      <span class="state bad">Invalid code</span>
      <p class="hint">That does not look like a Preyone voucher code. Check the ACCESS VOUCHER PIN printed on the voucher, or scan its QR code.</p>
    `));
    return;
  }

  let result: VoucherEvaluation;
  try {
    const serial = typeof req.query.s === 'string' ? req.query.s : undefined;
    const signature = typeof req.query.sig === 'string' ? req.query.sig : undefined;
    result = await evaluateVoucher(code, serial, signature);
  } catch (err) {
    console.error('Voucher verification page failed:', err);
    res.status(503).type('html').send(shell('Voucher verification', `
      <span class="state warn">Temporarily unavailable</span>
      <p class="hint">Verification is temporarily unavailable. Please try again in a minute, or contact support.</p>
    `));
    return;
  }

  if (result.kind === 'not_found') {
    res.status(404).type('html').send(shell('Voucher verification', `
      <span class="state bad">Not found</span>
      <div class="code">${esc(code.toLowerCase())}</div>
      <p class="hint">No issued Preyone voucher matches this code. It may have been mistyped, or it does not belong to a Preyone record.</p>
    `));
    return;
  }

  if (result.kind === 'invalid_signature') {
    // No voucher details on a failed signature — not even the package name.
    res.status(403).type('html').send(shell('Voucher verification', `
      <span class="state bad">Could not be verified</span>
      <div class="code">${esc(code.toLowerCase())}</div>
      <p class="hint">This link does not match a voucher we issued. Use the signed QR code or link printed with the voucher, and do not pay for a code that cannot be verified.</p>
    `));
    return;
  }

  const { row, status } = result;
  const copy = STATUS_COPY[status];
  const rows: Array<[string, string]> = [
    ['Package', row.package_tier ? String(row.package_tier) : 'Custom'],
    ['Service time', fmtDuration(row.duration_min)],
    ['Data', row.is_uncapped ? 'Uncapped' : row.data_limit_gb != null ? `${Number(row.data_limit_gb)} GB` : 'Unlimited'],
    ['Issued', fmtVoucherDate(row.created_at)],
  ];
  if (status === 'unused' && row.shelf_expires_at) {
    rows.push(['Redeem by', fmtVoucherDate(row.shelf_expires_at)]);
  }
  if (row.activated_at) rows.push(['First used', fmtVoucherDate(row.activated_at)]);
  if (row.expires_at) rows.push(['Valid until', fmtVoucherDate(row.expires_at)]);

  res.type('html').send(shell(copy.heading, `
    <span class="state ${copy.tone}">${esc(copy.pill)}</span>
    <div class="code">${esc(row.code)}</div>
    ${row.serial_no ? `<div class="serial">Serial ${esc(row.serial_no)}</div>` : ''}
    <p class="hint">This code is stored against a voucher issued by Preyone UltraNet WiFi. Opening this page does not use the voucher — service time starts at first connection.</p>
    <dl>
      ${rows.map(([k, v]) => `<dt>${esc(k)}</dt><dd>${esc(v)}</dd>`).join('')}
    </dl>
  `));
}
