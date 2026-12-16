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
 * a Copy code button — skinned for the Preyone dark glass admin shell. The
 * email heading (h1) must stay exactly as the template defines it.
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

  it('renders the code card with label, separate digit tiles and one Copy code button', async () => {
    const ok = await sendAdminLoginCode('staff@preyone.com', 'Ada Lovelace', '482913', 'admin');
    expect(ok).toBe(true);
    expect(sendMailMock).toHaveBeenCalledTimes(1);

    const mail = sendMailMock.mock.calls[0][0] as { subject: string; html: string };

    // The template heading is unchanged.
    expect(/<h1[^>]*>([^<]*)<\/h1>/.exec(mail.html)?.[1]).toBe('Your Preyone Admin sign-in code');
    expect(mail.subject.startsWith('Your Preyone Admin sign-in code')).toBe(true);

    // Gmail-style card: label, one tile per digit, single copy action.
    expect(mail.html).toContain('>Code Requested</div>');
    expect(mail.html).toContain('aria-label="482913"');
    const tiles = [...mail.html.matchAll(/height:46px[^>]*>(\d)<\/td>/g)].map((m) => m[1]);
    expect(tiles.join('')).toBe('482913');
    expect(tiles).toHaveLength(6);
    expect(mail.html).toContain('href="https://admin.preyone.com/copy-code#482913"');
    expect(mail.html.match(/>Copy code<\/a>/g) ?? []).toHaveLength(1);
    expect(mail.html).toContain('Expires in 15 minutes · single use');

    // Preyone dark-glass skin, still table-based with inline styles.
    expect(mail.html).toContain('background:#171a2e');
    expect(mail.html).toContain('color:#e879f9');
    expect(mail.html).not.toContain('display:flex');
    expect(mail.html).not.toContain('display:grid');
  });
});
