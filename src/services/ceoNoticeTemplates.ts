/**
 * CEO sale / depletion notices for the Preyone UltraNet WiFi console.
 *
 * These messages are deliberately built in code, not loaded from an HTML file:
 * `tsc` does not copy templates into `dist`, and a missing asset must never
 * stop a revenue notice. The markup is table-based and inline-styled so Gmail,
 * Outlook and Apple Mail keep the dark glass layout intact.
 *
 * Palette is the UltraNet admin palette (deep navy #0a0f1d, electric cyan
 * #00F0FF, emerald #34d399). This module is pure: the dispatcher supplies all
 * data and this file only renders subject/html/text.
 */

import { formatGB } from '../config/fup';

export interface CeoNoticeSale {
  id: string;
  voucher_code: string;
  amount: number;
  currency: string;
  sale_type: string;
  payment_method: string | null;
  payment_reference: string | null;
  sold_at: string;
  sold_by_name: string | null;
  package_tier: string | null;
  holder_name: string | null;
  holder_phone: string | null;
}

export interface CeoSaleTotals {
  today_amount: number;
  today_count: number;
  month_amount: number;
  month_count: number;
}

export interface CeoSaleBatch {
  id: string;
  count: number;
  unit_amount: number;
  total_amount: number;
  package_tier: string | null;
  payment_method: string | null;
  sold_by_name: string | null;
}

export interface CeoSaleNoticePayload {
  kind: 'sale';
  sales: CeoNoticeSale[];
  totals: CeoSaleTotals;
  batch?: CeoSaleBatch;
}

export interface CeoDepletionPayload {
  kind: 'depletion';
  voucher_code: string;
  /** Storage slot: 80 = warning, 95 = critical. */
  tier_slot: number;
  pct: number;
  used_mb: number;
  total_mb: number;
  remaining_mb: number;
  package_tier: string | null;
  holder_name: string | null;
  holder_phone: string | null;
  last_sale: CeoNoticeSale | null;
}

export type CeoNoticePayload = CeoSaleNoticePayload | CeoDepletionPayload;

const MAIL = {
  ink: '#050912',
  panel: '#0a0f1d',
  panelSoft: '#0d1426',
  line: '#1b2942',
  cyan: '#00f0ff',
  cyanSoft: '#67e8f9',
  emerald: '#34d399',
  emeraldDeep: '#059669',
  text: '#eaf9ff',
  muted: '#9fb6cc',
  dim: '#6b8199',
  amber: '#fbbf24',
  rose: '#fb7185',
} as const;

const SANS = "'Segoe UI',-apple-system,BlinkMacSystemFont,Roboto,Arial,sans-serif";
const MONO = "'SFMono-Regular',Consolas,'Liberation Mono',Menlo,monospace";

type Tone = 'cyan' | 'emerald' | 'amber' | 'rose';

function tone(t: Tone): { fg: string; bg: string; border: string } {
  switch (t) {
    case 'emerald':
      return { fg: '#6ee7b7', bg: 'rgba(52,211,153,0.13)', border: 'rgba(52,211,153,0.42)' };
    case 'amber':
      return { fg: '#fcd34d', bg: 'rgba(251,191,36,0.13)', border: 'rgba(251,191,36,0.42)' };
    case 'rose':
      return { fg: '#fda4af', bg: 'rgba(251,113,133,0.13)', border: 'rgba(251,113,133,0.42)' };
    default:
      return { fg: '#67e8f9', bg: 'rgba(0,240,255,0.11)', border: 'rgba(0,240,255,0.4)' };
  }
}

function esc(value: unknown): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function money(value: number, currency = 'USD'): string {
  const n = Number(value);
  const amount = Number.isFinite(n) ? n : 0;
  const fixed = amount.toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  return currency === 'USD' ? `$${fixed}` : `${currency || 'USD'} ${fixed}`;
}

function when(value: string | Date | null | undefined): string {
  if (!value) return '—';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString('en-GB', {
    dateStyle: 'medium',
    timeStyle: 'short',
    timeZone: 'Africa/Harare',
  });
}

function whenDate(value: string | Date | null | undefined): string {
  if (!value) return '—';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleDateString('en-GB', {
    dateStyle: 'medium',
    timeZone: 'Africa/Harare',
  });
}

function gb(mb: number): string {
  const value = Number(mb);
  if (!Number.isFinite(value) || value <= 0) return '0 GB';
  const amount = value / 1024;
  return `${amount.toLocaleString('en-US', { maximumFractionDigits: 2, minimumFractionDigits: amount < 10 ? 2 : 0 })} GB`;
}

export function isOnlinePaymentMethod(method: string | null | undefined): boolean {
  const value = String(method ?? '').trim();
  if (!value) return false;
  return !/^cash$/i.test(value) && !/^cash\b/i.test(value);
}

function adminBaseUrl(): string {
  return (process.env.ADMIN_BASE_URL || 'https://admin.preyone.com').replace(/\/$/, '');
}

function appLink(section: string, query?: Record<string, string>): string {
  const base = `${adminBaseUrl()}/#/${section.replace(/^#?\/?/, '')}`;
  if (!query) return base;
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    if (value) params.set(key, value);
  }
  const qs = params.toString();
  return qs ? `${base}?${qs}` : base;
}

export interface ShellOptions {
  title: string;
  eyebrow?: string;
  preheader?: string;
  badge?: { label: string; tone: Tone };
  /** Optional accent on the hero metric card (defaults to the neutral shell). */
  amount?: { label: string; value: string; meta?: string; tone?: Tone };
  bodyHtml: string;
  /** Optional custom block rendered directly below the hero amount card. */
  afterAmountHtml?: string;
  details?: Array<[string, string]>;
  cta?: { label: string; url: string };
  noteHtml?: string;
  /** Small footer line; defaults to the original ledger notice wording. */
  footerNote?: string;
}

