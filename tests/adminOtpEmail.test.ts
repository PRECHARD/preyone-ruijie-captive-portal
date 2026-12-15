import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const sendMailMock = vi.fn(async () => ({ response: '250 OK' }));

vi.mock('nodemailer', () => ({
  default: {
    createTransport: vi.fn(() => ({ sendMail: sendMailMock })),
  },
}));

import { sendAdminLoginCode } from '../src/services/notificationService';

/**
 * admin.preyone.com OTP mail contract: the code must be detectable from the
 * inbox snippet (subject + hidden preheader), visible above the fold in one
 * unbroken block, and never rely on an external copy-code page.
 */
describe('admin.preyone.com OTP email', () => {
  const originalEnv = { ...process.env };

  beforeEach(() => {
    vi.clearAllMocks();
    process.env.SMTP_HOST = 'smtp.test.local';
    process.env.SMTP_PORT = '587';
    process.env.SMTP_USER = 'smtp-user';
    process.env.SMTP_PASS = 'smtp-pass';
  });

  afterEach(() => {
    process.env = { ...originalEnv };
  });

  it('puts the code in the subject, hidden preheader, visible block and plain-text start', async () => {
    const ok = await sendAdminLoginCode('staff@preyone.com', 'Ada Lovelace', '482913', 'admin');
    expect(ok).toBe(true);
    expect(sendMailMock).toHaveBeenCalledTimes(1);

    const mail = sendMailMock.mock.calls[0][0] as {
      subject: string;
      html: string;
      text: string;
      headers: Record<string, string>;
    };

    expect(mail.subject).toBe('482913 is your Preyone verification code');
    expect(mail.text.startsWith('Your Preyone verification code is: 482913')).toBe(true);
    expect(mail.headers['X-Entity-Ref-ID']).toBeTruthy();

    const body = mail.html.slice(mail.html.indexOf('<body'));
    const firstBodyChild = body.slice(body.indexOf('>') + 1);
    expect(
      firstBodyChild.startsWith(
        '<div style="display:none;max-height:0;max-width:0;opacity:0;overflow:hidden;color:transparent;mso-hide:all">' +
          'Your Preyone verification code is 482913. Do not share this code with anyone.</div>'
      )
    ).toBe(true);

    expect(mail.html).toContain('>Your Preyone verification code is:</div>');
    expect(mail.html).toMatch(/letter-spacing:12px[^>]*>482913<\/div>/);
    expect(mail.html).not.toContain('/copy-code');
    expect(mail.html).not.toContain('>Copy code<');

    const head = mail.html.slice(mail.html.indexOf('<head>'), mail.html.indexOf('</head>'));
    expect(head).toContain('<script type="application/ld+json">');
    expect(head).toContain('"@context":"https://schema.org"');
    expect(head).toContain('"@type":"EmailMessage"');
  });
});
