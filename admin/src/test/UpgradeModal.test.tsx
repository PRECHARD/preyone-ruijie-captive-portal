import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const apiState = vi.hoisted(() => ({
  subscriptionPost: vi.fn(),
  subscriptionGet: vi.fn(),
  paymentsGet: vi.fn(),
  paymentsPost: vi.fn(),
}));

vi.mock('../api/client', () => ({
  api: { get: vi.fn(), post: vi.fn(), put: vi.fn() },
  subscriptionApi: { post: apiState.subscriptionPost, get: apiState.subscriptionGet },
  paymentsApi: { get: apiState.paymentsGet, post: apiState.paymentsPost },
}));

import { UpgradeModal } from '../pages/GlobalSettingsHub';

const tiers = [
  { id: 'standard_10', name: 'PreTill', price: 10, devices: 1, tagline: 'POS only' },
  { id: 'pos_invoice_15', name: 'PreBiz', price: 15, devices: 3, tagline: 'POS and Invoice' },
];

const session = {
  success: true,
  tier: 'pos_invoice_15',
  name: 'PreBiz',
  amount: 15,
  currencyCode: 'USD',
  paymentMethod: 'ecocash',
  reference: 'PREYONE-SUB-TEST-1',
  invoiceNumber: 'PINV-TEST',
  clientEmail: 'billing@company.com',
  intentId: 'intent-1',
  statusToken: 'tok-1',
  redirectUrl: 'https://pesepay.example/pay',
};

function renderModal() {
  return render(
    <UpgradeModal
      tiers={tiers}
      currentPlan={null}
      initialFullName="Acme (Pvt) Ltd"
      initialEmail="billing@company.com"
      initialPhone="+263771234567"
      onClose={vi.fn()}
      onUpgraded={vi.fn()}
    />
  );
}

describe('admin UpgradeModal (Pesepay rails)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.spyOn(window, 'open').mockImplementation(() => null);
    apiState.subscriptionPost.mockResolvedValue(session);
    apiState.subscriptionGet.mockResolvedValue({ current: { plan_type: 'standard_10' } });
    apiState.paymentsGet.mockResolvedValue({ status: 'PENDING' });
    apiState.paymentsPost.mockResolvedValue({ status: 'FAILED' });
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('renders the three WiFi-portal rails with shipped logos (no PayGo)', () => {
    renderModal();
    expect(screen.getByAltText('EcoCash')).toHaveAttribute('src', '/images/pay/ecocash.png');
    expect(screen.getByAltText('InnBucks')).toHaveAttribute('src', '/images/pay/innbucks.png');
    expect(screen.getByAltText("O'mari")).toHaveAttribute('src', '/images/pay/omari.webp');
    expect(screen.queryByText('PayGo')).not.toBeInTheDocument();
  });

  it('blocks checkout when the required email/phone are missing (server contract)', async () => {
    renderModal();
    fireEvent.change(screen.getByPlaceholderText('billing@company.com'), { target: { value: '' } });
    fireEvent.click(screen.getByRole('button', { name: /Pay \$15 with EcoCash/ }));
    expect(await screen.findByText(/valid email address/)).toBeInTheDocument();
    expect(apiState.subscriptionPost).not.toHaveBeenCalled();
  });

  it('posts name/email/phone with the selected rail and opens the hosted page', async () => {
    renderModal();
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /Pay \$15 with EcoCash/ }));
    });

    expect(apiState.subscriptionPost).toHaveBeenCalledWith('/checkout', {
      tier: 'pos_invoice_15',
      currencyCode: 'USD',
      paymentMethod: 'ecocash',
      fullName: 'Acme (Pvt) Ltd',
      email: 'billing@company.com',
      phone: '+263771234567',
    });
    expect(window.open).toHaveBeenCalledWith('https://pesepay.example/pay', '_blank', 'noopener');
    expect(await screen.findByText(/Check your EcoCash phone/)).toBeInTheDocument();
  });

  it('disables USD-only rails when ZiG is selected', () => {
    renderModal();
    fireEvent.click(screen.getByRole('button', { name: 'ZiG' }));
    expect(screen.getByRole('button', { name: /InnBucks/ })).toBeDisabled();
    expect(screen.getByRole('button', { name: /O'mari/ })).toBeDisabled();
    expect(screen.getByRole('button', { name: /EcoCashEcoCashPay from your EcoCash wallet/ })).not.toBeDisabled();
  });

  it('shows the unsuccessful phase when intent polling reports FAILED', async () => {
    vi.useFakeTimers();
    apiState.paymentsGet.mockResolvedValue({ status: 'FAILED' });
    renderModal();
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /Pay \$15 with EcoCash/ }));
    });
    expect(screen.getByText(/Check your EcoCash phone/)).toBeInTheDocument();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(4000);
    });

    expect(apiState.paymentsGet).toHaveBeenCalledWith('/pesepay/status/intent-1?token=tok-1');
    expect(screen.getAllByText(/Payment was unsuccessful/).length).toBeGreaterThan(0);
    expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument();
  });
});
