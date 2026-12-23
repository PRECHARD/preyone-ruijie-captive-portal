import nodemailer from 'nodemailer';
import { randomUUID } from 'crypto';
import { buildPasswordResetEmail, buildVerificationEmail, starlinkBaseUrl } from './starlinkEmailTemplates';

let transporter: nodemailer.Transporter | null = null;

function getTransporter() {
  if (transporter) return transporter;
  const host = process.env.SMTP_HOST;
  const port = process.env.SMTP_PORT;
  const user = process.env.SMTP_USER;
  const pass = process.env.SMTP_PASS;
  if (!host || !port || !user || !pass) return null;
  transporter = nodemailer.createTransport({
    host,
    port: Number(port),
    secure: Number(port) === 465,
    auth: { user, pass },
  });
  return transporter;
}

// ── Email header helper with logo ─────────────────────────────────────
function emailHeader(title: string): string {
  const baseUrl = process.env.BASE_URL || 'http://localhost:3000';
  return `<div style="background:#0a0a0a;padding:32px 24px 16px;text-align:center">
    <img src="${baseUrl}/images/preyone-logo-mainInverse.png" alt="Preyone UltraNet WiFi" style="max-width:160px;height:auto;margin-bottom:12px;display:block;margin-left:auto;margin-right:auto" />
    <h1 style="color:#ffffff;margin:0 0 16px;font-size:22px;font-family:'Montserrat',Arial,sans-serif;font-weight:600">${title}</h1>
    <div style="height:3px;background:linear-gradient(90deg,#ff00ff,#00d4ff);border-radius:2px"></div>
  </div>`;
}

// ── Email footer helper with WhatsApp + links ─────────────────────
function emailFooter(): string {
  const baseUrl = process.env.BASE_URL || 'http://localhost:3000';
  return `<div style="background:#0a0a0a;padding:28px 24px 20px;text-align:center;font-family:'Montserrat',Arial,sans-serif;border-top:2px solid #1a1a2e">
    <img src="${baseUrl}/images/preyone-logo-mainInverse.png" alt="Preyone" style="max-width:120px;height:auto;margin-bottom:16px;display:block;margin-left:auto;margin-right:auto" />
    <div style="margin-bottom:16px">
      <a href="https://wa.me/263771327202" style="display:inline-block;background:linear-gradient(135deg,#25D366,#128C7E);color:#ffffff;padding:10px 28px;border-radius:50px;text-decoration:none;font-size:13px;font-weight:700;box-shadow:0 4px 14px rgba(37,211,102,0.3)">Chat on WhatsApp</a>
    </div>
    <p style="margin:0 0 12px;font-size:13px;color:#94a3b8">
      <a href="mailto:support@preyone.com" style="color:#71ff2f;text-decoration:none;font-weight:600">support@preyone.com</a>
      <span style="color:#334155;margin:0 8px">|</span>
      <a href="tel:+263771327202" style="color:#13d8ff;text-decoration:none;font-weight:600">+263 771 327 202</a>
    </p>
    <div style="margin-bottom:14px;font-size:12px;color:#475569">
      <a href="${baseUrl}/terms.html" style="color:#13d8ff;text-decoration:none;margin:0 10px;font-weight:500">Terms of Service</a>
      <span style="color:#334155">•</span>
      <a href="https://www.preyone.com" style="color:#71ff2f;text-decoration:none;margin:0 10px;font-weight:500">Main Website</a>
      <span style="color:#334155">•</span>
      <a href="${baseUrl}" style="color:#8b4dff;text-decoration:none;margin:0 10px;font-weight:500">WiFi Portal</a>
    </div>
    <div style="height:2px;background:linear-gradient(90deg,#71ff2f,#13d8ff,#8b4dff);border-radius:2px;margin-bottom:14px;max-width:300px;margin-left:auto;margin-right:auto"></div>
    <p style="margin:0;font-size:11px;color:#475569">&copy; ${new Date().getFullYear()} Preyone Enterprises. All rights reserved.</p>
    <p style="margin:6px 0 0;font-size:10px;color:#334155;font-style:italic;letter-spacing:0.3px">Innovating with IT Excellence, Driven by Faith, Growing Beyond Boundaries.</p>
  </div>`;
}

// ── Generic email helper ──────────────────────────────────────────────

/**
 * One sender identity for every transactional message. Mail clients show the
 * display name, so this is always "Preyone Enterprises" regardless of which
 * app (invoice, POS, WiFi, Starlink, admin) triggered the message. The
 * envelope address is the verified SMTP_FROM mailbox so SPF/DKIM alignment
 * stays on support@preyone.com.
 */
const TRANSACTIONAL_FROM_NAME = 'Preyone Enterprises';

function senderAddress(): string {
  const configured = String(process.env.SMTP_FROM || '').trim();
  const bracketed = /<([^>]+)>/.exec(configured)?.[1]?.trim();
  if (bracketed) return bracketed;
  if (/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(configured)) return configured;
  return 'support@preyone.com';
}

export async function sendMail(
  to: string,
  subject: string,
  html: string,
  _fromName?: string,
  _fromEmail?: string,
  attachments?: Array<{ filename: string; content: Buffer; cid?: string }>,
  headers?: Record<string, string>,
  text?: string
): Promise<boolean> {
  const t = getTransporter();
  if (!t) {
    console.log('[NOTIFICATION] Email not sent (SMTP not configured). To:', to);
    return false;
  }
  // Per-call fromName/fromEmail are kept in the signature for compatibility
  // but deliberately ignored: every message must present the same brand and
  // the same verified mailbox.
  const from = `"${TRANSACTIONAL_FROM_NAME}" <${senderAddress()}>`;
  try {
    const info = await t.sendMail({ from, to, subject, html, text, attachments, headers });
    // The relay's response is the only proof of acceptance we get (the SMTP
    // command succeeding is not delivery). Log it so a future "no email"
    // report can be traced to the exact relay message instead of guesswork.
    const response = (info as { response?: string } | undefined)?.response;
    console.log('[NOTIFICATION] Email sent to', to, '-', subject, response ? `- ${response}` : '');
    return true;
  } catch (err) {
    console.error('[NOTIFICATION] Email send failed:', err);
    return false;
  }
}

// ── Emerald invoicing / POS email shell ───────────────────────────────
//
// The WiFi and admin mails predate the invoicing brand and use the original
// green/cyan skin. Every invoice or POS notification goes through this shell
// instead: deep emerald glass, the house mark, one clear action, and the same
// table-based markup that survives Gmail and Outlook.

const EMERALD = {
  ink: '#050b08',
  panel: '#0a1410',
  panelSoft: '#0d1c16',
  line: '#173a2c',
  accent: '#34d399',
  accentStrong: '#10b981',
  accentDeep: '#047857',
  cyan: '#00f0ff',
  text: '#eafff7',
  muted: '#93b8aa',
  dim: '#647d72',
};

function appBaseUrl(app: 'invoice' | 'pos' | 'admin' | 'wifi' | 'starlink' = 'invoice'): string {
  if (app === 'invoice') {
    return (process.env.INVOICE_BASE_URL || 'https://invoice.preyone.com').replace(/\/$/, '');
  }
  if (app === 'pos') {
    return (process.env.POS_BASE_URL || 'https://pos.preyone.com').replace(/\/$/, '');
  }
  if (app === 'admin') {
    return (process.env.ADMIN_BASE_URL || process.env.BASE_URL || 'https://admin.preyone.com').replace(/\/$/, '');
  }
  return (process.env.BASE_URL || 'https://preyone.com').replace(/\/$/, '');
}

function escapeEmailHtml(value: unknown): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function emeraldDetails(rows: Array<[string, string]>): string {
  if (rows.length === 0) return '';
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%;border-collapse:separate;background:${EMERALD.panelSoft};border:1px solid ${EMERALD.line};border-radius:14px;margin:18px 0">
    ${rows
      .map(
        ([label, value]) => `<tr>
          <td style="padding:10px 14px;font-family:'Segoe UI',Arial,sans-serif;font-size:12px;line-height:1.45;color:${EMERALD.muted};border-bottom:1px solid ${EMERALD.line};width:38%;vertical-align:top">${escapeEmailHtml(
            label
          )}</td>
          <td style="padding:10px 14px;font-family:'Segoe UI',Arial,sans-serif;font-size:13px;line-height:1.45;color:${EMERALD.text};border-bottom:1px solid ${EMERALD.line};font-weight:600;word-break:break-word">${value}</td>
        </tr>`
      )
      .join('')}
  </table>`;
}

/**
 * Additive subscription-receipt summary. Built with the deep emerald bar used
 * on invoice.preyone.com; only this receipt calls it, so every other mail that
 * goes through buildEmeraldEmail keeps its existing markup. Numeric cells use
 * tabular numerals so the paid amount stays aligned in Gmail/Outlook too.
 */
export function buildSubscriptionReceiptSummary(opts: {
  invoiceNumber: string;
  amount: string;
  paid: string;
  reference: string;
}): string {
  const sans = "'Segoe UI',-apple-system,BlinkMacSystemFont,Roboto,Arial,sans-serif";
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%;border-collapse:separate;margin:16px 0 0">
    <tr><td style="padding:12px 14px 10px;background:${EMERALD.panelSoft};border:1px solid #D1FAE5;border-bottom:0;border-radius:12px 12px 0 0">
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr>
        <td style="font-family:${sans};font-size:10px;font-weight:700;letter-spacing:1.8px;color:#34d399">TAX INVOICE<br><span style="font-size:12px;letter-spacing:0.2px;color:${EMERALD.text}">${escapeEmailHtml(opts.invoiceNumber)}</span></td>
        <td align="right" style="font-family:${sans}"><span style="display:inline-block;padding:4px 10px;border:1px solid #34d399;border-radius:3px;font-size:10px;font-weight:700;letter-spacing:2px;color:#34d399">PAID</span></td>
      </tr></table>
    </td></tr>
    <tr><td style="background:#047857;padding:12px 14px">
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr>
        <td style="font-family:${sans};font-size:10px;font-weight:700;letter-spacing:1.4px;color:#D1FAE5">TOTAL PAID (USD)</td>
        <td align="right" style="font-family:${sans};font-size:16px;font-weight:700;color:#ffffff;white-space:nowrap;font-variant-numeric:tabular-nums">${escapeEmailHtml(opts.amount)}</td>
      </tr></table>
    </td></tr>
    <tr><td style="padding:10px 14px;background:${EMERALD.panelSoft};border:1px solid #D1FAE5;border-top:0;border-radius:0 0 12px 12px;font-family:${sans};font-size:10px;line-height:1.5;color:${EMERALD.dim};word-break:break-word">Payment reference: <strong style="color:${EMERALD.muted};font-weight:600">${escapeEmailHtml(opts.reference)}</strong> &nbsp;·&nbsp; Paid ${escapeEmailHtml(opts.paid)}</td></tr>
  </table>`;
}

function emeraldButton(label: string, url: string, secondary = false): string {
  const bg = secondary
    ? `background:${EMERALD.panelSoft};border:1px solid ${EMERALD.line};color:${EMERALD.accent}`
    : `background:${EMERALD.accentDeep};background-image:linear-gradient(135deg,${EMERALD.accentDeep},${EMERALD.accentStrong});border:1px solid ${EMERALD.accentStrong};color:#03110b`;
  return `<table role="presentation" cellpadding="0" cellspacing="0" border="0" align="center" style="margin:8px auto">
    <tr><td align="center" style="border-radius:11px;${bg}">
      <a href="${escapeEmailHtml(url)}" target="_blank" style="display:inline-block;padding:13px 30px;font-family:'Segoe UI',Arial,sans-serif;font-size:14px;line-height:1;font-weight:700;text-decoration:none;border-radius:11px;color:${secondary ? EMERALD.accent : '#03110b'}">${escapeEmailHtml(
        label
      )}</a>
    </td></tr>
  </table>`;
}

