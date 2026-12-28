import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api } from '../api/client';
import { showToast } from '../utils/toast';
import Modal from './Modal';

interface PendingSale {
  id: string;
  sale_id?: string;
  voucher_id: string;
  voucher_code: string;
  amount: string | number;
  currency?: string | null;
  payment_method?: string | null;
  payment_reference?: string | null;
  payment_note?: string | null;
  sold_at?: string | null;
  sold_by_name?: string | null;
  package_tier?: string | null;
  holder_name?: string | null;
  holder_phone?: string | null;
  batch_id?: string | null;
  batch_index?: number | null;
  batch_count?: number | null;
  /** Totals across all remaining pending sales in the same batch. */
  batch_pending_total?: number | null;
  batch_pending_count?: number | null;
  voucher_price_amount?: number | null;
  /** Full face value of the batch (price x batch_count) when known. */
  batch_expected_total?: number | null;
}

interface PendingResponse {
  pending: PendingSale[];
  count: number;
  totalAmount: number;
  truncated?: boolean;
}

const COLLECT_METHODS = ['Cash', 'EcoCash', 'OneMoney', 'Omari', 'InnBucks', 'Bank Transfer'];

function money(value: unknown, currency?: string | null): string {
  const n = Number(value) || 0;
  return currency && currency !== 'USD' ? `${currency} ${n.toFixed(2)}` : `$${n.toFixed(2)}`;
}

function shortBatch(id?: string | null): string {
  return id ? String(id).slice(0, 8) : '';
}

