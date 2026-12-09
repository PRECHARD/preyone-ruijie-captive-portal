import { describe, expect, it } from 'vitest';
import {
  TIER_RUIJIE_GROUP_NAMES,
  ruijieGroupNameForTier,
} from '../src/services/ruijieUserGroups';

describe('ruijieGroupNameForTier', () => {
  it('maps PreLinkPlus to its pre-existing console group', () => {
    expect(ruijieGroupNameForTier('PreLinkPlus')).toBe('preLinkPlus_Weekly');
  });

  it('maps legacy tiers to their console group names', () => {
    expect(ruijieGroupNameForTier('PreLink')).toBe('preLink_Weekly');
    expect(ruijieGroupNameForTier('PreLite Plus')).toBe('preLitePlus_2days');
    expect(ruijieGroupNameForTier('PreExecutive')).toBe('preExecutive_Monthly');
  });

  it('falls back to the tier name for provisioner-created tiers', () => {
    expect(ruijieGroupNameForTier('preMicro_Daily')).toBe('preMicro_Daily');
    expect(ruijieGroupNameForTier('BrandNewTier')).toBe('BrandNewTier');
  });

  it('every aliased name is a non-empty distinct Ruijie group name', () => {
    const names = Object.values(TIER_RUIJIE_GROUP_NAMES);
    expect(names.every((n) => n.length > 0)).toBe(true);
    expect(new Set(names).size).toBe(names.length);
  });
});
