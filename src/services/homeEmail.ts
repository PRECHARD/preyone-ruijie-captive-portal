import { sendMail } from './notificationService';

/**
 * Preyone Home transactional email.
 *
 * Same carbon control-room genre as homeautomate.preyone.com: carbon panels,
 * electric-cyan actions, amber only where energy/warning matters. Table-based
 * markup with inline styles so it survives Gmail/Outlook. All sends go through
 * the shared `sendMail` in notificationService (one verified SMTP identity).
 */

export const HOME_BASE_URL = (process.env.HOME_BASE_URL || 'https://homeautomate.preyone.com').replace(/\/$/, '');

const T = {
  bg: '#060a10',
  panel: '#0a111c',
  panelSoft: '#0d1622',
  line: '#164e63',
  cyan: '#22d3ee',
  cyanStrong: '#0891b2',
  amber: '#ffb020',
  green: '#2ee6a8',
  text: '#f2f8ff',
  muted: '#9db4c8',
  dim: '#6b8296',
};

const DISPLAY = "'Space Grotesk',Arial,Helvetica,sans-serif";
const BODY = "Arial,Helvetica,sans-serif";
const MONO = "'Courier New',monospace";

export function escapeHomeEmailHtml(value: unknown): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function homeEmailShell(opts: {
  eyebrow: string;
  title: string;
  preheader: string;
  bodyHtml: string;
  ctaLabel?: string;
  ctaUrl?: string;
  noteHtml?: string;
  footerNote: string;
}): string {
  const cta = opts.ctaLabel && opts.ctaUrl
    ? `<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:22px auto 6px;border-collapse:collapse">
        <tr><td style="border-radius:999px;background:${T.cyanStrong}">
          <a href="${opts.ctaUrl}" style="display:inline-block;padding:14px 34px;font-family:${BODY};font-size:15px;font-weight:bold;color:#ffffff;text-decoration:none;border-radius:999px">${opts.ctaLabel}</a>
        </td></tr>
      </table>`
    : '';
  const note = opts.noteHtml
    ? `<p style="margin:12px 0 0;font-size:12px;line-height:1.6;color:${T.dim};text-align:center">${opts.noteHtml}</p>`
    : '';
  return `<!doctype html>
<html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>
<body style="margin:0;padding:0;background:${T.bg}">
  <div style="display:none;max-height:0;overflow:hidden;opacity:0">${opts.preheader}</div>
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:${T.bg};padding:32px 16px">
    <tr><td align="center">
      <table role="presentation" width="600" cellpadding="0" cellspacing="0" border="0" style="width:600px;max-width:100%;background:${T.panel};border:1px solid ${T.line};border-radius:20px;overflow:hidden">
        <tr><td style="padding:28px 36px 0;text-align:center">
          <table role="presentation" align="center" cellpadding="0" cellspacing="0" border="0" style="margin:0 auto 6px;border-collapse:collapse">
            <tr>
              <td style="vertical-align:middle;padding-right:14px">
                <img src="${HOME_BASE_URL}/images/preyone-logo-cyan.png" alt="Preyone" height="52" style="display:block;height:52px;width:auto;color:${T.muted}">
              </td>
              <td style="vertical-align:middle;text-align:left">
                <div style="font-family:${DISPLAY};font-size:23px;font-weight:700;letter-spacing:3.5px;line-height:1;color:${T.text}">PREYONE</div>
                <div style="font-family:${MONO};font-size:11px;letter-spacing:5px;line-height:1;margin-top:5px;color:${T.cyan}">HOME</div>
              </td>
            </tr>
          </table>
          <h1 style="margin:10px 0 0;font-family:${DISPLAY};font-size:26px;line-height:1.25;color:${T.text};font-weight:700">${opts.title}</h1>
          <div style="height:3px;width:72px;margin:16px auto 0;background:${T.cyanStrong};border-radius:2px"></div>
        </td></tr>
        <tr><td style="padding:22px 36px 4px;font-family:${BODY};font-size:15px;line-height:1.65;color:${T.muted}">
          ${opts.bodyHtml}
          ${cta}
          ${note}
        </td></tr>
        <tr><td style="padding:20px 36px 28px;text-align:center">
          <p style="margin:0;font-family:${BODY};font-size:12px;line-height:1.7;color:${T.dim}">
            Need a hand? <a href="mailto:support@preyone.com" style="color:${T.cyan};text-decoration:none;font-weight:bold">support@preyone.com</a>
            &nbsp;·&nbsp; <a href="tel:+263771327202" style="color:${T.cyan};text-decoration:none;font-weight:bold">+263 771 327 202</a>
            &nbsp;·&nbsp; <a href="https://wa.me/263771327202" style="color:${T.cyan};text-decoration:none;font-weight:bold">WhatsApp</a>
          </p>
          <p style="margin:8px 0 0;font-family:${MONO};font-size:10px;letter-spacing:1.6px;text-transform:uppercase;color:${T.dim}">${opts.footerNote}</p>
        </td></tr>
      </table>
      <p style="margin:16px 0 0;font-family:${BODY};font-size:11px;color:${T.dim}">Preyone Technologies · Intelligent home automation for modern Zimbabwean homes</p>
    </td></tr>
  </table>
</body></html>`;
}

