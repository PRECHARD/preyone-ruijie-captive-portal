import { describe, expect, it } from 'vitest';
import { formatMoney, money } from '../pos/src/utils/money';

describe('POS money formatter', () => {
  it('keeps the historic USD till look by default', () => {
    expect(formatMoney(10)).toBe('$10.00');
    expect(formatMoney(1234.5)).toBe('$1,234.50');
    expect(money(250)).toBe('$250.00');
  });

  it('renders the tenant currency code instead of a hardcoded $', () => {
    expect(formatMoney(1234.5, 'ZAR')).toContain('ZAR');
    expect(formatMoney(1234.5, 'ZAR')).toContain('1,234.50');
    expect(formatMoney(10, 'eur')).toBe('€10.00');
  });

  it('falls back to a code-prefixed amount for an unusable currency code', () => {
    expect(formatMoney(5, 'US')).toBe('US 5.00');
    expect(formatMoney(5, '')).toBe('$5.00');
    expect(formatMoney(undefined, null)).toBe('$0.00');
  });
});