export function buildEmeraldEmail(opts: {
  title: string;
  eyebrow?: string;
  preheader?: string;
  bodyHtml: string;
  details?: Array<[string, string]>;
  cta?: { label: string; url: string };
  secondaryCta?: { label: string; url: string };
  noteHtml?: string;
  footerNote?: string;
}): string {
  const invoiceUrl = appBaseUrl('invoice');
  const posUrl = appBaseUrl('pos');
  // Same logo pair the admin.console templates use: the horizontal Preyone
  // wordmark in the header and the square house mark in the footer. Using the
  // square footer mark in the header was the bug.
  const headerLogo = `${appBaseUrl('invoice')}/images/preyonenoneglow-logo-zoom-800.png`;
  const footerLogo = `${appBaseUrl('invoice')}/images/preyonelogomainzw-email.png`;
  const sans = "'Segoe UI',-apple-system,BlinkMacSystemFont,Roboto,Arial,sans-serif";
  const eyebrow = opts.eyebrow || 'Preyone Invoice & POS';
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width,initial-scale=1">
  <meta name="color-scheme" content="dark">
  <meta name="supported-color-schemes" content="dark">
  <title>${escapeEmailHtml(opts.title)}</title>
</head>
<body style="margin:0;padding:0;background:${EMERALD.ink};-webkit-text-size-adjust:100%;-ms-text-size-adjust:100%">
  ${opts.preheader ? `<div style="display:none;max-height:0;overflow:hidden;opacity:0;color:transparent">${escapeEmailHtml(opts.preheader)}</div>` : ''}
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="background:${EMERALD.ink}">
    <tr><td align="center" style="padding:38px 16px">
      <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="max-width:540px;width:100%">
        <tr><td style="background:${EMERALD.panel};border:1px solid ${EMERALD.line};border-radius:18px;overflow:hidden">
          <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0">
            <tr><td align="center" style="padding:30px 28px 2px">
              <img src="${headerLogo}" width="190" alt="Preyone" style="display:block;width:190px;max-width:100%;height:auto;border:0;outline:none;text-decoration:none">
            </td></tr>
            <tr><td align="center" style="padding:14px 28px 0">
              <div style="font-family:${sans};font-size:10px;font-weight:700;letter-spacing:2.4px;text-transform:uppercase;color:${EMERALD.accent}">${escapeEmailHtml(
                eyebrow
              )}</div>
            </td></tr>
            <tr><td align="center" style="padding:10px 28px 0">
              <h1 style="margin:0;font-family:${sans};font-size:24px;line-height:1.3;font-weight:700;color:${EMERALD.text};letter-spacing:-0.2px">${escapeEmailHtml(
                opts.title
              )}</h1>
            </td></tr>
            <tr><td align="center" style="padding:16px 28px 0">
              <table role="presentation" width="180" cellpadding="0" cellspacing="0" border="0" style="width:180px;margin:0 auto;border-collapse:collapse">
                <tr><td style="height:3px;line-height:3px;font-size:0;background:linear-gradient(90deg,${EMERALD.accentDeep},${EMERALD.accent},${EMERALD.cyan});border-radius:3px">&nbsp;</td></tr>
              </table>
            </td></tr>
          </table>
          <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0">
            <tr><td style="padding:18px 30px 0;font-family:${sans};font-size:15px;line-height:1.65;color:${EMERALD.muted}">
              ${opts.bodyHtml}
            </td></tr>
          </table>
          ${opts.details ? `<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0"><tr><td style="padding:0 30px">${emeraldDetails(
            opts.details
          )}</td></tr></table>` : ''}
          ${
            opts.cta
              ? `<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0"><tr><td align="center" style="padding:8px 30px 0">${emeraldButton(
                  opts.cta.label,
                  opts.cta.url
                )}${
                  opts.secondaryCta
                    ? `${emeraldButton(opts.secondaryCta.label, opts.secondaryCta.url, true)}`
                    : ''
                }</td></tr></table>`
              : ''
          }
          ${
            opts.noteHtml
              ? `<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0"><tr><td style="padding:10px 30px 0;font-family:${sans};font-size:12px;line-height:1.6;color:${EMERALD.dim};text-align:center">${opts.noteHtml}</td></tr></table>`
              : ''
          }
          <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0">
            <tr><td style="padding:26px 30px 0"><table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0"><tr><td style="border-top:1px solid ${EMERALD.line};font-size:1px;line-height:1px">&nbsp;</td></tr></table></td></tr>
          </table>
          <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0">
            <tr><td align="center" style="padding:20px 30px 2px">
              <img src="${footerLogo}" width="120" alt="Preyone Enterprises" style="display:block;width:120px;max-width:100%;height:auto;border:0;outline:none;text-decoration:none">
            </td></tr>
            <tr><td align="center" style="padding:10px 30px 4px;font-family:${sans};font-size:12px;line-height:1.7;color:${EMERALD.dim}">
              <a href="${invoiceUrl}" style="color:${EMERALD.accent};text-decoration:none">Invoice</a>
              <span style="color:${EMERALD.line}">&nbsp;|&nbsp;</span>
              <a href="${posUrl}" style="color:${EMERALD.accent};text-decoration:none">POS</a>
              <span style="color:${EMERALD.line}">&nbsp;|&nbsp;</span>
              <a href="mailto:support@preyone.com" style="color:${EMERALD.accent};text-decoration:none">support@preyone.com</a>
            </td></tr>
            <tr><td align="center" style="padding:6px 30px 0">
              <a href="https://wa.me/263771327202" style="display:inline-block;background:${EMERALD.accentDeep};color:#ffffff;padding:10px 24px;border-radius:8px;text-decoration:none;font-family:${sans};font-size:12px;font-weight:700;letter-spacing:0.02em">Chat on WhatsApp</a>
            </td></tr>
            <tr><td align="center" style="padding:16px 30px 24px;font-family:${sans};font-size:11px;line-height:1.7;color:${EMERALD.dim}">
              ${escapeEmailHtml(opts.footerNote || 'Preyone Invoice & POS · Connecting People. Powering Business.')}<br>
              &copy; ${new Date().getFullYear()} Preyone Enterprises. All rights reserved.
            </td></tr>
          </table>
        </td></tr>
      </table>
    </td></tr>
  </table>
</body>
</html>`;
}

// ── Admin console email shell ────────────────────────────────────────
//
// One table-based, inline-styled shell for every admin-console message:
// account lifecycle, sign-in OTP, password notices and cash handover.
// Obsidian surfaces (#07080f / #0e101c), electric magenta-violet accents
// (#c026d3 / #e879f9) and a single emerald live/approved signal (#10b981).
// Gmail and Outlook strip <style> blocks and flex/grid, so every layout rule
// is inline and every alignment is a table cell. Existing copy, codes,
// figures and links are passed in unchanged by the callers below.

const ADMIN_MAIL = {
  ink: '#07080f',
  panel: '#0e101c',
  panelSoft: '#121425',
  line: '#23263a',
  lineSoft: '#1a1d2c',
  magenta: '#c026d3',
  fuchsia: '#e879f9',
  violet: '#8b5cf6',
  emerald: '#10b981',
  emeraldSoft: '#34d399',
  cyan: '#22d3ee',
  text: '#f5f3ff',
  muted: '#a9a6c2',
  dim: '#71718c',
  danger: '#fb7185',
} as const;

const ADMIN_MAIL_SANS = "'Segoe UI',-apple-system,BlinkMacSystemFont,Roboto,Arial,sans-serif";
const ADMIN_MAIL_MONO = "'SFMono-Regular',Consolas,'Liberation Mono',Menlo,monospace";

type AdminMailTone = 'magenta' | 'emerald' | 'violet' | 'danger';

function adminToneColors(tone: AdminMailTone): { fg: string; bg: string; border: string } {
  switch (tone) {
    case 'emerald':
      return { fg: '#6ee7b7', bg: 'rgba(16,185,129,0.12)', border: 'rgba(16,185,129,0.38)' };
    case 'danger':
      return { fg: '#fda4af', bg: 'rgba(251,113,133,0.12)', border: 'rgba(251,113,133,0.38)' };
    case 'violet':
      return { fg: '#c4b5fd', bg: 'rgba(139,92,246,0.14)', border: 'rgba(139,92,246,0.4)' };
    default:
      return { fg: '#f0abfc', bg: 'rgba(192,38,211,0.14)', border: 'rgba(232,121,249,0.4)' };
  }
}

function adminDetailsTable(rows: Array<[string, string]>): string {
  if (rows.length === 0) return '';
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%;border-collapse:separate;background:${ADMIN_MAIL.panelSoft};border:1px solid ${ADMIN_MAIL.line};border-radius:14px;margin:18px 0">
    ${rows
      .map(
        ([label, value]) => `<tr>
          <td style="padding:10px 14px;font-family:${ADMIN_MAIL_SANS};font-size:12px;line-height:1.45;color:${ADMIN_MAIL.dim};border-bottom:1px solid ${ADMIN_MAIL.line};width:38%;vertical-align:top">${escapeEmailHtml(
            label
          )}</td>
          <td style="padding:10px 14px;font-family:${ADMIN_MAIL_SANS};font-size:13px;line-height:1.45;color:${ADMIN_MAIL.text};border-bottom:1px solid ${ADMIN_MAIL.line};font-weight:600;word-break:break-word">${value}</td>
        </tr>`
      )
      .join('')}
  </table>`;
}

function adminButton(label: string, url: string, tone: 'primary' | 'secondary' | 'danger' = 'primary'): string {
  const styles =
    tone === 'primary'
      ? `background:${ADMIN_MAIL.magenta};background-image:linear-gradient(135deg,${ADMIN_MAIL.magenta},${ADMIN_MAIL.fuchsia});border:1px solid ${ADMIN_MAIL.fuchsia};color:#170019`
      : tone === 'danger'
        ? `background:rgba(251,113,133,0.12);border:1px solid rgba(251,113,133,0.5);color:#fda4af`
        : `background:${ADMIN_MAIL.panelSoft};border:1px solid ${ADMIN_MAIL.line};color:${ADMIN_MAIL.fuchsia}`;
  return `<table role="presentation" cellpadding="0" cellspacing="0" border="0" align="center" style="margin:8px auto">
    <tr><td align="center" style="border-radius:11px;${styles}">
      <a href="${escapeEmailHtml(url)}" target="_blank" style="display:inline-block;padding:13px 30px;font-family:${ADMIN_MAIL_SANS};font-size:14px;line-height:1;font-weight:700;text-decoration:none;border-radius:11px;color:${
        tone === 'primary' ? '#170019' : tone === 'danger' ? '#fda4af' : ADMIN_MAIL.fuchsia
      }">${escapeEmailHtml(label)}</a>
    </td></tr>
  </table>`;
}

function adminCodeBlock(code: string, caption?: string): string {
  // Keep the code as one contiguous text node in a single element: Gmail's
  // native OTP detector appears to want one unbroken digit run next to the
  // word "code", so no per-digit spans, cells, or spacers. Letter-spacing
  // supplies the spaced-out look without splitting the text.
  return `<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="margin:20px 0 8px;background:${ADMIN_MAIL.panelSoft};border:1px solid ${ADMIN_MAIL.line};border-radius:14px">
    <tr><td style="height:2px;line-height:2px;font-size:0;background:${ADMIN_MAIL.magenta};background-image:linear-gradient(90deg,${ADMIN_MAIL.magenta},${ADMIN_MAIL.fuchsia},${ADMIN_MAIL.cyan});border-radius:14px 14px 0 0">&nbsp;</td></tr>
    <tr><td align="center" style="padding:20px 14px 22px">
      <div style="font-family:${ADMIN_MAIL_SANS};font-size:10px;line-height:1.4;font-weight:700;letter-spacing:2.2px;text-transform:uppercase;color:${ADMIN_MAIL.fuchsia}">Your verification code:</div>
      <div style="margin:16px auto 0;padding:10px 10px 10px 20px;display:inline-block;background:#171a2e;border:1px solid #3a3560;border-radius:12px;font-family:${ADMIN_MAIL_MONO};font-size:34px;line-height:1.15;font-weight:700;letter-spacing:10px;color:${ADMIN_MAIL.text};text-align:center;white-space:nowrap;-webkit-user-select:all;user-select:all">${escapeEmailHtml(code)}</div>
    </td></tr>
  </table>
  ${caption ? `<p style="margin:0;text-align:center;font-size:12px;line-height:1.5;color:${ADMIN_MAIL.dim}">${caption}</p>` : ''}`;
}

function adminAmountBlock(opts: {
  label: string;
  value: string;
  meta?: string;
  badge?: { label: string; tone: AdminMailTone };
}): string {
  const badge = opts.badge ? adminToneColors(opts.badge.tone) : null;
  return `<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="margin:20px 0 4px;background:${ADMIN_MAIL.panelSoft};border:1px solid ${ADMIN_MAIL.line};border-radius:14px">
    <tr><td align="center" style="padding:22px 18px 20px;font-family:${ADMIN_MAIL_SANS}">
      <div style="font-size:10px;line-height:1.4;letter-spacing:1.8px;text-transform:uppercase;color:${ADMIN_MAIL.dim};font-weight:700">${escapeEmailHtml(
        opts.label
      )}</div>
      <div style="margin-top:6px;font-size:34px;line-height:1.05;font-weight:700;color:${ADMIN_MAIL.text};font-variant-numeric:tabular-nums">${escapeEmailHtml(
        opts.value
      )}</div>
      ${
        opts.meta
          ? `<div style="margin-top:8px;font-size:11px;line-height:1.5;color:${ADMIN_MAIL.muted}">${escapeEmailHtml(opts.meta)}</div>`
          : ''
      }
      ${
        badge
          ? `<div style="margin-top:12px"><span style="display:inline-block;padding:5px 12px;border-radius:999px;background:${badge.bg};border:1px solid ${badge.border};color:${badge.fg};font-size:10px;font-weight:700;letter-spacing:1.4px;text-transform:uppercase">${escapeEmailHtml(
              opts.badge!.label
            )}</span></div>`
          : ''
      }
    </td></tr>
  </table>`;
}

