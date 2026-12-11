import { render, screen, fireEvent } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('../api/client', () => ({
  api: { get: vi.fn(), post: vi.fn(), patch: vi.fn(), getToken: vi.fn(() => 'bearer-test') },
  transitApi: { get: vi.fn(), post: vi.fn() },
  systemApi: { get: vi.fn(), post: vi.fn() },
  ruijieApi: {
    get: vi.fn((path: string) =>
      path === '/status'
        ? Promise.resolve(undefined)
        : Promise.resolve({ skipped: true, reason: 'test', users: [], devices: [] })),
    post: vi.fn(() => Promise.resolve({ skipped: true, reason: 'test' })),
  },
}));

vi.mock('../api/pos', () => ({
  posApi: {
    get: vi.fn(), post: vi.fn(), put: vi.fn(), del: vi.fn(), convertToInvoice: vi.fn(),
  },
  money: (n: any) => '$' + (Number(n) || 0).toFixed(2),
}));

import { api, transitApi, ruijieApi } from '../api/client';
import { posApi } from '../api/pos';
import WifiDashboard from '../pages/WifiDashboard';
import TransitOperationsDashboard from '../pages/TransitOperationsDashboard';
import PosDashboard from '../pages/PosDashboard';
import { liveWifi } from './fixtures/liveWifi';
import { liveTransit } from './fixtures/liveTransit';
import { livePos } from './fixtures/livePos';

function tick() { return new Promise((r) => setTimeout(r, 0)); }

