import { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { api } from '../../api/client';
import Spinner from '../Spinner';
import EmptyState from '../EmptyState';
import type { ConsumptionStatus, VoucherConsumptionResponse, VoucherConsumptionRow } from '../../types/wifi';
import ConsumptionDetailModal from './ConsumptionDetailModal';
import { fmtMB, fmtPct, summarizeConsumptionTelemetry } from './consumptionTelemetry';
import {
  FiActivity, FiAlertCircle, FiAlertTriangle, FiCheckCircle, FiClock,
  FiCreditCard, FiDollarSign, FiXCircle, FiZap,
} from 'react-icons/fi';
import './voucherConsumption.css';

const POLL_MS = 30_000;

const STATUS_LABEL: Record<ConsumptionStatus, string> = {
  idle: 'IDLE',
  ok: 'OK',
  low: 'LOW 80%',
  critical: 'CRIT 95%',
  exhausted: 'DRAINED',
  unlimited: 'UNLIMITED',
  disabled: 'DISABLED',
  expired: 'EXPIRED',
};

/** Same badge vocabulary as the Vouchers list, plus crit/unlimited tones. */
const STATUS_BADGE: Record<ConsumptionStatus, string> = {
  idle: 'badge badge--idle',
  ok: 'badge badge--yes',
  low: 'badge badge--warn',
  critical: 'badge badge--crit',
  exhausted: 'badge badge--no',
  unlimited: 'badge badge--unl',
  disabled: 'badge badge--muted',
  expired: 'badge badge--expired',
};

type FilterKey = 'all' | 'low' | 'critical' | 'exhausted' | 'unlimited' | 'expired' | 'ok';

const FILTERS: { key: FilterKey; label: string }[] = [
  { key: 'all', label: 'All' },
  { key: 'ok', label: 'OK' },
  { key: 'low', label: 'Low 80%+' },
  { key: 'critical', label: 'Critical 95%+' },
  { key: 'exhausted', label: 'Drained' },
  { key: 'unlimited', label: 'Unlimited' },
  { key: 'expired', label: 'Expired' },
];

function fmtWhen(at: string | Date | null): string {
  if (!at) return '—';
  const d = new Date(at);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString(undefined, { hourCycle: 'h23', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
}

function isUnlimited(row: VoucherConsumptionRow): boolean {
  // Only call a bundle unlimited when Ruijie actually reported the quota.
  // Degraded rows have totalMB=null because usage is unknown, not uncapped.
  if (row.usageKnown === false) return false;
  return row.totalMB == null || row.totalMB <= 0;
}

/** Used / Bundle cell — unlimited bundles always read "used / Unlimited". */
function usedCell(row: VoucherConsumptionRow) {
  if (row.usageKnown === false) {
    return <span className="un-consume__muted" title="Live usage unavailable">—</span>;
  }
  if (isUnlimited(row)) {
    return (
      <span className="un-consume__used">
        {fmtMB(row.usedMB)} <span className="un-consume__unl">/ Unlimited</span>
      </span>
    );
  }
  return (
    <span className="un-consume__used">
      {fmtMB(row.usedMB)} <span className="un-consume__muted">/ {fmtMB(row.totalMB)}</span>
    </span>
  );
}

function fillClass(row: VoucherConsumptionRow): string {
  return `un-consume__fill un-consume__fill--${row.status}`;
}

/** 'low' = low OR critical OR exhausted (everything ≥ 80%). */
function matchesFilter(row: VoucherConsumptionRow, filter: FilterKey): boolean {
  if (filter === 'all') return true;
  if (filter === 'low') return row.status === 'low' || row.status === 'critical' || row.status === 'exhausted';
  if (filter === 'critical') return row.status === 'critical' || row.status === 'exhausted';
  if (filter === 'ok') return row.status === 'ok' || row.status === 'idle';
  return row.status === filter;
}

/**
 * Five-tier hierarchy the Consumption tab renders, in order:
 *
 *   1. `critical` / `low` — 80%+ and 95%+ quota usage. Needs an upsell today.
 *   2. `exhausted`       — quota-bound bundle fully consumed (100%).
 *   3. `ok`              — healthy capped vouchers.
 *   4. `unlimited`       — uncapped bundles; online sessions first.
 *   5. `idle` / `disabled` / `expired` — inactive dead stock, always last.
 *
 * Mirrors `consumptionTier` in `src/routes/voucherAnalytics.ts` so the client
 * can never re-order what the API already sorted.
 */
export function consumptionTier(status: ConsumptionStatus): number {
  switch (status) {
    case 'critical':
    case 'low':
      return 0;
    case 'exhausted':
      return 1;
    case 'ok':
      return 2;
    case 'unlimited':
      return 3;
    case 'idle':
    case 'disabled':
    case 'expired':
    default:
      return 4;
  }
}

/** Dead-stock sub-rank inside tier 4: idle → disabled → expired. */
function deadRank(status: ConsumptionStatus): number {
  if (status === 'idle') return 0;
  if (status === 'disabled') return 1;
  if (status === 'expired') return 2;
  return 0;
}

function pctOf(row: VoucherConsumptionRow): number {
  const pct = Number(row.pct);
  return Number.isFinite(pct) ? pct : -1;
}

/**
 * Five-tier, urgency-first ordering (pure, unit-tested).
 *
 * Tier order is fixed: critical/low → drained → OK → unlimited (online first,
 * i.e. directly below OK) → idle/expired. Inside a tier, vouchers with a live
 * client come first, then higher pct, then PIN ascending for a stable order.
 */
export function compareConsumptionRows(a: VoucherConsumptionRow, b: VoucherConsumptionRow): number {
  const byTier = consumptionTier(a.status) - consumptionTier(b.status);
  if (byTier !== 0) return byTier;

  // Only matters inside the dead tier, where it keeps disabled/expired codes
  // below untouched idle ones even when their stored pct is high.
  const byDead = deadRank(a.status) - deadRank(b.status);
  if (byDead !== 0) return byDead;

  const aOnline = a.onlineNow === true ? 1 : 0;
  const bOnline = b.onlineNow === true ? 1 : 0;
  if (aOnline !== bOnline) return bOnline - aOnline;

  const pctDiff = pctOf(b) - pctOf(a);
  if (pctDiff !== 0) return pctDiff;

  // Renewed vouchers surface as recent within the same tier.
  const aRenewed = a.renewedAt ? new Date(a.renewedAt).getTime() : 0;
  const bRenewed = b.renewedAt ? new Date(b.renewedAt).getTime() : 0;
  if (aRenewed !== bRenewed) return bRenewed - aRenewed;

  return String(a.code || '').localeCompare(String(b.code || ''));
}

export default function VoucherConsumptionTab({ focusVoucher = null }: { focusVoucher?: string | null } = {}) {
  const [data, setData] = useState<VoucherConsumptionResponse | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [filter, setFilter] = useState<FilterKey>('all');
  const [query, setQuery] = useState('');
  const [detail, setDetail] = useState<VoucherConsumptionRow | null>(null);
  const handledFocusRef = useRef<string | null>(null);

  const load = useCallback((force = false) => {
    api.get<VoucherConsumptionResponse>(force ? '/voucher-analytics?refresh=1' : '/voucher-analytics')
      .then((res) => {
        setData(res);
        setError('');
      })
      .catch((err: unknown) => {
        setError(err instanceof Error ? err.message : 'Failed to load consumption data.');
      })
      .finally(() => {
        setLoading(false);
      });
  }, []);

  useEffect(() => {
    void load();
    const timer = window.setInterval(() => { void load(); }, POLL_MS);
    const onVisible = () => { if (!document.hidden) void load(); };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [load]);

  const rows = useMemo(() => data?.rows ?? [], [data]);
  const summary = data?.summary;

  // Search runs first (PIN, package or client), status chips narrow the result.
  const searched = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return rows;
    return rows.filter((r) =>
      r.code.toLowerCase().includes(q)
      || (r.packageName || '').toLowerCase().includes(q)
      || (r.holderName || '').toLowerCase().includes(q)
      || (r.holderPhone || '').toLowerCase().includes(q)
    );
  }, [rows, query]);

  // Five-tier hierarchy: critical → drained → OK → unlimited (online first) → idle/expired.
  const visible = useMemo(
    () => searched.filter((r) => matchesFilter(r, filter)).sort(compareConsumptionRows),
    [searched, filter]
  );
  const atRiskValue = useMemo(
    () => rows
      .filter((r) => r.status === 'low' || r.status === 'critical')
      .reduce((sum, r) => sum + (Number(r.priceAmount) || 0), 0),
    [rows]
  );

  // Telemetry for the stats strip: total data consumed across every
  // device/voucher in the roster. Prefers the backend-computed
  // `summary.telemetry` (the same figures the WiFi Dashboard live quota
  // reads, so the two screens always match) and falls back to computing
  // the identical totals from the loaded rows on older responses.
  const telemetry = useMemo(
    () => summary?.telemetry ?? summarizeConsumptionTelemetry(rows),
    [summary, rows]
  );

  const openDetail = (row: VoucherConsumptionRow) => setDetail(row);

  // Deep link (`?voucher=<code>`): prefill the search and open that voucher's
  // detail sheet once the roster row is available. Runs once per code so the
  // 30s poll never reopens a sheet the operator closed.
  useEffect(() => {
    const code = String(focusVoucher || '').trim().toLowerCase();
    if (!code) {
      handledFocusRef.current = null;
      return;
    }
    if (handledFocusRef.current === code) return;
    setQuery(code);
    setFilter('all');
    const match = rows.find((r) => String(r.code || '').trim().toLowerCase() === code);
    if (match) {
      handledFocusRef.current = code;
      setDetail(match);
    }
  }, [focusVoucher, rows]);

  if (loading && !data) return <Spinner />;
  if (error && !data) return <EmptyState title="Could not load" message={error} />;

  return (
    <div className="un-consume">
      <div className="un-consume__head">
        <h2 className="section-head-title" style={{ margin: 0 }}>VOUCHER CONSUMPTION</h2>
        <div className="un-consume__headactions">
          {data && data.live ? (
            <span
              className="live-pill"
              title={data.stale
                ? 'Ruijie is temporarily rate-limiting us, so this is the last good reading. Retrying automatically.'
                : 'Re-reads every 30 seconds; the Ruijie snapshot refreshes at least every 2 minutes so usage and status stay current.'}
            >
              <span className="live-dot" />
              <span className="live-pill__label">{data.stale ? 'Cached' : 'Live'}</span>
              <span className="live-pill__time">
                {data.rosterFetchedAt
                  ? `as of ${new Date(data.rosterFetchedAt).toLocaleTimeString(undefined, { hourCycle: 'h23' })}`
                  : `synced ${new Date(data.generatedAt).toLocaleTimeString(undefined, { hourCycle: 'h23' })}`}
              </span>
            </span>
          ) : (
            <span className="un-consume__pill-off">ROSTER OFFLINE</span>
          )}
          <button
            type="button"
            className="un-consume__refresh"
            onClick={() => { setLoading(true); void load(true); }}
          >
            Refresh
          </button>
        </div>
      </div>
      <p className="un-consume__sub">
        Dual-threshold live view — {data?.thresholds?.warn ?? 80}% reminder /{' '}
        {data?.thresholds?.critical ?? 95}% critical · sweep every 5 min
      </p>

      {data && !data.live && (
        <p className="un-consume__banner">
          Ruijie Cloud keys are missing on this portal — consumption rows and alert history are unavailable.
        </p>
      )}
      {data?.degraded && (
        <p className="un-consume__banner">
          {data.warning
            || 'Ruijie Cloud is temporarily unavailable, so live usage is paused. Showing local vouchers.'}
        </p>
      )}
      {data?.stale && !data.degraded && (
        <p className="un-consume__banner">
          Ruijie Cloud is rate-limiting us, so this is the last successful reading — usage may be a few minutes old.
        </p>
      )}
      {error && <p className="un-consume__banner">{error}</p>}

      {summary && (
        <div className="un-consume__stats" aria-label="Consumption telemetry summary">
          <div className="un-consume__stat un-consume__stat--telemetry">
            <div className="un-consume__telemetry-head">
              <span className="un-consume__stat-icon un-consume__telemetry-icon" aria-hidden="true">
                <FiActivity />
              </span>
              <div className="un-consume__telemetry-title">
                <div className="un-consume__stat-label">Total data used — all devices</div>
                <div className="un-consume__telemetry-num">
                  {telemetry.known ? fmtMB(telemetry.totalUsedMB) : '—'}
                </div>
              </div>
              <div className="un-consume__telemetry-pct">
                <div className="un-consume__telemetry-pct-num">
                  {telemetry.known && telemetry.overallPct != null ? fmtPct(telemetry.overallPct) : '—'}
                </div>
                <div className="un-consume__stat-label">Of capped bundles</div>
              </div>
            </div>
            <div className="un-consume__telemetry-bar" aria-hidden="true">
              <div
                className={
                  'un-consume__telemetry-fill' +
                  (telemetry.overallPct != null && telemetry.overallPct >= (data?.thresholds?.critical ?? 95)
                    ? ' un-consume__telemetry-fill--critical'
                    : telemetry.overallPct != null && telemetry.overallPct >= (data?.thresholds?.warn ?? 80)
                      ? ' un-consume__telemetry-fill--low'
                      : '')
                }
                style={{
                  width: telemetry.known && telemetry.overallPct != null
                    ? `${Math.min(Math.max(telemetry.overallPct, 0), 100)}%`
                    : '0%',
                }}
              />
              <span
                className="un-consume__telemetry-tick"
                style={{ left: `${data?.thresholds?.warn ?? 80}%` }}
              />
              <span
                className="un-consume__telemetry-tick"
                style={{ left: `${data?.thresholds?.critical ?? 95}%` }}
              />
            </div>
            <div className="un-consume__telemetry-meta">
              <span>
                Capped used
                <b>{telemetry.known ? fmtMB(telemetry.cappedUsedMB) : '—'}</b>
              </span>
              <span>
                Unlimited used
                <b>{telemetry.known ? fmtMB(telemetry.unlimitedUsedMB) : '—'}</b>
              </span>
              <span>
                Allocated (capped)
                <b>{telemetry.known && telemetry.cappedAllocatedMB > 0 ? fmtMB(telemetry.cappedAllocatedMB) : '—'}</b>
              </span>
              <span>
                Remaining (capped)
                <b>{telemetry.known && telemetry.remainingMB != null ? fmtMB(telemetry.remainingMB) : '—'}</b>
              </span>
              <span>
                Online now
                <b>{telemetry.known ? `${telemetry.onlineDevices} device${telemetry.onlineDevices === 1 ? '' : 's'}` : '—'}</b>
              </span>
            </div>
            {!telemetry.known && (
              <p className="un-consume__telemetry-note">Live usage unavailable — totals will appear when the roster is back.</p>
            )}
          </div>
          <div className="un-consume__stat un-consume__stat--total">
            <span className="un-consume__stat-icon" aria-hidden="true"><FiCreditCard /></span>
            <div>
              <div className="un-consume__stat-num">{summary.total}</div>
              <div className="un-consume__stat-label">Vouchers</div>
            </div>
          </div>
          <div className="un-consume__stat un-consume__stat--ok">
            <span className="un-consume__stat-icon" aria-hidden="true"><FiCheckCircle /></span>
            <div>
              <div className="un-consume__stat-num">{summary.ok + summary.idle}</div>
              <div className="un-consume__stat-label">Healthy</div>
            </div>
          </div>
          <div className="un-consume__stat un-consume__stat--low">
            <span className="un-consume__stat-icon" aria-hidden="true"><FiAlertTriangle /></span>
            <div>
              <div className="un-consume__stat-num">{summary.low}</div>
              <div className="un-consume__stat-label">Low 80%+</div>
            </div>
          </div>
          <div className="un-consume__stat un-consume__stat--critical">
            <span className="un-consume__stat-icon" aria-hidden="true"><FiAlertCircle /></span>
            <div>
              <div className="un-consume__stat-num">{summary.critical}</div>
              <div className="un-consume__stat-label">Critical 95%+</div>
            </div>
          </div>
          <div className="un-consume__stat un-consume__stat--exhausted">
            <span className="un-consume__stat-icon" aria-hidden="true"><FiXCircle /></span>
            <div>
              <div className="un-consume__stat-num">{summary.exhausted + summary.disabled}</div>
              <div className="un-consume__stat-label">Drained</div>
            </div>
          </div>
          <div className="un-consume__stat un-consume__stat--unlimited">
            <span className="un-consume__stat-icon" aria-hidden="true"><FiZap /></span>
            <div>
              <div className="un-consume__stat-num">{summary.unlimited}</div>
              <div className="un-consume__stat-label">Unlimited</div>
            </div>
          </div>
          <div className="un-consume__stat un-consume__stat--expired">
            <span className="un-consume__stat-icon" aria-hidden="true"><FiClock /></span>
            <div>
              <div className="un-consume__stat-num">{summary.expired}</div>
              <div className="un-consume__stat-label">Expired</div>
            </div>
          </div>
          <div className="un-consume__stat un-consume__stat--risk">
            <span className="un-consume__stat-icon" aria-hidden="true"><FiDollarSign /></span>
            <div>
              <div className="un-consume__stat-num">${atRiskValue.toFixed(2)}</div>
              <div className="un-consume__stat-label">At-risk value</div>
            </div>
          </div>
        </div>
      )}

      <div className="un-consume__toolbar">
        <div className="un-consume__searchwrap">
          <span className="un-consume__searchicon" aria-hidden="true">⌕</span>
          <input
            type="search"
            className="un-consume__search"
            placeholder="Search PIN, package or client…"
            aria-label="Search voucher PIN or package"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            autoComplete="off"
            spellCheck={false}
          />
        </div>
        <span className="un-consume__count">
          Showing {visible.length} of {rows.length} vouchers
        </span>
      </div>

      <div className="un-consume__filters" role="group" aria-label="Filter vouchers by consumption">
        {FILTERS.map((f) => {
          const count = searched.filter((r) => matchesFilter(r, f.key)).length;
          return (
            <button
              key={f.key}
              type="button"
              className="un-consume__chip"
              aria-pressed={filter === f.key}
              onClick={() => setFilter(f.key)}
            >
              {f.label} ({count})
            </button>
          );
        })}
      </div>

      <div className="card card-table">
        {visible.length === 0 ? (
          <div className="table-empty">
            <p>{data && !data.live ? 'Roster unavailable.' : 'No vouchers match your search.'}</p>
          </div>
        ) : (
          <table className="data-table">
            <thead>
              <tr>
                <th>PIN</th>
                <th>Package</th>
                <th>Client</th>
                <th>Used / Bundle</th>
                <th>Consumption</th>
                <th>Status</th>
                <th>Now</th>
                <th>Alerts</th>
                <th>Last Alert</th>
              </tr>
            </thead>
            <tbody>
              {visible.map((row) => (
                <tr key={row.code}>
                  <td>
                    <span
                      className="code-cell"
                      title="Click for voucher details"
                      onClick={() => openDetail(row)}
                    >
                      {row.code || '—'}
                    </span>
                  </td>
                  <td>{row.packageName || '—'}</td>
                  <td>
                    {row.holderName || row.holderPhone ? (
                      <div className="un-consume__client">
                        <span>{row.holderName || 'Unnamed'}</span>
                        {row.holderPhone && <em>{row.holderPhone}</em>}
                      </div>
                    ) : (
                      <span className="un-consume__muted">—</span>
                    )}
                  </td>
                  <td>{usedCell(row)}</td>
                  <td className="un-consume__barcell">
                    <div className="un-consume__bar" aria-hidden="true">
                      <div
                        className={fillClass(row)}
                        style={{ width: row.usageKnown === false ? '0%' : `${row.pct == null ? 100 : Math.min(row.pct, 100)}%` }}
                      />
                      {row.pct != null && row.usageKnown !== false && (
                        <>
                          <span className="un-consume__tick" style={{ left: '80%' }} data-label="80" />
                          <span className="un-consume__tick" style={{ left: '95%' }} data-label="95" />
                        </>
                      )}
                    </div>
                    <div className="un-consume__pct">{row.usageKnown === false ? '—' : fmtPct(row.pct)}</div>
                  </td>
                  <td>
                    {row.usageKnown === false
                      ? <span className="badge badge--muted" title="Live Ruijie usage is unavailable">NO LIVE DATA</span>
                      : <span className={STATUS_BADGE[row.status]}>{STATUS_LABEL[row.status]}</span>}
                  </td>
                  <td>
                    {row.onlineNow
                      ? (
                        <span className="badge badge--live">
                          <span className="live-dot" />
                          {row.activeDevices ?? 1}
                          {row.maxDevices ? `/${row.maxDevices}` : ''} online
                        </span>
                      )
                      : ['ok', 'low', 'critical', 'exhausted', 'unlimited'].includes(row.status)
                        ? (
                          <span className="badge badge--offline">
                            <span className="live-dot" />Offline
                          </span>
                        )
                        : <span className="un-consume__muted">—</span>}
                  </td>
                  <td>
                    <span className="un-consume__alerts">
                      <span data-tier="t80">80·{row.alertsSent.t80}</span>
                      <span data-tier="t95">95·{row.alertsSent.t95}</span>
                    </span>
                  </td>
                  <td className="un-consume__muted">{fmtWhen(row.lastAlertAt)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      {detail && (
        <ConsumptionDetailModal
          code={detail.code}
          row={detail}
          onClose={() => setDetail(null)}
        />
      )}
    </div>
  );
}
