import { describe, expect, it } from 'vitest';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

const root = join(__dirname, '..');
const read = (rel: string) => readFileSync(join(root, rel), 'utf8');

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((entry) => {
    const full = join(dir, entry);
    return statSync(full).isDirectory() ? walk(full) : [full];
  });
}

describe('public landing page uses the invoice dashboard colour genre', () => {
  it('defines carbon + electric cyan + signal emerald tokens', () => {
    const css = read('site/src/index.css');
    expect(css).toContain('--color-brand: #00f0ff;');
    expect(css).toContain('--color-brand-2: #34d399;');
    expect(css).toContain('--color-cyber: #00f0ff;');
    expect(css).toContain('--color-ink: #070a12;');
    expect(css).toContain('--color-panel: #0a0f1d;');
    expect(css).toMatch(/\.btn-primary \{[^}]*linear-gradient\([^)]*#00f0ff[^)]*#34d399/s);
    expect(css).not.toContain('#6a0dad');
    expect(css).not.toContain('#ff00ff');
  });

  it('leaves no purple/fuchsia/magenta remnants anywhere in the site or its shell', () => {
    const sources = [
      'site/index.html',
      'site/public/site.webmanifest',
      ...walk(join(root, 'site/src')),
    ];
    const leftovers = /(fuchsia|violet|purple|pink|indigo|magenta|#6a0dad|#ff00ff|#ff00cc|#ff5fa4|#ff7bfb|#3333ff|rgba?\(\s*255,\s*0,\s*255|rgba?\(\s*106,\s*13,\s*173)/i;
    const offenders = sources.filter((file) => {
      const text = readFileSync(file, 'utf8');
      return leftovers.test(text);
    }).map((file) => relative(root, file));
    expect(offenders).toEqual([]);

    const html = read('site/index.html');
    expect(html).toContain('#00f0ff');
    expect(html).toContain('#34d399');
    const manifest = JSON.parse(read('site/public/site.webmanifest')) as {
      theme_color: string;
      background_color: string;
    };
    expect(manifest.theme_color).toBe('#070a12');
    expect(manifest.background_color).toBe('#070a12');
  });
});
