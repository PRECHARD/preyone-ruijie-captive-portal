import { describe, it, expect, vi, beforeEach } from 'vitest';
import express from 'express';
import request from 'supertest';
import { computeTotals, statusForPaid, DOC_PREFIX, posRouter } from '../src/routes/pos';
import { pool } from '../src/db/pool';

// ── Multi-tenant isolation harness ──────────────────────────────────
//
// The tenant is driven entirely by requireCompany (req.company.id), so the
// mock lets each test act as a specific company and then asserts the SQL sent
// to Postgres is constrained to that company. A cross-tenant read must come
// back 404/403 rather than leaking the other company's document.

vi.mock('../src/db/pool', () => ({
  pool: {
    query: vi.fn(),
    connect: vi.fn(),
  },
}));

vi.mock('../src/middleware/adminAuth', () => ({
  requireAdminAuth: (_req: any, _res: any, next: any) => next(),
  requireRole: () => (_req: any, _res: any, next: any) => next(),
}));

const session = vi.hoisted(() => ({
  companyId: 'company-a',
  userId: 'user-a',
  role: 'CEO',
}));

vi.mock('../src/middleware/company', () => ({
  requireCompany: (req: any, _res: any, next: any) => {
    req.company = {
      id: session.companyId,
      name: 'Test Co',
      modules: ['pos', 'invoice'],
      plan_type: 'growth_20',
      plan_name: 'PrePro',
      subscription_status: 'active',
      subscription_expires_at: null,
    };
    next();
  },
  moduleAccess: () => (_req: any, _res: any, next: any) => next(),
}));

const COMPANY_A = 'company-a';
const COMPANY_B = 'company-b';
const DOC_A = 'doc-a';
const DOC_B = 'doc-b';
const TENANT_UUID = '11111111-1111-4111-8111-111111111111';

function createApp() {
  const app = express();
  app.use(express.json());
  // Reproduce the real global guard: requireAdminAuth populates req.adminUser.
  app.use((req: any, _res: any, next: any) => {
    req.adminUser = {
      id: session.userId,
      email: 'user@test',
      role: session.role,
      fullName: 'Test User',
      // Deliberately a DIFFERENT tenant from req.company: proves pos.ts trusts
      // req.company and never the (nullable, transit-linked) admin column.
      company_id: 'some-transit-company-id',
    };
    next();
  });
  app.use('/api/pos', posRouter);
  return app;
}

