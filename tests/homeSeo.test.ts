import { describe, expect, it } from 'vitest';
import {
  HOME_SEO_ROUTES,
  homeRobotsTxt,
  homeSitemapXml,
  injectHomeSeo,
  normalizeHomePath,
} from '../src/utils/homeSeo';

const SHELL = `<!doctype html><html><head>
<title>Old title</title>
<meta name="description" content="old" />
<meta name="robots" content="noindex" />
<meta property="og:title" content="old" />
<link rel="canonical" href="https://example.com/" />
</head><body><div id="root"></div></body></html>`;

describe('Preyone Home SEO surface', () => {
  it('normalises trailing slashes and query strings', () => {
    expect(normalizeHomePath('/products/')).toBe('/products');
    expect(normalizeHomePath('/contact?x=1')).toBe('/contact');
    expect(normalizeHomePath('')).toBe('/');
    expect(normalizeHomePath('/')).toBe('/');
  });

  it('sitemap lists indexable pages on the home host only', () => {
    const xml = homeSitemapXml('2026-12-13');
    expect(xml).toContain('<loc>https://homeautomate.preyone.com/</loc>');
    expect(xml).toContain('<loc>https://homeautomate.preyone.com/products</loc>');
    expect(xml).toContain('<loc>https://homeautomate.preyone.com/solutions/lighting</loc>');
    expect(xml).toContain('<lastmod>2026-12-13</lastmod>');
    expect(xml).not.toContain('homeautomate.preyone.com/app');
    expect(xml).not.toContain('homeautomate.preyone.com/login');
    // Every indexable route appears exactly once.
    for (const [path, route] of Object.entries(HOME_SEO_ROUTES)) {
      if (!route.index) continue;
      const loc = path === '/' ? 'https://homeautomate.preyone.com/' : `https://homeautomate.preyone.com${path}`;
      expect(xml.split(`<loc>${loc}</loc>`).length - 1).toBe(1);
    }
  });

  it('robots keeps account pages out of the index and points at the sitemap', () => {
    const robots = homeRobotsTxt();
    expect(robots).toContain('Disallow: /app');
    expect(robots).toContain('Disallow: /login');
    expect(robots).toContain('Sitemap: https://homeautomate.preyone.com/sitemap.xml');
  });

  it('injects route title, description, canonical and breadcrumb schema', () => {
    const html = injectHomeSeo(SHELL, '/products');
    const route = HOME_SEO_ROUTES['/products'];
    const escaped = (value: string) =>
      value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
    expect(html).toContain(`<title>${escaped(route.title)}</title>`);
    expect(html).toContain(`<meta name="description" content="${escaped(route.description)}" />`);
    expect(html).toContain('<link rel="canonical" href="https://homeautomate.preyone.com/products" />');
    expect(html).toContain('<meta name="robots" content="index,follow,max-image-preview:large" />');
    expect(html).toContain('BreadcrumbList');
    expect(html).toContain('"name":"Products and packages"');
    expect(html).toContain('hreflang="en-ZW"');
  });

  it('marks private and unknown routes noindex', () => {
    expect(injectHomeSeo(SHELL, '/app')).toContain('<meta name="robots" content="noindex,follow" />');
    expect(injectHomeSeo(SHELL, '/does-not-exist')).toContain(
      '<meta name="robots" content="noindex,follow" />'
    );
  });

  it('adds landing organisation + service schema and optional verification', () => {
    const html = injectHomeSeo(SHELL, '/', { verification: 'google-token-123' });
    expect(html).toContain('"@type":"Organization"');
    expect(html).toContain('"@type":"Service"');
    expect(html).toContain('google-site-verification" content="google-token-123"');
  });
});