export function buildAdminEmail(opts: {
  title: string;
  eyebrow?: string;
  preheader?: string;
  status?: { label: string; tone?: AdminMailTone };
  bodyHtml: string;
  details?: Array<[string, string]>;
  code?: { value: string; caption?: string };
  amount?: { label: string; value: string; meta?: string; badge?: { label: string; tone: AdminMailTone } };
  cta?: { label: string; url: string; tone?: 'primary' | 'secondary' | 'danger' };
  secondaryCta?: { label: string; url: string; tone?: 'primary' | 'secondary' | 'danger' };
  noteHtml?: string;
  footerNote?: string;
  /**
   * One-time-code mail: keep the footer free of phone/WhatsApp digit runs so
   * the OTP is the only number a mail client's native code detector sees.
   */
  otpSafe?: boolean;
  /**
   * 'minimal' drops the per-app links (Admin Console, Invoice & POS, WiFi...)
   * and the contact block from the footer. Used by support mail, which is not
   * tied to one product and can simply be replied to.
   */
  footer?: 'full' | 'minimal';
}): string {
  const adminUrl = appBaseUrl('admin');
  const wifiUrl = (process.env.BASE_URL || 'https://wifi.preyone.com').replace(/\/$/, '');
  const invoiceUrl = appBaseUrl('invoice');
  // PNG only — Gmail and Outlook do not render WebP.
  const headerLogo = `${adminUrl}/images/preyonenoneglow-logo-zoom-800.png`;
  const footerMark = `${adminUrl}/images/preyonelogomainzw-email.png`;
  const status = opts.status ? adminToneColors(opts.status.tone || 'magenta') : null;
  const jsonLd = JSON.stringify({
    '@context': 'https://schema.org',
    '@type': 'EmailMessage',
    name: opts.title,
    description: opts.preheader || opts.title,
    publisher: { '@type': 'Organization', name: 'Preyone' },
  }).replace(/</g, '\\u003c');
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width,initial-scale=1">
  <meta name="color-scheme" content="dark">
  <meta name="supported-color-schemes" content="dark">
  <title>${escapeEmailHtml(opts.title)}</title>
  <script type="application/ld+json">${jsonLd}</script>
</head>
<body style="margin:0;padding:0;background:${ADMIN_MAIL.ink};-webkit-text-size-adjust:100%;-ms-text-size-adjust:100%">${
    opts.preheader
      ? `<div style="display:none;max-height:0;max-width:0;opacity:0;overflow:hidden;color:transparent;mso-hide:all">${escapeEmailHtml(opts.preheader)}</div>`
      : ''
  }
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="width:100%;background:${ADMIN_MAIL.ink}">
    <tr><td align="center" style="padding:38px 16px">
      <!--[if mso]><table role="presentation" width="560" cellspacing="0" cellpadding="0" border="0" align="center"><tr><td><![endif]-->
      <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="max-width:560px;width:100%">
        <tr><td style="background:${ADMIN_MAIL.panel};border:1px solid ${ADMIN_MAIL.line};border-radius:18px;overflow:hidden">
          <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0">
            <tr><td style="height:3px;line-height:3px;font-size:0;background:${ADMIN_MAIL.magenta};background-image:linear-gradient(90deg,${ADMIN_MAIL.magenta},${ADMIN_MAIL.fuchsia},${ADMIN_MAIL.emerald})">&nbsp;</td></tr>
          </table>
          <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0">
            <tr><td align="center" style="padding:30px 28px 2px">
              <img src="${headerLogo}" width="190" alt="Preyone" style="display:block;width:190px;max-width:100%;height:auto;border:0;outline:none;text-decoration:none">
            </td></tr>
            <tr><td align="center" style="padding:14px 28px 0">
              <div style="font-family:${ADMIN_MAIL_SANS};font-size:10px;font-weight:700;letter-spacing:2.4px;text-transform:uppercase;color:${ADMIN_MAIL.fuchsia}">${escapeEmailHtml(
                opts.eyebrow || 'Preyone Admin Console'
              )}</div>
            </td></tr>
            <tr><td align="center" style="padding:10px 28px 0">
              <h1 style="margin:0;font-family:${ADMIN_MAIL_SANS};font-size:24px;line-height:1.3;font-weight:700;color:${ADMIN_MAIL.text};letter-spacing:-0.2px">${escapeEmailHtml(
                opts.title
              )}</h1>
            </td></tr>
            ${
              status
                ? `<tr><td align="center" style="padding:12px 28px 0"><span style="display:inline-block;padding:5px 12px;border-radius:999px;background:${status.bg};border:1px solid ${status.border};color:${status.fg};font-family:${ADMIN_MAIL_SANS};font-size:10px;font-weight:700;letter-spacing:1.6px;text-transform:uppercase">${escapeEmailHtml(
                    opts.status!.label
                  )}</span></td></tr>`
                : ''
            }
            <tr><td align="center" style="padding:16px 28px 0">
              <table role="presentation" width="180" cellpadding="0" cellspacing="0" border="0" style="width:180px;margin:0 auto;border-collapse:collapse">
                <tr><td style="height:3px;line-height:3px;font-size:0;background:${ADMIN_MAIL.magenta};background-image:linear-gradient(90deg,${ADMIN_MAIL.magenta},${ADMIN_MAIL.fuchsia},${ADMIN_MAIL.emerald});border-radius:3px">&nbsp;</td></tr>
              </table>
            </td></tr>
          </table>
          <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0">
            <tr><td style="padding:18px 30px 0;font-family:${ADMIN_MAIL_SANS};font-size:15px;line-height:1.65;color:${ADMIN_MAIL.muted}">
              ${opts.bodyHtml}
            </td></tr>
          </table>
          ${opts.amount ? `<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0"><tr><td style="padding:0 30px">${adminAmountBlock(opts.amount)}</td></tr></table>` : ''}
          ${opts.code ? `<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0"><tr><td style="padding:0 22px">${adminCodeBlock(opts.code.value, opts.code.caption)}</td></tr></table>` : ''}
          ${opts.details ? `<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0"><tr><td style="padding:0 30px">${adminDetailsTable(opts.details)}</td></tr></table>` : ''}
          ${
            opts.cta
              ? `<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0"><tr><td align="center" style="padding:8px 30px 0">${adminButton(
                  opts.cta.label,
                  opts.cta.url,
                  opts.cta.tone
                )}${
                  opts.secondaryCta
                    ? `${adminButton(opts.secondaryCta.label, opts.secondaryCta.url, opts.secondaryCta.tone || 'secondary')}`
                    : ''
                }</td></tr></table>`
              : ''
          }
          ${
            opts.noteHtml
              ? `<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0"><tr><td style="padding:10px 30px 0;font-family:${ADMIN_MAIL_SANS};font-size:12px;line-height:1.6;color:${ADMIN_MAIL.dim};text-align:center">${opts.noteHtml}</td></tr></table>`
              : ''
          }
          <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0">
            <tr><td style="padding:26px 30px 0"><table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0"><tr><td style="border-top:1px solid ${ADMIN_MAIL.line};font-size:1px;line-height:1px">&nbsp;</td></tr></table></td></tr>
          </table>
          <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0">
            <tr><td align="center" style="padding:20px 30px 2px">
              <img src="${footerMark}" width="120" alt="Preyone Enterprises" style="display:block;width:120px;max-width:100%;height:auto;border:0;outline:none;text-decoration:none">
            </td></tr>
            <tr><td align="center" style="padding:10px 30px 4px;font-family:${ADMIN_MAIL_SANS};font-size:12px;line-height:1.8;color:${ADMIN_MAIL.dim}">
              ${
                opts.footer === 'minimal'
                  ? `<a href="https://pos.preyone.com" style="display:inline-block;margin:3px 5px;padding:4px 11px;border-radius:999px;border:1px solid ${ADMIN_MAIL.line};color:${ADMIN_MAIL.fuchsia};text-decoration:none">Preyone POS</a>
              <a href="https://homeautomate.preyone.com" style="display:inline-block;margin:3px 5px;padding:4px 11px;border-radius:999px;border:1px solid ${ADMIN_MAIL.line};color:${ADMIN_MAIL.fuchsia};text-decoration:none">Preyone Home Automation</a>
              <a href="https://www.preyone.com" style="display:inline-block;margin:3px 5px;padding:4px 11px;border-radius:999px;border:1px solid ${ADMIN_MAIL.line};color:${ADMIN_MAIL.fuchsia};text-decoration:none">Preyone</a>`
                  : `<a href="${adminUrl}/" style="color:${ADMIN_MAIL.fuchsia};text-decoration:none">Admin Console</a>
              <span style="color:${ADMIN_MAIL.line}">&nbsp;|&nbsp;</span>
              <a href="${invoiceUrl}/" style="color:${ADMIN_MAIL.fuchsia};text-decoration:none">Invoice &amp; POS</a>
              <span style="color:${ADMIN_MAIL.line}">&nbsp;|&nbsp;</span>
              <a href="${wifiUrl}/" style="color:${ADMIN_MAIL.fuchsia};text-decoration:none">WiFi Portal</a>
              <span style="color:${ADMIN_MAIL.line}">&nbsp;|&nbsp;</span>
              <a href="https://www.preyone.com" style="color:${ADMIN_MAIL.fuchsia};text-decoration:none">Main Website</a>`
              }
            </td></tr>
            ${
              opts.footer === 'minimal'
                ? ''
                : `<tr><td align="center" style="padding:8px 30px 0;font-family:${ADMIN_MAIL_SANS};font-size:12px;line-height:1.7;color:${ADMIN_MAIL.dim}">
              <a href="mailto:support@preyone.com" style="color:${ADMIN_MAIL.emeraldSoft};text-decoration:none">support@preyone.com</a>${
                opts.otpSafe
                  ? ''
                  : `<span style="color:${ADMIN_MAIL.line}">&nbsp;|&nbsp;</span>
              <a href="tel:+263771327202" style="color:${ADMIN_MAIL.emeraldSoft};text-decoration:none">+263 771 327 202</a>`
              }
              <span style="color:${ADMIN_MAIL.line}">&nbsp;|&nbsp;</span>
              <a href="${wifiUrl}/terms.html" style="color:${ADMIN_MAIL.emeraldSoft};text-decoration:none">Terms of Service</a>
            </td></tr>`
            }
            ${
              opts.otpSafe
                ? ''
                : opts.footer === 'minimal'
                  ? `<tr><td align="center" style="padding:10px 30px 0">
              <a href="https://wa.me/263771327202" style="display:inline-block;background:#25d366;background-image:linear-gradient(135deg,#25d366,#128c7e);color:#ffffff;padding:8px 22px;border-radius:999px;text-decoration:none;font-family:${ADMIN_MAIL_SANS};font-size:11px;font-weight:700;letter-spacing:0.05em;border:1px solid rgba(37,211,102,0.55)">WhatsApp</a>
            </td></tr>`
                  : `<tr><td align="center" style="padding:10px 30px 0">
              <a href="https://wa.me/263771327202" style="display:inline-block;background:${ADMIN_MAIL.magenta};background-image:linear-gradient(135deg,${ADMIN_MAIL.magenta},${ADMIN_MAIL.violet});color:#ffffff;padding:10px 24px;border-radius:8px;text-decoration:none;font-family:${ADMIN_MAIL_SANS};font-size:12px;font-weight:700;letter-spacing:0.02em;border:1px solid ${ADMIN_MAIL.fuchsia}">Chat on WhatsApp</a>
            </td></tr>`
            }
            <tr><td align="center" style="padding:16px 30px 24px;font-family:${ADMIN_MAIL_SANS};font-size:11px;line-height:1.7;color:${ADMIN_MAIL.dim}">
              ${escapeEmailHtml(opts.footerNote || 'Preyone Admin Console · Secure operations')}<br>
              &copy; ${new Date().getFullYear()} Preyone Enterprises. All rights reserved.<br>
              <span style="font-size:10px;color:#4b4b63;font-style:italic;letter-spacing:0.3px">Innovating with IT Excellence, Driven by Faith, Growing Beyond Boundaries.</span>
            </td></tr>
          </table>
        </td></tr>
      </table>
      <!--[if mso]></td></tr></table><![endif]-->
    </td></tr>
  </table>
</body>
</html>`;
}

/**
 * HTML body for a document sent from Invoice/POS with the PDF attached.
 *
 * Email clients are much stricter than the browser preview: div-based shells,
 * gradients and long unbroken contact strings can be cropped or distorted.
 * This keeps the message in a table shell with a real width cap, explicit
 * wrapping and a stacked footer that cannot collide with the content above.
 */
export function buildDocumentEmailHtml(opts: {
  companyName: string;
  label: string;
  docNumber: string;
  bodyText: string;
  total: string;
  balance?: string | null;
  contact?: Array<string | null | undefined>;
}): string {
  const sans = "'Segoe UI',-apple-system,BlinkMacSystemFont,Roboto,Arial,sans-serif";
  const company = escapeEmailHtml(opts.companyName || 'Preyone');
  const label = escapeEmailHtml(opts.label || 'Document');
  const docNumber = escapeEmailHtml(opts.docNumber || '');
  const body = escapeEmailHtml(opts.bodyText || '').replace(/\r?\n/g, '<br/>');
  const total = escapeEmailHtml(opts.total || '');
  const contactLines = (opts.contact || [])
    .map((value) => String(value || '').trim())
    .filter(Boolean)
    .map(
      (value) =>
        `<div style="margin:2px 0;overflow-wrap:anywhere;word-break:break-word">${escapeEmailHtml(
          value
        )}</div>`
    )
    .join('');

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width,initial-scale=1">
  <meta name="x-apple-disable-message-reformatting">
  <title>${label} ${docNumber}</title>
</head>
<body style="margin:0;padding:0;background:#eef7f2;-webkit-text-size-adjust:100%;-ms-text-size-adjust:100%;font-family:${sans};color:#10241c">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%;background:#eef7f2">
    <tr><td align="center" style="padding:24px 12px">
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%;max-width:560px;border:1px solid #d3e5dc;border-radius:14px;overflow:hidden;background:#ffffff">
        <tr><td style="padding:24px 26px;background-color:#04231a;background-image:linear-gradient(100deg,#04231a,#047857 55%,#10b981);color:#ffffff;overflow-wrap:anywhere;word-break:break-word">
          <div style="font-size:11px;line-height:1.4;letter-spacing:.18em;text-transform:uppercase;opacity:.85">${company}</div>
          <div style="margin-top:6px;font-size:22px;line-height:1.3;font-weight:700;overflow-wrap:anywhere;word-break:break-word">${label} ${docNumber}</div>
        </td></tr>
        <tr><td style="padding:24px 26px">
          <div style="font-size:14px;line-height:1.65;color:#10241c;overflow-wrap:anywhere;word-break:break-word">${body}</div>
          <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%;table-layout:fixed;border-collapse:collapse;font-size:14px;margin:18px 0">
            <tr>
              <td style="padding:6px 0;color:#536b60;width:45%">Total</td>
              <td align="right" style="padding:6px 0;font-weight:700;overflow-wrap:anywhere;word-break:break-word">${total}</td>
            </tr>
            ${
              opts.balance
                ? `<tr>
              <td style="padding:6px 0;color:#536b60;width:45%">Balance due</td>
              <td align="right" style="padding:6px 0;font-weight:700;color:#047857;overflow-wrap:anywhere;word-break:break-word">${escapeEmailHtml(
                  opts.balance
                )}</td>
            </tr>`
                : ''
            }
          </table>
          <p style="margin:0;color:#536b60;font-size:13px;line-height:1.6;overflow-wrap:anywhere;word-break:break-word">The ${escapeEmailHtml(
            String(opts.label || 'document').toLowerCase()
          )} PDF is attached.</p>
        </td></tr>
        <tr><td style="padding:16px 26px;background-color:#f3faf6;font-size:12px;line-height:1.6;color:#536b60">
          <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%;border-collapse:collapse">
            <tr><td style="padding:0;font-size:12px;font-weight:700;color:#273f35;overflow-wrap:anywhere;word-break:break-word">${company}</td></tr>
            ${
              contactLines
                ? `<tr><td style="padding:5px 0 0;font-size:12px;line-height:1.6;color:#536b60">${contactLines}</td></tr>`
                : ''
            }
          </table>
        </td></tr>
      </table>
    </td></tr>
  </table>
</body>
</html>`;
}

/** Immediate notice that a payment did not go through, with a retry action. */
export async function sendPaymentFailedEmail(opts: {
  to: string;
  companyName: string;
  amount?: number | null;
  currency?: string | null;
  method?: string | null;
  reference?: string | null;
  reason?: string | null;
  invoiceNumber?: string | null;
}): Promise<boolean> {
  const amount =
    opts.amount != null && Number.isFinite(Number(opts.amount))
      ? `${opts.currency || 'USD'} ${Number(opts.amount).toFixed(2)}`
      : null;
  const html = buildEmeraldEmail({
    title: 'Payment was unsuccessful',
    eyebrow: 'Payment notice',
    preheader: `Your payment for ${opts.companyName} did not go through.`,
    bodyHtml: `<p style="margin:0 0 12px">Hi <strong style="color:${EMERALD.text}">${escapeEmailHtml(
      opts.companyName
    )}</strong>,</p>
      <p style="margin:0">We could not complete your payment. <strong style="color:#fecaca">No money has been taken</strong> for this attempt. You can retry from the Invoice workspace at any time.</p>`,
    details: [
      ['Status', 'Payment unsuccessful'],
      ...(amount ? ([['Amount', escapeEmailHtml(amount)]] as Array<[string, string]>) : []),
      ...(opts.method ? ([['Method', escapeEmailHtml(opts.method)]] as Array<[string, string]>) : []),
      ...(opts.invoiceNumber ? ([['Invoice', escapeEmailHtml(opts.invoiceNumber)]] as Array<[string, string]>) : []),
      ...(opts.reference ? ([['Reference', escapeEmailHtml(opts.reference)]] as Array<[string, string]>) : []),
      ...(opts.reason ? ([['Reason', escapeEmailHtml(opts.reason)]] as Array<[string, string]>) : []),
    ],
    cta: { label: 'Retry payment in Invoice', url: `${appBaseUrl('invoice')}/` },
    noteHtml: 'If your phone was charged but the payment shows as unsuccessful, contact support with the reference above.',
    footerNote: 'Preyone Invoice & POS · payment notice',
  });
  const text = [
    `Payment was unsuccessful for ${opts.companyName}`,
    amount ? `Amount: ${amount}` : '',
    opts.method ? `Method: ${opts.method}` : '',
    opts.invoiceNumber ? `Invoice: ${opts.invoiceNumber}` : '',
    opts.reference ? `Reference: ${opts.reference}` : '',
    opts.reason ? `Reason: ${opts.reason}` : '',
    'No money has been taken for this attempt. Retry in Preyone Invoice.',
    '',
    'Preyone Enterprises · support@preyone.com',
  ]
    .filter(Boolean)
    .join('\n');
  return sendMail(
    opts.to,
    `Payment unsuccessful — ${opts.companyName}`,
    html,
    'Preyone Invoice',
    'support@preyone.com',
    undefined,
    undefined,
    text
  );
}

