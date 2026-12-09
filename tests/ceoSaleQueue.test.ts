import { beforeEach, describe, expect, it, vi } from 'vitest';

const db = vi.hoisted(() => ({
  query: vi.fn(),
  connect: vi.fn(),
  clientQuery: vi.fn(),
  release: vi.fn(),
}));

vi.mock('../src/db/pool', () => ({
  pool: {
    query: db.query,
    connect: db.connect,
  },
}));

vi.mock('../src/services/notificationService', () => ({
  sendTransactionalEmail: vi.fn(),
}));

import {
  __resetCeoNoticeSettingsForTests,
  queueSaleNotice,
} from '../src/services/ceoNoticeService';

const settingsRows = [
  { key: 'ceo_notice_sale_alerts', value: '1' },
  { key: 'ceo_notice_depletion_alerts', value: '1' },
  { key: 'ceo_notice_sale_threshold', value: '4.99' },
  { key: 'ceo_notice_recipients', value: '' },
  { key: 'ceo_notice_start_at', value: '2026-01-01T00:00:00.000Z' },
];

let saleRow: Record<string, unknown>;

beforeEach(() => {
  __resetCeoNoticeSettingsForTests();
  db.query.mockReset();
  db.clientQuery.mockReset();
  db.connect.mockReset();
  db.release.mockReset();

  saleRow = {
    id: 'sale-1',
    voucher_code: 'preliteabc',
    amount: 1,
    currency: 'USD',
    payment_method: 'EcoCash',
    sold_at: '2026-12-09T08:00:00.000Z',
  };

  db.query.mockImplementation(async (sql: string) => {
    if (String(sql).includes('FROM settings')) return { rows: settingsRows };
    return { rows: [] };
  });

  db.clientQuery.mockImplementation(async (sql: string) => {
    const text = String(sql);
    if (text.includes('FROM sales WHERE id')) return { rows: [saleRow] };
    if (text.includes('INSERT INTO ceo_notices')) {
      return { rows: [{ id: 'notice-1' }], rowCount: 1 };
    }
    if (text.includes('INSERT INTO ceo_notice_sales')) return { rows: [], rowCount: 1 };
    if (text.includes('DELETE FROM ceo_notices')) return { rows: [], rowCount: 0 };
    return { rows: [], rowCount: 0 };
  });

  db.connect.mockResolvedValue({
    query: db.clientQuery,
    release: db.release,
  });
});

function noticeInserted(): boolean {
  return db.clientQuery.mock.calls.some(([sql]) =>
    String(sql).includes('INSERT INTO ceo_notices')
  );
}

describe('CEO sale outbox qualification', () => {
  it('queues every online payment, including $1 packages', async () => {
    await expect(queueSaleNotice('sale-1')).resolves.toBe('notice-1');
    expect(noticeInserted()).toBe(true);
  });

  it('queues an online payment below the cash threshold', async () => {
    saleRow = { ...saleRow, amount: 0.99, payment_method: 'InnBucks' };
    await expect(queueSaleNotice('sale-1')).resolves.toBe('notice-1');
    expect(noticeInserted()).toBe(true);
  });

  it('still skips a cash sale below the threshold', async () => {
    saleRow = { ...saleRow, amount: 1, payment_method: 'Cash' };
    await expect(queueSaleNotice('sale-1')).resolves.toBeNull();
    expect(noticeInserted()).toBe(false);
  });

  it('queues a cash sale at the threshold', async () => {
    saleRow = { ...saleRow, amount: 4.99, payment_method: 'Cash' };
    await expect(queueSaleNotice('sale-1')).resolves.toBe('notice-1');
    expect(noticeInserted()).toBe(true);
  });

  it('keeps online sales before the feature start pre-launch', async () => {
    saleRow = { ...saleRow, sold_at: '2025-12-31T23:59:59.000Z' };
    await expect(queueSaleNotice('sale-1')).resolves.toBeNull();
    expect(noticeInserted()).toBe(false);
  });
});
