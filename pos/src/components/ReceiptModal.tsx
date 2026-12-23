import { useCallback, useState, useEffect, useRef } from 'react';
import { api, type CheckoutResult, type CompanyProfile } from '../api';
import { generateReceiptPdf, downloadReceiptPdf, receiptPdfToBlob } from '../utils/receiptPdf';
import { buildReceiptPdfFromElement } from '../utils/receiptDomPdf';
import { code128Bars, verificationBarcodePayload } from '../utils/code128';
import {
  PAPER,
  PAPER_WIDTHS,
  applyPrintPage,
  loadPaperWidth,
  savePaperWidth,
  type PaperWidth,
} from '../utils/paper';
import ReceiptPoweredBy from './ReceiptPoweredBy';
import { formatMoney } from '../utils/money';

/** Bundled wordmark: always available, even when a tenant logo URL is stale. */
const FALLBACK_LOGO = '/Preyone.svg';

/** Blob → data URI, used when canvas rasterisation is unavailable or tainted. */
function blobToDataUri(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('Logo could not be read'));
    reader.readAsDataURL(blob);
  });
}

/**
 * SVGs with only a `viewBox` have no intrinsic pixel size, and Chrome then
 * reports naturalWidth/naturalHeight as 0. Give the tag explicit width/height
 * from the viewBox so the logo can still be measured and drawn.
 */
async function withIntrinsicSize(blob: Blob): Promise<Blob> {
  const isSvg = (blob.type || '').includes('svg');
  if (!isSvg) return blob;
  const text = await blob.text();
  if (/\swidth\s*=/.test(text) && /\sheight\s*=/.test(text)) return blob;
  const viewBox = /viewBox\s*=\s*["']([^"']+)["']/i.exec(text);
  if (!viewBox) return blob;
  const parts = viewBox[1].trim().split(/[\s,]+/).map(Number);
  if (parts.length !== 4 || !(parts[2] > 0) || !(parts[3] > 0)) return blob;
  const patched = text.replace(/<svg\b/i, `<svg width="${parts[2]}" height="${parts[3]}"`);
  return new Blob([patched], { type: 'image/svg+xml' });
}

/** Fetch a logo into a self-contained data URI so print, PDF and share never
 *  depend on a live network request (or on html-to-image re-fetching it). */
async function logoDataUri(url: string): Promise<{ uri: string; w: number; h: number } | null> {
  const res = await fetch(url, { credentials: 'include' });
  if (!res.ok) return null;
  const type = res.headers.get('content-type') || '';
  if (type && !type.startsWith('image/')) return null;
  const blob = await withIntrinsicSize(await res.blob());
  if (blob.type && !blob.type.startsWith('image/')) return null;
  // Decode through a data URI, not a blob: URL. The site CSP allows data:
  // images but (historically) not blob:, and a blocked blob image made the
  // receipt silently drop its logo from the preview, print and PDF.
  const dataUri = await blobToDataUri(blob);
  const img = await new Promise<HTMLImageElement>((resolve, reject) => {
    const el = new Image();
    el.onload = () => resolve(el);
    el.onerror = () => reject(new Error('Logo could not be decoded'));
    el.src = dataUri;
  });
  const nw = img.naturalWidth || img.width || 0;
  const nh = img.naturalHeight || img.height || 0;
  if (!nw || !nh) return null;
  try {
    const scale = Math.min(1, 900 / Math.max(nw, nh));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(nw * scale));
    canvas.height = Math.max(1, Math.round(nh * scale));
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas unavailable');
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    return { uri: canvas.toDataURL('image/png'), w: nw, h: nh };
  } catch {
    // If rasterisation is unavailable, the original data URI is still
    // self-contained, so the receipt keeps its logo either way.
    return { uri: dataUri, w: nw, h: nh };
  }
}

/** Let React commit the logo <img> before a capture or the print dialog. */
function nextPaint(): Promise<void> {
  return new Promise((resolve) => {
    requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
  });
}

/** Vector Code 128 strip: no image rasterisation, so thermal prints stay sharp. */
function ReceiptBarcode({ code }: { code: string }) {
  const payload = verificationBarcodePayload(code);
  const bars = payload ? code128Bars(payload) : '';
  if (!bars) return null;

  // Quiet zones are counted in modules (>=10x the narrowest bar).
  const quiet = 12;
  const units = bars.length + quiet * 2;
  let path = '';
  for (let i = 0; i < bars.length; i++) {
    if (bars[i] === '1') path += `M${i + quiet} 0h1v40h-1z`;
  }

  return (
    <div className="r-verify-strip" aria-label={`Verification barcode ${code}`}>
      <svg
        className="r-barcode"
        viewBox={`0 0 ${units} 40`}
        preserveAspectRatio="none"
        shapeRendering="crispEdges"
        role="img"
      >
        <path d={path} fill="#0f172a" />
      </svg>
      <div className="r-barcode-label">SCAN TO VERIFY • preyone.com/verify</div>
    </div>
  );
}

