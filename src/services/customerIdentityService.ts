import { pool } from '../db/pool';

type Queryable = { query: (sql: string, params?: any[]) => Promise<{ rows: any[]; rowCount?: number }> };

export type IdentityType = 'email' | 'phone';

export interface NormalizedIdentity {
  type: IdentityType;
  value: string;
}

export interface WifiCustomer {
  id: string;
  full_name: string | null;
  status: string;
  strict_device_lock: boolean;
  created_at: string;
  updated_at: string;
}

export function normalizeEmail(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const v = raw.trim().toLowerCase();
  if (!v || v.length > 254) return null;
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v)) return null;
  return v;
}

export function normalizePhone(raw: unknown): string | null {
  if (typeof raw !== 'string' && typeof raw !== 'number') return null;
  let d = String(raw).trim().replace(/[^\d+]/g, '');
  if (!d) return null;
  if (d.startsWith('00')) d = '+' + d.slice(2);
  if (d.startsWith('0')) d = '+263' + d.slice(1);
  if (/^263\d{9}$/.test(d)) d = '+' + d;
  if (!/^\+[1-9]\d{7,14}$/.test(d)) return null;
  return d;
}

export function phoneLast4(raw: unknown): string | null {
  const n = normalizePhone(raw);
  if (!n) return null;
  const digits = n.replace(/\D/g, '');
  return digits.length >= 4 ? digits.slice(-4) : null;
}

export function normalizeIdentity(type: IdentityType, raw: unknown): string | null {
  return type === 'email' ? normalizeEmail(raw) : normalizePhone(raw);
}

export async function recordCustomerEvent(
  db: Queryable,
  customerId: string | null,
  eventType: string,
  metadata: Record<string, unknown> = {}
): Promise<void> {
  await db.query(
    `INSERT INTO wifi_customer_events (customer_id, event_type, metadata) VALUES ($1, $2, $3::jsonb)`,
    [customerId, eventType, JSON.stringify(metadata)]
  );
}

async function findCustomerIdsByIdentity(db: Queryable, type: IdentityType, value: string): Promise<string[]> {
  const { rows } = await db.query(
    `SELECT customer_id FROM wifi_customer_identities WHERE type = $1 AND value = $2`,
    [type, value]
  );
  return rows.map((r: any) => String(r.customer_id));
}

export async function getCustomerById(db: Queryable, id: string): Promise<WifiCustomer | null> {
  const { rows } = await db.query(`SELECT * FROM wifi_customers WHERE id = $1 LIMIT 1`, [id]);
  return (rows[0] as WifiCustomer) || null;
}

export async function ensureLoyaltyProfile(db: Queryable, customerId: string): Promise<void> {
  await db.query(
    `INSERT INTO wifi_customer_loyalty_profiles (customer_id) VALUES ($1)
     ON CONFLICT (customer_id) DO NOTHING`,
    [customerId]
  );
}

export async function upsertIdentity(
  db: Queryable,
  customerId: string,
  type: IdentityType,
  rawValue: unknown,
  opts: { verified?: boolean; primary?: boolean; source?: string } = {}
): Promise<NormalizedIdentity | null> {
  const value = normalizeIdentity(type, rawValue);
  if (!value) return null;
  const existingOwners = await findCustomerIdsByIdentity(db, type, value);
  const ownedByOther = existingOwners.some((id) => id !== customerId);
  if (ownedByOther) {
    await db.query(
      `INSERT INTO wifi_ambiguous_identities_review (identity_type, identity_value, reason, source_table, source_ids, status)
       VALUES ($1, $2, $3, $4, $5::jsonb, 'pending')`,
      [type, value, 'identity_already_linked_to_different_customer', 'wifi_customer_identities', JSON.stringify({ attemptedCustomerId: customerId, existingOwners })]
    );
    await recordCustomerEvent(db, customerId, 'identity_link_blocked', { type, value, existingOwners, source: opts.source || null });
    return null;
  }
  await db.query(
    `INSERT INTO wifi_customer_identities (customer_id, type, value, verified_at, is_primary)
     VALUES ($1, $2, $3, $4, $5)
     ON CONFLICT (type, value) DO UPDATE SET
       verified_at = COALESCE(wifi_customer_identities.verified_at, EXCLUDED.verified_at),
       is_primary = (wifi_customer_identities.is_primary OR EXCLUDED.is_primary)`,
    [customerId, type, value, opts.verified ? new Date().toISOString() : null, !!opts.primary]
  );
  return { type, value };
}

