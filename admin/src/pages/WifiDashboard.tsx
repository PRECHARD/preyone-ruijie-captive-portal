import { useState, useEffect, useCallback } from 'react';
import { api, ruijieApi } from '../api/client';
import { deviceShort } from '../utils/device';
import { showToast } from '../utils/toast';
import type { DeviceClass, HistoricalClient, PrimaryFilter, ViewMode, VoucherConsumptionResponse, WifiSession } from '../types/wifi';
import { applyFilters, historicalToSession } from '../components/wifi/sessionMeta';
import { fmtMB, fmtPct, summarizeConsumptionTelemetry } from '../components/wifi/consumptionTelemetry';
import SessionSummaryCards from '../components/wifi/SessionSummaryCards';
import SessionMetricCards from '../components/wifi/SessionMetricCards';
import SessionFilterHeader from '../components/wifi/SessionFilterHeader';
import SessionTable from '../components/wifi/SessionTable';
import {
  FiRadio, FiActivity, FiCreditCard, FiServer, FiSmartphone, FiTrendingUp,
  FiGrid, FiWifi, FiUsers, FiDollarSign, FiKey, FiShield, FiClock, FiChevronRight,
} from 'react-icons/fi';
import './Dashboard.css';
import './SectorDashboards.css';
import './UltraNetDashboard.css';
import { DEFAULT_REVENUE_TARGET, resolveMonthlyTarget, monthlyTargetPct } from '../utils/revenueTarget';

interface SalesItemized { package_name: string; quantity: number; price: number; total_revenue: number }
interface WeeklyPoint { day: string; revenue: number }
interface StaffMatrix { id: string; full_name: string; role: string; vouchers_sold_today: number; revenue_today: number; last_active: string | null }
interface HourlyVel { hour: number; volume: number; revenue: number }
interface Activity { id: string; code: string; package_name: string; price_amount: number; created_at: string; sold_by_name: string | null }
interface SalesSummary {
  mySales: number
  platformDaily: number
  platformYesterday: number
  weekly: WeeklyPoint[]
  monthly: number
  target: number
  matrix: StaffMatrix[]
  velocity: HourlyVel[]
  activity: Activity[]
  itemized: SalesItemized[]
}
interface WifiDashboardData {
  aps: {
    total: number; online: number; offline: number; clients: number;
    gateways: { total: number; online: number; byModel: { dev_model: string; online: number; total: number }[] };
  };
  apsList: {
    name: string; model: string | null; mac_address: string; ip_address: string | null;
    location: string | null; status: string; firmware_version: string | null;
    uptime_seconds: number; clients_count: number; last_seen: string;
  }[];
  clients: {
    user_id: string; full_name: string | null; mac_address: string | null; ip_address: string | null;
    connected_at: string; session_expires_at: string; voucher_code: string | null;
    user_agent: string | null; package_tier: string | null;
    bandwidth_up_kbps: number | null; bandwidth_down_kbps: number | null;
    data_used_bytes: number | null; data_quota_bytes: number | null; session_start: string | null;
  }[];
  vouchers: {
    activeSessions: number; activeVouchers: number; redeemedToday: number; totalRedeemed: number; createdToday: number;
    pendingApprovals: number; connectionsToday: number; signupsToday: number; authSuccessRate: number;
    authAccepts: number; authRejects: number;
    // Live quota is NOT sourced from here — it comes from /voucher-analytics
    // telemetry (summary.telemetry), the same figures the Consumption tab
    // shows, so the dashboard and consumption totals always match.
  };
  connectionLog: {
    id: number; event: string; mac_address: string | null; ip_address: string | null;
    detail: string | null; created_at: string; voucher_code: string | null;
  }[];
  voucherUsage: {
    voucher_code: string; redeemed_by: string | null; mac_address: string | null;
    ip_address: string | null; redeemed_at: string;
    holder_name: string | null; alias: string | null; phone: string | null; user_agent: string | null;
    package_tier: string | null; price_amount: string | null;
  }[];
}

const TABS = [
  { id: 'overview', label: 'Command Center', icon: FiGrid },
  { id: 'network', label: 'Network', icon: FiWifi },
  { id: 'sessions', label: 'Sessions', icon: FiUsers },
  { id: 'revenue', label: 'Revenue', icon: FiDollarSign },
  { id: 'vouchers', label: 'Vouchers', icon: FiKey },
  { id: 'access', label: 'Access Log', icon: FiShield },
] as const;
type TabId = typeof TABS[number]['id'];

// ── Ruijie Cloud shapes (GET /api/ruijie/sessions | /devices | /status) ──
// Session rows share the Wi-Fi session contract so the dashboard and the
// standalone Sessions page render from one shape.
type RuijieSession = WifiSession;
interface RuijieDevice {
  sn: string; name: string | null; alias: string | null; commonType: string | null;
  productClass: string | null; softwareVersion: string | null;
  onlineStatus: string | null; ip: string | null;
}
interface RuijieStatusData {
  configured: boolean; groupId: string | null; lastAccountingSync: string | null;
  vouchers: { total: number; bySyncStatus: { synced: number; missing: number; pending: number; never: number }; withUsage: number };
  pollingIntervalMin: string;
}

// Ruijie Cloud device inventory reports `onlineStatus` as the short
// uppercase "ON" / "OFF" (verified live), while other surfaces use
// online/1/true. Accept every variant so a healthy AP is never painted red.
const RG_DEVICE_ONLINE = new Set(['on', 'online', '1', 'up', 'true', 'yes', 'connected', 'active', 'normal']);
function rgOnline(d: RuijieDevice): boolean {
  return RG_DEVICE_ONLINE.has(String(d.onlineStatus ?? '').trim().toLowerCase());
}

// Hero readouts are fully live: AP/gateway health from the local aggregate,
// auth success from today's RADIUS accept/reject counts, and data quota from
// /voucher-analytics telemetry (summary.telemetry) — the exact totals the
// Consumption tab renders. No display constants: when a source has no data
// the tile reads "—" instead of an invented figure.

function fmtMoney(n: number): string {
  return '$' + (n || 0).toLocaleString('en-US', { minimumFractionDigits: 0, maximumFractionDigits: 2 });
}

function fmtUptime(s?: number | null): string {
  if (!s) return '—';
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  if (h > 24) return `${Math.floor(h / 24)}d ${h % 24}h`;
  if (h > 0) return `${h}h ${m}m`;
  return `${m}m`;
}