function verifyUrl(token: string): string {
  return `${HOME_BASE_URL}/verify-email?token=${encodeURIComponent(token)}`;
}
function resetUrl(token: string): string {
  return `${HOME_BASE_URL}/reset-password?token=${encodeURIComponent(token)}`;
}
const LOGIN_URL = `${HOME_BASE_URL}/login`;

export function buildHomeVerificationHtml(fullName: string, token: string): string {
  const url = verifyUrl(token);
  return homeEmailShell({
    eyebrow: 'Verify your email',
    title: 'Confirm your home account',
    preheader: 'Verify your email to activate your Preyone Home account.',
    bodyHtml: `<p style="margin:0 0 12px">Hi <strong style="color:${T.text}">${escapeHomeEmailHtml(fullName)}</strong>,</p>
      <p style="margin:0">Welcome to <strong style="color:${T.text}">Preyone Home</strong> — one live command centre for your lighting, climate, security, energy and Starlink gateway.</p>
      <p style="margin:12px 0 0">Confirm this email address to activate your account. The link is single-use and opens your secure home sign-in.</p>`,
    ctaLabel: 'Verify email address',
    ctaUrl: url,
    noteHtml: `Link not working? Copy it into your browser:<br><span style="color:${T.cyan};word-break:break-all">${escapeHomeEmailHtml(url)}</span><br>If you did not create this account, ignore this email.`,
    footerNote: 'Preyone Home · account activation',
  });
}

export function buildHomeWelcomeHtml(fullName: string, homeName: string): string {
  const safeName = escapeHomeEmailHtml(fullName);
  const safeHome = escapeHomeEmailHtml(homeName);
  return homeEmailShell({
    eyebrow: 'You’re in',
    title: 'Your home is connected',
    preheader: `${homeName} is ready in Preyone Home.`,
    bodyHtml: `<p style="margin:0 0 12px">Hi <strong style="color:${T.text}">${safeName}</strong>,</p>
      <p style="margin:0"><strong style="color:${T.text}">${safeHome}</strong> is verified and ready in your Preyone Home command centre. Sign in to:</p>
      <p style="margin:12px 0 0;line-height:1.9">
        <span style="color:${T.cyan}">●</span>&nbsp; Control switches, dimmers, locks and curtains<br>
        <span style="color:${T.amber}">●</span>&nbsp; Watch live energy, climate and Starlink telemetry<br>
        <span style="color:${T.green}">●</span>&nbsp; Run automation triggers and scenes
      </p>
      <p style="margin:12px 0 0">Your Preyone Home specialist will confirm your installation plan and devices with you directly.</p>`,
    ctaLabel: 'Sign in to Preyone Home',
    ctaUrl: LOGIN_URL,
    footerNote: 'Preyone Home · welcome',
  });
}

export function buildHomePasswordResetHtml(fullName: string, token: string): string {
  const url = resetUrl(token);
  return homeEmailShell({
    eyebrow: 'Account recovery',
    title: 'Reset your password',
    preheader: 'A password reset was requested for your Preyone Home account.',
    bodyHtml: `<p style="margin:0 0 12px">Hi <strong style="color:${T.text}">${escapeHomeEmailHtml(fullName)}</strong>,</p>
      <p style="margin:0">We received a request to reset the password for your Preyone Home account. This link is valid for <strong style="color:${T.amber}">1 hour</strong> and can be used once.</p>`,
    ctaLabel: 'Set a new password',
    ctaUrl: url,
    noteHtml: `Link not working? Copy it into your browser:<br><span style="color:${T.cyan};word-break:break-all">${escapeHomeEmailHtml(url)}</span><br>If you did not request this, ignore this email — your current password keeps working.`,
    footerNote: 'Preyone Home · password reset',
  });
}

export function buildHomePasswordChangedHtml(fullName: string): string {
  return homeEmailShell({
    eyebrow: 'Security',
    title: 'Password changed',
    preheader: 'Your Preyone Home password was just changed.',
    bodyHtml: `<p style="margin:0 0 12px">Hi <strong style="color:${T.text}">${escapeHomeEmailHtml(fullName)}</strong>,</p>
      <p style="margin:0">Your Preyone Home password was changed successfully, and every other signed-in session was signed out. If this was not you, reset your password immediately and contact us on WhatsApp or +263 771 327 202.</p>`,
    ctaLabel: 'Sign in securely',
    ctaUrl: LOGIN_URL,
    footerNote: 'Preyone Home · security notice',
  });
}

export async function sendHomeVerificationEmail(email: string, fullName: string, token: string): Promise<boolean> {
  const url = verifyUrl(token);
  return sendMail(
    email,
    'Verify your Preyone Home email',
    buildHomeVerificationHtml(fullName, token),
    'Preyone Home',
    'support@preyone.com',
    undefined,
    undefined,
    `Hi ${fullName},\n\nVerify your Preyone Home email: ${url}\n\nIf you did not create this account, ignore this email.\nPreyone Home · support@preyone.com`,
  );
}

