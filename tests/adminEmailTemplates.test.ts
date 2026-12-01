import { describe, it, expect } from 'vitest';
import { buildAdminEmail } from '../src/services/notificationService';

/**
 * The admin shell is shared by OTP, account lifecycle and cash-handover mail.
 * Email clients do not support flex/grid, so pin the table-based contract and
 * the facts (code, amount, CTA, links) that must survive the styling.
 */
describe('buildAdminEmail', () => {
  const html = buildAdminEmail({
    title: 'Cash handover approved',
    eyebrow: 'Preyone Cash Handover',
    preheader: 'The handover has been approved and the cash is now confirmed.',
    status: { label: 'approved', tone: 'emerald' },
    bodyHtml: '<p>The handover has been approved and the cash is now confirmed.</p>',
    amount: {
      label: 'Handover amount',
      value: '$12.34',
      badge: { label: 'approved', tone: 'emerald' },
    },
    details: [
      ['Staff', 'Jane Doe'],
      ['Sales', '3 sale(s)'],
      ['Still pending', '1 sale(s) &middot; $4.00'],
    ],
    cta: { label: 'Open Payment Logs', url: 'https://admin.preyone.com/#/ultranet/reports' },
    footerNote: 'Handover reference: 8f6c2b1e',
  });

  it('keeps the handover figures, reference and action link', () => {
    expect(html).toContain('Cash handover approved');
    expect(html).toContain('Handover amount');
    expect(html).toContain('$12.34');
    expect(html).toContain('Jane Doe');
    expect(html).toContain('3 sale(s)');
    expect(html).toContain('Handover reference: 8f6c2b1e');
    expect(html).toContain('https://admin.preyone.com/#/ultranet/reports');
  });

  it('is table-based with inline styles, not flex/grid', () => {
    expect(html).toContain('role="presentation"');
    expect(html).toContain('style=');
    expect(html).not.toContain('display:flex');
    expect(html).not.toContain('display:grid');
  });

  it('keeps the one-time code verbatim', () => {
    const otp = buildAdminEmail({
      title: 'Your Preyone Admin sign-in code',
      bodyHtml: '<p>Use the code below to finish signing in.</p>',
      code: { value: '482913', caption: 'Expires in 15 minutes · single use' },
      cta: { label: 'Copy code', url: 'https://admin.preyone.com/copy-code#482913' },
    });
    expect(otp).toContain('482913');
    expect(otp).toContain('Expires in 15 minutes · single use');
    expect(otp).toContain('https://admin.preyone.com/copy-code#482913');
  });

  it('escapes interpolated text in the title', () => {
    const risky = buildAdminEmail({
      title: '<script>alert(1)</script>',
      bodyHtml: '<p>safe</p>',
    });
    expect(risky).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
    expect(risky).not.toContain('<script>alert(1)</script>');
  });
});
