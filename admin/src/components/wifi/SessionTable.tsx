import { useState } from 'react';
import type { ViewMode, WifiSession } from '../../types/wifi';
import { formatMac, formatRate, fmtBytes } from '../../utils/format';
import Modal from '../Modal';
import { getDeviceIcon } from './deviceIcons';
import {
  authMethodOf,
  displayNameOf,
  formatConnectedAt,
  formatTraffic,
  pinStateOf,
} from './sessionMeta';
import './wifiSessions.css';

interface Props {
  sessions: WifiSession[];
  kickingMac: string | null;
  onKick: (s: WifiSession) => void;
  emptyHint?: string;
  /** Online = live telemetry columns + Kick; Historical = audit-trail columns. */
  mode?: ViewMode;
  /** Enables the manual "Link PIN" action on connected rows without a code. */
  onBind?: (session: WifiSession, voucherCode: string) => Promise<void> | void;
}

interface Pop {
  mac: string;
  x: number;
  y: number;
}

const SOURCES: Record<string, string> = {
  access_log: 'Access log',
  users: 'Signups',
  voucher_redemptions: 'Redemptions',
  voucher_devices: 'MAC bindings',
  wispr_profiles: 'WISPr session',
  ruijie_user_name: 'Ruijie PIN',
  ip_session: 'Portal IP session',
};

/**
 * Unified client table — the lower two thirds of the Ruijie console layout.
 *
 * The telemetry popover is `position: fixed` rather than absolutely placed
 * inside the row: the table lives in a horizontal-scroll container, and an
 * in-row popover would be clipped by `overflow-x: auto` for bottom rows.
 */