/** Welcome mail sent at the moment a client tenant is provisioned. */
export async function sendClientProvisionedEmail(opts: {
  to: string;
  ownerName: string;
  companyName: string;
  planName: string;
  durationDays: number;
  expiresAt: Date | string;
  tempPassword: string;
  pin?: string | null;
  tillCode: string;
  accountNumber?: string | null;
}): Promise<boolean> {
  const invoiceUrl = `${appBaseUrl('invoice')}/`;
  const posUrl = `${appBaseUrl('pos')}/`;
  const expires = new Date(opts.expiresAt).toLocaleDateString('en-GB', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
  const html = buildEmeraldEmail({
    title: 'Your Preyone workspace is ready',
    eyebrow: 'Client onboarding',
    preheader: `${opts.companyName} is live on ${opts.planName}.`,
    bodyHtml: `<p style="margin:0 0 12px">Hi <strong style="color:${EMERALD.text}">${escapeEmailHtml(
      opts.ownerName
    )}</strong>,</p>
      <p style="margin:0">Your company has been created in Preyone Invoice and POS. You can sign in immediately with the details below.</p>`,
    details: [
      ['Company', escapeEmailHtml(opts.companyName)],
      ...(opts.accountNumber
        ? ([['Account number', escapeEmailHtml(opts.accountNumber)]] as Array<[string, string]>)
        : []),
      ['Plan', `${escapeEmailHtml(opts.planName)} · ${opts.durationDays} days`],
      ['Access until', escapeEmailHtml(expires)],
      ['Sign-in email', escapeEmailHtml(opts.to)],
      [
        'Temporary password',
        `<span style="font-family:Consolas,monospace;font-size:14px;letter-spacing:0.4px">${escapeEmailHtml(
          opts.tempPassword
        )}</span>`,
      ],
      [
        'Till code',
        `<span style="font-family:Consolas,monospace;font-size:11px;word-break:break-all">${escapeEmailHtml(
          opts.tillCode
        )}</span>`,
      ],
      ...(opts.pin
        ? ([
            [
              'POS PIN',
              `<span style="font-family:Consolas,monospace;font-size:15px;letter-spacing:2px">${escapeEmailHtml(
                opts.pin
              )}</span>`,
            ],
          ] as Array<[string, string]>)
        : []),
    ],
    cta: { label: 'Sign in to Invoice', url: invoiceUrl },
    secondaryCta: { label: 'Open POS', url: posUrl },
    noteHtml:
      'Change the temporary password and POS PIN after your first sign-in. On a new till, enter the till code once under <strong>Company till code</strong>.',
    footerNote: 'Preyone Invoice & POS · secure business workspace',
  });
  const text = [
    `Hi ${opts.ownerName},`,
    '',
    `${opts.companyName} is live on ${opts.planName} for ${opts.durationDays} days (until ${expires}).`,
    `Invoice: ${invoiceUrl}`,
    `POS: ${posUrl}`,
    `Sign-in email: ${opts.to}`,
    opts.accountNumber ? `Account number: ${opts.accountNumber}` : '',
    `Temporary password: ${opts.tempPassword}`,
    opts.pin ? `POS PIN: ${opts.pin}` : '',
    `Till code: ${opts.tillCode}`,
    '',
    'Change the temporary password and POS PIN after your first sign-in.',
    'Preyone Enterprises · support@preyone.com',
  ].join('\n');
  return sendMail(
    opts.to,
    `Welcome to Preyone — ${opts.companyName} is ready`,
    html,
    'Preyone Invoice',
    'support@preyone.com',
    undefined,
    undefined,
    text
  );
}

/** Welcome mail for a staff/cashier account created by a tenant CEO. */
export async function sendStaffWelcomeEmail(opts: {
  to: string;
  fullName: string;
  companyName: string;
  role: string;
  tempPassword: string;
  pin?: string | null;
}): Promise<boolean> {
  const invoiceUrl = `${appBaseUrl('invoice')}/`;
  const posUrl = `${appBaseUrl('pos')}/`;
  const html = buildEmeraldEmail({
    title: 'Your Preyone workspace access',
    eyebrow: 'Team invitation',
    preheader: `${opts.companyName} added you to Preyone Invoice & POS.`,
    bodyHtml: `<p style="margin:0 0 12px">Hi <strong style="color:${EMERALD.text}">${escapeEmailHtml(
      opts.fullName
    )}</strong>,</p>
      <p style="margin:0">${escapeEmailHtml(opts.companyName)} has created a ${escapeEmailHtml(
        opts.role
      )} account for you in Preyone Invoice and POS.</p>`,
    details: [
      ['Company', escapeEmailHtml(opts.companyName)],
      ['Role', escapeEmailHtml(opts.role)],
      ['Sign-in email', escapeEmailHtml(opts.to)],
      [
        'Temporary password',
        `<span style="font-family:Consolas,monospace;font-size:14px;letter-spacing:0.4px">${escapeEmailHtml(
          opts.tempPassword
        )}</span>`,
      ],
      ...(opts.pin
        ? ([['Till PIN', `<span style="font-family:Consolas,monospace">${escapeEmailHtml(opts.pin)}</span>`]] as Array<
            [string, string]
          >)
        : []),
    ],
    cta: { label: 'Sign in to Invoice', url: invoiceUrl },
    secondaryCta: { label: 'Open POS', url: posUrl },
    noteHtml:
      'Change the temporary password after your first sign-in. On a new till, enter the company till code once.',
    footerNote: 'Preyone Invoice & POS · team access',
  });
  const text = [
    `Hi ${opts.fullName},`,
    '',
    `${opts.companyName} added you as ${opts.role} in Preyone Invoice & POS.`,
    `Invoice: ${invoiceUrl}`,
    `POS: ${posUrl}`,
    `Sign-in email: ${opts.to}`,
    `Temporary password: ${opts.tempPassword}`,
    opts.pin ? `Till PIN: ${opts.pin}` : '',
    '',
    'Preyone Enterprises · support@preyone.com',
  ]
    .filter(Boolean)
    .join('\n');
  return sendMail(
    opts.to,
    `Your ${opts.companyName} Preyone workspace access`,
    html,
    'Preyone Invoice',
    'support@preyone.com',
    undefined,
    undefined,
    text
  );
}

/** Proof of tender sent to the cashier and the tenant's managers on shift close. */
export async function sendShiftCloseEmail(opts: {
  to: string;
  storeName: string;
  cashierName: string;
  openedAt: Date | string;
  closedAt: Date | string;
  openingFloat: number;
  expectedCash: number;
  countedCash: number;
  variance: number;
  currency: string;
  totalsByMethod: Array<{ method: string; total: number | string; count: number | string }>;
  notes?: string | null;
  shiftId: string;
}): Promise<boolean> {
  const when = (value: Date | string) =>
    new Date(value).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' });
  const money = (value: number) =>
    `${opts.currency} ${Number(value || 0).toLocaleString('en-US', {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    })}`;
  const methodRows = opts.totalsByMethod
    .map(
      (row) =>
        `<tr><td style="padding:6px 0;color:${EMERALD.muted};font-size:12px;text-transform:capitalize">${escapeEmailHtml(
          row.method
        )}</td><td style="padding:6px 0;text-align:right;color:${EMERALD.text};font-size:12px;font-weight:700">${escapeEmailHtml(
          money(Number(row.total))
        )}</td><td style="padding:6px 0;text-align:right;color:${EMERALD.dim};font-size:11px">${escapeEmailHtml(
          row.count
        )}</td></tr>`
    )
    .join('');
  const varianceColor = Number(opts.variance) === 0 ? EMERALD.accent : Number(opts.variance) < 0 ? '#fca5a5' : '#fbbf24';
  const html = buildEmeraldEmail({
    title: 'Shift closed — proof of tender',
    eyebrow: 'Cash-up receipt',
    preheader: `${opts.cashierName} closed a shift at ${opts.storeName}.`,
    bodyHtml: `<p style="margin:0 0 12px">Hi <strong style="color:${EMERALD.text}">${escapeEmailHtml(
      opts.cashierName
    )}</strong>,</p>
      <p style="margin:0 0 14px">Your shift at ${escapeEmailHtml(
        opts.storeName
      )} has been closed. This is your proof of tender and cash-up record.</p>
      <p style="margin:0 0 6px;font-size:11px;font-weight:700;letter-spacing:0.12em;text-transform:uppercase;color:${EMERALD.accent}">Collections by method</p>
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%;border-collapse:collapse">
        <tr><td style="padding:4px 0;color:${EMERALD.dim};font-size:10px;text-transform:uppercase">Method</td><td style="padding:4px 0;text-align:right;color:${EMERALD.dim};font-size:10px;text-transform:uppercase">Amount</td><td style="padding:4px 0;text-align:right;color:${EMERALD.dim};font-size:10px;text-transform:uppercase">Count</td></tr>
        ${methodRows || `<tr><td colspan="3" style="padding:8px 0;color:${EMERALD.dim};font-size:12px">No payments recorded.</td></tr>`}
      </table>`,
    details: [
      ['Opened', escapeEmailHtml(when(opts.openedAt))],
      ['Closed', escapeEmailHtml(when(opts.closedAt))],
      ['Opening float', escapeEmailHtml(money(opts.openingFloat))],
      ['Cash tendered / counted', escapeEmailHtml(money(opts.countedCash))],
      ['Expected cash', escapeEmailHtml(money(opts.expectedCash))],
      [
        'Variance',
        `<strong style="color:${varianceColor}">${escapeEmailHtml(money(opts.variance))}</strong>`,
      ],
      ...(opts.notes ? ([['Notes', escapeEmailHtml(opts.notes)]] as Array<[string, string]>) : []),
    ],
    cta: { label: 'Open shift history', url: `${appBaseUrl('pos')}/` },
    noteHtml:
      'Keep this email. The same snapshot is stored against the shift and appears in the tenant reports and staff history.',
    footerNote: 'Preyone POS · shift close proof of tender',
  });
  const text = [
    `Shift closed at ${opts.storeName}`,
    `Cashier: ${opts.cashierName}`,
    `Opened: ${when(opts.openedAt)}`,
    `Closed: ${when(opts.closedAt)}`,
    `Opening float: ${money(opts.openingFloat)}`,
    `Cash tendered / counted: ${money(opts.countedCash)}`,
    `Expected cash: ${money(opts.expectedCash)}`,
    `Variance: ${money(opts.variance)}`,
    `Shift: ${opts.shiftId}`,
    'Preyone POS · shift close proof of tender',
  ].join('\n');
  return sendMail(
    opts.to,
    `Shift closed — ${opts.cashierName} — ${money(opts.countedCash)}`,
    html,
    'Preyone POS',
    'support@preyone.com',
    undefined,
    undefined,
    text
  );
}

/** Receipt for a cash or Preyone Payment subscription payment. */
export async function sendSubscriptionPaymentReceiptEmail(opts: {
  to: string;
  companyName: string;
  planName: string;
  amount: number;
  currency: string;
  method: string;
  reference?: string | null;
  paidAt?: Date | string;
  expiresAt: Date | string;
  /** Accounting identity of the tenant and the proof-of-payment invoice. */
  accountNumber?: string | null;
  invoiceNumber?: string | null;
  invoicePdf?: Buffer | null;
  billingName?: string | null;
  billingEmail?: string | null;
  billingPhone?: string | null;
  devices?: number | null;
}): Promise<boolean> {
  const invoiceUrl = `${appBaseUrl('invoice')}/`;
  const posUrl = `${appBaseUrl('pos')}/`;
  const paid = new Date(opts.paidAt || Date.now()).toLocaleString('en-GB', {
    dateStyle: 'medium',
    timeStyle: 'short',
  });
  const expires = new Date(opts.expiresAt).toLocaleDateString('en-GB', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
  const amount = `${opts.currency} ${Number(opts.amount).toFixed(2)}`;
  const html = buildEmeraldEmail({
    title: 'Subscription payment received',
    eyebrow: 'Billing receipt',
    preheader: `${amount} received for ${opts.companyName}.`,
    bodyHtml: `<p style="margin:0 0 12px">Hi <strong style="color:${EMERALD.text}">${escapeEmailHtml(
      opts.companyName
    )}</strong>,</p>
      <p style="margin:0">We have received your subscription payment. Your access is active and the new expiry is shown below.</p>
      ${buildSubscriptionReceiptSummary({
        invoiceNumber: opts.invoiceNumber || 'Attached below',
        amount,
        paid,
        reference: opts.reference || '-',
      })}`,
    details: [
      ['Invoice', escapeEmailHtml(opts.invoiceNumber || 'Attached below')],
      ['Account number', escapeEmailHtml(opts.accountNumber || '-')],
      ['Package', escapeEmailHtml(opts.planName)],
      ['Amount', `<span style="font-variant-numeric:tabular-nums">${escapeEmailHtml(amount)}</span>`],
      ['Payment method', escapeEmailHtml(opts.method)],
      ['Paid', escapeEmailHtml(paid)],
      ['Access Valid Until', escapeEmailHtml(expires)],
      ...(opts.devices
        ? ([['Devices', opts.devices >= 9999 ? 'Unlimited' : String(opts.devices)]] as Array<[string, string]>)
        : []),
      ...(opts.reference ? ([['Reference', escapeEmailHtml(opts.reference)]] as Array<[string, string]>) : []),
    ],
    cta: { label: 'Open Invoice', url: invoiceUrl },
    secondaryCta: { label: 'Open POS', url: posUrl },
    noteHtml: opts.invoicePdf
      ? 'Your Preyone tax invoice is attached as a PDF. Computer-generated proof of payment and subscription invoice.'
      : 'Computer-generated proof of payment and subscription invoice.',
    footerNote: 'Preyone Enterprises · Harare, Zimbabwe · support@preyone.com · +263 771 327 202',
  });
  const text = [
    `Payment received for ${opts.companyName}`,
    opts.invoiceNumber ? `Invoice: ${opts.invoiceNumber}` : '',
    `Account number: ${opts.accountNumber || '-'}`,
    `Package: ${opts.planName}`,
    `Amount: ${amount}`,
    `Payment method: ${opts.method}`,
    `Paid: ${paid}`,
    `Access until: ${expires}`,
    opts.reference ? `Reference: ${opts.reference}` : '',
    opts.invoicePdf ? 'The Preyone tax invoice PDF is attached to this email.' : '',
    'Computer-generated proof of payment and subscription invoice.',
    '',
    'Preyone Enterprises · Harare, Zimbabwe · support@preyone.com · +263 771 327 202',
  ]
    .filter(Boolean)
    .join('\n');
  const attachments = opts.invoicePdf
    ? [{ filename: `${opts.invoiceNumber || 'preyone-invoice'}.pdf`, content: opts.invoicePdf }]
    : undefined;
  return sendMail(
    opts.to,
    `Payment received — Invoice ${opts.invoiceNumber || opts.planName} for ${opts.companyName}`,
    html,
    'Preyone Invoice',
    'support@preyone.com',
    attachments,
    undefined,
    text
  );
}

// ── Admin signup: confirmation to the new user ────────────────────────
export async function sendAdminSignupConfirmation(
  email: string,
  fullName: string,
  role: string,
  approved: boolean,
  verificationToken?: string
): Promise<boolean> {
  const adminUrl = process.env.ADMIN_BASE_URL || process.env.BASE_URL || 'https://admin.preyone.com';
  const verifyUrl = verificationToken ? `${adminUrl}/api/admin/auth/verify-email?token=${verificationToken}` : null;
  const signInUrl = `${adminUrl}/`;

  if (approved) {
    return sendMail(
      email,
      `🎉 Welcome to Preyone — ${role} Account Activated`,
      buildAdminWelcomeHtml(fullName, email, role, 'activated', verifyUrl),
      'Preyone', 'admin@preyone.com'
    );
  }
  return sendMail(
    email,
    `⏳ Your Preyone Staff Account — Pending Approval`,
    buildAdminWelcomeHtml(fullName, email, role, 'pending', verifyUrl),
    'Preyone', 'admin@preyone.com'
  );
}

function buildAdminWelcomeHtml(fullName: string, email: string, role: string, status: 'activated' | 'pending', verifyUrl: string | null): string {
  const isActivated = status === 'activated';
  const safeName = escapeEmailHtml(fullName);
  const safeEmail = escapeEmailHtml(email);
  const safeRole = escapeEmailHtml(role);
  const baseUrl = (process.env.ADMIN_BASE_URL || process.env.BASE_URL || 'https://admin.preyone.com').replace(/\/$/, '');
  const roleTone: AdminMailTone = role === 'CEO' ? 'magenta' : role === 'Manager' ? 'violet' : 'emerald';
  const roleColors = adminToneColors(roleTone);
  const roleBadge = `<span style="display:inline-block;padding:2px 12px;border-radius:100px;font-size:12px;font-weight:600;background:${roleColors.bg};border:1px solid ${roleColors.border};color:${roleColors.fg}">${safeRole}</span>`;

  if (isActivated) {
    return buildAdminEmail({
      title: 'Account Activated',
      eyebrow: 'Preyone Admin Console',
      preheader: `Your ${role} account is ready.`,
      status: { label: 'Activated', tone: 'emerald' },
      bodyHtml: `<p style="margin:0 0 12px">Hi <strong style="color:${ADMIN_MAIL.text}">${safeName}</strong>,</p>
        <p style="margin:0 0 14px">Your <strong style="color:${ADMIN_MAIL.fuchsia}">${safeRole}</strong> account is ready. Please verify your email address to activate your account and gain full access to the <strong style="color:${ADMIN_MAIL.fuchsia}">Preyone Admin Console</strong>.</p>
        <p style="margin:18px 0 8px;font-size:11px;letter-spacing:1.4px;text-transform:uppercase;color:${ADMIN_MAIL.dim};font-weight:700">QUICK LINKS</p>
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%;border-collapse:collapse">
          <tr><td style="padding:3px 0"><a href="${baseUrl}" style="font-size:13px;color:${ADMIN_MAIL.emeraldSoft};text-decoration:none">🔑 Sign In to Admin Console</a></td></tr>
          <tr><td style="padding:3px 0"><a href="${baseUrl}/forgot-password" style="font-size:13px;color:${ADMIN_MAIL.fuchsia};text-decoration:none">🔒 Reset Your Password</a></td></tr>
          <tr><td style="padding:3px 0"><a href="https://www.preyone.com" style="font-size:13px;color:${ADMIN_MAIL.cyan};text-decoration:none">🌐 Preyone Website</a></td></tr>
        </table>
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%;margin:18px 0 0;background:rgba(34,211,238,0.06);border:1px solid rgba(34,211,238,0.16);border-radius:12px">
          <tr><td style="padding:14px 16px">
            <p style="margin:0 0 4px;font-size:13px;color:${ADMIN_MAIL.cyan};font-weight:600">Need help?</p>
            <p style="margin:0;font-size:12px;line-height:1.6;color:${ADMIN_MAIL.muted}">Contact support at <a href="mailto:support@preyone.com" style="color:${ADMIN_MAIL.emeraldSoft};text-decoration:underline">support@preyone.com</a> or call <a href="tel:+263771327202" style="color:${ADMIN_MAIL.fuchsia};text-decoration:none">+263 771 327 202</a></p>
          </td></tr>
        </table>`,
      details: [
        ['Name', safeName],
        ['Email', safeEmail],
        ['Role', roleBadge],
      ],
      cta: verifyUrl ? { label: 'Verify Email Address', url: verifyUrl } : undefined,
      noteHtml: verifyUrl ? 'Link expires in 24 hours' : undefined,
      footerNote: 'Preyone Admin Console · account activated',
    });
  }

  return buildAdminEmail({
    title: 'Staff Account Created',
    eyebrow: 'Preyone Admin Console',
    preheader: 'Your staff account is waiting for final approval.',
    status: { label: 'Pending Approval', tone: 'violet' },
    bodyHtml: `<p style="margin:0 0 8px;font-size:17px;line-height:1.4;color:${ADMIN_MAIL.text};font-weight:700">🎉 Welcome to the Team!</p>
      <p style="margin:0 0 14px">Hi <strong style="color:${ADMIN_MAIL.text}">${safeName}</strong>,</p>
      <p style="margin:0 0 16px">Great news—your staff account has been successfully created! To keep our workspace secure, a Manager or member of our Executive Team just needs to give your account a quick final approval before you can officially sign in.</p>
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%;background:${ADMIN_MAIL.panelSoft};border:1px solid ${ADMIN_MAIL.line};border-radius:12px">
        <tr><td style="padding:16px 18px">
          <p style="margin:0 0 12px;font-size:14px;color:${ADMIN_MAIL.emeraldSoft};font-weight:700">🚀 What happens next?</p>
          <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%;border-collapse:collapse">
            <tr>
              <td style="padding:5px 0;vertical-align:top;width:26px;color:${ADMIN_MAIL.fuchsia};font-weight:700;font-size:14px">1.</td>
              <td style="padding:5px 0;font-size:13px;color:${ADMIN_MAIL.muted};line-height:1.55"><strong style="color:${ADMIN_MAIL.text}">The Review.</strong> Our leadership team is already on it.</td>
            </tr>
            <tr>
              <td style="padding:5px 0;vertical-align:top;width:26px;color:${ADMIN_MAIL.fuchsia};font-weight:700;font-size:14px">2.</td>
              <td style="padding:5px 0;font-size:13px;color:${ADMIN_MAIL.muted};line-height:1.55"><strong style="color:${ADMIN_MAIL.text}">The Notification.</strong> As soon as you're approved, we'll drop a fresh link straight into your inbox.</td>
            </tr>
            <tr>
              <td style="padding:5px 0;vertical-align:top;width:26px;color:${ADMIN_MAIL.fuchsia};font-weight:700;font-size:14px">3.</td>
              <td style="padding:5px 0;font-size:13px;color:${ADMIN_MAIL.muted};line-height:1.55"><strong style="color:${ADMIN_MAIL.text}">The Launch.</strong> You'll set your password, log in, and dive right in.</td>
            </tr>
          </table>
        </td></tr>
      </table>
      ${verifyUrl ? `<p style="margin:18px 0 0;font-size:13px;line-height:1.6;color:${ADMIN_MAIL.muted};text-align:center">While you wait, please verify your email address:</p>` : ''}
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%;margin:18px 0 0;background:rgba(139,92,246,0.08);border:1px solid rgba(139,92,246,0.22);border-radius:12px">
        <tr><td style="padding:14px 16px">
          <p style="margin:0 0 6px;font-size:13px;color:${ADMIN_MAIL.fuchsia};font-weight:600">Need a hand in the meantime?</p>
          <p style="margin:0;font-size:13px;line-height:1.55;color:${ADMIN_MAIL.muted}">If you have any immediate questions or feel there's been a delay, feel free to reach out to our support desk at <a href="mailto:support@preyone.com" style="color:${ADMIN_MAIL.emeraldSoft};text-decoration:underline">support@preyone.com</a>.</p>
        </td></tr>
      </table>
      <p style="margin:20px 0 0;font-size:14px;line-height:1.6;color:${ADMIN_MAIL.muted};text-align:center">We are incredibly excited to have you on board and can't wait to help you get started!</p>
      <p style="margin:16px 0 0;font-size:14px;line-height:1.6;color:${ADMIN_MAIL.text};font-weight:600;text-align:center">Best regards,<br><span style="color:${ADMIN_MAIL.emeraldSoft};font-weight:700">The Preyone Team</span><br><a href="https://www.preyone.com" style="font-size:13px;color:${ADMIN_MAIL.fuchsia};text-decoration:none">www.preyone.com</a></p>`,
    cta: verifyUrl ? { label: 'Verify Email Address', url: verifyUrl } : undefined,
    noteHtml: verifyUrl ? 'Link expires in 24 hours' : undefined,
    footerNote: 'Preyone Admin Console · staff onboarding',
  });
}

// ── Admin approval: notify staff they've been approved ──────────────────
export async function sendAdminApprovedNotification(email: string, fullName: string): Promise<boolean> {
  const safeName = escapeEmailHtml(fullName);
  const html = buildAdminEmail({
    title: "You're Approved!",
    eyebrow: 'Account Approved · Preyone Admin Console',
    preheader: 'Your Preyone staff account has been approved.',
    status: { label: 'Account Approved', tone: 'emerald' },
    bodyHtml: `<p style="margin:0 0 14px">Hi <strong style="color:${ADMIN_MAIL.text}">${safeName}</strong>,</p>
      <p style="margin:0 0 16px">Great news—your staff account has been successfully approved! A Manager or member of our Executive Team has reviewed and authorised your account.</p>
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%;background:${ADMIN_MAIL.panelSoft};border:1px solid ${ADMIN_MAIL.line};border-radius:12px">
        <tr><td style="padding:16px 18px">
          <p style="margin:0 0 12px;font-size:14px;color:${ADMIN_MAIL.emeraldSoft};font-weight:700">🚀 What happens next?</p>
          <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%;border-collapse:collapse">
            <tr>
              <td style="padding:5px 0;vertical-align:top;width:26px;color:${ADMIN_MAIL.fuchsia};font-weight:700;font-size:14px">1.</td>
              <td style="padding:5px 0;font-size:13px;color:${ADMIN_MAIL.muted};line-height:1.55"><strong style="color:${ADMIN_MAIL.text}">The Review.</strong> Our leadership team is already on it.</td>
            </tr>
            <tr>
              <td style="padding:5px 0;vertical-align:top;width:26px;color:${ADMIN_MAIL.fuchsia};font-weight:700;font-size:14px">2.</td>
              <td style="padding:5px 0;font-size:13px;color:${ADMIN_MAIL.muted};line-height:1.55"><strong style="color:${ADMIN_MAIL.text}">The Notification.</strong> As soon as you're approved, we'll drop a fresh link straight into your inbox.</td>
            </tr>
            <tr>
              <td style="padding:5px 0;vertical-align:top;width:26px;color:${ADMIN_MAIL.fuchsia};font-weight:700;font-size:14px">3.</td>
              <td style="padding:5px 0;font-size:13px;color:${ADMIN_MAIL.muted};line-height:1.55"><strong style="color:${ADMIN_MAIL.text}">The Launch.</strong> Log in, and dive right in.</td>
            </tr>
          </table>
        </td></tr>
      </table>
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%;margin:18px 0 0;background:rgba(139,92,246,0.08);border:1px solid rgba(139,92,246,0.22);border-radius:12px">
        <tr><td style="padding:14px 16px">
          <p style="margin:0 0 6px;font-size:13px;color:${ADMIN_MAIL.fuchsia};font-weight:600">Need a hand in the meantime?</p>
          <p style="margin:0;font-size:13px;line-height:1.55;color:${ADMIN_MAIL.muted}">If you have any immediate questions or feel there's been a delay, feel free to reach out to our support desk at <a href="mailto:admin@preyone.com" style="color:${ADMIN_MAIL.emeraldSoft};text-decoration:underline">admin@preyone.com</a>.</p>
        </td></tr>
      </table>
      <p style="margin:20px 0 0;font-size:14px;line-height:1.6;color:${ADMIN_MAIL.muted};text-align:center">We are incredibly excited to have you on board and can't wait to help you get started!</p>
      <p style="margin:16px 0 0;font-size:14px;line-height:1.6;color:${ADMIN_MAIL.text};font-weight:600;text-align:center">Best regards,<br><span style="color:${ADMIN_MAIL.emeraldSoft};font-weight:700">The Preyone Team</span><br><a href="https://admin.preyone.com" style="font-size:13px;color:${ADMIN_MAIL.fuchsia};text-decoration:none">admin.preyone.com</a></p>`,
    cta: { label: 'Sign In to Admin Console', url: 'https://admin.preyone.com' },
    footerNote: 'Preyone Admin Console · account approved',
  });
  return sendMail(email, 'Your Preyone Staff Account Has Been Approved', html, 'Preyone', 'admin@preyone.com');
}

// ── Admin signup: notify CEO/Manager about new Staff ────────────────────
export async function sendAdminSignupNotification(
  staffName: string,
  staffEmail: string
): Promise<boolean> {
  const { rows } = await (await import('../db/pool')).pool.query(
    "SELECT email FROM admin_users WHERE role IN ('CEO','Manager') AND approved = true"
  );
  if (rows.length === 0) {
    console.log('[NOTIFICATION] No admin recipients found for staff signup notification');
    return false;
  }
  const adminEmails: string[] = rows.map((r: any) => r.email);
  const adminUrl = (process.env.ADMIN_BASE_URL || process.env.BASE_URL || 'https://admin.preyone.com').replace(/\/$/, '');
  const html = buildAdminEmail({
    title: 'New Staff Signup',
    eyebrow: 'Preyone Admin Console',
    preheader: `${staffName} is waiting for account approval.`,
    status: { label: 'Approval Required', tone: 'danger' },
    bodyHtml: `<p style="margin:0 0 16px;text-align:center">A new staff member has signed up and needs your approval:</p>`,
    details: [
      ['Name', escapeEmailHtml(staffName)],
      ['Email', `<span style="color:${ADMIN_MAIL.cyan}">${escapeEmailHtml(staffEmail)}</span>`],
    ],
    cta: { label: 'Go to Admin Panel', url: adminUrl },
    noteHtml: 'Log in to the admin panel to approve or reject this account.',
    footerNote: 'Preyone Admin Console · staff approvals',
  });
  for (const email of adminEmails) {
    await sendMail(email, 'New Staff Signup — Pending Approval', html, 'Preyone', 'admin@preyone.com');
  }
  return true;
}

// ── Admin rejection: notify staff their account was declined ──────────
export async function sendAdminRejectedNotification(email: string, fullName: string): Promise<boolean> {
  const safeName = escapeEmailHtml(fullName);
  const html = buildAdminEmail({
    title: 'Application Update',
    eyebrow: 'Application Status · Preyone Admin Console',
    preheader: 'An update on your Preyone staff account application.',
    status: { label: 'Not Approved', tone: 'danger' },
    bodyHtml: `<p style="margin:0 0 14px">Hi <strong style="color:${ADMIN_MAIL.text}">${safeName}</strong>,</p>
      <p style="margin:0 0 16px">Thank you for your interest in joining the Preyone team. After careful review, we are unable to approve your staff account application at this time.</p>
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%;background:rgba(251,113,133,0.06);border:1px solid rgba(251,113,133,0.2);border-radius:12px">
        <tr><td style="padding:16px 18px">
          <p style="margin:0 0 12px;font-size:14px;color:${ADMIN_MAIL.danger};font-weight:700">💡 What you can do</p>
          <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%;border-collapse:collapse">
            <tr>
              <td style="padding:5px 0;vertical-align:top;width:26px;color:${ADMIN_MAIL.fuchsia};font-weight:700;font-size:14px">1.</td>
              <td style="padding:5px 0;font-size:13px;color:${ADMIN_MAIL.muted};line-height:1.55"><strong style="color:${ADMIN_MAIL.text}">Contact Support.</strong> If you believe this was a mistake, reach out to our team for clarification.</td>
            </tr>
            <tr>
              <td style="padding:5px 0;vertical-align:top;width:26px;color:${ADMIN_MAIL.fuchsia};font-weight:700;font-size:14px">2.</td>
              <td style="padding:5px 0;font-size:13px;color:${ADMIN_MAIL.muted};line-height:1.55"><strong style="color:${ADMIN_MAIL.text}">Re-apply.</strong> You may submit a new application in the future.</td>
            </tr>
          </table>
        </td></tr>
      </table>
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%;margin:18px 0 0;background:rgba(139,92,246,0.08);border:1px solid rgba(139,92,246,0.22);border-radius:12px">
        <tr><td style="padding:14px 16px">
          <p style="margin:0 0 6px;font-size:13px;color:${ADMIN_MAIL.fuchsia};font-weight:600">Need more information?</p>
          <p style="margin:0;font-size:13px;line-height:1.55;color:${ADMIN_MAIL.muted}">Please contact our support desk at <a href="mailto:admin@preyone.com" style="color:${ADMIN_MAIL.emeraldSoft};text-decoration:underline">admin@preyone.com</a> if you have any questions.</p>
        </td></tr>
      </table>
      <p style="margin:20px 0 0;font-size:14px;line-height:1.6;color:${ADMIN_MAIL.muted};text-align:center">We appreciate your understanding and wish you all the best.</p>
      <p style="margin:16px 0 0;font-size:14px;line-height:1.6;color:${ADMIN_MAIL.text};font-weight:600;text-align:center">Best regards,<br><span style="color:${ADMIN_MAIL.emeraldSoft};font-weight:700">The Preyone Team</span><br><a href="https://admin.preyone.com" style="font-size:13px;color:${ADMIN_MAIL.fuchsia};text-decoration:none">admin.preyone.com</a></p>`,
    footerNote: 'Preyone Admin Console · application status',
  });
  return sendMail(email, 'Your Preyone Staff Account Application', html, 'Preyone', 'admin@preyone.com');
}

// ── Password reset email ───────────────────────────────────────────────
export async function sendPasswordResetEmail(
  email: string,
  resetToken: string,
  fullName: string,
  client: 'invoice' | 'pos' | 'admin' | 'wifi' | 'starlink' = 'admin'
): Promise<boolean> {
  const portal = client === 'invoice' || client === 'pos';
  const resetUrl = portal
    ? `${appBaseUrl('invoice')}/recover-password?token=${encodeURIComponent(resetToken)}`
    : `${appBaseUrl('admin')}/?token=${resetToken}`;

  if (portal) {
    const html = buildEmeraldEmail({
      title: 'Reset your Preyone password',
      eyebrow: 'Account recovery',
      preheader: 'A password reset was requested for your Preyone workspace.',
      bodyHtml: `<p style="margin:0 0 12px">Hi <strong style="color:${EMERALD.text}">${escapeEmailHtml(
        fullName
      )}</strong>,</p>
        <p style="margin:0">We received a request to reset the password for your Preyone Invoice / POS account. The link below is valid for <strong style="color:${EMERALD.accent}">1 hour</strong>.</p>`,
      cta: { label: 'Set a new password', url: resetUrl },
      noteHtml:
        'If you did not request this, ignore this email. Your current password will keep working until the link is used.',
      footerNote: 'Preyone Invoice & POS · account recovery',
    });
    const text = [
      `Hi ${fullName},`,
      '',
      'Reset your Preyone Invoice / POS password:',
      resetUrl,
      '',
      'This link expires in 1 hour. If you did not request it, ignore this email.',
      'Preyone Enterprises · support@preyone.com',
    ].join('\n');
    return sendMail(
      email,
      'Reset your Preyone Invoice / POS password',
      html,
      'Preyone Invoice',
      'support@preyone.com',
      undefined,
      undefined,
      text
    );
  }

  const html = buildAdminEmail({
    title: 'Password Reset',
    eyebrow: 'Preyone Admin Console',
    preheader: 'A password reset was requested for your admin account.',
    status: { label: 'Security', tone: 'violet' },
    bodyHtml: `<p style="margin:0 0 12px">Hi <strong style="color:${ADMIN_MAIL.text}">${escapeEmailHtml(fullName)}</strong>,</p>
      <p style="margin:0">We received a request to reset your admin password. Click the button below to set a new one. This link expires in <strong style="color:${ADMIN_MAIL.emeraldSoft}">1 hour</strong>.</p>`,
    cta: { label: 'Reset Password', url: resetUrl },
    noteHtml: "If you didn't request this, you can safely ignore this email.",
    footerNote: 'Preyone Admin Console · account recovery',
  });
  return sendMail(email, 'Reset Your Preyone Admin Password', html, 'Preyone', 'admin@preyone.com');
}

// ── Portal email verification ─────────────────────────────────────────
export async function sendPortalEmailVerification(email: string, token: string, fullName: string): Promise<boolean> {
  // Must hit the MOUNTED portal route (authRouter -> /api/auth/verify-email),
  // which reads users.email_verification_token. A bare /verify-email path is
  // swallowed by the SPA fallback, so the link rendered, the token was never
  // consumed, and email_verified never flipped to true.
  const baseUrl = (process.env.BASE_URL || 'http://localhost:3000').replace(/\/$/, '');
  const verifyUrl = `${baseUrl}/api/auth/verify-email?token=${encodeURIComponent(token)}`;
  return sendMail(
    email,
    'Verify Your Email — Preyone WiFi',
    `<div style="font-family:'Segoe UI',Arial,sans-serif;max-width:560px;margin:32px auto;background:#0a0a0a;border-radius:16px;overflow:hidden;box-shadow:0 8px 32px rgba(0,0,0,0.12),0 0 40px rgba(113,255,47,0.08)">
      ${emailHeader('Verify Your Email')}
      <div style="padding:24px 32px;text-align:center">
        <div style="width:64px;height:64px;border-radius:50%;background:linear-gradient(135deg,rgba(19,216,255,0.12),rgba(139,77,255,0.12));display:flex;align-items:center;justify-content:center;margin:0 auto 16px;box-shadow:0 0 20px rgba(19,216,255,0.12)">
          <span style="font-size:28px">📧</span>
        </div>
        <p style="margin:0 0 12px;font-size:15px;color:#cbd5e1;line-height:1.6">Hi <strong style="color:#ffffff">${fullName}</strong>,</p>
        <p style="margin:0 0 20px;font-size:15px;color:#cbd5e1;line-height:1.6">Please confirm your email address by clicking the button below. This link expires in <strong style="color:#13d8ff">24 hours</strong>.</p>
        <a href="${verifyUrl}" style="display:inline-block;background:linear-gradient(135deg,#71ff2f,#13d8ff);color:#0a0a0a;padding:14px 36px;border-radius:8px;text-decoration:none;font-weight:700;font-size:14px;box-shadow:0 4px 20px rgba(113,255,47,0.3)">Verify Email</a>
        <p style="margin:16px 0 0;font-size:13px;color:#64748b">If you didn't create an account, you can safely ignore this email.</p>
        ${emailFooter()}
      </div>
    </div>`,
    'Preyone UltraNet WiFi'
  );
}

// ── Portal forgot password ───────────────────────────────────────────
export async function sendPortalForgotPassword(email: string, token: string, fullName: string): Promise<boolean> {
  const baseUrl = process.env.BASE_URL || 'http://localhost:3000';
  const resetUrl = `${baseUrl}/reset-password.html?token=${token}`;
  return sendMail(
    email,
    'Reset Your Password — Preyone WiFi',
    `<div style="font-family:'Segoe UI',Arial,sans-serif;max-width:560px;margin:32px auto;background:#0a0a0a;border-radius:16px;overflow:hidden;box-shadow:0 8px 32px rgba(0,0,0,0.12),0 0 40px rgba(113,255,47,0.08)">
      ${emailHeader('Reset Your Password')}
      <div style="padding:24px 32px;text-align:center">
        <div style="width:64px;height:64px;border-radius:50%;background:linear-gradient(135deg,rgba(113,255,47,0.12),rgba(19,216,255,0.12));display:flex;align-items:center;justify-content:center;margin:0 auto 16px;box-shadow:0 0 20px rgba(113,255,47,0.12)">
          <span style="font-size:28px">🔑</span>
        </div>
        <p style="margin:0 0 12px;font-size:15px;color:#cbd5e1;line-height:1.6">Hi <strong style="color:#ffffff">${fullName}</strong>,</p>
        <p style="margin:0 0 20px;font-size:15px;color:#cbd5e1;line-height:1.6">We received a request to reset your Preyone WiFi account password. Click the button below to set a new one. This link expires in <strong style="color:#71ff2f">1 hour</strong>.</p>
        <a href="${resetUrl}" style="display:inline-block;background:linear-gradient(135deg,#71ff2f,#13d8ff);color:#0a0a0a;padding:14px 36px;border-radius:8px;text-decoration:none;font-weight:700;font-size:14px;box-shadow:0 4px 20px rgba(113,255,47,0.3)">Reset Password</a>
        <p style="margin:16px 0 0;font-size:13px;color:#64748b">If you didn't request this, you can safely ignore this email.</p>
        ${emailFooter()}
      </div>
    </div>`,
    'Preyone UltraNet WiFi'
  );
}

// ── Transit staff password setup ──────────────────────────────────────
// ── Budget password reset ─────────────────────────────────────────────────────

/**
 * Preyone Budget mail shell — the same genre as the logged-in Budget app:
 * warm paper page, white card, soft warm lines, emerald accent.
 */
function budgetEmailShell(opts: {
  title: string;
  bodyHtml: string;
  ctaLabel: string;
  ctaUrl: string;
  footNote?: string;
}): string {
  const baseUrl = (process.env.BUDGET_BASE_URL || 'https://budget.preyone.com').replace(/\/$/, '');
  return `<div style="background:#f5f3ef;padding:36px 16px;font-family:'Segoe UI',Arial,sans-serif">
    <div style="max-width:560px;margin:0 auto;background:#ffffff;border:1px solid #e8e4dc;border-radius:20px;overflow:hidden;box-shadow:0 1px 2px rgba(20,24,22,0.04),0 16px 36px -24px rgba(20,24,22,0.22)">
      <div style="padding:26px 34px 0">
        <table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr>
          <td style="vertical-align:middle"><img src="${baseUrl}/preyone-mark.png" width="40" height="40" alt="Preyone" style="display:block"></td>
          <td style="vertical-align:middle;padding-left:12px">
            <div style="font-size:15px;font-weight:700;color:#141816;letter-spacing:-0.02em;line-height:1.3">Preyone Budget</div>
            <div style="font-size:11px;color:#6e756e;line-height:1.3">Personal budgeting</div>
          </td>
        </tr></table>
      </div>
      <div style="padding:22px 34px 6px">
        <h1 style="margin:0 0 12px;font-size:22px;line-height:1.25;font-weight:700;color:#141816;letter-spacing:-0.02em">${opts.title}</h1>
        <div style="font-size:14px;line-height:1.65;color:#2b322e">${opts.bodyHtml}</div>
        <div style="margin:24px 0 8px;text-align:center">
          <a href="${opts.ctaUrl}" style="display:inline-block;background:#0e7a5f;color:#ffffff;padding:13px 34px;border-radius:11px;text-decoration:none;font-weight:700;font-size:14px">${opts.ctaLabel}</a>
        </div>
        ${opts.footNote ? `<p style="margin:10px 0 0;font-size:12.5px;color:#6e756e;line-height:1.55;text-align:center">${opts.footNote}</p>` : ''}
      </div>
      <div style="padding:18px 34px 24px;border-top:1px solid #efebe4;margin-top:18px">
        <p style="margin:0;font-size:11px;color:#969c96;line-height:1.55;text-align:center">Preyone Technologies · <a href="${baseUrl}" style="color:#0e7a5f;text-decoration:none">budget.preyone.com</a></p>
      </div>
    </div>
  </div>`;
}

/** One-time reset link for a Preyone Budget account (budget.preyone.com). */
export async function sendBudgetPasswordReset(email: string, token: string, fullName: string): Promise<boolean> {
  const baseUrl = (process.env.BUDGET_BASE_URL || 'https://budget.preyone.com').replace(/\/$/, '');
  const resetUrl = `${baseUrl}/?resetToken=${encodeURIComponent(token)}`;
  const safeName = escapeEmailHtml(fullName || 'there');
  return sendMail(
    email,
    'Reset your Preyone Budget password',
    budgetEmailShell({
      title: 'Reset your password',
      bodyHtml: `<p style="margin:0 0 10px">Hi <strong style="color:#141816">${safeName}</strong>,</p>
        <p style="margin:0">We received a request to reset your Preyone Budget password. Click below to choose a new one. This link expires in <strong style="color:#0a6450">1 hour</strong> and can only be used once.</p>`,
      ctaLabel: 'Reset password',
      ctaUrl: resetUrl,
      footNote: "If you didn't request this, you can safely ignore this email — your password will not change.",
    }),
    'Preyone Budget'
  );
}

/** Sent when a Budget subscription becomes active (payment or voucher). */
export async function sendBudgetSubscriptionActivated(
  email: string,
  fullName: string,
  expiresAt: string,
  methodLabel: string
): Promise<boolean> {
  const baseUrl = (process.env.BUDGET_BASE_URL || 'https://budget.preyone.com').replace(/\/$/, '');
  const safeName = escapeEmailHtml(fullName || 'there');
  const safeMethod = escapeEmailHtml(methodLabel || 'Preyone Payment');
  const until = escapeEmailHtml(
    new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'long', year: 'numeric' }).format(new Date(expiresAt))
  );
  return sendMail(
    email,
    'Preyone Budget is active',
    budgetEmailShell({
      title: 'Your budget is unlocked',
      bodyHtml: `<p style="margin:0 0 10px">Hi <strong style="color:#141816">${safeName}</strong>,</p>
        <p style="margin:0">Your Preyone Budget subscription is now active via <strong style="color:#141816">${safeMethod}</strong>. You have full access until <strong style="color:#0a6450">${until}</strong> — every account, currency, goal and cloud sync included.</p>`,
      ctaLabel: 'Open Preyone Budget',
      ctaUrl: baseUrl,
      footNote: 'Renew anytime for $1 or with a Preyone voucher worth $1 or more. Every payment adds 30 days.',
    }),
    'Preyone Budget'
  );
}

