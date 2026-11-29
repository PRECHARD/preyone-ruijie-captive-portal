import fs from 'fs';
import { describe, expect, it } from 'vitest';
import {
  HOUSE_DOCUMENT_LOGO,
  resolveDocumentLogo,
  visibleTrimBox,
} from '../invoice/src/documentLogo';

const read = (path: string) => fs.readFileSync(path, 'utf8');

function rgba(width: number, height: number, paint: (x: number, y: number) => number): Uint8ClampedArray {
  const pixels = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      pixels[(y * width + x) * 4 + 3] = paint(x, y);
    }
  }
  return pixels;
}

describe('invoice document logo', () => {
  it('forces the house mark for house-only templates', () => {
    const company = {
      name: 'Tenant Ltd',
      logo_url: '/images/tenant.png',
      logo_path: 'tenant.png',
    };
    expect(resolveDocumentLogo(company, { houseOnly: true } as never)).toBe(HOUSE_DOCUMENT_LOGO);
    expect(resolveDocumentLogo(company, { houseOnly: false } as never)).toBe('/images/tenant.png');
  });

  it('falls back from logo_url to logo_path to the house mark', () => {
    expect(resolveDocumentLogo({ logo_url: 'https://cdn.example.com/logo.png' })).toBe(
      'https://cdn.example.com/logo.png'
    );
    expect(resolveDocumentLogo({ logo_path: 'company-logo.png' })).toBe('/images/company-logo.png');
    expect(resolveDocumentLogo({})).toBe(HOUSE_DOCUMENT_LOGO);
  });

  it('trims transparent padding but keeps a fully used canvas', () => {
    const full = rgba(4, 4, () => 255);
    expect(visibleTrimBox(full, 4, 4)).toMatchObject({
      x: 0,
      y: 0,
      width: 4,
      height: 4,
      trimmed: false,
    });

    const padded = rgba(10, 10, (x, y) => (x >= 4 && x <= 5 && y >= 4 && y <= 5 ? 255 : 0));
    expect(visibleTrimBox(padded, 10, 10)).toMatchObject({
      x: 3,
      y: 3,
      width: 4,
      height: 4,
      trimmed: true,
    });

    expect(visibleTrimBox(rgba(10, 10, () => 0), 10, 10)).toBeNull();
  });

  it('wires one resolver and normalised crop into DOM, print and vector PDF', () => {
    const sheet = read('invoice/src/DocumentSheet.tsx');
    const pdf = read('invoice/src/pdf.ts');
    expect(sheet).toContain('resolveDocumentLogo(company, template)');
    expect(sheet).toContain('normalizeDocumentLogo(logo)');
    expect(sheet).toContain('src={normalizedLogo?.src || logo}');
    expect(pdf).toContain('resolveDocumentLogo(company, template)');
    expect(pdf).toContain('normalized.visibleRatio');
  });

  it('ships the house SVG with intrinsic dimensions for canvas rasterisation', () => {
    const svg = read('invoice/public/brand/Preyone.svg');
    expect(svg).toContain('width="238.81" height="63.43"');
    expect(svg).toContain('viewBox="0 0 238.81 63.43"');
  });

  it('uses the inverse mark contained in the sidebar tile', () => {
    const sidebar = read('invoice/src/components/Sidebar.tsx');
    const css = read('invoice/src/styles.css');
    expect(sidebar).toContain('/images/preyone-logo-mainInverse-400.png');
    expect(sidebar).not.toContain('preyonelogomainzw-email.png');
    expect(css).toMatch(/\.brand-logo \{[\s\S]*?object-fit: contain/s);
  });
});
