import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { describe, it, expect, vi, beforeAll, beforeEach } from 'vitest';

// Swappable payload for the paginated list endpoint: a test installs its own
// rows (bound, active, disabled) and beforeEach clears it back to `defaultRow`.
const listState = vi.hoisted(() => ({
  rows: null as unknown[] | null,
  defaultRow: {
    id: 'v-1', code: 'prec-oldcode', price_amount: '5.00', duration_min: 60,
    bandwidth_mbps_up: 2, bandwidth_mbps_down: 5, data_limit_gb: null,
    is_uncapped: false, max_uses: 1, used_count: 0,
    expires_at: '2027-01-01T00:00:00.000Z', created_at: '2026-10-01T00:00:00.000Z',
    package_tier: 'PreCore', holder_name: 'Old Holder', holder_phone: '+263771111111',
    device_count: 0, max_devices: 2, status: 'Unused',
  },
}));

vi.mock('../api/client', () => {
  const pkg = {
    tier_name: 'PreCore', display_name: 'PreCore', price_amount: '5.00',
    billing_period: 'once', duration_min: 60, bandwidth_mbps_up: 2,
    bandwidth_mbps_down: 5, data_limit_gb: null, is_uncapped: false,
  };
  // Deliberately different from PreCore on every field the renew form reads,
  // so a package swap is observable rather than a no-op.
  const pkgMax = {
    tier_name: 'PreMax', display_name: 'PreMax', price_amount: '9.50',
    billing_period: 'once', duration_min: 1440, bandwidth_mbps_up: 10,
    bandwidth_mbps_down: 20, data_limit_gb: 20, is_uncapped: false,
  };
  const voucher = listState.defaultRow;
  return {
    api: {
      get: vi.fn((path: string) => {
        if (path === '/packages') return Promise.resolve([pkg, pkgMax]);
        // The live list walks pages (`/vouchers?pageSize=200&page=N`), so match
        // on the query string rather than the bare path.
        if (path.startsWith('/vouchers?')) return Promise.resolve({ vouchers: listState.rows ?? [voucher] });
        if (path === '/clock-status') return Promise.resolve({ clockedIn: true });
        if (path.includes('approvals')) return Promise.resolve([]);
        return Promise.resolve(null);
      }),
      post: vi.fn(() => Promise.resolve({ code: 'prec-abc123', id: 'v-new' })),
      del: vi.fn(() => Promise.resolve({ message: 'Voucher deleted' })),
      patch: vi.fn(() => Promise.resolve({ id: 'v-1', code: 'prec-oldcode' })),
      getToken: vi.fn(() => 'bearer-test'),
    },
    ruijieApi: { get: vi.fn(), post: vi.fn() },
    transitApi: { get: vi.fn(), post: vi.fn() },
    systemApi: { get: vi.fn(), post: vi.fn() },
  };
});

// vi.mock is hoisted above module init, so the mutable auth fixture has to be
// created with vi.hoisted or it would hit the TDZ when the factory runs.
const authState = vi.hoisted(() => ({ role: 'Manager', permissions: [] as string[] }));

vi.mock('../context/AuthContext', () => ({
  useAuth: () => ({
    user: { id: 'u1', fullName: 'Test User', role: authState.role, permissions: authState.permissions },
  }),
}));
vi.mock('../utils/sound', () => ({ playVoucherSound: vi.fn(), playAlertSound: vi.fn() }));
vi.mock('../utils/toast', () => ({ showToast: vi.fn() }));
vi.mock('qrcode', () => ({
  default: {
    create: vi.fn(() => ({ modules: { size: 3, data: new Uint8Array(9).fill(1) } })),
    toDataURL: vi.fn(async () => 'data:image/png;base64,qr'),
  },
}));

import { api } from '../api/client';
import QRCode from 'qrcode';
import Vouchers from '../pages/Vouchers';

beforeAll(() => {
  // jsdom ships no canvas implementation; stub everything drawVoucherCanvas
  // and the QR/JPEG previews touch so the create flow can render.
  const ctx: any = new Proxy({}, {
    get: (_t, prop) => (prop === 'measureText' ? () => ({ width: 10 }) : () => undefined),
    set: () => true,
  });
  HTMLCanvasElement.prototype.getContext = function () { return ctx; } as any;
  HTMLCanvasElement.prototype.toDataURL = () => 'data:image/png;base64,';
});

// Runs before every describe-level beforeEach, so each test starts from the
// default single-voucher list unless it installs its own rows.
beforeEach(() => { listState.rows = null; });