/** One-time setup link for Preyone Transit staff (transit_users, not portal users). */
export async function sendTransitPasswordSetup(
  email: string,
  token: string,
  fullName: string,
  companyName: string
): Promise<boolean> {
  const baseUrl = (process.env.TRANSIT_PORTAL_URL || 'https://transit.preyone.com').replace(/\/$/, '');
  const setupUrl = `${baseUrl}/set-password?token=${encodeURIComponent(token)}`;
  const safeName = escapeEmailHtml(fullName || 'there');
  const safeCompany = escapeEmailHtml(companyName || 'Preyone Transit');
  return sendMail(
    email,
    'Set your Preyone Transit password',
    `<div style="font-family:'Segoe UI',Arial,sans-serif;max-width:560px;margin:32px auto;background:#0a0a0a;border-radius:16px;overflow:hidden;box-shadow:0 8px 32px rgba(0,0,0,0.12),0 0 40px rgba(0,229,255,0.08)">
      ${emailHeader('Set Your Password')}
      <div style="padding:24px 32px;text-align:center">
        <div style="width:64px;height:64px;border-radius:50%;background:linear-gradient(135deg,rgba(0,229,255,0.12),rgba(168,85,247,0.12));display:flex;align-items:center;justify-content:center;margin:0 auto 16px;box-shadow:0 0 20px rgba(0,229,255,0.12)">
          <span style="font-size:28px">🔑</span>
        </div>
        <p style="margin:0 0 12px;font-size:15px;color:#cbd5e1;line-height:1.6">Hi <strong style="color:#ffffff">${safeName}</strong>,</p>
        <p style="margin:0 0 20px;font-size:15px;color:#cbd5e1;line-height:1.6">An administrator at <strong style="color:#00e5ff">${safeCompany}</strong> invited you to set up your Preyone Transit account. Click below to choose a password. This link expires in <strong style="color:#00e5ff">1 hour</strong> and can only be used once.</p>
        <a href="${setupUrl}" style="display:inline-block;background:linear-gradient(135deg,#00e5ff,#a855f7);color:#0a0a0a;padding:14px 36px;border-radius:8px;text-decoration:none;font-weight:700;font-size:14px;box-shadow:0 4px 20px rgba(0,229,255,0.3)">Set Password</a>
        <p style="margin:16px 0 0;font-size:13px;color:#64748b">If you didn't expect this, you can safely ignore this email.</p>
        ${emailFooter()}
      </div>
    </div>`,
    'Preyone Transit'
  );
}

