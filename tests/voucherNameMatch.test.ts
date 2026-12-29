import { describe, it, expect } from 'vitest';
import { matchSessionsByHolderName, nameMatchTokens } from '../src/services/voucherBindingService';

const voucher = (code: string, holderName: string, over: Partial<{ maxDevices: number; activeClients: number }> = {}) => ({
  code,
  holderName,
  holderPhone: null,
  maxDevices: over.maxDevices ?? 1,
  activeClients: over.activeClients ?? 1,
});

describe('holder-name fallback matcher for Ruijie voucher sessions', () => {
  it('extracts person tokens and ignores device/generic words', () => {
    expect(nameMatchTokens('Galaxy-A17 Mai Makanaka')).toEqual(['mai', 'makanaka']);
    expect(nameMatchTokens('JENGWA-TECNO-SPARK-8C')).toEqual(['jengwa']);
    expect(nameMatchTokens('Galaxy-M07 Mhofu')).toEqual(['mhofu']);
    expect(nameMatchTokens('Guest User')).toEqual([]);
  });

  it('matches live-style device names to the active voucher holder', () => {
    const matched = matchSessionsByHolderName(
      [
        { nameCandidates: ['Galaxy-A17 Mai Makanaka'] },
        { nameCandidates: ['JENGWA-TECNO-SPARK-8C'] },
        { nameCandidates: ['HUAWEI Y9 2019'] },
      ],
      [voucher('861787', 'Mai Makanaka'), voucher('5naai8', 'Pastor Jengwa')]
    );
    expect(matched[0]?.code).toBe('861787');
    expect(matched[1]?.code).toBe('5naai8');
    expect(matched[2]).toBeNull();
  });

  it('lets a 2-device family voucher claim both phones up to its capacity', () => {
    const matched = matchSessionsByHolderName(
      [
        { nameCandidates: ['Galaxy-M07 Mhofu'] },
        { nameCandidates: ['Galaxy-A07 Mbuya Mhofu'] },
        { nameCandidates: ['Galaxy-A07 Other Person'] },
      ],
      [voucher('xtnqeq', 'Mhofu Family', { maxDevices: 2, activeClients: 2 })]
    );
    expect(matched[0]?.code).toBe('xtnqeq');
    expect(matched[1]?.code).toBe('xtnqeq');
    expect(matched[2]).toBeNull();
  });

  it('never overwrites a verified code and skips ambiguous owner names', () => {
    const matched = matchSessionsByHolderName(
      [
        { code: 'verified', nameCandidates: ['Galaxy-A07 Clever'] },
        { nameCandidates: ['TECNO Spark Simba'] },
      ],
      [
        voucher('clever1', 'Clever'),
        voucher('simba1', 'Simba Velvet'),
        voucher('simba2', 'Simba Another'),
      ]
    );
    expect(matched[0]).toBeNull(); // already resolved by code
    expect(matched[1]).toBeNull(); // two different active vouchers share "Simba"
  });

  it('does not match inactive / holderless vouchers', () => {
    const matched = matchSessionsByHolderName(
      [{ nameCandidates: ['Clever-s-S21-Ultra'] }],
      []
    );
    expect(matched[0]).toBeNull();
  });
});