export function buildUltranetEmail(opts: ShellOptions): string {
  const adminUrl = adminBaseUrl();
  const headerLogo = `${adminUrl}/images/preyonenoneglow-logo-zoom-800.png`;
  const footerMark = `${adminUrl}/images/preyonelogomainzw-email.png`;
  const badge = opts.badge ? tone(opts.badge.tone) : null;

  const details = opts.details && opts.details.length > 0
    ? `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%;border-collapse:separate;background:${MAIL.panelSoft};border:1px solid ${MAIL.line};border-radius:14px;margin:18px 0">
        ${opts.details
          .map(
            ([label, value]) => `<tr>
              <td style="padding:10px 14px;font-family:${SANS};font-size:12px;line-height:1.45;color:${MAIL.dim};border-bottom:1px solid ${MAIL.line};width:38%;vertical-align:top">${esc(label)}</td>
              <td style="padding:10px 14px;font-family:${SANS};font-size:13px;line-height:1.5;color:${MAIL.text};border-bottom:1px solid ${MAIL.line};font-weight:600;word-break:break-word">${value}</td>
            </tr>`
          )
          .join('')}
      </table>`
    : '';

  const amount = opts.amount
    ? (() => {
        const accent = opts.amount!.tone ? tone(opts.amount!.tone) : null;
        const amountBg = accent
          ? `background:${MAIL.panelSoft};background-image:linear-gradient(180deg,${accent.bg},rgba(13,20,38,0))`
          : `background:${MAIL.panelSoft}`;
        return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%;border-collapse:separate;${amountBg};border:1px solid ${accent ? accent.border : MAIL.line};border-radius:14px;margin:20px 0 4px">
        <tr><td align="center" style="padding:22px 18px 20px;font-family:${SANS}">
          <div style="font-size:10px;line-height:1.4;letter-spacing:1.8px;text-transform:uppercase;color:${accent ? accent.fg : MAIL.dim};font-weight:700">${esc(opts.amount!.label)}</div>
          <div style="margin-top:6px;font-size:34px;line-height:1.05;font-weight:700;color:${accent ? accent.fg : MAIL.text};font-variant-numeric:tabular-nums">${esc(opts.amount!.value)}</div>
          ${opts.amount!.meta ? `<div style="margin-top:8px;font-size:11px;line-height:1.5;color:${MAIL.muted}">${esc(opts.amount!.meta)}</div>` : ''}
        </td></tr>
      </table>`;
      })()
    : '';

  const cta = opts.cta
    ? `<table role="presentation" cellpadding="0" cellspacing="0" border="0" align="center" style="margin:14px auto 4px">
        <tr><td align="center" style="border-radius:11px;background:${MAIL.emeraldDeep};background-image:linear-gradient(135deg,${MAIL.emeraldDeep},${MAIL.emerald});border:1px solid ${MAIL.emerald}">
          <a href="${esc(opts.cta.url)}" target="_blank" style="display:inline-block;padding:13px 30px;font-family:${SANS};font-size:14px;line-height:1;font-weight:700;text-decoration:none;border-radius:11px;color:#03110b">${esc(opts.cta.label)}</a>
        </td></tr>
      </table>`
    : '';

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width,initial-scale=1">
  <meta name="color-scheme" content="dark">
  <meta name="supported-color-schemes" content="dark">
  <title>${esc(opts.title)}</title>
</head>
<body style="margin:0;padding:0;background:${MAIL.ink};-webkit-text-size-adjust:100%;-ms-text-size-adjust:100%">
  ${opts.preheader ? `<div style="display:none;max-height:0;overflow:hidden;opacity:0;color:transparent">${esc(opts.preheader)}</div>` : ''}
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="width:100%;background:${MAIL.ink}">
    <tr><td align="center" style="padding:38px 16px">
      <!--[if mso]><table role="presentation" width="560" cellspacing="0" cellpadding="0" border="0" align="center"><tr><td><![endif]-->
      <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="max-width:560px;width:100%">
        <tr><td style="background:${MAIL.panel};border:1px solid ${MAIL.line};border-radius:18px;overflow:hidden">
          <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0">
            <tr><td style="height:3px;line-height:3px;font-size:0;background:${MAIL.cyan};background-image:linear-gradient(90deg,${MAIL.cyan},${MAIL.emerald})">&nbsp;</td></tr>
          </table>
          <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0">
            <tr><td align="center" style="padding:30px 28px 2px">
              <img src="${esc(headerLogo)}" width="190" alt="Preyone" style="display:block;width:190px;max-width:100%;height:auto;border:0;outline:none;text-decoration:none">
            </td></tr>
            <tr><td align="center" style="padding:14px 28px 0">
              <div style="font-family:${SANS};font-size:10px;font-weight:700;letter-spacing:2.4px;text-transform:uppercase;color:${MAIL.cyan}">${esc(opts.eyebrow || 'Preyone UltraNet WiFi')}</div>
            </td></tr>
            <tr><td align="center" style="padding:10px 28px 0">
              <h1 style="margin:0;font-family:${SANS};font-size:24px;line-height:1.3;font-weight:700;color:${MAIL.text};letter-spacing:-0.2px">${esc(opts.title)}</h1>
            </td></tr>
            ${
              badge
                ? `<tr><td align="center" style="padding:12px 28px 0"><span style="display:inline-block;padding:5px 12px;border-radius:999px;background:${badge.bg};border:1px solid ${badge.border};color:${badge.fg};font-family:${SANS};font-size:10px;font-weight:700;letter-spacing:1.6px;text-transform:uppercase">${esc(opts.badge!.label)}</span></td></tr>`
                : ''
            }
            <tr><td align="center" style="padding:16px 28px 0">
              <table role="presentation" width="180" cellpadding="0" cellspacing="0" border="0" style="width:180px;margin:0 auto;border-collapse:collapse">
                <tr><td style="height:3px;line-height:3px;font-size:0;background:${MAIL.cyan};background-image:linear-gradient(90deg,${MAIL.cyan},${MAIL.emerald});border-radius:3px">&nbsp;</td></tr>
              </table>
            </td></tr>
          </table>
          <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0">
            <tr><td style="padding:18px 30px 0;font-family:${SANS};font-size:15px;line-height:1.65;color:${MAIL.muted}">
              ${opts.bodyHtml}
            </td></tr>
          </table>
          ${amount ? `<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0"><tr><td style="padding:0 30px">${amount}</td></tr></table>` : ''}
          ${opts.afterAmountHtml ? `<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0"><tr><td style="padding:0 30px">${opts.afterAmountHtml}</td></tr></table>` : ''}
          ${details ? `<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0"><tr><td style="padding:0 30px">${details}</td></tr></table>` : ''}
          ${cta ? `<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0"><tr><td align="center" style="padding:8px 30px 0">${cta}</td></tr></table>` : ''}
          ${
            opts.noteHtml
              ? `<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0"><tr><td style="padding:10px 30px 0;font-family:${SANS};font-size:12px;line-height:1.6;color:${MAIL.dim};text-align:center">${opts.noteHtml}</td></tr></table>`
              : ''
          }
          <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0">
            <tr><td style="padding:26px 30px 0"><table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0"><tr><td style="border-top:1px solid ${MAIL.line};font-size:1px;line-height:1px">&nbsp;</td></tr></table></td></tr>
          </table>
          <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0">
            <tr><td align="center" style="padding:20px 30px 2px">
              <img src="${esc(footerMark)}" width="120" alt="Preyone Enterprises" style="display:block;width:120px;max-width:100%;height:auto;border:0;outline:none;text-decoration:none">
            </td></tr>
            <tr><td align="center" style="padding:10px 30px 4px;font-family:${SANS};font-size:12px;line-height:1.8;color:${MAIL.dim}">
              <a href="${esc(adminUrl)}/" style="color:${MAIL.cyanSoft};text-decoration:none">Admin Console</a>
              <span style="color:${MAIL.line}">&nbsp;|&nbsp;</span>
              <a href="https://wifi.preyone.com/" style="color:${MAIL.cyanSoft};text-decoration:none">WiFi Portal</a>
              <span style="color:${MAIL.line}">&nbsp;|&nbsp;</span>
              <a href="https://www.preyone.com" style="color:${MAIL.cyanSoft};text-decoration:none">Main Website</a>
            </td></tr>
            <tr><td align="center" style="padding:8px 30px 0;font-family:${SANS};font-size:12px;line-height:1.7;color:${MAIL.dim}">
              <a href="mailto:support@preyone.com" style="color:${MAIL.emerald};text-decoration:none">support@preyone.com</a>
              <span style="color:${MAIL.line}">&nbsp;|&nbsp;</span>
              <a href="tel:+263771327202" style="color:${MAIL.emerald};text-decoration:none">+263 771 327 202</a>
            </td></tr>
            <tr><td align="center" style="padding:10px 30px 0">
              <a href="https://wa.me/263771327202" style="display:inline-block;background:${MAIL.emeraldDeep};color:#ffffff;padding:10px 24px;border-radius:8px;text-decoration:none;font-family:${SANS};font-size:12px;font-weight:700;letter-spacing:0.02em">Chat on WhatsApp</a>
            </td></tr>
            <tr><td align="center" style="padding:16px 30px 24px;font-family:${SANS};font-size:11px;line-height:1.7;color:${MAIL.dim}">
              Preyone UltraNet WiFi · ${esc(opts.footerNote || 'automated ledger notice')}<br>
              &copy; ${new Date().getFullYear()} Preyone Enterprises. All rights reserved.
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

function salesCodes(sales: CeoNoticeSale[]): string {
  const codes = sales.map((s) => String(s.voucher_code || '').trim()).filter(Boolean);
  if (codes.length <= 8) return codes.join(', ');
  return `${codes.slice(0, 8).join(', ')} +${codes.length - 8} more`;
}

export function buildSaleNoticeEmail(payload: CeoSaleNoticePayload): {
  subject: string;
  html: string;
  text: string;
} {
  const sales = payload.sales ?? [];
  const first = sales[0];
  if (!first) {
    return buildTestNoticeEmail();
  }
  const bulk = sales.length > 1 || !!payload.batch;
  const total = sales.reduce((sum, sale) => sum + (Number(sale.amount) || 0), 0);
  const currency = first.currency || 'USD';
  const packageTier = payload.batch?.package_tier || first.package_tier || 'WiFi bundle';
  const online = sales.some((sale) => isOnlinePaymentMethod(sale.payment_method));
  const renewal = !bulk && String(first.sale_type).toLowerCase() === 'renewal';
  const method = payload.batch?.payment_method || first.payment_method || 'Cash';
  const seller = payload.batch?.sold_by_name || first.sold_by_name || (online ? 'Online checkout' : '—');
  const buyer = [first.holder_name, first.holder_phone].map((v) => String(v || '').trim()).filter(Boolean).join(' · ')
    || 'Not captured';
  const unit = bulk
    ? payload.batch?.unit_amount ?? (sales.length > 0 ? total / sales.length : 0)
    : Number(first.amount) || 0;

  const label = bulk
    ? `Bulk sale — ${sales.length} vouchers · ${money(total, currency)} · ${packageTier}`
    : `${renewal ? 'Renewal' : online ? 'Online payment' : 'New sale'} — ${money(total, currency)} · ${packageTier} · ${first.voucher_code}`;

  const badge = bulk
    ? { label: 'BULK SALE', tone: 'emerald' as Tone }
    : renewal
      ? { label: 'RENEWAL', tone: 'cyan' as Tone }
      : online
        ? { label: 'ONLINE PAYMENT', tone: 'emerald' as Tone }
        : { label: 'SALE RECORDED', tone: 'cyan' as Tone };

  const title = bulk
    ? 'Bulk sale recorded'
    : renewal
      ? 'Voucher renewal recorded'
      : 'New sale recorded';

  const body = bulk
    ? `<p style="margin:0 0 12px">A bulk sale has been added to the <strong style="color:${MAIL.text}">Preyone UltraNet ledger</strong>.</p>
       <p style="margin:0">The batch below issued <strong style="color:${MAIL.text}">${sales.length} voucher${sales.length === 1 ? '' : 's'}</strong> on <strong style="color:${MAIL.text}">${esc(packageTier)}</strong>.</p>`
    : `<p style="margin:0 0 12px">A ${renewal ? 'renewal' : online ? 'completed online payment' : 'sale'} has been added to the <strong style="color:${MAIL.text}">Preyone UltraNet ledger</strong>.</p>
       <p style="margin:0">The ledger and the payment log both show this transaction immediately.</p>`;

  const details: Array<[string, string]> = [
    ['Recorded', esc(when(first.sold_at))],
  ];
  if (bulk) {
    details.push(['Vouchers', `<span style="font-family:${MONO};font-size:12px;word-break:break-all">${esc(salesCodes(sales))}</span>`]);
    details.push(['Batch size', String(sales.length)]);
    details.push(['Unit price', esc(money(unit, currency))]);
    details.push(['Batch total', `<strong style="color:${MAIL.emerald}">${esc(money(total, currency))}</strong>`]);
  } else {
    details.push(['Voucher', `<span style="font-family:${MONO};font-size:13px;letter-spacing:0.4px">${esc(first.voucher_code)}</span>`]);
  }
  details.push(
    ['Package', esc(packageTier)],
    ['Type', esc(renewal ? 'Renewal' : 'New sale')],
    ['Payment method', esc(method)],
    ['Reference', esc(first.payment_reference || payload.batch?.id || '—')],
    ['Sold by', esc(seller)],
    ['Buyer', esc(buyer)],
    ['Today', `${esc(money(payload.totals?.today_amount || 0, currency))} · ${Number(payload.totals?.today_count || 0)} sale(s)`],
    ['This month', `${esc(money(payload.totals?.month_amount || 0, currency))} · ${Number(payload.totals?.month_count || 0)} sale(s)`],
  );

  const html = buildUltranetEmail({
    title,
    eyebrow: 'Preyone UltraNet WiFi · Ledger update',
    preheader: `${money(total, currency)} · ${packageTier} · ${bulk ? `${sales.length} vouchers` : first.voucher_code}`,
    badge,
    amount: {
      label: bulk ? 'BATCH TOTAL' : 'SALE AMOUNT',
      value: money(total, currency),
      meta: `${bulk ? `${sales.length} voucher${sales.length === 1 ? '' : 's'}` : first.voucher_code} · ${packageTier}`,
    },
    bodyHtml: body,
    details,
    cta: { label: 'Open Payment Logs', url: appLink('ceo-notices') },
    noteHtml: 'Generated automatically from the sales ledger. No action is required unless a figure looks wrong.',
  });

  const text = [
    label,
    `Amount: ${money(total, currency)}`,
    `Package: ${packageTier}`,
    bulk ? `Vouchers: ${salesCodes(sales)}` : `Voucher: ${first.voucher_code}`,
    `Payment method: ${method}`,
    `Reference: ${first.payment_reference || '—'}`,
    `Sold by: ${seller}`,
    `Buyer: ${buyer}`,
    `Recorded: ${when(first.sold_at)}`,
    `Today: ${money(payload.totals?.today_amount || 0, currency)} (${payload.totals?.today_count || 0} sales)`,
    `This month: ${money(payload.totals?.month_amount || 0, currency)} (${payload.totals?.month_count || 0} sales)`,
    '',
    'Preyone UltraNet WiFi · automated ledger notice',
  ].join('\n');

  return { subject: label, html, text };
}

export function buildDepletionNoticeEmail(payload: CeoDepletionPayload): {
  subject: string;
  html: string;
  text: string;
} {
  const pct = Math.max(0, Math.min(100, Number(payload.pct) || 0));
  const critical = Number(payload.tier_slot) >= 95 || pct >= 95;
  const packageTier = payload.package_tier || 'WiFi bundle';
  const holder = payload.holder_name || payload.last_sale?.holder_name || '';
  const phone = payload.holder_phone || payload.last_sale?.holder_phone || '';
  const buyer = [holder, phone].filter(Boolean).join(' · ') || 'Not captured';
  const sale = payload.last_sale;
  const remaining = Number(payload.remaining_mb) || Math.max(0, Number(payload.total_mb) - Number(payload.used_mb));

  const title = critical ? 'Voucher almost depleted' : 'Voucher running low';
  const subject = `Voucher ${payload.voucher_code} at ${Math.round(pct)}% — ${packageTier}`;
  const badge = {
    label: critical ? `${Math.round(pct)}% USED · CRITICAL` : `${Math.round(pct)}% USED · WARNING`,
    tone: (critical ? 'rose' : 'amber') as Tone,
  };

  const html = buildUltranetEmail({
    title,
    eyebrow: 'Preyone UltraNet WiFi · Data alert',
    preheader: `${payload.voucher_code} is at ${Math.round(pct)}% on ${packageTier}.`,
    badge,
    amount: {
      label: 'DATA USED',
      value: `${Math.round(pct)}%`,
      meta: `${gb(Number(payload.used_mb))} of ${gb(Number(payload.total_mb))} · ${gb(remaining)} remaining`,
    },
    bodyHtml: `<p style="margin:0 0 12px">A customer's bundle is <strong style="color:${MAIL.text}">about to run out</strong>.</p>
      <p style="margin:0">This is a good moment to offer a top-up or renewal before the customer goes offline.</p>`,
    details: [
      ['Voucher', `<span style="font-family:${MONO};font-size:13px;letter-spacing:0.4px">${esc(payload.voucher_code)}</span>`],
      ['Package', esc(packageTier)],
      ['Holder', esc(buyer)],
      ['Data used', `${esc(gb(Number(payload.used_mb)))} of ${esc(gb(Number(payload.total_mb)))}`],
      ['Remaining', esc(gb(remaining))],
      ['Threshold', critical ? 'Critical (95% slot)' : 'Warning (80% slot)'],
      ['Last sale', sale ? `${esc(money(Number(sale.amount), sale.currency))} · ${esc(sale.payment_method || 'Cash')}` : 'No local sale linked'],
      ['Last sale date', sale ? esc(when(sale.sold_at)) : '—'],
      ['Sold by', esc(sale?.sold_by_name || '—')],
    ],
    cta: { label: 'Open Consumption', url: appLink('consumption') },
    noteHtml: 'Sent once per threshold crossing. The alert re-arms automatically when the bundle is renewed or the quota resets.',
  });

  const text = [
    subject,
    `Voucher: ${payload.voucher_code}`,
    `Package: ${packageTier}`,
    `Holder: ${buyer}`,
    `Used: ${gb(Number(payload.used_mb))} of ${gb(Number(payload.total_mb))} (${Math.round(pct)}%)`,
    `Remaining: ${gb(remaining)}`,
    sale ? `Last sale: ${money(Number(sale.amount), sale.currency)} · ${sale.payment_method || 'Cash'} · ${when(sale.sold_at)}` : 'Last sale: no local sale linked',
    '',
    'Preyone UltraNet WiFi · automated data alert',
  ].join('\n');

  return { subject, html, text };
}

export interface FupAlertPayload {
  voucherCode: string;
  packageTier: string;
  holderName?: string | null;
  holderPhone?: string | null;
  usedMB: number;
  thresholdGB: number;
  cycleDays?: number | null;
  cycleNumber?: number | null;
  cycleStartedAt?: string | Date | null;
  cycleEndsAt?: string | Date | null;
  triggeredAt?: string | Date | null;
}

export function buildFupAlertEmail(payload: FupAlertPayload): {
  subject: string;
  html: string;
  text: string;
} {
  const voucherCode = String(payload.voucherCode || '').trim();
  const packageTier = String(payload.packageTier || 'Unlimited plan').trim() || 'Unlimited plan';
  const thresholdGB = Number(payload.thresholdGB) > 0 ? Number(payload.thresholdGB) : 0;
  const usedGB = Math.max(0, Number(payload.usedMB) || 0) / 1024;
  const pctRaw = thresholdGB > 0 ? (usedGB / thresholdGB) * 100 : 0;
  const pct = Math.max(0, Math.round(pctRaw));
  const meterPct = Math.min(100, Math.max(0, Math.round(pctRaw)));
  const overGB = Math.max(0, usedGB - thresholdGB);
  const usedStr = formatGB(usedGB);
  const thresholdStr = formatGB(thresholdGB);
  const overStr = formatGB(overGB);
  const tinyOver = overGB > 0 && overStr === '0';
  const overLabel = overGB > 0
    ? (tinyOver ? 'under 0.1 GB over allowance' : `${overStr} GB over allowance`)
    : '0 GB over · threshold reached';
  const statusOver = overGB > 0
    ? (tinyOver ? 'under 0.1 GB over' : `${overStr} GB over`)
    : 'threshold reached';
  const cycleDays = Number(payload.cycleDays) > 0 ? Number(payload.cycleDays) : null;
  const cycleNumber = Number(payload.cycleNumber) > 0 ? Number(payload.cycleNumber) : null;
  const triggeredAt = payload.triggeredAt || new Date();
  const codeTail = voucherCode.slice(-4).toUpperCase();
  const holderName = String(payload.holderName || '').trim() || 'Unknown holder';
  const holderPhone = String(payload.holderPhone || '').trim();
  const holderPlain = holderPhone ? `${holderName} (${holderPhone})` : holderName;
  const holderHtml = `${esc(holderName)}${holderPhone ? ` <span style="font-weight:400;color:${MAIL.dim}">· ${esc(holderPhone)}</span>` : ''}`;

  const cycleBits: string[] = [];
  if (payload.cycleStartedAt) cycleBits.push(whenDate(payload.cycleStartedAt));
  if (payload.cycleEndsAt) cycleBits.push(whenDate(payload.cycleEndsAt));
  const cycleRange = cycleBits.join(' → ');
  const cycleText = [
    cycleNumber ? `Cycle ${cycleNumber}` : '',
    cycleRange || (cycleNumber ? '' : 'Current cycle'),
  ].filter(Boolean).join(' · ');

  const subject = `FUP reached — ${packageTier} · voucher …${codeTail} (${usedStr} / ${thresholdStr} GB)`;
  const overText = overLabel;
  const statusText = `${usedStr} GB used of ${thresholdStr} GB allowance · ${statusOver}`;
  const ctaUrl = appLink('ultranet/consumption', { voucher: voucherCode });
  const termsUrl = 'https://wifi.preyone.com/terms.html#fup';
  const ruijieUrl = 'https://cloud.ruijienetworks.com';

  const checklist = [
    'Keep the connection active — do not disconnect the customer.',
    'Open the voucher in the admin Consumption tab and apply the agreed FUP speed there (or in Ruijie Cloud).',
    'Normal priority restores when the voucher renews or the next cycle begins.',
  ]
    .map(
      (line) => `<tr>
        <td width="14" valign="top" style="width:14px;padding:2px 0 0;color:#fbbf24;font-family:${SANS};font-size:11px;line-height:1.6">●</td>
        <td style="padding:0 0 4px;font-family:${SANS};font-size:12px;line-height:1.6;color:${MAIL.muted}">${esc(line)}</td>
      </tr>`
    )
    .join('');

  const afterAmountHtml = `
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%;border-collapse:separate;background:${MAIL.panelSoft};border:1px solid ${MAIL.line};border-radius:14px;margin:10px 0 0">
      <tr><td style="padding:14px 16px 13px;font-family:${SANS}">
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%"><tr>
          <td style="font-size:9.5px;line-height:1.4;letter-spacing:1.7px;text-transform:uppercase;color:${MAIL.dim};font-weight:700">Usage meter</td>
          <td align="right" style="font-size:10px;line-height:1.4;letter-spacing:1.2px;text-transform:uppercase;color:#fcd34d;font-weight:700">Threshold crossed</td>
        </tr></table>
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%;margin-top:10px;border-collapse:collapse;border-radius:999px;overflow:hidden">
          <tr>
            <td width="${meterPct}%" height="10" bgcolor="#fbbf24" style="width:${meterPct}%;height:10px;line-height:10px;font-size:0;background:#fbbf24;background-image:linear-gradient(90deg,#fbbf24,#fb7185);border-radius:999px">&nbsp;</td>
            ${meterPct < 100 ? `<td width="${100 - meterPct}%" height="10" bgcolor="#1b2942" style="width:${100 - meterPct}%;height:10px;line-height:10px;font-size:0;background:#1b2942">&nbsp;</td>` : ''}
          </tr>
        </table>
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%;margin-top:8px"><tr>
          <td style="font-size:10px;line-height:1.4;color:${MAIL.dim}">0 GB</td>
          <td align="center" style="font-size:10px;line-height:1.4;color:${MAIL.dim}">FUP threshold ${thresholdStr} GB</td>
          <td align="right" style="font-size:10px;line-height:1.4;color:#fcd34d;font-weight:700">${usedStr} GB used</td>
        </tr></table>
      </td></tr>
    </table>
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%;border-collapse:separate;background:#121827;border:1px solid rgba(251,191,36,0.42);border-radius:14px;margin:12px 0 0">
      <tr>
        <td width="4" style="width:4px;background:#fbbf24;border-radius:14px 0 0 14px;font-size:0;line-height:0">&nbsp;</td>
        <td style="padding:16px 18px 14px 16px;font-family:${SANS}">
          <div style="font-size:9.5px;line-height:1.4;letter-spacing:1.7px;text-transform:uppercase;color:#fcd34d;font-weight:700">Action required · Manual Ruijie step</div>
          <div style="margin-top:6px;font-size:16px;line-height:1.35;font-weight:700;color:${MAIL.text}">Apply the FUP speed policy</div>
          <div style="margin-top:6px;font-size:13px;line-height:1.65;color:${MAIL.muted}">This alert does not change the customer's speed automatically. Open this voucher in the admin Consumption tab to set the agreed FUP speed (applied in Ruijie Cloud), or adjust it directly in Ruijie Cloud for the remainder of this cycle.</div>
          <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%;margin-top:12px;border-collapse:collapse">${checklist}</table>
        </td>
      </tr>
    </table>`;

  const details: Array<[string, string]> = [
    ['Holder', holderHtml],
    ['Voucher', `<span style="font-family:${MONO};font-size:13px;letter-spacing:0.4px">${esc(voucherCode)}</span>`],
    ['Plan', `${esc(packageTier)}${cycleDays ? ` <span style="font-weight:400;color:${MAIL.dim}">· ${cycleDays}-day cycle</span>` : ''}`],
    ['FUP allowance', `${thresholdStr} GB per cycle`],
    ['Data used', `<strong style="color:#fcd34d">${usedStr} GB</strong> <span style="font-weight:400;color:${MAIL.dim}">· ${pct}% of allowance</span>`],
    ['Remaining', overGB > 0 ? `<span style="color:#fda4af">${esc(overLabel)}</span>` : `<span style="color:#6ee7b7">${esc(overLabel)}</span>`],
  ];
  if (cycleText) details.push(['Cycle', esc(cycleText)]);
  details.push(['Alert sent', esc(when(triggeredAt))]);

  const html = buildUltranetEmail({
    title: 'Fair Usage Policy limit reached',
    eyebrow: 'Preyone UltraNet WiFi · Fair Usage Policy',
    preheader: `${packageTier} · voucher ${voucherCode} · ${usedStr} of ${thresholdStr} GB used · manual Ruijie action required`,
    badge: { label: 'FUP THRESHOLD REACHED', tone: 'amber' },
    amount: {
      label: 'FUP ALLOWANCE USED',
      value: `${pct}%`,
      meta: statusText,
      tone: 'amber',
    },
    bodyHtml: `<p style="margin:0 0 12px">A Preyone UltraNet customer has reached the <strong style="color:${MAIL.text}">Fair Usage Policy allowance</strong> for their plan. Their connection stays active and the FUP notice is live on their <strong style="color:${MAIL.text}">/data</strong> portal.</p>
      <p style="margin:0">No speed change has been applied automatically — <strong style="color:#fcd34d">manual action is required</strong> for this cycle.</p>`,
    afterAmountHtml,
    details,
    cta: { label: 'Open Voucher & Set Speed', url: ctaUrl },
    noteHtml: `Need the policy wording? <a href="${termsUrl}" style="color:${MAIL.cyanSoft};text-decoration:underline">Read the Fair Usage Policy</a> &nbsp;·&nbsp; <a href="${ruijieUrl}" style="color:${MAIL.cyanSoft};text-decoration:underline">Open Ruijie Cloud</a><br>Fires once per voucher cycle and re-arms when the voucher is renewed or the cycle resets.`,
    footerNote: 'Fair Usage Policy alert',
  });

  const text = [
    'FAIR USAGE POLICY LIMIT REACHED',
    '',
    `Holder: ${holderPlain}`,
    `Voucher: ${voucherCode} (${packageTier})`,
    `Usage: ${usedStr} GB of ${thresholdStr} GB (${pct}%) — ${overText}`,
    `Cycle: ${cycleText || 'Current cycle'}`,
    `Alert sent: ${when(triggeredAt)}`,
    '',
    'ACTION REQUIRED: No speed change has been applied automatically. Open this voucher in the admin Consumption tab to apply the agreed FUP speed (applied in Ruijie Cloud), or adjust it directly in Ruijie Cloud for the remainder of the cycle. Keep the connection active.',
    '',
    'The customer was notified on their /data portal. This alert fires once per voucher cycle and re-arms on renewal or cycle reset.',
    `Open voucher & set FUP speed: ${ctaUrl}`,
    `Read the Fair Usage Policy: ${termsUrl}`,
    '',
    'Preyone UltraNet WiFi · Fair Usage Policy alert',
  ].join('\n');

  return { subject, html, text };
}

/** Used by `POST /api/admin/ceo-notices/test` and by the admin template preview. */
export type PendingPaymentDigestRow = {
  voucherCode: string;
  packageTier?: string | null;
  amount: number;
  currency?: string | null;
  holderName?: string | null;
  holderPhone?: string | null;
  soldAt?: string | Date | null;
  soldByName?: string | null;
  paymentNote?: string | null;
};

export function buildPendingPaymentsDigestEmail(payload: {
  rows: PendingPaymentDigestRow[];
  generatedAt?: string | Date | null;
}): { subject: string; text: string; html: string } {
  const rows = Array.isArray(payload.rows) ? payload.rows : [];
  const total = rows.reduce((sum, r) => sum + (Number(r.amount) || 0), 0);
  const count = rows.length;
  const currency = rows.find((r) => r.currency)?.currency || 'USD';
  const totalStr = money(total, currency);
  const generatedAt = when(payload.generatedAt || new Date());
  const ctaUrl = appLink('ultranet/vouchers');

  const oldestMs = rows
    .map((r) => (r.soldAt ? new Date(r.soldAt).getTime() : NaN))
    .filter((n) => Number.isFinite(n))
    .sort((a, b) => a - b)[0];
  const oldestDays = Number.isFinite(oldestMs)
    ? Math.max(0, Math.floor((Date.now() - oldestMs) / 86400000))
    : null;
  const oldestLabel = oldestDays == null ? '—' : oldestDays === 0 ? 'Today' : `${oldestDays} day${oldestDays === 1 ? '' : 's'}`;
  const newestMs = rows
    .map((r) => (r.soldAt ? new Date(r.soldAt).getTime() : NaN))
    .filter((n) => Number.isFinite(n))
    .sort((a, b) => b - a)[0];
  const newestLabel = Number.isFinite(newestMs) ? when(new Date(newestMs)) : '—';
  const avg = count > 0 ? total / count : 0;
  const avgStr = money(avg, currency);

  const rowsHtml = rows.slice(0, 60).map((r, idx) => {
    const code = esc(String(r.voucherCode || '').toUpperCase());
    const pkg = esc(r.packageTier || 'Package');
    const amount = esc(money(Number(r.amount || 0), r.currency || currency));
    const holder = esc([r.holderName, r.holderPhone].filter(Boolean).join(' · ') || '—');
    const sold = esc(when(r.soldAt));
    const by = esc(r.soldByName || '—');
    const note = esc(r.paymentNote || '');
    const bg = idx % 2 === 0 ? 'rgba(255,255,255,0.018)' : 'rgba(245,158,11,0.035)';
    return `<tr style="background:${bg}">
      <td style="padding:12px 10px;border-top:1px solid ${MAIL.line};font-family:'SFMono-Regular',Consolas,'Liberation Mono',Menlo,monospace;font-size:12px;line-height:1.45;color:#bff9ff;white-space:nowrap;vertical-align:top">${code}</td>
      <td style="padding:12px 10px;border-top:1px solid ${MAIL.line};font-size:12px;line-height:1.5;color:${MAIL.text};white-space:nowrap;vertical-align:top">${pkg}</td>
      <td style="padding:12px 10px;border-top:1px solid ${MAIL.line};font-size:12px;line-height:1.5;color:#fde68a;font-weight:800;white-space:nowrap;vertical-align:top">${amount}</td>
      <td style="padding:12px 10px;border-top:1px solid ${MAIL.line};font-size:12px;line-height:1.55;color:${MAIL.muted};min-width:170px;vertical-align:top">${holder}${note ? `<div style="margin-top:4px;font-size:11px;line-height:1.5;color:#94a3b8">Note: ${note}</div>` : ''}</td>
      <td style="padding:12px 10px;border-top:1px solid ${MAIL.line};font-size:11px;line-height:1.55;color:${MAIL.dim};white-space:nowrap;vertical-align:top">${sold}</td>
      <td style="padding:12px 10px;border-top:1px solid ${MAIL.line};font-size:12px;line-height:1.5;color:${MAIL.muted};white-space:nowrap;vertical-align:top">${by}</td>
    </tr>`;
  }).join('');

  const more = count > 60
    ? `<div style="margin-top:10px;font-size:12px;line-height:1.6;color:${MAIL.dim}">Showing 60 of ${count} pending payments. Open the admin console for the full live list.</div>`
    : '';

  const subject = `Pending collections (${count}) — ${totalStr} outstanding`;
  const html = buildUltranetEmail({
    preheader: `Collections alert: ${count} voucher${count === 1 ? '' : 's'} issued on credit, ${totalStr} still outstanding.`,
    eyebrow: 'Preyone UltraNet WiFi · Collections Command',
    badge: { label: 'OUTSTANDING COLLECTIONS', tone: 'amber' },
    title: 'Pending voucher payments require collection',
    amount: { label: 'TOTAL OUTSTANDING', value: totalStr, tone: 'amber' },
    afterAmountHtml: `
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:0 0 16px;border-collapse:separate;border-spacing:0;background:${MAIL.panelSoft};border:1px solid rgba(245,158,11,0.28);border-radius:14px;overflow:hidden">
        <tr>
          <td style="padding:16px 18px">
            <div style="font-size:9.5px;line-height:1.4;letter-spacing:1.8px;text-transform:uppercase;color:#fcd34d;font-weight:700">Collections status · Action required</div>
            <div style="margin-top:8px;font-size:17px;line-height:1.35;font-weight:800;color:${MAIL.text}">Voucher issued on credit — payment not yet collected</div>
            <div style="margin-top:8px;font-size:13px;line-height:1.75;color:${MAIL.muted}">These vouchers are active/issued, but the money is <strong style="color:${MAIL.text}">not counted as collected revenue</strong> until payment is recorded. When the client pays, mark the sale as paid in Admin to close the collection loop and notify the client automatically.</div>
          </td>
        </tr>
      </table>
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:0 0 16px;border-collapse:separate;border-spacing:0;background:#091225;border:1px solid ${MAIL.line};border-radius:14px;overflow:hidden">
        <tr>
          <td width="25%" style="padding:14px 14px;border-right:1px solid ${MAIL.line};vertical-align:top">
            <div style="font-size:9px;line-height:1.4;letter-spacing:1.4px;text-transform:uppercase;color:#8ad9ea;font-weight:700">Pending vouchers</div>
            <div style="margin-top:8px;font-size:24px;line-height:1.05;font-weight:800;color:${MAIL.text}">${count}</div>
          </td>
          <td width="25%" style="padding:14px 14px;border-right:1px solid ${MAIL.line};vertical-align:top">
            <div style="font-size:9px;line-height:1.4;letter-spacing:1.4px;text-transform:uppercase;color:#8ad9ea;font-weight:700">Total owed</div>
            <div style="margin-top:8px;font-size:24px;line-height:1.05;font-weight:800;color:#fde68a">${esc(totalStr)}</div>
          </td>
          <td width="25%" style="padding:14px 14px;border-right:1px solid ${MAIL.line};vertical-align:top">
            <div style="font-size:9px;line-height:1.4;letter-spacing:1.4px;text-transform:uppercase;color:#8ad9ea;font-weight:700">Average owed</div>
            <div style="margin-top:8px;font-size:24px;line-height:1.05;font-weight:800;color:${MAIL.text}">${esc(avgStr)}</div>
          </td>
          <td width="25%" style="padding:14px 14px;vertical-align:top">
            <div style="font-size:9px;line-height:1.4;letter-spacing:1.4px;text-transform:uppercase;color:#8ad9ea;font-weight:700">Oldest pending</div>
            <div style="margin-top:8px;font-size:24px;line-height:1.05;font-weight:800;color:${MAIL.text}">${esc(oldestLabel)}</div>
          </td>
        </tr>
      </table>
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:0 0 16px;border-collapse:separate;border-spacing:0;background:rgba(0,240,255,0.04);border:1px solid rgba(0,240,255,0.14);border-radius:12px;overflow:hidden">
        <tr>
          <td style="padding:12px 16px">
            <div style="font-size:9px;line-height:1.4;letter-spacing:1.5px;text-transform:uppercase;color:#8ad9ea;font-weight:700">How to record payment (when client pays)</div>
            <div style="margin-top:6px;font-size:12px;line-height:1.8;color:${MAIL.muted}">1. Open <strong style="color:${MAIL.text}">Admin → WiFi Vouchers → Vouchers</strong> (or the button below).<br>2. Find the voucher in the <strong style="color:${MAIL.text}">Pending Payments</strong> panel at the top.<br>3. Click <strong style="color:${MAIL.text}">Mark Paid</strong> (or <strong style="color:${MAIL.text}">Mark Batch Paid</strong> for batch sales) and confirm the payment method/reference.<br>4. The system records collected revenue, queues the sale notice, and sends the client a payment-received confirmation in the web app.</div>
          </td>
        </tr>
      </table>`,
    details: [
      ['Generated', generatedAt],
      ['Pending count', String(count)],
      ['Total outstanding', totalStr],
      ['Newest pending', newestLabel],
      ['Oldest pending', oldestLabel],
      ['Revenue status', 'Not counted until marked paid'],
    ],
    bodyHtml: `<p style="margin:0 0 12px;font-size:13px;line-height:1.75;color:${MAIL.muted}">The vouchers below were issued on credit (payment pending). They remain visible for tracking and client reminders, but they are excluded from collected revenue until an admin confirms payment.</p>
      <div style="margin:0 0 12px;font-size:12px;line-height:1.7;color:${MAIL.dim}">Automatic controls active: 20% data-used client reminder · activation alert when a credit voucher comes into use · payment-received confirmation when marked paid.</div>
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="border-collapse:separate;border-spacing:0;border:1px solid ${MAIL.line};border-radius:12px;overflow:hidden;background:#081120">
        <thead>
          <tr style="background:rgba(245,158,11,0.08)">
            <th align="left" style="padding:10px 10px;font-size:9px;line-height:1.4;letter-spacing:1.4px;text-transform:uppercase;color:#fcd34d;font-weight:700">Voucher</th>
            <th align="left" style="padding:10px 10px;font-size:9px;line-height:1.4;letter-spacing:1.4px;text-transform:uppercase;color:#fcd34d;font-weight:700">Package</th>
            <th align="left" style="padding:10px 10px;font-size:9px;line-height:1.4;letter-spacing:1.4px;text-transform:uppercase;color:#fcd34d;font-weight:700">Amount</th>
            <th align="left" style="padding:10px 10px;font-size:9px;line-height:1.4;letter-spacing:1.4px;text-transform:uppercase;color:#fcd34d;font-weight:700">Holder / Note</th>
            <th align="left" style="padding:10px 10px;font-size:9px;line-height:1.4;letter-spacing:1.4px;text-transform:uppercase;color:#fcd34d;font-weight:700">Sold</th>
            <th align="left" style="padding:10px 10px;font-size:9px;line-height:1.4;letter-spacing:1.4px;text-transform:uppercase;color:#fcd34d;font-weight:700">By</th>
          </tr>
        </thead>
        <tbody>${rowsHtml || `<tr><td colspan="6" style="padding:14px 10px;font-size:12px;line-height:1.6;color:${MAIL.dim}">No pending payments.</td></tr>`}</tbody>
      </table>
      ${more}`,
    cta: { label: 'Open Vouchers & Mark Paid', url: ctaUrl },
    footerNote: 'pending collections command',
  });

  const text = [
    subject,
    '',
    `Generated: ${generatedAt}`,
    `Pending vouchers: ${count}`,
    `Total outstanding: ${totalStr}`,
    `Average owed: ${avgStr}`,
    `Oldest pending: ${oldestLabel}`,
    'Revenue status: not counted until marked paid',
    '',
    'How to record payment:',
    '1. Admin -> WiFi Vouchers -> Vouchers',
    '2. Find the voucher in the Pending Payments panel',
    '3. Click Mark Paid (or Mark Batch Paid) and confirm method/reference',
    '',
    ...rows.map((r) => {
      const code = String(r.voucherCode || '').toUpperCase();
      const who = [r.holderName, r.holderPhone].filter(Boolean).join(' / ') || 'Unknown holder';
      const amt = money(Number(r.amount || 0), r.currency || currency);
      const soldWhen = when(r.soldAt);
      return `- ${code} · ${r.packageTier || 'Package'} · ${amt} · ${who} · sold ${soldWhen}${r.soldByName ? ` by ${r.soldByName}` : ''}${r.paymentNote ? ` · note: ${r.paymentNote}` : ''}`;
    }),
    '',
    `Open vouchers & mark paid: ${ctaUrl}`,
  ].join('\n');

  return { subject, text, html };
}

/**
 * Immediate notice sent when a credit sale is recorded (single voucher or a
 * bulk batch). It uses the same UltraNet Collections shell as the daily digest
 * so single and bulk pending sales get the same branded email treatment.
 */
export function buildPendingPaymentCreatedEmail(payload: {
  rows: PendingPaymentDigestRow[];
  batchId?: string | null;
  outstandingCount?: number | null;
  outstandingTotal?: number | null;
  generatedAt?: string | Date | null;
}): { subject: string; text: string; html: string } {
  const rows = Array.isArray(payload.rows) ? payload.rows : [];
  const count = rows.length;
  const currency = rows.find((r) => r.currency)?.currency || 'USD';
  const total = rows.reduce((sum, r) => sum + (Number(r.amount) || 0), 0);
  const totalStr = money(total, currency);
  const generatedAt = when(payload.generatedAt || new Date());
  const ctaUrl = appLink('ultranet/vouchers');
  const batchId = payload.batchId ? String(payload.batchId) : null;
  const isBatch = count > 1 || !!batchId;
  const outstandingCount = payload.outstandingCount == null ? count : Math.max(count, Number(payload.outstandingCount) || count);
  const outstandingTotal = payload.outstandingTotal == null
    ? total
    : Math.max(total, Number(payload.outstandingTotal) || total);
  const outstandingStr = money(outstandingTotal, currency);
  const packageTier = rows.find((r) => r.packageTier)?.packageTier || 'Package';
  const soldBy = rows.find((r) => r.soldByName)?.soldByName || '—';

  const rowsHtml = rows.slice(0, 60).map((r, idx) => {
    const code = esc(String(r.voucherCode || '').toUpperCase());
    const pkg = esc(r.packageTier || 'Package');
    const amount = esc(money(Number(r.amount || 0), r.currency || currency));
    const holder = esc([r.holderName, r.holderPhone].filter(Boolean).join(' · ') || '—');
    const sold = esc(when(r.soldAt));
    const note = esc(r.paymentNote || '');
    const bg = idx % 2 === 0 ? 'rgba(255,255,255,0.018)' : 'rgba(245,158,11,0.035)';
    return `<tr style="background:${bg}">
      <td style="padding:12px 10px;border-top:1px solid ${MAIL.line};font-family:'SFMono-Regular',Consolas,'Liberation Mono',Menlo,monospace;font-size:12px;line-height:1.45;color:#bff9ff;white-space:nowrap;vertical-align:top">${code}</td>
      <td style="padding:12px 10px;border-top:1px solid ${MAIL.line};font-size:12px;line-height:1.5;color:${MAIL.text};white-space:nowrap;vertical-align:top">${pkg}</td>
      <td style="padding:12px 10px;border-top:1px solid ${MAIL.line};font-size:12px;line-height:1.5;color:#fde68a;font-weight:800;white-space:nowrap;vertical-align:top">${amount}</td>
      <td style="padding:12px 10px;border-top:1px solid ${MAIL.line};font-size:12px;line-height:1.55;color:${MAIL.muted};min-width:170px;vertical-align:top">${holder}${note ? `<div style="margin-top:4px;font-size:11px;line-height:1.5;color:#94a3b8">Note: ${note}</div>` : ''}</td>
      <td style="padding:12px 10px;border-top:1px solid ${MAIL.line};font-size:11px;line-height:1.55;color:${MAIL.dim};white-space:nowrap;vertical-align:top">${sold}</td>
    </tr>`;
  }).join('');

  const more = count > 60
    ? `<div style="margin-top:10px;font-size:12px;line-height:1.6;color:${MAIL.dim}">Showing 60 of ${count} new pending voucher(s). Open the admin console for the full list.</div>`
    : '';

  const subject = isBatch
    ? `Pending payment recorded — ${count} vouchers · ${totalStr} owed`
    : `Pending payment recorded — ${String(rows[0]?.voucherCode || '').toUpperCase()} · ${totalStr} owed`;

  const html = buildUltranetEmail({
    preheader: isBatch
      ? `${count} vouchers issued on credit (${totalStr}). Payment still pending.`
      : `Voucher ${String(rows[0]?.voucherCode || '').toUpperCase()} issued on credit (${totalStr}). Payment still pending.`,
    eyebrow: 'Preyone UltraNet WiFi · Collections Command',
    badge: { label: 'PAYMENT PENDING · RECORDED', tone: 'amber' },
    title: isBatch ? 'Bulk vouchers issued on credit' : 'Voucher issued on credit — payment pending',
    amount: {
      label: 'AMOUNT RECORDED AS PENDING',
      value: totalStr,
      tone: 'amber',
      meta: `${count} voucher${count === 1 ? '' : 's'} · ${packageTier}`,
    },
    afterAmountHtml: `
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:0 0 16px;border-collapse:separate;border-spacing:0;background:${MAIL.panelSoft};border:1px solid rgba(245,158,11,0.28);border-radius:14px;overflow:hidden">
        <tr>
          <td style="padding:16px 18px">
            <div style="font-size:9.5px;line-height:1.4;letter-spacing:1.8px;text-transform:uppercase;color:#fcd34d;font-weight:700">Payment pending · Action required</div>
            <div style="margin-top:8px;font-size:17px;line-height:1.35;font-weight:800;color:${MAIL.text}">Voucher${count === 1 ? '' : 's'} issued before payment — not in collected revenue</div>
            <div style="margin-top:8px;font-size:13px;line-height:1.75;color:${MAIL.muted}">This ${isBatch ? 'batch was' : 'voucher was'} recorded as <strong style="color:${MAIL.text}">pending payment (sold on credit)</strong>. The client can use the voucher, but the money is <strong style="color:${MAIL.text}">not counted as collected revenue</strong> until an admin records the payment.</div>
          </td>
        </tr>
      </table>
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:0 0 16px;border-collapse:separate;border-spacing:0;background:#091225;border:1px solid ${MAIL.line};border-radius:14px;overflow:hidden">
        <tr>
          <td width="33.33%" style="padding:14px 14px;border-right:1px solid ${MAIL.line};vertical-align:top">
            <div style="font-size:9px;line-height:1.4;letter-spacing:1.4px;text-transform:uppercase;color:#8ad9ea;font-weight:700">New pending</div>
            <div style="margin-top:8px;font-size:24px;line-height:1.05;font-weight:800;color:${MAIL.text}">${count}</div>
            <div style="margin-top:6px;font-size:11px;line-height:1.5;color:${MAIL.dim}">${esc(totalStr)}</div>
          </td>
          <td width="33.33%" style="padding:14px 14px;border-right:1px solid ${MAIL.line};vertical-align:top">
            <div style="font-size:9px;line-height:1.4;letter-spacing:1.4px;text-transform:uppercase;color:#8ad9ea;font-weight:700">All outstanding</div>
            <div style="margin-top:8px;font-size:24px;line-height:1.05;font-weight:800;color:#fde68a">${esc(outstandingStr)}</div>
            <div style="margin-top:6px;font-size:11px;line-height:1.5;color:${MAIL.dim}">${outstandingCount} voucher(s) total</div>
          </td>
          <td width="33.33%" style="padding:14px 14px;vertical-align:top">
            <div style="font-size:9px;line-height:1.4;letter-spacing:1.4px;text-transform:uppercase;color:#8ad9ea;font-weight:700">Sold by</div>
            <div style="margin-top:8px;font-size:15px;line-height:1.3;font-weight:800;color:${MAIL.text}">${esc(soldBy)}</div>
            <div style="margin-top:6px;font-size:11px;line-height:1.5;color:${MAIL.dim}">${esc(generatedAt)}</div>
          </td>
        </tr>
      </table>
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:0 0 16px;border-collapse:separate;border-spacing:0;background:rgba(0,240,255,0.04);border:1px solid rgba(0,240,255,0.14);border-radius:12px;overflow:hidden">
        <tr>
          <td style="padding:12px 16px">
            <div style="font-size:9px;line-height:1.4;letter-spacing:1.5px;text-transform:uppercase;color:#8ad9ea;font-weight:700">How to record payment (when client pays)</div>
            <div style="margin-top:6px;font-size:12px;line-height:1.8;color:${MAIL.muted}">1. Open <strong style="color:${MAIL.text}">Admin → WiFi Vouchers → Vouchers</strong> (or the button below).<br>2. Find the voucher in the <strong style="color:${MAIL.text}">Pending Payments</strong> panel at the top.<br>3. Click <strong style="color:${MAIL.text}">Mark Paid</strong> (or <strong style="color:${MAIL.text}">Mark Batch Paid</strong>) and confirm the payment method/reference.<br>4. The system records collected revenue, queues the sale notice, and sends the client a payment-received confirmation in the web app.</div>
          </td>
        </tr>
      </table>`,
    details: [
      ['Recorded', generatedAt],
      ['Type', isBatch ? `Bulk credit batch (${count} vouchers)` : 'Single credit sale'],
      ['Pending amount', totalStr],
      ['All outstanding', `${outstandingStr} · ${outstandingCount} voucher(s)`],
      ...(batchId ? [['Batch', batchId] as [string, string]] : []),
      ['Revenue status', 'Not counted until marked paid'],
    ],
    bodyHtml: `<p style="margin:0 0 12px;font-size:13px;line-height:1.75;color:${MAIL.muted}">The ${count === 1 ? 'voucher' : 'vouchers'} below ${count === 1 ? 'was' : 'were'} issued on credit with payment pending. They remain visible for collection tracking and client reminders, but are excluded from collected revenue until an admin confirms payment.</p>
      <div style="margin:0 0 12px;font-size:12px;line-height:1.7;color:${MAIL.dim}">Automatic controls active: 20% data-used client reminder · activation alert when a credit voucher comes into use · payment-received confirmation when marked paid.</div>
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="border-collapse:separate;border-spacing:0;border:1px solid ${MAIL.line};border-radius:12px;overflow:hidden;background:#081120">
        <thead>
          <tr style="background:rgba(245,158,11,0.08)">
            <th align="left" style="padding:10px 10px;font-size:9px;line-height:1.4;letter-spacing:1.4px;text-transform:uppercase;color:#fcd34d;font-weight:700">Voucher</th>
            <th align="left" style="padding:10px 10px;font-size:9px;line-height:1.4;letter-spacing:1.4px;text-transform:uppercase;color:#fcd34d;font-weight:700">Package</th>
            <th align="left" style="padding:10px 10px;font-size:9px;line-height:1.4;letter-spacing:1.4px;text-transform:uppercase;color:#fcd34d;font-weight:700">Amount</th>
            <th align="left" style="padding:10px 10px;font-size:9px;line-height:1.4;letter-spacing:1.4px;text-transform:uppercase;color:#fcd34d;font-weight:700">Holder / Note</th>
            <th align="left" style="padding:10px 10px;font-size:9px;line-height:1.4;letter-spacing:1.4px;text-transform:uppercase;color:#fcd34d;font-weight:700">Sold</th>
          </tr>
        </thead>
        <tbody>${rowsHtml || `<tr><td colspan="5" style="padding:14px 10px;font-size:12px;line-height:1.6;color:${MAIL.dim}">No pending vouchers.</td></tr>`}</tbody>
      </table>
      ${more}`,
    cta: { label: 'Open Vouchers & Mark Paid', url: ctaUrl },
    footerNote: 'pending payment recorded',
  });

  const text = [
    subject,
    '',
    `Recorded: ${generatedAt}`,
    `Type: ${isBatch ? `Bulk credit batch (${count} vouchers)` : 'Single credit sale'}`,
    `Pending amount: ${totalStr}`,
    `All outstanding: ${outstandingStr} (${outstandingCount} voucher(s))`,
    ...(batchId ? [`Batch: ${batchId}`] : []),
    'Revenue status: not counted until marked paid',
    '',
    'How to record payment:',
    '1. Admin -> WiFi Vouchers -> Vouchers',
    '2. Find the voucher in the Pending Payments panel',
    '3. Click Mark Paid (or Mark Batch Paid) and confirm method/reference',
    '',
    ...rows.map((r) => {
      const code = String(r.voucherCode || '').toUpperCase();
      const who = [r.holderName, r.holderPhone].filter(Boolean).join(' / ') || 'Unknown holder';
      const amt = money(Number(r.amount || 0), r.currency || currency);
      const soldWhen = when(r.soldAt);
      return `- ${code} · ${r.packageTier || 'Package'} · ${amt} · ${who} · sold ${soldWhen}${r.soldByName ? ` by ${r.soldByName}` : ''}${r.paymentNote ? ` · note: ${r.paymentNote}` : ''}`;
    }),
    '',
    `Open vouchers & mark paid: ${ctaUrl}`,
  ].join('\n');

  return { subject, text, html };
}

export function buildPendingPaymentActivatedEmail(payload: {
  voucherCode: string;
  packageTier?: string | null;
  amount?: number | null;
  currency?: string | null;
  holderName?: string | null;
  holderPhone?: string | null;
  soldAt?: string | Date | null;
  soldByName?: string | null;
  activatedAt?: string | Date | null;
  paymentNote?: string | null;
}): { subject: string; text: string; html: string } {
  const voucherCode = String(payload.voucherCode || '').toUpperCase();
  const packageTier = String(payload.packageTier || 'Package');
  const currency = String(payload.currency || 'USD');
  const amount = Number(payload.amount || 0);
  const amountStr = money(amount, currency);
  const activatedAt = when(payload.activatedAt || new Date());
  const soldAt = when(payload.soldAt);
  const holder = [payload.holderName, payload.holderPhone].filter(Boolean).join(' · ') || '—';
  const soldBy = payload.soldByName || '—';
  const note = payload.paymentNote || '';
  const ctaUrl = appLink('ultranet/vouchers');

  const subject = `Pending-payment voucher activated - ${voucherCode} (${packageTier})`;
  const html = buildUltranetEmail({
    preheader: `Pending payment: ${voucherCode} is now activated and in use. ${amountStr} still owed.`,
    eyebrow: 'Preyone UltraNet WiFi · Collections Alert',
    badge: { label: 'PENDING PAYMENT · IN USE', tone: 'amber' },
    title: 'Pending-payment voucher is now active',
    amount: { label: 'AMOUNT STILL OWED', value: amountStr, tone: 'amber' },
    afterAmountHtml: `
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:0 0 16px;border-collapse:separate;border-spacing:0;background:${MAIL.panelSoft};border:1px solid rgba(245,158,11,0.24);border-radius:12px;overflow:hidden">
        <tr>
          <td style="padding:14px 16px">
            <div style="font-size:9.5px;line-height:1.4;letter-spacing:1.7px;text-transform:uppercase;color:#fcd34d;font-weight:700">Voucher activated — Payment still pending</div>
            <div style="margin-top:6px;font-size:16px;line-height:1.35;font-weight:700;color:${MAIL.text}">This voucher was sold on credit and is now being used</div>
            <div style="margin-top:6px;font-size:13px;line-height:1.7;color:${MAIL.muted}">The client has activated the voucher. Collect payment and mark it as received in Admin → WiFi Vouchers → Vouchers → Pending Payments so revenue is recorded correctly.</div>
          </td>
        </tr>
      </table>`,
    details: [
      ['Voucher', voucherCode],
      ['Package', packageTier],
      ['Holder', holder],
      ['Amount owed', amountStr],
      ['Sold at', soldAt],
      ['Sold by', soldBy],
      ['Activated / in use', activatedAt],
      ['Revenue status', 'Not counted until marked paid'],
    ],
    bodyHtml: `<p style="margin:0;font-size:13px;line-height:1.7;color:${MAIL.muted}">A voucher issued as <strong style="color:${MAIL.text}">pending payment (sold on credit)</strong> has been activated and is now in use.${note ? `<br><br><strong style="color:${MAIL.text}">Note:</strong> ${esc(note)}` : ''}</p>`,
    cta: { label: 'Open Vouchers & Mark Paid', url: ctaUrl },
    footerNote: 'pending payment activation alert',
  });

  const text = [
    subject,
    '',
    `Voucher: ${voucherCode}`,
    `Package: ${packageTier}`,
    `Holder: ${holder}`,
    `Amount owed: ${amountStr}`,
    `Sold at: ${soldAt}`,
    `Sold by: ${soldBy}`,
    `Activated / in use: ${activatedAt}`,
    'Revenue status: not counted until marked paid',
    note ? `Note: ${note}` : '',
    '',
    `Open vouchers & mark paid: ${ctaUrl}`,
  ].filter(Boolean).join('\n');

  return { subject, text, html };
}

export function buildTestNoticeEmail(kind: 'sale' | 'depletion' | 'fup' = 'sale'): {
  subject: string;
  html: string;
  text: string;
} {
  const now = new Date().toISOString();
  if (kind === 'fup') {
    const nowMs = Date.now();
    return buildFupAlertEmail({
      voucherCode: 'precore-demo01',
      packageTier: 'PreCore',
      holderName: 'Demo Customer',
      holderPhone: '0771 327 202',
      usedMB: 84.1 * 1024,
      thresholdGB: 80,
      cycleDays: 30,
      cycleNumber: 1,
      cycleStartedAt: new Date(nowMs - 12 * 24 * 60 * 60 * 1000).toISOString(),
      cycleEndsAt: new Date(nowMs + 18 * 24 * 60 * 60 * 1000).toISOString(),
      triggeredAt: now,
    });
  }
  if (kind === 'depletion') {
    return buildDepletionNoticeEmail({
      kind: 'depletion',
      voucher_code: 'prego-demo01',
      tier_slot: 95,
      pct: 96,
      used_mb: 30 * 1024 * 0.96,
      total_mb: 30 * 1024,
      remaining_mb: 30 * 1024 * 0.04,
      package_tier: 'PreGo',
      holder_name: 'Demo Customer',
      holder_phone: '0771 327 202',
      last_sale: {
        id: '00000000-0000-0000-0000-000000000000',
        voucher_code: 'prego-demo01',
        amount: 7.99,
        currency: 'USD',
        sale_type: 'new',
        payment_method: 'EcoCash (Pesepay)',
        payment_reference: 'DEMO-PESE-REF',
        sold_at: now,
        sold_by_name: 'Online checkout',
        package_tier: 'PreGo',
        holder_name: 'Demo Customer',
        holder_phone: '0771 327 202',
      },
    });
  }
  return buildSaleNoticeEmail({
    kind: 'sale',
    sales: [
      {
        id: '00000000-0000-0000-0000-000000000000',
        voucher_code: 'prego-demo01',
        amount: 7.99,
        currency: 'USD',
        sale_type: 'new',
        payment_method: 'EcoCash (Pesepay)',
        payment_reference: 'DEMO-PESE-REF',
        sold_at: now,
        sold_by_name: 'Online checkout',
        package_tier: 'PreGo',
        holder_name: 'Demo Customer',
        holder_phone: '0771 327 202',
      },
    ],
    totals: {
      today_amount: 47.95,
      today_count: 6,
      month_amount: 1240.5,
      month_count: 184,
    },
  });
}

export function buildCeoNoticeEmail(payload: CeoNoticePayload): {
  subject: string;
  html: string;
  text: string;
} {
  return payload.kind === 'depletion'
    ? buildDepletionNoticeEmail(payload)
    : buildSaleNoticeEmail(payload);
}
