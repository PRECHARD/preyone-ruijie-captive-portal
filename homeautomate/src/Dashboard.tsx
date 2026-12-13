import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import {
  ApiError,
  api,
  getToken,
  streamUrl,
  type IotDevice,
  type IotEvent,
  type Scene,
  type SceneAction,
  type StreamEvent,
  type Summary,
  type Trigger,
  type UptimeSummary,
} from './api';
import { applyPreyoneBrand } from './theme';
import './styles.css';


/* ────────────────────────────── helpers ────────────────────────────── */

const KIND_ICON: Record<string, string> = {
  switch: '⏻',
  dimmer: '◐',
  sensor: '🌡',
  thermostat: '♨',
  camera: '◉',
  gateway: '📡',
  meter: '⚡',
  lock: '🔒',
};

const OPERATORS = ['>', '>=', '<', '<=', '==', '!='];

/** Why the dashboard could not open: 401 = session, 403 = plan/company. */
type AuthFailure = { status: number; message: string };

function timeAgo(value?: string | null): string {
  if (!value) return 'never';
  const then = new Date(value).getTime();
  if (Number.isNaN(then)) return 'never';
  const seconds = Math.max(0, Math.round((Date.now() - then) / 1000));
  if (seconds < 60) return `${seconds}s ago`;
  if (seconds < 3600) return `${Math.round(seconds / 60)}m ago`;
  if (seconds < 86400) return `${Math.round(seconds / 3600)}h ago`;
  return `${Math.round(seconds / 86400)}d ago`;
}

function errorText(err: unknown): string {
  return err instanceof Error ? err.message : 'Something went wrong';
}

function isSwitchable(kind: string): boolean {
  return kind === 'switch' || kind === 'dimmer';
}

/** Format a device state value for the metric chips. */
function stateChips(device: IotDevice): Array<{ label: string; value: string }> {
  const state = { ...(device.metrics || {}), ...(device.state || {}) } as Record<string, unknown>;
  const chips: Array<{ label: string; value: string }> = [];
  const push = (label: string, value: unknown, unit = '') => {
    if (value === undefined || value === null || value === '') return;
    chips.push({ label, value: `${typeof value === 'number' ? Math.round(value * 100) / 100 : String(value)}${unit}` });
  };
  if (typeof state.on === 'boolean') push('power', state.on ? 'on' : 'off');
  if (typeof state.locked === 'boolean') push('lock', state.locked ? 'locked' : 'open');
  if (state.level !== undefined) push('level', state.level, '%');
  if (state.temp_c !== undefined) push('temp', state.temp_c, '°C');
  if (state.latency_ms !== undefined) push('latency', state.latency_ms, ' ms');
  if (state.energy_kwh !== undefined) push('energy', state.energy_kwh, ' kWh');
  if (state.uptime_pct !== undefined) push('uptime', state.uptime_pct, '%');
  return chips.slice(0, 4);
}


/* ──────────────────────────── device card ──────────────────────────── */

/** Minimal SVG sparkline that survives an empty or single-sample series. */
function LineChart({
  values,
  tone = 'cyan',
}: {
  values: number[];
  tone?: 'cyan' | 'amber' | 'green';
}) {
  const gradientId = useId();
  const data = values.filter((value) => Number.isFinite(value));
  if (data.length < 2) {
    return <div className="chart-empty">Waiting for samples...</div>;
  }
  const width = 320;
  const height = 96;
  const pad = 6;
  const min = Math.min(...data);
  const max = Math.max(...data);
  const span = max - min || 1;
  const x = (index: number) => pad + (index * (width - pad * 2)) / (data.length - 1);
  const y = (value: number) => height - pad - ((value - min) / span) * (height - pad * 2);
  const line = data.map((value, index) => `${x(index).toFixed(1)},${y(value).toFixed(1)}`).join(' ');
  const area = `${pad},${height - pad} ${line} ${width - pad},${height - pad}`;
  const color = tone === 'amber' ? '#ffb020' : tone === 'green' ? '#2ee6a8' : '#22d3ee';

  return (
    <svg
      className={`chart chart-${tone}`}
      viewBox={`0 0 ${width} ${height}`}
      preserveAspectRatio="none"
      role="img"
      aria-label={`${data.length} telemetry samples`}
    >
      <defs>
        <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={color} stopOpacity="0.32" />
          <stop offset="100%" stopColor={color} stopOpacity="0" />
        </linearGradient>
      </defs>
      <polygon points={area} fill={`url(#${gradientId})`} />
      <polyline
        points={line}
        fill="none"
        stroke={color}
        strokeWidth="2"
        strokeLinejoin="round"
        strokeLinecap="round"
        vectorEffect="non-scaling-stroke"
      />
    </svg>
  );
}

