import { useState, useEffect, useCallback } from 'react';
import { api } from '../api/client';
import Spinner from '../components/Spinner';
import EmptyState from '../components/EmptyState';
import Badge from '../components/Badge';
import { buildHash } from '../routes';

export default function Alerts() {
  const [data, setData] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [ackMsg, setAckMsg] = useState('');

  const fetch = useCallback(async () => {
    try {
      const d = await api.get('/alerts');
      setData(d);
    } catch { /* ignore */ }
    setLoading(false);
  }, []);

  useEffect(() => { fetch(); const t = setInterval(fetch, 30000); return () => clearInterval(t); }, [fetch]);

  const acknowledge = async (id: string) => {
    setAckMsg('');
    await api.post(`/alerts/${id}/acknowledge`);
    setAckMsg('Acknowledged');
    fetch();
    setTimeout(() => setAckMsg(''), 3000);
  };

  const openVoucher = (code: string) => {
    window.location.hash = buildHash('ultranet', 'consumption', { voucher: code });
  };

  if (loading) return <Spinner />;
  if (!data || !data.all?.length) return <EmptyState icon="✓" title="No Alerts" message="All clear - no alerts to display." />;

  const alerts = data.all || [];

  return (
    <div className="page">
      <div className="page-header">
        <div>
          <h2 className="page-title">Alerts</h2>
          <p className="page-desc">{data.totalUnacknowledged || 0} unacknowledged</p>
        </div>
        <div style={{ display: 'flex', gap: 8 }}>
          {ackMsg && <span style={{ color: 'var(--green)', fontSize: 13, alignSelf: 'center' }}>{ackMsg}</span>}
        </div>
      </div>

      {alerts.length === 0 ? (
        <EmptyState icon="✓" title="No Alerts" message="All clear." />
      ) : (
        <div className="card">
          {alerts.map((a: any) => {
            const isFup = a.type === 'fup_limit';
            const severity = a.severity || a.level;
            const messageCode = String(a.message || '').match(/voucher\s+([A-Za-z0-9_-]+)/i)?.[1] || null;
            const voucherCode = isFup ? (a.target_code || messageCode) : null;
            const goToVoucher = voucherCode ? () => openVoucher(voucherCode) : undefined;
            return (
              <div
                key={a.id}
                className={`alert-row${isFup ? ' alert-row--fup' : ''}${goToVoucher ? ' alert-row--clickable' : ''}`}
                style={{ opacity: a.acknowledged ? 0.5 : 1 }}
                onClick={goToVoucher}
                onKeyDown={(e) => {
                  if (!goToVoucher) return;
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    goToVoucher();
                  }
                }}
                role={goToVoucher ? 'button' : undefined}
                tabIndex={goToVoucher ? 0 : undefined}
                title={goToVoucher ? `Open voucher ${voucherCode} in Consumption` : undefined}
              >
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div className="alert-title">
                    {isFup && <span className="alert-pill alert-pill--fup">FUP LIMIT</span>}
                    {a.title || a.type || 'Alert'}
                  </div>
                  {a.message && <div className="alert-msg">{a.message}</div>}
                  <div className="alert-meta">
                    {severity && <Badge variant={severity === 'critical' || severity === 'error' ? 'rejected' : severity === 'warning' ? 'warning' : 'info'}>{severity}</Badge>}
                    {isFup && <span className="alert-action-tag">Manual Ruijie action</span>}
                    {a.created_at && <span>{new Date(a.created_at).toLocaleString(undefined, { hourCycle: 'h23' })}</span>}
                    {a.admin_name && <span>by {a.admin_name}</span>}
                  </div>
                </div>
                {goToVoucher && (
                  <button
                    className="btn-sm"
                    onClick={(e) => { e.stopPropagation(); goToVoucher(); }}
                    style={{ flexShrink: 0 }}
                  >
                    Open Voucher
                  </button>
                )}
                {!a.acknowledged && (
                  <button
                    className="btn-sm btn-approve"
                    onClick={(e) => { e.stopPropagation(); void acknowledge(a.id); }}
                    style={{ flexShrink: 0 }}
                  >
                    Acknowledge
                  </button>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