describe('POS cross-tenant isolation', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    session.companyId = COMPANY_A;
    session.userId = 'user-a';
    session.role = 'CEO';
  });

  it('scopes GET /documents/:id to the caller company and 404s a foreign document', async () => {
    // Simulate the row existing, but belonging to the other tenant: a correct
    // query filters it out, so the mock returns nothing for company-a.
    (pool.query as any).mockImplementation(async (sql: string, params?: any[]) => {
      if (/FROM pos_documents d\s+LEFT JOIN pos_customers/.test(sql)) {
        const [docId, companyId] = params ?? [];
        // Model the real table: each document belongs to exactly one company.
        const owned = docId === DOC_A && companyId === COMPANY_A;
        return owned
          ? { rows: [{ id: DOC_A, doc_number: 'INV-0001', total: 100 }], rowCount: 1 }
          : { rows: [], rowCount: 0 };
      }
      return { rows: [], rowCount: 0 };
    });

    const own = await request(createApp()).get(`/api/pos/documents/${DOC_A}`);
    expect(own.status).toBe(200);
    expect(own.body.doc_number).toBe('INV-0001');

    // Same UUID, different tenant => not visible.
    const foreign = await request(createApp()).get(`/api/pos/documents/${DOC_B}`);
    expect(foreign.status).toBe(404);
    expect(foreign.body.error).toBe('Document not found');
  });

  it('always binds the document lookup to the session company, never the path', async () => {
    (pool.query as any).mockImplementation(async () => ({ rows: [], rowCount: 0 }));
    await request(createApp()).get(`/api/pos/documents/${DOC_A}`);

    const docCall = (pool.query as any).mock.calls.find((c: any[]) =>
      typeof c[0] === 'string' && /FROM pos_documents d\s+LEFT JOIN pos_customers/.test(c[0])
    );
    expect(docCall).toBeTruthy();
    // The tenant predicate must be present and bound to company-a.
    expect(docCall![0]).toMatch(/company_id\s*=\s*\$2/);
    expect(docCall![1][1]).toBe(COMPANY_A);
  });

  it('scopes the document list and always includes the tenant predicate first', async () => {
    (pool.query as any).mockImplementation(async () => ({ rows: [], rowCount: 0 }));
    await request(createApp()).get('/api/pos/documents?type=invoice&status=unpaid');

    const listCall = (pool.query as any).mock.calls.find((c: any[]) =>
      typeof c[0] === 'string' && c[0].includes('FROM pos_documents d')
    );
    expect(listCall).toBeTruthy();
    expect(listCall![1][0]).toBe(COMPANY_A);
    expect(listCall![0]).toMatch(/WHERE d\.company_id = \$1/);
  });

  it('paginates the document list with a (created_at, id) cursor', async () => {
    (pool.query as any).mockImplementation(async () => ({ rows: [], rowCount: 0 }));
    const cursorId = '123e4567-e89b-42d3-a456-426614174000';
    const cursorAt = '2026-12-07T13:02:45.891218+00:00';
    await request(createApp()).get(
      `/api/pos/documents?limit=200&before=${encodeURIComponent(cursorAt)}&beforeId=${cursorId}`
    );

    const listCall = (pool.query as any).mock.calls.find((c: any[]) =>
      typeof c[0] === 'string' && c[0].includes('FROM pos_documents d')
    );
    expect(listCall).toBeTruthy();
    expect(listCall![0]).toMatch(/\(d\.created_at, d\.id\) < \(\$2::timestamptz, \$3::uuid\)/);
    expect(listCall![0]).toMatch(/ORDER BY d\.created_at DESC, d\.id DESC/);
    expect(listCall![1][1]).toBe(cursorAt);
    expect(listCall![1][2]).toBe(cursorId);
  });

  it('ignores a malformed pagination cursor instead of failing the list', async () => {
    (pool.query as any).mockImplementation(async () => ({ rows: [], rowCount: 0 }));
    const res = await request(createApp()).get('/api/pos/documents?before=not-a-date&beforeId=nope');
    expect(res.status).toBe(200);

    const listCall = (pool.query as any).mock.calls.find((c: any[]) =>
      typeof c[0] === 'string' && c[0].includes('FROM pos_documents d')
    );
    expect(listCall![0]).not.toMatch(/\(d\.created_at, d\.id\) </);
  });

  it('404s an installment payment against a foreign document instead of mutating it', async () => {
    const release = vi.fn();
    const client = {
      query: vi.fn(async (sql: string) => {
        if (sql === 'BEGIN' || sql === 'COMMIT' || sql === 'ROLLBACK') return { rows: [], rowCount: 0 };
        if (/FROM pos_documents WHERE id/.test(sql)) return { rows: [], rowCount: 0 };
        return { rows: [], rowCount: 0 };
      }),
      release,
    };
    (pool.connect as any).mockResolvedValue(client);

    const res = await request(createApp())
      .post(`/api/pos/documents/${DOC_B}/payments`)
      .send({ amount: 10, method: 'cash' });

    expect(res.status).toBe(404);
    // Critically: no payment row and no amount_paid update may happen.
    const sqls = client.query.mock.calls.map((c: any[]) => c[0]);
    expect(sqls.some((s: string) => /INSERT INTO pos_document_payments/.test(s))).toBe(false);
    expect(sqls.some((s: string) => /UPDATE pos_documents SET amount_paid/.test(s))).toBe(false);
    expect(sqls).toContain('ROLLBACK');
  });

  it('scopes shift reads and stamps company_id when opening a shift', async () => {
    (pool.query as any).mockImplementation(async (sql: string) => {
      if (/INSERT INTO pos_shifts/.test(sql)) return { rows: [{ id: 'shift-1' }], rowCount: 1 };
      return { rows: [], rowCount: 0 };
    });

    await request(createApp()).post('/api/pos/shifts/open').send({ openingFloat: 20 });

    const insertCall = (pool.query as any).mock.calls.find((c: any[]) =>
      typeof c[0] === 'string' && c[0].includes('INSERT INTO pos_shifts')
    );
    expect(insertCall).toBeTruthy();
    expect(insertCall![0]).toMatch(/company_id/);
    expect(insertCall![1]).toContain(COMPANY_A);
  });

  it('scopes the shift list so a manager sees only their own company', async () => {
    (pool.query as any).mockImplementation(async () => ({ rows: [], rowCount: 0 }));
    await request(createApp()).get('/api/pos/shifts?all=1');

    const shiftCall = (pool.query as any).mock.calls.find((c: any[]) =>
      typeof c[0] === 'string' && c[0].includes('FROM pos_shifts s')
    );
    expect(shiftCall).toBeTruthy();
    expect(shiftCall![0]).toMatch(/s\.company_id/);
    expect(shiftCall![1]).toContain(COMPANY_A);
  });

  it('scopes sales reports so revenue cannot be aggregated across tenants', async () => {
    (pool.query as any).mockImplementation(async (sql: string) => {
      // The totals/profit rollups dereference rows[0], so return a row.
      if (/AS docs/.test(sql) || /AS profit/.test(sql)) return { rows: [{}], rowCount: 1 };
      return { rows: [], rowCount: 0 };
    });
    await request(createApp()).get('/api/pos/reports/sales').expect(200);

    let checked = 0;
    for (const call of (pool.query as any).mock.calls) {
      if (typeof call[0] === 'string' && /pos_documents d/.test(call[0])) {
        expect(call[0]).toMatch(/d\.company_id/);
        expect(call[1]).toContain(COMPANY_A);
        checked++;
      }
    }
    expect(checked).toBeGreaterThan(3);
  });

  it('uses req.company, not the transit-linked admin_users.company_id', async () => {
    (pool.query as any).mockImplementation(async () => ({ rows: [], rowCount: 0 }));
    session.companyId = COMPANY_B;

    await request(createApp()).get(`/api/pos/documents/${DOC_A}`);

    const docCall = (pool.query as any).mock.calls.find((c: any[]) =>
      typeof c[0] === 'string' && /FROM pos_documents d\s+LEFT JOIN pos_customers/.test(c[0])
    );
    expect(docCall![1][1]).toBe(COMPANY_B);
    expect(docCall![1]).not.toContain('some-transit-company-id');
  });

  it('keeps the legacy operator array while the new roster returns the tenant id', async () => {
    (pool.query as any).mockImplementation(async (sql: string) => {
      if (/SELECT id FROM companies WHERE id = \$1/.test(sql)) {
        return { rows: [{ id: TENANT_UUID }], rowCount: 1 };
      }
      if (/FROM admin_users/.test(sql)) {
        return {
          rows: [{ id: 'u1', full_name: 'Till Operator', email: 'op@test', role: 'CEO' }],
          rowCount: 1,
        };
      }
      return { rows: [], rowCount: 0 };
    });

    const legacy = await request(createApp()).get(
      `/api/pos/auth/operators?company=${TENANT_UUID}`
    );
    expect(legacy.status).toBe(200);
    expect(Array.isArray(legacy.body)).toBe(true);
    expect(legacy.body[0].full_name).toBe('Till Operator');

    const roster = await request(createApp()).get(
      `/api/pos/auth/operator-roster?company=${TENANT_UUID}`
    );
    expect(roster.status).toBe(200);
    expect(roster.body.companyId).toBe(TENANT_UUID);
    expect(roster.body.operators).toHaveLength(1);
  });
});

