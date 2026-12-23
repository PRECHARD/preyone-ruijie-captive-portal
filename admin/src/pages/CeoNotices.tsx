import { useCallback, useEffect, useMemo, useState } from 'react';
import { api } from '../api/client';
import { showToast } from '../utils/toast';
import Spinner from '../components/Spinner';
import Badge from '../components/Badge';
import Modal from '../components/Modal';

/**
 * CEO ledger match-up.
 *
 * `sales` is the single revenue ledger; this page is the audit view that
 * proves every qualifying ledger row has a matching CEO email. It also hosts
 * the depletion notices, the live template preview and the delivery settings.
 */

type Tab = 'matchup' | 'depletion' | 'template' | 'settings';

interface Overview {
  total_count: number;
  total_amount: number;
  qualifying_count: number;
  qualifying_amount: number;
  below_count: number;
  below_amount: number;
  covered_count: number;
  covered_amount: number;
  sent_count: number;
  sent_amount: number;
  pending_count: number;
  failed_count: number;
  missing_count: number;
  missing_amount: number;
  prelaunch_count: number;
  depletion_sent: number;
  depletion_pending: number;
  depletion_failed: number;
  threshold: number;
  start_at: string | null;
  smtp_configured: boolean;
}

interface LedgerRow {
  id: string;
  voucher_code: string;
  amount: number;
  currency: string;
  sale_type: string;
  payment_method: string | null;
  payment_reference: string | null;
  sold_at: string;
  sold_by_name: string | null;
  package_tier: string | null;
  holder_name: string | null;
  holder_phone: string | null;
  online: boolean;
  required: boolean;
  pre_launch: boolean;
  notice_id: string | null;
  notice_status: string | null;
  notice_subject: string | null;
  notice_sent_at: string | null;
  batch_count: number;
}

interface LedgerResponse {
  rows: LedgerRow[];
  total: number;
  page: number;
  pageSize: number;
  threshold: number;
  startAt: string | null;
}

interface DepletionRow {
  id: string;
  voucher_code: string;
  status: string;
  subject: string;
  recipient: string | null;
  error: string | null;
  sent_at: string | null;
  created_at: string;
  tier_slot: number;
  pct: number;
  used_mb: number;
  total_mb: number;
}

interface DepletionResponse {
  rows: DepletionRow[];
  total: number;
  page: number;
  pageSize: number;
}

interface SettingsView {
  saleAlerts: boolean;
  depletionAlerts: boolean;
  threshold: number;
  explicitRecipients: string[];
  recipients: string[];
  source: string;
  startAt: string | null;
  smtpConfigured: boolean;
}

interface Preview {
  subject: string;
  html: string;
  kind: string;
}

const money = (value: number, currency = 'USD') =>
  `${currency === 'USD' ? '$' : `${currency} `}${Number(value || 0).toFixed(2)}`;

const when = (value: string | null | undefined) =>
  value ? new Date(value).toLocaleString('en-GB', { hourCycle: 'h23', dateStyle: 'medium', timeStyle: 'short' }) : '—';

