import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const sendMailMock = vi.fn(async () => ({ response: '250 OK' }));

vi.mock('nodemailer', () => ({
  default: {
    createTransport: vi.fn(() => ({ sendMail: sendMailMock })),
  },
}));

import { sendSupportAck, sendSupportReply } from '../src/services/supportMail';

describe('support mail', () => {
  const originalEnv = { ...process.env };

  beforeEach(() => {
    vi.clearAllMocks();
    process.env.SMTP_HOST = 'smtp.test.local';
    process.env.SMTP_PORT = '587';
    process.env.SMTP_USER = 'smtp-user';
    process.env.SMTP_PASS = 'smtp-pass';
    process.env.BASE_URL = 'https://wifi.preyone.com';
  });

  afterEach(() => {
    process.env = { ...originalEnv };
  });

  it('acknowledges a client message with the branded shell', async () => {
    const ok = await sendSupportAck({
      to: 'client@example.com',
      originalSubject: 'My voucher is not working',
      clientName: 'Tendai Moyo',
    });
    expect(ok).toBe(true);
    const mail = sendMailMock.mock.calls[0][0] as { to: string; subject: string; html: string; text: string };
    expect(mail.to).toBe('client@example.com');
    expect(mail.subject).toBe('We received your message · Preyone Support');
    expect(mail.html).toContain('We received your message');
    expect(mail.html).toContain('Preyone Support');
    expect(mail.html).toContain('My voucher is not working');
    expect(mail.text).toContain('Tendai Moyo');
    // Replyable mail: no contact block repeated in text or footer.
    expect(mail.text).not.toContain('support@preyone.com');
    expect(mail.text).not.toContain('+263');
    expect(mail.html).not.toContain('support@preyone.com');
    expect(mail.html).not.toContain('tel:');
    // Minimal footer: WhatsApp button + the two product sites, no full app row.
    expect(mail.html).toContain('wa.me/263771327202');
    expect(mail.html).toContain('pos.preyone.com');
    expect(mail.html).toContain('homeautomate.preyone.com');
    expect(mail.html).not.toContain('Terms of Service');
    expect(mail.html).not.toContain('Admin Console</a>');
    expect(mail.html).not.toContain('Invoice &amp; POS');
    expect(mail.html).not.toContain('WiFi Portal');
    // Logo stays, from the cached admin asset host.
    expect(mail.html).toContain('preyonenoneglow-logo-zoom-800.png');
  });

  it('sends a threaded branded reply with escaped body text', async () => {
    const ok = await sendSupportReply({
      to: 'client@example.com',
      subject: 'Re: My voucher is not working',
      body: 'We reset your voucher.\n\nTry again <now>.',
      inReplyTo: '<abc@preyone.com>',
      clientName: 'Tendai Moyo',
    });
    expect(ok).toBe(true);
    const mail = sendMailMock.mock.calls[0][0] as {
      subject: string; html: string; text: string; headers: Record<string, string>;
    };
    expect(mail.subject).toBe('Re: My voucher is not working');
    expect(mail.headers['In-Reply-To']).toBe('<abc@preyone.com>');
    expect(mail.headers.References).toBe('<abc@preyone.com>');
    // Replies must thread, not open a new entity conversation.
    expect(mail.headers['X-Entity-Ref-ID']).toBeUndefined();
    expect(mail.html).toContain('We reset your voucher.');
    expect(mail.html).toContain('Try again &lt;now&gt;.');
    expect(mail.html).not.toContain('<now>');
    expect(mail.text).toContain('Try again <now>.');
  });

  it('keeps rich formatting but strips executable HTML from the composer', async () => {
    const ok = await sendSupportReply({
      to: 'client@example.com',
      subject: 'Rich reply',
      body: '',
      bodyHtml:
        '<p><b>Bold</b> and <span style="color:#ff007f">pink</span></p>' +
        '<script>alert(1)</script><img src=x onerror="alert(2)">' +
        '<a href="javascript:alert(3)">bad link</a>',
    });
    expect(ok).toBe(true);
    const mail = sendMailMock.mock.calls[0][0] as { html: string; text: string };
    expect(mail.html).toContain('<b>Bold</b>');
    expect(mail.html).toContain('color:#ff007f');
    // The shell's own JSON-LD script stays; the injected one must not.
    expect(mail.html).not.toContain('alert(1)');
    expect(mail.html).not.toContain('onerror');
    expect(mail.html).not.toContain('javascript:');
    // The text alternative is derived from the rich body.
    expect(mail.text).toContain('Bold and pink');
  });

  it('rejects an empty recipient or body', async () => {
    await expect(sendSupportReply({ to: '', subject: 'x', body: 'y' })).rejects.toThrow(/recipient/i);
    await expect(sendSupportReply({ to: 'a@b.com', subject: 'x', body: '   ' })).rejects.toThrow(/body/i);
    expect(sendMailMock).not.toHaveBeenCalled();
  });
});