describe('Vouchers holder capture (>= $4.99 gate + Edit Holder)', () => {
  beforeEach(() => {
    // Clear call history only — factory implementations survive.
    vi.clearAllMocks();
  });

  it('intercepts a $5.00 single sale and only creates once the customer is recorded', async () => {
    render(<Vouchers />);

    // PreCore costs $5.00 — selecting it fills the sale price above the gate.
    fireEvent.click((await screen.findAllByText('PreCore'))[0]);
    fireEvent.click(await screen.findByRole('button', { name: 'Create' }));

    // Gate: modal opens, nothing generated yet.
    expect(await screen.findByText('Customer Details Required')).toBeInTheDocument();
    expect(api.post).not.toHaveBeenCalledWith('/vouchers', expect.anything());

    fireEvent.change(screen.getByPlaceholderText('e.g. Tendai Moyo'), { target: { value: 'Tendai Moyo' } });
    fireEvent.change(screen.getByPlaceholderText('+263 77 123 4567'), { target: { value: '+263771234567' } });
    fireEvent.click(screen.getByRole('button', { name: 'Confirm & Generate' }));

    await waitFor(() =>
      expect(api.post).toHaveBeenCalledWith('/vouchers', expect.objectContaining({
        packageTier: 'PreCore',
        priceAmount: 5,
        holderName: 'Tendai Moyo',
        holderPhone: '+263771234567',
      }))
    );
  });

  it('requires a customer name before a gated sale can generate', async () => {
    render(<Vouchers />);
    fireEvent.click((await screen.findAllByText('PreCore'))[0]);
    fireEvent.click(await screen.findByRole('button', { name: 'Create' }));
    expect(await screen.findByText('Customer Details Required')).toBeInTheDocument();

    // Name still empty — Confirm stays disabled and no voucher POST happens.
    expect(screen.getByRole('button', { name: 'Confirm & Generate' })).toBeDisabled();
    expect(api.post).not.toHaveBeenCalledWith('/vouchers', expect.anything());
  });

  it('intercepts bulk generation for a $5.00 tier with the batch holder modal', async () => {
    render(<Vouchers />);
    await screen.findByText('Bulk Voucher Creation');

    fireEvent.change(screen.getByDisplayValue('Select package...'), { target: { value: 'PreCore' } });
    fireEvent.click(screen.getByRole('button', { name: 'Generate Bulk' }));

    expect(await screen.findByText('Batch Customer Details')).toBeInTheDocument();
    expect(api.post).not.toHaveBeenCalledWith('/vouchers/bulk', expect.anything());

    fireEvent.change(screen.getByPlaceholderText('e.g. Tendai Moyo'), { target: { value: 'Bulk Buyer' } });
    fireEvent.click(screen.getByRole('button', { name: 'Confirm & Generate' }));

    await waitFor(() =>
      expect(api.post).toHaveBeenCalledWith('/vouchers/bulk', expect.objectContaining({
        packageTier: 'PreCore',
        count: 2,
        holderName: 'Bulk Buyer',
      }))
    );
  });

  it('patches holder details from the row action without touching PIN or price', async () => {
    render(<Vouchers />);
    const editBtn = await screen.findByRole('button', { name: 'Edit holder for voucher prec-oldcode' });
    fireEvent.click(editBtn);

    expect(await screen.findByText('Edit Holder — prec-oldcode')).toBeInTheDocument();
    const nameInput = await screen.findByPlaceholderText('e.g. Tendai Moyo');
    expect(nameInput).toHaveValue('Old Holder');

    fireEvent.change(nameInput, { target: { value: 'New Holder' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save Holder' }));

    await waitFor(() =>
      expect(api.patch).toHaveBeenCalledWith('/vouchers/v-1', {
        holderName: 'New Holder',
        holderPhone: '+263771111111',
      })
    );
  });
});

describe('Voucher search + paste-to-find', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    authState.role = 'Manager';
    authState.permissions = [];
    listState.rows = [
      { ...listState.defaultRow },
      {
        ...listState.defaultRow,
        id: 'v-2',
        code: '54ykg6',
        holder_name: 'Tendai Moyo',
        holder_phone: '+263772222222',
        status: 'Active',
      },
    ];
  });

  it('filters by code, holder and phone without touching the status filter', async () => {
    render(<Vouchers />);
    const input = await screen.findByPlaceholderText('Search code, holder or phone');

    fireEvent.change(input, { target: { value: '54YKG6' } });
    await waitFor(() => expect(screen.queryByText('prec-oldcode')).not.toBeInTheDocument());
    expect(screen.getByText('54ykg6')).toBeInTheDocument();

    fireEvent.change(input, { target: { value: 'tendai' } });
    await waitFor(() => expect(screen.getByText('54ykg6')).toBeInTheDocument());
    expect(screen.queryByText('prec-oldcode')).not.toBeInTheDocument();

    fireEvent.change(input, { target: { value: '772222' } });
    await waitFor(() => expect(screen.getByText('54ykg6')).toBeInTheDocument());
  });

  it('normalises a pasted code and clears the filter', async () => {
    render(<Vouchers />);
    const input = await screen.findByPlaceholderText('Search code, holder or phone');

    fireEvent.paste(input, { clipboardData: { getData: () => '  54ykg6 ' } });
    await waitFor(() => expect(input).toHaveValue('54YKG6'));
    expect(screen.getByText('54ykg6')).toBeInTheDocument();
    expect(screen.queryByText('prec-oldcode')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Clear voucher search' }));
    await waitFor(() => expect(input).toHaveValue(''));
    expect(screen.getByText('prec-oldcode')).toBeInTheDocument();
    expect(screen.getByText('54ykg6')).toBeInTheDocument();
  });
});

describe('Vouchers Manage actions (company.admin gate)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    authState.role = 'Manager';
    authState.permissions = [];
  });

  const openDetailDialog = async () => {
    fireEvent.click(await screen.findByRole('button', { name: 'View details for voucher prec-oldcode' }));
    return within(await screen.findByRole('dialog'));
  };

  it('offers Renew, Disable, Delete and Release bindings to a Manager', async () => {
    render(<Vouchers />);
    const d = await openDetailDialog();

    expect(await d.findByRole('button', { name: 'Renew / Resell' })).toBeInTheDocument();
    expect(d.getByRole('button', { name: 'Disable' })).toBeInTheDocument();
    expect(d.getByRole('button', { name: 'Delete' })).toBeInTheDocument();
    expect(d.getByRole('button', { name: 'Release Bindings' })).toBeInTheDocument();
  });

  it('gives immediate copied feedback on the Copy PIN button', async () => {
    Object.assign(navigator, { clipboard: { writeText: vi.fn().mockResolvedValue(undefined) } });
    render(<Vouchers />);
    const d = await openDetailDialog();

    const copyBtn = await d.findByRole('button', { name: 'Copy PIN' });
    fireEvent.click(copyBtn);

    // The button itself confirms the click (label flip + copied styling)
    // instead of leaving the operator guessing whether anything happened.
    expect(await d.findByRole('button', { name: 'Copied ✓' })).toHaveClass('is-copied');
    expect(navigator.clipboard.writeText).toHaveBeenCalledWith('prec-oldcode');
  });

  it('renders the verification QR into the WhatsApp share image (text unchanged)', async () => {
    // Regression: shareWhatsApp rebuilt the painter payload as a subset
    // without serial_no/verify_url, so WhatsApp cards silently had no QR
    // while Download/Print (full row) did.
    listState.rows = [{
      ...listState.defaultRow,
      serial_no: 'PRE20261001-12345678',
      verify_url: 'https://wifi.preyone.com/verify/voucher/prec-oldcode?sig=abc123abc123',
    }];
    Object.assign(navigator, { clipboard: { writeText: vi.fn().mockResolvedValue(undefined) } });
    // The file-level canvas stub is a bare Proxy that cannot survive the
    // painter's gradients; give this test a working-enough 2d context (same
    // approach as voucherShare.test.ts) plus a fake Image for the logo.
    const ctxProxy = new Proxy({}, {
      get: (_t, prop) =>
        prop === 'measureText' ? () => ({ width: 40 })
        : prop === 'createLinearGradient' || prop === 'createRadialGradient'
          ? () => ({ addColorStop: () => undefined })
          : () => undefined,
      set: () => true,
    });
    HTMLCanvasElement.prototype.getContext = function () { return ctxProxy; } as any;
    class FakeImage {
      naturalWidth = 100;
      naturalHeight = 90;
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;
      set src(_v: string) { setTimeout(() => this.onload?.(), 0); }
    }
    vi.stubGlobal('Image', FakeImage);
    HTMLCanvasElement.prototype.toBlob = function (cb: BlobCallback) {
      cb(new Blob(['jpeg'], { type: 'image/jpeg' }));
    } as unknown as typeof HTMLCanvasElement.prototype.toBlob;
    URL.createObjectURL = vi.fn(() => 'blob:mock');
    URL.revokeObjectURL = vi.fn();
    HTMLAnchorElement.prototype.click = vi.fn();
    const openSpy = vi.fn((_url?: string | URL) => ({}));
    vi.stubGlobal('open', openSpy);

    render(<Vouchers />);
    const d = await openDetailDialog();
    fireEvent.click(await d.findByRole('button', { name: 'Share voucher on WhatsApp' }));

    // The shared card was painted with the signed verify link embedded...
    await waitFor(() =>
      expect(QRCode.create).toHaveBeenCalledWith(
        expect.stringContaining('wifi.preyone.com/verify/voucher/prec-oldcode?sig=abc123'),
        expect.anything()
      )
    );
    // ...and the programmed WhatsApp message text rides along unchanged.
    await waitFor(() => expect(openSpy).toHaveBeenCalled());
    const waUrl = decodeURIComponent(String(openSpy.mock.calls[0][0]));
    expect(waUrl).toContain('*Preyone Voucher*');
    expect(waUrl).toContain('prec-oldcode');
    expect(waUrl).toContain('Connect: https://wifi.preyone.com');
    expect(waUrl).toContain('Check usage: https://wifi.preyone.com/data?voucher=prec-oldcode');
    vi.unstubAllGlobals();
  });

  it('hides every company.admin action from Staff so they cannot hit a 403', async () => {
    authState.role = 'Staff';
    render(<Vouchers />);
    const d = await openDetailDialog();

    // The detail modal still opens and stays browsable — only the gated
    // actions disappear. permissions is [] so this also exercises the
    // role-list fallback rather than the permissions check. (The Redemption
    // section is conditional on redemption data, so assert on a static one.)
    expect(d.getByText('Plan & Price')).toBeInTheDocument();
    expect(d.queryByRole('button', { name: 'Renew / Resell' })).toBeNull();
    expect(d.queryByRole('button', { name: 'Disable' })).toBeNull();
    expect(d.queryByRole('button', { name: 'Delete' })).toBeNull();
    expect(d.queryByRole('button', { name: 'Release Bindings' })).toBeNull();
  });

  it('still shows them when the permissions array carries company.admin', async () => {
    authState.role = 'Staff';
    authState.permissions = ['company.admin'];
    render(<Vouchers />);
    const d = await openDetailDialog();

    expect(await d.findByRole('button', { name: 'Renew / Resell' })).toBeInTheDocument();
    expect(d.getByRole('button', { name: 'Release Bindings' })).toBeInTheDocument();
  });
});