export default function ReceiptModal({
  result,
  cashierName,
  company,
  onDone,
  date,
}: {
  result: CheckoutResult;
  cashierName: string;
  company?: CompanyProfile | null;
  onDone: () => void;
  date?: string;
}) {
  const [logo, setLogo] = useState<{ uri: string; w: number; h: number } | null>(null);
  const [logoFailed, setLogoFailed] = useState(false);
  const [pdfError, setPdfError] = useState('');
  const [paper, setPaper] = useState<PaperWidth>(() => loadPaperWidth());
  const [liveCompany, setLiveCompany] = useState<CompanyProfile | null>(company ?? null);
  const receiptRef = useRef<HTMLDivElement>(null);
  const logoTask = useRef<Promise<void>>(Promise.resolve());

  // Re-read the company on every receipt open. Settings & Branding can change
  // while a till is logged in; the receipt must never print yesterday's logo
  // or footer.
  useEffect(() => {
    let alive = true;
    api
      .company()
      .then((fresh) => {
        if (alive) setLiveCompany(fresh);
      })
      .catch(() => {
        if (alive && company) setLiveCompany(company);
      });
    return () => {
      alive = false;
    };
  }, [company]);

  const branded = liveCompany?.branding;
  const brandName = branded?.name || liveCompany?.name || 'Receipt';
  const brandTagline = branded?.tagline || liveCompany?.tagline || '';
  const brandPhone = branded?.phone || liveCompany?.support_phone || '';
  const brandEmail = branded?.email || liveCompany?.email || '';
  const brandWebsite = branded?.website || liveCompany?.website || '';
  const brandAddress = branded?.address || liveCompany?.address || '';
  const brandTaxLine = [
    branded?.taxId ? `VAT: ${branded.taxId}` : '',
    branded?.registrationNumber ? `Reg: ${branded.registrationNumber}` : '',
  ]
    .filter(Boolean)
    .join(' · ');
  const brandFooter = branded?.footerText || liveCompany?.receipt_footer || '';
  const currencyCode = String(liveCompany?.currency || 'USD').trim().toUpperCase() || 'USD';
  const money = (n: number): string => formatMoney(n, currencyCode);
  const receiptLogo =
    typeof branded?.receipt?.logoUrl === 'string' && branded.receipt.logoUrl.trim()
      ? branded.receipt.logoUrl.trim()
      : '';
  const logoUrl =
    receiptLogo ||
    branded?.logoUrl ||
    liveCompany?.logo_url ||
    (liveCompany?.logo_path ? `/images/${liveCompany.logo_path}` : FALLBACK_LOGO);

  // Every print surface uses the selected roll: the card, the @page sheet, the
  // captured PDF and the vector fallback all follow this one choice.
  useEffect(() => {
    applyPrintPage(paper);
    savePaperWidth(paper);
  }, [paper]);

  // Resolve the tenant logo, then the bundled wordmark. A stale logo URL used
  // to leave the receipt, PDF and WhatsApp share without any mark at all.
  useEffect(() => {
    let alive = true;
    setLogo(null);
    setLogoFailed(false);
    const candidates = Array.from(new Set([logoUrl, FALLBACK_LOGO].filter(Boolean)));
    const task = (async () => {
      for (const url of candidates) {
        const loaded = await logoDataUri(url).catch(() => null);
        if (!alive) return;
        if (loaded) {
          setLogo(loaded);
          return;
        }
      }
      if (alive) setLogoFailed(true);
    })();
    logoTask.current = task;
    return () => {
      alive = false;
    };
  }, [logoUrl]);

  // Wait for the logo task and one paint so the data URI is really in the DOM
  // before the PDF capture or the browser print snapshot runs.
  const settleLogo = useCallback(async () => {
    await Promise.race([
      logoTask.current,
      new Promise<void>((resolve) => window.setTimeout(resolve, 5000)),
    ]).catch(() => undefined);
    await nextPaint();
    // Also wait for the <img> actually rendered in the receipt (which may be
    // the direct tenant URL while the data-URI task runs) so the print snapshot
    // and DOM-captured PDF never race the logo decode.
    const element = receiptRef.current;
    if (element) {
      await Promise.all(
        Array.from(element.querySelectorAll('img')).map((img) =>
          img.decode ? img.decode().catch(() => undefined) : Promise.resolve()
        )
      );
    }
  }, []);

  const nowFmt = () =>
    new Date().toLocaleString('en-GB', {
      hourCycle: 'h23',
      day: '2-digit', month: 'short', year: 'numeric',
      hour: '2-digit', minute: '2-digit',
    });
  const when = date && !Number.isNaN(Date.parse(date))
    ? new Date(date).toLocaleString('en-GB', {
        hourCycle: 'h23',
        day: '2-digit', month: 'short', year: 'numeric',
        hour: '2-digit', minute: '2-digit',
      })
    : nowFmt();

  const title =
    result.doc_type === 'invoice'
      ? 'INVOICE'
      : result.doc_type === 'quotation'
        ? 'QUOTATION'
        : 'RECEIPT';

  // New rows carry cash_tendered/change_amount from checkout. Older rows
  // only have `amount`, so fall back to treating that as the cash handed over.
  const cashParts = (result.payments || []).filter((p) => p.method === 'cash');
  const cashTendered = Math.round(
    cashParts.reduce((sum, p) => sum + Number(p.cashTendered ?? p.amount), 0) * 100
  ) / 100;
  const change = Math.round(
    cashParts.reduce((sum, p) => {
      const tendered = Number(p.cashTendered ?? p.amount);
      return sum + Number(p.change ?? Math.max(0, tendered - Number(p.amount)));
    }, 0) * 100
  ) / 100;

  const getPdfDoc = useCallback(async () => {
    // Print targets this exact DOM node. Capture it for PDF too so the saved
    // file matches the modal card rather than a parallel vector layout.
    await settleLogo();
    const element = receiptRef.current;
    if (element) {
      try {
        return await buildReceiptPdfFromElement(element, { paperWidthMm: paper });
      } catch (e) {
        console.error('Exact receipt capture failed; using vector fallback:', e);
        setPdfError('Showing the printable vector receipt; the preview capture was unavailable.');
      }
    }
    // If the data-URI task has not produced a logo, resolve it here so the
    // vector fallback still draws the tenant mark instead of an empty header.
    const resolvedLogo = logo ?? (await logoDataUri(logoUrl).catch(() => null));
    return generateReceiptPdf({
      docNumber: result.doc_number,
      docType: result.doc_type,
      verifyCode: result.verify_code || undefined,
      date: when,
      customerName: result.customer_name,
      cashierName,
      items: result.items.map((i) => ({
        description: String(i.description),
        details: Array.isArray(i.details) ? i.details : [],
        qty: Number(i.qty),
        price: Number(i.price),
        lineTotal: Number(i.lineTotal),
        trade_in_figure: Number(i.trade_in_figure) || 0,
      })),
      subtotal: Number(result.subtotal),
      discountPct: Number(result.discount_pct),
      taxPct: Number(result.tax_pct),
      total: Number(result.total),
      cashTendered,
      change,
      balanceDue: Number(result.balanceDue),
      amountPaid: Number(result.amount_paid),
      payments: (result.payments || []).map((p) => ({ amount: Number(p.amount), method: String(p.method) })),
      company: {
        name: brandName,
        phone: brandPhone,
        website: brandWebsite,
        email: brandEmail,
        address: brandAddress,
        taxId: branded?.taxId || '',
        registrationNumber: branded?.registrationNumber || '',
        tagline: brandTagline,
        footerText: brandFooter,
        currency: currencyCode,
      },
      logoDataUri: resolvedLogo?.uri,
      logoNatural: resolvedLogo ? { w: resolvedLogo.w, h: resolvedLogo.h } : undefined,
      paperWidthMm: paper,
    });
  }, [
    result,
    when,
    cashierName,
    cashTendered,
    change,
    brandName,
    brandPhone,
    brandWebsite,
    brandEmail,
    brandAddress,
    brandTaxLine,
    brandTagline,
    brandFooter,
    branded,
    logo,
    logoUrl,
    paper,
    settleLogo,
    currencyCode,
  ]);

  const downloadPdf = async () => {
    setPdfError('');
    try {
      const doc = await getPdfDoc();
      downloadReceiptPdf(doc, `${result.doc_number}.pdf`);
    } catch (e) {
      console.error('PDF download failed:', e);
      setPdfError('Could not generate the PDF. Please try again.');
    }
  };

  const printReceipt = async () => {
    // The logo must be in the DOM before the print snapshot is taken.
    await settleLogo();
    // Native Android APK bridges thermal printing through window.AndroidPOS.
    // Extra keys are additive: older bridges ignore paperWidthMm.
    const bridge = (window as { AndroidPOS?: { printReceipt?: (json: string) => void } }).AndroidPOS;
    if (bridge?.printReceipt) {
      try {
        // Include the resolved branding/logo so the native printer can draw the
        // same header as the preview. Older bridges ignore the extra keys.
        bridge.printReceipt(
          JSON.stringify({
            ...result,
            paperWidthMm: paper,
            logoUrl,
            logoDataUri: logo?.uri || null,
            company: {
              name: brandName,
              tagline: brandTagline,
              address: brandAddress,
              phone: brandPhone,
              email: brandEmail,
              website: brandWebsite,
              taxId: branded?.taxId || '',
              registrationNumber: branded?.registrationNumber || '',
              footerText: brandFooter,
            },
          })
        );
      } catch (e) {
        console.error('Native print failed:', e);
        window.print();
      }
      return;
    }
    window.print();
  };

  const shareWhatsApp = async () => {
    setPdfError('');
    try {
      const doc = await getPdfDoc();
      const blob = receiptPdfToBlob(doc);

      if (navigator.share) {
        try {
          const file = new File([blob], `${result.doc_number}.pdf`, { type: 'application/pdf' });
          if (navigator.canShare?.({ files: [file] })) {
            await navigator.share({
              files: [file],
              text: `${brandName} — ${title} ${result.doc_number}`,
            });
            return;
          }
        } catch {
          // user cancelled, fall through
        }
      }

      downloadReceiptPdf(doc, `${result.doc_number}.pdf`);
      const msg = encodeURIComponent(
        `${brandName} — ${title} ${result.doc_number}\n` +
        `Total: ${money(result.total)}\n` +
        (result.balanceDue > 0 ? `Balance due: ${money(result.balanceDue)}` : 'PAID IN FULL') +
        `\n\nPDF receipt downloaded — please attach it.`
      );
      window.open(`https://wa.me/?text=${msg}`, '_blank');
    } catch (e) {
      console.error('WhatsApp share failed:', e);
      setPdfError('Could not generate the PDF. Please try again.');
    }
  };

  return (
    <div className="modal-backdrop receipt-studio-backdrop">
      <div className="modal-card receipt-studio">
        <header className="studio-head">
          <div>
            <span className="studio-eyebrow">Print studio</span>
            <h3 className="studio-title">
              {title} · {result.doc_number}
            </h3>
            <p className="studio-sub">
              Exact preview · {PAPER[paper].label} {PAPER[paper].caption.toLowerCase()}
            </p>
          </div>
          <span className="studio-chip">{PAPER[paper].label}</span>
        </header>

        <div className="studio-paper" role="group" aria-label="Receipt paper width">
          {PAPER_WIDTHS.map((width) => (
            <button
              key={width}
              type="button"
              aria-pressed={paper === width}
              className={`studio-paper-option${paper === width ? ' is-on' : ''}`}
              onClick={() => setPaper(width)}
            >
              <strong>{PAPER[width].label}</strong>
              <span>{PAPER[width].caption}</span>
            </button>
          ))}
        </div>

        <div className="studio-stage">
          <div className="studio-roll">
            <div
              id="receipt-print-area"
              ref={receiptRef}
              className="receipt-paper"
              data-paper={paper}
            >
          {/* Compact emerald store header */}
          <div className="receipt-center receipt-header">
            <div className="receipt-top-rule" />
            {!logoFailed && (
              <img
                // Prefer the self-contained data URI (print/PDF safe). Until
                // it resolves — or if the pipeline is unavailable — show the
                // resolved tenant URL directly, falling back to the bundled
                // wordmark. This guarantees the preview always has a mark.
                src={logo?.uri || logoUrl}
                alt={`${brandName} logo`}
                className="receipt-logo"
                style={{ height: 24, maxWidth: 140, width: 'auto', objectFit: 'contain', margin: '0 auto 3px', display: 'block' }}
                onError={(e) => {
                  const el = e.currentTarget;
                  if (el.dataset.fallback === '1') {
                    setLogoFailed(true);
                    return;
                  }
                  el.dataset.fallback = '1';
                  el.src = FALLBACK_LOGO;
                }}
              />
            )}
            <div className="receipt-brand">{brandName.toUpperCase()}</div>
            <div className="receipt-accent" />
            {brandTagline && <div className="receipt-subbrand receipt-tagline">{brandTagline}</div>}
            <div className="receipt-muted">{brandEmail}</div>
            <div className="receipt-muted">{[brandPhone, brandWebsite].filter(Boolean).join(' · ')}</div>
            {brandAddress && <div className="receipt-muted receipt-reserve">{brandAddress}</div>}
            {brandTaxLine && <div className="receipt-muted receipt-reserve">{brandTaxLine}</div>}
          </div>
          <hr className="r-rule" />

          {/* Document Info */}
          <table className="r-table r-meta">
            <tbody>
              <tr><td>{title} #</td><td className="r-num"><strong>{result.doc_number}</strong></td></tr>
              <tr><td>Date</td><td className="r-num">{when}</td></tr>
              {result.customer_name && (
                <tr><td>Customer</td><td className="r-num">{result.customer_name}</td></tr>
              )}
              <tr><td>Served by</td><td className="r-num">{cashierName}</td></tr>
            </tbody>
          </table>
          <hr className="r-rule" />

          {/* Items */}
          <table className="r-table">
            <tbody>
              {result.items.map((i, idx) => (
                <tr key={idx}>
                  <td>
                    <span className="r-item-name">{i.description}</span>
                    {(i.details || []).length > 0 && (
                      <ul className="r-details">
                        {(i.details || []).map((d, j) => (
                          <li key={j}>{d}</li>
                        ))}
                      </ul>
                    )}
                  </td>
                  <td className="r-num">
                    <span>{money(i.lineTotal)}</span>
                    <span className="r-item-qty">{i.qty} × {money(i.price)}</span>
                    {Number(i.trade_in_figure) > 0 && (
                      <span className="r-item-qty" style={{ color: '#b91c1c' }}>
                        Trade-in −{money(Number(i.trade_in_figure))}
                      </span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <hr className="r-rule" />

          {/* Totals */}
          <table className="r-table r-totals">
            <tbody>
              <tr><td>Subtotal</td><td className="r-num">{money(result.subtotal)}</td></tr>
              {result.discount_pct > 0 && (
                <tr><td>Discount ({result.discount_pct}%)</td><td className="r-num">−{money((result.subtotal * result.discount_pct) / 100)}</td></tr>
              )}
              {result.tax_pct > 0 && (
                <tr><td>VAT ({result.tax_pct}%) incl.</td><td className="r-num">{money((Number(result.total) * Number(result.tax_pct)) / (100 + Number(result.tax_pct)))}</td></tr>
              )}
              <tr><td className="r-grand">TOTAL</td><td className="r-num r-grand">{money(result.total)}</td></tr>
            </tbody>
          </table>
          <hr className="r-rule" />

          {/* Payment Summary */}
          <div className="receipt-center">
            {result.balanceDue > 0 ? (
              <>
                <strong>BALANCE DUE: {money(result.balanceDue)}</strong>
                <br />
                <span className="receipt-muted">Paid so far: {money(result.amount_paid)}</span>
              </>
            ) : (
              <>
                <div className="r-paid-row">
                  <span className="r-paid-pill">PAID</span>
                </div>
                {cashTendered > 0 && (
                  <>
                    <br />
                    <span className="r-paid-cash">
                      Cash Tendered: {money(cashTendered)}
                    </span>
                    {change > 0 && (
                      <>
                        <br />
                        <span style={{ fontWeight: 700, fontSize: '12px' }}>
                          Change: {money(change)}
                        </span>
                      </>
                    )}
                  </>
                )}
                {result.payments && result.payments.length > 1 && (
                  <>
                    <br />
                    <span className="receipt-muted" style={{ fontSize: '9px' }}>
                      {result.payments.map((p) => `${p.method}: ${money(p.amount)}`).join(' + ')}
                    </span>
                  </>
                )}
              </>
            )}
          </div>
          <hr className="r-rule" />

          {/* Short thank-you directly above the full-width verification strip */}
          <div className="r-thanks">{brandFooter || 'THANKS FOR YOUR PURCHASE'}</div>
          <ReceiptPoweredBy website={brandWebsite} />
          {result.verify_code && <ReceiptBarcode code={result.verify_code} />}
            </div>
          </div>
        </div>

        {pdfError && <div className="err-msg" style={{ marginTop: 8 }}>{pdfError}</div>}

        <div className="receipt-actions studio-actions">
          <button className="studio-print" onClick={() => void printReceipt()}>
            Print
          </button>
          <button onClick={() => void downloadPdf()}>Download PDF</button>
          <button onClick={shareWhatsApp}>WhatsApp PDF</button>
        </div>
        <p className="studio-hint">
          Prints on {PAPER[paper].label} paper. This till remembers the roll you pick.
        </p>
        <button className="primary-btn" onClick={onDone}>New sale</button>
      </div>
    </div>
  );
}