describe('POS computeTotals', () => {
  it('sums line totals into subtotal', () => {
    const { lines, subtotal } = computeTotals(
      [
        { description: 'Print A4', price: 0.5, qty: 10 },
        { description: 'Laminate', price: 1.25, qty: 2 },
      ],
      0,
      0
    );
    expect(lines).toHaveLength(2);
    expect(subtotal).toBeCloseTo(7.5, 2);
    expect(lines[0].lineTotal).toBeCloseTo(5.0, 2);
    expect(lines[1].lineTotal).toBeCloseTo(2.5, 2);
  });

  it('defaults missing qty to 1 and coerces strings', () => {
    const { lines, subtotal } = computeTotals([{ description: 'Photo', price: '3.335' }], 0, 0);
    expect(lines[0].qty).toBe(1);
    expect(lines[0].price).toBeCloseTo(3.34, 2); // round2 applied per unit price
    expect(subtotal).toBeCloseTo(3.34, 2);
  });

  it('applies discount to subtotal and derives tax-inclusive tax amount', () => {
    // subtotal 100, discount 10% → discounted base 90; tax is the VAT share
    // embedded in that base: 90 × 15/115 ≈ 11.74; total excludes tax.
    const { discountAmount, taxAmount, total } = computeTotals([{ price: 100, qty: 1 }], 10, 15);
    expect(discountAmount).toBeCloseTo(10, 2);
    expect(taxAmount).toBeCloseTo(11.74, 2);
    expect(total).toBeCloseTo(90, 2);
  });

  it('handles empty carts safely', () => {
    const { subtotal, total } = computeTotals([], 0, 0);
    expect(subtotal).toBe(0);
    expect(total).toBe(0);
  });
});

