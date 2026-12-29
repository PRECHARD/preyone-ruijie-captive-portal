import { describe, it, expect } from 'vitest';
import { readFileSync } from 'fs';
import path from 'path';

const root = process.cwd();
const html = readFileSync(path.join(root, 'public', 'data.html'), 'utf8');
const sw = readFileSync(path.join(root, 'public', 'sw.js'), 'utf8');
const cfScript = readFileSync(path.join(root, 'scripts', 'cloudflare-sw-cache-bypass.mjs'), 'utf8');

describe('/data browser → installed-app handoff', () => {
  it('shows Open-in-app guidance when viewed in a browser (not standalone)', () => {
    expect(html).toContain('function refreshInstallAffordance()');
    expect(html).toContain('if (isStandalone()) { hideInstall(); return; }');
    expect(html).toContain("showInstall('OPEN IN APP'");
    expect(html).toContain('your voucher is already saved');
    expect(html).toContain('ANDROID_STEPS');
    expect(html).toContain('already installed, open it from your home screen');
  });

  it('registers the service worker with the version query that defeats edge caching', () => {
    expect(html).toContain("register('/sw.js?v=4')");
    expect(sw).toContain("VERSION = 'v4'");
    expect(html).toContain('Keep it in step with VERSION in public/sw.js');
  });

  it('ships the Cloudflare cache-bypass rule for /sw.js', () => {
    expect(cfScript).toContain('http_request_cache_settings');
    expect(cfScript).toContain('http.request.uri.path eq "/sw.js"');
    expect(cfScript).toContain('set_cache_settings');
    expect(cfScript).toContain('cache: false');
    expect(cfScript).toContain('purge_cache');
  });
});