// ── Portal user account created (no voucher) ──────────────────────────
export async function sendPortalAccountCreated(
  email: string,
  fullName: string,
  verifyToken: string
): Promise<boolean> {
  // Same mounted-route requirement as sendPortalEmailVerification above.
  const baseUrl = (process.env.BASE_URL || 'http://localhost:3000').replace(/\/$/, '');
  const verifyUrl = `${baseUrl}/api/auth/verify-email?token=${encodeURIComponent(verifyToken)}`;
  const loginUrl = `${baseUrl}/login`;
  return sendMail(
    email,
    'Your Preyone WiFi Account Has Been Created — Verify Your Email',
    `<div style="font-family:'Segoe UI',Arial,sans-serif;max-width:560px;margin:32px auto;background:#0a0a0a;border-radius:16px;overflow:hidden;box-shadow:0 8px 32px rgba(0,0,0,0.12),0 0 40px rgba(113,255,47,0.08)">
      ${emailHeader('Account Created')}
      <div style="padding:24px 32px">
        <div style="width:64px;height:64px;border-radius:50%;background:linear-gradient(135deg,rgba(113,255,47,0.12),rgba(19,216,255,0.12));display:flex;align-items:center;justify-content:center;margin:0 auto 16px;box-shadow:0 0 20px rgba(113,255,47,0.12)">
          <span style="font-size:28px">🎉</span>
        </div>
        <p style="margin:0 0 12px;font-size:15px;color:#cbd5e1;line-height:1.6">Hi <strong style="color:#ffffff">${fullName}</strong>,</p>
        <p style="margin:0 0 12px;font-size:15px;color:#cbd5e1;line-height:1.6">Welcome to <strong style="color:#71ff2f">Preyone UltraNet WiFi</strong>! Your account has been created successfully.</p>
        <p style="margin:0 0 16px;font-size:14px;color:#64748b">Your account email: <strong style="color:#13d8ff">${email}</strong></p>

        <div style="background:linear-gradient(135deg,rgba(113,255,47,0.04),rgba(19,216,255,0.04));border-radius:12px;border:1px solid rgba(255,255,255,0.06);padding:16px;margin-bottom:16px">
          <p style="margin:0 0 8px;font-size:13px;font-weight:600;color:#71ff2f">Next Steps:</p>
          <ol style="margin:0;padding-left:20px;font-size:13px;color:#94a3b8;line-height:1.8">
            <li>Verify your email using the button below</li>
            <li>Sign in to manage your account, view data usage, and top up</li>
            <li>Connect to the <strong style="color:#ffffff">Preyone UltraNet</strong> WiFi network and enjoy high-speed internet</li>
          </ol>
        </div>

        <p style="text-align:center;margin:16px 0">
          <a href="${verifyUrl}" style="display:inline-block;background:linear-gradient(135deg,#71ff2f,#13d8ff);color:#0a0a0a;padding:14px 36px;border-radius:8px;text-decoration:none;font-weight:700;font-size:14px;box-shadow:0 4px 20px rgba(113,255,47,0.3)">Verify Email Address</a>
        </p>
        <p style="text-align:center;margin:0 0 16px">
          <a href="${loginUrl}" style="display:inline-block;background:rgba(19,216,255,0.1);color:#13d8ff;padding:12px 28px;border-radius:8px;text-decoration:none;font-weight:600;font-size:13px;border:1px solid rgba(19,216,255,0.3)">Sign In to Manage Account</a>
        </p>

        <div style="background:linear-gradient(135deg,rgba(139,77,255,0.04),rgba(19,216,255,0.04));border-radius:12px;border:1px solid rgba(255,255,255,0.06);padding:16px;margin-bottom:16px">
          <p style="margin:0 0 8px;font-size:13px;font-weight:600;color:#8b4dff">Quick Connect:</p>
          <p style="margin:0;font-size:13px;color:#94a3b8;line-height:1.6">
            To connect immediately, open your WiFi settings, select <strong style="color:#ffffff">Preyone UltraNet</strong>, and follow the on-screen instructions. No voucher needed for instant access.
          </p>
        </div>

        <p style="font-size:12px;color:#64748b;text-align:center;margin:0">
          Need a voucher or top-up? Visit our <a href="${baseUrl}" style="color:#71ff2f">WiFi Portal</a> or any Preyone agent near you.
        </p>
        ${emailFooter()}
      </div>
    </div>`,
    'Preyone UltraNet WiFi'
  );
}

