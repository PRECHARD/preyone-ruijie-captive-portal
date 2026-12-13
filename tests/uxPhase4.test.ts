import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const root = join(__dirname, '..');
const read = (rel: string) => readFileSync(join(root, rel), 'utf8');

const SHARED_FILES = [
  'shared/ui/package.json',
  'shared/ui/src/index.ts',
  'shared/ui/src/tokens.css',
  'shared/ui/src/money.ts',
  'shared/ui/src/cashAmounts.ts',
  'shared/ui/src/themeMode.ts',
  'shared/ui/src/Icon.tsx',
  'shared/ui/src/Modal.tsx',
  'shared/ui/src/ConfirmDialog.tsx',
  'shared/ui/src/ThemeToggle.tsx',
  'shared/ui/src/Toast.tsx',
  'shared/ui/src/StatusBadge.tsx',
  'shared/ui/src/Button.tsx',
  'shared/ui/src/Input.tsx',
];

describe('@preyone/ui shared package', () => {
  it('ships every primitive from one source', () => {
    for (const rel of SHARED_FILES) {
      expect(existsSync(join(root, rel)), rel).toBe(true);
    }
    const barrel = read('shared/ui/src/index.ts');
    for (const name of ['Icon', 'Modal', 'ConfirmDialog', 'ThemeToggle', 'Toast', 'StatusBadge', 'Button', 'Input']) {
      expect(barrel).toContain(name);
    }
  });

  it('is consumed through thin per-app shims, not copies', () => {
    const shims = [
      'pos/src/components/Modal.tsx',
      'pos/src/components/Icon.tsx',
      'pos/src/components/ConfirmDialog.tsx',
      'pos/src/components/ThemeToggle.tsx',
      'pos/src/utils/money.ts',
      'pos/src/utils/cashAmounts.ts',
      'pos/src/themeMode.ts',
      'invoice/src/components/Modal.tsx',
      'invoice/src/components/Icon.tsx',
      'invoice/src/ConfirmDialog.tsx',
      'invoice/src/components/ThemeToggle.tsx',
      'invoice/src/themeMode.ts',
      'invoice/src/cashAmounts.ts',
    ];
    for (const rel of shims) {
      const src = read(rel);
      expect(src, rel).toContain('shared/ui/src/');
      // A shim stays thin: no component implementations left behind.
      expect(src.length, rel).toBeLessThan(900);
    }
  });

  it('pins react resolution for shared files in both build configs', () => {
    for (const rel of ['pos/vite.config.ts', 'invoice/vite.config.ts', 'pos/tsconfig.json', 'invoice/tsconfig.json']) {
      const src = read(rel);
      expect(src, rel).toContain('@preyone/ui');
      expect(src, rel).toContain('react/jsx-runtime');
    }
  });

  it('is adopted by call sites in both apps', () => {
    expect(read('pos/src/App.tsx')).toContain('shared/ui/src/Toast');
    expect(read('pos/src/components/HistoryView.tsx')).toContain('shared/ui/src/StatusBadge');
    expect(read('pos/src/components/PinLogin.tsx')).toContain('shared/ui/src/Input');
    expect(read('invoice/src/App.tsx')).toContain('shared/ui/src/StatusBadge');
    expect(read('invoice/src/App.tsx')).toContain('formatMoneyCode');
    expect(read('invoice/src/components/CommandPalette.tsx')).toContain('shared/ui/src/Input');
  });

  it('keeps per-app token copies out of the apps', () => {
    expect(existsSync(join(root, 'pos/src/tokens.css'))).toBe(false);
    expect(existsSync(join(root, 'invoice/src/tokens.css'))).toBe(false);
  });
});
