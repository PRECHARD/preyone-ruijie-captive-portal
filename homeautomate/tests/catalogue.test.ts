import { describe, expect, it } from 'vitest';
import { GADGETS, PACKAGES, SERVICES } from '../src/catalogue';
import { isMarketingPath, MARKETING_PATHS } from '../src/marketing';

describe('Preyone Home catalogue', () => {
  it('publishes the two installed packages with USD starting prices', () => {
    expect(PACKAGES.map((item) => item.id)).toEqual(['starter', 'premium']);
    expect(PACKAGES[0].price).toContain('$1,500');
    expect(PACKAGES[1].price).toContain('$3,000');
    for (const item of PACKAGES) {
      expect(item.features.length).toBeGreaterThan(5);
      expect(item.cta.length).toBeGreaterThan(0);
    }
  });

  it('only references real packages in gadget inclusion labels', () => {
    for (const gadget of GADGETS) {
      expect(gadget.includes).toMatch(/Starter|Premium|platform/);
      expect(gadget.name.length).toBeGreaterThan(0);
    }
    expect(GADGETS.length).toBeGreaterThan(8);
  });

  it('lists services with copy', () => {
    expect(SERVICES.length).toBeGreaterThan(3);
    for (const service of SERVICES) {
      expect(service.title.length).toBeGreaterThan(0);
      expect(service.body.length).toBeGreaterThan(20);
    }
  });

  it('recognises every marketing path used by the router', () => {
    for (const path of MARKETING_PATHS) {
      expect(isMarketingPath(path)).toBe(true);
    }
    expect(isMarketingPath('/app')).toBe(false);
    expect(isMarketingPath('/nope')).toBe(false);
  });
});