describe('Sector dashboards render against live CEO payloads', () => {
  beforeEach(() => {
    vi.resetAllMocks();
  });

  it('WifiDashboard — live UltraNet aggregate', async () => {
    (api.get as any).mockResolvedValue(liveWifi as any);
    render(<WifiDashboard />);
    expect(await screen.findByText('Preyone UltraNet WiFi')).toBeInTheDocument();
    expect(screen.getByText('Auth Success')).toBeInTheDocument();
    expect(screen.getByText('Command Center')).toBeInTheDocument();
    fireEvent.click(screen.getByText('Network'));
    expect(screen.getByText('Access Point Monitoring')).toBeInTheDocument();
    fireEvent.click(screen.getByText('Sessions'));
    // Phase-2 layout: 3 summary cards (Client Type · Access Type ·
    // Traffic Ranking) above the unified client-monitor table.
    expect(screen.getByText('Client Type')).toBeInTheDocument();
    expect(screen.getByText('Access Type')).toBeInTheDocument();
    expect(screen.getByText('Traffic Ranking')).toBeInTheDocument();
    expect(screen.getByText('Client Monitor')).toBeInTheDocument();
    // The local `data.clients` duplicate table is gone — it was always empty
    // in production and repeated what the cloud view already showed.
    expect(screen.queryByText('Active Client Sessions')).not.toBeInTheDocument();
    expect(api.get).toHaveBeenCalledWith('/dashboard/wifi');
    expect(api.get).toHaveBeenCalledWith('/dashboard/ultranet/sales-summary');
  });

  it('WifiDashboard — Ruijie hardware inventory reports ON devices as online', async () => {
    (api.get as any).mockResolvedValue(liveWifi as any);
    (ruijieApi.get as any).mockImplementation((path: string) => {
      if (path === '/status') {
        return Promise.resolve({
          configured: true,
          groupId: '9624342',
          lastAccountingSync: null,
          vouchers: { total: 0, bySyncStatus: { synced: 0, missing: 0, pending: 0, never: 0 }, withUsage: 0 },
          pollingIntervalMin: '5',
        });
      }
      if (path === '/devices') {
        return Promise.resolve({
          skipped: false,
          devices: [{
            sn: 'G1VQ7C8019773',
            name: 'Preyone-Ruijie-OD-Velvet',
            alias: 'Preyone-Ruijie-OD-Velvet',
            commonType: 'AP',
            productClass: 'RAP62-OD',
            softwareVersion: 'ReyeeOS 2.420.0.2006',
            onlineStatus: 'ON',
            ip: '192.168.110.56',
          }],
        });
      }
      if (path === '/sessions') return Promise.resolve({ skipped: false, users: [] });
      if (path === '/history') return Promise.resolve({ users: [] });
      return Promise.resolve(undefined);
    });

    const { container } = render(<WifiDashboard />);
    await screen.findByText('Preyone UltraNet WiFi');
    fireEvent.click(screen.getByText('Network'));

    expect(await screen.findByText('Preyone-Ruijie-OD-Velvet')).toBeInTheDocument();
    expect(screen.getByText('ONLINE')).toBeInTheDocument();
    expect(screen.queryByText('OFFLINE')).not.toBeInTheDocument();

    // Local AP table is empty, so the hero falls back to the cloud inventory.
    const heroValues = Array.from(container.querySelectorAll('.un-stat-value')).map((el) => el.textContent);
    expect(heroValues[0]).toBe('100%');
  });

  it('TransitOperationsDashboard — live Mupota Bus Service aggregate', async () => {
    (transitApi.get as any).mockResolvedValue(liveTransit as any);
    render(<TransitOperationsDashboard />);
    expect(await screen.findByText('Preyone Transit Operations')).toBeInTheDocument();
    expect(screen.getByText('Mupota Bus Service · mupota-bus-service')).toBeInTheDocument();
    expect(screen.getByText('Trips — Last 7 Days')).toBeInTheDocument();
    expect(screen.getAllByText('MUTARE - CHIPENDEKE').length).toBeGreaterThan(0);
    expect(screen.queryAllByText('601-20261002').length).toBeGreaterThan(0);
    expect(transitApi.get).toHaveBeenCalledWith('/dashboard');
  });

  it('TransitOperationsDashboard — quiet 24h window falls back to the 7-day chart', async () => {
    (transitApi.get as any).mockResolvedValue(liveTransit as any);
    const { container } = render(<TransitOperationsDashboard />);
    await screen.findByText('Preyone Transit Operations');
    await tick();
    expect(screen.getByText('Trips — Last 7 Days')).toBeInTheDocument();
    expect(screen.getByText('No departures in the last 24h', { exact: false })).toBeInTheDocument();
    const bars = container.querySelectorAll('.hist-bar');
    expect(bars.length).toBe((liveTransit as any).history7d.length);
  });

  it('WifiDashboard — voucher usage lists users connected with sold vouchers', async () => {
    (api.get as any).mockResolvedValue(liveWifi as any);
    render(<WifiDashboard />);
    await screen.findByText('Preyone UltraNet WiFi');
    fireEvent.click(screen.getByRole('tab', { name: 'Vouchers' }));
    expect(screen.getByText('Voucher Usage')).toBeInTheDocument();
    const d = liveWifi as any;
    if (d.voucherUsage && d.voucherUsage.length > 0) {
      expect(screen.getAllByText(d.voucherUsage[0].voucher_code).length).toBeGreaterThan(0);
      expect(screen.getAllByText(d.voucherUsage[0].holder_name).length).toBeGreaterThan(0);
    }
  });

  it('WifiDashboard — monthly revenue gauge defaults to $500 when no target is saved', async () => {
    (api.get as any).mockImplementation((path: string) => {
      if (path === '/revenue-target') {
        return Promise.resolve({ target: 0, achieved: 0, configured: false, currency: 'USD', label: 'This month' });
      }
      if (path === '/dashboard/ultranet/sales-summary') {
        // A tenant that has never saved a target reports 0 — the gauge used to
        // render "no target set" at 0%.
        return Promise.resolve({ ...(liveWifi as any), target: 0, monthly: 125 });
      }
      return Promise.resolve(liveWifi as any);
    });

    render(<WifiDashboard />);
    await screen.findByText('Preyone UltraNet WiFi');

    const label = await screen.findByText(/of \$500 · default/);
    expect(label).toBeInTheDocument();
    expect(api.get).toHaveBeenCalledWith('/revenue-target');
  });

  it('WifiDashboard — a saved target is used instead of the $500 default', async () => {
    (api.get as any).mockImplementation((path: string) => {
      if (path === '/revenue-target') {
        return Promise.resolve({ target: 1000, achieved: 250, configured: true, currency: 'USD', label: 'This month' });
      }
      if (path === '/dashboard/ultranet/sales-summary') {
        return Promise.resolve({ ...(liveWifi as any), target: 1000, monthly: 250 });
      }
      return Promise.resolve(liveWifi as any);
    });

    render(<WifiDashboard />);
    await screen.findByText('Preyone UltraNet WiFi');

    expect(await screen.findByText(/of \$1,000$/)).toBeInTheDocument();
    expect(screen.queryByText(/of \$500 · default/)).not.toBeInTheDocument();
  });

  // Hero tiles + quota are fully dynamic: AP/gateway/auth from the wifi
  // aggregate, data quota from /voucher-analytics telemetry (the same
  // totals the Consumption tab shows) — never the old hardcoded constants.
  it('WifiDashboard — hero tiles are live and Data Quota matches consumption telemetry', async () => {
    const wifiPayload = {
      ...(liveWifi as any),
      aps: { total: 4, online: 3, offline: 1, clients: 9, gateways: { total: 2, online: 1, byModel: [] } },
      apsList: [],
      vouchers: { ...(liveWifi as any).vouchers, authAccepts: 30, authRejects: 10, authSuccessRate: 75 },
    };
    const analyticsPayload = {
      generatedAt: new Date().toISOString(),
      live: true,
      thresholds: { warn: 80, critical: 95 },
      summary: { total: 5, ok: 1, low: 1, critical: 1, exhausted: 1, unlimited: 1, idle: 0, disabled: 0, expired: 0 },
      rows: [
        { code: 'drained1', packageName: 'p', usedMB: 1000, totalMB: 1000, pct: 100, status: 'exhausted', onlineNow: false, activeDevices: 0, alertsSent: { t80: 0, t95: 0 }, lastAlertAt: null },
        { code: 'crit95x', packageName: 'p', usedMB: 960, totalMB: 1000, pct: 96, status: 'critical', onlineNow: false, activeDevices: 0, alertsSent: { t80: 1, t95: 1 }, lastAlertAt: null },
        { code: 'low80x', packageName: 'p', usedMB: 850, totalMB: 1000, pct: 85, status: 'low', onlineNow: false, activeDevices: 0, alertsSent: { t80: 1, t95: 0 }, lastAlertAt: null },
        { code: 'okfine', packageName: 'p', usedMB: 100, totalMB: 1000, pct: 10, status: 'ok', onlineNow: false, activeDevices: 0, alertsSent: { t80: 0, t95: 0 }, lastAlertAt: null },
        { code: 'unl1', packageName: 'p', usedMB: 2048, totalMB: null, pct: null, status: 'unlimited', onlineNow: false, activeDevices: 0, alertsSent: { t80: 0, t95: 0 }, lastAlertAt: null },
      ],
    };
    (api.get as any).mockImplementation((path: string) => {
      if (path === '/voucher-analytics') return Promise.resolve(analyticsPayload);
      if (path === '/dashboard/wifi') return Promise.resolve(wifiPayload);
      if (path === '/revenue-target') return Promise.resolve({ target: 0, achieved: 0, configured: false });
      return Promise.resolve(liveWifi as any);
    });

    const { container } = render(<WifiDashboard />);
    expect(await screen.findByText('Live Data Telemetry')).toBeInTheDocument();

    const heroValues = Array.from(container.querySelectorAll('.un-stat-value')).map((el) => el.textContent);
    expect(heroValues[0]).toBe('75%'); // AP uptime 3/4, not hardcoded 99%
    expect(heroValues[1]).toBe('50%'); // gateway health 1/2, not hardcoded 100%
    expect(heroValues[4]).toBe('75%'); // auth success 30/(30+10), not hardcoded 95%
    expect(heroValues[6]).toBe('4.8 GB'); // Data Quota = consumption total used, not 100.0 GB
    expect(container.textContent).not.toContain('100.0 GB');

    const panel = container.querySelector('.un-telemetry-panel');
    expect(panel).toBeTruthy();
    expect(panel!.textContent).toContain('72.8%'); // overall capped burn from the same rows
    expect(panel!.textContent).toContain('3.9 GB'); // allocated capped
    expect(panel!.textContent).toContain('1.1 GB'); // remaining capped
    expect(api.get).toHaveBeenCalledWith('/voucher-analytics');
  });

  it('WifiDashboard — quota reads unavailable (not a fake figure) when the roster is offline', async () => {
    (api.get as any).mockImplementation((path: string) => {
      if (path === '/voucher-analytics') {
        return Promise.resolve({
          generatedAt: new Date().toISOString(),
          live: false,
          summary: { total: 0, ok: 0, low: 0, critical: 0, exhausted: 0, unlimited: 0, idle: 0, disabled: 0, expired: 0 },
          rows: [],
        });
      }
      if (path === '/revenue-target') return Promise.resolve({ target: 0, achieved: 0, configured: false });
      return Promise.resolve(liveWifi as any);
    });

    const { container } = render(<WifiDashboard />);
    expect(await screen.findByText('Live Data Telemetry')).toBeInTheDocument();
    expect(screen.getByText(/Live usage unavailable/)).toBeInTheDocument();

    const heroValues = Array.from(container.querySelectorAll('.un-stat-value')).map((el) => el.textContent);
    expect(heroValues[0]).toBe('—'); // no APs registered → no invented 99%
    expect(heroValues[6]).toBe('—'); // roster offline → no invented quota
  });

  it('PosDashboard — live POS aggregate', async () => {
    (posApi.get as any).mockResolvedValue(livePos as any);
    render(<PosDashboard />);
    expect(await screen.findByText('Preyone POS')).toBeInTheDocument();
    expect(screen.getByText("Today's Till")).toBeInTheDocument();
    expect(screen.getByText('Recent Documents')).toBeInTheDocument();
    expect(posApi.get).toHaveBeenCalledWith('/dashboard');
  });
});