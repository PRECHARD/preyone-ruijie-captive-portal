import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const root = resolve(__dirname, '..');
const read = (path: string) => readFileSync(resolve(root, path), 'utf8');
const between = (text: string, start: string, end: string) => {
  const from = text.indexOf(start);
  const to = text.indexOf(end, from);
  expect(from).toBeGreaterThanOrEqual(0);
  expect(to).toBeGreaterThan(from);
  return text.slice(from, to);
};

describe('auth screens use the dashboard carbon + cyan/emerald genre', () => {
  it('invoice sign-in / sign-up shell carries the carbon, cyan and emerald tokens', () => {
    const dark = read('invoice/src/styles.css');
    const auth = between(
      dark,
      '/* Dashboard genre for the sign-in / sign-up surface',
      '/* ── Selectable receipt designs',
    );
    expect(auth).toContain('--pos-primary: #00f0ff');
    expect(auth).toContain('--pos-primary-strong: #34d399');
    expect(auth).toContain('#0d0f18');
    expect(auth).toContain('linear-gradient(135deg, #00f0ff, #34d399)');
    expect(auth).toContain('color: #041016');
    expect(auth).not.toContain('#06120d');

    const light = read('invoice/src/light.css');
    const lightAuth = between(
      light,
      "/* Auth: clean frost daylight card with cyan + emerald dashboard accents. */",
      '/* Settings tabs and cards */',
    );
    expect(lightAuth).toContain('--pos-primary: #0891b2');
    expect(lightAuth).toContain('--pos-accent: #059669');
    expect(lightAuth).toContain('#f4f9fc');
  });

  it('pos PIN / SSO / till-setup auth screen carries the carbon, cyan and emerald tokens', () => {
    const dark = read('pos/src/styles.css');
    const auth = between(
      dark,
      '/* Dashboard genre for the PIN / SSO sign-in and setup surface',
      '/* One translucent checkout card across Invoice and POS. */',
    );
    expect(auth).toContain('#0d0f18');
    expect(auth).toContain('#00f0ff');
    expect(auth).toContain('#34d399');
    expect(auth).toContain('linear-gradient(135deg, #00f0ff, #34d399)');
    expect(auth).toContain('color: #041016');
    expect(auth).toContain('.pin-login-screen .primary-btn');
    expect(auth).not.toContain('#04100c');
    expect(dark).not.toContain('.auth-shell');

    const light = read('pos/src/light.css');
    const lightAuth = between(
      light,
      "/* PIN landing: clean frost glass with cyan + emerald dashboard accents. */",
      '/* SSO fallback auth */',
    );
    expect(lightAuth).toContain("[data-preyone-theme='light'] .pin-login-screen");
    expect(lightAuth).toContain('rgba(8, 145, 178');
    expect(lightAuth).toContain('linear-gradient(135deg, #00b8d4, #10b981)');
  });
});
