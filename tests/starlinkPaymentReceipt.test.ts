import { describe, it, expect, vi, beforeEach } from 'vitest';
import { dispatchStarlinkPaymentReceipt } from '../src/services/starlinkPaymentNotices';

const getQueued = vi.fn();
const claimQueued = vi.fn();
const markSent = vi.fn();
const markFailed = vi.fn();
const sendEmail = vi.fn();

vi.mock('../src/db/starlink', () => ({
  getStarlinkReceiptNotification: (...args: unknown[]) => getQueued(...args),
  claimStarlinkNotificationEmail: (...args: unknown[]) => claimQueued(...args),
  markStarlinkNotificationEmailSent: (...args: unknown[]) => markSent(...args),
  markStarlinkNotificationEmailFailed: (...args: unknown[]) => markFailed(...args),
}));

vi.mock('../src/services/notificationService', () => ({
  sendStarlinkEmail: (...args: unknown[]) => sendEmail(...args),
}));

const claimed = {
  id: 'notification-1',
  customer_id: 'customer-1',
  category: 'PAYMENT',
  event_key: 'starlink-payment:invoice-1',
  title: 'Payment received',
  body: '',
  link_url: 'https://starlink.preyone.com/starlink/portal?tab=billing',
  meta: {
    invoiceNumber: 'SL-202612-0002',
    kind: 'plan_renewal',
    amount: 65,
    currency: 'USD',
    providerReference: 'MANUAL-CASH-1796229028539',
    paymentMethod: 'cash',
    description: 'Starlink plan renewal',
    walletBalance: 0,
    dataBalance: null,
  },
  is_read: false,
  visible_in_portal: true,
  email_status: 'SENDING',
  email_sent_at: null,
  created_at: '2026-12-02T16:30:28.528Z',
  customer_email: 'crispen@example.com',
  customer_full_name: 'Crispen Mushambi',
  customer_phone: '+263 771 000 000',
};

describe('Starlink payment receipt dispatch', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    getQueued.mockResolvedValue(claimed);
    claimQueued.mockResolvedValue(claimed);
    sendEmail.mockResolvedValue(true);
    markSent.mockResolvedValue(undefined);
    markFailed.mockResolvedValue(undefined);
  });

  it('attaches the invoice PDF to the receipt email', async () => {
    await dispatchStarlinkPaymentReceipt('starlink-payment:invoice-1');

    expect(sendEmail).toHaveBeenCalledTimes(1);
    const [, template, attachments] = sendEmail.mock.calls[0];
    expect(template.subject).toContain('SL-202612-0002');
    expect(sendEmail.mock.calls[0][0]).toBe('crispen@example.com');
    expect(attachments).toHaveLength(1);
    expect(attachments[0].filename).toBe('SL-202612-0002.pdf');
    expect(Buffer.isBuffer(attachments[0].content)).toBe(true);
    expect(attachments[0].content.subarray(0, 8).toString('latin1')).toBe('%PDF-1.4');
    expect(markSent).toHaveBeenCalledWith('starlink-payment:invoice-1');
  });

  it('marks the notification failed when the relay refuses the receipt', async () => {
    sendEmail.mockResolvedValue(false);

    await dispatchStarlinkPaymentReceipt('starlink-payment:invoice-1');

    expect(markFailed).toHaveBeenCalledTimes(1);
    expect(markSent).not.toHaveBeenCalled();
  });

  it('does not send twice when another worker already claimed the email', async () => {
    claimQueued.mockResolvedValue(null);

    await dispatchStarlinkPaymentReceipt('starlink-payment:invoice-1');

    expect(sendEmail).not.toHaveBeenCalled();
  });
});
