import { FiActivity, FiKey, FiWifi } from 'react-icons/fi';
import './wifiSessions.css';

/**
 * Dynamic top metrics row — the three numbers an operator checks before
 * anything else. Each tile is a machined glass HUD panel with its own accent
 * glow; the live dot pulses while the figure tracks the 30s poll.
 */
export interface SessionMetrics {
  /** Portal sessions currently authorised (from /admin/active-sessions). */
  activeSessions: number | null;
  /** Clients the Ruijie Cloud controller reports online right now. */
  cloudClients: number | null;
  /** Vouchers ever redeemed (all-time audit figure). */
  totalRedeemed: number | null;
}

interface Props {
  metrics: SessionMetrics;
  loading?: boolean;
}

const fmt = (n: number | null) => (n == null ? '—' : n.toLocaleString('en-US'));

export default function SessionMetricCards({ metrics, loading }: Props) {
  return (
    <div className="wf-metrics-wrap">
      <div className="wf-metrics" data-loading={loading ? 'true' : undefined}>
        <article className="wf-metric wf-metric--green">
          <header className="wf-metric-top">
            <span className="wf-metric-ico" aria-hidden="true"><FiActivity size={14} /></span>
            <span className="wf-metric-label">Active Sessions</span>
            <span className="wf-metric-tag">
              <span className="wf-metric-dot" aria-hidden="true" />
              LIVE
            </span>
          </header>
          <b className="wf-metric-value">{fmt(metrics.activeSessions)}</b>
          <em className="wf-metric-sub">portal-authorized right now</em>
        </article>

        <article className="wf-metric wf-metric--cyan">
          <header className="wf-metric-top">
            <span className="wf-metric-ico" aria-hidden="true"><FiWifi size={14} /></span>
            <span className="wf-metric-label">Cloud Clients</span>
            <span className="wf-metric-tag wf-metric-tag--cyan">
              <span className="wf-metric-dot wf-metric-dot--cyan" aria-hidden="true" />
              SYNC
            </span>
          </header>
          <b className="wf-metric-value">{fmt(metrics.cloudClients)}</b>
          <em className="wf-metric-sub">reported by the Ruijie controller</em>
        </article>

        <article className="wf-metric wf-metric--gold">
          <header className="wf-metric-top">
            <span className="wf-metric-ico" aria-hidden="true"><FiKey size={14} /></span>
            <span className="wf-metric-label">Total Redeemed</span>
            <span className="wf-metric-tag wf-metric-tag--gold">
              <span className="wf-metric-dot wf-metric-dot--gold" aria-hidden="true" />
              AUDIT
            </span>
          </header>
          <b className="wf-metric-value">{fmt(metrics.totalRedeemed)}</b>
          <em className="wf-metric-sub">vouchers redeemed to date</em>
        </article>
      </div>
    </div>
  );
}