// ── Portal user signup confirmation (voucher redemption) ──────────────
export async function sendPortalSignupConfirmation(
  email: string,
  fullName: string,
  voucherCode: string
): Promise<boolean> {
  const baseUrl = process.env.BASE_URL || 'http://localhost:3000';
  return sendMail(
    email,
    'Your Preyone WiFi Session is Ready',
    `<div style="font-family:'Segoe UI',Arial,sans-serif;max-width:560px;margin:32px auto;background:#0a0a0a;border-radius:16px;overflow:hidden;box-shadow:0 8px 32px rgba(0,0,0,0.12),0 0 40px rgba(113,255,47,0.08)">
      ${emailHeader('Welcome to Preyone WiFi!')}
      <div style="padding:24px 32px">
        <div style="width:64px;height:64px;border-radius:50%;background:linear-gradient(135deg,rgba(113,255,47,0.12),rgba(19,216,255,0.12));display:flex;align-items:center;justify-content:center;margin:0 auto 16px;box-shadow:0 0 20px rgba(113,255,47,0.12)">
          <span style="font-size:28px">✅</span>
        </div>
        <p style="margin:0 0 12px;font-size:15px;color:#cbd5e1;line-height:1.6">Hi <strong style="color:#ffffff">${fullName}</strong>,</p>
        <p style="margin:0 0 16px;font-size:15px;color:#cbd5e1;line-height:1.6">Your WiFi session has been activated using voucher <strong style="color:#71ff2f">${voucherCode}</strong>.</p>

        <div style="background:linear-gradient(135deg,rgba(113,255,47,0.04),rgba(19,216,255,0.04));border-radius:12px;border:1px solid rgba(255,255,255,0.06);padding:16px;margin-bottom:16px">
          <p style="margin:0 0 8px;font-size:13px;font-weight:600;color:#71ff2f">How to Connect:</p>
          <ol style="margin:0;padding-left:20px;font-size:13px;color:#94a3b8;line-height:1.8">
            <li>Open your device WiFi settings</li>
            <li>Select the network <strong style="color:#ffffff">Preyone UltraNet</strong></li>
            <li>You will be redirected to the portal &mdash; you're already online!</li>
          </ol>
        </div>

        <div style="background:rgba(113,255,47,0.08);border:1px solid rgba(113,255,47,0.2);border-radius:12px;padding:16px;margin-bottom:16px;text-align:center">
          <p style="margin:0 0 6px;font-size:11px;text-transform:uppercase;color:#64748b;letter-spacing:1px;font-weight:600">Your Voucher Code</p>
          <p style="margin:0;font-size:22px;font-weight:800;letter-spacing:2px;color:#71ff2f;text-shadow:0 0 15px rgba(113,255,47,0.3);font-family:'Courier New',monospace">${voucherCode}</p>
        </div>

        <p style="font-size:12px;color:#64748b;text-align:center;margin:0">
          <a href="${baseUrl}" style="color:#71ff2f">Visit WiFi Portal</a> to manage your account, check data usage, or purchase a new voucher.
        </p>
        ${emailFooter()}
      </div>
    </div>`,
    'Preyone UltraNet WiFi'
  );
}

// Starlink portal: any branded template (customer or admin recipient)
export async function sendStarlinkEmail(
  to: string,
  tpl: { subject: string; html: string; text: string },
  attachments?: Array<{ filename: string; content: Buffer; cid?: string }>
): Promise<boolean> {
  return sendMail(to, tpl.subject, tpl.html, 'Preyone Starlink', undefined, attachments, undefined, tpl.text);
}

// Starlink portal: welcome + email verification (branded template in starlinkEmailTemplates.ts)
export async function sendStarlinkVerificationEmail(email: string, fullName: string, verifyUrl: string): Promise<boolean> {
  const tpl = buildVerificationEmail({ fullName, verifyUrl, email });
  return sendMail(email, tpl.subject, tpl.html, 'Preyone Starlink', undefined, undefined, undefined, tpl.text);
}

// Starlink portal: customer password reset link (additive � admin/WiFi flows untouched)
export async function sendStarlinkPasswordReset(email: string, resetToken: string, fullName: string): Promise<boolean> {
  const resetUrl = `${starlinkBaseUrl()}/starlink/portal?mode=reset&token=${resetToken}`;
  const tpl = buildPasswordResetEmail({ fullName, resetUrl, email });
  return sendMail(email, tpl.subject, tpl.html, 'Preyone Starlink', undefined, undefined, undefined, tpl.text);
}