describe('Renew / Resell package switch', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    authState.role = 'Manager';
    authState.permissions = [];
  });

  /** Detail modal first, then the Renew modal it opens on top of it. */
  const openRenewModal = async (): Promise<HTMLElement> => {
    render(<Vouchers />);
    fireEvent.click(await screen.findByRole('button', { name: 'View details for voucher prec-oldcode' }));
    const detail = within(await screen.findByRole('dialog'));
    fireEvent.click(await detail.findByRole('button', { name: 'Renew / Resell' }));
    const dialogs = await screen.findAllByRole('dialog');
    return dialogs[dialogs.length - 1];
  };

  const fieldValue = (dialog: HTMLElement, label: string) =>
    (within(dialog).getByLabelText(label) as HTMLInputElement).value;

  it('pre-fills validity, price, speed and quota when a tier is picked', async () => {
    const renew = await openRenewModal();
    const r = within(renew);

    // Nothing swapped yet: the voucher's own duration, and no package detail grid.
    expect(fieldValue(renew, 'Package')).toBe('');
    expect(fieldValue(renew, 'Additional duration (minutes)')).toBe('60');
    expect(r.queryByText('Speed')).toBeNull();

    fireEvent.change(r.getByLabelText('Package'), { target: { value: 'PreMax' } });

    expect(fieldValue(renew, 'Additional duration (minutes)')).toBe('1440');
    expect(fieldValue(renew, 'Amount paid (USD) *')).toBe('9.50');
    expect(r.getByText('Speed')).toBeInTheDocument();
    expect(r.getByText('10/20 Mbps')).toBeInTheDocument();
    expect(r.getByText('20 GB')).toBeInTheDocument();
    expect(r.getByText('Validity')).toBeInTheDocument();
    expect(r.getByText(/Swaps PreCore → PreMax/)).toBeInTheDocument();
  });

  it('posts the chosen tier with the renewal so the backend applies it', async () => {
    const renew = await openRenewModal();
    const r = within(renew);

    fireEvent.change(r.getByLabelText('Package'), { target: { value: 'PreMax' } });
    fireEvent.click(r.getByRole('button', { name: 'Renew for $9.50' }));

    await waitFor(() =>
      expect(api.post).toHaveBeenCalledWith('/vouchers/v-1/renew', expect.objectContaining({
        packageTier: 'PreMax',
        durationMin: 1440,
        priceAmount: 9.5,
      }))
    );
  });

  it('keeps the current package when the picker is left on its default', async () => {
    const renew = await openRenewModal();
    const r = within(renew);

    fireEvent.click(r.getByRole('button', { name: 'Renew for $5.00' }));

    await waitFor(() =>
      expect(api.post).toHaveBeenCalledWith('/vouchers/v-1/renew', expect.objectContaining({
        packageTier: undefined,
        durationMin: 60,
        priceAmount: 5,
      }))
    );
  });
});

