/**
 * Single source of truth for the invoice A4 page geometry.
 *
 * The browser print stylesheet, the live DocumentSheet measurement and the
 * PDF capture all use these values. Keeping them together prevents the preview
 * from drifting away from the printed/downloaded page.
 */
export const A4_PAGE_WIDTH_MM = 210;
export const A4_PAGE_HEIGHT_MM = 297;

/** Physical printer-safe margin on every side of the A4 sheet. */
export const A4_PAGE_MARGIN_MM = 8;

/** The laid-out sheet is the A4 content box, not the physical paper size. */
export const A4_SHEET_WIDTH_MM = A4_PAGE_WIDTH_MM - A4_PAGE_MARGIN_MM * 2; // 194mm
export const A4_SHEET_HEIGHT_MM = A4_PAGE_HEIGHT_MM - A4_PAGE_MARGIN_MM * 2; // 281mm

/**
 * Printed sheets are a hair shorter than the content box so browser rounding
 * never pushes a trailing blank page.
 */
export const A4_PRINT_SHEET_HEIGHT_MM = A4_SHEET_HEIGHT_MM - 0.4;