// ── Subscription dunning (3-tier SaaS engine) ────────────────────────────
// Sent by src/jobs/subscriptionCron.ts: a 3-day warning, then a 1-day urgent
// notice. Company names are admin-entered, so they are escaped before they go
// into the HTML.
function escapeSubscriptionText(value: string): string {
  return String(value).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function formatExpiryDate(value: Date | string): string {
  return new Date(value).toLocaleString('en-GB', { dateStyle: 'long', timeStyle: 'short' });
}

const SUBSCRIPTION_PLAN_SUMMARY =
  'PreTill $10 · POS only · 1 device<br>PreBiz $15 · POS + Invoice · 3 devices<br>PrePro $20 · POS + Invoice · 6 devices<br>PreUnlimited $30 · POS + Invoice · unlimited devices';

// 3-day warning: the subscription is still valid, everything keeps running.
export async function sendSubscriptionExpiryWarningEmail(
  to: string,
  companyName: string,
  expiresAt: Date | string,
  daysLeft: number
): Promise<boolean> {
  const safeName = escapeSubscriptionText(companyName || 'there');
  const formatted = formatExpiryDate(expiresAt);
  const dayLabel = `${daysLeft} day${daysLeft === 1 ? '' : 's'}`;
  const html = buildEmeraldEmail({
    title: 'Your subscription expires soon',
    eyebrow: 'Billing reminder',
    preheader: `${companyName} expires in ${dayLabel}.`,
    bodyHtml: `<p style="margin:0 0 12px">Hi <strong style="color:${EMERALD.text}">${safeName}</strong>,</p>
      <p style="margin:0 0 12px">Your Preyone subscription expires on <strong style="color:${EMERALD.accent}">${escapeEmailHtml(
        formatted
      )}</strong> — that is ${dayLabel} from now.</p>
      <p style="margin:0">Renew before then to keep POS, invoicing and device registrations running without interruption. Once the subscription lapses, new sales and new invoices are blocked until you renew.</p>`,
    details: [
      ['Expires', escapeEmailHtml(formatted)],
      ['Days left', escapeEmailHtml(dayLabel)],
      ['Plans', SUBSCRIPTION_PLAN_SUMMARY],
    ],
    cta: { label: 'Renew in Invoice', url: `${appBaseUrl('invoice')}/` },
    secondaryCta: { label: 'Open POS billing', url: `${appBaseUrl('pos')}/` },
    footerNote: 'Preyone Invoice & POS · billing reminder',
  });
  return sendMail(
    to,
    `Your Preyone subscription expires in ${dayLabel}`,
    html,
    'Preyone Invoice',
    'support@preyone.com'
  );
}

// 1-day urgent notice: expires tomorrow, suspension follows automatically.
export async function sendSubscriptionExpiryUrgentEmail(
  to: string,
  companyName: string,
  expiresAt: Date | string
): Promise<boolean> {
  const safeName = escapeSubscriptionText(companyName || 'there');
  const formatted = formatExpiryDate(expiresAt);
  const html = buildEmeraldEmail({
    title: 'Your subscription expires tomorrow',
    eyebrow: 'Urgent billing reminder',
    preheader: `${companyName} expires tomorrow.`,
    bodyHtml: `<p style="margin:0 0 12px">Hi <strong style="color:${EMERALD.text}">${safeName}</strong>,</p>
      <p style="margin:0 0 12px"><strong style="color:#fca5a5">Your Preyone subscription expires tomorrow</strong>, on <strong style="color:${EMERALD.accent}">${escapeEmailHtml(
        formatted
      )}</strong>.</p>
      <p style="margin:0">Renew today. When the subscription lapses, new sales and new invoices stop until the plan is renewed.</p>`,
    details: [
      ['Expires', escapeEmailHtml(formatted)],
      ['Plans', SUBSCRIPTION_PLAN_SUMMARY],
    ],
    cta: { label: 'Renew now', url: `${appBaseUrl('invoice')}/` },
    secondaryCta: { label: 'Open POS billing', url: `${appBaseUrl('pos')}/` },
    footerNote: 'Preyone Invoice & POS · urgent billing reminder',
  });
  return sendMail(
    to,
    'URGENT: Your Preyone subscription expires tomorrow',
    html,
    'Preyone Invoice',
    'support@preyone.com'
  );
}

// ── Admin 2FA login code ─────────────────────────────────────────────

/**
 * Which Preyone app a sign-in code belongs to. The subject, heading and body
 * are branded per app so a user who signs in at invoice.preyone.com gets an
 * "Invoice" code, not a generic one they might mistake for another product.
 */
export type MailClient = 'invoice' | 'pos' | 'admin' | 'wifi' | 'starlink';

const MAIL_CLIENTS: Record<MailClient, { brand: string; domain: string }> = {
  invoice: { brand: 'Preyone Invoice', domain: 'invoice.preyone.com' },
  pos: { brand: 'Preyone POS', domain: 'pos.preyone.com' },
  admin: { brand: 'Preyone Admin', domain: 'admin.preyone.com' },
  wifi: { brand: 'Preyone WiFi', domain: 'wifi.preyone.com' },
  starlink: { brand: 'Preyone Starlink', domain: 'starlink.preyone.com' },
};

/** Narrow an untrusted value (request body / JWT claim) to a known app. */
export function resolveMailClient(value: unknown): MailClient {
  return typeof value === 'string' && Object.prototype.hasOwnProperty.call(MAIL_CLIENTS, value)
    ? (value as MailClient)
    : 'admin';
}

export function buildEmeraldOtpEmail(opts: {
  app: { brand: string; domain: string };
  code: string;
  fullName: string;
  copyUrl: string;
}): string {
  const mono = "'SFMono-Regular',Consolas,'Liberation Mono',Menlo,monospace";
  return buildEmeraldEmail({
    title: `Your ${opts.app.brand} sign-in code`,
    eyebrow: opts.app.brand,
    preheader: `Your one-time code for ${opts.app.domain}.`,
    bodyHtml: `<p style="margin:0 0 10px">Hi <strong style="color:${EMERALD.text}">${escapeEmailHtml(
      opts.fullName
    )}</strong>,</p>
      <p style="margin:0">Use the code below to finish signing in to ${escapeEmailHtml(
        opts.app.brand
      )} (<span style="color:${EMERALD.accent}">${escapeEmailHtml(opts.app.domain)}</span>).</p>
      <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="margin:20px 0 8px;background:${EMERALD.panelSoft};border:1px solid ${EMERALD.line};border-radius:14px">
        <tr><td align="center" style="padding:24px 14px">
          <div style="font-family:${mono};font-size:38px;line-height:1;font-weight:700;letter-spacing:12px;padding-left:12px;color:${EMERALD.text};user-select:all;-webkit-user-select:all;-moz-user-select:all;mso-user-select:all">${escapeEmailHtml(
            opts.code
          )}</div>
        </td></tr>
      </table>
      <p style="margin:0;text-align:center;font-size:12px;color:${EMERALD.dim}">Expires in 15 minutes · single use</p>`,
    cta: { label: 'Copy code', url: opts.copyUrl },
    noteHtml:
      'Didn’t request this? Ignore the email and consider changing your password.',
    footerNote: 'Preyone Invoice & POS · secure sign-in',
  });
}

// OTP template strings use the repo's {{otp}} placeholder syntax and are
// rendered with the real code right before sending.
// Native OTP detectors key off the canonical shape: the code first, then the
// phrase "verification code". Keep the code as the only digit run.
const OTP_SUBJECT_TEMPLATE = '{{otp}} is your Preyone verification code';
const OTP_PREHEADER_TEMPLATE = 'Your verification code is {{otp}}.';
const OTP_TEXT_TEMPLATE = 'Your verification code is {{otp}}.';

function renderOtpTemplate(template: string, code: string): string {
  return template.replace(/\{\{otp\}\}/g, () => code);
}

export async function sendAdminLoginCode(
  email: string,
  fullName: string,
  code: string,
  client: MailClient = 'admin'
): Promise<boolean> {
  const app = MAIL_CLIENTS[resolveMailClient(client)];
  // OTP and staff mails use the shared admin shell; Invoice/POS keeps the
  // emerald shell. PNG logos only — Gmail and Outlook do not render WebP.
  const baseUrl = (process.env.BASE_URL || 'http://localhost:3000').replace(/\/$/, '');

  // Gmail and Outlook group transactional mails that share a subject into one
  // conversation and hide the repeated body behind a "..." (three dots) that
  // has to be tapped to expand. A per-message X-Entity-Ref-ID keeps every OTP
  // a standalone message. The Invoice/POS emerald template keeps a timestamped
  // subject; the admin shell leads with the code ("482913 is your Preyone
  // verification code"), the canonical shape OTP mails that surface Gmail's
  // native copy-code prompt use.
  const stamp = new Intl.DateTimeFormat('en-GB', {
    hour: '2-digit',
    minute: '2-digit',
    timeZone: 'Africa/Harare',
  }).format(new Date());
  const threadRef = randomUUID();

  // The code travels in the URL fragment, which browsers never send to the
  // server: it cannot leak into access logs, Referer headers or link scanners.
  // Only the Invoice/POS emerald template links to this copy page; email HTML
  // cannot write to the clipboard directly, so the admin shell relies on the
  // mail client's native OTP card for its Copy code button.
  const copyUrl = `${baseUrl}/copy-code#${encodeURIComponent(code)}`;

  if (client === 'invoice' || client === 'pos') {
    // Plain-text alternative. HTML-only mail is a well-known spam signal, and
    // some clients/previewers only show the text part.
    const text = [
      `Hi ${fullName},`,
      '',
      `Your ${app.brand} sign-in code is: ${code}`,
      '',
      `It expires in 15 minutes and can only be used once. This code is for ${app.domain}.`,
      'If you did not try to sign in, you can ignore this email and consider changing your password.',
      '',
      'Preyone Enterprises',
      'support@preyone.com',
      '+263 771 327 202',
    ].join('\n');
    return sendMail(
      email,
      `Your ${app.brand} sign-in code \u00b7 ${stamp}`,
      buildEmeraldOtpEmail({ app, code, fullName, copyUrl }),
      'Preyone Invoice',
      'support@preyone.com',
      undefined,
      { 'X-Entity-Ref-ID': threadRef },
      text
    );
  }

  // Plain-text alternative starts with one code line so text-only clients and
  // inbox previews surface the code immediately, and mail clients can reliably
  // detect the OTP for their native copy-code card. The expiry is spelled out
  // in words so no second number competes with the code.
  const text = [
    renderOtpTemplate(OTP_TEXT_TEMPLATE, code),
    '',
    `Hi ${fullName},`,
    '',
    `Enter this verification code in ${app.brand} (${app.domain}) to finish signing in.`,
    'This code expires in fifteen minutes and can only be used once.',
    'If you did not try to sign in, you can ignore this email and consider changing your password.',
    '',
    'Preyone Enterprises',
    'support@preyone.com',
  ].join('\n');

  const html = buildAdminEmail({
    title: `Your ${app.brand} sign-in code`,
    eyebrow: app.brand,
    preheader: renderOtpTemplate(OTP_PREHEADER_TEMPLATE, code),
    bodyHtml: `<p style="margin:0 0 10px">Hi <strong style="color:${ADMIN_MAIL.text}">${escapeEmailHtml(fullName)}</strong>,</p>
      <p style="margin:0">Enter this verification code in ${escapeEmailHtml(app.brand)} (<span style="color:${ADMIN_MAIL.cyan}">${escapeEmailHtml(app.domain)}</span>) to finish signing in.</p>`,
    code: { value: code },
    noteHtml:
      'This code expires in <strong style="color:#e879f9">fifteen minutes</strong>. It can only be used once.<br><br>Didn’t request this? You can safely ignore this email — and we recommend changing your password.',
    footerNote: `${app.brand} · secure sign-in`,
    otpSafe: true,
  });
  return sendMail(
    email,
    renderOtpTemplate(OTP_SUBJECT_TEMPLATE, code),
    html,
    undefined,
    undefined,
    undefined,
    { 'X-Entity-Ref-ID': threadRef, 'X-Auto-Response-Suppress': 'All', 'Reply-To': 'support@preyone.com' },
    text
  );
}

export async function sendAdminPasswordChangedEmail(email: string, fullName: string): Promise<boolean> {
  const safeName = escapeEmailHtml(fullName);
  const html = buildAdminEmail({
    title: 'Your password was changed',
    eyebrow: 'Preyone Admin Console',
    preheader: 'Your Preyone password was changed and all sessions were signed out.',
    status: { label: 'Security Notice', tone: 'violet' },
    bodyHtml: `<p style="margin:0 0 10px">Hi <strong style="color:${ADMIN_MAIL.text}">${safeName}</strong>,</p>
      <p style="margin:0">Your Preyone password was successfully changed. All existing sessions have been signed out.</p>`,
    noteHtml:
      'If you made this change, no further action is needed. If you did not, contact <a href="mailto:support@preyone.com" style="color:#fda4af">support@preyone.com</a> immediately.',
    footerNote: 'Preyone Admin Console · security notice',
  });
  return sendMail(
    email,
    'Your Preyone password was changed',
    html,
    'Preyone',
    'support@preyone.com'
  );
}


// -- Cash handover notifications -------------------------------------------------
export interface CashHandoverEmailData {
  handoverId: string;
  staffName: string;
  amount: number;
  saleCount: number;
  submittedAt?: string | Date | null;
  decidedBy?: string | null;
  remainingCount?: number;
  remainingAmount?: number;
}

function escapeHandoverText(value: unknown): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function handoverEmailHtml(
  data: CashHandoverEmailData,
  mode: 'submitted' | 'approved' | 'rejected'
): string {
  const approved = mode === 'approved';
  const rejected = mode === 'rejected';
  const adminUrl = (process.env.ADMIN_BASE_URL || 'https://admin.preyone.com').replace(/\/$/, '');
  const tone: AdminMailTone = approved ? 'emerald' : rejected ? 'danger' : 'magenta';
  const title = approved ? 'Cash handover approved' : rejected ? 'Cash handover rejected' : 'Cash handover submitted';
  const lead = approved
    ? 'The handover has been approved and the cash is now confirmed.'
    : rejected
      ? 'The handover was rejected. The sales have been returned to pending and must be resubmitted.'
      : 'A staff cash handover is waiting for manager or CEO approval.';
  const stamp = data.submittedAt ? new Date(data.submittedAt).toLocaleString() : new Date().toLocaleString();
  const remaining = data.remainingCount != null
    ? `${data.remainingCount} sale(s) &middot; $${Number(data.remainingAmount || 0).toFixed(2)}`
    : null;

  return buildAdminEmail({
    title,
    eyebrow: 'Preyone Cash Handover',
    preheader: lead,
    status: { label: mode, tone },
    bodyHtml: `<p style="margin:0 0 4px">${lead}</p>`,
    amount: {
      label: 'Handover amount',
      value: `$${Number(data.amount || 0).toFixed(2)}`,
      badge: { label: mode, tone },
    },
    details: [
      ['Staff', escapeHandoverText(data.staffName)],
      ['Sales', `${data.saleCount} sale(s)`],
      ['Submitted', escapeHandoverText(stamp)],
      ...(data.decidedBy
        ? ([[(approved ? 'Approved' : 'Rejected') + ' by', escapeHandoverText(data.decidedBy)]] as Array<[string, string]>)
        : []),
      ...(remaining ? ([['Still pending', remaining]] as Array<[string, string]>) : []),
    ],
    cta: { label: 'Open Payment Logs', url: `${adminUrl}/#/ultranet/reports` },
    footerNote: `Handover reference: ${data.handoverId}`,
  });
}


export async function sendCashHandoverSubmittedEmail(
  recipients: string[],
  data: CashHandoverEmailData
): Promise<boolean> {
  const to = [...new Set(recipients.map((e) => e.trim().toLowerCase()).filter(Boolean))];
  if (to.length === 0) return false;
  const staff = String(data.staffName || '').trim() || 'Staff';
  const subject = `Cash handover awaiting approval - ${staff} - $${Number(data.amount || 0).toFixed(2)}`;
  const html = handoverEmailHtml(data, 'submitted');
  const results = await Promise.all(
    to.map((email) => sendMail(email, subject, html, 'Preyone', 'admin@preyone.com'))
  );
  return results.some(Boolean);
}

export async function sendCashHandoverDecisionEmail(
  recipients: string[],
  decision: 'approved' | 'rejected',
  data: CashHandoverEmailData
): Promise<boolean> {
  const to = [...new Set(recipients.map((e) => e.trim().toLowerCase()).filter(Boolean))];
  if (to.length === 0) return false;
  const staff = String(data.staffName || '').trim() || 'Staff';
  const subject = `Cash handover ${decision} - ${staff} - $${Number(data.amount || 0).toFixed(2)}`;
  const html = handoverEmailHtml(data, decision);
  const results = await Promise.all(
    to.map((email) => sendMail(email, subject, html, 'Preyone', 'admin@preyone.com'))
  );
  return results.some(Boolean);
}

export async function sendTransactionalEmail(opts: {
  to: string | string[];
  subject: string;
  html: string;
  fromName?: string;
  fromEmail?: string;
  attachments?: Array<{ filename: string; content: Buffer; cid?: string }>;
}): Promise<boolean> {
  const recipients = (Array.isArray(opts.to) ? opts.to : [opts.to])
    .map((value) => String(value || '').trim())
    .filter(Boolean);
  if (recipients.length === 0) return false;
  const results = await Promise.all(recipients.map((recipient) => sendMail(
    recipient,
    opts.subject,
    opts.html,
    opts.fromName ?? 'Preyone UltraNet',
    opts.fromEmail ?? 'support@preyone.com',
    opts.attachments
  )));
  return results.every(Boolean);
}

export function buildEmailShell(title: string, bodyHtml: string): string {
  return buildAdminEmail({
    title,
    eyebrow: 'Preyone Admin Console',
    bodyHtml,
    footerNote: 'Preyone Admin Console · automated report',
  });
}
