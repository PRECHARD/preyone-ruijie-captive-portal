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

  it('renders the invoice profile card as a two-row account card', () => {
    const sidebar = read('invoice/src/components/Sidebar.tsx');
    expect(sidebar).toContain('profile-main');
    expect(sidebar).toContain('profile-card-foot');
    expect(sidebar).toContain('profile-skeleton-foot');

    const css = read('invoice/src/styles.css');
    // Role hairline + layered glass + gradient avatar + dotted role badge.
    expect(css).toContain('.profile-card::before');
    expect(css).toMatch(/\.profile-avatar \{[^}]*width: 48px;/s);
    expect(css).toMatch(/\.profile-avatar \{[^}]*linear-gradient\(/s);
    expect(css).toContain('.role-badge::before');
    expect(css).toContain('.profile-card-foot');
    // Long names/emails must truncate inside the card, never overflow it.
    expect(css).toMatch(/\.profile-id \{[^}]*align-items: stretch;/s);
    expect(css).toMatch(/\.profile-email \{[^}]*max-width: 100%;/s);

    const light = read('invoice/src/light.css');
    expect(light).toMatch(/\.profile-card \{[^}]*radial-gradient/s);
  });

  it('places an icon-only day/night toggle inside the profile card footer', () => {
    const sidebar = read('invoice/src/components/Sidebar.tsx');
    // The old standalone Appearance block is gone; no visible label remains.
    expect(sidebar).not.toContain('sidebar-appearance');
    expect(sidebar).not.toContain('Appearance');

    // Profile card is dropped to the very bottom of the rail, below the footer.
    const footerAt = sidebar.indexOf('className="sidebar-footer"');
    const cardAt = sidebar.indexOf('profile-card profile-card--${tone}');
    expect(footerAt).toBeGreaterThan(-1);
    expect(cardAt).toBeGreaterThan(footerAt);

    // Icon-only toggle sits strictly between the role badge and Sign out.
    const foot = sidebar.slice(sidebar.indexOf('className="profile-card-foot"', cardAt));
    const badgeAt = foot.indexOf('role-badge');
    const toggleAt = foot.indexOf('<ThemeToggle className="profile-theme-toggle" />');
    const signOutAt = foot.indexOf('profile-signout');
    expect(badgeAt).toBeGreaterThan(-1);
    expect(toggleAt).toBeGreaterThan(badgeAt);
    expect(signOutAt).toBeGreaterThan(toggleAt);
    // Toggle carries no text label of its own (aria-label/title only).
    expect(foot.slice(toggleAt, foot.indexOf('</ThemeToggle>') > -1 ? foot.indexOf('</ThemeToggle>') : foot.indexOf('/>', toggleAt) + 2))
      .not.toMatch(/>[^<\s][^<]*</);

    const css = read('invoice/src/styles.css');
    expect(css).not.toContain('.sidebar-appearance');
    expect(css).toMatch(/\.profile-card \.profile-theme-toggle \{[^}]*margin-inline: auto;/s);
    expect(css).toMatch(/\.profile-card-foot \{[^}]*display: flex;[^}]*min-width: 0;/s);

    // Sun in light mode, moon in dark mode.
    const toggle = read('shared/ui/src/ThemeToggle.tsx');
    expect(toggle).toContain('theme-toggle--${mode}');
    expect(toggle).toContain('theme-toggle-icon--sun');
    expect(toggle).toContain('theme-toggle-icon--moon');
    expect(toggle).not.toMatch(/>\s*(Sun|Moon|Light|Dark)\s*</);
    const tokens = read('shared/ui/src/tokens.css');
    expect(tokens).toMatch(/\.theme-toggle--light \.theme-toggle-icon--sun,\s*\.theme-toggle--dark \.theme-toggle-icon--moon \{\s*opacity: 1;/s);
    expect(tokens).toMatch(/\.theme-toggle--light \.theme-toggle-icon--moon \{ opacity: 0;/);
    expect(tokens).toMatch(/\.theme-toggle--dark \.theme-toggle-icon--sun \{ opacity: 0;/);
  });

  it('stacks the POS topbar (and its account menu) above page content', () => {
    const css = read('pos/src/styles.css');
    expect(css).toMatch(/\.topbar \{\s*\/\* Stacking context[^}]*position: relative;\s*z-index: var\(--z-topbar, 60\);/);
    expect(css).toContain('.account-menu {');
    expect(css).not.toContain('.topbar { flex-wrap: nowrap; overflow: hidden; }');
  });
});