function startOfMonth(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-01`;
}

function today(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
}

function rangeQuery(from: string, to: string): string {
  const start = from ? `${from}T00:00:00` : '';
  const end = to ? `${to}T23:59:59.999` : '';
  const params = new URLSearchParams();
  if (start) params.set('from', start);
  if (end) params.set('to', end);
  return params.toString();
}

function deliveryBadge(row: LedgerRow) {
  if (row.pre_launch) return <Badge variant="default">Pre-launch</Badge>;
  if (!row.required) return <Badge variant="default">Not required</Badge>;
  if (row.notice_status === 'sent') return <Badge variant="approved">Sent</Badge>;
  if (row.notice_status === 'pending' || row.notice_status === 'sending') {
    return <Badge variant="pending">Pending</Badge>;
  }
  if (row.notice_status === 'failed') return <Badge variant="rejected">Failed</Badge>;
  return <Badge variant="warning">Missing</Badge>;
}

function depletionBadge(status: string) {
  if (status === 'sent') return <Badge variant="approved">Sent</Badge>;
  if (status === 'pending' || status === 'sending') return <Badge variant="pending">Pending</Badge>;
  if (status === 'failed') return <Badge variant="rejected">Failed</Badge>;
  return <Badge variant="default">{status}</Badge>;
}

const inputStyle = {
  width: '100%',
  padding: '9px 11px',
  borderRadius: 8,
  border: '1px solid var(--border)',
  background: 'rgba(5, 9, 18, 0.6)',
  color: 'var(--text)',
  fontSize: 13,
} as const;

export default function CeoNotices() {
  const [tab, setTab] = useState<Tab>('matchup');
  const [from, setFrom] = useState(startOfMonth);
  const [to, setTo] = useState(today);

  const [overview, setOverview] = useState<Overview | null>(null);
  const [ledger, setLedger] = useState<LedgerResponse | null>(null);
  const [ledgerLoading, setLedgerLoading] = useState(true);
  const [status, setStatus] = useState('all');
  const [query, setQuery] = useState('');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);

  const [depletions, setDepletions] = useState<DepletionResponse | null>(null);
  const [depletionStatus, setDepletionStatus] = useState('all');
  const [depletionLoading, setDepletionLoading] = useState(false);

  const [settings, setSettings] = useState<SettingsView | null>(null);
  const [draftRecipients, setDraftRecipients] = useState('');
  const [draftThreshold, setDraftThreshold] = useState('4.99');
  const [draftSaleAlerts, setDraftSaleAlerts] = useState(true);
  const [draftDepletionAlerts, setDraftDepletionAlerts] = useState(true);
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState<'sale' | 'depletion' | null>(null);

  const [saleSample, setSaleSample] = useState<Preview | null>(null);
  const [depletionSample, setDepletionSample] = useState<Preview | null>(null);
  const [sampleKind, setSampleKind] = useState<'sale' | 'depletion'>('sale');
  const [preview, setPreview] = useState<Preview | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);

  const range = useMemo(() => rangeQuery(from, to), [from, to]);

  const loadOverview = useCallback(async () => {
    try {
      setOverview(await api.get<Overview>(`/ceo-notices/overview?${range}`));
    } catch {
      /* the ledger load shows the error state */
    }
  }, [range]);

  const loadLedger = useCallback(async () => {
    setLedgerLoading(true);
    try {
      const params = new URLSearchParams(range);
      if (status !== 'all') params.set('status', status);
      if (search.trim()) params.set('q', search.trim());
      params.set('page', String(page));
      params.set('pageSize', '25');
      setLedger(await api.get<LedgerResponse>(`/ceo-notices/ledger?${params.toString()}`));
    } catch (err: any) {
      showToast({ title: 'Match-up unavailable', message: err?.message || 'Could not load the ledger.', type: 'error' });
    } finally {
      setLedgerLoading(false);
    }
  }, [range, status, search, page]);

  const loadDepletions = useCallback(async () => {
    setDepletionLoading(true);
    try {
      const params = new URLSearchParams({ status: depletionStatus, page: '1', pageSize: '50' });
      setDepletions(await api.get<DepletionResponse>(`/ceo-notices/depletions?${params.toString()}`));
    } catch (err: any) {
      showToast({ title: 'Depletion feed unavailable', message: err?.message || 'Could not load alerts.', type: 'error' });
    } finally {
      setDepletionLoading(false);
    }
  }, [depletionStatus]);

  const loadSettings = useCallback(async () => {
    try {
      const data = await api.get<SettingsView>('/ceo-notices/settings');
      setSettings(data);
      setDraftRecipients(data.explicitRecipients.join(', '));
      setDraftThreshold(String(data.threshold));
      setDraftSaleAlerts(data.saleAlerts);
      setDraftDepletionAlerts(data.depletionAlerts);
    } catch (err: any) {
      showToast({ title: 'Settings unavailable', message: err?.message || 'Could not load settings.', type: 'error' });
    }
  }, []);

  const loadSamples = useCallback(async () => {
    try {
      const [sale, depletion] = await Promise.all([
        api.get<Preview>('/ceo-notices/sample?kind=sale'),
        api.get<Preview>('/ceo-notices/sample?kind=depletion'),
      ]);
      setSaleSample(sale);
      setDepletionSample(depletion);
    } catch (err: any) {
      showToast({ title: 'Template preview failed', message: err?.message || 'Could not render the email.', type: 'error' });
    }
  }, []);

  useEffect(() => { void loadOverview(); }, [loadOverview]);
  useEffect(() => { void loadLedger(); }, [loadLedger]);
  useEffect(() => { void loadSettings(); }, [loadSettings]);
  useEffect(() => {
    if (tab === 'template' && (!saleSample || !depletionSample)) void loadSamples();
  }, [tab, saleSample, depletionSample, loadSamples]);
  useEffect(() => {
    if (tab === 'depletion') void loadDepletions();
  }, [tab, loadDepletions]);

  const applySearch = () => {
    setPage(1);
    setSearch(query);
  };

  const openPreview = async (id: string) => {
    setPreviewLoading(true);
    setPreview(null);
    try {
      setPreview(await api.get<Preview>(`/ceo-notices/${id}/preview`));
    } catch (err: any) {
      showToast({ title: 'Preview failed', message: err?.message || 'Could not load the notice.', type: 'error' });
    } finally {
      setPreviewLoading(false);
    }
  };

  const resend = async (id: string) => {
    setBusyId(id);
    try {
      await api.post(`/ceo-notices/${id}/resend`);
      showToast({ title: 'Email sent', message: 'The CEO notice was accepted by the mail relay.', type: 'success' });
      await Promise.all([loadLedger(), loadOverview(), tab === 'depletion' ? loadDepletions() : Promise.resolve()]);
    } catch (err: any) {
      showToast({ title: 'Resend failed', message: err?.message || 'Check SMTP settings.', type: 'error' });
    } finally {
      setBusyId(null);
    }
  };

  const queueMissing = async (row: LedgerRow) => {
    setBusyId(row.id);
    try {
      const result = await api.post<{ queued: boolean; reason?: string }>('/ceo-notices/queue-missing', { sale_id: row.id });
      if (result.queued) {
        showToast({ title: 'Notice queued', message: 'The match-up view will update when the email is sent.', type: 'success' });
      } else {
        showToast({ title: 'Nothing queued', message: result.reason || 'This row already has a notice.', type: 'info' });
      }
      await Promise.all([loadLedger(), loadOverview()]);
    } catch (err: any) {
      showToast({ title: 'Could not queue', message: err?.message || 'Try again.', type: 'error' });
    } finally {
      setBusyId(null);
    }
  };

  const save = async () => {
    setSaving(true);
    try {
      const saved = await api.put<SettingsView>('/ceo-notices/settings', {
        recipients: draftRecipients,
        threshold: draftThreshold,
        saleAlerts: draftSaleAlerts,
        depletionAlerts: draftDepletionAlerts,
      });
      setSettings(saved);
      setDraftRecipients(saved.explicitRecipients.join(', '));
      setDraftThreshold(String(saved.threshold));
      showToast({ title: 'CEO notices saved', message: 'New sales use these settings immediately.', type: 'success' });
      await Promise.all([loadOverview(), loadLedger()]);
    } catch (err: any) {
      showToast({ title: 'Save failed', message: err?.message || 'Try again.', type: 'error' });
    } finally {
      setSaving(false);
    }
  };

  const sendTest = async (kind: 'sale' | 'depletion') => {
    setTesting(kind);
    try {
      const result = await api.post<{ recipients: string[] }>('/ceo-notices/test', { kind });
      showToast({ title: 'Test sent', message: `Delivered to ${result.recipients.join(', ')}.`, type: 'success' });
    } catch (err: any) {
      showToast({ title: 'Test failed', message: err?.message || 'Check SMTP and the recipient list.', type: 'error' });
    } finally {
      setTesting(null);
    }
  };

  const coverage = overview && overview.qualifying_count > 0
    ? Math.round((overview.covered_count / overview.qualifying_count) * 100)
    : 100;

  const totalPages = ledger ? Math.max(1, Math.ceil(ledger.total / ledger.pageSize)) : 1;
  const sample = sampleKind === 'sale' ? saleSample : depletionSample;

  return (
    <div className="page">
      <div className="page-header">
        <div>
          <h2 className="page-title">CEO Ledger Notices</h2>
          <p className="page-desc">
            Every qualifying sale and every voucher about to run out is matched to the email the CEO received.
          </p>
        </div>
        <div className="page-header-extra" style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <input
            type="date"
            aria-label="From date"
            value={from}
            onChange={(e) => { setFrom(e.target.value); setPage(1); }}
            style={{ ...inputStyle, width: 'auto' }}
          />
          <input
            type="date"
            aria-label="To date"
            value={to}
            onChange={(e) => { setTo(e.target.value); setPage(1); }}
            style={{ ...inputStyle, width: 'auto' }}
          />
          <button className="btn-sm" onClick={() => { void loadOverview(); void loadLedger(); }}>Refresh</button>
        </div>
      </div>

      <div className="glass-tabs" style={{ marginBottom: 16 }} role="tablist" aria-label="CEO notice sections">
        <button type="button" role="tab" aria-selected={tab === 'matchup'} className={'glass-tab' + (tab === 'matchup' ? ' active' : '')} onClick={() => setTab('matchup')}>Match-Up</button>
        <button type="button" role="tab" aria-selected={tab === 'depletion'} className={'glass-tab' + (tab === 'depletion' ? ' active' : '')} onClick={() => setTab('depletion')}>Depletion</button>
        <button type="button" role="tab" aria-selected={tab === 'template'} className={'glass-tab' + (tab === 'template' ? ' active' : '')} onClick={() => setTab('template')}>Template</button>
        <button type="button" role="tab" aria-selected={tab === 'settings'} className={'glass-tab' + (tab === 'settings' ? ' active' : '')} onClick={() => setTab('settings')}>Settings</button>
      </div>

      {tab === 'matchup' && (
        <>
          {!overview ? (
            <Spinner />
          ) : (
            <>
              <div className="glass-stats">
                <div className="glass-stat glass-stat--green">
                  <span className="glass-stat__label">Qualifying Sales</span>
                  <span className="glass-stat__value glass-stat__value--green">{overview.qualifying_count}</span>
                  <span className="glass-stat__meta">{money(overview.qualifying_amount)} · online any amount + ≥ {money(overview.threshold)}</span>
                </div>
                <div className="glass-stat">
                  <span className="glass-stat__label">Emails Sent</span>
                  <span className="glass-stat__value glass-stat__value--cyan">{overview.sent_count}</span>
                  <span className="glass-stat__meta">{money(overview.sent_amount)} covered</span>
                </div>
                <div className="glass-stat glass-stat--violet">
                  <span className="glass-stat__label">Coverage</span>
                  <span className="glass-stat__value" style={{ color: coverage >= 100 ? 'var(--green)' : 'var(--orange)' }}>{coverage}%</span>
                  <span className="glass-stat__meta">{overview.covered_count} of {overview.qualifying_count} linked</span>
                </div>
                <div className="glass-stat">
                  <span className="glass-stat__label">Needs Attention</span>
                  <span className="glass-stat__value" style={{ color: overview.failed_count + overview.missing_count > 0 ? 'var(--red)' : 'var(--green)' }}>
                    {overview.failed_count + overview.missing_count}
                  </span>
                  <span className="glass-stat__meta">{overview.failed_count} failed · {overview.missing_count} missing · {overview.pending_count} pending</span>
                </div>
              </div>

              <div className="glass-stats" style={{ marginTop: 12 }}>
                <div className="glass-stat">
                  <span className="glass-stat__label">Ledger Total</span>
                  <span className="glass-stat__value">{money(overview.total_amount)}</span>
                  <span className="glass-stat__meta">{overview.total_count} sale(s) in range</span>
                </div>
                <div className="glass-stat">
                  <span className="glass-stat__label">Not Emailed</span>
                  <span className="glass-stat__value">{overview.below_count}</span>
                  <span className="glass-stat__meta">{money(overview.below_amount)} cash below threshold</span>
                </div>
                <div className="glass-stat">
                  <span className="glass-stat__label">Pre-launch</span>
                  <span className="glass-stat__value">{overview.prelaunch_count}</span>
                  <span className="glass-stat__meta">Before {when(overview.start_at)}</span>
                </div>
                <div className="glass-stat">
                  <span className="glass-stat__label">Depletion Alerts</span>
                  <span className="glass-stat__value glass-stat__value--cyan">{overview.depletion_sent}</span>
                  <span className="glass-stat__meta">{overview.depletion_pending} pending · {overview.depletion_failed} failed</span>
                </div>
              </div>

              {!overview.smtp_configured && (
                <div className="card" style={{ marginTop: 14, padding: 14, borderColor: 'rgba(255,145,0,0.45)' }}>
                  <strong style={{ color: 'var(--orange)' }}>SMTP is not configured.</strong>{' '}
                  <span className="muted">Notices will queue and retry, but nothing can be delivered until SMTP_HOST / SMTP_USER / SMTP_PASS are set.</span>
                </div>
              )}
            </>
          )}

          <div className="card" style={{ marginTop: 20 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, flexWrap: 'wrap', padding: '12px 16px', borderBottom: '1px solid var(--border)' }}>
              <div style={{ fontWeight: 600, fontSize: 13 }}>Sales ledger → CEO email match-up</div>
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
                <input
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  onKeyDown={(e) => { if (e.key === 'Enter') applySearch(); }}
                  placeholder="Voucher, reference, buyer, seller…"
                  style={{ ...inputStyle, minWidth: 230, width: 'auto' }}
                />
                <button className="btn-sm" onClick={applySearch}>Search</button>
                <select
                  value={status}
                  onChange={(e) => { setStatus(e.target.value); setPage(1); }}
                  style={{ ...inputStyle, width: 'auto' }}
                  aria-label="Email delivery status"
                >
                  <option value="all">All deliveries</option>
                  <option value="sent">Sent</option>
                  <option value="pending">Pending</option>
                  <option value="failed">Failed</option>
                  <option value="missing">Missing</option>
                  <option value="below">Cash below threshold</option>
                </select>
              </div>
            </div>

            {ledgerLoading ? (
              <Spinner />
            ) : !ledger || ledger.rows.length === 0 ? (
              <div className="muted" style={{ padding: 24 }}>No ledger rows match this range and filter.</div>
            ) : (
              <div className="card-table" style={{ maxHeight: 620, overflowY: 'auto' }}>
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>Date</th>
                      <th>Source</th>
                      <th>Voucher</th>
                      <th>Package</th>
                      <th>Amount</th>
                      <th>Buyer</th>
                      <th>Method</th>
                      <th>CEO Email</th>
                      <th />
                    </tr>
                  </thead>
                  <tbody>
                    {ledger.rows.map((row) => (
                      <tr key={row.id}>
                        <td>{when(row.sold_at)}</td>
                        <td>
                          <Badge variant={row.online ? 'info' : row.sale_type === 'renewal' ? 'pending' : 'default'}>
                            {row.batch_count > 1 ? `Batch · ${row.batch_count}` : row.sale_type === 'renewal' ? 'Renewal' : row.online ? 'Online' : 'Staff'}
                          </Badge>
                        </td>
                        <td><span className="code-cell">{row.voucher_code || '—'}</span></td>
                        <td>{row.package_tier || '—'}</td>
                        <td>
                          <span className="money money--sm">{money(row.amount, row.currency)}</span>
                          {row.payment_reference && <div className="muted" style={{ fontSize: 11 }}>{row.payment_reference}</div>}
                        </td>
                        <td>
                          <div>{row.holder_name || '—'}</div>
                          {row.holder_phone && <div className="muted">{row.holder_phone}</div>}
                        </td>
                        <td>{row.payment_method || '—'}</td>
                        <td>{deliveryBadge(row)}</td>
                        <td>
                          <div style={{ display: 'flex', gap: 6, justifyContent: 'flex-end' }}>
                            {row.notice_id && (
                              <button className="btn-sm" onClick={() => { void openPreview(row.notice_id!); }}>Preview</button>
                            )}
                            {row.notice_status === 'failed' && row.notice_id && (
                              <button className="btn-sm" disabled={busyId === row.notice_id} onClick={() => { void resend(row.notice_id!); }}>
                                {busyId === row.notice_id ? 'Sending…' : 'Resend'}
                              </button>
                            )}
                            {row.required && !row.pre_launch && !row.notice_id && (
                              <button className="btn-sm" disabled={busyId === row.id} onClick={() => { void queueMissing(row); }}>
                                {busyId === row.id ? 'Queueing…' : 'Queue email'}
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '10px 16px', borderTop: '1px solid var(--border)' }}>
              <span className="muted" style={{ fontSize: 12 }}>
                {ledger ? `${ledger.total} row(s) · page ${ledger.page} of ${totalPages}` : '—'}
              </span>
              <div style={{ display: 'flex', gap: 8 }}>
                <button className="btn-sm" disabled={page <= 1} onClick={() => setPage((p) => Math.max(1, p - 1))}>Previous</button>
                <button className="btn-sm" disabled={page >= totalPages} onClick={() => setPage((p) => p + 1)}>Next</button>
              </div>
            </div>
          </div>
        </>
      )}

      {tab === 'depletion' && (
        <div className="card">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, flexWrap: 'wrap', padding: '12px 16px', borderBottom: '1px solid var(--border)' }}>
            <div>
              <div style={{ fontWeight: 600, fontSize: 13 }}>“About to be depleted” alerts</div>
              <div className="muted" style={{ fontSize: 12 }}>One email per 80% / 95% crossing on vouchers that have a recorded sale.</div>
            </div>
            <div style={{ display: 'flex', gap: 8 }}>
              <select value={depletionStatus} onChange={(e) => setDepletionStatus(e.target.value)} style={{ ...inputStyle, width: 'auto' }} aria-label="Depletion status">
                <option value="all">All</option>
                <option value="sent">Sent</option>
                <option value="pending">Pending</option>
                <option value="failed">Failed</option>
              </select>
              <button className="btn-sm" onClick={() => { void loadDepletions(); }}>Refresh</button>
            </div>
          </div>
          {depletionLoading ? (
            <Spinner />
          ) : !depletions || depletions.rows.length === 0 ? (
            <div className="muted" style={{ padding: 24 }}>No depletion alerts have been recorded yet.</div>
          ) : (
            <div className="card-table" style={{ maxHeight: 640, overflowY: 'auto' }}>
              <table className="data-table">
                <thead>
                  <tr><th>Created</th><th>Voucher</th><th>Crossing</th><th>Used</th><th>Recipient</th><th>Status</th><th>Sent</th><th /></tr>
                </thead>
                <tbody>
                  {depletions.rows.map((row) => (
                    <tr key={row.id}>
                      <td>{when(row.created_at)}</td>
                      <td><span className="code-cell">{row.voucher_code}</span></td>
                      <td><Badge variant={row.tier_slot >= 95 ? 'rejected' : 'warning'}>{Math.round(row.pct)}% · {row.tier_slot >= 95 ? 'Critical' : 'Warning'}</Badge></td>
                      <td>{row.total_mb > 0 ? `${(row.used_mb / 1024).toFixed(2)} of ${(row.total_mb / 1024).toFixed(2)} GB` : '—'}</td>
                      <td>{row.recipient || '—'}</td>
                      <td>{depletionBadge(row.status)}</td>
                      <td>{when(row.sent_at)}</td>
                      <td>
                        <div style={{ display: 'flex', gap: 6, justifyContent: 'flex-end' }}>
                          <button className="btn-sm" onClick={() => { void openPreview(row.id); }}>Preview</button>
                          {row.status === 'failed' && (
                            <button className="btn-sm" disabled={busyId === row.id} onClick={() => { void resend(row.id); }}>
                              {busyId === row.id ? 'Sending…' : 'Resend'}
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {tab === 'template' && (
        <div className="card" style={{ padding: 18 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, flexWrap: 'wrap', marginBottom: 12 }}>
            <div>
              <div style={{ fontWeight: 600, fontSize: 13 }}>Preyone UltraNet WiFi email template</div>
              <div className="muted" style={{ fontSize: 12 }}>This is the exact HTML the CEO receives. Subject: “{sample?.subject || 'loading…'}”</div>
            </div>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              <button className={'btn-sm' + (sampleKind === 'sale' ? ' active' : '')} onClick={() => setSampleKind('sale')}>Sale notice</button>
              <button className={'btn-sm' + (sampleKind === 'depletion' ? ' active' : '')} onClick={() => setSampleKind('depletion')}>Depletion notice</button>
              <button className="btn-sm" disabled={testing !== null} onClick={() => { void sendTest(sampleKind); }}>
                {testing === sampleKind ? 'Sending…' : 'Send test to me'}
              </button>
            </div>
          </div>
          {!sample ? (
            <Spinner />
          ) : (
            <>
              <div className="muted" style={{ fontSize: 12, marginBottom: 8 }}>{sample.subject}</div>
              <iframe
                title="CEO notice preview"
                srcDoc={sample.html}
                sandbox=""
                style={{ width: '100%', height: 760, border: '1px solid var(--border)', borderRadius: 12, background: '#050912' }}
              />
            </>
          )}
        </div>
      )}

      {tab === 'settings' && (
        <div style={{ display: 'grid', gap: 16 }}>
          <div className="card" style={{ padding: 20 }}>
            <div className="section-header" style={{ border: 'none', padding: 0, marginBottom: 8 }}>Recipients</div>
            <p className="muted" style={{ marginTop: 0, fontSize: 12 }}>
              Leave blank to use the approved CEO admin account automatically. A comma-separated list overrides it.
            </p>
            <input
              value={draftRecipients}
              onChange={(e) => setDraftRecipients(e.target.value)}
              placeholder="ceo@preyone.com, finance@preyone.com"
              style={inputStyle}
            />
            {settings && (
              <div className="muted" style={{ fontSize: 12, marginTop: 8 }}>
                Currently delivering to <strong style={{ color: 'var(--text)' }}>{settings.recipients.join(', ') || 'nobody'}</strong>
                {' '}({settings.source === 'setting' ? 'saved list' : settings.source === 'ceo-account' ? 'CEO account' : settings.source === 'env' ? 'environment' : 'fallback'}).
              </div>
            )}
          </div>

          <div className="card" style={{ padding: 20 }}>
            <div className="section-header" style={{ border: 'none', padding: 0, marginBottom: 8 }}>Alert rules</div>
            <div style={{ display: 'grid', gap: 14, gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))' }}>
              <label style={{ display: 'flex', gap: 10, alignItems: 'center', fontSize: 13 }}>
                <input type="checkbox" checked={draftSaleAlerts} onChange={(e) => setDraftSaleAlerts(e.target.checked)} />
                Email every sale — online any amount, cash ≥ threshold
              </label>
              <label style={{ display: 'flex', gap: 10, alignItems: 'center', fontSize: 13 }}>
                <input type="checkbox" checked={draftDepletionAlerts} onChange={(e) => setDraftDepletionAlerts(e.target.checked)} />
                Email 80% / 95% depletion alerts
              </label>
              <label style={{ fontSize: 13 }}>
                Minimum cash/staff sale amount (USD)
                <input
                  type="number"
                  min="0"
                  step="0.01"
                  value={draftThreshold}
                  onChange={(e) => setDraftThreshold(e.target.value)}
                  style={{ ...inputStyle, marginTop: 6 }}
                />
                <span className="muted" style={{ fontSize: 11 }}>Online payments are always emailed. Default 4.99 includes the Weekly Standard package.</span>
              </label>
            </div>
          </div>

          <div className="card" style={{ padding: 20, display: 'flex', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap', alignItems: 'center' }}>
            <div className="muted" style={{ fontSize: 12 }}>
              {settings?.smtpConfigured ? 'SMTP relay is configured.' : 'SMTP relay is NOT configured — sends will retry until it is.'}
              <br />Feature start: {when(settings?.startAt)} · older sales stay pre-launch.
            </div>
            <button className="btn-glass btn-glass--gold" disabled={saving} onClick={() => { void save(); }}>
              {saving ? 'Saving…' : 'Save settings'}
            </button>
          </div>

          <div className="card" style={{ padding: 20, display: 'flex', gap: 10, flexWrap: 'wrap' }}>
            <button className="btn-sm" disabled={testing !== null} onClick={() => { void sendTest('sale'); }}>
              {testing === 'sale' ? 'Sending…' : 'Send sale test'}
            </button>
            <button className="btn-sm" disabled={testing !== null} onClick={() => { void sendTest('depletion'); }}>
              {testing === 'depletion' ? 'Sending…' : 'Send depletion test'}
            </button>
          </div>
        </div>
      )}

      <Modal open={previewLoading || !!preview} onClose={() => { setPreview(null); setPreviewLoading(false); }} title="CEO email preview" wide>
        {previewLoading || !preview ? (
          <Spinner />
        ) : (
          <>
            <div className="muted" style={{ fontSize: 12, marginBottom: 8 }}>{preview.subject}</div>
            <iframe
              title="CEO notice"
              srcDoc={preview.html}
              sandbox=""
              style={{ width: '100%', height: 640, border: '1px solid var(--border)', borderRadius: 10, background: '#050912' }}
            />
          </>
        )}
      </Modal>
    </div>
  );
}