function Sparkline({ data, w = 92, h = 28 }: { data: { revenue: number }[]; w?: number; h?: number }) {
  if (!data.length) return <svg width={w} height={h} />;
  const max = Math.max(...data.map(d => d.revenue), 1);
  const pts = data.map((d, i) => ((i * w) / Math.max(1, data.length - 1)) + ',' + (h - 2 - (d.revenue / max) * (h - 6))).join(' ');
  const area = '0,' + h + ' ' + pts + ' ' + w + ',' + h;
  const gid = 'sg' + Math.abs(data.length * 7 + data[0].revenue | 0);
  return (
    <svg width={w} height={h} viewBox={`0 0 ${w} ${h}`} className="spark-svg">
      <defs>
        <linearGradient id={gid} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#00F0FF" stopOpacity="0.45" />
          <stop offset="100%" stopColor="#00F0FF" stopOpacity="0" />
        </linearGradient>
      </defs>
      <polygon points={area} fill={`url(#${gid})`} />
      <polyline points={pts} fill="none" stroke="#00F0FF" strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" />
    </svg>
  );
}

function RadialGauge({ pct, label }: { pct: number; label: string }) {
  const p = Math.max(0, Math.min(100, pct));
  const r = 26, sw = 6, c = 32;
  const circ = 2 * Math.PI * r;
  return (
    <div className="gauge-wrap">
      <svg width="72" height="72" viewBox="0 0 72 72">
        <circle cx={c} cy={c} r={r} stroke="rgba(255,255,255,0.08)" strokeWidth={sw} fill="none" />
        <circle cx={c} cy={c} r={r} stroke="#A855F7" strokeWidth={sw} fill="none"
          strokeDasharray={circ} strokeDashoffset={circ - (p / 100) * circ}
          strokeLinecap="round" transform="rotate(-90 32 32)" className="gauge-arc" />
        <text x="32" y="36" textAnchor="middle" className="gauge-pct">{Math.round(p)}%</text>
      </svg>
      <span className="gauge-label">{label}</span>
    </div>
  );
}

function BarChart({ data }: { data: { hour: number; volume: number; revenue: number }[] }) {
  const max = Math.max(...data.map(d => Math.max(d.volume, d.revenue / 10)), 1);
  return (
    <div className="bar-chart">
      {data.map(d => (
        <div key={d.hour} className="bar-col" title={`${d.hour}:00 — ${d.volume} sold · ${fmtMoney(d.revenue)}`}>
          <div className="bar-track">
            <div className="bar-fill" style={{ height: `${Math.max(4, (Math.max(d.volume, d.revenue / 10) / max) * 100)}%` }} />
          </div>
          <span className="bar-x">{d.hour}</span>
        </div>
      ))}
    </div>
  );
}

function drift(p: number, y: number): { v: number; up: boolean } {
  if (y <= 0) return { v: 0, up: p > 0 };
  const v = Math.round(((p - y) / y) * 100);
  return { v, up: v >= 0 };
}

function fmtAgo(d?: string | null): string {
  if (!d) return '—';
  try {
    const mins = Math.max(0, Math.floor((Date.now() - new Date(d).getTime()) / 60000));
    if (mins < 1) return 'just now';
    if (mins < 60) return `${mins}m ago`;
    const hrs = Math.floor(mins / 60);
    if (hrs < 24) return `${hrs}h ago`;
    return `${Math.floor(hrs / 24)}d ago`;
  } catch { return d; }
}

function SectionTitle({ title, sub }: { title: string; sub?: string }) {
  return (
    <div className="hx-section-head">
      <div className="hx-title-row">
        <span className="hx-title-dot" />
        <h3>{title}</h3>
      </div>
      {sub && <p>{sub}</p>}
    </div>
  );
}

