import { describe, expect, it } from 'vitest';
import { buildFupAlertEmail, buildTestNoticeEmail } from '../src/services/ceoNoticeTemplates';

const base = {
  voucherCode: 'precore-ab12',
  packageTier: 'PreCore',
  holderName: 'Tendai Moyo',
  holderPhone: '0771 327 202',
  usedMB: 84.1 * 1024,
  thresholdGB: 80,
  cycleDays: 30,
  cycleNumber: 2,
  cycleStartedAt: '2026-12-01T08:00:00.000Z',
  cycleEndsAt: '2026-12-31T08:00:00.000Z',
  triggeredAt: '2026-12-28T09:15:00.000Z',
};

describe('FUP alert email template', () => {
  it('matches the UltraNet WiFi shell and shows the usage and manual action clearly', () => {
    const mail = buildFupAlertEmail(base);

    expect(mail.subject).toBe('FUP reached — PreCore · voucher …AB12 (84.1 / 80 GB)');
    expect(mail.html).toContain('#00f0ff');
    expect(mail.html).toContain('#34d399');
    expect(mail.html).toContain('#fbbf24');
    expect(mail.html).toContain('preyonenoneglow-logo-zoom-800.png');
    expect(mail.html).toContain('Preyone UltraNet WiFi · Fair Usage Policy');
    expect(mail.html).toContain('FUP THRESHOLD REACHED');
    expect(mail.html).toContain('Fair Usage Policy limit reached');
    expect(mail.html).toContain('105%');
    expect(mail.html).toContain('84.1 GB used of 80 GB allowance · 4.1 GB over');
    expect(mail.html).toContain('Action required · Manual Ruijie step');
    expect(mail.html).toContain('Apply the FUP speed policy');
    expect(mail.html).toContain('Manual Ruijie step');
    expect(mail.html).toContain('precore-ab12');
    expect(mail.html).toContain('Tendai Moyo');
    expect(mail.html).toContain('Cycle 2 · 1 Dec 2026 → 31 Dec 2026');
    expect(mail.html).toContain('https://admin.preyone.com/#/ultranet/consumption?voucher=precore-ab12');
    expect(mail.html).toContain('Open Voucher &amp; Set Speed');
    expect(mail.html).toContain('https://wifi.preyone.com/terms.html#fup');
    expect(mail.html).toContain('https://cloud.ruijienetworks.com');
    expect(mail.html).toContain('Fair Usage Policy alert');
    expect(mail.text).toContain('84.1 GB of 80 GB (105%) — 4.1 GB over allowance');
    expect(mail.text).toContain('ACTION REQUIRED');
    expect(mail.text).toContain('Open voucher & set FUP speed: https://admin.preyone.com/#/ultranet/consumption?voucher=precore-ab12');
  });

  it('handles an exact threshold crossing without claiming an overage', () => {
    const mail = buildFupAlertEmail({
      ...base,
      usedMB: 80 * 1024,
      holderName: null,
      holderPhone: null,
      cycleStartedAt: null,
      cycleEndsAt: null,
      cycleNumber: null,
    });

    expect(mail.html).toContain('100%');
    expect(mail.html).toContain('80 GB used of 80 GB allowance · threshold reached');
    expect(mail.html).toContain('0 GB over · threshold reached');
    expect(mail.html).toContain('Unknown holder');
    expect(mail.html).not.toContain('GB over allowance');
    expect(mail.text).toContain('threshold reached');
  });

  it('describes a sub-0.1 GB overage honestly', () => {
    const mail = buildFupAlertEmail({ ...base, usedMB: (80 + 0.02) * 1024 });
    expect(mail.html).toContain('under 0.1 GB over allowance');
    expect(mail.html).toContain('80 GB used of 80 GB allowance · under 0.1 GB over');
    expect(mail.text).toContain('under 0.1 GB over allowance');
  });

  it('escapes holder and voucher values in HTML', () => {
    const mail = buildFupAlertEmail({
      ...base,
      voucherCode: 'pre<x>ss',
      holderName: '<script>alert(1)</script>',
      holderPhone: '<b>0771</b>',
    });

    expect(mail.html).not.toContain('<script>alert(1)</script>');
    expect(mail.html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
    expect(mail.html).toContain('&lt;b&gt;0771&lt;/b&gt;');
    expect(mail.html).toContain('pre&lt;x&gt;ss');
    // The voucher deep link must URL-encode the code, not inject raw markup.
    expect(mail.html).toContain('?voucher=pre%3Cx%3Ess');
    expect(mail.html).not.toContain('?voucher=pre<x>ss');
  });

  it('renders a sample for the admin template preview', () => {
    const mail = buildTestNoticeEmail('fup');
    expect(mail.subject).toContain('PreCore');
    expect(mail.html).toContain('Fair Usage Policy limit reached');
    expect(mail.html).toContain('precore-demo01');
    expect(mail.html).toContain('Open Voucher &amp; Set Speed');
    expect(mail.html).toContain('https://admin.preyone.com/#/ultranet/consumption?voucher=precore-demo01');
  });
});
