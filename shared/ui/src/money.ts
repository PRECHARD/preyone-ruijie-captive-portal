/**
 * Currency formatting shared by the POS till and the invoice workspace.
 *
 * Amounts are always stored and calculated as plain numbers in the document
 * currency; these helpers only control display. Two house styles exist:
 *  - `formatMoney` — Intl currency symbol (POS till look: `$250.00`, `R…`).
 *  - `formatMoneyCode` — code-prefixed (invoice look: `USD 250.00`).
 * Unknown/invalid currency codes degrade gracefully instead of throwing.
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

export function formatMoneyCode(value: unknown, currency = 'USD'): string {
  const n = Number(value) || 0;
  const formatted = new Intl.NumberFormat('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(n);
  return `${currency} ${formatted}`;
}
