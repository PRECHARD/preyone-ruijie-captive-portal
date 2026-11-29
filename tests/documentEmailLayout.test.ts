import { describe, expect, it } from 'vitest';
import { buildDocumentEmailHtml } from '../src/services/notificationService';

describe('document attachment email layout', () => {
  const html = buildDocumentEmailHtml({
    companyName: 'Preyone Enterprises With A Very Long Registered Trading Name',
    label: 'Invoice',
    docNumber: 'INV-2026-000013',
    bodyText: 'Dear customer,\n\nPlease find the document attached.',
    total: 'USD 1,234.56',
    balance: 'USD 234.56',
    contact: [
      '+263 77 000 0000',
      'billing@preyone.example-with-a-very-long-domain-name.com',
      'https://www.preyone.example-with-a-very-long-domain-name.com/verify',
    ],
  });

  it('uses a width-capped table shell with email-client fallbacks', () => {
    expect(html).toContain('<meta name="viewport" content="width=device-width,initial-scale=1">');
    expect(html).toContain('role="presentation"');
    expect(html).toContain('max-width:560px');
    expect(html).toContain('background-color:#04231a');
    expect(html.match(/role="presentation"/g)?.length).toBeGreaterThanOrEqual(4);
  });

  it('wraps long names, numbers and contact details inside the page', () => {
    expect(html).toContain('overflow-wrap:anywhere;word-break:break-word');
    expect(html).toContain('margin:2px 0;overflow-wrap:anywhere;word-break:break-word');
    expect(html).not.toContain(' &middot; ');
    expect(html).toContain('+263 77 000 0000');
    expect(html).toContain('billing@preyone.example-with-a-very-long-domain-name.com');
  });

  it('escapes tenant-controlled values and preserves line breaks', () => {
    const escaped = buildDocumentEmailHtml({
      companyName: '<script>alert(1)</script> & Co',
      label: 'Invoice',
      docNumber: '"quoted"',
      bodyText: 'First line\nSecond line',
      total: 'USD 10.00',
      contact: ["o'brien@preyone.com"],
    });

    expect(escaped).not.toContain('<script>alert(1)</script>');
    expect(escaped).toContain('&lt;script&gt;alert(1)&lt;/script&gt; &amp; Co');
    expect(escaped).toContain('&quot;quoted&quot;');
    expect(escaped).toContain('First line<br/>Second line');
    expect(escaped).toContain('o&#39;brien@preyone.com');
  });

  it('shows the balance row only when a balance is due', () => {
    expect(html).toContain('Balance due');
    const paid = buildDocumentEmailHtml({
      companyName: 'Preyone',
      label: 'Receipt',
      docNumber: 'RCP-1',
      bodyText: 'Paid in full.',
      total: 'USD 10.00',
    });
    expect(paid).not.toContain('Balance due');
    expect(paid).toContain('The receipt PDF is attached.');
  });
});