export interface ResolveCustomerInput {
  fullName?: string | null;
  email?: string | null;
  phone?: string | null;
  source?: string;
  allowCreate?: boolean;
}

export async function resolveOrCreateCustomer(
  input: ResolveCustomerInput,
  db: Queryable = pool
): Promise<{ customer: WifiCustomer; created: boolean; ambiguous: boolean } | null> {
  const email = normalizeEmail(input.email);
  const phone = normalizePhone(input.phone);
  if (!email && !phone) return null;

  const emailOwners = email ? await findCustomerIdsByIdentity(db, 'email', email) : [];
  const phoneOwners = phone ? await findCustomerIdsByIdentity(db, 'phone', phone) : [];
  const allOwners = Array.from(new Set([...emailOwners, ...phoneOwners]));

  if (emailOwners.length > 1 || phoneOwners.length > 1) {
    await db.query(
      `INSERT INTO wifi_ambiguous_identities_review (identity_type, identity_value, reason, source_table, source_ids, status)
       VALUES ($1,$2,$3,$4,$5::jsonb,'pending')`,
      [emailOwners.length > 1 ? 'email' : 'phone', emailOwners.length > 1 ? email : phone, 'identity_maps_to_multiple_customers', 'wifi_customer_identities', JSON.stringify({ emailOwners, phoneOwners, source: input.source || null })]
    );
    return null;
  }

  if (emailOwners.length === 1 && phoneOwners.length === 1 && emailOwners[0] !== phoneOwners[0]) {
    await db.query(
      `INSERT INTO wifi_ambiguous_identities_review (identity_type, identity_value, reason, source_table, source_ids, status)
       VALUES ('phone',$1,$2,'wifi_customer_identities',$3::jsonb,'pending')`,
      [phone, 'email_and_phone_belong_to_different_customers', JSON.stringify({ email, emailOwner: emailOwners[0], phone, phoneOwner: phoneOwners[0], source: input.source || null })]
    );
    const customer = await getCustomerById(db, emailOwners[0]);
    if (!customer) return null;
    return { customer, created: false, ambiguous: true };
  }

  let customer: WifiCustomer | null = null;
  let created = false;
  if (allOwners.length === 1) {
    customer = await getCustomerById(db, allOwners[0]);
  }
  if (!customer) {
    if (input.allowCreate === false) return null;
    const fullName = typeof input.fullName === 'string' && input.fullName.trim() ? input.fullName.trim().slice(0, 120) : null;
    const ins = await db.query(
      `INSERT INTO wifi_customers (full_name, status) VALUES ($1, 'active') RETURNING *`,
      [fullName]
    );
    customer = ins.rows[0] as WifiCustomer;
    created = true;
    await ensureLoyaltyProfile(db, customer.id);
    await recordCustomerEvent(db, customer.id, 'customer_created', { source: input.source || null });
  } else {
    await ensureLoyaltyProfile(db, customer.id);
    if (input.fullName && !customer.full_name) {
      await db.query(`UPDATE wifi_customers SET full_name = $2, updated_at = NOW() WHERE id = $1 AND (full_name IS NULL OR full_name = '')`, [customer.id, input.fullName.trim().slice(0, 120)]);
      customer.full_name = input.fullName.trim().slice(0, 120);
    }
  }

  if (email) await upsertIdentity(db, customer.id, 'email', email, { primary: true, source: input.source });
  if (phone) await upsertIdentity(db, customer.id, 'phone', phone, { primary: !email, source: input.source });
  return { customer, created, ambiguous: false };
}