function DeviceCard({
  device,
  busy,
  onCommand,
  onUpdated,
  onDeleted,
}: {
  device: IotDevice;
  busy: boolean;
  onCommand: (action: string, value?: number) => void;
  onUpdated: (device: IotDevice) => void;
  onDeleted: (id: string) => void;
}) {
  const chips = stateChips(device);
  const on = Boolean(device.state?.on) || Boolean(device.state?.locked);
  const level = Number(device.state?.level ?? 0);
  const [editing, setEditing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [editError, setEditError] = useState<string | null>(null);
  const [draft, setDraft] = useState({
    name: device.name,
    room: device.room || '',
    kind: device.kind,
    transport: device.transport,
  });

  const saveDevice = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setEditError(null);
    try {
      const updated = await api.patch<IotDevice>(`/api/homeautomate/devices/${device.id}`, draft);
      onUpdated(updated);
      setEditing(false);
    } catch (err) {
      setEditError(errorText(err));
    } finally {
      setSaving(false);
    }
  };

  const removeDevice = async () => {
    if (!window.confirm(`Delete ${device.name}? Telemetry history stays in the audit trail.`)) return;
    setSaving(true);
    setEditError(null);
    try {
      await api.del(`/api/homeautomate/devices/${device.id}`);
      onDeleted(device.id);
    } catch (err) {
      setEditError(errorText(err));
    } finally {
      setSaving(false);
    }
  };
  // Draft level while dragging: the device command fires once on release,
  // not on every pixel of slider movement.
  const [draftLevel, setDraftLevel] = useState(level);
  useEffect(() => {
    setDraftLevel(level);
  }, [level]);
  const commitLevel = (e: React.SyntheticEvent<HTMLInputElement>) => {
    const value = Number(e.currentTarget.value);
    if (value !== level) onCommand('set', value);
  };

  return (
    <div className={`glass device ${device.online ? '' : 'offline'}`}>
      <div className="device-top">
        <div style={{ display: 'flex', gap: 11 }}>
          <div className="device-icon">{KIND_ICON[device.kind] ?? '◈'}</div>
          <div>
            <div className="device-name">{device.name}</div>
            <div className="device-room">
              {device.room || 'Unassigned'} · {device.transport}
            </div>
          </div>
        </div>
        <span
          className={`dot ${device.online ? 'on' : ''}`}
          role="img"
          aria-label={device.online ? 'Online' : 'Offline'}
          title={device.online ? 'online' : 'offline'}
        />
      </div>

      {chips.length > 0 && (
        <div className="device-metrics">
          {chips.map((chip) => (
            <span className="metric" key={chip.label}>
              {chip.label} <strong>{chip.value}</strong>
            </span>
          ))}
        </div>
      )}

      {device.kind === 'dimmer' && (
        <input
          className="range"
          type="range"
          min={0}
          max={100}
          aria-label={`Brightness for ${device.name}`}
          value={Number.isFinite(draftLevel) ? draftLevel : 0}
          disabled={busy || !device.online}
          onChange={(e) => setDraftLevel(Number(e.target.value))}
          onPointerUp={commitLevel}
          onKeyUp={commitLevel}
          onBlur={commitLevel}
        />
      )}

      {editing && (
        <form className="device-edit" onSubmit={(e) => void saveDevice(e)}>
          {editError && <div className="banner error">{editError}</div>}
          <div className="form-grid">
            <label className="field">
              <span>Name</span>
              <input
                className="input"
                value={draft.name}
                onChange={(e) => setDraft({ ...draft, name: e.target.value })}
                required
              />
            </label>
            <label className="field">
              <span>Room</span>
              <input
                className="input"
                value={draft.room}
                onChange={(e) => setDraft({ ...draft, room: e.target.value })}
              />
            </label>
            <label className="field">
              <span>Kind</span>
              <select
                className="select"
                value={draft.kind}
                onChange={(e) => setDraft({ ...draft, kind: e.target.value })}
              >
                {Object.keys(KIND_ICON).map((k) => (
                  <option key={k} value={k}>{k}</option>
                ))}
              </select>
            </label>
            <label className="field">
              <span>Transport</span>
              <select
                className="select"
                value={draft.transport}
                onChange={(e) => setDraft({ ...draft, transport: e.target.value })}
              >
                {['http', 'mqtt', 'starlink', 'manual'].map((t) => (
                  <option key={t} value={t}>{t}</option>
                ))}
              </select>
            </label>
          </div>
          <div className="device-edit-actions">
            <button className="btn primary" type="submit" disabled={saving}>
              {saving ? 'Saving...' : 'Save device'}
            </button>
            <button className="btn ghost" type="button" onClick={() => setEditing(false)}>Cancel</button>
          </div>
        </form>
      )}

      <div className="device-actions">
        <button className="btn ghost btn-xs" type="button" disabled={saving} onClick={() => setEditing((v) => !v)}>
          {editing ? 'Close' : 'Edit'}
        </button>
        <button className="btn ghost btn-xs danger" type="button" disabled={saving} onClick={() => void removeDevice()}>
          Delete
        </button>
        {isSwitchable(device.kind) && (
          <button className={`btn ${on ? 'primary' : 'ghost'}`} type="button" disabled={busy || !device.online} onClick={() => onCommand(on ? 'off' : 'on')}>
            {on ? 'Turn off' : 'Turn on'}
          </button>
        )}
        {device.kind === 'lock' && (
          <button className={`btn ${on ? 'primary' : 'ghost'}`} type="button" disabled={busy || !device.online} onClick={() => onCommand(on ? 'unlock' : 'lock')}>
            {on ? 'Unlock' : 'Lock'}
          </button>
        )}
        {!isSwitchable(device.kind) && device.kind !== 'lock' && (
          <span className="muted small" style={{ margin: 'auto 0' }}>
            monitoring · seen {timeAgo(device.last_seen_at)}
          </span>
        )}
      </div>
    </div>
  );
}


/* ──────────────────────────────── app ──────────────────────────────── */