export default function PendingPaymentsPanel({
  onChanged,
  refreshToken,
  heading = 'card',
}: {
  onChanged?: () => void;
  refreshToken?: number;
  /** 'section' uses the page-level section-head UI (same as Voucher List / Approvals). */
  heading?: 'section' | 'card';
}) {
  const [data, setData] = useState<PendingResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [modal, setModal] = useState<null | {
    mode: 'single' | 'batch';
    voucherId?: string;
    voucherCode?: string;
    batchId?: string;
    batchCount?: number;
    amountLabel: string;
    defaultMethod: string;
  }>(null);
  const [method, setMethod] = useState('Cash');
  const [reference, setReference] = useState('');
  const [note, setNote] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState('');
  const forbiddenRef = useRef(false);
  const lastRefreshToken = useRef(refreshToken);

  const load = useCallback(async () => {
    if (forbiddenRef.current) return;
    try {
      const p = await api.get<PendingResponse>('/pending-payments');
      if (p && Array.isArray(p.pending)) {
        setData({
          pending: p.pending,
          count: Number(p.count) || p.pending.length,
          totalAmount: Number(p.totalAmount) || 0,
          truncated: !!p.truncated,
        });
      }
      setLoadError('');
    } catch (err: any) {
      // Roles without company.admin get 403 here; the panel simply stays hidden
      // and stops polling instead of hammering the endpoint.
      if (err?.status === 403) forbiddenRef.current = true;
      setLoadError(err?.message || 'Could not load pending payments');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
    const timer = setInterval(() => { if (!document.hidden) void load(); }, 20000);
    const onFocus = () => { if (!document.hidden) void load(); };
    window.addEventListener('focus', onFocus);
    document.addEventListener('visibilitychange', onFocus);
    return () => {
      clearInterval(timer);
      window.removeEventListener('focus', onFocus);
      document.removeEventListener('visibilitychange', onFocus);
    };
  }, [load]);

  // Parent-driven refresh after create/mark-paid actions elsewhere on the page.
  useEffect(() => {
    if (lastRefreshToken.current === refreshToken) return;
    lastRefreshToken.current = refreshToken;
    void load();
  }, [refreshToken, load]);

  const pending = data?.pending || [];

  const batchCounts = useMemo(() => {
    const map = new Map<string, number>();
    for (const p of pending) {
      if (!p.batch_id) continue;
      map.set(p.batch_id, (map.get(p.batch_id) || 0) + 1);
    }
    return map;
  }, [pending]);

  // First pending row in each batch renders the single batch action button.
  const firstRowByBatch = useMemo(() => {
    const seen = new Set<string>();
    const map = new Map<string, string>();
    for (const p of pending) {
      if (!p.batch_id || seen.has(p.batch_id)) continue;
      seen.add(p.batch_id);
      map.set(p.batch_id, String(p.id || p.sale_id || p.voucher_id));
    }
    return map;
  }, [pending]);

  const openSingle = (p: PendingSale) => {
    const existingMethod = String(p.payment_method || 'Cash');
    setMethod(COLLECT_METHODS.includes(existingMethod) ? existingMethod : 'Cash');
    setReference(String(p.payment_reference || ''));
    setNote('');
    setFormError('');
    setModal({
      mode: 'single',
      voucherId: p.voucher_id,
      voucherCode: String(p.voucher_code || ''),
      amountLabel: money(p.amount, p.currency),
      defaultMethod: existingMethod,
    });
  };

  const openBatch = (batchId: string, rows: PendingSale[], amountLabel?: string, count?: number) => {
    const methods = new Set(rows.map((r) => String(r.payment_method || 'Cash')));
    const sameMethod = methods.size === 1 ? [...methods][0] : 'Cash';
    setMethod(COLLECT_METHODS.includes(sameMethod) ? sameMethod : 'Cash');
    setReference('');
    setNote('');
    setFormError('');
    const total = rows.reduce((sum, r) => sum + (Number(r.amount) || 0), 0);
    setModal({
      mode: 'batch',
      batchId,
      batchCount: count ?? rows.length,
      amountLabel: amountLabel || money(total),
      defaultMethod: sameMethod,
    });
  };

  const closeModal = () => {
    if (submitting) return;
    setModal(null);
    setFormError('');
  };

  const submitPayment = async () => {
    if (!modal || submitting) return;
    setSubmitting(true);
    setFormError('');
    try {
      const body = {
        paymentMethod: method || undefined,
        paymentReference: reference.trim() || undefined,
        paymentNote: note.trim() || undefined,
      };
      if (modal.mode === 'batch') {
        const res = await api.post<any>(`/vouchers/batch/${modal.batchId}/mark-paid`, body);
        showToast({
          type: 'success',
          title: 'Batch payment recorded',
          message: `${res?.count || modal.batchCount || 0} voucher(s) in this batch marked as paid.`,
        });
      } else {
        await api.post(`/vouchers/${modal.voucherId}/mark-paid`, body);
        showToast({
          type: 'success',
          title: 'Payment recorded',
          message: `Voucher ${String(modal.voucherCode || '').toUpperCase()} marked as paid and the client notified.`,
        });
      }
      setModal(null);
      await load();
      onChanged?.();
    } catch (err: any) {
      setFormError(err?.message || 'Could not record payment. Please try again.');
    } finally {
      setSubmitting(false);
    }
  };

  if (loading && !data) {
    return (
      <div className="card" style={{ marginBottom: 16, padding: '14px 16px', color: 'var(--text-dim)', fontSize: 13 }}>
        Loading pending payments…
      </div>
    );
  }

  if (!data || data.count === 0) {
    return null;
  }

  const currency = pending.find((p) => p.currency)?.currency || 'USD';
  const batchCount = new Set(pending.map((p) => p.batch_id).filter(Boolean)).size;
  const isSection = heading === 'section';

  const card = (
    <div
      className="card"
      style={{
        marginBottom: 16,
        border: '1px solid rgba(245,158,11,0.35)',
        background: 'linear-gradient(135deg, rgba(245,158,11,0.06), rgba(10,15,29,0.2))',
      }}
    >
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 12,
          flexWrap: 'wrap',
          padding: '12px 16px',
          borderBottom: '1px solid var(--border)',
        }}
      >
        {isSection ? (
          <div style={{ fontSize: 12, color: 'var(--text-dim)' }}>
            <span style={{ color: '#fcd34d', fontWeight: 700 }}>{money(data.totalAmount, currency)} owed</span>
            {' · '}{data.count} pending voucher(s){batchCount ? ` · ${batchCount} batch${batchCount === 1 ? '' : 'es'}` : ''}
            {' · '}issued on credit, not counted as collected revenue until marked paid
          </div>
        ) : (
          <div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontWeight: 700, fontSize: 14 }}>
              <span style={{ width: 8, height: 8, borderRadius: 999, background: '#f59e0b', boxShadow: '0 0 10px rgba(245,158,11,0.7)' }} />
              Pending Payments
              <span style={{ fontSize: 11, fontWeight: 700, color: '#fcd34d', background: 'rgba(245,158,11,0.12)', border: '1px solid rgba(245,158,11,0.3)', borderRadius: 999, padding: '2px 8px' }}>
                {data.count}
              </span>
            </div>
            <div style={{ fontSize: 12, color: 'var(--text-dim)', marginTop: 4 }}>
              {money(data.totalAmount, currency)} owed · issued on credit, not counted as collected revenue until marked paid
            </div>
          </div>
        )}
        <button type="button" className="btn-sm" onClick={() => { void load(); }} disabled={loading}>
          {loading ? 'Refreshing…' : 'Refresh'}
        </button>
      </div>

      {loadError && (
        <div style={{ padding: '8px 16px', fontSize: 12, color: 'var(--orange)' }}>{loadError}</div>
      )}

      <div className="table-scroll" style={{ overflowX: 'auto' }}>
        <table className="data-table">
          <thead>
            <tr>
              <th>Voucher</th>
              <th>Holder</th>
              <th>Package</th>
              <th>Amount</th>
              <th>Sold</th>
              <th>By</th>
              <th>Action</th>
            </tr>
          </thead>
          <tbody>
            {pending.map((p) => {
              const batchId = p.batch_id || '';
              const rowKey = String(p.id || p.sale_id || p.voucher_id);
              const isFirstInBatch = !!batchId && firstRowByBatch.get(batchId) === rowKey;
              const inBatch = batchId ? batchCounts.get(batchId) || 0 : 0;
              const batchRows = batchId ? pending.filter((x) => x.batch_id === batchId) : [];
              const batchPendingTotal = p.batch_pending_total != null
                ? Number(p.batch_pending_total)
                : batchRows.reduce((sum, x) => sum + (Number(x.amount) || 0), 0);
              const batchPendingCount = p.batch_pending_count != null ? Number(p.batch_pending_count) : inBatch;
              const batchExpectedTotal = p.batch_expected_total != null ? Number(p.batch_expected_total) : null;
              const showBatchAction = isFirstInBatch && (batchPendingCount > 1 || Number(p.batch_count || 0) > 1);
              return (
                <tr key={p.id || p.sale_id || p.voucher_id}>
                  <td>
                    <span className="code-cell">{String(p.voucher_code || '').toLowerCase()}</span>
                    {batchId && (
                      <div
                        title={`Batch ${batchId}`}
                        style={{ fontSize: 10, color: '#fcd34d', marginTop: 2, lineHeight: 1.5 }}
                      >
                        Batch {shortBatch(batchId)} · {batchPendingCount}/{p.batch_count || batchPendingCount} pending
                        {' · '}{money(batchPendingTotal, p.currency)} owed
                        {batchExpectedTotal != null && batchExpectedTotal > batchPendingTotal
                          ? ` of ${money(batchExpectedTotal, p.currency)}`
                          : ''}
                      </div>
                    )}
                  </td>
                  <td>
                    {p.holder_name || p.holder_phone || <span className="muted">—</span>}
                    {p.holder_name && p.holder_phone && (
                      <div style={{ fontSize: 11, color: 'var(--text-dim)' }}>{p.holder_phone}</div>
                    )}
                    {p.payment_note && (
                      <div style={{ fontSize: 11, color: 'var(--text-dim)', marginTop: 2 }}>Note: {p.payment_note}</div>
                    )}
                  </td>
                  <td>{p.package_tier || '—'}</td>
                  <td style={{ color: '#f59e0b', fontWeight: 700, whiteSpace: 'nowrap' }}>
                    {money(p.amount, p.currency)}
                  </td>
                  <td style={{ fontSize: 12 }}>
                    {p.sold_at ? new Date(p.sold_at).toLocaleString(undefined, { hourCycle: 'h23' }) : '—'}
                  </td>
                  <td>{p.sold_by_name || '—'}</td>
                  <td>
                    <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                      <button
                        type="button"
                        className="btn-primary"
                        style={{ padding: '4px 10px', fontSize: 12 }}
                        disabled={submitting}
                        onClick={() => openSingle(p)}
                      >
                        Mark Paid
                      </button>
                      {showBatchAction && (
                        <button
                          type="button"
                          className="btn-secondary"
                          style={{ padding: '4px 10px', fontSize: 12 }}
                          disabled={submitting}
                          title={`Mark all ${batchPendingCount} pending voucher(s) in this batch as paid — total ${money(batchPendingTotal, p.currency)}`}
                          onClick={() => openBatch(batchId, batchRows, money(batchPendingTotal, p.currency), batchPendingCount)}
                        >
                          Mark Batch Paid ({batchPendingCount}) · {money(batchPendingTotal, p.currency)}
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {data.truncated && (
        <div style={{ padding: '8px 16px', fontSize: 12, color: 'var(--text-dim)' }}>
          Showing the newest {pending.length} of {data.count} pending sales — older rows remain in the ledger.
        </div>
      )}

      <Modal
        open={!!modal}
        onClose={closeModal}
        title={
          modal?.mode === 'batch'
            ? `Record Batch Payment${modal.batchCount ? ` (${modal.batchCount} vouchers)` : ''}`
            : `Record Payment — ${String(modal?.voucherCode || '').toUpperCase()}`
        }
      >
        {modal && (
          <div style={{ display: 'grid', gap: 12 }}>
            <div style={{ fontSize: 13, color: 'var(--text-dim)', lineHeight: 1.6 }}>
              Recording <strong style={{ color: '#fcd34d' }}>{modal.amountLabel}</strong> as received
              {modal.mode === 'batch' ? ' for every pending voucher in this batch.' : '.'}
              {' '}This moves the sale into collected revenue and notifies the client in the web app.
            </div>
            <label style={{ display: 'grid', gap: 4, fontSize: 12, color: 'var(--text-dim)' }}>
              Payment method
              <select
                className="form-select"
                value={method}
                onChange={(e) => setMethod(e.target.value)}
                disabled={submitting}
                autoFocus
              >
                {COLLECT_METHODS.map((m) => <option key={m} value={m}>{m}</option>)}
              </select>
            </label>
            <label style={{ display: 'grid', gap: 4, fontSize: 12, color: 'var(--text-dim)' }}>
              Reference (optional)
              <input
                type="text"
                value={reference}
                onChange={(e) => setReference(e.target.value)}
                placeholder="e.g. EcoCash ref, receipt no. or transfer ID"
                maxLength={128}
                disabled={submitting}
                style={{ padding: '8px 10px', background: 'var(--surface2)', border: '1px solid var(--border)', borderRadius: 8, color: 'var(--text)', fontSize: 13 }}
              />
            </label>
            <label style={{ display: 'grid', gap: 4, fontSize: 12, color: 'var(--text-dim)' }}>
              Note (optional)
              <input
                type="text"
                value={note}
                onChange={(e) => setNote(e.target.value)}
                placeholder="e.g. Paid at front desk"
                maxLength={240}
                disabled={submitting}
                style={{ padding: '8px 10px', background: 'var(--surface2)', border: '1px solid var(--border)', borderRadius: 8, color: 'var(--text)', fontSize: 13 }}
              />
            </label>
            {formError && (
              <div role="alert" style={{ fontSize: 12, color: '#fca5a5' }}>{formError}</div>
            )}
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 4 }}>
              <button type="button" className="btn-sm" onClick={closeModal} disabled={submitting}>Cancel</button>
              <button type="button" className="btn-primary" onClick={() => { void submitPayment(); }} disabled={submitting}>
                {submitting ? 'Recording…' : modal.mode === 'batch' ? 'Record Batch Payment' : 'Record Payment'}
              </button>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );

  if (!isSection) return card;

  return (
    <div style={{ marginTop: '2rem' }}>
      <div className="section-head">
        <h2 className="section-head-title">Pending Payments</h2>
        <p className="section-head-desc">
          Vouchers issued on credit awaiting collection
          {' · '}{data.count} pending
          {batchCount ? ` · ${batchCount} batch${batchCount === 1 ? '' : 'es'}` : ''}
          {' · '}{money(data.totalAmount, currency)} owed
        </p>
      </div>
      {card}
    </div>
  );
}