export default function WifiDashboard({ onNavigate }: { onNavigate?: (s: string) => void }) {
  const [data, setData] = useState<WifiDashboardData | null>(null);
  const [sales, setSales] = useState<SalesSummary | null>(null);
  const [error, setError] = useState('');
  const [tab, setTab] = useState<TabId>('overview');
  // Canonical monthly revenue target (settings-backed). Fetched on mount so the
  // gauge is right even when sales-summary is cached or still loading.
  const [revenueTarget, setRevenueTarget] = useState<{ target: number; achieved: number; configured: boolean } | null>(null);
  // Same /voucher-analytics feed the Consumption tab reads — its
  // summary.telemetry is the fleet-wide data total behind the hero Data
  // Quota tile and the Command Center telemetry panel. Kept on failure so a
  // transient roster error never blanks the last good reading.
  const [consumption, setConsumption] = useState<VoucherConsumptionResponse | null>(null);
  const [pendingPayments, setPendingPayments] = useState<{ count: number; totalAmount: number; currency: string; pending: any[] } | null>(null);
  const [markingPaidId, setMarkingPaidId] = useState<string | null>(null);

  // Ruijie Cloud telemetry — separate state so the local dashboard still
  // renders when the cloud is unconfigured or the remote API is down.
  const [rgSessions, setRgSessions] = useState<RuijieSession[]>([]);
  const [rgDevices, setRgDevices] = useState<RuijieDevice[]>([]);
  const [rgStatus, setRgStatus] = useState<RuijieStatusData | null>(null);
  const [rgNote, setRgNote] = useState('');
  const [kicking, setKicking] = useState<string | null>(null);
  // Client-monitor filters — kept here so they survive tab switches.
  const [rgPrimary, setRgPrimary] = useState<PrimaryFilter>('All');
  const [rgClass, setRgClass] = useState<DeviceClass | 'All'>('All');
  const [rgView, setRgView] = useState<ViewMode>('online');
  const [rgQuery, setRgQuery] = useState('');
  const [rgHistory, setRgHistory] = useState<HistoricalClient[]>([]);

  const load = useCallback(() => {
    api.get<WifiDashboardData>('/dashboard/wifi').then(setData).catch((e) => setError(e.message || 'Failed to load'));
    api.get<SalesSummary>('/dashboard/ultranet/sales-summary').then((s) => {
      if (!s || typeof s !== 'object' || !Array.isArray(s.weekly)) return;
      setSales({
        ...s,
        weekly: Array.isArray(s.weekly) ? s.weekly : [],
        matrix: Array.isArray(s.matrix) ? s.matrix : [],
        velocity: Array.isArray(s.velocity) ? s.velocity : [],
        activity: Array.isArray(s.activity) ? s.activity : [],
        itemized: Array.isArray(s.itemized) ? s.itemized : [],
        mySales: Number(s.mySales) || 0,
        platformDaily: Number(s.platformDaily) || 0,
        platformYesterday: Number(s.platformYesterday) || 0,
        monthly: Number(s.monthly) || 0,
        target: Number(s.target) || 0,
      });
    }).catch(() => {});
    // Same endpoint the Dashboard, My Sales and Settings cards read.
    api.get<{ target: number; achieved: number; configured: boolean }>('/revenue-target')
      .then((t) => setRevenueTarget(t && typeof t === 'object' ? t : null))
      .catch(() => {});
    // Live quota/telemetry — polled on the same 30s cadence via load().
    api.get<VoucherConsumptionResponse>('/voucher-analytics')
      .then((c) => {
        // Only accept the real analytics shape; anything else (stale cache,
        // another endpoint's payload) leaves the last good reading intact.
        if (c && typeof c === 'object' && c.summary && Array.isArray(c.rows)) setConsumption(c);
      })
      .catch(() => {});
    api.get<any>('/pending-payments')
      .then((p) => { if (p && typeof p === 'object') setPendingPayments(p); })
      .catch(() => {});
  }, []);

  const markPendingBatchPaid = async (batchId: string) => {
    if (!batchId || markingPaidId) return;
    setMarkingPaidId('batch:' + batchId);
    try {
      const r: any = await api.post(`/vouchers/batch/${batchId}/mark-paid`, {});
      showToast({ type: 'success', title: 'Batch payment recorded', message: `${r?.count || 0} voucher(s) in batch marked as paid.` });
      const p = await api.get<any>('/pending-payments').catch(() => null);
      if (p && typeof p === 'object') setPendingPayments(p);
      load();
    } catch (err: any) {
      showToast({ type: 'error', title: 'Could not record batch payment', message: err?.message || 'Failed to mark batch as paid.' });
    } finally {
      setMarkingPaidId(null);
    }
  };

  const markPendingPaid = async (voucherId: string) => {
    if (!voucherId || markingPaidId) return;
    setMarkingPaidId(voucherId);
    try {
      await api.post(`/vouchers/${voucherId}/mark-paid`, {});
      showToast({ type: 'success', title: 'Payment recorded', message: 'Voucher sale marked as paid and client notified.' });
      const p = await api.get<any>('/pending-payments').catch(() => null);
      if (p && typeof p === 'object') setPendingPayments(p);
      load();
    } catch (err: any) {
      showToast({ type: 'error', title: 'Could not record payment', message: err?.message || 'Failed to mark payment as received.' });
    } finally {
      setMarkingPaidId(null);
    }
  };

  // Cloud calls hit the remote Ruijie API — polled on the same 30s cadence as
  // the local dashboard so the client monitor never lags the portal figures.
  const loadRg = useCallback(async () => {
    try {
      const r = await ruijieApi.get<{ skipped: boolean; reason?: string; users?: RuijieSession[] }>('/sessions');
      setRgSessions(!r || r.skipped ? [] : (r.users || []));
      setRgNote(r?.skipped ? String(r.reason || 'unavailable') : '');
    } catch { setRgNote('cloud_error'); }
    try {
      const d = await ruijieApi.get<{ skipped: boolean; devices?: RuijieDevice[] }>('/devices');
      setRgDevices(!d || d.skipped ? [] : (d.devices || []));
    } catch { /* local dashboard must not sink on cloud errors */ }
    try {
      const s = await ruijieApi.get<RuijieStatusData>('/status');
      setRgStatus(s && s.vouchers ? s : null);
    } catch { /* status strip simply stays hidden */ }
    // Local audit trail (not a cloud round-trip) — refreshed on the same
    // cadence so the Historical Clients counter is never stale.
    try {
      const h = await ruijieApi.get<{ users?: HistoricalClient[] }>('/history');
      setRgHistory(h?.users || []);
    } catch { /* keep the last good audit snapshot */ }
  }, []);

  useEffect(() => { load(); const i = setInterval(load, 30000); return () => clearInterval(i); }, [load]);
  useEffect(() => { loadRg(); const i = setInterval(loadRg, 30000); return () => clearInterval(i); }, [loadRg]);

  // Kick: the backend answers {skipped:true} when Ruijie exposes no REST
  // disconnect endpoint — show that honestly, never fake a success.
  const kickClient = async (s: RuijieSession) => {
    setKicking(s.mac);
    try {
      const r = await ruijieApi.post<{ skipped?: boolean; reason?: string; ok?: boolean }>('/kick', { mac: s.mac });
      if (r?.skipped) {
        showToast({
          title: 'Disconnect Unavailable',
          message: 'Ruijie Cloud exposes no disconnect API for this client. Use the Ruijie app or console CLI.',
          type: 'warning',
        });
      } else {
        showToast({ title: 'Client Disconnected', message: `${s.mac} was kicked from the network`, type: 'success' });
        loadRg();
      }
    } catch (err: any) {
      showToast({ title: 'Disconnect Failed', message: err.message || 'Could not kick the client', type: 'error' });
    } finally {
      setKicking(null);
    }
  };

  const v = data?.vouchers;
  const weekTotal = sales ? sales.weekly.reduce((s, p) => s + p.revenue, 0) : 0;
  const d = sales ? drift(sales.platformDaily, sales.platformYesterday) : null;
  const apHealth = data && data.aps.total > 0 ? Math.round((data.aps.online / data.aps.total) * 100) : 0;
  const gwHealth = data && data.aps.gateways.total > 0 ? Math.round((data.aps.gateways.online / data.aps.gateways.total) * 100) : 0;

  // Monthly target: the saved setting when there is one ($500 baseline
  // otherwise), so the gauge is never blank. `sales.monthly` stays the money
  // figure shown beside it; `/revenue-target` only supplies the denominator.
  const savedTargetAmount = Math.max(Number(sales?.target) || 0, Number(revenueTarget?.target) || 0);
  const monthlyTargetIsCustom = savedTargetAmount > 0;
  const monthlyTargetAmount = resolveMonthlyTarget(savedTargetAmount, DEFAULT_REVENUE_TARGET);
  const monthlyAchieved = sales ? Number(sales.monthly) || 0 : Number(revenueTarget?.achieved) || 0;
  const monthPct = monthlyTargetPct(monthlyAchieved, monthlyTargetAmount);

  // Live truth from Ruijie Cloud when it is linked and answering; the local
  // portal figures stay as the fallback so the cards never go blank.
  const cloudLive = !rgNote && !!rgStatus?.configured;
  const cloudVoucherCount = cloudLive
    ? new Set(rgSessions.map((s) => (s.code || '').toLowerCase()).filter(Boolean)).size
    : 0;
  const radiusToday = (v?.authAccepts ?? 0) + (v?.authRejects ?? 0);

  // Cloud AP fallback: the local ap_devices table can be empty while Ruijie
  // Cloud is reporting live hardware. Use the cloud inventory for the hero
  // uptime readout rather than inventing 0% or showing "—" while APs are up.
  const rgApDevices = rgDevices.filter((d) => String(d.commonType ?? '').toUpperCase().includes('AP'));
  const rgApOnline = rgApDevices.filter(rgOnline).length;
  const rgHardwareOnline = rgDevices.filter(rgOnline).length;

  // Fully-dynamic hero figures (null = no source data yet → tile reads "—").
  const apUptimePct = data && data.aps.total > 0
    ? Math.round((data.aps.online / data.aps.total) * 100)
    : rgApDevices.length > 0
      ? Math.round((rgApOnline / rgApDevices.length) * 100)
      : null;
  const gwHealthPct = data && data.aps.gateways.total > 0 ? Math.round((data.aps.gateways.online / data.aps.gateways.total) * 100) : null;
  const authSuccessPct = radiusToday > 0 ? Math.round(((v?.authAccepts ?? 0) / radiusToday) * 100) : null;
  // Fleet-wide data telemetry — backend summary.telemetry preferred, with the
  // identical client-side computation as fallback for older responses. This
  // is the exact source the Consumption tab hero tile reads.
  const telemetry = consumption?.summary?.telemetry
    ?? (consumption ? summarizeConsumptionTelemetry(consumption.rows ?? []) : null);
  const telemetryWarn = consumption?.thresholds?.warn ?? 80;
  const telemetryCritical = consumption?.thresholds?.critical ?? 95;

  const rgSource = rgView === 'historical' ? rgHistory.map(historicalToSession) : rgSessions;
  const rgVisible = applyFilters(rgSource, rgPrimary, rgClass, rgQuery);
  const rgMetrics = {
    activeSessions: v?.activeSessions ?? null,
    cloudClients: rgSessions.length,
    totalRedeemed: v?.totalRedeemed ?? null,
  };

  return (
    <div className="dashboard sector-dashboard un-shell">
      {/* ── Hero command header ── */}
      <div className="un-hero">
        <div className="un-hero-glow" />
        <div className="un-hero-top">
          <div>
            <div className="un-eyebrow">ULTRANET // NETWORK OPERATIONS</div>
            <h2 className="un-title">Preyone UltraNet WiFi</h2>
            <p className="un-sub">Real-time captive portal, RF &amp; revenue telemetry</p>
          </div>
          <div className="un-hero-status">
            <span className="live-pill"><span className="live-dot" /> LIVE <span className="live-sub">30s</span></span>
            <span className="un-clock"><FiClock size={12} /> {new Date().toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })}</span>
          </div>
        </div>

        <div className="un-hero-stats">
          <div className="un-stat">
            <span className="un-stat-label">AP Uptime</span>
            <span className="un-stat-value un-cyan">{apUptimePct != null ? `${apUptimePct}%` : '—'}</span>
            <span className="un-stat-sub">
              {data && data.aps.total > 0
                ? `${data.aps.online}/${data.aps.total} local APs online`
                : rgApDevices.length > 0
                  ? `${rgApOnline}/${rgApDevices.length} cloud APs online`
                  : data ? 'no APs registered' : 'loading'}
            </span>
          </div>
          <div className="un-stat">
            <span className="un-stat-label">Gateway Health</span>
            <span className="un-stat-value un-purple">{gwHealthPct != null ? `${gwHealthPct}%` : '—'}</span>
            <span className="un-stat-sub">{data ? `${data.aps.gateways.online}/${data.aps.gateways.total} up` : 'loading'}</span>
          </div>
          <div className="un-stat">
            <span className="un-stat-label">Live Sessions</span>
            <span className="un-stat-value un-green">{cloudLive ? rgSessions.length : (v?.activeSessions ?? '—')}</span>
            <span className="un-stat-sub">
              {cloudLive ? `${v?.activeSessions ?? 0} portal sessions` : `${v?.signupsToday ?? 0} signups today`}
            </span>
          </div>
          <div className="un-stat">
            <span className="un-stat-label">Today Revenue</span>
            <span className="un-stat-value un-gold">{sales ? fmtMoney(sales.platformDaily) : '—'}</span>
            <span className={'un-stat-sub ' + (d ? (d.up ? 'un-up' : 'un-down') : '')}>
              {d ? `${d.up ? '▲' : '▼'} ${Math.abs(d.v)}% vs yesterday` : 'loading'}
            </span>
          </div>
          <div className="un-stat">
            <span className="un-stat-label">Auth Success</span>
            <span className="un-stat-value un-cyan">{authSuccessPct != null ? `${authSuccessPct}%` : '—'}</span>
            <span className="un-stat-sub">
              {v ? (radiusToday > 0 ? `${v.authAccepts} ok · ${v.authRejects} failed` : `${v.connectionsToday} connections`) : 'loading'}
            </span>
          </div>
          <div className="un-stat">
            <span className="un-stat-label">Vouchers Live</span>
            <span className="un-stat-value un-purple">{cloudLive ? cloudVoucherCount : (v?.activeVouchers ?? '—')}</span>
            <span className="un-stat-sub">
              {cloudLive
                ? `${rgSessions.length} devices online · ${v?.redeemedToday ?? 0} redeemed today`
                : `${v?.redeemedToday ?? 0} redeemed today`}
            </span>
          </div>
          <div className="un-stat">
            <span className="un-stat-label">Live Data Quota</span>
            <span className="un-stat-value un-gold">{telemetry?.known ? fmtMB(telemetry.totalUsedMB) : '—'}</span>
            <span className="un-stat-sub">
              {!consumption
                ? 'loading'
                : telemetry?.known
                  ? (telemetry.cappedAllocatedMB > 0
                    ? `of ${fmtMB(telemetry.cappedAllocatedMB)} capped · ${telemetry.overallPct != null ? fmtPct(telemetry.overallPct) : '—'} used`
                    : 'unlimited bundles only')
                  : 'live usage unavailable'}
            </span>
          </div>
        </div>

        {/* ── Ruijie Cloud status strip — honest state, never faked ── */}
        {rgStatus && (
          <div className="un-ruijie-strip" title={`Polling every ${rgStatus.pollingIntervalMin} min · group ${rgStatus.groupId || '—'}`}>
            <span className={'un-rdot' + (rgNote ? ' is-warn' : rgStatus.configured ? ' is-on' : ' is-off')} />
            <span className="un-ruijie-strip-main">
              {rgNote
                ? 'Ruijie Cloud degraded'
                : rgStatus.configured ? 'Ruijie Cloud online' : 'Ruijie Cloud not configured'}
            </span>
            <span className="un-ruijie-strip-sep">·</span>
            <span>accounting {rgStatus.lastAccountingSync ? fmtAgo(rgStatus.lastAccountingSync) : 'never synced'}</span>
            <span className="un-ruijie-strip-sep">·</span>
            <span>{rgStatus.vouchers.bySyncStatus.synced}/{rgStatus.vouchers.total} vouchers synced</span>
            <span className="un-ruijie-strip-sep">·</span>
            <span>{rgSessions.length} live on cloud</span>
            {rgDevices.length > 0 && (
              <>
                <span className="un-ruijie-strip-sep">·</span>
                <span className={rgHardwareOnline === rgDevices.length ? 'un-strip-good' : 'un-strip-warn'}>
                  {rgHardwareOnline}/{rgDevices.length} hardware online
                </span>
              </>
            )}
          </div>
        )}
      </div>

      {/* ── Tab navigation ── */}
      <div className="un-tabs" role="tablist">
        {TABS.map(t => {
          const Icon = t.icon;
          return (
            <button
              key={t.id}
              role="tab"
              aria-selected={tab === t.id}
              className={'un-tab un-tab--nav' + (tab === t.id ? ' is-active' : '')}
              onClick={() => setTab(t.id)}
            >
              <Icon size={14} />
              <span>{t.label}</span>
              {tab === t.id && <span className="un-tab-glow" />}
            </button>
          );
        })}
      </div>

      {error && !data && (
        <div className="card sector-error"><p>{error}</p><p className="muted">Try refreshing the page, or contact support.</p></div>
      )}

      {!data && !error && (
        <div className="hero-grid">{['a', 'b', 'c', 'd'].map((k) => (
          <div key={k} className="hero-card" style={{ opacity: 0.4 }}>
            <div className="hero-icon" style={{ background: 'var(--surface2)' }} />
            <div className="hero-body">
              <div style={{ height: 10, width: 90, background: 'var(--surface2)', borderRadius: 4, marginBottom: 6 }} />
              <div style={{ height: 22, width: 130, background: 'var(--surface2)', borderRadius: 4 }} />
            </div>
          </div>
        ))}</div>
      )}

      {data && (
        <>
          {/* ══════ COMMAND CENTER ══════ */}
          {tab === 'overview' && (
            <>
              <div className="hud-grid">
                <div className="hud-card hud-card--cyan">
                  <div className="hud-label">My Sales (Today)</div>
                  <div className="hud-value">{sales ? fmtMoney(sales.mySales) : '—'}</div>
                  <div className="hud-meta">your personal performance</div>
                </div>
                <div className="hud-card">
                  <div className="hud-label">Total Daily Revenue</div>
                  <div className="hud-value">{sales ? fmtMoney(sales.platformDaily) : '—'}</div>
                  {d && <div className={'hud-meta ' + (d.up ? 'up' : 'down')}>{d.up ? '▲' : '▼'} {Math.abs(d.v)}% vs yesterday</div>}
                </div>
                <div className="hud-card">
                  <div className="hud-label">Weekly Revenue</div>
                  <div className="hud-value">{sales ? fmtMoney(weekTotal) : '—'}</div>
                  <div className="hud-meta"><Sparkline data={sales ? sales.weekly : []} /></div>
                </div>
                <div className="hud-card">
                  <div className="hud-label">Monthly Revenue</div>
                  <div className="hud-value">{sales ? fmtMoney(sales.monthly) : '—'}</div>
                  <div className="hud-meta hud-meta--row">
                    <RadialGauge pct={monthPct} label={'of ' + fmtMoney(monthlyTargetAmount) + (monthlyTargetIsCustom ? '' : ' · default')} />
                  </div>
                </div>
              </div>

              {/* ── Live data telemetry — same /voucher-analytics totals the
                  Consumption tab hero tile shows, so dashboard quota and
                  consumption can never disagree. ── */}
              <div className="un-panel un-telemetry-panel">
                <SectionTitle
                  title="Live Data Telemetry"
                  sub={
                    !consumption
                      ? 'Loading live usage…'
                      : consumption.live
                        ? consumption.stale && consumption.rosterFetchedAt
                          ? `Cached roster · as of ${new Date(consumption.rosterFetchedAt).toLocaleTimeString(undefined, { hourCycle: 'h23' })}`
                          : `Live · synced ${new Date(consumption.generatedAt).toLocaleTimeString(undefined, { hourCycle: 'h23' })}`
                        : 'Ruijie roster offline'
                  }
                />
                <div className="un-telemetry-head">
                  <span className="un-telemetry-icon" aria-hidden="true"><FiActivity size={20} /></span>
                  <div>
                    <div className="un-stat-label">Total data used — all devices</div>
                    <div className="un-telemetry-num">{telemetry?.known ? fmtMB(telemetry.totalUsedMB) : '—'}</div>
                  </div>
                  <div className="un-telemetry-pct">
                    <div className="un-telemetry-pct-num">
                      {telemetry?.known && telemetry.overallPct != null ? fmtPct(telemetry.overallPct) : '—'}
                    </div>
                    <div className="un-stat-label">Of capped bundles</div>
                  </div>
                </div>
                <div className="un-telemetry-bar" aria-hidden="true">
                  <div
                    className={
                      'un-telemetry-fill' +
                      (telemetry?.known && telemetry.overallPct != null && telemetry.overallPct >= telemetryCritical
                        ? ' un-telemetry-fill--critical'
                        : telemetry?.known && telemetry.overallPct != null && telemetry.overallPct >= telemetryWarn
                          ? ' un-telemetry-fill--low'
                          : '')
                    }
                    style={{
                      width: telemetry?.known && telemetry.overallPct != null
                        ? `${Math.min(Math.max(telemetry.overallPct, 0), 100)}%`
                        : '0%',
                    }}
                  />
                  <span className="un-telemetry-tick" style={{ left: `${telemetryWarn}%` }} />
                  <span className="un-telemetry-tick" style={{ left: `${telemetryCritical}%` }} />
                </div>
                <div className="un-telemetry-meta">
                  <span>Capped used<b>{telemetry?.known ? fmtMB(telemetry.cappedUsedMB) : '—'}</b></span>
                  <span>Unlimited used<b>{telemetry?.known ? fmtMB(telemetry.unlimitedUsedMB) : '—'}</b></span>
                  <span>Allocated (capped)<b>{telemetry?.known && telemetry.cappedAllocatedMB > 0 ? fmtMB(telemetry.cappedAllocatedMB) : '—'}</b></span>
                  <span>Remaining (capped)<b>{telemetry?.known && telemetry.remainingMB != null ? fmtMB(telemetry.remainingMB) : '—'}</b></span>
                  <span>Online now<b>{telemetry?.known ? `${telemetry.onlineDevices} device${telemetry.onlineDevices === 1 ? '' : 's'}` : '—'}</b></span>
                  <span>Vouchers tracked<b>{consumption?.summary?.total ?? '—'}</b></span>
                </div>
                <div className="un-telemetry-foot">
                  <span className="un-telemetry-note">
                    {!consumption
                      ? 'Loading live usage…'
                      : telemetry?.known
                        ? `${telemetry.knownCount} of ${consumption?.summary?.total ?? '—'} vouchers reporting live usage`
                        : 'Live usage unavailable — totals appear when the Ruijie roster is back.'}
                  </span>
                  <button type="button" className="un-telemetry-link" onClick={() => onNavigate?.('consumption')}>
                    Open voucher consumption <FiChevronRight size={13} />
                  </button>
                </div>
              </div>

              <div className="un-two-col">
                <div className="un-panel">
                  <SectionTitle title="Revenue Velocity · 24h" sub="Voucher sales per hour" />
                  {sales && sales.velocity.length ? <BarChart data={sales.velocity} /> : <div className="muted">No data</div>}
                </div>
                <div className="un-panel">
                  <SectionTitle title="Live Activity Stream" sub="Latest voucher sales" />
                  {sales && sales.activity.length ? (
                    <div className="activity-list">
                      {sales.activity.slice(0, 8).map((a, idx) => (
                        <div key={idx} className="activity-item">
                          <span>{a.sold_by_name || 'Staff'}</span> sold <span>{a.package_name || a.code}</span>
                          <b> {fmtMoney(a.price_amount)}</b> <span className="muted">{fmtAgo(a.created_at)}</span>
                        </div>
                      ))}
                    </div>
                  ) : <div className="muted">No recent activity</div>}
                </div>
              </div>

              <div className="un-panel">
                <SectionTitle title="Infrastructure Snapshot" sub="Core network health at a glance" />
                <div className="un-snap-grid">
                  <button className="un-snap" onClick={() => onNavigate?.('ap-health')}>
                    <FiRadio size={16} />
                    <span className="un-snap-k">Access Points</span>
                    <span className="un-snap-v">{data.aps.online}<small>/{data.aps.total} online</small></span>
                    <FiChevronRight size={14} className="un-snap-arrow" />
                  </button>
                  <button className="un-snap" onClick={() => onNavigate?.('sessions')}>
                    <FiActivity size={16} />
                    <span className="un-snap-k">Active Sessions</span>
                    <span className="un-snap-v">{cloudLive ? rgSessions.length : (v?.activeSessions ?? 0)}</span>
                    <FiChevronRight size={14} className="un-snap-arrow" />
                  </button>
                  <button className="un-snap" onClick={() => onNavigate?.('vouchers')}>
                    <FiCreditCard size={16} />
                    <span className="un-snap-k">Vouchers</span>
                    <span className="un-snap-v">{cloudLive ? cloudVoucherCount : (v?.activeVouchers ?? 0)}<small> live</small></span>
                    <FiChevronRight size={14} className="un-snap-arrow" />
                  </button>
                  <button className="un-snap" onClick={() => setTab('revenue')}>
                    <FiTrendingUp size={16} />
                    <span className="un-snap-k">Month to Date</span>
                    <span className="un-snap-v">{sales ? fmtMoney(sales.monthly) : '—'}</span>
                    <FiChevronRight size={14} className="un-snap-arrow" />
                  </button>
                </div>
              </div>
            </>
          )}

          {/* ══════ NETWORK ══════ */}
          {tab === 'network' && (
            <>
              <div className="hud-grid">
                <div className="hud-card hud-card--cyan">
                  <div className="hud-label">Associated Clients</div>
                  <div className="hud-value">{data.aps.clients}</div>
                  <div className="hud-meta">across {data.aps.total} access points</div>
                </div>
                <div className="hud-card">
                  <div className="hud-label">Gateways Online</div>
                  <div className="hud-value">{data.aps.gateways.online}<span className="hud-unit">/{data.aps.gateways.total}</span></div>
                  <div className="hud-meta">{gwHealth}% health</div>
                </div>
                <div className="hud-card">
                  <div className="hud-label">Offline APs</div>
                  <div className={'hud-value ' + (data.aps.offline > 0 ? 'un-down' : '')}>{data.aps.offline}</div>
                  <div className="hud-meta">{data.aps.offline > 0 ? 'attention required' : 'all clear'}</div>
                </div>
                <div className="hud-card">
                  <div className="hud-label">RF Health Index</div>
                  <div className="hud-value">{apHealth}%</div>
                  <div className="hud-meta"><RadialGauge pct={apHealth} label="uptime" /></div>
                </div>
              </div>

              <div className="un-panel">
                <SectionTitle title="Access Point Monitoring" sub="Online status · clients · firmware · signal" />
                {data.apsList.length === 0 ? (
                  <div className="table-empty"><p>No access points registered yet.</p></div>
                ) : (
                  <div className="table-scroll">
                    <table className="data-table un-table">
                      <thead><tr><th>AP</th><th>Model</th><th>Location</th><th>Status</th><th>Clients</th><th>Uptime</th><th>Firmware</th><th>Last Seen</th></tr></thead>
                      <tbody>
                        {data.apsList.map((a) => (
                          <tr key={a.mac_address}>
                            <td>
                              <span className="code-cell">{a.name}</span>
                              <span className="muted" style={{ fontSize: 11, display: 'block' }}>{a.ip_address || '—'} · {a.mac_address}</span>
                            </td>
                            <td>{a.model || '—'}</td>
                            <td>{a.location || '—'}</td>
                            <td><span className={'badge badge--' + (a.status === 'online' ? 'yes' : a.status === 'warning' ? 'warn' : 'no')}>{a.status}</span></td>
                            <td>{a.clients_count}</td>
                            <td>{fmtUptime(a.uptime_seconds)}</td>
                            <td className="muted" style={{ fontSize: 11 }}>{a.firmware_version || '—'}</td>
                            <td className="muted">{fmtAgo(a.last_seen)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>

              {/* ── Ruijie Cloud hardware inventory — physical LED cards ── */}
              <div className="un-panel">
                <SectionTitle
                  title="Ruijie Hardware Inventory"
                  sub={rgDevices.length ? 'Live cloud telemetry · online / offline LED status' : 'No hardware returned by the cloud inventory'}
                />
                {rgDevices.length === 0 ? (
                  <div className="table-empty">
                    <p>{rgNote ? `Cloud inventory unavailable (${rgNote}).` : 'No devices found in this Ruijie group.'}</p>
                  </div>
                ) : (
                  <div className="hw-grid">
                    {rgDevices.map((d) => {
                      const online = rgOnline(d);
                      return (
                        <div key={d.sn} className={'hw-card' + (online ? ' hw-card--on' : ' hw-card--off')}>
                          <div className="hw-top">
                            <span className={'hw-led' + (online ? ' hw-led--on' : ' hw-led--off')} />
                            <span className="hw-status">{online ? 'ONLINE' : 'OFFLINE'}</span>
                          </div>
                          <div className="hw-name">{d.alias || d.name || d.sn}</div>
                          <div className="hw-meta">{d.commonType || 'Device'} · {d.productClass || 'unknown model'}</div>
                          <div className="hw-meta">IP {d.ip || '—'}</div>
                          <div className="hw-meta">FW {d.softwareVersion || '—'}</div>
                          <div className="hw-sn">SN {d.sn}</div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              {data.aps.gateways.byModel.length > 0 && (
                <div className="chip-row">
                  {data.aps.gateways.byModel.map((g) => (
                    <span key={g.dev_model || 'model'} className="sector-chip">
                      <FiServer size={12} /> {g.dev_model || 'Gateway'} <b>{g.online}/{g.total}</b>
                    </span>
                  ))}
                </div>
              )}
            </>
          )}

          {/* ══════ SESSIONS ══════ */}
          {tab === 'sessions' && (
            <>
              <SessionMetricCards metrics={rgMetrics} loading={!data} />
              <SessionSummaryCards sessions={rgSource} />

              <div className="un-panel">
                <SectionTitle
                  title={rgView === 'historical' ? 'Historical Clients' : 'Client Monitor'}
                  sub={`${rgVisible.length} of ${rgSource.length} ${rgView === 'historical' ? 'devices' : 'clients'} shown · search IP / MAC / name`}
                />

                <SessionFilterHeader
                  sessions={rgSessions}
                  primary={rgPrimary}
                  onPrimary={setRgPrimary}
                  deviceClass={rgClass}
                  onDeviceClass={setRgClass}
                  view={rgView}
                  onView={setRgView}
                  query={rgQuery}
                  onQuery={setRgQuery}
                  historyCount={rgHistory.length}
                />

                <SessionTable
                  sessions={rgVisible}
                  kickingMac={kicking}
                  onKick={kickClient}
                  mode={rgView}
                  emptyHint={
                    rgQuery
                      ? `No clients match “${rgQuery}”.`
                      : rgView === 'historical'
                        ? 'No devices recorded in the audit trail yet.'
                        : rgNote
                          ? `Ruijie telemetry unavailable (${rgNote}).`
                          : 'No clients match the current filters.'
                  }
                />
              </div>
            </>
          )}

          {/* ══════ REVENUE ══════ */}
          {tab === 'revenue' && (
            <>
              <div className="hud-grid">
                <div className="hud-card hud-card--cyan">
                  <div className="hud-label">Today</div>
                  <div className="hud-value">{sales ? fmtMoney(sales.platformDaily) : '—'}</div>
                  {d && <div className={'hud-meta ' + (d.up ? 'up' : 'down')}>{d.up ? '▲' : '▼'} {Math.abs(d.v)}% vs yesterday</div>}
                </div>
                <div className="hud-card">
                  <div className="hud-label">Yesterday</div>
                  <div className="hud-value">{sales ? fmtMoney(sales.platformYesterday) : '—'}</div>
                  <div className="hud-meta">baseline comparison</div>
                </div>
                <div className="hud-card">
                  <div className="hud-label">This Week</div>
                  <div className="hud-value">{sales ? fmtMoney(weekTotal) : '—'}</div>
                  <div className="hud-meta"><Sparkline data={sales ? sales.weekly : []} /></div>
                </div>
                <div className="hud-card">
                  <div className="hud-label">This Month</div>
                  <div className="hud-value">{sales ? fmtMoney(sales.monthly) : '—'}</div>
                  <div className="hud-meta"><RadialGauge pct={monthPct} label={monthlyTargetIsCustom ? 'of target' : 'of default target'} /></div>
                </div>
              </div>

              <div className="un-two-col">
                <div className="un-panel">
                  <SectionTitle title="What They Sold · Today" sub="Package breakdown" />
                  {sales && sales.itemized.length ? (
                    <table className="data-table un-table">
                      <thead><tr><th>Package</th><th>Qty</th><th>Price</th><th>Total</th></tr></thead>
                      <tbody>
                        {sales.itemized.map((i, idx) => (
                          <tr key={idx}><td>{i.package_name}</td><td>{i.quantity}</td><td>{fmtMoney(i.price)}</td><td className="un-money">{fmtMoney(i.total_revenue)}</td></tr>
                        ))}
                      </tbody>
                    </table>
                  ) : <div className="muted">No sales today</div>}
                </div>
                <div className="un-panel">
                  <SectionTitle title="Sales Velocity · 24h" sub="Volume and revenue by hour" />
                  {sales && sales.velocity.length ? <BarChart data={sales.velocity} /> : <div className="muted">No data</div>}
                </div>
              </div>

              <div className="un-two-col">
                <div className="un-panel">
                  <SectionTitle title="Staff Sales Matrix" sub="Team performance today" />
                  {sales && sales.matrix.length ? (
                    <div className="table-scroll">
                      <table className="data-table un-table">
                        <thead><tr><th>Staff</th><th>Role</th><th>Sales</th><th>Revenue</th><th>Last Active</th></tr></thead>
                        <tbody>
                          {sales.matrix.map((m, idx) => (
                            <tr key={idx}>
                              <td>{m.full_name}</td>
                              <td><span className="badge badge--yes">{m.role}</span></td>
                              <td>{m.vouchers_sold_today}</td>
                              <td className="un-money">{fmtMoney(m.revenue_today)}</td>
                              <td className="muted">{m.last_active ? fmtAgo(m.last_active) : '—'}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  ) : <div className="muted">No data</div>}
                </div>
                <div className="un-panel">
                  <SectionTitle title="Weekly Trend" sub="Last 7 days of revenue" />
                  {sales ? (
                    <div className="un-week">
                      {sales.weekly.map((w, i) => {
                        const max = Math.max(...sales.weekly.map(x => x.revenue), 1);
                        return (
                          <div key={i} className="un-week-row">
                            <span className="un-week-day">{w.day}</span>
                            <div className="un-week-track"><div className="un-week-fill" style={{ width: `${(w.revenue / max) * 100}%` }} /></div>
                            <span className="un-week-val">{fmtMoney(w.revenue)}</span>
                          </div>
                        );
                      })}
                    </div>
                  ) : <div className="muted">No data</div>}
                </div>
              </div>
            </>
          )}

          {/* ══════ VOUCHERS ══════ */}
          {tab === 'vouchers' && (
            <>
              <div className="hud-grid">
                <div className="hud-card hud-card--cyan"><div className="hud-label">In Use Now</div><div className="hud-value">{v?.activeVouchers ?? 0}</div></div>
                <div className="hud-card"><div className="hud-label">Redeemed Today</div><div className="hud-value">{v?.redeemedToday ?? 0}</div></div>
                <div className="hud-card"><div className="hud-label">Created Today</div><div className="hud-value">{v?.createdToday ?? 0}</div></div>
                <div className="hud-card"><div className="hud-label">Pending Approvals</div><div className="hud-value">{v?.pendingApprovals ?? 0}</div></div>
                <div className="hud-card" style={pendingPayments && pendingPayments.count > 0 ? { borderColor: 'rgba(245,158,11,0.35)' } : undefined}>
                  <div className="hud-label">Pending Payments</div>
                  <div className="hud-value" style={pendingPayments && pendingPayments.count > 0 ? { color: '#f59e0b' } : undefined}>{pendingPayments?.count ?? 0}</div>
                  <div className="hud-sub">{pendingPayments && pendingPayments.count > 0 ? `${Number(pendingPayments.totalAmount || 0).toFixed(2)} owed` : 'All collected'}</div>
                </div>
              </div>


              {pendingPayments && pendingPayments.count > 0 && (
                <div className="un-panel" style={{ borderColor: 'rgba(245,158,11,0.25)' }}>
                  <SectionTitle title="Pending Payments" sub={`${pendingPayments.count} voucher(s) issued before payment - ${Number(pendingPayments.totalAmount || 0).toFixed(2)} owed (not counted as collected revenue)`} />
                  <div className="table-scroll">
                    <table className="data-table un-table">
                      <thead><tr><th>Voucher</th><th>Holder</th><th>Package</th><th>Amount</th><th>Sold</th><th>By</th><th>Action</th></tr></thead>
                      <tbody>
                        {(pendingPayments.pending || []).map((p: any) => (
                          <tr key={p.sale_id}>
                            <td><span className="code-cell">{String(p.voucher_code || '').toLowerCase()}</span></td>
                            <td>{p.holder_name || p.holder_phone || <span className="muted">-</span>}</td>
                            <td>{p.package_tier || '-'}</td>
                            <td style={{ color: '#f59e0b', fontWeight: 600 }}>${Number(p.amount || 0).toFixed(2)} {p.currency || 'USD'}</td>
                            <td>{p.sold_at ? new Date(p.sold_at).toLocaleString() : '-'}</td>
                            <td>{p.sold_by_name || '-'}</td>
                            <td>
                              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                                <button className="btn-primary" style={{ padding: '4px 10px', fontSize: 12 }} disabled={markingPaidId === p.voucher_id} onClick={() => markPendingPaid(p.voucher_id)}>
                                  {markingPaidId === p.voucher_id ? 'Recording...' : 'Mark Paid'}
                                </button>
                                {p.batch_id ? (
                                  <button className="btn-secondary" style={{ padding: '4px 10px', fontSize: 12 }} disabled={markingPaidId === ('batch:' + p.batch_id)} onClick={() => markPendingBatchPaid(p.batch_id)}>
                                    {markingPaidId === ('batch:' + p.batch_id) ? 'Recording...' : 'Mark Batch Paid'}
                                  </button>
                                ) : null}
                              </div>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
              <div className="un-panel">
                <SectionTitle title="Voucher Usage" sub="Users connected using the vouchers we sold · device · package" />
                {data.voucherUsage.length === 0 ? (
                  <div className="table-empty"><p>No voucher redemptions recorded yet.</p></div>
                ) : (
                  <div className="table-scroll">
                    <table className="data-table un-table">
                      <thead><tr><th>Voucher</th><th>User</th><th>Device</th><th>Phone</th><th>MAC</th><th>Package</th><th>Price</th><th>Redeemed</th></tr></thead>
                      <tbody>
                        {data.voucherUsage.map((vu) => (
                          <tr key={vu.voucher_code + ':' + vu.redeemed_at}>
                            <td><span className="code-cell">{vu.voucher_code}</span></td>
                            <td>{vu.holder_name || vu.redeemed_by || vu.alias || '—'}
                              {vu.holder_name && vu.alias && <span className="muted" style={{ display: 'block', fontSize: 11 }}>{vu.alias}</span>}
                            </td>
                            <td>{vu.user_agent ? <span className="device-cell"><FiSmartphone size={12} /> {deviceShort(vu.user_agent)}</span> : '—'}</td>
                            <td>{vu.phone || '—'}</td>
                            <td className="vd-mono" style={{ fontSize: 11 }}>{vu.mac_address || '—'}</td>
                            <td>{vu.package_tier || '—'}</td>
                            <td className="un-money">{vu.price_amount ? fmtMoney(parseFloat(vu.price_amount)) : '—'}</td>
                            <td className="muted">{fmtAgo(vu.redeemed_at)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            </>
          )}

          {/* ══════ ACCESS LOG ══════ */}
          {tab === 'access' && (
            <>
              <div className="hud-grid">
                <div className="hud-card hud-card--cyan"><div className="hud-label">Connections Today</div><div className="hud-value">{v?.connectionsToday ?? 0}</div></div>
                <div className="hud-card"><div className="hud-label">Auth Success</div><div className="hud-value">{authSuccessPct != null ? `${authSuccessPct}%` : '—'}</div><div className="hud-meta">{v ? `${v.authAccepts ?? 0} accept · ${v.authRejects ?? 0} reject (RADIUS)` : '—'}</div></div>
                <div className="hud-card"><div className="hud-label">Signups Today</div><div className="hud-value">{v?.signupsToday ?? 0}</div></div>
                <div className="hud-card"><div className="hud-label">Log Entries</div><div className="hud-value">{data.connectionLog.length}</div></div>
              </div>

              <div className="un-panel">
                <SectionTitle title="Connections &amp; Authentication" sub="Portal signups + live RADIUS accept/reject decisions" />
                {data.connectionLog.length === 0 ? (
                  <div className="table-empty"><p>No connection activity yet.</p></div>
                ) : (
                  <div className="table-scroll">
                    <table className="data-table un-table">
                      <thead><tr><th>Event</th><th>MAC</th><th>IP</th><th>Voucher</th><th>Detail</th><th>When</th></tr></thead>
                      <tbody>
                        {data.connectionLog.map((l) => (
                          <tr key={l.id}>
                            <td><span className="badge badge--yes">{l.event}</span></td>
                            <td className="vd-mono" style={{ fontSize: 11 }}>{l.mac_address || '—'}</td>
                            <td style={{ fontSize: 12 }}>{l.ip_address || '—'}</td>
                            <td>{l.voucher_code ? <span className="code-cell">{l.voucher_code}</span> : '—'}</td>
                            <td className="muted" style={{ fontSize: 11 }}>{l.detail || '—'}</td>
                            <td className="muted">{fmtAgo(l.created_at)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            </>
          )}
        </>
      )}
    </div>
  );
}
