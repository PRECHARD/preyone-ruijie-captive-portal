import { useCallback, useEffect, useState } from 'react';
import { api, type CompanyProfile, type PosDocument } from '../api';
import ReceiptModal from './ReceiptModal';
import PaymentModal from './PaymentModal';
import { formatMoney as money } from '../utils/money';
import SharedStatusBadge from '../../../shared/ui/src/StatusBadge';

type Filter =
  | ''
  | 'sale'
  | 'invoice'
  | 'quotation'
  | 'receipt'
  | 'credit'
  | 'purchase_order'
  | 'delivery_note'
  | 'proforma'
  | 'estimate';

const FILTERS: Array<{ key: Filter; label: string }> = [
  { key: '', label: 'All' },
  { key: 'sale', label: 'Sales' },
  { key: 'invoice', label: 'Invoices' },
  { key: 'quotation', label: 'Quotes' },
  { key: 'receipt', label: 'Receipts' },
  { key: 'credit', label: 'Credits' },
  { key: 'proforma', label: 'Proformas' },
  { key: 'estimate', label: 'Estimates' },
  { key: 'purchase_order', label: 'POs' },
  { key: 'delivery_note', label: 'Delivery' },
];

/** Everyday types stay visible; the long tail collapses behind "More filters". */
const PRIMARY_FILTERS = FILTERS.slice(0, 4);
const SECONDARY_FILTERS = FILTERS.slice(4);
const PAGE_SIZE = 100;

export interface HistoryViewProps {
  notify: (msg: string, kind?: 'ok' | 'error') => void;
  onApiError: (e: unknown) => boolean;
}

const balanceOf = (d: PosDocument): number =>
  Math.max((Number(d.total) || 0) - (Number(d.amount_paid) || 0), 0);