describe('POS statusForPaid', () => {
  it('marks paid when payments cover the total (within rounding tolerance)', () => {
    expect(statusForPaid('invoice', 100, 100)).toBe('paid');
    expect(statusForPaid('sale', 99.99, 99.995)).toBe('paid');
    expect(statusForPaid('quotation', 50, 50)).toBe('paid');
  });

  it('marks partial when some but not all is paid', () => {
    expect(statusForPaid('invoice', 100, 40)).toBe('partial');
  });

  it('falls back to sent for unpaid quotations, unpaid otherwise', () => {
    expect(statusForPaid('quotation', 100, 0)).toBe('sent');
    expect(statusForPaid('invoice', 100, 0)).toBe('unpaid');
    expect(statusForPaid('sale', 100, 0)).toBe('unpaid');
  });
});

describe('POS document numbering prefixes', () => {
  it('maps doc types to brand prefixes', () => {
    expect(DOC_PREFIX.sale).toBe('RCP');
    expect(DOC_PREFIX.invoice).toBe('INV');
    expect(DOC_PREFIX.quotation).toBe('QUO');
  });
});

describe('Cash drawer audit', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    session.companyId = COMPANY_A;
    session.userId = 'user-a';
    session.role = 'Cashier';
    (pool.query as any).mockImplementation(async () => ({ rows: [], rowCount: 0 }));
  });

  it('logs the ESC/POS kick bytes against the shift for the session admin', async () => {
    const res = await request(createApp())
      .post('/api/pos/shifts/drawer-audit')
      .send({ event: 'open', shiftId: 'shift-9' });

    expect(res.status).toBe(200);
    expect(res.body.ok).toBe(true);
    expect(res.body.event).toBe('open');
    expect(res.body.command).toBe('\\x1B\\x70\\x00\\x19\\xFA');

    const insert = (pool.query as any).mock.calls.find((c: any[]) =>
      String(c[0]).includes('pos.drawer_kick')
    );
    expect(insert).toBeTruthy();
    expect(insert![0]).toContain('INSERT INTO admin_audit_log');
    const params = insert![1];
    expect(params[0]).toBe('user-a');
    expect(params[1]).toBe('Test User');
    expect(params[2]).toBe('shift-9');
    expect(String(params[3])).toContain('\\x1B\\x70\\x00\\x19\\xFA');
    expect(String(params[3])).toContain('open');
  });

  it('falls back to a generic close event for an unknown event name', async () => {
    const res = await request(createApp())
      .post('/api/pos/shifts/drawer-audit')
      .send({ event: 'weird' });

    expect(res.status).toBe(200);
    expect(res.body.event).toBe('close');
  });
});

