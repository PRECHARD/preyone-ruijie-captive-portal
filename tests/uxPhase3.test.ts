import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  countsForTotal,
  denominationTotal,
} from '../pos/src/components/DenominationCounter';

const root = join(__dirname, '..');
const read = (rel: string) => readFileSync(join(root, rel), 'utf8');

describe('POS Phase 3 fixes + structure', () => {
  it('does not clip the account menu inside the topbar', () => {
    const css = read('pos/src/styles.css');
    expect(css).toContain('.topbar { flex-wrap: nowrap; overflow: visible; }');
    expect(css).not.toContain('.topbar { flex-wrap: nowrap; overflow: hidden; }');
  });

  it('renders connectivity as a quiet sync pill, not an uppercase chip', () => {
    const src = read('pos/src/components/CloudSyncIndicator.tsx');
    expect(src).toContain('sync-pill');
    expect(src).toContain('Synced');
    expect(src).not.toContain('SYNCED');
    expect(src).not.toContain('sync-chip');
    const css = read('pos/src/styles.css');
    expect(css).toContain('.sync-pill.on');
    expect(css).not.toContain('.sync-chip { font-size: 0;');
  });

  it('self-hosts fonts with no third-party @import', () => {
    const css = read('pos/src/styles.css');
    expect(css).not.toContain('fonts.googleapis.com');
    expect(css).toContain("font-family: 'Inter'");
    expect(css).toContain("font-family: 'JetBrains Mono'");
    expect(existsSync(join(root, 'pos/public/fonts/Inter-400.woff2'))).toBe(true);
    expect(existsSync(join(root, 'pos/public/fonts/JetBrainsMono-400.woff2'))).toBe(true);
    expect(read('pos/index.html')).toContain('/fonts/Inter-400.woff2');
  });

  it('purges the dead login CSS', () => {
    expect(read('pos/src/styles.css')).not.toContain('.auth-shell');
    expect(read('pos/src/light.css')).not.toContain('.auth-shell');
  });

  it('paginates history with a collapsed secondary filter row', () => {
    const history = read('pos/src/components/HistoryView.tsx');
    expect(history).toContain('Load older documents');
    expect(history).toContain('More filters');
    expect(history).toContain('beforeId');
    expect(read('pos/src/api.ts')).toContain('beforeId');
  });

  it('counts shift cash by denomination and explains variance', () => {
    expect(read('pos/src/components/ShiftGate.tsx')).toContain('DenominationCounter');
    expect(read('pos/src/components/XReportModal.tsx')).toContain('DenominationCounter');
    expect(read('pos/src/components/XReportModal.tsx')).toContain('balances exactly');
    expect(denominationTotal({ 100: '2', 5: '1', 1: '3' })).toBe(208);
    expect(countsForTotal(200)).toEqual({ 100: '2' });
    expect(countsForTotal(87)).toEqual({ 50: '1', 20: '1', 10: '1', 5: '1', 2: '1' });
  });

  it('is honest about being offline', () => {
    expect(read('pos/src/App.tsx')).toContain('offline-banner');
    expect(existsSync(join(root, 'docs/ux-offline-decision.md'))).toBe(true);
  });

  it('loads design tokens before the component styles in both apps', () => {
    for (const [main, tokens] of [
      ['pos/src/main.tsx', 'pos/src/tokens.css'],
      ['invoice/src/main.tsx', 'invoice/src/tokens.css'],
    ] as const) {
      expect(existsSync(join(root, tokens))).toBe(true);
      const src = read(main);
      expect(src.indexOf("import './tokens.css'")).toBeLessThan(src.indexOf("import './styles.css'"));
    }
  });
});

describe('Invoice Phase 3 structure', () => {
  it('ships a Ctrl+K command palette', () => {
    expect(existsSync(join(root, 'invoice/src/components/CommandPalette.tsx'))).toBe(true);
    const palette = read('invoice/src/components/CommandPalette.tsx');
    expect(palette).toContain('aria-label="Command palette"');
    expect(palette).toContain("event.key === 'ArrowDown'");
    const app = read('invoice/src/App.tsx');
    expect(app).toContain("event.key.toLowerCase() === 'k'");
    expect(app).toContain('CommandPalette');
  });

  it('syncs register filters to the URL and persists saved views', () => {
    const app = read('invoice/src/App.tsx');
    expect(app).toContain('filtersToSearch');
    expect(app).toContain('invoice_saved_views');
    expect(app).toContain('Save current view');
    expect(app).toContain('applySavedView');
  });
});