export async function linkSaleAndVoucher(
  db: Queryable,
  args: { customerId: string; saleId?: string | null; voucherId?: string | null; voucherCode?: string | null; userId?: string | null; source?: string | null }
): Promise<void> {
  const { customerId, saleId, voucherId, voucherCode, userId, source } = args;
  if (saleId) {
    await db.query(`UPDATE sales SET customer_id = $1 WHERE id = $2 AND customer_id IS NULL`, [customerId, saleId]);
  }
  if (voucherId) {
    await db.query(`UPDATE vouchers SET customer_id = $1, source = COALESCE(source, $3) WHERE id = $2 AND (customer_id IS NULL OR customer_id = $1)`, [customerId, voucherId, source || null]);
  } else if (voucherCode) {
    await db.query(`UPDATE vouchers SET customer_id = $1, source = COALESCE(source, $3) WHERE lower(code) = lower($2) AND (customer_id IS NULL OR customer_id = $1)`, [customerId, voucherCode, source || null]);
  }
  if (userId) {
    await db.query(`UPDATE users SET customer_id = $1 WHERE id = $2 AND customer_id IS NULL`, [customerId, userId]);
  }
  await recordCustomerEvent(db, customerId, 'customer_linked', { saleId: saleId || null, voucherId: voucherId || null, voucherCode: voucherCode || null, userId: userId || null, source: source || null });
}

export interface ClaimVoucherResult {
  ok: boolean;
  error?: string;
  voucherCode?: string;
  customerId?: string;
}

export async function claimVoucherWithPin(
  db: Queryable,
  args: { voucherCode: string; phoneLast4: string; email?: string | null; fullName?: string | null; source?: string }
): Promise<ClaimVoucherResult> {
  const code = String(args.voucherCode || '').trim().toLowerCase();
  const last4 = String(args.phoneLast4 || '').replace(/\D/g, '').slice(-4);
  if (!code) return { ok: false, error: 'Voucher PIN is required.' };
  if (!/^\d{4}$/.test(last4)) return { ok: false, error: 'Phone last 4 digits are required.' };

  const { rows } = await db.query(
    `SELECT v.id, v.code, v.customer_id, v.holder_phone,
            (SELECT u.phone FROM users u WHERE upper(u.voucher_code)=upper(v.code) ORDER BY u.created_at DESC LIMIT 1) AS user_phone
       FROM vouchers v
      WHERE lower(v.code) = lower($1) AND v.deleted_at IS NULL
      LIMIT 1`,
    [code]
  );
  const v = rows[0];
  if (!v) return { ok: false, error: 'Voucher not found.' };
  if (v.customer_id) return { ok: false, error: 'This voucher is already linked to an account.' };

  const candidates = [v.holder_phone, v.user_phone].filter(Boolean);
  const match = candidates.some((p) => phoneLast4(p) === last4);
  if (!match) return { ok: false, error: 'Voucher details did not match.' };

  const phone = normalizePhone(v.holder_phone || v.user_phone);
  const email = normalizeEmail(args.email);
  const resolved = await resolveOrCreateCustomer({
    fullName: args.fullName || null,
    email,
    phone,
    source: args.source || 'pin_claim',
    allowCreate: true,
  }, db);
  if (!resolved) return { ok: false, error: 'Could not verify account details. Please contact support.' };
  if (resolved.ambiguous && !email) {
    return { ok: false, error: 'This phone number needs manual verification. Please sign in with your email or contact support.' };
  }

  const link = await db.query(
    `UPDATE vouchers SET customer_id = $1, source = COALESCE(source, 'pin_claim')
      WHERE id = $2 AND customer_id IS NULL
      RETURNING id`,
    [resolved.customer.id, v.id]
  );
  if ((link.rowCount ?? 0) === 0) return { ok: false, error: 'This voucher is already linked to an account.' };

  await db.query(`UPDATE users SET customer_id = $1 WHERE upper(voucher_code)=upper($2) AND customer_id IS NULL`, [resolved.customer.id, v.code]);
  await recordCustomerEvent(db, resolved.customer.id, 'voucher_claimed_by_pin', { voucherCode: v.code, source: args.source || 'pin_claim' });
  return { ok: true, voucherCode: v.code, customerId: resolved.customer.id };
}
