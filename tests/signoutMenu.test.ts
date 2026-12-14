import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const root = join(__dirname, '..');
const read = (rel: string) => readFileSync(join(root, rel), 'utf8');

describe('sign-out visibility', () => {
  it('pins the invoice profile card (with a labelled Sign out) above the fold', () => {
    const sidebar = read('invoice/src/components/Sidebar.tsx');
    expect(sidebar).toContain('profile-signout-label');
    expect(sidebar).toContain('>Sign out</span>');

    const css = read('invoice/src/styles.css');
    // Desktop: the rail clips, the nav scrolls internally, profile stays put.
    expect(css).toMatch(/\.sidebar \{[^}]*overflow: hidden;/);
    expect(css).toMatch(/\.side-nav \{[^}]*overflow-y: auto;/);
    expect(css).toMatch(/\.sidebar > \*:not\(\.side-nav\) \{ flex: none; \}/);
    // Sign out is a labelled button, not a 34px mystery icon.
    expect(css).toMatch(/\.profile-signout \{[^}]*width: auto;/);
    expect(css).toContain('.profile-signout-label');

    // Mobile drawer restores whole-column scrolling.
    const responsive = read('invoice/src/responsive.css');
    expect(responsive).toContain('overflow-y: auto;');
    expect(responsive).toMatch(/\.sidebar \.side-nav \{[^}]*flex: none;/s);
  });

  it('stacks the POS topbar (and its account menu) above page content', () => {
    const css = read('pos/src/styles.css');
    expect(css).toMatch(/\.topbar \{\s*\/\* Stacking context[^}]*position: relative;\s*z-index: var\(--z-topbar, 60\);/);
    expect(css).toContain('.account-menu {');
    expect(css).not.toContain('.topbar { flex-wrap: nowrap; overflow: hidden; }');
  });
});
