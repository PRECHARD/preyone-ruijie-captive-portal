import { buildAdminEmail, sendMail } from './notificationService';

/**
 * Support desk mail: the acknowledgement the inbox sends automatically and the
 * replies staff send from the admin console. Both ride the same admin email
 * shell as every other Preyone notice, so a client sees one consistent brand
 * whether the message is automatic or written by a person.
 */

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/** Plain-text body: keep the author's paragraphs, drop HTML entirely. */
function toParagraphHtml(text: string): string {
  return text
    .replace(/\r\n/g, '\n')
    .split(/\n{2,}/)
    .map((para) => `<p style="margin:0 0 12px">${escapeHtml(para.trim()).replace(/\n/g, '<br>')}</p>`)
    .join('');
}

function supportSignature(): string {
  return [
    '',
    '--',
    'Preyone Support',
    'support@preyone.com · +263 771 327 202',
    'https://www.preyone.com',
  ].join('\n');
}

export interface SupportAckOptions {
  to: string;
  /** Subject of the client's original message. */
  originalSubject?: string | null;
  /** Full name the client signed with, when the mailbox knows it. */
  clientName?: string | null;
}

/** Acknowledgement the support inbox sends automatically on receipt. */
export async function sendSupportAck(opts: SupportAckOptions): Promise<boolean> {
  const name = (opts.clientName || '').trim();
  const subject = 'We received your message · Preyone Support';
  const title = 'We received your message';
  const preheader = 'Your message reached Preyone Support and a team member will reply shortly.';
  const quoted = (opts.originalSubject || '').trim();

  const html = buildAdminEmail({
    title,
    eyebrow: 'Preyone Support',
    preheader,
    status: { label: 'Received', tone: 'emerald' },
    bodyHtml: `<p style="margin:0 0 10px">Hi <strong style="color:#f5f3ff">${escapeHtml(name || 'there')}</strong>,</p>
      <p style="margin:0">Thanks for reaching out. Your message has arrived at our support desk and a team member will get back to you.</p>`,
    details: quoted ? [['About', quoted.slice(0, 140)]] : undefined,
    noteHtml:
      'This is an automatic acknowledgement - you can reply to this email and it reaches the same team.<br><br>For urgent matters call <strong style="color:#e879f9">+263 771 327 202</strong>.',
    footerNote: 'Preyone Support · we have your message',
  });

  const text = [
    `Hi ${name || 'there'},`,
    '',
    'Thanks for reaching out. Your message has arrived at our support desk and a team member will get back to you.',
    ...(quoted ? ['', `About: ${quoted}`] : []),
    '',
    'You can reply to this email and it reaches the same team.',
    'For urgent matters call +263 771 327 202.',
    supportSignature(),
  ].join('\n');

  return sendMail(opts.to, subject, html, undefined, undefined, undefined, undefined, text);
}

export interface SupportReplyOptions {
  to: string;
  subject: string;
  /** Plain-text message the staff member wrote. */
  body: string;
  /** Message-ID of the client mail being answered, for threading. */
  inReplyTo?: string | null;
  clientName?: string | null;
}

/** Staff reply sent from the admin console with the branded template. */
export async function sendSupportReply(opts: SupportReplyOptions): Promise<boolean> {
  const to = String(opts.to || '').trim();
  if (!to) throw new Error('A recipient is required');
  const rawSubject = String(opts.subject || '').trim();
  const subject = rawSubject || 'Reply from Preyone Support';
  const body = String(opts.body || '').trim();
  if (!body) throw new Error('A message body is required');

  const name = (opts.clientName || '').trim();
  const title = subject.length > 90 ? `${subject.slice(0, 87)}…` : subject;
  const firstLine = body.split(/\n/)[0].slice(0, 140);

  const html = buildAdminEmail({
    title,
    eyebrow: 'Preyone Support',
    preheader: firstLine,
    bodyHtml: `<p style="margin:0 0 10px">Hi <strong style="color:#f5f3ff">${escapeHtml(name || 'there')}</strong>,</p>
      ${toParagraphHtml(body)}`,
    noteHtml:
      'Reply to this email and it comes straight back to our support desk.<br><br>Preyone Support · <strong style="color:#e879f9">+263 771 327 202</strong>',
    footerNote: 'Preyone Support · human reply',
  });

  const text = [`Hi ${name || 'there'},`, '', body, supportSignature()].join('\n');

  // No X-Entity-Ref-ID here: a reply must stay in the client's thread, so it
  // carries the standard In-Reply-To/References pair instead.
  const headers: Record<string, string> = {};
  const inReplyTo = String(opts.inReplyTo || '').trim();
  if (inReplyTo) {
    headers['In-Reply-To'] = inReplyTo;
    headers.References = inReplyTo;
  }

  return sendMail(to, subject, html, undefined, undefined, undefined, headers, text);
}
