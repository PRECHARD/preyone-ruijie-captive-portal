/**
 * Thermal roll geometry for the POS receipt.
 *
 * 80mm is the shop standard, but plenty of tills run a 58mm mini printer. The
 * receipt card, browser print sheet, DOM PDF and vector fallback all read this
 * one table so a roll choice can never drift between preview, paper and file.
 */

export type PaperWidth = 58 | 80;

export const PAPER_WIDTHS: readonly PaperWidth[] = [58, 80] as const;

export interface PaperSpec {
  /** Physical roll width in millimetres. */
  widthMm: PaperWidth;
  /** On-screen card width in CSS pixels (96dpi), matching the modal preview. */
  cssWidthPx: number;
  /** Print-only horizontal padding that keeps text off the head's dead zone. */
  printPadding: string;
  /** Extra inset baked into the captured PDF image, per side. */
  pdfMarginMm: number;
  /** Margin used by the vector fallback, per side. */
  vectorMarginMm: number;
  label: string;
  caption: string;
}

export const PAPER: Record<PaperWidth, PaperSpec> = {
  58: {
    widthMm: 58,
    cssWidthPx: 219,
    printPadding: '10px 4mm',
    pdfMarginMm: 4,
    vectorMarginMm: 4,
    label: '58 mm',
    caption: 'Mini thermal roll',
  },
  80: {
    widthMm: 80,
    cssWidthPx: 302,
    printPadding: '10px 6mm',
    pdfMarginMm: 4,
    vectorMarginMm: 6,
    label: '80 mm',
    caption: 'Standard thermal roll',
  },
};

/** Page height for `@page`. Thermal drivers cut the roll; 297mm is a safe A4-ish
 *  envelope Chrome will not silently replace with Letter. */
export const PAPER_PAGE_HEIGHT_MM = 297;

export const PAPER_STORAGE_KEY = 'pos.paper.width';

export function normalizePaperWidth(value: unknown): PaperWidth {
  return Number(value) === 58 ? 58 : 80;
}

export function paperSpec(value: unknown): PaperSpec {
  return PAPER[normalizePaperWidth(value)];
}

/** Remember the roll per device; a blocked localStorage must never break a sale. */
export function loadPaperWidth(storage?: Storage | null): PaperWidth {
  try {
    const store = storage ?? (typeof localStorage === 'undefined' ? null : localStorage);
    return normalizePaperWidth(store?.getItem(PAPER_STORAGE_KEY));
  } catch {
    return 80;
  }
}

export function savePaperWidth(value: PaperWidth, storage?: Storage | null): void {
  try {
    const store = storage ?? (typeof localStorage === 'undefined' ? null : localStorage);
    store?.setItem(PAPER_STORAGE_KEY, String(normalizePaperWidth(value)));
  } catch {
    /* private mode / quota: keep the in-memory choice */
  }
}

export function printPageCss(value: PaperWidth): string {
  const width = normalizePaperWidth(value);
  return `@page { size: ${width}mm ${PAPER_PAGE_HEIGHT_MM}mm; margin: 0; }`;
}

/**
 * Point Chrome's print sheet at the selected roll. The stylesheet ships an
 * 80mm @page for first paint; this runtime rule wins by document order and
 * keeps 58mm receipts from being centred (and clipped) on an 80mm sheet.
 */
export function applyPrintPage(value: PaperWidth, doc: Document | null = typeof document === 'undefined' ? null : document): void {
  if (!doc) return;
  const width = normalizePaperWidth(value);
  let style = doc.getElementById('pos-print-page') as HTMLStyleElement | null;
  if (!style) {
    style = doc.createElement('style');
    style.id = 'pos-print-page';
    doc.head.appendChild(style);
  }
  style.textContent = printPageCss(width);
  doc.documentElement.dataset.paperWidth = String(width);
}
