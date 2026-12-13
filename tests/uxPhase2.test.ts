import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const root = join(__dirname, '..');
const read = (rel: string) => readFileSync(join(root, rel), 'utf8');

// Phase 2 (2026-12-13) source invariants for the POS/invoice UX upgrade.
// These guard the structural promises of the phase — one login, hash routing,
// SVG iconography and the 12px type floor — against quiet regressions.

describe('POS Phase 2 structure', () => {
  it('has a single consolidated login and no dead duplicate', () => {
    expect(existsSync(join(root, 'pos/src/pages/Login.tsx'))).toBe(false);
    const pinLogin = read('pos/src/components/PinLogin.tsx');
    expect(pinLogin).toContain('compact');
    expect(pinLogin).toContain('/api/admin/auth/login');
    expect(pinLogin).toContain('/api/admin/auth/verify-2fa');
    expect(pinLogin).toContain('Manager sign-in with email instead');
  });

  it('routes by hash and keeps the register mounted across views', () => {
    const app = read('pos/src/App.tsx');
    expect(app).toContain('#/register');
    expect(app).toContain('#/documents');
    expect(app).toContain('#/finance');
    expect(app).toContain('#/settings/');
    expect(app).toContain("aria-hidden={view !== 'home'}");
    expect(app).not.toContain('Invoices &amp; Quotes');
  });

  it('gives till controls a 44px minimum hit area', () => {
    const css = read('pos/src/styles.css');
    expect(css).toMatch(/\.qty-btn, \.remove-btn/);
    expect(css).toMatch(/min-height: 44px/);
  });
});

describe('Invoice Phase 2 structure', () => {
  it('uses SVG icons instead of functional glyphs', () => {
    for (const rel of [
      'invoice/src/App.tsx',
      'invoice/src/payments.tsx',
      'invoice/src/components/UpgradeModal.tsx',
    ]) {
      const src = read(rel);
      for (const glyph of ['✕', '✎', '↻', '＋', '🔒']) {
        expect(src, `${rel} still contains ${glyph}`).not.toContain(glyph);
      }
    }
    expect(read('invoice/src/App.tsx')).toContain("name=\"refresh\"");
  });

  it('keeps a mobile slide-over navigation', () => {
    const sidebar = read('invoice/src/components/Sidebar.tsx');
    expect(sidebar).toContain('mobile-nav-toggle');
    expect(sidebar).toContain("mobileOpen ? ' open' : ''");
    const responsive = read('invoice/src/responsive.css');
    expect(responsive).toContain('.mobile-nav-backdrop');
  });
});

describe('12px type floor', () => {
  // Receipt print-paper and chart-axis labels keep their locked densities;
  // every other screen surface must stay at or above 12px.
  const EXCLUDE = /receipt|\.r-|#receipt|a4-|axis|donut-centre/i;
  const FILES = [
    'pos/src/styles.css',
    'pos/src/responsive.css',
    'pos/src/upgradeCheckout.css',
    'invoice/src/styles.css',
    'invoice/src/dashboard.css',
    'invoice/src/settings.css',
    'invoice/src/accounting.css',
    'invoice/src/clientTenants.css',
    'invoice/src/glass-theme.css',
    'invoice/src/responsive.css',
    'invoice/src/upgradeCheckout.css',
  ];

  it('leaves no screen text below 12px outside the print exclusions', () => {
    const offenders: string[] = [];
    for (const rel of FILES) {
      const css = read(rel);
      const re = /([^{}]+)\{([^{}]*)\}/g;
      let m: RegExpExecArray | null;
      while ((m = re.exec(css)) !== null) {
        const sel = (m[1].trim().split('\n').pop() || '').trim();
        if (EXCLUDE.test(sel)) continue;
        for (const decl of m[2].match(/font-size\s*:\s*([0-9.]+)(rem|px)/g) || []) {
          const v = parseFloat(decl.match(/([0-9.]+)/)![1]);
          const px = decl.includes('px') ? v : v * 16;
          if (px < 12) offenders.push(`${rel}: ${sel} (${px}px)`);
        }
      }
    }
    expect(offenders).toEqual([]);
  });
});