describe('Voucher list liveness', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    authState.role = 'Manager';
    authState.permissions = [];
  });

  const rowOf = async (code: string) =>
    (await screen.findByRole('button', { name: `View details for voucher ${code}` })).closest('tr') as HTMLElement;

  it('walks every page so older codes are never hidden behind the 25-row default', async () => {
    render(<Vouchers />);
    await rowOf('prec-oldcode');

    expect(api.get).toHaveBeenCalledWith('/vouchers?pageSize=200&page=1');
    // One short page ends the walk — no pointless second request.
    expect(api.get).not.toHaveBeenCalledWith('/vouchers?pageSize=200&page=2');
  });

  it('shows a red Offline tag for an active voucher with no devices online', async () => {
    listState.rows = [
      { ...listState.defaultRow, id: 'v-offline', code: 'offline-code', status: 'Active', device_count: 0 },
    ];
    render(<Vouchers />);
    const row = await (async () => (await screen.findByRole('button', { name: 'View details for voucher offline-code' })).closest('tr') as HTMLElement)();
    expect(within(row).getByText('Active')).toHaveClass('badge--yes');
    expect(within(row).getByText('Offline')).toHaveClass('badge--offline');
    expect(within(row).queryByText('In use')).toBeNull();
  });

  it('flags a bound voucher with a status badge and a live In use chip', async () => {
    listState.rows = [
      { ...listState.defaultRow, id: 'v-live', code: 'live-code', status: 'Active', device_count: 2 },
      { ...listState.defaultRow, id: 'v-off', code: 'off-code', status: 'Disabled', is_disabled: true, device_count: 0 },
    ];
    render(<Vouchers />);

    const live = await rowOf('live-code');
    expect(within(live).getByText('Active')).toHaveClass('badge--yes');
    expect(within(live).getByText('In use')).toHaveClass('badge--live');
    expect(within(live).getByText('2/2')).toHaveClass('dev-chip', 'dev-chip--live');

    const off = await rowOf('off-code');
    expect(within(off).getByText('Disabled')).toHaveClass('badge--no');
    expect(within(off).queryByText('In use')).toBeNull();
    expect(within(off).getByText('0/2')).toHaveClass('dev-chip--idle');
  });

  it('filters the unified voucher list by lifecycle status', async () => {
    listState.rows = [
      { ...listState.defaultRow, id: 'v-unused', code: 'unused-code', status: 'Unused' },
      { ...listState.defaultRow, id: 'v-active', code: 'active-code', status: 'Active', used_count: 1 },
      { ...listState.defaultRow, id: 'v-expired', code: 'expired-code', status: 'Expired' },
    ];
    render(<Vouchers />);

    await rowOf('unused-code');
    fireEvent.change(screen.getByLabelText('Filter vouchers by status'), { target: { value: 'Active' } });

    expect(screen.getByRole('button', { name: 'View details for voucher active-code' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'View details for voucher unused-code' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'View details for voucher expired-code' })).toBeNull();
  });
});

