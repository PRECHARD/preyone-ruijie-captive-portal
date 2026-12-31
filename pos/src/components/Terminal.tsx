import { useEffect, useMemo, useRef, useState } from 'react';
import { api, type Product, type StaffUser, type CheckoutResult, type CompanyProfile } from '../api';
import { productVisual } from '../productVisuals';
import { formatMoney } from '../utils/money';
import { ConfirmDialog, type ConfirmOptions } from './ConfirmDialog';
import CheckoutModal from './CheckoutModal';
import ReceiptModal from './ReceiptModal';
import Icon from './Icon';

interface Props {
  user: StaffUser;
  notify: (msg: string, kind?: 'ok' | 'error') => void;
  onApiError: (e: unknown) => boolean;
  onShiftChanged: () => Promise<void>;
  shiftId?: string | null;
}

type DocType = 'sale' | 'invoice' | 'quotation';

const zig = (n: number, rate: number): string => `ZiG ${(Math.round(n * rate * 100) / 100).toFixed(2)}`;

/** Stock descriptions become one bullet per line/• separator on the receipt. */
function splitDetails(value?: string | null): string[] {
  return String(value || '')
    .split(/\r?\n|\u2022|\u00b7|\u25aa|\u25e6/)
    .map((s) => s.replace(/^\s*(?:[-\u2013\u2014*]|\d+[.)])\s*/, '').trim())
    .filter(Boolean)
    .slice(0, 20);
}