export default function SessionTable({
  sessions,
  kickingMac,
  onKick,
  emptyHint,
  mode = 'online',
  onBind,
}: Props) {
  const [pop, setPop] = useState<Pop | null>(null);
  const [bindTarget, setBindTarget] = useState<WifiSession | null>(null);
  const [bindCode, setBindCode] = useState('');
  const [bindError, setBindError] = useState('');
  const [bindBusy, setBindBusy] = useState(false);

  const closeBind = () => {
    if (bindBusy) return;
    setBindTarget(null);
    setBindCode('');
    setBindError('');
  };

  const submitBind = async () => {
    if (!bindTarget || !onBind || bindBusy) return;
    const code = bindCode.trim().toLowerCase();
    if (!code) { setBindError('Enter the voucher PIN.'); return; }
    setBindBusy(true);
    setBindError('');
    try {
      await onBind(bindTarget, code);
      setBindTarget(null);
      setBindCode('');
    } catch (err: any) {
      setBindError(err?.message || 'Could not link that voucher PIN.');
    } finally {
      setBindBusy(false);
    }
  };

  if (sessions.length === 0) {
    return (
      <div className="wf-empty">
        <p>{emptyHint ?? 'No clients match the current filters.'}</p>
      </div>
    );
  }

  const historical = mode === 'historical';
  const active = pop ? sessions.find((s) => s.mac === pop.mac) ?? null : null;
  const flipUp = pop != null && pop.y > window.innerHeight - 240;

  return (
    <>
      <div className="table-scroll wf-scroll">
        <table className="data-table un-table wf-table">
          <thead>
            <tr>
              <th>Name / Device</th>
              <th>IP / MAC</th>
              <th>Accounts</th>
              <th>Auth</th>
              {historical ? (
                <>
                  <th>Sources</th>
                  <th>First Seen</th>
                  <th>Last Seen</th>
                  <th>Events</th>
                </>
              ) : (
                <>
                  <th>Total Traffic</th>
                  <th>Terminal Model</th>
                  <th>OS</th>
                  <th>Connected At</th>
                  <th>Action</th>
                </>
              )}
            </tr>
          </thead>
          <tbody>
            {sessions.map((s) => {
              const pin = pinStateOf(s, !historical);
              return (
              <tr
                key={s.mac}
                onMouseEnter={(e) => {
                  const r = e.currentTarget.getBoundingClientRect();
                  setPop({ mac: s.mac, x: Math.min(r.left + 24, window.innerWidth - 300), y: r.bottom });
                }}
                onMouseLeave={() => setPop(null)}
              >
                <td>
                  <div className="wf-name">
                    <span className="wf-avatar" aria-hidden="true">
                      {getDeviceIcon(s.staModel, s.manufacturer, s.staLabelName ?? s.history?.userAgent)}
                    </span>
                    <span className="wf-name-text">
                      <b>{displayNameOf(s)}</b>
                      <em>{s.manufacturer || s.history?.userAgent || ''}</em>
                      {(s.accountName || s.holderName) && (
                        <span
                          className="wf-holder wf-holder--name"
                          title={`Holder: ${s.accountName || s.holderName}${(s.accountPhone || s.holderPhone) ? ` · ${s.accountPhone || s.holderPhone}` : ''}`}
                        >
                          {s.accountName || s.holderName}
                          {(s.accountPhone || s.holderPhone) ? ` · ${s.accountPhone || s.holderPhone}` : ''}
                        </span>
                      )}
                    </span>
                  </div>
                </td>
                <td className="wf-mono">
                  <div className="wf-stack">
                    <span>{s.ip || '—'}</span>
                    <span className="wf-mono-sub">{formatMac(s.mac)}</span>
                  </div>
                </td>
                <td>
                  <div className="wf-stack">
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                      {pin.pin ? (
                        <span className="wf-pin" title={pin.title}>{pin.label}</span>
                      ) : (
                        <span className="wf-pin wf-pin--none" title={pin.title}>{pin.label}</span>
                      )}
                      {!historical && !pin.pin && onBind && (
                        <button
                          type="button"
                          onClick={() => { setBindTarget(s); setBindCode(''); setBindError(''); }}
                          title="Link this device to a voucher PIN"
                          style={{
                            padding: '2px 8px',
                            borderRadius: 999,
                            border: '1px solid rgba(245,158,11,0.45)',
                            background: 'rgba(245,158,11,0.12)',
                            color: '#fcd34d',
                            fontSize: 10,
                            fontWeight: 700,
                            cursor: 'pointer',
                          }}
                        >
                          Link PIN
                        </button>
                      )}
                    </span>
                    {(s.activeDeviceCount ?? 0) > 0 && (
                      <span
                        className="wf-devices"
                        title={(s.deviceMacs ?? []).map((mac) => formatMac(mac)).join(', ') || undefined}
                      >
                        {s.activeDeviceCount} {s.activeDeviceCount === 1 ? 'device' : 'devices'}
                      </span>
                    )}
                  </div>
                </td>
                <td>
                  <span
                    className={`wf-auth wf-auth--${authMethodOf(s) === 'VOUCHER' ? 'voucher' : 'mac'}`}
                    title={s.macWhitelisted ? 'MAC whitelist / bypass' : undefined}
                  >
                    {authMethodOf(s)}
                  </span>
                </td>
                {historical ? (
                  <>
                    <td>
                      <span className="wf-sources">
                        {(s.history?.sources ?? []).map((src) => SOURCES[src] ?? src).join(' · ') || '—'}
                      </span>
                    </td>
                    <td className="wf-mono wf-when">{formatConnectedAt(s.history?.firstSeen ?? null)}</td>
                    <td className="wf-mono wf-when">{formatConnectedAt(s.history?.lastSeen ?? null)}</td>
                    <td className="wf-mono">{s.history?.events ?? '—'}</td>
                  </>
                ) : (
                  <>
                    <td className="wf-traffic">
                      <div className="wf-stack">
                        <span>{formatTraffic(s.usedMb)}</span>
                        {s.isUncapped ? (
                          <span className="wf-data-left">Unlimited data</span>
                        ) : s.dataLeftBytes != null ? (
                          <span className="wf-data-left">{fmtBytes(s.dataLeftBytes)} left</span>
                        ) : null}
                      </div>
                    </td>
                    <td>{s.staModel || '—'}</td>
                    <td>{s.staOs || '—'}</td>
                    <td className="wf-mono wf-when">{formatConnectedAt(s.connectedAt)}</td>
                    <td>
                      <button
                        type="button"
                        className="wf-kick"
                        disabled={kickingMac === s.mac}
                        onClick={() => onKick(s)}
                        aria-label={`Disconnect client ${displayNameOf(s)}`}
                      >
                        {kickingMac === s.mac ? '…' : 'Kick'}
                      </button>
                    </td>
                  </>
                )}
              </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {pop && active && (
        <div
          className="wf-pop"
          role="tooltip"
          style={
            flipUp
              ? { left: pop.x, bottom: window.innerHeight - pop.y + 8 }
              : { left: pop.x, top: pop.y + 8 }
          }
        >
          <header>
            <span aria-hidden="true">
              {getDeviceIcon(active.staModel, active.manufacturer, active.staLabelName ?? active.history?.userAgent)}
            </span>
            <b>{displayNameOf(active)}</b>
            <code>{formatMac(active.mac)}</code>
          </header>
          <dl>
            {historical ? (
              <>
                <div>
                  <dt>First Seen</dt>
                  <dd>{formatConnectedAt(active.history?.firstSeen ?? null)}</dd>
                </div>
                <div>
                  <dt>Last Seen</dt>
                  <dd>{formatConnectedAt(active.history?.lastSeen ?? null)}</dd>
                </div>
                <div>
                  <dt>Events</dt>
                  <dd>{active.history?.events ?? '—'}</dd>
                </div>
                <div>
                  <dt>Logs</dt>
                  <dd>
                    {(active.history?.sources ?? [])
                      .map((src) => SOURCES[src] ?? src)
                      .join(', ') || '—'}
                  </dd>
                </div>
                <div style={{ gridColumn: '1 / -1' }}>
                  <dt>User Agent</dt>
                  <dd>{active.history?.userAgent || '—'}</dd>
                </div>
              </>
            ) : (
              <>
                <div>
                  <dt>Signal</dt>
                  <dd className={active.rssi != null && active.rssi >= -60 ? 'wf-good' : active.rssi != null && active.rssi < -75 ? 'wf-bad' : ''}>
                    {active.rssi != null ? `${active.rssi} dBm` : '—'}
                  </dd>
                </div>
                <div>
                  <dt>Latency</dt>
                  <dd>{active.timeDelayMs != null ? `${active.timeDelayMs} ms` : '—'}</dd>
                </div>
                <div>
                  <dt>Loss Rate</dt>
                  <dd>{active.pktLoseRate != null ? `${active.pktLoseRate}%` : '—'}</dd>
                </div>
                <div>
                  <dt>Channel</dt>
                  <dd>{active.channel || '—'}</dd>
                </div>
                <div>
                  <dt>Speed ↓/↑</dt>
                  <dd>{formatRate(active.downRate)} ↓ {formatRate(active.upRate)} ↑</dd>
                </div>
                <div>
                  <dt>Access Point</dt>
                  <dd>{active.deviceName || active.apName || '—'}</dd>
                </div>
                <div>
                  <dt>Health</dt>
                  <dd>
                    {active.score != null ? `${active.score}/100` : '—'}
                    {active.scoreReason ? <em className="wf-reason">{active.scoreReason}</em> : null}
                  </dd>
                </div>
                <div>
                  <dt>Uptime</dt>
                  <dd>{active.onlineTimeSec != null ? `${Math.floor(active.onlineTimeSec / 60)}m` : '—'}</dd>
                </div>
                <div>
                  <dt>Auth</dt>
                  <dd>
                    {authMethodOf(active)}
                    {active.macWhitelisted ? ' · whitelist' : ''}
                  </dd>
                </div>
                <div>
                  <dt>Data Left</dt>
                  <dd>
                    {active.isUncapped
                      ? 'Unlimited'
                      : active.dataLeftBytes != null
                        ? fmtBytes(active.dataLeftBytes)
                        : '—'}
                  </dd>
                </div>
                <div>
                  <dt>Bound Devices</dt>
                  <dd>{active.activeDeviceCount ? String(active.activeDeviceCount) : '—'}</dd>
                </div>
              </>
            )}
          </dl>
        </div>
      )}

      <Modal
        open={!!bindTarget}
        onClose={closeBind}
        title={bindTarget ? `Link Voucher PIN — ${displayNameOf(bindTarget)}` : 'Link Voucher PIN'}
      >
        {bindTarget && (
          <div style={{ display: 'grid', gap: 12 }}>
            <div style={{ fontSize: 13, color: 'var(--text-dim)', lineHeight: 1.6 }}>
              Device MAC <code>{formatMac(bindTarget.mac)}</code>
              {bindTarget.ip ? <> · IP <code>{bindTarget.ip}</code></> : null}
              <br />
              Enter the voucher PIN this device is using. The PIN is saved as a device binding so this
              device shows the correct account from now on.
            </div>
            <label style={{ display: 'grid', gap: 4, fontSize: 12, color: 'var(--text-dim)' }}>
              Voucher PIN
              <input
                type="text"
                autoFocus
                value={bindCode}
                onChange={(e) => { setBindCode(e.target.value); setBindError(''); }}
                onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); void submitBind(); } }}
                placeholder="e.g. 587324"
                maxLength={64}
                disabled={bindBusy}
                style={{
                  padding: '8px 10px',
                  background: 'var(--surface2)',
                  border: '1px solid var(--border)',
                  borderRadius: 8,
                  color: 'var(--text)',
                  fontSize: 14,
                  fontFamily: 'Consolas, monospace',
                }}
              />
            </label>
            {bindError && <div role="alert" style={{ fontSize: 12, color: '#fca5a5' }}>{bindError}</div>}
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
              <button type="button" className="btn-sm" onClick={closeBind} disabled={bindBusy}>Cancel</button>
              <button type="button" className="btn-primary" onClick={() => { void submitBind(); }} disabled={bindBusy || !bindCode.trim()}>
                {bindBusy ? 'Linking…' : 'Link PIN'}
              </button>
            </div>
          </div>
        )}
      </Modal>
    </>
  );
}