describe('Bulk voucher quantity controls', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    authState.role = 'Manager';
    authState.permissions = [];
  });

  it('defaults to 2, steps by one and never goes below 2', async () => {
    render(<Vouchers />);

    const label = await screen.findByText('Users');
    const field = label.closest('.form-field') as HTMLElement;
    const input = field.querySelector('input[type="number"]') as HTMLInputElement;
    const [minus, plus] = within(field).getAllByRole('button') as HTMLButtonElement[];

    expect(input.value).toBe('2');
    fireEvent.click(plus);
    expect(input.value).toBe('3');
    fireEvent.click(minus);
    fireEvent.click(minus);
    expect(input.value).toBe('2');
  });
});

describe('Voucher list status filters (Voided / Archived) + detail action rows', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    authState.role = 'Manager';
    authState.permissions = [];
  });

  it('offers Voided and Archived filters and fetches the archived set from the server', async () => {
    render(<Vouchers />);
    const select = await screen.findByLabelText('Filter vouchers by status') as HTMLSelectElement;
    const values = [...select.options].map(o => o.value);
    expect(values).toContain('Voided');
    expect(values).toContain('Archived');

    fireEvent.change(select, { target: { value: 'Archived' } });
    await waitFor(() => {
      const calls = (api.get as any).mock.calls.map((c: any[]) => String(c[0]));
      expect(calls.some((p: string) => p.includes('status=Archived'))).toBe(true);
    });
  });

  it('detail modal groups actions into lifecycle, share, then destructive order', async () => {
    render(<Vouchers />);
    fireEvent.click(await screen.findByRole('button', { name: 'View details for voucher prec-oldcode' }));
    const dialog = await screen.findByRole('dialog');
    await within(dialog).findByRole('button', { name: 'Renew / Resell' });
    expect(within(dialog).getByText('Lifecycle & Ruijie/Session')).toBeInTheDocument();
    expect(within(dialog).getByText('Share & Output')).toBeInTheDocument();
    expect(within(dialog).getByText('Status & Destructive')).toBeInTheDocument();

    const labels = ['Renew / Resell', 'Extend Expiry', 'Release Bindings', 'Reset Ruijie', 'Copy PIN', 'Download JPEG', 'Print', 'WhatsApp', 'Disable', 'Void', 'Archive', 'Delete'];
    const buttons = [...dialog.querySelectorAll('button')];
    const idx = labels.map(l => buttons.findIndex(b => (b.textContent || '').trim() === l));
    idx.forEach(i => expect(i).toBeGreaterThanOrEqual(0));
    for (let i = 1; i < idx.length; i++) {
      expect(idx[i]).toBeGreaterThan(idx[i - 1]);
    }
  });
});