export function Dashboard({
  onHome,
  onSignOut,
  onLogin,
}: {
  onHome: () => void;
  onSignOut: () => void;
  onLogin: () => void;
}) {
  const [summary, setSummary] = useState<Summary | null>(null);
  const [devices, setDevices] = useState<IotDevice[]>([]);
  const [triggers, setTriggers] = useState<Trigger[]>([]);
  const [scenes, setScenes] = useState<Scene[]>([]);
  const [events, setEvents] = useState<IotEvent[]>([]);
  const [uptime, setUptime] = useState<UptimeSummary | null>(null);
  const [energySeries, setEnergySeries] = useState<Array<{ at: string; value: number }>>([]);
  const [connected, setConnected] = useState(false);
  const [loading, setLoading] = useState(true);
  const [authError, setAuthError] = useState<AuthFailure | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [showTriggerForm, setShowTriggerForm] = useState(false);
  const [showDeviceForm, setShowDeviceForm] = useState(false);
  const [showSceneForm, setShowSceneForm] = useState(false);
  const [query, setQuery] = useState('');
  const [roomFilter, setRoomFilter] = useState('__all__');
  const [onlineOnly, setOnlineOnly] = useState(false);

  const rooms = useMemo(() => {
    const set = new Set<string>();
    devices.forEach((d) => { if (d.room) set.add(d.room); });
    return [...set].sort();
  }, [devices]);

  const filteredDevices = useMemo(() => {
    const q = query.trim().toLowerCase();
    return devices.filter((d) => {
      if (q && !`${d.name} ${d.room ?? ''} ${d.kind} ${d.transport}`.toLowerCase().includes(q)) return false;
      if (roomFilter !== '__all__' && (d.room || 'Unassigned') !== roomFilter) return false;
      if (onlineOnly && !d.online) return false;
      return true;
    });
  }, [devices, query, roomFilter, onlineOnly]);

  const groupedDevices = useMemo(() => {
    const groups = new Map<string, IotDevice[]>();
    filteredDevices.forEach((d) => {
      const room = d.room || 'Unassigned';
      const list = groups.get(room) ?? [];
      list.push(d);
      groups.set(room, list);
    });
    return [...groups.entries()];
  }, [filteredDevices]);

  const groupedMode = roomFilter === '__all__' && !query.trim() && !onlineOnly;
  const clearFilters = () => { setQuery(''); setRoomFilter('__all__'); setOnlineOnly(false); };

  const socketRef = useRef<WebSocket | null>(null);
  const retriesRef = useRef(0);
  const reconnectTimer = useRef<number | null>(null);
  const refreshTimer = useRef<number | null>(null);
  const handleRef = useRef<(event: StreamEvent) => void>(() => {});
  const meter = useMemo(() => devices.find((d) => d.kind === 'meter'), [devices]);

  const refreshAll = useCallback(async () => {
    const [sum, devs, trg, scn, evt, up] = await Promise.all([
      api.get<Summary>('/api/homeautomate/summary'),
      api.get<IotDevice[]>('/api/homeautomate/devices'),
      api.get<Trigger[]>('/api/homeautomate/triggers'),
      api.get<Scene[]>('/api/homeautomate/scenes'),
      api.get<IotEvent[]>('/api/homeautomate/events?limit=12'),
      api.get<UptimeSummary>('/api/homeautomate/starlink/uptime?hours=24'),
    ]);
    setSummary(sum);
    setDevices(devs);
    setTriggers(trg);
    setScenes(scn);
    setEvents(evt);
    setUptime(up);
  }, []);

  const boot = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      // Boot through the home API itself: 401/403 there gates the console.
      // (The old /api/pos/theme probe also required the POS module, which
      // locked home-only customer companies out of their own dashboard.)
      // Preyone Home always wears the fixed Preyone brand tokens.
      applyPreyoneBrand();
      await refreshAll();
      setAuthError(null);
    } catch (err) {
      if (err instanceof ApiError && (err.status === 401 || err.status === 403)) {
        setAuthError({ status: err.status, message: err.message });
      } else {
        setError(errorText(err));
      }
    } finally {
      setLoading(false);
    }
  }, [refreshAll]);

  /** Merge a device payload pushed over the socket into local state. */
  const upsertDevice = useCallback((device: IotDevice) => {
    setDevices((prev) => {
      const index = prev.findIndex((d) => d.id === device.id);
      if (index === -1) return [...prev, device];
      const next = [...prev];
      next[index] = { ...prev[index], ...device };
      return next;
    });
  }, []);

  const scheduleRefresh = useCallback(() => {
    if (refreshTimer.current) window.clearTimeout(refreshTimer.current);
    refreshTimer.current = window.setTimeout(() => {
      api.get<Summary>('/api/homeautomate/summary').then(setSummary).catch(() => undefined);
      api.get<IotEvent[]>('/api/homeautomate/events?limit=12').then(setEvents).catch(() => undefined);
    }, 700);
  }, []);

  const handleStreamEvent = useCallback(
    (event: StreamEvent) => {
      if (event.type === 'hello') {
        setConnected(true);
        return;
      }
      if (event.type === 'device_state' || event.type === 'telemetry') {
        const device = event.payload.device as IotDevice | undefined;
        if (device) upsertDevice(device);
        scheduleRefresh();
        return;
      }
      if (event.type === 'trigger') {
        scheduleRefresh();
        return;
      }
      if (event.type === 'alert') {
        const kind = event.payload.kind as string | undefined;
        if (kind === 'starlink_sample') {
          api.get<UptimeSummary>('/api/homeautomate/starlink/uptime?hours=24').then(setUptime).catch(() => undefined);
        }
        if (kind === 'demo_seeded') void refreshAll();
        scheduleRefresh();
      }
    },
    [refreshAll, scheduleRefresh, upsertDevice]
  );

  useEffect(() => {
    handleRef.current = handleStreamEvent;
  }, [handleStreamEvent]);

  const connect = useCallback(() => {
    if (reconnectTimer.current) {
      window.clearTimeout(reconnectTimer.current);
      reconnectTimer.current = null;
    }
    let socket: WebSocket;
    try {
      socket = new WebSocket(streamUrl());
    } catch {
      setConnected(false);
      return;
    }
    socketRef.current = socket;

    socket.onopen = () => {
      retriesRef.current = 0;
      setConnected(true);
    };
    socket.onmessage = (message) => {
      try {
        handleRef.current(JSON.parse(String(message.data)) as StreamEvent);
      } catch {
        /* ignore malformed frames */
      }
    };
    socket.onerror = () => socket.close();
    socket.onclose = () => {
      setConnected(false);
      if (socketRef.current !== socket) return;
      retriesRef.current = Math.min(retriesRef.current + 1, 6);
      const delay = Math.min(15000, 1000 * 2 ** retriesRef.current);
      reconnectTimer.current = window.setTimeout(connect, delay);
    };
  }, []);

  useEffect(() => {
    void boot();
  }, [boot]);

  useEffect(() => {
    if (authError) return;
    connect();
    const poll = window.setInterval(() => {
      if (socketRef.current?.readyState !== WebSocket.OPEN) {
        api.get<Summary>('/api/homeautomate/summary').then(setSummary).catch(() => undefined);
      }
    }, 15000);
    return () => {
      window.clearInterval(poll);
      if (reconnectTimer.current) window.clearTimeout(reconnectTimer.current);
      if (refreshTimer.current) window.clearTimeout(refreshTimer.current);
      const socket = socketRef.current;
      socketRef.current = null;
      socket?.close();
    };
  }, [authError, connect]);

  const meterId = meter?.id;
  useEffect(() => {
    if (!meterId) {
      setEnergySeries([]);
      return;
    }
    api
      .get<Array<{ recorded_at: string; value: number | string }>>(
        `/api/homeautomate/devices/${meterId}/telemetry?metric=energy_kwh&hours=24`
      )
      .then((rows) =>
        setEnergySeries(rows.map((r) => ({ at: r.recorded_at, value: Number(r.value) })))
      )
      .catch(() => setEnergySeries([]));
  }, [meterId]);

  const runCommand = useCallback(
    async (device: IotDevice, action: string, value?: number) => {
      setBusyId(device.id);
      setNotice(null);
      try {
        const updated = await api.post<IotDevice>(`/api/homeautomate/devices/${device.id}/command`, { action, value });
        upsertDevice(updated);
        scheduleRefresh();
        setNotice(`${device.name}: ${action} sent.`);
      } catch (err) {
        setError(errorText(err));
      } finally {
        setBusyId(null);
      }
    },
    [scheduleRefresh, upsertDevice]
  );

  const safeRefresh = useCallback(async () => {
    try {
      await refreshAll();
    } catch (err) {
      setError(errorText(err));
    }
  }, [refreshAll]);

  const seedDemo = async () => {
    setNotice(null);
    try {
      const res = await api.post<{ seeded: boolean; devices?: number; reason?: string }>('/api/homeautomate/seed', {});
      setNotice(res.seeded ? `Demo home created (${res.devices} devices).` : res.reason || 'Demo already present.');
      await refreshAll();
    } catch (err) {
      setError(errorText(err));
    }
  };

  const energyValues = energySeries.map((point) => point.value);
  const maxEnergy = Math.max(1, ...energyValues);
  const energyCost = (summary?.energy.kwhToday ?? 0) * (summary?.energy.ratePerKwh ?? 0);

  const updateDevice = useCallback(
    (device: IotDevice) => {
      upsertDevice(device);
      scheduleRefresh();
      setNotice(`${device.name} updated.`);
    },
    [scheduleRefresh, upsertDevice]
  );

  const removeDevice = useCallback((id: string) => {
    setDevices((prev) => prev.filter((device) => device.id !== id));
    setNotice('Device deleted.');
  }, []);

  const runScene = async (scene: Scene) => {
    setBusyId(scene.id);
    setNotice(null);
    try {
      const result = await api.post<{ ran: number; failed: unknown[] }>(
        `/api/homeautomate/scenes/${scene.id}/run`,
        {}
      );
      setNotice(
        result.failed.length
          ? `${scene.name}: ${result.ran} actions ran, ${result.failed.length} failed.`
          : `${scene.name} ran (${result.ran} actions).`
      );
      await refreshAll();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusyId(null);
    }
  };

  const toggleScene = async (scene: Scene) => {
    setBusyId(scene.id);
    setNotice(null);
    try {
      const updated = await api.patch<Scene>(`/api/homeautomate/scenes/${scene.id}`, {
        enabled: !scene.enabled,
      });
      setScenes((prev) => prev.map((item) => (item.id === updated.id ? updated : item)));
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusyId(null);
    }
  };

  const deleteScene = async (scene: Scene) => {
    if (!window.confirm(`Delete the scene "${scene.name}"?`)) return;
    setBusyId(scene.id);
    setNotice(null);
    try {
      await api.del(`/api/homeautomate/scenes/${scene.id}`);
      setScenes((prev) => prev.filter((item) => item.id !== scene.id));
      setNotice(`Scene "${scene.name}" deleted.`);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusyId(null);
    }
  };

  const toggleTrigger = async (trigger: Trigger) => {
    setBusyId(trigger.id);
    setNotice(null);
    try {
      const updated = await api.patch<Trigger>(`/api/homeautomate/triggers/${trigger.id}`, {
        enabled: !trigger.enabled,
      });
      setTriggers((prev) => prev.map((item) => (item.id === updated.id ? updated : item)));
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusyId(null);
    }
  };

  const deleteTrigger = async (trigger: Trigger) => {
    if (!window.confirm(`Delete the trigger "${trigger.name}"?`)) return;
    setBusyId(trigger.id);
    setNotice(null);
    try {
      await api.del(`/api/homeautomate/triggers/${trigger.id}`);
      setTriggers((prev) => prev.filter((item) => item.id !== trigger.id));
      setNotice(`Trigger "${trigger.name}" deleted.`);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusyId(null);
    }
  };

  const renderDeviceCard = (device: IotDevice) => (
    <DeviceCard
      key={device.id}
      device={device}
      busy={busyId === device.id}
      onCommand={(action, value) => void runCommand(device, action, value)}
      onUpdated={updateDevice}
      onDeleted={removeDevice}
    />
  );

  if (authError) return <AccessGate failure={authError} onLogin={onLogin} onHome={onHome} />;

  return (
    <div className="shell">
      <header className="top">
        <div className="brand">
          <div className="brand-mark">
            <img src="/images/preyone-emblem-mark.png" alt="" width={36} height={42} decoding="async" />
          </div>
          <div>
            <h1>Home Automation</h1>
            <p>{summary?.company.name || 'Preyone'} · live device telemetry & Starlink gateway</p>
          </div>
        </div>
        <div className="top-actions">
          <span className={`live ${connected ? 'on' : 'off'}`}>
            <span className="live-dot" />
            {connected ? 'Live' : 'Reconnecting'}
          </span>
          <button className="btn ghost" type="button" onClick={() => void safeRefresh()}>
            Refresh
          </button>
          <button className="btn ghost" type="button" onClick={onHome}>
            ← Home
          </button>
          <button className="btn accent" type="button" onClick={() => void seedDemo()}>
            Seed demo home
          </button>
          <button className="btn ghost" type="button" onClick={onSignOut}>
            Sign out
          </button>
        </div>
      </header>

      {error && <div className="banner error">{error}</div>}
      {notice && <div className="banner ok">{notice}</div>}

      {loading && !summary ? (
        <div className="summary">
          {[0, 1, 2, 3, 4].map((i) => (
            <div className="glass stat" key={i}>
              <div className="skeleton" style={{ width: '50%', height: 10 }} />
              <div className="skeleton" style={{ width: '70%', height: 26, marginTop: 14 }} />
            </div>
          ))}
        </div>
      ) : (
        <>
          <section className="summary">
            <div className="glass stat">
              <div className="stat-label">Devices online</div>
              <div className="stat-value">
                {summary?.devices.online ?? 0}
                <small>/ {summary?.devices.total ?? 0}</small>
              </div>
              <div className="stat-foot">{summary?.devices.offline ?? 0} offline · {summary?.devices.gateways ?? 0} gateways</div>
            </div>
            <div className="glass stat">
              <div className="stat-label">Fleet health</div>
              <div className={`stat-value ${(summary?.devices.healthPct ?? 0) < 80 ? 'warn' : ''}`}>
                {summary?.devices.healthPct ?? 0}
                <small>%</small>
              </div>
              <div className="stat-foot">online devices right now</div>
            </div>
            <div className="glass stat">
              <div className="stat-label">Energy today</div>
              <div className="stat-value">
                {(summary?.energy.kwhToday ?? 0).toFixed(2)}
                <small>kWh</small>
              </div>
              <div className="spark" aria-hidden>
                {(energyValues.length ? energyValues.slice(-24) : Array.from({ length: 12 }, () => 0.3)).map((v, i) => (
                  <i key={i} style={{ height: `${Math.max(8, (v / maxEnergy) * 100)}%` }} />
                ))}
              </div>
            </div>
            <div className="glass stat">
              <div className="stat-label">Estimated cost</div>
              <div className="stat-value">
                ${energyCost.toFixed(2)}
                <small>{summary?.energy.currency ?? 'USD'}</small>
              </div>
              <div className="stat-foot">@ ${summary?.energy.ratePerKwh ?? 0}/kWh</div>
            </div>
            <div className="glass stat">
              <div className="stat-label">Triggers</div>
              <div className="stat-value">{summary?.triggers.active ?? 0}</div>
              <div className="stat-foot">{summary?.triggers.firedToday ?? 0} fired in 24h</div>
            </div>
          </section>

          <div className="grid two">
            {/* minWidth 0: grid items must shrink below content size or the
                triggers table forces the whole column wider than a phone. */}
            <div style={{ minWidth: 0 }}>
              <section className="glass section">
                <div className="section-head">
                  <div>
                    <div className="section-title">Devices</div>
                    <p className="section-sub">Commands are pushed to open dashboards instantly over WebSocket.</p>
                  </div>
                  <div style={{ display: 'flex', gap: 8 }}>
                    <button className="btn ghost" type="button" onClick={() => setShowDeviceForm((v) => !v)}>
                      {showDeviceForm ? 'Close' : '+ Device'}
                    </button>
                    <button className="btn ghost" type="button" onClick={() => setShowTriggerForm((v) => !v)}>
                      {showTriggerForm ? 'Close' : '+ Trigger'}
                    </button>
                  </div>
                </div>

                {showDeviceForm && <AddDevice onDone={() => void refreshAll()} onCancel={() => setShowDeviceForm(false)} />}
                {showTriggerForm && (
                  <AddTrigger
                    devices={devices}
                    onDone={() => {
                      setShowTriggerForm(false);
                      void refreshAll();
                    }}
                    onCancel={() => setShowTriggerForm(false)}
                  />
                )}

                {devices.length === 0 ? (
                  <div className="empty">
                    No devices yet. <button className="btn" type="button" onClick={() => void seedDemo()}>Create a demo home</button>
                  </div>
                ) : (
                  <>
                    <div className="dash-filters">
                      <input
                        className="input dash-search"
                        type="search"
                        placeholder="Search devices, rooms, types…"
                        aria-label="Search devices"
                        value={query}
                        onChange={(e) => setQuery(e.target.value)}
                      />
                      <button
                        className={`filter-chip${roomFilter === '__all__' ? ' is-active' : ''}`}
                        type="button"
                        onClick={() => setRoomFilter('__all__')}
                      >
                        All rooms
                      </button>
                      {rooms.map((room) => (
                        <button
                          key={room}
                          className={`filter-chip${roomFilter === room ? ' is-active' : ''}`}
                          type="button"
                          onClick={() => setRoomFilter(room)}
                        >
                          {room}
                        </button>
                      ))}
                      <button
                        className={`filter-chip${onlineOnly ? ' is-active' : ''}`}
                        type="button"
                        aria-pressed={onlineOnly}
                        onClick={() => setOnlineOnly((v) => !v)}
                      >
                        Online only
                      </button>
                      <span className="muted small">{filteredDevices.length} of {devices.length} devices</span>
                    </div>

                    {filteredDevices.length === 0 ? (
                      <div className="empty">
                        No devices match your filters.{' '}
                        <button className="btn" type="button" onClick={clearFilters}>Clear filters</button>
                      </div>
                    ) : groupedMode ? (
                      groupedDevices.map(([room, list]) => (
                        <div key={room}>
                          <div className="device-group-title">{room} · {list.length}</div>
                          <div className="grid devices">{list.map(renderDeviceCard)}</div>
                        </div>
                      ))
                    ) : (
                      <div className="grid devices">{filteredDevices.map(renderDeviceCard)}</div>
                    )}
                  </>
                )}
              </section>

              <section className="glass section">
                <div className="section-head">
                  <div>
                    <div className="section-title">Scenes</div>
                    <p className="section-sub">One tap runs a group of device actions across the house.</p>
                  </div>
                  <button className="btn ghost" type="button" onClick={() => setShowSceneForm((v) => !v)}>
                    {showSceneForm ? 'Close' : '+ Scene'}
                  </button>
                </div>

                {showSceneForm && (
                  <AddScene
                    devices={devices}
                    onDone={() => {
                      setShowSceneForm(false);
                      void refreshAll();
                    }}
                    onCancel={() => setShowSceneForm(false)}
                  />
                )}

                {scenes.length === 0 ? (
                  <div className="empty">
                    No scenes yet. Build a Movie night or Away routine from your devices.
                  </div>
                ) : (
                  <div className="scene-grid">
                    {scenes.map((scene) => (
                      <div className={`scene-card${scene.enabled ? '' : ' is-off'}`} key={scene.id}>
                        <div className="scene-top">
                          <div>
                            <div className="scene-name">{scene.name}</div>
                            <div className="scene-desc">
                              {scene.description || `${scene.action_count} actions`}
                            </div>
                          </div>
                          <span className={`pill ${scene.enabled ? 'ok' : 'off'}`}>
                            {scene.enabled ? 'enabled' : 'paused'}
                          </span>
                        </div>
                        <div className="scene-actions">
                          <button
                            className="btn primary btn-sm"
                            type="button"
                            disabled={!scene.enabled || busyId === scene.id}
                            onClick={() => void runScene(scene)}
                          >
                            Run
                          </button>
                          <button
                            className="btn ghost btn-sm"
                            type="button"
                            disabled={busyId === scene.id}
                            onClick={() => void toggleScene(scene)}
                          >
                            {scene.enabled ? 'Pause' : 'Enable'}
                          </button>
                          <button
                            className="btn ghost btn-sm danger"
                            type="button"
                            disabled={busyId === scene.id}
                            onClick={() => void deleteScene(scene)}
                          >
                            Delete
                          </button>
                          <span className="muted small">last run {timeAgo(scene.last_run_at)}</span>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </section>

              <section className="glass section">
                <div className="section-head">
                  <div>
                    <div className="section-title">Automation triggers</div>
                    <p className="section-sub">Threshold rules evaluated on every telemetry sample.</p>
                  </div>
                </div>
                {triggers.length === 0 ? (
                  <div className="empty">No triggers configured.</div>
                ) : (
                  <div className="table-wrap">
                    <table>
                      <thead>
                        <tr>
                          <th>Rule</th>
                          <th>Device</th>
                          <th>Condition</th>
                          <th>Action</th>
                          <th>Last fired</th>
                          <th>Manage</th>
                        </tr>
                      </thead>
                      <tbody>
                        {triggers.map((trigger) => (
                          <tr key={trigger.id}>
                            <td>{trigger.name}</td>
                            <td className="muted">{trigger.device_name || '—'}</td>
                            <td className="muted">
                              {trigger.metric} {trigger.operator} {Number(trigger.threshold)}
                            </td>
                            <td>
                              <span className={`pill ${trigger.enabled ? 'ok' : 'off'}`}>{trigger.action}</span>
                            </td>
                            <td className="muted">{timeAgo(trigger.last_fired_at)}</td>
                            <td>
                              <div className="row-actions">
                                <button
                                  className="btn ghost btn-xs"
                                  type="button"
                                  disabled={busyId === trigger.id}
                                  onClick={() => void toggleTrigger(trigger)}
                                >
                                  {trigger.enabled ? 'Disable' : 'Enable'}
                                </button>
                                <button
                                  className="btn ghost btn-xs danger"
                                  type="button"
                                  disabled={busyId === trigger.id}
                                  onClick={() => void deleteTrigger(trigger)}
                                >
                                  Delete
                                </button>
                              </div>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </section>
            </div>

            <div style={{ minWidth: 0 }}>
              <section className="glass section">
                <div className="section-head">
                  <div>
                    <div className="section-title">Starlink gateway</div>
                    <p className="section-sub">24-hour uptime, latency and throughput.</p>
                  </div>
                  <span className={`pill ${(uptime?.uptimePct ?? 0) >= 99 ? 'ok' : (uptime?.uptimePct ?? 0) >= 95 ? 'warn' : 'off'}`}>
                    {uptime?.samples ?? 0} samples
                  </span>
                </div>
                <div className="gauge-wrap">
                  <div className="gauge" style={{ '--pct': uptime?.uptimePct ?? 0 } as React.CSSProperties}>
                    <div className="gauge-inner">
                      <div className="gauge-value">{(uptime?.uptimePct ?? 0).toFixed(1)}%</div>
                      <div className="gauge-label">uptime</div>
                    </div>
                  </div>
                  <div className="meter-list">
                    <div className="meter">
                      <div className="meter-top">
                        <span>Latency</span>
                        <span>{(uptime?.latencyMs ?? 0).toFixed(0)} ms</span>
                      </div>
                      <div className="meter-track">
                        <div className="meter-fill" style={{ width: `${Math.min(100, ((uptime?.latencyMs ?? 0) / 120) * 100)}%` }} />
                      </div>
                    </div>
                    <div className="meter">
                      <div className="meter-top">
                        <span>Download</span>
                        <span>{(uptime?.downMbps ?? 0).toFixed(1)} Mbps</span>
                      </div>
                      <div className="meter-track">
                        <div className="meter-fill" style={{ width: `${Math.min(100, ((uptime?.downMbps ?? 0) / 250) * 100)}%` }} />
                      </div>
                    </div>
                    <div className="meter">
                      <div className="meter-top">
                        <span>Upload</span>
                        <span>{(uptime?.upMbps ?? 0).toFixed(1)} Mbps</span>
                      </div>
                      <div className="meter-track">
                        <div className="meter-fill" style={{ width: `${Math.min(100, ((uptime?.upMbps ?? 0) / 40) * 100)}%` }} />
                      </div>
                    </div>
                    <div className="muted small">Last sample {timeAgo(uptime?.lastSampleAt)}</div>
                  </div>
                </div>
              </section>

              <section className="glass section">
                <div className="section-head">
                  <div>
                    <div className="section-title">Telemetry</div>
                    <p className="section-sub">Energy and Starlink trends for the last 24 hours.</p>
                  </div>
                </div>
                <div className="chart-block">
                  <div className="chart-head">
                    <span>Energy</span>
                    <strong>
                      {(energyValues.length ? energyValues[energyValues.length - 1] : 0).toFixed(2)} kWh
                    </strong>
                  </div>
                  <LineChart values={energyValues} tone="amber" />
                </div>
                <div className="chart-block">
                  <div className="chart-head">
                    <span>Starlink latency</span>
                    <strong>{(uptime?.latencyMs ?? 0).toFixed(0)} ms</strong>
                  </div>
                  <LineChart
                    values={(uptime?.series ?? []).map((sample) => Number(sample.latency_ms) || 0)}
                  />
                </div>
                <div className="chart-block">
                  <div className="chart-head">
                    <span>Download</span>
                    <strong>{(uptime?.downMbps ?? 0).toFixed(1)} Mbps</strong>
                  </div>
                  <LineChart
                    values={(uptime?.series ?? []).map((sample) => Number(sample.down_mbps) || 0)}
                    tone="green"
                  />
                </div>
              </section>

              <section className="glass section">
                <div className="section-head">
                  <div>
                    <div className="section-title">Activity</div>
                    <p className="section-sub">Commands, triggers and enrolments.</p>
                  </div>
                </div>
                {events.length === 0 ? (
                  <div className="empty">Nothing has happened yet.</div>
                ) : (
                  <div className="feed">
                    {events.map((event) => (
                      <div className="feed-item" key={event.id}>
                        <span className="feed-dot" />
                        <div>
                          <div>
                            <strong>{event.event.replace(/_/g, ' ')}</strong>
                            {event.device_name ? <span className="muted"> · {event.device_name}</span> : null}
                          </div>
                          <div className="feed-time">{timeAgo(event.created_at)}</div>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </section>

              <section className="glass section">
                <div className="section-title" style={{ marginBottom: 10 }}>Realtime hub</div>
                <div className="muted small" style={{ lineHeight: 1.9 }}>
                  Transport: WebSocket <span className="mono">/api/homeautomate/stream</span>
                  <br />
                  Sockets: {summary?.hub.sockets ?? 0} · Companies: {summary?.hub.companies ?? 0}
                  <br />
                  Auth: {getToken() ? 'bearer token + wildcard cookie' : 'wildcard SSO cookie'}
                </div>
              </section>
            </div>
          </div>
        </>
      )}
    </div>
  );
}


/* ───────────────────────────── add forms ───────────────────────────── */

function AddDevice({ onDone, onCancel }: { onDone: () => void; onCancel: () => void }) {
  const [name, setName] = useState('');
  const [kind, setKind] = useState('switch');
  const [room, setRoom] = useState('');
  const [transport, setTransport] = useState('http');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await api.post('/api/homeautomate/devices', { name, kind, room, transport });
      setName('');
      setRoom('');
      onDone();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <form className="glass" style={{ padding: 16, marginBottom: 16 }} onSubmit={submit}>
      {error && <div className="banner error">{error}</div>}
      <div className="form-grid">
        <label className="field">
          <span>Name</span>
          <input className="input" value={name} onChange={(e) => setName(e.target.value)} required />
        </label>
        <label className="field">
          <span>Kind</span>
          <select className="select" value={kind} onChange={(e) => setKind(e.target.value)}>
            {Object.keys(KIND_ICON).map((k) => (
              <option key={k} value={k}>{k}</option>
            ))}
          </select>
        </label>
        <label className="field">
          <span>Room</span>
          <input className="input" value={room} onChange={(e) => setRoom(e.target.value)} />
        </label>
        <label className="field">
          <span>Transport</span>
          <select className="select" value={transport} onChange={(e) => setTransport(e.target.value)}>
            {['http', 'mqtt', 'starlink', 'manual'].map((t) => (
              <option key={t} value={t}>{t}</option>
            ))}
          </select>
        </label>
      </div>
      <div style={{ display: 'flex', gap: 8, marginTop: 12 }}>
        <button className="btn primary" type="submit" disabled={busy}>{busy ? 'Adding…' : 'Add device'}</button>
        <button className="btn ghost" type="button" onClick={onCancel}>Cancel</button>
      </div>
    </form>
  );
}

const SCENE_ACTION_OPTIONS: Array<{ value: SceneAction['action']; label: string }> = [
  { value: 'on', label: 'Turn on' },
  { value: 'off', label: 'Turn off' },
  { value: 'toggle', label: 'Toggle' },
  { value: 'set', label: 'Set level (%)' },
  { value: 'lock', label: 'Lock' },
  { value: 'unlock', label: 'Unlock' },
];

type SceneRow = { deviceId: string; action: SceneAction['action']; value: string };

function AddScene({
  devices,
  onDone,
  onCancel,
}: {
  devices: IotDevice[];
  onDone: () => void;
  onCancel: () => void;
}) {
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [rows, setRows] = useState<SceneRow[]>([
    { deviceId: devices[0]?.id ?? '', action: 'on', value: '' },
  ]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const updateRow = (index: number, patch: Partial<SceneRow>) => {
    setRows((prev) => prev.map((row, i) => (i === index ? { ...row, ...patch } : row)));
  };

  const addRow = () => {
    setRows((prev) => [...prev, { deviceId: devices[0]?.id ?? '', action: 'on', value: '' }]);
  };

  const removeRow = (index: number) => {
    setRows((prev) => prev.filter((_, i) => i !== index));
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const actions = rows
        .filter((row) => row.deviceId)
        .map<SceneAction>((row) =>
          row.action === 'set'
            ? { deviceId: row.deviceId, action: row.action, value: Number(row.value) }
            : { deviceId: row.deviceId, action: row.action }
        );
      if (actions.length === 0) throw new Error('Add at least one device action to the scene.');
      if (actions.some((action) => action.action === 'set' && !Number.isFinite(action.value))) {
        throw new Error('Every "Set level" action needs a value between 0 and 100.');
      }
      await api.post('/api/homeautomate/scenes', {
        name,
        description: description || undefined,
        actions,
      });
      onDone();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <form className="glass scene-form" onSubmit={submit}>
      {error && <div className="banner error">{error}</div>}
      <div className="form-grid">
        <label className="field">
          <span>Scene name</span>
          <input
            className="input"
            value={name}
            placeholder="Movie night"
            onChange={(e) => setName(e.target.value)}
            required
          />
        </label>
        <label className="field">
          <span>Description</span>
          <input
            className="input"
            value={description}
            placeholder="Lounge lights dim, AC to 22, notifications muted"
            onChange={(e) => setDescription(e.target.value)}
          />
        </label>
      </div>

      <div className="scene-rows">
        {rows.map((row, index) => (
          <div className="scene-row" key={index}>
            <label className="field">
              <span>Device</span>
              <select
                className="select"
                value={row.deviceId}
                onChange={(e) => updateRow(index, { deviceId: e.target.value })}
                required
              >
                <option value="">Select a device</option>
                {devices.map((device) => (
                  <option key={device.id} value={device.id}>
                    {device.name}
                  </option>
                ))}
              </select>
            </label>
            <label className="field">
              <span>Action</span>
              <select
                className="select"
                value={row.action}
                onChange={(e) =>
                  updateRow(index, { action: e.target.value as SceneAction['action'] })
                }
              >
                {SCENE_ACTION_OPTIONS.map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </select>
            </label>
            {row.action === 'set' && (
              <label className="field">
                <span>Level</span>
                <input
                  className="input"
                  type="number"
                  min={0}
                  max={100}
                  value={row.value}
                  onChange={(e) => updateRow(index, { value: e.target.value })}
                  required
                />
              </label>
            )}
            <button
              className="btn ghost btn-xs danger scene-row-remove"
              type="button"
              disabled={rows.length === 1}
              onClick={() => removeRow(index)}
            >
              Remove
            </button>
          </div>
        ))}
      </div>

      <div className="scene-form-actions">
        <button className="btn ghost" type="button" onClick={addRow}>
          + Add action
        </button>
        <button className="btn primary" type="submit" disabled={busy}>
          {busy ? 'Saving...' : 'Save scene'}
        </button>
        <button className="btn ghost" type="button" onClick={onCancel}>
          Cancel
        </button>
      </div>
    </form>
  );
}

function AddTrigger({
  devices,
  onDone,
  onCancel,
}: {
  devices: IotDevice[];
  onDone: () => void;
  onCancel: () => void;
}) {
  const [deviceId, setDeviceId] = useState(devices[0]?.id ?? '');
  const [name, setName] = useState('');
  const [metric, setMetric] = useState('energy_kwh');
  const [operator, setOperator] = useState('>');
  const [threshold, setThreshold] = useState('1');
  const [action, setAction] = useState('notify');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await api.post('/api/homeautomate/triggers', {
        deviceId,
        name,
        metric,
        operator,
        threshold: Number(threshold),
        action,
      });
      onDone();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <form className="glass" style={{ padding: 16, marginBottom: 16 }} onSubmit={submit}>
      {error && <div className="banner error">{error}</div>}
      <div className="form-grid">
        <label className="field">
          <span>Device</span>
          <select className="select" value={deviceId} onChange={(e) => setDeviceId(e.target.value)} required>
            {devices.map((d) => (
              <option key={d.id} value={d.id}>{d.name}</option>
            ))}
          </select>
        </label>
        <label className="field">
          <span>Rule name</span>
          <input className="input" value={name} onChange={(e) => setName(e.target.value)} required />
        </label>
        <label className="field">
          <span>Metric</span>
          <input className="input" value={metric} onChange={(e) => setMetric(e.target.value)} required />
        </label>
        <label className="field">
          <span>Operator</span>
          <select className="select" value={operator} onChange={(e) => setOperator(e.target.value)}>
            {OPERATORS.map((o) => (
              <option key={o} value={o}>{o}</option>
            ))}
          </select>
        </label>
        <label className="field">
          <span>Threshold</span>
          <input className="input" type="number" step="0.01" value={threshold} onChange={(e) => setThreshold(e.target.value)} required />
        </label>
        <label className="field">
          <span>Action</span>
          <select className="select" value={action} onChange={(e) => setAction(e.target.value)}>
            {['notify', 'webhook', 'set_state'].map((a) => (
              <option key={a} value={a}>{a}</option>
            ))}
          </select>
        </label>
      </div>
      <div style={{ display: 'flex', gap: 8, marginTop: 12 }}>
        <button className="btn primary" type="submit" disabled={busy}>{busy ? 'Saving…' : 'Create trigger'}</button>
        <button className="btn ghost" type="button" onClick={onCancel}>Cancel</button>
      </div>
    </form>
  );
}


function AccessGate({
  failure,
  onLogin,
  onHome,
}: {
  failure: AuthFailure;
  onLogin: () => void;
  onHome: () => void;
}) {
  const session = failure.status === 401;
  return (
    <div className="access-gate">
      <div className="glass auth-card">
        <div className="gate-icon">
          <img src="/images/preyone-emblem-mark.png" alt="" width={30} height={35} decoding="async" />
        </div>
        <h1>{session ? 'Your session ended' : 'Home automation is not active'}</h1>
        <p>
          {session
            ? 'Sign in again to pick up where you left off.'
            : 'This account does not have an active home automation subscription. Subscribe to Preyone 360, then sign in with the account linked to your home.'}
        </p>
        {failure.message && <div className="banner error">{failure.message}</div>}
        <div className="gate-actions">
          <button className="btn primary" type="button" onClick={onLogin}>
            {session ? 'Log in again' : 'Log in with another account'}
          </button>
          {!session && (
            <a className="btn ghost" href="https://preyone.com/business-apps">
              View Preyone 360 plans
            </a>
          )}
          <button className="btn ghost" type="button" onClick={onHome}>
            Back to home
          </button>
        </div>
      </div>
    </div>
  );
}

