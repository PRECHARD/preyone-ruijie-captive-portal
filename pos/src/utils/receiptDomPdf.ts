import jsPDF from 'jspdf';
import { getFontEmbedCSS, toCanvas } from 'html-to-image';
import { paperSpec, type PaperWidth } from './paper.ts';

export interface ReceiptCaptureOptions {
  /** Thermal roll the PDF will be printed on. Defaults to the 80mm shop standard. */
  paperWidthMm?: PaperWidth;
}

/**
 * Capture the exact receipt card shown in the modal. Print already targets
 * this same DOM node; using it for PDF too removes any chance of the download
 * drifting from the preview (fonts, wrapping, emerald rules, PAID stamp and
 * the full-width Code 128 strip are all painted by the browser once).
 *
 * The vector generator in receiptPdf.ts remains as a compatibility fallback
 * for callers that have no DOM, so existing integrations are unchanged.
 */
export async function buildReceiptPdfFromElement(
  element: HTMLElement,
  options: ReceiptCaptureOptions = {}
): Promise<jsPDF> {
  const paper = paperSpec(options.paperWidthMm);
  await document.fonts?.ready?.catch(() => undefined);

  const fontEmbedCSS = await withTimeout(getFontEmbedCSS(element), 10_000, 'font embed timeout')
    .catch(() => '');

  const rect = element.getBoundingClientRect();
  const cssWidth = rect.width || element.scrollWidth || 302;

  // ~300 DPI at 80mm roll width keeps the vector barcode path crisp when the
  // SVG is rasterised into the PDF page.
  const pixelRatio = Math.min(4, Math.max(2, 900 / Math.max(cssWidth, 1)));

  // Capture an offscreen clone pinned to margin 0. html-to-image copies the
  // receipt's resolved `margin: 0 auto` into its internal clone; because the
  // receipt is centred in the modal, that resolved left margin shifted the
  // captured image right and clipped the totals column. A clone also avoids
  // visibly moving the live receipt while the PDF is generated.
  const wrapper = document.createElement('div');
  wrapper.style.cssText =
    'position:fixed;left:-10000px;top:0;background:#fff;pointer-events:none;' +
    `width:${cssWidth}px;`;
  const clone = element.cloneNode(true) as HTMLElement;
  clone.removeAttribute('id');
  clone.style.margin = '0';
  clone.style.width = `${cssWidth}px`;
  clone.style.maxWidth = 'none';
  wrapper.appendChild(clone);
  document.body.appendChild(wrapper);
  void clone.offsetWidth; // force the clone's layout before measuring it

  let canvas: HTMLCanvasElement;
  try {
    canvas = await withTimeout(
      toCanvas(clone, {
        pixelRatio,
        backgroundColor: '#ffffff',
        fontEmbedCSS,
        cacheBust: true,
      }),
      45_000,
      'PDF capture timed out. Try again or use Print.'
    );
  } finally {
    wrapper.remove();
  }

  // Thermal paper is not fully printable: most heads have a ~4mm dead zone on
  // each side. Keep the PDF page at the physical roll width (58 or 80mm), but
  // inset the captured receipt so no glyph lands in that dead zone. The
  // receipt's own padding scales down with the image, leaving the first text
  // roughly 6mm from the paper edge on both rolls.
  const pageWidthMm = paper.widthMm;
  const safeMarginMm = paper.pdfMarginMm;
  const contentWidthMm = pageWidthMm - safeMarginMm * 2;
  const contentHeightMm = contentWidthMm * (canvas.height / Math.max(canvas.width, 1));
  const pageHeightMm = contentHeightMm + safeMarginMm * 2;
  const pdf = new jsPDF({ unit: 'mm', format: [pageWidthMm, pageHeightMm], compress: true });
  pdf.addImage(
    canvas.toDataURL('image/png'),
    'PNG',
    safeMarginMm,
    safeMarginMm,
    contentWidthMm,
    contentHeightMm,
    undefined,
    'FAST'
  );
  return pdf;
}

function withTimeout<T>(promise: Promise<T>, ms: number, message: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = window.setTimeout(() => reject(new Error(message)), ms);
    void promise.then(
      (value) => {
        window.clearTimeout(timer);
        resolve(value);
      },
      (error) => {
        window.clearTimeout(timer);
        reject(error);
      }
    );
  });
}
