import { beforeEach, describe, expect, it, vi } from 'vitest';

const db = vi.hoisted(() => ({ query: vi.fn() }));

vi.mock('../src/db/pool', () => ({
  pool: {
    query: db.query,
    connect: vi.fn(),
  },
}));

import {
  __resetCeoNoticeSettingsForTests,
  getCeoLedger,
} from '../src/services/ceoNoticeService';

const settingsRows = [
  { key: 'ceo_notice_sale_alerts', value: '1' },
  { key: 'ceo_notice_depletion_alerts', value: '1' },
  { key: 'ceo_notice_sale_threshold', value: '4.99' },
  { key: 'ceo_notice_recipients', value: '' },
  { key: 'ceo_notice_start_at', value: '2026-12-09T07:00:00.000Z' },
];

function maxParamIndex(sql: string): number {
  const indexes = [...sql.matchAll(/\$(\d+)/g)].map((match) => Number(match[1]));
  return indexes.length > 0 ? Math.max(...indexes) : 0;
}

beforeEach(() => {
  __resetCeoNoticeSettingsForTests();
  db.query.mockReset();
  db.query.mockImplementation(async (sql: string) => {
    if (sql.includes('FROM settings')) return { rows: settingsRows };
    if (sql.includes('COUNT(*)::int AS total')) return { rows: [{ total: 0 }] };
    return { rows: [] };
  });
});

describe('CEO ledger query parameters', () => {
  it.each([
    ['all', undefined, 2],
    ['sent', undefined, 2],
    ['pending', undefined, 2],
    ['failed', undefined, 2],
    ['below', undefined, 3],
    ['missing', undefined, 4],
    ['all', 'prego', 3],
    ['missing', 'prego', 5],
  ] as const)(
    'binds every supplied parameter for status=%s search=%s',
    async (status, q, expectedParams) => {
      const result = await getCeoLedger({
        from: new Date('2026-12-01T00:00:00Z'),
        to: new Date('2026-12-10T00:00:00Z'),
        status,
        q,
        page: 1,
        pageSize: 25,
      });

      expect(result.total).toBe(0);
      const queries = db.query.mock.calls.filter(([sql]) => !String(sql).includes('FROM settings'));
      expect(queries).toHaveLength(2);

      for (const [sql, params] of queries) {
        const values = params as unknown[];
        expect(maxParamIndex(String(sql))).toBe(values.length);
      }

      // The first (count) query proves the expected placeholder count.
      expect((queries[0][1] as unknown[]).length).toBe(expectedParams);
    }
  );
});
