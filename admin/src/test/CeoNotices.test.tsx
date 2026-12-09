import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';

const apiState = vi.hoisted(() => ({
  get: vi.fn(),
  post: vi.fn(),
  put: vi.fn(),
}));

vi.mock('../api/client', () => ({ api: apiState }));

import CeoNotices from '../pages/CeoNotices';

const overview = {
  total_count: 12,
  total_amount: 95.88,
  qualifying_count: 10,
  qualifying_amount: 93.9,
  below_count: 2,
  below_amount: 1.98,
  covered_count: 10,
  covered_amount: 93.9,
  sent_count: 9,
  sent_amount: 85.91,
  pending_count: 0,
  failed_count: 1,
  missing_count: 0,
  missing_amount: 0,
  prelaunch_count: 0,
  depletion_sent: 2,
  depletion_pending: 1,
  depletion_failed: 0,
  threshold: 4.99,
  start_at: '2026-12-09T07:00:00.000Z',
  smtp_configured: true,
};

const ledger = {
  rows: [
    {
      id: 'sale-1',
      voucher_code: 'prego7x',
      amount: 7.99,
      currency: 'USD',
      sale_type: 'new',
      payment_method: 'EcoCash (Pesepay)',
      payment_reference: 'PESE-REF-1',
      sold_at: '2026-12-09T08:15:00.000Z',
      sold_by_name: 'Online checkout',
      package_tier: 'PreGo',
      holder_name: 'Tendai Moyo',
      holder_phone: '0771 327 202',
      online: true,
      required: true,
      pre_launch: false,
      notice_id: 'notice-1',
      notice_status: 'sent',
      notice_subject: 'Online payment — $7.99',
      notice_sent_at: '2026-12-09T08:15:30.000Z',
      batch_count: 1,
    },
    {
      id: 'sale-2',
      voucher_code: 'prelink4',
      amount: 4.99,
      currency: 'USD',
      sale_type: 'renewal',
      payment_method: 'Cash',
      payment_reference: null,
      sold_at: '2026-12-09T09:00:00.000Z',
      sold_by_name: 'Lesly',
      package_tier: 'PreLink',
      holder_name: null,
      holder_phone: null,
      online: false,
      required: true,
      pre_launch: false,
      notice_id: 'notice-2',
      notice_status: 'failed',
      notice_subject: 'Renewal — $4.99',
      notice_sent_at: null,
      batch_count: 1,
    },
  ],
  total: 2,
  page: 1,
  pageSize: 25,
  threshold: 4.99,
  startAt: '2026-12-09T07:00:00.000Z',
};

const settings = {
  saleAlerts: true,
  depletionAlerts: true,
  threshold: 4.99,
  explicitRecipients: ['ceo@preyone.com'],
  recipients: ['ceo@preyone.com'],
  source: 'setting',
  startAt: '2026-12-09T07:00:00.000Z',
  smtpConfigured: true,
};

beforeEach(() => {
  vi.clearAllMocks();
  apiState.get.mockImplementation((path: string) => {
    if (path.startsWith('/ceo-notices/overview')) return Promise.resolve(overview);
    if (path.startsWith('/ceo-notices/ledger')) return Promise.resolve(ledger);
    if (path.startsWith('/ceo-notices/settings')) return Promise.resolve(settings);
    if (path.startsWith('/ceo-notices/sample')) {
      return Promise.resolve({ subject: 'Sample', html: '<html><body>sample</body></html>', kind: 'sale' });
    }
    return Promise.reject(new Error(`unexpected ${path}`));
  });
  apiState.post.mockResolvedValue({ sent: true, recipients: ['ceo@preyone.com'] });
  apiState.put.mockResolvedValue(settings);
});

describe('CeoNotices', () => {
  it('shows coverage, sent and failed rows in the match-up view', async () => {
    render(<CeoNotices />);
    await waitFor(() => expect(screen.getByText('CEO Ledger Notices')).toBeTruthy());

    expect(screen.getByText('Qualifying Sales')).toBeTruthy();
    expect(screen.getByText('100%')).toBeTruthy();
    expect(screen.getByText('prego7x')).toBeTruthy();
    expect(screen.getByText('prelink4')).toBeTruthy();
    expect(screen.getByText('Tendai Moyo')).toBeTruthy();

    const sent = screen.getAllByText('Sent');
    expect(sent.length).toBeGreaterThan(0);
    const failed = screen.getAllByText('Failed');
    expect(failed.length).toBeGreaterThan(0);
  });

  it('opens the template preview and sends a test from the CEO settings page', async () => {
    render(<CeoNotices />);
    await waitFor(() => expect(screen.getByText('CEO Ledger Notices')).toBeTruthy());

    fireEvent.click(screen.getByRole('tab', { name: 'Template' }));
    await waitFor(() => expect(screen.getByTitle('CEO notice preview')).toBeTruthy());

    fireEvent.click(screen.getByText('Send test to me'));
    await waitFor(() =>
      expect(apiState.post).toHaveBeenCalledWith('/ceo-notices/test', { kind: 'sale' })
    );

    fireEvent.click(screen.getByRole('tab', { name: 'Settings' }));
    await waitFor(() => expect(screen.getByText('Recipients')).toBeTruthy());
    expect(screen.getByDisplayValue('ceo@preyone.com')).toBeTruthy();
    expect(screen.getByDisplayValue('4.99')).toBeTruthy();
  });
});