export async function sendHomeWelcomeEmail(email: string, fullName: string, homeName: string): Promise<boolean> {
  return sendMail(
    email,
    'Welcome to Preyone Home',
    buildHomeWelcomeHtml(fullName, homeName),
    'Preyone Home',
    'support@preyone.com',
    undefined,
    undefined,
    `Hi ${fullName},\n\n${homeName} is verified and ready in Preyone Home. Sign in: ${LOGIN_URL}\n\nPreyone Home · support@preyone.com`,
  );
}

export async function sendHomePasswordResetEmail(email: string, fullName: string, token: string): Promise<boolean> {
  const url = resetUrl(token);
  return sendMail(
    email,
    'Reset your Preyone Home password',
    buildHomePasswordResetHtml(fullName, token),
    'Preyone Home',
    'support@preyone.com',
    undefined,
    undefined,
    `Hi ${fullName},\n\nReset your Preyone Home password (valid 1 hour): ${url}\n\nIf you did not request this, ignore this email.\nPreyone Home · support@preyone.com`,
  );
}

export async function sendHomePasswordChangedEmail(email: string, fullName: string): Promise<boolean> {
  return sendMail(
    email,
    'Your Preyone Home password was changed',
    buildHomePasswordChangedHtml(fullName),
    'Preyone Home',
    'support@preyone.com',
    undefined,
    undefined,
    `Hi ${fullName},\n\nYour Preyone Home password was changed and other sessions were signed out. If this was not you, contact support@preyone.com immediately.\n\nPreyone Home - support@preyone.com`,
  );
}

export interface HomeLeadEmail {
  id: string;
  name: string;
  email: string;
  phone: string;
  location: string;
  homeType: string;
  budget: string;
  message: string;
  /** Postgres returns a Date for timestamptz; tests and callers may pass ISO. */
  createdAt: string | Date;
}

export function buildHomeLeadEmailHtml(lead: HomeLeadEmail): string {
  const safe = (value: unknown) =>
    escapeHomeEmailHtml(value instanceof Date ? value.toISOString() : value || 'not provided');
  const received =
    lead.createdAt instanceof Date ? lead.createdAt.toISOString() : lead.createdAt;
  const row = (label: string, value: string) =>
    `<tr><td style="padding:6px 14px 6px 0;font-family:${MONO};font-size:11px;letter-spacing:1.2px;text-transform:uppercase;color:${T.dim};white-space:nowrap;vertical-align:top">${label}</td><td style="padding:6px 0;color:${T.text}">${value}</td></tr>`;
  return homeEmailShell({
    eyebrow: 'New enquiry',
    title: 'A home automation lead just landed',
    preheader: `${lead.name} enquired about ${lead.homeType || 'home automation'} in ${lead.location || 'Zimbabwe'}.`,
    bodyHtml: `<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="width:100%;font-family:${BODY};font-size:14px;line-height:1.6">
        ${row('Name', safe(lead.name))}
        ${row('Email', `<a href="mailto:${safe(lead.email)}" style="color:${T.cyan};text-decoration:none">${safe(lead.email)}</a>`)}
        ${row('Phone', safe(lead.phone))}
        ${row('Location', safe(lead.location))}
        ${row('Home type', safe(lead.homeType))}
        ${row('Budget', safe(lead.budget))}
        ${row('Received', safe(received))}
      </table>
      <div style="margin-top:16px;padding:14px 16px;background:${T.panelSoft};border:1px solid ${T.line};border-radius:12px;color:${T.text};white-space:pre-wrap">${safe(lead.message)}</div>
      <p style="margin:14px 0 0;font-size:12px;color:${T.dim}">Lead ID ${safe(lead.id)}. Reply directly to the visitor at ${safe(lead.email)}.</p>`,
    ctaLabel: 'Reply to the lead',
    ctaUrl: `mailto:${encodeURIComponent(lead.email)}?subject=${encodeURIComponent('Your Preyone Home enquiry')}`,
    footerNote: 'Preyone Home - lead notification',
  });
}

export async function sendHomeLeadEmail(lead: HomeLeadEmail): Promise<boolean> {
  const to = process.env.HOME_LEADS_EMAIL || 'support@preyone.com';
  return sendMail(
    to,
    `Home automation enquiry: ${lead.name} (${lead.location || 'Zimbabwe'})`,
    buildHomeLeadEmailHtml(lead),
    'Preyone Home',
    'support@preyone.com',
    undefined,
    undefined,
    `New Preyone Home enquiry\n\nName: ${lead.name}\nEmail: ${lead.email}\nPhone: ${lead.phone || 'not provided'}\nLocation: ${lead.location || 'not provided'}\nHome type: ${lead.homeType || 'not provided'}\nBudget: ${lead.budget || 'not provided'}\n\n${lead.message}\n\nLead ID: ${lead.id}`,
  );
}