export default function HistoryView({ notify, onApiError }: HistoryViewProps) {
  const [docs, setDocs] = useState<PosDocument[]>([]);
  const [filter, setFilter] = useState<Filter>('');
  const [search, setSearch] = useState('');
  const [open, setOpen] = useState<PosDocument | null>(null);
  const [payFor, setPayFor] = useState<PosDocument | null>(null);
  const [convertingId, setConvertingId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [company, setCompany] = useState<CompanyProfile | null>(null);
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [showMoreFilters, setShowMoreFilters] = useState(false);
  const [hasMore, setHasMore] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);

  // Debounce search; the term is applied server-side so it matches across
  // every page, not just the rows already loaded.
  useEffect(() => {
    const timer = window.setTimeout(() => setDebouncedSearch(search.trim()), 300);
    return () => window.clearTimeout(timer);
  }, [search]);

  useEffect(() => {
    let alive = true;
    api
      .company()
      .then((fresh) => {
        if (alive) setCompany(fresh);
      })
      .catch(() => {
        /* ReceiptModal retries the live company on open. */
      });
    return () => {
      alive = false;
    };
  }, []);

  const load = useCallback(
    async (f: Filter = filter) => {
      try {
        setLoading(true);
        const rows = await api.documents(f || undefined, PAGE_SIZE, undefined, {
          q: debouncedSearch || undefined,
          from: fromDate || undefined,
          to: toDate || undefined,
        });
        setDocs(rows);
        setHasMore(rows.length === PAGE_SIZE);
      } catch (e) {
        if (!onApiError(e)) notify('Could not load history', 'error');
      } finally {
        setLoading(false);
      }
    },
    [filter, debouncedSearch, fromDate, toDate, notify, onApiError]
  );

  const loadMore = async () => {
    if (loadingMore || !hasMore) return;
    const last = docs[docs.length - 1];
    if (!last?.created_at || !last?.id) return;
    setLoadingMore(true);
    try {
      const rows = await api.documents(filter || undefined, PAGE_SIZE, undefined, {
        q: debouncedSearch || undefined,
        from: fromDate || undefined,
        to: toDate || undefined,
        before: last.created_at,
        beforeId: last.id,
      });
      setDocs((prev) => {
        const seen = new Set(prev.map((d) => d.id));
        return [...prev, ...rows.filter((d) => !seen.has(d.id))];
      });
      setHasMore(rows.length === PAGE_SIZE);
    } catch (e) {
      if (!onApiError(e)) notify('Could not load older documents', 'error');
    } finally {
      setLoadingMore(false);
    }
  };

  useEffect(() => {
    load(filter);
  }, [load, filter]);

  const openDoc = async (d: PosDocument) => {
    try {
      const full = await api.document(d.id);
      setOpen({
        ...full,
        balanceDue: Math.max(Number(full.total) - Number(full.amount_paid), 0),
      });
    } catch (e) {
      if (!onApiError(e)) notify('Could not open receipt', 'error');
    }
  };

  const afterPayment = async (updated: PosDocument) => {
    setPayFor(null);
    notify(`Payment recorded on ${updated.doc_number}`, 'ok');
    await load();
    if (open && open.id === updated.id) {
      try {
        const full = await api.document(updated.id);
        setOpen({
          ...full,
          balanceDue: Math.max(Number(full.total) - Number(full.amount_paid), 0),
        });
      } catch {
        setOpen(null);
      }
    }
  };

  const fmtDate = (t: string): string =>
    !t || Number.isNaN(Date.parse(t))
      ? t || ''
      : new Date(t).toLocaleString('en-GB', {
          hourCycle: 'h23',
          day: '2-digit', month: 'short', year: 'numeric',
          hour: '2-digit', minute: '2-digit',
        });

  // Search is server-side (debounced) so matches span every page.
  const visible = docs;
  const q = debouncedSearch;

  const convert = async (d: PosDocument) => {
    setConvertingId(d.id);
    try {
      const updated = await api.convertToInvoice(d.id, d.doc_type);
      notify(`${d.doc_number} converted to ${updated.doc_number}`, 'ok');
      await load();
    } catch (e) {
      if (!onApiError(e)) notify(e instanceof Error ? e.message : 'Conversion failed', 'error');
    } finally {
      setConvertingId(null);
    }
  };

  const emptyText = q
    ? 'No documents match your search.'
    : filter
      ? `No ${FILTERS.find((f) => f.key === filter)?.label.toLowerCase() ?? 'documents'} yet.`
      : 'No documents yet.';

  return (
    <div className="history-pane">
      <div className="history-head">
        <span className="history-title">SALES &amp; DOCUMENTS</span>
        <div className="history-filters">
          <input
            className="hist-search"
            type="search"
            aria-label="Search documents by number, document ID or customer"
            placeholder="Search number, document ID or customer…"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
          {PRIMARY_FILTERS.map((f) => (
            <button
              key={f.key}
              type="button"
              className={`hist-tab${filter === f.key ? ' on' : ''}`}
              aria-pressed={filter === f.key}
              onClick={() => setFilter(f.key)}
            >
              {f.label}
            </button>
          ))}
          <button
            type="button"
            className={`hist-tab${showMoreFilters ? ' on' : ''}`}
            aria-expanded={showMoreFilters}
            aria-controls="history-more-filters"
            onClick={() => setShowMoreFilters((v) => !v)}
          >
            More filters
          </button>
          <button type="button" className="ghost-btn" onClick={() => load()}>Refresh</button>
        </div>
        {showMoreFilters && (
          <div className="history-filters history-more-filters" id="history-more-filters">
            {SECONDARY_FILTERS.map((f) => (
              <button
                key={f.key}
                type="button"
                className={`hist-tab${filter === f.key ? ' on' : ''}`}
                aria-pressed={filter === f.key}
                onClick={() => setFilter(f.key)}
              >
                {f.label}
              </button>
            ))}
            <label className="history-date-label">
              From
              <input
                type="date"
                aria-label="Documents from date"
                value={fromDate}
                onChange={(e) => setFromDate(e.target.value)}
              />
            </label>
            <label className="history-date-label">
              To
              <input
                type="date"
                aria-label="Documents to date"
                value={toDate}
                onChange={(e) => setToDate(e.target.value)}
              />
            </label>
            {(fromDate || toDate) && (
              <button
                type="button"
                className="ghost-btn"
                onClick={() => {
                  setFromDate('');
                  setToDate('');
                }}
              >
                Clear dates
              </button>
            )}
          </div>
        )}
      </div>

      {loading ? (
        <div className="history-list" role="status" aria-label="Loading sales and documents">
          {Array.from({ length: 5 }, (_, i) => (
            <div className="history-skeleton" key={i} aria-hidden>
              <div className="skeleton sk-line" />
              <div className="skeleton sk-line sk-short" />
            </div>
          ))}
        </div>
      ) : visible.length === 0 ? (
        <div className="empty-note">{emptyText}</div>
      ) : (
        <div className="history-list">
          {visible.map((d) => {
            const due = balanceOf(d);
            const payable = due > 0 && d.status !== 'void';
            const conversion = d.doc_meta?.conversion as { invoiceId?: string } | undefined;
            const convertible =
              ['quotation', 'quote', 'estimate', 'proforma', 'sale'].includes(d.doc_type) &&
              d.status !== 'void' &&
              !conversion?.invoiceId;
            return (
              <div className="history-item" key={d.id}>
                <button className="history-row" onClick={() => openDoc(d)}>
                  <div className="history-row-main">
                    <span className="hr-no">{d.doc_number}</span>
                    {d.doc_type !== 'sale' && (
                      <span className={`hr-tag ${d.doc_type}`}>{d.doc_type}</span>
                    )}
                    <SharedStatusBadge variant="pos" status={d.status} />
                    <span className="hr-amt">{money(d.total, d.currency)}</span>
                    <span className="hr-arrow">›</span>
                  </div>
                  <div className="hr-sub">
                    {payable ? `due ${money(due, d.currency)} • ` : ''}
                    {fmtDate(d.created_at)}
                    {d.cashier_name ? ` • Served by: ${d.cashier_name}` : ''}
                    {d.customer_name ? ` • ${d.customer_name}` : ''}
                  </div>
                </button>
                <div className="hr-actions">
                  {convertible && (
                    <button
                      className="hr-convert"
                      disabled={convertingId === d.id}
                      onClick={() => convert(d)}
                      title="Convert this quote, estimate, proforma or sale into an invoice"
                    >
                      {convertingId === d.id ? '…' : '→ Invoice'}
                    </button>
                  )}
                  {payable && (
                    <button className="hr-pay" onClick={() => setPayFor(d)}>
                      Take payment
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {!loading && docs.length > 0 && (
        <div className="history-foot">
          <span className="muted small" role="status">
            Showing {docs.length} document{docs.length === 1 ? '' : 's'}
            {hasMore ? ' — older documents are one click away' : ''}
          </span>
          {hasMore && (
            <button
              type="button"
              className="ghost-btn"
              onClick={() => void loadMore()}
              disabled={loadingMore}
            >
              {loadingMore ? 'Loading older documents…' : 'Load older documents'}
            </button>
          )}
        </div>
      )}

      {open && (
        <ReceiptModal
          result={{
            id: open.id,
            doc_number: open.doc_number,
            doc_type: open.doc_type,
            status: open.status,
            verify_code: open.verify_code,
            subtotal: Number(open.subtotal),
            discount_pct: Number(open.discount_pct),
            tax_pct: Number(open.tax_pct),
            total: Number(open.total),
            amount_paid: Number(open.amount_paid),
            balanceDue: balanceOf(open),
            items: (open.items || []).map((i) => ({
              description: String(i.description),
              details: Array.isArray(i.details) ? i.details : [],
              price: Number(i.price),
              qty: Number(i.qty),
              lineTotal: Number(i.lineTotal ?? i.line_total ?? i.price * i.qty),
            })),
            payments: (open.payments || []).map((p) => {
              const rawTendered = p.cashTendered ?? (p as { cash_tendered?: unknown }).cash_tendered;
              const rawChange = p.change ?? (p as { change_amount?: unknown }).change_amount;
              return {
                amount: Number(p.amount),
                method: String(p.method),
                reference: p.reference,
                cashTendered: rawTendered == null ? null : Number(rawTendered),
                change: rawChange == null ? null : Number(rawChange),
              };
            }),
            customer_name: open.customer_name || undefined,
          }}
          cashierName={open.cashier_name || '—'}
          company={company}
          date={open.created_at}
          onDone={() => setOpen(null)}
        />
      )}

      {payFor && (
        <PaymentModal
          doc={payFor}
          onCancel={() => setPayFor(null)}
          onSaved={afterPayment}
        />
      )}
    </div>
  );
}