describe('POS payment posting guards', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    session.companyId = COMPANY_A;
    session.userId = 'user-a';
    session.role = 'CEO';
  });

  function mockClient(doc: Record<string, unknown>, paidBefore: string, paidAfter?: string) {
    const ledgerRows: Array<{ id: string; inserted: boolean }> = [];
    const client = {
      query: vi.fn(async (sql: string) => {
        if (sql === 'BEGIN' || sql === 'COMMIT' || sql === 'ROLLBACK') {
          return { rows: [], rowCount: 0 };
        }
        if (/FROM pos_documents WHERE id = \$1 AND company_id = \$2 FOR UPDATE/.test(sql)) {
          return { rows: [doc], rowCount: 1 };
        }
        if (/COALESCE\(SUM\(amount\)\s*,\s*0\)\s*(?:::numeric\s*)?AS paid/.test(sql)) {
          const paid = paidAfter !== undefined && ledgerRows.length > 0 ? paidAfter : paidBefore;
          return { rows: [{ paid }], rowCount: 1 };
        }
        if (/INSERT INTO pos_document_payments/.test(sql)) {
          ledgerRows.push({ id: '1', inserted: true });
          return { rows: [{ id: 1 }], rowCount: 1 };
        }
        if (/UPDATE pos_documents SET amount_paid/.test(sql)) {
          return {
            rows: [{ id: doc.id, total: doc.total, amount_paid: paidAfter, status: 'paid' }],
            rowCount: 1,
          };
        }
        if (/SELECT total, tax_pct, currency FROM pos_documents/.test(sql)) {
          return { rows: [{ total: doc.total, tax_pct: doc.tax_pct, currency: 'USD' }], rowCount: 1 };
        }
        if (/AS cogs/.test(sql)) return { rows: [{ cogs: 0 }], rowCount: 1 };
        if (/INSERT INTO accounting_ledger/.test(sql)) {
          return { rows: [{ id: 'ledger-1', inserted: true }], rowCount: 1 };
        }
        if (/SELECT id, stock_applied FROM pos_documents/.test(sql)) {
          return { rows: [{ id: doc.id, stock_applied: true }], rowCount: 1 };
        }
        return { rows: [], rowCount: 0 };
      }),
      release: vi.fn(),
    };
    (pool.connect as any).mockResolvedValue(client);
    return client;
  }

  it('refuses to take money against a zero-total document', async () => {
    const doc = { id: DOC_A, status: 'unpaid', total: '0.00', doc_type: 'invoice', shift_id: null, tax_pct: '0', currency: 'USD' };
    const client = mockClient(doc, '0.00');

    const res = await request(createApp())
      .post(`/api/pos/documents/${DOC_A}/payments`)
      .send({ amount: 380, method: 'ecocash' });

    expect(res.status).toBe(422);
    expect(res.body.code).toBe('NO_BALANCE_DUE');
    const sqls = client.query.mock.calls.map((c: any[]) => String(c[0]));
    expect(sqls.some((s) => /INSERT INTO pos_document_payments/.test(s))).toBe(false);
    expect(sqls).toContain('ROLLBACK');
  });

  it('explains a zero balance instead of "amount must be positive"', async () => {
    // The invoice SPA clamps the typed amount to the outstanding balance, so a
    // $0.00 document made it post amount 0 and surface the misleading message.
    const doc = { id: DOC_A, status: 'draft', total: '0.00', doc_type: 'invoice', shift_id: null, tax_pct: '0', currency: 'USD' };
    const client = mockClient(doc, '0.00');

    const res = await request(createApp())
      .post(`/api/pos/documents/${DOC_A}/payments`)
      .send({ amount: 0, method: 'cash' });

    expect(res.status).toBe(422);
    expect(res.body.code).toBe('NO_BALANCE_DUE');
    expect(client.query.mock.calls.map((c: any[]) => String(c[0]))).toContain('ROLLBACK');
  });

  it('still rejects a non-positive amount when a balance is due', async () => {
    const doc = { id: DOC_A, status: 'unpaid', total: '250.00', doc_type: 'invoice', shift_id: null, tax_pct: '0', currency: 'USD' };
    mockClient(doc, '0.00');

    const res = await request(createApp())
      .post(`/api/pos/documents/${DOC_A}/payments`)
      .send({ amount: 0, method: 'cash' });

    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/positive/i);
  });

  it('rejects a payment larger than the outstanding balance', async () => {
    const doc = { id: DOC_A, status: 'unpaid', total: '250.00', doc_type: 'invoice', shift_id: null, tax_pct: '0', currency: 'USD' };
    const client = mockClient(doc, '0.00');

    const res = await request(createApp())
      .post(`/api/pos/documents/${DOC_A}/payments`)
      .send({ amount: 380, method: 'ecocash' });

    expect(res.status).toBe(422);
    expect(res.body.code).toBe('PAYMENT_EXCEEDS_BALANCE');
    expect(res.body.balanceDue).toBe(250);
    expect(client.query.mock.calls.map((c: any[]) => String(c[0])).some((s) => /INSERT INTO pos_document_payments/.test(s))).toBe(false);
  });

  it('settles the balance atomically and marks the document paid', async () => {
    const doc = { id: DOC_A, status: 'partial', total: '250.00', doc_type: 'invoice', shift_id: null, tax_pct: '0', currency: 'USD' };
    const client = mockClient(doc, '100.00', '250.00');

    const res = await request(createApp())
      .post(`/api/pos/documents/${DOC_A}/payments`)
      .send({ amount: 150, method: 'ecocash' });

    expect(res.status).toBe(200);
    const update = client.query.mock.calls.find((c: any[]) => /UPDATE pos_documents SET amount_paid/.test(String(c[0])));
    expect(update).toBeTruthy();
    expect(update![1][2]).toBe(250);
    expect(update![1][3]).toBe('paid');
  });
});

