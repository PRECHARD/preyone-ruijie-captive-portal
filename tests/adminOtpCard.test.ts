import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const sendMailMock = vi.fn(async () => ({ response: '250 OK' }));

vi.mock('nodemailer', () => ({
  default: {
    createTransport: vi.fn(() => ({ sendMail: sendMailMock })),
  },
}));

import { sendAdminLoginCode } from '../src/services/notificationService';

/**
 * Admin OTP mail follows the observed Gmail "Copy code" pattern: subject ending
 * in ": CODE", a single contiguous digit text node next to the word "code",
 * no competing numbers, and plain text aligned with HTML. Email HTML cannot
 * copy to the clipboard, so the admin shell ships no copy link: the native
 * copy-code prompt belongs to Gmail/Outlook. The heading (h1) must stay exactly
 * as the template defines it.
 */
describe('admin OTP email code card', () => {
  const originalEnv = { ...process.env };

  beforeEach(() => {
    vi.clearAllMocks();
    process.env.SMTP_HOST = 'smtp.test.local';
    process.env.SMTP_PORT = '587';
    process.env.SMTP_USER = 'smtp-user';
    process.env.SMTP_PASS = 'smtp-pass';
    process.env.BASE_URL = 'https://admin.preyone.com';
  });

  afterEach(() => {
    process.env = { ...originalEnv };
  });

  it('renders the themed card and native OTP hints, with no redirecting copy link', async () => {
    const ok = await sendAdminLoginCode('staff@preyone.com', 'Ada Lovelace', '482913', 'admin');
    expect(ok).toBe(true);
    expect(sendMailMock).toHaveBeenCalledTimes(1);

    const mail = sendMailMock.mock.calls[0][0] as {
      subject: string;
      html: string;
      text: string;
      headers: Record<string, string>;
    };

    // Native OTP card detection hints for Gmail/Outlook.
    expect(mail.subject).toBe('482913 is your Preyone verification code');
    expect(mail.text.startsWith('Your verification code is 482913.')).toBe(true);
    expect(mail.text).toContain('This code expires in fifteen minutes');
    // The plain-text part has no second number that could compete with the OTP.
    expect(mail.text.match(/\d+/g)).toEqual(['482913']);
    expect(mail.headers['X-Entity-Ref-ID']).toBeTruthy();

    const body = mail.html.slice(mail.html.indexOf('<body'));
    const firstBodyChild = body.slice(body.indexOf('>') + 1);
    expect(
      firstBodyChild.startsWith(
        '<div style="display:none;max-height:0;max-width:0;opacity:0;overflow:hidden;color:transparent;mso-hide:all">' +
          'Your verification code is 482913.</div>'
      )
    ).toBe(true);

    const head = mail.html.slice(mail.html.indexOf('<head>'), mail.html.indexOf('</head>'));
    expect(head).toContain('<script type="application/ld+json">');
    expect(head).toContain('"@type":"EmailMessage"');

    // The template heading is unchanged.
    expect(/<h1[^>]*>([^<]*)<\/h1>/.exec(mail.html)?.[1]).toBe('Your Preyone Admin sign-in code');
    expect(mail.html).toContain('Enter this verification code in Preyone Admin');

    // One contiguous digit text node directly under the code label, no per-digit spans.
    expect(mail.html).toContain('>Your verification code:</div>');
    const codeNode = /<div style="[^"]*letter-spacing:10px[^"]*">([^<]*)<\/div>/.exec(mail.html);
    expect(codeNode?.[1]).toBe('482913');
    expect(mail.html.match(/<span[^>]*>\d<\/span>/g)).toBeNull();
    expect(mail.html).not.toContain('Code Requested');
    expect(mail.html).toContain('fifteen minutes');
    expect(mail.html).not.toContain('15 minutes');

    // The OTP footer carries no phone/WhatsApp digit runs that compete with the code.
    expect(mail.html).not.toContain('tel:');
    expect(mail.html).not.toContain('wa.me/');

    // No redirecting copy link or clipboard-page mention in the admin mail.
    expect(mail.html).not.toContain('/copy-code');
    expect(mail.html).not.toContain('Copy code');
    expect(mail.html).not.toContain('Tap <strong');
    expect(mail.html).not.toContain('javascript:');
    expect(mail.html).not.toContain('onclick=');

    // Preyone dark-glass skin, still table-based with inline styles.
    expect(mail.html).toContain('background:#171a2e');
    expect(mail.html).toContain('color:#e879f9');
    expect(mail.html).not.toContain('display:flex');
    expect(mail.html).not.toContain('display:grid');
  });
});