describe('Voucher action modals + bulk selection', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    authState.role = 'Manager';
    authState.permissions = [];
  });

  it('Disable opens a styled confirm modal (no window.confirm) and posts on confirm', async () => {
    render(<Vouchers />);
    fireEvent.click(await screen.findByRole('button', { name: 'Disable voucher prec-oldcode' }));

    const dialog = await screen.findByRole('dialog');
    expect(dialog.querySelector('.modal-title')?.textContent).toContain('Disable prec-oldcode');
    const postPaths = () => (api.post as any).mock.calls.map((c: any[]) => String(c[0]));
    expect(postPaths().some((p: string) => p.includes('/disable'))).toBe(false);

    fireEvent.click(within(dialog).getByRole('button', { name: 'Disable' }));
    await waitFor(() => {
      expect(api.post).toHaveBeenCalledWith('/vouchers/v-1/disable', { disabled: true });
    });
  });

  it('Extend opens a minutes modal with presets and posts the entered minutes', async () => {
    render(<Vouchers />);
    fireEvent.click(await screen.findByRole('button', { name: 'Extend voucher prec-oldcode' }));

    const dialog = await screen.findByRole('dialog');
    const input = await within(dialog).findByLabelText('Extension minutes') as HTMLInputElement;
    fireEvent.change(input, { target: { value: '720' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Extend validity' }));

    await waitFor(() => {
      expect(api.post).toHaveBeenCalledWith('/vouchers/v-1/extend', { minutes: 720 });
    });
  });

  it('marking a row shows the bulk bar and Archive runs per-voucher deletes', async () => {
    render(<Vouchers />);
    const box = await screen.findByLabelText('Select voucher prec-oldcode');
    fireEvent.click(box);
    expect(await screen.findByText('1 selected')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Archive' }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getAllByText(/Archive 1 voucher\(s\)/).length).toBeGreaterThan(0);
    fireEvent.click(within(dialog).getByRole('button', { name: /Archive 1 voucher/ }));

    await waitFor(() => {
      expect((api as any).del).toHaveBeenCalledWith('/vouchers/v-1');
    });
  });
});