export default function Terminal({ user, notify, onApiError, onShiftChanged, shiftId }: Props) {
  const [products, setProducts] = useState<Product[]>([]);
  const [productsLoading, setProductsLoading] = useState(true);
  const [query, setQuery] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('all');
  const searchRef = useRef<HTMLInputElement | null>(null);
  const [cart, setCart] = useState<CartLineState[]>([]);
  const [docType, setDocType] = useState<DocType>('sale');
  const [custName, setCustName] = useState('');
  const [custPhone, setCustPhone] = useState('');
  const [discountPct, setDiscountPct] = useState('0');
  const [taxPct, setTaxPct] = useState('15.5');
  const [checkoutOpen, setCheckoutOpen] = useState(false);
  const [receipt, setReceipt] = useState<CheckoutResult | null>(null);
  const [company, setCompany] = useState<CompanyProfile | null>(null);
  const [zigRate, setZigRate] = useState<number | null>(null);
  const [clearConfirm, setClearConfirm] = useState<ConfirmOptions | null>(null);

  const currency = company?.currency || 'USD';
  const money = (n: number): string => formatMoney(n, currency);
  // ZiG equivalence is only meaningful for USD-denominated documents.
  const showZig = zigRate !== null && currency.toUpperCase() === 'USD';

  interface CartLineState {
    productId: string | null;
    description: string;
    details: string[];
    price: number;
    qty: number;
    tradeIn: number;
    emoji: string;
    tone: string;
    imageUrl: string | null;
  }

  useEffect(() => {
    api.products()
      .then(setProducts)
      .catch((e) => { if (!onApiError(e)) notify('Could not load products', 'error'); })
      .finally(() => setProductsLoading(false));
  }, [notify, onApiError]);

  useEffect(() => {
    api.company()
      .then(setCompany)
      .catch(() => { /* receipts fall back to defaults */ });
  }, []);

  // Dual-currency display: pull the company's USD→ZiG rate once and show the
  // local-currency equivalent beside every price. All cart maths stay in the
  // document currency (USD); ZiG is display-only.
  useEffect(() => {
    api
      .currencyRates()
      .then((r) => {
        const row =
          r.rates.find((x) => x.base_currency === 'USD' && x.target_currency === 'ZWG') ??
          r.rates.find((x) => x.target_currency === 'ZWG');
        if (row && Number(row.rate) > 0) setZigRate(Number(row.rate));
      })
      .catch(() => { /* dual-currency stays off without a rate */ });
  }, []);

  const categories = useMemo(() => {
    const set = new Set<string>();
    products.forEach((p) => {
      if (p.category) set.add(p.category);
    });
    return ['all', ...Array.from(set).sort()];
  }, [products]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return products.filter((p) => {
      if (categoryFilter !== 'all' && p.category !== categoryFilter) return false;
      if (!q) return true;
      return (
        p.name.toLowerCase().includes(q) ||
        (p.sku || '').toLowerCase().includes(q) ||
        (p.barcode || '').includes(q) ||
        (p.category || '').toLowerCase().includes(q)
      );
    });
  }, [products, query, categoryFilter]);

  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if (e.key === '/' || e.key === 'F2') {
        if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
        // The register stays mounted (hidden) across views: never steal focus
        // while another view is showing.
        const el = searchRef.current;
        if (!el || el.offsetParent === null) return;
        e.preventDefault();
        el.focus();
        el.select();
      }
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, []);

  const addToCart = (p: Product) => {
    setCart((c) => {
      const i = c.findIndex((l) => l.productId === p.id);
      if (i >= 0) {
        const copy = [...c];
        copy[i] = { ...copy[i], qty: copy[i].qty + 1 };
        return copy;
      }
      const visual = productVisual(p);
      return [
        ...c,
        {
          productId: p.id,
          description: p.name,
          details: splitDetails(p.description),
          price: Number(p.price),
          qty: 1,
          tradeIn: 0,
          emoji: visual.emoji,
          tone: visual.tone,
          imageUrl: p.image_url || null,
        },
      ];
    });
  };

  // Scanner support: Enter in search adds exact barcode/SKU match instantly
  const onSearchKey = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key !== 'Enter') return;
    const q = query.trim().toLowerCase();
    if (!q) return;
    const exact = products.find(
      (p) => (p.barcode || '').toLowerCase() === q || (p.sku || '').toLowerCase() === q
    );
    if (exact) {
      addToCart(exact);
      setQuery('');
    }
  };

  const bumpQty = (idx: number, delta: number) => {
    setCart((c) =>
      c
        .map((l, i) => (i === idx ? { ...l, qty: Math.max(0, l.qty + delta) } : l))
        .filter((l) => l.qty > 0)
    );
  };

  const removeLine = (idx: number) => setCart((c) => c.filter((_, i) => i !== idx));

  const setTradeIn = (idx: number, value: string) =>
    setCart((c) =>
      c.map((l, i) =>
        i === idx ? { ...l, tradeIn: Math.max(0, Math.round((Number(value) || 0) * 100) / 100) } : l
      )
    );

  const subtotal = cart.reduce((s, l) => s + l.price * l.qty - (Number(l.tradeIn) || 0), 0);
  const disc = (subtotal * (Number(discountPct) || 0)) / 100;
  const taxPctNum = Number(taxPct) || 0;
  const total = Math.round((subtotal - disc) * 100) / 100;
  const vatIncluded = total > 0 ? Math.round((total * taxPctNum * 100) / (100 + taxPctNum)) / 100 : 0;

  const needsCustomer = docType !== 'sale';
  const canCharge = cart.length > 0 && total >= 0;

  const completeSale = async (
    payments: Array<{
      amount: number;
      method: string;
      reference?: string;
      intentId?: string;
      cashTendered?: number;
      change?: number;
    }>,
    customerNameInput?: string
  ) => {
    const effectiveCustName = customerNameInput || custName.trim();
    try {
      const result = await api.checkout({
        docType,
        channel: 'till',
        customer: effectiveCustName ? { name: effectiveCustName, phone: custPhone.trim() } : undefined,
        items: cart.map((l) => ({
          productId: l.productId,
          description: l.description,
          details: l.details,
          price: l.price,
          qty: l.qty,
          trade_in_figure: Number(l.tradeIn) || 0,
        })),
        payments,
        discountPct: Number(discountPct) || 0,
        taxPct: Number(taxPct) || 0,
      });
      setCheckoutOpen(false);
      setReceipt({
        ...result,
        // Prefer the rows persisted by the server so the receipt shows the
        // same tendered/change values that were recorded in the transaction.
        payments: result.payments?.length ? result.payments : payments,
        customer_name: effectiveCustName || undefined,
        customer_phone: custPhone.trim() || undefined,
      });
      setCart([]);
      setCustName('');
      setCustPhone('');
      setDiscountPct('0');
      setTaxPct('15.5');
      const queued = (result as any).offlineQueued === true || result.status === 'queued_offline';
      notify(queued ? `${result.doc_number} saved offline — will sync when connected` : `${result.doc_number} completed`);
      // Reflect stock decrement immediately so catalogue cards stay in sync
      // with ledger/Pesepay settle (AccountingView also polls /api/accounting).
      if (!queued) {
        api.products().then(setProducts).catch(() => { /* best-effort */ });
      } else {
        // Offline: decrement local stock so counts stay accurate and overselling is blocked.
        setProducts((prev) => prev.map((p) => {
          const sold = cart.filter((l) => l.productId === p.id).reduce((s, l) => s + Number(l.qty || 0), 0);
          if (!sold || !p.track_stock) return p;
          return { ...p, stock_qty: Math.max(0, Number(p.stock_qty || 0) - sold) };
        }));
      }
      // A cash tender opens the physical drawer: log the kick against the
      // shift so the drawer audit trail reconciles with cash-up.
      if (shiftId && payments.some((p) => p.method === 'cash')) {
        api.drawerAudit({ event: 'open', shiftId }).catch(() => { /* audit is best-effort */ });
      }
      await onShiftChanged();
      return result;
    } catch (e) {
      if (!onApiError(e)) notify(e instanceof Error ? e.message : 'Sale failed', 'error');
      throw e;
    }
  };

  return (
    <div className="main-split">
      <section className="catalogue">
        <div className="search-row">
          <input
            ref={searchRef}
            placeholder="Scan barcode or search products… (/ or F2)"
            value={query}
            autoFocus
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={onSearchKey}
          />
          <button
            onClick={() => setQuery('')}
            title="Clear search"
            aria-label="Clear search"
            style={{ padding: '0 1rem' }}
          >
            <Icon name="close" />
          </button>
        </div>
        {productsLoading && filtered.length === 0 ? (
          <div className="product-grid" role="status" aria-label="Loading products">
            {Array.from({ length: 8 }, (_, i) => (
              <div className="p-skeleton" key={i} aria-hidden>
                <div className="skeleton sk-media" />
                <div className="skeleton sk-line" />
                <div className="skeleton sk-line sk-short" />
              </div>
            ))}
          </div>
        ) : filtered.length === 0 ? (
          <div className="empty-note">
            {query.trim()
              ? `No products match “${query.trim()}”.`
              : 'No products yet. Add stock in Stock.'}
          </div>
        ) : (
          <>
            {categories.length > 1 && (
              <div className="category-pills">
                {categories.map((c) => (
                  <button
                    key={c}
                    type="button"
                    className={`category-pill ${categoryFilter === c ? 'on' : ''}`}
                    onClick={() => setCategoryFilter(c)}
                  >
                    {c === 'all' ? 'All' : c}
                  </button>
                ))}
              </div>
            )}
            <div className="product-grid">
            {filtered.map((p) => {
              const low = p.track_stock && Number(p.stock_qty) <= Number(p.low_stock_threshold);
              const visual = productVisual(p);
              return (
                <button
                  className={`product-card p-tone-${visual.tone}`}
                  key={p.id}
                  onClick={() => addToCart(p)}
                  title={p.description || p.name}
                >
                  <span className="p-media">
                    {p.image_url ? (
                      <img src={p.image_url} alt="" loading="lazy" />
                    ) : (
                      <span className="p-glyph" aria-hidden>
                        {visual.emoji}
                      </span>
                    )}
                    {low ? (
                      <span className="p-flag p-flag--low">Low</span>
                    ) : !p.track_stock ? (
                      <span className="p-flag p-flag--service">Service</span>
                    ) : null}
                  </span>
                  <span className="p-body">
                    <span className="p-name">{p.name}</span>
                    {p.description && <span className="p-desc">{p.description}</span>}
                    <span className="p-meta">
                      <span className="p-cat">{p.category || visual.label}</span>
                      <span className={`p-stock ${low ? 'low' : ''}`}>
                        {p.track_stock ? `${Number(p.stock_qty)} in stock` : 'service'}
                      </span>
                    </span>
                    <span className="p-price-row">
                      <span className="p-price">{money(Number(p.price))}</span>
                      {showZig && (
                        <span className="p-zig">≈ {zig(Number(p.price), zigRate!)}</span>
                      )}
                    </span>
                  </span>
                </button>
              );
            })}
          </div>
          </>
        )}
      </section>

      <aside className="cart-pane">
        <div className="cart-head">
          <span>CURRENT SALE</span>
          <button
            className="remove-btn"
            onClick={() => {
              if (cart.length === 0) return;
              setClearConfirm({
                title: 'Clear this sale?',
                message: `${cart.length} line${cart.length === 1 ? '' : 's'} totalling ${money(total)} will be removed from the till. This cannot be undone.`,
                confirmLabel: 'Clear sale',
                tone: 'danger',
                onConfirm: () => setCart([]),
              });
            }}
            title="Clear sale"
            aria-label="Clear sale"
          >
            <Icon name="trash" />
          </button>
        </div>

        <div className="cart-lines">
          {cart.length === 0 ? (
            <div className="empty-note">Tap a product to start</div>
          ) : (
            cart.map((l, idx) => (
              <div className="cart-line" key={`${l.productId}-${idx}`}>
                <span className={`cl-thumb p-tone-${l.tone}`} aria-hidden>
                  {l.imageUrl ? <img src={l.imageUrl} alt="" /> : <span>{l.emoji}</span>}
                </span>
                <div>
                  <div className="cl-name">{l.description}</div>
                  {l.details.length > 0 && (
                    <ul className="cl-details">
                      {l.details.slice(0, 3).map((detail, j) => (
                        <li key={j}>{detail}</li>
                      ))}
                      {l.details.length > 3 && <li>+{l.details.length - 3} more</li>}
                    </ul>
                  )}
                  <div className="cl-price">{money(l.price)} each</div>
                  <label
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: 6,
                      marginTop: 4,
                      fontSize: 11,
                      color: 'var(--muted, #6b7280)',
                    }}
                  >
                    <span>Trade-in</span>
                    <input
                      type="number"
                      min="0"
                      step="0.01"
                      value={l.tradeIn || ''}
                      placeholder="0.00"
                      onChange={(e) => setTradeIn(idx, e.target.value)}
                      style={{
                        width: 76,
                        padding: '2px 6px',
                        borderRadius: 6,
                        border: '1px solid rgba(0,0,0,0.15)',
                        background: 'transparent',
                        color: 'inherit',
                        fontSize: 11,
                      }}
                    />
                  </label>
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                  <button
                    type="button"
                    className="qty-btn"
                    onClick={() => bumpQty(idx, -1)}
                    aria-label={`Decrease quantity of ${l.description}`}
                  >
                    <Icon name="minus" />
                  </button>
                  <span className="qty-val" aria-label={`Quantity ${l.qty}`}>{l.qty}</span>
                  <button
                    type="button"
                    className="qty-btn"
                    onClick={() => bumpQty(idx, 1)}
                    aria-label={`Increase quantity of ${l.description}`}
                  >
                    <Icon name="plus" />
                  </button>
                </div>
                <span className="cl-total">{money(l.price * l.qty - (Number(l.tradeIn) || 0))}</span>
                <button
                  type="button"
                  className="remove-btn"
                  onClick={() => removeLine(idx)}
                  aria-label={`Remove ${l.description} from sale`}
                >
                  <Icon name="close" />
                </button>
              </div>
            ))
          )}
        </div>

        <div className="cart-foot">
          <div className="doc-type-row">
            {(['sale', 'invoice', 'quotation'] as DocType[]).map((t) => (
              <button key={t} className={docType === t ? 'on' : ''} onClick={() => setDocType(t)}>
                {t === 'sale' ? 'Quick Sale' : t === 'invoice' ? 'Invoice' : 'Quotation'}
              </button>
            ))}
          </div>

          <div className="customer-fields">
            <input placeholder="Customer name (optional)" value={custName} onChange={(e) => setCustName(e.target.value)} />
            {needsCustomer && <input placeholder="Phone (optional)" value={custPhone} onChange={(e) => setCustPhone(e.target.value)} />}
          </div>

          <div className="mini-inputs">
            <label>
              DISCOUNT %
              <input type="number" min="0" max="100" value={discountPct} onChange={(e) => setDiscountPct(e.target.value)} />
            </label>
            <label>
              TAX %
              <input type="number" min="0" value={taxPct} onChange={(e) => setTaxPct(e.target.value)} />
            </label>
          </div>

          <div className="tot-row"><span>Subtotal</span><span>{money(subtotal)}</span></div>
          {(Number(discountPct) || 0) > 0 && <div className="tot-row"><span>Discount</span><span>−{money(disc)}</span></div>}
          {taxPctNum > 0 && <div className="tot-row"><span>VAT {taxPctNum}% (INCL.)</span><span>{money(vatIncluded)}</span></div>}
          <div className="tot-row grand"><span>Total</span><span>{money(total)}</span></div>
          {showZig && total > 0 && (
            <div className="tot-row zig-line"><span>Local currency</span><span>≈ {zig(total, zigRate!)}</span></div>
          )}

          <button
            className={`charge-btn${canCharge ? ' ready' : ' empty'}`}
            disabled={!canCharge}
            onClick={() => setCheckoutOpen(true)}
          >
            CHARGE {money(total)}
          </button>
        </div>
      </aside>

      {checkoutOpen && (
        <CheckoutModal
          total={total}
          currency={currency}
          cashierName={user.fullName}
          shiftId={shiftId}
          allowUnpaid={docType !== 'sale'}
          offline={typeof navigator !== 'undefined' ? !navigator.onLine : false}
          onCancel={() => setCheckoutOpen(false)}
          onComplete={completeSale}
        />
      )}

      {clearConfirm && (
        <ConfirmDialog options={clearConfirm} onClose={() => setClearConfirm(null)} />
      )}

      {receipt && (
        <ReceiptModal
          result={receipt}
          cashierName={user.fullName}
          company={company}
          onDone={() => setReceipt(null)}
        />
      )}
    </div>
  );
}
