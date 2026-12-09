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

function appLink(section: string): string {
  return `${adminBaseUrl()}/#/${section.replace(/^#?\/?/, '')}`;
}

interface ShellOptions {
  title: string;
  eyebrow?: string;
  preheader?: string;
  badge?: { label: string; tone: Tone };
  amount?: { label: string; value: string; meta?: string };
  bodyHtml: string;
  details?: Array<[string, string]>;
  cta?: { label: string; url: string };
  noteHtml?: string;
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
    ? `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%;border-collapse:separate;background:${MAIL.panelSoft};border:1px solid ${MAIL.line};border-radius:14px;margin:20px 0 4px">
        <tr><td align="center" style="padding:22px 18px 20px;font-family:${SANS}">
          <div style="font-size:10px;line-height:1.4;letter-spacing:1.8px;text-transform:uppercase;color:${MAIL.dim};font-weight:700">${esc(opts.amount.label)}</div>
          <div style="margin-top:6px;font-size:34px;line-height:1.05;font-weight:700;color:${MAIL.text};font-variant-numeric:tabular-nums">${esc(opts.amount.value)}</div>
          ${opts.amount.meta ? `<div style="margin-top:8px;font-size:11px;line-height:1.5;color:${MAIL.muted}">${esc(opts.amount.meta)}</div>` : ''}
        </td></tr>
      </table>`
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
              Preyone UltraNet WiFi · automated ledger notice<br>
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

/** Used by `POST /api/admin/ceo-notices/test` and by the admin template preview. */
export function buildTestNoticeEmail(kind: 'sale' | 'depletion' = 'sale'): {
  subject: string;
  html: string;
  text: string;
} {
  const now = new Date().toISOString();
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
