import { describe, expect, it } from 'vitest';
import {
  composeAnswer,
  customerFacing,
  inventedMoney,
  NO_MATCH_REPLY,
  normalizeSite,
  rankRecords,
  SUPPORT_PHONE,
  type RetrievalRecord,
} from '../src/services/aiRetrieval';

const records: RetrievalRecord[] = [
  {
    id: '1',
    title: 'How to reconnect WiFi after buying a voucher',
    category: 'WiFi',
    content: 'Enter the voucher code on the captive portal. Support is 0771327202.',
    keywords: ['reconnect', 'voucher', 'wifi'],
  },
  {
    id: '2',
    title: 'Current Starlink plans',
    category: 'Starlink',
    content: 'Residential Lite: USD 45 per month.',
    keywords: ['starlink', 'plan', 'price'],
  },
];

describe('normalizeSite', () => {
  it('maps portal hosts onto site ids', () => {
    expect(normalizeSite('wifi.preyone.com')).toBe('wifi');
    expect(normalizeSite('invoices')).toBe('invoice');
    expect(normalizeSite('https://app.preyone.com/')).toBe('app');
    expect(normalizeSite('homeautomate.preyone.com')).toBe('homeautomate');
  });

  it('rejects unknown sites', () => {
    expect(normalizeSite('example.com')).toBeNull();
  });
});

describe('rankRecords', () => {
  it('returns the matching record and drops unrelated ones', () => {
    const ranked = rankRecords('How do I reconnect wifi after a voucher?', records);
    expect(ranked[0]?.title).toMatch(/reconnect/i);
    expect(ranked.some((record) => record.id === '2')).toBe(false);
  });

  it('returns nothing when the question is not in the records', () => {
    expect(rankRecords('What is the weather in Harare?', records)).toEqual([]);
  });
});

describe('composeAnswer', () => {
  it('refuses to guess when nothing was retrieved', async () => {
    let called = false;
    const answer = await composeAnswer({
      message: 'secret discount code',
      records: [],
      generate: async () => {
        called = true;
        return 'Sure, the discount is USD 1.';
      },
    });
    expect(called).toBe(false);
    expect(answer.reply).toBe(NO_MATCH_REPLY);
    expect(answer.reply).toContain(SUPPORT_PHONE);
    expect(answer.sources).toEqual([]);
  });

  it('replaces a reply that invents a price', async () => {
    const ranked = rankRecords('starlink plan price', records);
    const answer = await composeAnswer({
      message: 'starlink plan price',
      records: ranked,
      generate: async () => 'Residential Lite is USD 12 per month.',
    });
    expect(inventedMoney('USD 12', ranked[0].content)).toBe(true);
    expect(answer.reply).toContain('USD 45');
    expect(answer.reply).not.toContain('USD 12');
    expect(answer.sources[0]?.category).toBe('Starlink');
  });

  it('strips guardrail sentences from the extractive reply but keeps prices', async () => {
    const meta = 'Live catalog. Quote these prices exactly. Daily Basic: USD 0.99, daily, 1 day. Never name the payment gateway.';
    expect(customerFacing(meta)).toBe('Daily Basic: USD 0.99, daily, 1 day.');
    const answer = await composeAnswer({
      message: 'price',
      records: [{ id: 'x', title: 'Packages', category: 'WiFi', content: meta, keywords: ['price'] }],
    });
    expect(answer.reply).toContain('USD 0.99');
    expect(answer.reply).not.toMatch(/never name|quote these/i);
  });

  it('keeps a reply that only uses recorded prices', async () => {
    const ranked = rankRecords('starlink residential price', records);
    const answer = await composeAnswer({
      message: 'starlink residential price',
      records: ranked,
      generate: async () => 'Residential Lite is USD 45 per month.',
    });
    expect(answer.reply).toBe('Residential Lite is USD 45 per month.');
  });
});
