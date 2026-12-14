import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const root = join(__dirname, '..');
const read = (rel: string) => readFileSync(join(root, rel), 'utf8');

describe('invoice brand + responsive nav', () => {
  it('keeps "Invoicing & Finance" inside the brand box at the 12px floor', () => {
    const css = read('invoice/src/styles.css');
    const sub = /\.brand-sub \{([^}]*)\}/.exec(css)?.[1] || '';
    expect(sub).toContain('font-size: 12px');
    // Wide tracking (0.18em) overflowed the 264px rail beside the mark.
    expect(sub).toMatch(/letter-spacing: 0\.0[0-9]em/);
    expect(sub).not.toContain('letter-spacing: 0.18em');
    expect(sub).toContain('text-overflow: ellipsis');
    expect(css).toMatch(/\.brand-tile \{\s*width: 36px;/);
  });

  it('lays the mobile drawer out as a column, not the stacked rail row', () => {
    const responsive = read('invoice/src/responsive.css');
    // The drawer block must undo styles.css @media980 row layout.
    expect(responsive).toContain('.sidebar .side-nav {');
    expect(responsive).toContain('flex-direction: column;');
    expect(responsive).toContain('.sidebar .side-group-head { display: flex; }');
    expect(responsive).toContain('.sidebar .sidebar-footer { display: block; }');
    expect(responsive).toContain('.sidebar .nav-item::before {');
    // Whole-drawer scrolling on mobile (desktop pins the profile card).
    expect(responsive).toMatch(/\.sidebar \{[^}]*overflow-y: auto;/s);
  });
});
