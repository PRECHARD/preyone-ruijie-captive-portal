import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const sendMailMock = vi.fn(async () => ({ response: '250 OK' }));

vi.mock('nodemailer', () => ({
  default: {
    createTransport: vi.fn(() => ({ sendMail: sendMailMock })),
  },
}));

import { sendAdminLoginCode } from '../src/services/notificationService';

/**
 * Admin OTP mail uses a Gmail-style code card — label, one tile per digit and
 * a Copy code button — skinned for the Preyone dark glass admin shell. Mail
 * clients cannot run scripts in a message, so the button opens the hosted
 * /copy-code page, which copies the code to the clipboard. The email heading
 * (h1) must stay exactly as the template defines it.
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

  it('renders the themed card with a Copy code link and keeps the heading', async () => {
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

    const head = mail.html.slice(mail.html.indexOf('<head>'), mail.html.indexOf('</head>'));
    expect(head).toContain('<script type="application/ld+json">');
    expect(head).toContain('"@type":"EmailMessage"');

    // The template heading is unchanged.
    expect(/<h1[^>]*>([^<]*)<\/h1>/.exec(mail.html)?.[1]).toBe('Your Preyone Admin sign-in code');

    // Gmail-style card: label, one tile per digit, single Copy code button.
    expect(mail.html).toContain('>Code Requested</div>');
    expect(mail.html).toContain('aria-label="482913"');
    const tiles = [...mail.html.matchAll(/height:46px[^>]*>(\d)<\/td>/g)].map((m) => m[1]);
    expect(tiles.join('')).toBe('482913');
    expect(tiles).toHaveLength(6);
    expect(mail.html).toContain('Expires in 15 minutes · single use');
    expect(mail.html).toContain('href="https://admin.preyone.com/copy-code#482913"');
    expect(mail.html.match(/>Copy code<\/a>/g) ?? []).toHaveLength(1);
    expect(mail.html).toContain('Tap <strong style="color:#f5f3ff">Copy code</strong>');
    // Email clients strip scripts and event handlers; never rely on them.
    expect(mail.html).not.toContain('javascript:');
    expect(mail.html).not.toContain('onclick=');

    // Preyone dark-glass skin, still table-based with inline styles.
    expect(mail.html).toContain('background:#171a2e');
    expect(mail.html).toContain('color:#e879f9');
    expect(mail.html).not.toContain('display:flex');
    expect(mail.html).not.toContain('display:grid');
  });
});
