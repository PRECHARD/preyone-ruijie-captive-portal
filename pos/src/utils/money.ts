/**
 * Single currency-aware money formatter for the POS.
 *
 * Amounts are always stored and calculated as plain numbers in the document
 * currency; this only controls how they are *displayed*. USD stays `$...
 * (the historic till look, including in generated receipt PDFs), any other
 * tenant currency renders with its own symbol/code.
 */
export function formatMoney(value: unknown, currency?: string | null): string {
  const code = String(currency || 'USD').trim().toUpperCase() || 'USD';
  const n = Number(value) || 0;
  try {
    return new Intl.NumberFormat('en-US', {
      style: 'currency',
      currency: code,
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    }).format(n);
  } catch {
    return `${code} ${n.toFixed(2)}`;
  }
}

/** Backwards-friendly alias: `money(amount)` = USD till formatting. */
export const money = formatMoney;
