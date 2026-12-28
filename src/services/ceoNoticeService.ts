import { randomUUID } from 'crypto';
import type { PoolClient } from 'pg';
import { pool } from '../db/pool';
import { sendTransactionalEmail } from './notificationService';
import {
  buildCeoNoticeEmail,
  buildTestNoticeEmail,
  isOnlinePaymentMethod,
  type CeoDepletionPayload,
  type CeoNoticePayload,
  type CeoNoticeSale,
  type CeoSaleBatch,
  type CeoSaleNoticePayload,
} from './ceoNoticeTemplates';

/**
 * CEO ledger notices for Preyone UltraNet WiFi.
 *
 * The `sales` table remains the single source of revenue truth. This module is
 * an outbox beside it: every qualifying sale gets a `ceo_notices` row, a small
 * worker (one per PM2 cluster, claimed atomically) sends it, and
 * `ceo_notice_sales` links each notice back to the exact ledger row(s) it
 * covers. An SMTP outage therefore cannot roll back or delay a sale.
 */

export const CEO_NOTICE_KEYS = {
  saleAlerts: 'ceo_notice_sale_alerts',
  depletionAlerts: 'ceo_notice_depletion_alerts',
  threshold: 'ceo_notice_sale_threshold',
  recipients: 'ceo_notice_recipients',
  startAt: 'ceo_notice_start_at',
} as const;

export const DEFAULT_CEO_SALE_THRESHOLD = 4.99;
export const MAX_CEO_NOTICE_ATTEMPTS = 8;

export interface CeoNoticeSettings {
  saleAlerts: boolean;
  depletionAlerts: boolean;
  threshold: number;
  recipients: string[];
  startAt: Date | null;
}

interface SettingsCache {
  at: number;
  value: CeoNoticeSettings;
}

const SETTINGS_CACHE_MS = 60_000;
let settingsCache: SettingsCache | null = null;

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function normalizeCeoSaleThreshold(value: unknown): number {
  const n = Number(value);
  if (!Number.isFinite(n) || n < 0) return DEFAULT_CEO_SALE_THRESHOLD;
  return Math.round(n * 100) / 100;
}

export function parseCeoRecipients(value: unknown): string[] {
  const parts = Array.isArray(value) ? value : String(value ?? '').split(/[,;\s]+/);
  const seen = new Set<string>();
  for (const part of parts) {
    const email = String(part || '').trim().toLowerCase();
    if (!EMAIL_RE.test(email)) continue;
    seen.add(email);
  }
  return Array.from(seen);
}

function boolSetting(value: unknown, fallback: boolean): boolean {
  if (value == null || String(value).trim() === '') return fallback;
  const normalized = String(value).trim().toLowerCase();
  return !['0', 'false', 'off', 'no', 'disabled'].includes(normalized);
}

/** Load the settings once per 60s per worker. Never throws. */
export async function loadCeoNoticeSettings(force = false): Promise<CeoNoticeSettings> {
  if (!force && settingsCache && Date.now() - settingsCache.at < SETTINGS_CACHE_MS) {
    return settingsCache.value;
  }
  let value: CeoNoticeSettings = {
    saleAlerts: true,
    depletionAlerts: true,
    threshold: DEFAULT_CEO_SALE_THRESHOLD,
    recipients: [],
    startAt: null,
  };
  try {
    const { rows } = await pool.query(
      `SELECT key, value FROM settings WHERE key = ANY($1::text[])`,
      [[
        CEO_NOTICE_KEYS.saleAlerts,
        CEO_NOTICE_KEYS.depletionAlerts,
        CEO_NOTICE_KEYS.threshold,
        CEO_NOTICE_KEYS.recipients,
        CEO_NOTICE_KEYS.startAt,
      ]]
    );
    const byKey = new Map<string, string>(rows.map((row: any) => [String(row.key), String(row.value)]));
    const rawStart = byKey.get(CEO_NOTICE_KEYS.startAt);
    const parsedStart = rawStart ? new Date(rawStart) : null;
    value = {
      saleAlerts: boolSetting(byKey.get(CEO_NOTICE_KEYS.saleAlerts), true),
      depletionAlerts: boolSetting(byKey.get(CEO_NOTICE_KEYS.depletionAlerts), true),
      threshold: normalizeCeoSaleThreshold(byKey.get(CEO_NOTICE_KEYS.threshold)),
      recipients: parseCeoRecipients(byKey.get(CEO_NOTICE_KEYS.recipients)),
      startAt: parsedStart && !Number.isNaN(parsedStart.getTime()) ? parsedStart : null,
    };
  } catch (err) {
    console.error('[ceo-notices] settings read failed; using defaults', err);
  }
  settingsCache = { at: Date.now(), value };
  return value;
}

/** Test hook. */
export function __resetCeoNoticeSettingsForTests(): void {
  settingsCache = null;
}

export function isSmtpConfigured(): boolean {
  return Boolean(
    process.env.SMTP_HOST &&
      process.env.SMTP_PORT &&
      process.env.SMTP_USER &&
      process.env.SMTP_PASS
  );
}

/**
 * A completed sale needs a CEO email when it was paid online (any amount) or
 * when it meets the cash/staff threshold. The public WiFi store sells $1 and
 * $1.99 packages, so an amount-only threshold would silently skip those online
 * purchases. Keep this helper in sync with the SQL predicate used by the
 * match-up overview and ledger queries.
 */
export function requiresCeoNotice(
  amount: unknown,
  paymentMethod: string | null | undefined,
  threshold: number
): boolean {
  if (isOnlinePaymentMethod(paymentMethod)) return true;
  const value = Number(amount);
  return Number.isFinite(value) && value >= threshold;
}

/**
 * SQL twin of `isOnlinePaymentMethod` for aggregate queries. Cash methods
 * (including "Cash (POS)") are the only ones excluded; every other recorded
 * method is an online payment.
 */
function onlinePaymentSql(alias = 's'): string {
  return `(COALESCE(${alias}.payment_method, '') <> '' AND ${alias}.payment_method !~* '^cash([^a-z0-9_]|$)')`;
}

/** SQL twin of `requiresCeoNotice`: online payment OR amount at/above threshold. */
function requiredNoticeSql(thresholdParam: string, alias = 's'): string {
  return `(${onlinePaymentSql(alias)} OR ${alias}.amount >= ${thresholdParam}::numeric)`;
}

export interface RecipientResolution {
  recipients: string[];
  source: 'setting' | 'ceo-account' | 'env' | 'fallback';
}

/**
 * Recipient order: explicit setting -> every approved CEO admin account ->
 * CEO_NOTICE_EMAIL -> ceo@preyone.com. A CEO email change in Admin Users takes
 * effect on the next send without a code change.
 */
export async function resolveCeoRecipients(settings?: CeoNoticeSettings): Promise<RecipientResolution> {
  const current = settings ?? (await loadCeoNoticeSettings());
  if (current.recipients.length > 0) {
    return { recipients: current.recipients, source: 'setting' };
  }
  try {
    const { rows } = await pool.query(
      `SELECT email FROM admin_users
        WHERE role = 'CEO' AND approved = TRUE AND deleted_at IS NULL
        ORDER BY created_at ASC`
    );
    const emails = parseCeoRecipients(rows.map((row: any) => row.email));
    if (emails.length > 0) return { recipients: emails, source: 'ceo-account' };
  } catch (err) {
    console.error('[ceo-notices] CEO recipient lookup failed', err);
  }
  const envEmail = parseCeoRecipients(process.env.CEO_NOTICE_EMAIL || '');
  if (envEmail.length > 0) return { recipients: envEmail, source: 'env' };
  return { recipients: ['ceo@preyone.com'], source: 'fallback' };
}

export interface CeoNoticeSettingsView extends RecipientResolution {
  saleAlerts: boolean;
  depletionAlerts: boolean;
  threshold: number;
  explicitRecipients: string[];
  startAt: string | null;
  smtpConfigured: boolean;
}

export async function getCeoNoticeSettingsView(): Promise<CeoNoticeSettingsView> {
  const settings = await loadCeoNoticeSettings(true);
  const recipients = await resolveCeoRecipients(settings);
  return {
    saleAlerts: settings.saleAlerts,
    depletionAlerts: settings.depletionAlerts,
    threshold: settings.threshold,
    explicitRecipients: settings.recipients,
    recipients: recipients.recipients,
    source: recipients.source,
    startAt: settings.startAt ? settings.startAt.toISOString() : null,
    smtpConfigured: isSmtpConfigured(),
  };
}

export interface SaveCeoNoticeSettingsInput {
  saleAlerts?: boolean;
  depletionAlerts?: boolean;
  threshold?: number | string;
  recipients?: string | string[];
}

export async function saveCeoNoticeSettings(
  input: SaveCeoNoticeSettingsInput,
  actorId?: string | null
): Promise<CeoNoticeSettingsView> {
  const current = await loadCeoNoticeSettings(true);
  const threshold =
    input.threshold == null || String(input.threshold).trim() === ''
      ? current.threshold
      : normalizeCeoSaleThreshold(input.threshold);
  const recipients =
    input.recipients == null ? current.recipients : parseCeoRecipients(input.recipients);
  const saleAlerts = input.saleAlerts == null ? current.saleAlerts : input.saleAlerts !== false;
  const depletionAlerts =
    input.depletionAlerts == null ? current.depletionAlerts : input.depletionAlerts !== false;

  await pool.query(
    `INSERT INTO settings (key, value, updated_at, updated_by)
     SELECT k, v, NOW(), $3::uuid
     FROM unnest($1::text[], $2::text[]) AS t(k, v)
     ON CONFLICT (key) DO UPDATE
       SET value = EXCLUDED.value,
           updated_at = NOW(),
           updated_by = EXCLUDED.updated_by`,
    [
      [
        CEO_NOTICE_KEYS.saleAlerts,
        CEO_NOTICE_KEYS.depletionAlerts,
        CEO_NOTICE_KEYS.threshold,
        CEO_NOTICE_KEYS.recipients,
      ],
      [
        saleAlerts ? '1' : '0',
        depletionAlerts ? '1' : '0',
        String(threshold),
        recipients.join(','),
      ],
      actorId || null,
    ]
  );

  __resetCeoNoticeSettingsForTests();
  return getCeoNoticeSettingsView();
}

interface SaleRowForNotice {
  id: string;
  voucher_code: string;
  amount: number;
  currency: string;
  payment_method: string | null;
  sold_at: Date | string;
  payment_status?: string | null;
}

async function readSaleForNotice(
  client: Pick<PoolClient, 'query'> | typeof pool,
  saleId: string
): Promise<SaleRowForNotice | null> {
  const { rows } = await client.query(
    `SELECT id, voucher_code, amount::float AS amount, currency, payment_method, sold_at, payment_status
       FROM sales WHERE id = $1`,
    [saleId]
  );
  return rows[0] ?? null;
}

async function insertSaleNotice(
  client: Pick<PoolClient, 'query'>,
  sale: SaleRowForNotice,
  settings: CeoNoticeSettings
): Promise<string | null> {
  if (!settings.saleAlerts) return null;
  // Credit sales are not collected revenue yet; their sale notice is queued
  // only after an admin marks the payment received.
  if (String(sale.payment_status || 'paid') === 'pending_payment') return null;
  if (!requiresCeoNotice(sale.amount, sale.payment_method, settings.threshold)) return null;
  const soldAt = sale.sold_at instanceof Date ? sale.sold_at : new Date(sale.sold_at);
  if (settings.startAt && soldAt.getTime() < settings.startAt.getTime()) return null;

  const dedupeKey = `sale:${sale.id}`;
  const { rows } = await client.query(
    `INSERT INTO ceo_notices (kind, dedupe_key, voucher_code, payload)
     VALUES ('sale', $1, $2, '{}'::jsonb)
     ON CONFLICT (dedupe_key) DO NOTHING
     RETURNING id`,
    [dedupeKey, sale.voucher_code]
  );
  if (rows.length === 0) return null;
  const noticeId = rows[0].id as string;

  await client.query(
    `INSERT INTO ceo_notice_sales (notice_id, sale_id)
     VALUES ($1::uuid, $2::uuid)
     ON CONFLICT (sale_id) DO NOTHING`,
    [noticeId, sale.id]
  );

  // If the sale was already linked to a different notice, do not leave an
  // empty duplicate notice behind.
  const { rowCount } = await client.query(
    `DELETE FROM ceo_notices n
      WHERE n.id = $1
        AND NOT EXISTS (SELECT 1 FROM ceo_notice_sales x WHERE x.notice_id = n.id)`,
    [noticeId]
  );
  return (rowCount ?? 0) > 0 ? null : noticeId;
}

/**
 * Queue a single sale inside an existing transaction. Wrapped in a savepoint:
 * an outbox failure must never abort the sale/payment transaction.
 */
export async function queueSaleNoticeInTransaction(
  client: PoolClient,
  saleId: string,
  settings?: CeoNoticeSettings
): Promise<string | null> {
  try {
    await client.query('SAVEPOINT ceo_notice_queue');
    const sale = await readSaleForNotice(client, saleId);
    if (!sale) {
      await client.query('RELEASE SAVEPOINT ceo_notice_queue');
      return null;
    }
    const current = settings ?? (await loadCeoNoticeSettings());
    const noticeId = await insertSaleNotice(client, sale, current);
    await client.query('RELEASE SAVEPOINT ceo_notice_queue');
    return noticeId;
  } catch (err) {
    try {
      await client.query('ROLLBACK TO SAVEPOINT ceo_notice_queue');
    } catch {
      /* the savepoint may not exist if the error happened before it */
    }
    console.error('[ceo-notices] queue sale notice failed (sale still committed)', err);
    return null;
  }
}

/** Queue a single sale outside a transaction (staff single-sale route). */
export async function queueSaleNotice(
  saleId: string,
  settingsOverride?: CeoNoticeSettings
): Promise<string | null> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const sale = await readSaleForNotice(client, saleId);
    if (!sale) {
      await client.query('COMMIT');
      return null;
    }
    const settings = settingsOverride ?? (await loadCeoNoticeSettings());
    const noticeId = await insertSaleNotice(client, sale, settings);
    await client.query('COMMIT');
    return noticeId;
  } catch (err) {
    try { await client.query('ROLLBACK'); } catch { /* ignore */ }
    console.error('[ceo-notices] queue sale notice failed (sale still committed)', err);
    return null;
  } finally {
    client.release();
  }
}

export interface BulkNoticeInput {
  batchId: string;
  saleIds: string[];
  unitAmount: number;
  totalAmount: number;
  packageTier: string | null;
  paymentMethod: string | null;
  soldBy: string | null;
}

/** Queue one digest for a bulk batch / approval batch inside its transaction. */
export async function queueBulkSaleNoticeInTransaction(
  client: PoolClient,
  input: BulkNoticeInput,
  settings?: CeoNoticeSettings
): Promise<string | null> {
  if (input.saleIds.length === 0) return null;
  try {
    await client.query('SAVEPOINT ceo_bulk_notice_queue');
    const current = settings ?? (await loadCeoNoticeSettings());
    if (
      !current.saleAlerts ||
      !requiresCeoNotice(input.totalAmount, input.paymentMethod, current.threshold)
    ) {
      await client.query('RELEASE SAVEPOINT ceo_bulk_notice_queue');
      return null;
    }

    const dedupeKey = `bulk:${input.batchId}`;
    const batch: CeoSaleBatch = {
      id: input.batchId,
      count: input.saleIds.length,
      unit_amount: input.unitAmount,
      total_amount: input.totalAmount,
      package_tier: input.packageTier,
      payment_method: input.paymentMethod,
      sold_by_name: input.soldBy,
    };

    const { rows } = await client.query(
      `INSERT INTO ceo_notices (kind, dedupe_key, payload)
       VALUES ('sale', $1, $2::jsonb)
       ON CONFLICT (dedupe_key) DO NOTHING
       RETURNING id`,
      [dedupeKey, JSON.stringify({ batch })]
    );
    if (rows.length === 0) {
      await client.query('RELEASE SAVEPOINT ceo_bulk_notice_queue');
      return null;
    }
    const noticeId = rows[0].id as string;

    await client.query(
      `INSERT INTO ceo_notice_sales (notice_id, sale_id)
       SELECT $1::uuid, unnest($2::uuid[])
       ON CONFLICT (sale_id) DO NOTHING`,
      [noticeId, input.saleIds]
    );

    const { rowCount } = await client.query(
      `DELETE FROM ceo_notices n
        WHERE n.id = $1
          AND NOT EXISTS (SELECT 1 FROM ceo_notice_sales x WHERE x.notice_id = n.id)`,
      [noticeId]
    );
    await client.query('RELEASE SAVEPOINT ceo_bulk_notice_queue');
    return (rowCount ?? 0) > 0 ? null : noticeId;
  } catch (err) {
    try {
      await client.query('ROLLBACK TO SAVEPOINT ceo_bulk_notice_queue');
    } catch {
      /* ignore */
    }
    console.error('[ceo-notices] queue bulk notice failed (sales still committed)', err);
    return null;
  }
}

export interface DepletionNoticeInput {
  voucherCode: string;
  tierSlot: number;
  pct: number;
  usedMb: number;
  totalMb: number;
}

/**
 * Queue one CEO notice for a threshold crossing. The caller (voucher monitor)
 * has already won the atomic `voucher_alert_state` claim, so this is exactly
 * once per crossing; the dedupe key is a second safety net across restarts.
 * Only vouchers with a real sale are eligible by default.
 */
export async function queueDepletionNotice(input: DepletionNoticeInput): Promise<string | null> {
  try {
    const settings = await loadCeoNoticeSettings();
    if (!settings.depletionAlerts) return null;

    const { rows: saleRows } = await pool.query(
      `SELECT id FROM sales WHERE voucher_code = $1 ORDER BY sold_at DESC LIMIT 1`,
      [input.voucherCode]
    );
    if (saleRows.length === 0) return null;

    // The monitor deliberately re-pushes as usage climbs by 1 MB; that is
    // useful for the in-browser banner but would flood the CEO. Allow at most
    // one depletion email per voucher + tier per cooldown window. A renew or
    // quota reset re-arms the alert after the window naturally.
    const cooldownHours = Math.max(1, Number(process.env.CEO_DEPLETION_COOLDOWN_HOURS) || 12);
    const recent = await pool.query(
      `SELECT id FROM ceo_notices
        WHERE kind = 'depletion'
          AND voucher_code = $1
          AND COALESCE(payload->>'tier_slot', '') = $2
          AND created_at > NOW() - ($3::int || ' hours')::interval
        LIMIT 1`,
      [input.voucherCode, String(input.tierSlot), cooldownHours]
    );
    if (recent.rows.length > 0) return null;

    const dedupeKey = `depletion:${input.voucherCode}:${input.tierSlot}:${Math.round(Number(input.usedMb) || 0)}`;
    const payload = {
      tier_slot: input.tierSlot,
      pct: input.pct,
      used_mb: input.usedMb,
      total_mb: input.totalMb,
      sale_id: saleRows[0].id,
    };
    const { rows } = await pool.query(
      `INSERT INTO ceo_notices (kind, dedupe_key, voucher_code, payload)
       VALUES ('depletion', $1, $2, $3::jsonb)
       ON CONFLICT (dedupe_key) DO NOTHING
       RETURNING id`,
      [dedupeKey, input.voucherCode, JSON.stringify(payload)]
    );
    return rows[0]?.id ?? null;
  } catch (err) {
    console.error('[ceo-notices] queue depletion notice failed', err);
    return null;
  }
}

function saleFromDbRow(row: any): CeoNoticeSale {
  return {
    id: String(row.id),
    voucher_code: String(row.voucher_code || ''),
    amount: Number(row.amount) || 0,
    currency: String(row.currency || 'USD'),
    sale_type: String(row.sale_type || 'new'),
    payment_method: row.payment_method ? String(row.payment_method) : null,
    payment_reference: row.payment_reference ? String(row.payment_reference) : null,
    sold_at: row.sold_at instanceof Date ? row.sold_at.toISOString() : String(row.sold_at || ''),
    sold_by_name: row.sold_by_name ? String(row.sold_by_name) : null,
    package_tier: row.package_tier ? String(row.package_tier) : null,
    holder_name: row.holder_name ? String(row.holder_name) : null,
    holder_phone: row.holder_phone ? String(row.holder_phone) : null,
  };
}

async function readNoticeSales(noticeId: string): Promise<CeoNoticeSale[]> {
  const { rows } = await pool.query(
    `SELECT s.id, s.voucher_code, s.amount::float AS amount, s.currency,
            s.sale_type, s.payment_method, s.payment_reference, s.sold_at,
            s.sold_by_name, v.package_tier, v.holder_name, v.holder_phone
       FROM ceo_notice_sales ns
       JOIN sales s ON s.id = ns.sale_id
       LEFT JOIN vouchers v ON v.id = s.voucher_id
      WHERE ns.notice_id = $1
      ORDER BY s.sold_at ASC, s.id ASC`,
    [noticeId]
  );
  return rows.map(saleFromDbRow);
}

async function readLedgerTotals(currency = 'USD'): Promise<CeoSaleNoticePayload['totals']> {
  const { rows } = await pool.query(
    `SELECT
       COALESCE(SUM(amount) FILTER (WHERE sold_at >= CURRENT_DATE), 0)::float AS today_amount,
       COUNT(*) FILTER (WHERE sold_at >= CURRENT_DATE)::int AS today_count,
       COALESCE(SUM(amount) FILTER (WHERE sold_at >= DATE_TRUNC('month', CURRENT_DATE)), 0)::float AS month_amount,
       COUNT(*) FILTER (WHERE sold_at >= DATE_TRUNC('month', CURRENT_DATE))::int AS month_count
     FROM sales
     WHERE currency = $1 AND voided_at IS NULL
       AND (payment_status IS NULL OR payment_status = 'paid')`,
    [currency]
  );
  const row = rows[0] || {};
  return {
    today_amount: Number(row.today_amount) || 0,
    today_count: Number(row.today_count) || 0,
    month_amount: Number(row.month_amount) || 0,
    month_count: Number(row.month_count) || 0,
  };
}

async function buildSalePayload(notice: any): Promise<CeoSaleNoticePayload> {
  const sales = await readNoticeSales(String(notice.id));
  const totals = await readLedgerTotals(sales[0]?.currency || 'USD');
  const stored = (notice.payload ?? {}) as Record<string, unknown>;
  let batch: CeoSaleBatch | undefined;
  if (stored.batch && typeof stored.batch === 'object') {
    const b = stored.batch as Record<string, unknown>;
    batch = {
      id: String(b.id ?? notice.id),
      count: Number(b.count ?? sales.length),
      unit_amount: Number(b.unit_amount ?? (sales.length ? Number(sales[0].amount) : 0)),
      total_amount: Number(b.total_amount ?? sales.reduce((sum, sale) => sum + sale.amount, 0)),
      package_tier: b.package_tier ? String(b.package_tier) : sales[0]?.package_tier ?? null,
      payment_method: b.payment_method ? String(b.payment_method) : sales[0]?.payment_method ?? null,
      sold_by_name: b.sold_by_name ? String(b.sold_by_name) : sales[0]?.sold_by_name ?? null,
    };
  } else if (sales.length > 1) {
    const total = sales.reduce((sum, sale) => sum + sale.amount, 0);
    batch = {
      id: String(notice.id),
      count: sales.length,
      unit_amount: sales.length ? total / sales.length : 0,
      total_amount: total,
      package_tier: sales[0]?.package_tier ?? null,
      payment_method: sales[0]?.payment_method ?? null,
      sold_by_name: sales[0]?.sold_by_name ?? null,
    };
  }
  return { kind: 'sale', sales, totals, batch };
}

async function buildDepletionPayload(notice: any): Promise<CeoDepletionPayload> {
  const stored = (notice.payload ?? {}) as Record<string, unknown>;
  const voucherCode = String(notice.voucher_code || stored.voucher_code || '');
  const { rows: saleRows } = await pool.query(
    `SELECT s.id, s.voucher_code, s.amount::float AS amount, s.currency,
            s.sale_type, s.payment_method, s.payment_reference, s.sold_at,
            s.sold_by_name, v.package_tier, v.holder_name, v.holder_phone
       FROM sales s
       LEFT JOIN vouchers v ON v.id = s.voucher_id
      WHERE s.voucher_code = $1
      ORDER BY s.sold_at DESC
      LIMIT 1`,
    [voucherCode]
  );
  const { rows: voucherRows } = await pool.query(
    `SELECT package_tier, holder_name, holder_phone
       FROM vouchers WHERE code = $1 LIMIT 1`,
    [voucherCode]
  );
  const sale = saleRows[0] ? saleFromDbRow(saleRows[0]) : null;
  const voucher = voucherRows[0] || {};
  const usedMb = Number(stored.used_mb) || 0;
  const totalMb = Number(stored.total_mb) || 0;
  return {
    kind: 'depletion',
    voucher_code: voucherCode,
    tier_slot: Number(stored.tier_slot) || 80,
    pct: Number(stored.pct) || 0,
    used_mb: usedMb,
    total_mb: totalMb,
    remaining_mb: Math.max(0, totalMb - usedMb),
    package_tier: voucher.package_tier ? String(voucher.package_tier) : sale?.package_tier ?? null,
    holder_name: voucher.holder_name ? String(voucher.holder_name) : sale?.holder_name ?? null,
    holder_phone: voucher.holder_phone ? String(voucher.holder_phone) : sale?.holder_phone ?? null,
    last_sale: sale,
  };
}

async function buildNoticePayload(notice: any): Promise<CeoNoticePayload> {
  return String(notice.kind) === 'depletion'
    ? buildDepletionPayload(notice)
    : buildSalePayload(notice);
}

function retrySeconds(attempts: number): number {
  const safe = Math.max(1, Math.min(MAX_CEO_NOTICE_ATTEMPTS, Math.trunc(attempts)));
  return Math.min(3600, 60 * Math.pow(2, safe - 1));
}

async function markNoticeFailed(id: string, attempts: number, message: string): Promise<void> {
  const seconds = retrySeconds(attempts);
  await pool.query(
    `UPDATE ceo_notices
        SET status = 'failed',
            error = $2,
            next_attempt_at = NOW() + ($3::int || ' seconds')::interval
      WHERE id = $1`,
    [id, String(message || 'send failed').slice(0, 1000), seconds]
  );
}

/**
 * Claim and send one notice. Returns true only when SMTP accepted every
 * recipient. Never throws: the worker and the request path both rely on this.
 */
export async function dispatchCeoNotice(id: string): Promise<boolean> {
  let claimed: any = null;
  try {
    const { rows } = await pool.query(
      `UPDATE ceo_notices
          SET status = 'sending', claimed_at = NOW(), attempts = attempts + 1
        WHERE id = $1
          AND status IN ('pending', 'failed')
          AND next_attempt_at <= NOW()
        RETURNING *`,
      [id]
    );
    claimed = rows[0] ?? null;
  } catch (err) {
    console.error('[ceo-notices] claim failed', err);
    return false;
  }
  if (!claimed) return false;

  const attempts = Number(claimed.attempts) || 1;
  try {
    const settings = await loadCeoNoticeSettings();
    const target = await resolveCeoRecipients(settings);
    if (target.recipients.length === 0) {
      await markNoticeFailed(id, attempts, 'No CEO recipient email is configured');
      return false;
    }

    const payload = await buildNoticePayload(claimed);
    const rendered = buildCeoNoticeEmail(payload);
    await pool.query(
      `UPDATE ceo_notices
          SET recipient = $2, subject = $3, payload = $4::jsonb
        WHERE id = $1`,
      [id, target.recipients.join(','), rendered.subject, JSON.stringify(payload)]
    );

    const sent = await sendTransactionalEmail({
      to: target.recipients,
      subject: rendered.subject,
      html: rendered.html,
      fromName: 'Preyone UltraNet',
      fromEmail: 'support@preyone.com',
    });

    if (!sent) {
      await markNoticeFailed(id, attempts, 'SMTP relay did not accept the notice');
      return false;
    }

    await pool.query(
      `UPDATE ceo_notices
          SET status = 'sent', sent_at = NOW(), error = NULL, next_attempt_at = NOW()
        WHERE id = $1`,
      [id]
    );
    return true;
  } catch (err) {
    console.error('[ceo-notices] dispatch failed', err);
    try {
      await markNoticeFailed(id, attempts, err instanceof Error ? err.message : 'Unknown send error');
    } catch (markErr) {
      console.error('[ceo-notices] failed to record send error', markErr);
    }
    return false;
  }
}

export interface DispatchSweepSummary {
  scanned: number;
  sent: number;
  failed: number;
}

/** One worker pass. Safe on every PM2 cluster; the claim is atomic. */
export async function dispatchPendingCeoNotices(limit = 20): Promise<DispatchSweepSummary> {
  const summary: DispatchSweepSummary = { scanned: 0, sent: 0, failed: 0 };
  try {
    await pool.query(
      `UPDATE ceo_notices
          SET status = 'failed',
              error = COALESCE(error, 'Recovered a send that was interrupted'),
              next_attempt_at = NOW()
        WHERE status = 'sending'
          AND claimed_at < NOW() - INTERVAL '10 minutes'`
    );
    const { rows } = await pool.query(
      `SELECT id FROM ceo_notices
        WHERE status IN ('pending', 'failed')
          AND next_attempt_at <= NOW()
          AND attempts < $2
        ORDER BY created_at ASC
        LIMIT $1`,
      [Math.max(1, Math.trunc(limit)), MAX_CEO_NOTICE_ATTEMPTS]
    );
    summary.scanned = rows.length;
    for (const row of rows) {
      const ok = await dispatchCeoNotice(String(row.id));
      if (ok) summary.sent += 1;
      else summary.failed += 1;
    }
  } catch (err) {
    console.error('[ceo-notices] dispatch sweep failed', err);
  }
  return summary;
}

let dispatcherTimer: ReturnType<typeof setInterval> | null = null;
let dispatcherTicking = false;

/** In-process outbox worker; disable with CEO_NOTICE_DISPATCH_DISABLED=1. */
export function startCeoNoticeDispatcher(): void {
  if (process.env.CEO_NOTICE_DISPATCH_DISABLED === '1') {
    console.log('[ceo-notices] dispatcher disabled via CEO_NOTICE_DISPATCH_DISABLED');
    return;
  }
  if (dispatcherTimer) return;
  const tick = async () => {
    if (dispatcherTicking) return;
    dispatcherTicking = true;
    try {
      const summary = await dispatchPendingCeoNotices(20);
      if (summary.scanned > 0) {
        console.log(
          `[ceo-notices] outbox: ${summary.sent} sent, ${summary.failed} failed/retrying (${summary.scanned} claimed)`
        );
      }
    } catch (err) {
      console.error('[ceo-notices] outbox tick crashed', err);
    } finally {
      dispatcherTicking = false;
    }
  };
  dispatcherTimer = setInterval(tick, 30_000);
  dispatcherTimer.unref?.();
  const first = setTimeout(tick, 5_000);
  first.unref?.();
}

export function stopCeoNoticeDispatcher(): void {
  if (dispatcherTimer) clearInterval(dispatcherTimer);
  dispatcherTimer = null;
}

/** Render exactly what was sent, or what will be sent for a pending/failed row. */
export async function previewCeoNotice(id: string): Promise<{ subject: string; html: string; kind: string } | null> {
  const { rows } = await pool.query(`SELECT * FROM ceo_notices WHERE id = $1`, [id]);
  const notice = rows[0];
  if (!notice) return null;
  if (String(notice.kind) === 'test') {
    const rendered = buildTestNoticeEmail('sale');
    return { ...rendered, kind: 'test' };
  }
  const storedPayload = notice.payload as CeoNoticePayload | null;
  const payload = notice.status === 'sent' && storedPayload && (storedPayload as any).kind
    ? storedPayload
    : await buildNoticePayload(notice);
  const rendered = buildCeoNoticeEmail(payload);
  return { ...rendered, kind: String(payload.kind) };
}

export async function previewSampleCeoNotice(kind: 'sale' | 'depletion'): Promise<{
  subject: string;
  html: string;
  kind: string;
}> {
  const rendered = buildTestNoticeEmail(kind);
  return { ...rendered, kind };
}

export interface LedgerListItem {
  id: string;
  voucher_code: string;
  amount: number;
  currency: string;
  sale_type: string;
  payment_method: string | null;
  payment_reference: string | null;
  sold_at: string;
  sold_by_name: string | null;
  package_tier: string | null;
  holder_name: string | null;
  holder_phone: string | null;
  online: boolean;
  required: boolean;
  pre_launch: boolean;
  notice_id: string | null;
  notice_status: string | null;
  notice_subject: string | null;
  notice_sent_at: string | null;
  batch_count: number;
}

export interface CeoLedgerQuery {
  from: Date;
  to: Date;
  status?: string;
  q?: string;
  page?: number;
  pageSize?: number;
}

export async function getCeoLedger(query: CeoLedgerQuery): Promise<{
  rows: LedgerListItem[];
  total: number;
  page: number;
  pageSize: number;
  threshold: number;
  startAt: string | null;
}> {
  const settings = await loadCeoNoticeSettings();
  const startAt = settings.startAt ?? new Date(0);
  const page = Math.max(1, Math.trunc(Number(query.page) || 1));
  const pageSize = Math.min(100, Math.max(10, Math.trunc(Number(query.pageSize) || 25)));
  const params: any[] = [query.from, query.to];
  const where: string[] = [
    's.sold_at >= $1::timestamptz',
    's.sold_at < $2::timestamptz',
    `(s.payment_status IS NULL OR s.payment_status = 'paid')`,
  ];

  const status = String(query.status || 'all');
  if (status === 'sent') where.push(`n.status = 'sent'`);
  else if (status === 'pending') where.push(`n.status IN ('pending', 'sending')`);
  else if (status === 'failed') where.push(`n.status = 'failed'`);
  else if (status === 'missing') {
    params.push(settings.threshold);
    where.push(`ns.notice_id IS NULL`, requiredNoticeSql(`$${params.length}`));
    params.push(startAt);
    where.push(`s.sold_at >= $${params.length}::timestamptz`);
  } else if (status === 'below') {
    params.push(settings.threshold);
    where.push(`NOT ${onlinePaymentSql()}`, `s.amount < $${params.length}::numeric`);
  }

  const search = String(query.q || '').trim();
  if (search) {
    params.push(`%${search}%`);
    const p = `$${params.length}`;
    where.push(`(s.voucher_code ILIKE ${p} OR COALESCE(s.payment_reference, '') ILIKE ${p}
      OR COALESCE(v.holder_name, '') ILIKE ${p} OR COALESCE(v.holder_phone, '') ILIKE ${p}
      OR COALESCE(s.sold_by_name, '') ILIKE ${p})`);
  }

  const whereSql = where.join(' AND ');
  const count = await pool.query(
    `SELECT COUNT(*)::int AS total
       FROM sales s
       LEFT JOIN vouchers v ON v.id = s.voucher_id
       LEFT JOIN ceo_notice_sales ns ON ns.sale_id = s.id
       LEFT JOIN ceo_notices n ON n.id = ns.notice_id
      WHERE ${whereSql}`,
    params
  );
  const total = Number(count.rows[0]?.total) || 0;

  const listParams = [...params, pageSize, (page - 1) * pageSize];
  const { rows } = await pool.query(
    `SELECT s.id, s.voucher_code, s.amount::float AS amount, s.currency, s.sale_type,
            s.payment_method, s.payment_reference, s.sold_at, s.sold_by_name, s.voided_at,
            v.package_tier, v.holder_name, v.holder_phone,
            ns.notice_id, n.status AS notice_status, n.subject AS notice_subject,
            n.sent_at AS notice_sent_at,
            COALESCE(bc.batch_count, 0)::int AS batch_count
       FROM sales s
       LEFT JOIN vouchers v ON v.id = s.voucher_id
       LEFT JOIN ceo_notice_sales ns ON ns.sale_id = s.id
       LEFT JOIN ceo_notices n ON n.id = ns.notice_id
       LEFT JOIN LATERAL (
         SELECT COUNT(*)::int AS batch_count
           FROM ceo_notice_sales x
          WHERE x.notice_id = n.id
       ) bc ON TRUE
      WHERE ${whereSql}
      ORDER BY s.sold_at DESC, s.id DESC
      LIMIT $${listParams.length - 1} OFFSET $${listParams.length}`,
    listParams
  );

  return {
    rows: rows.map((row: any) => {
      const soldAt = row.sold_at instanceof Date ? row.sold_at.toISOString() : String(row.sold_at || '');
      const soldDate = new Date(soldAt);
      return {
        id: String(row.id),
        voucher_code: String(row.voucher_code || ''),
        amount: Number(row.amount) || 0,
        currency: String(row.currency || 'USD'),
        sale_type: String(row.sale_type || 'new'),
        payment_method: row.payment_method ? String(row.payment_method) : null,
        payment_reference: row.payment_reference ? String(row.payment_reference) : null,
        sold_at: soldAt,
        sold_by_name: row.sold_by_name ? String(row.sold_by_name) : null,
        voided_at: row.voided_at ? (row.voided_at instanceof Date ? row.voided_at.toISOString() : String(row.voided_at)) : null,
        package_tier: row.package_tier ? String(row.package_tier) : null,
        holder_name: row.holder_name ? String(row.holder_name) : null,
        holder_phone: row.holder_phone ? String(row.holder_phone) : null,
        online: isOnlinePaymentMethod(row.payment_method),
        required: requiresCeoNotice(row.amount, row.payment_method, settings.threshold),
        pre_launch: soldDate.getTime() < startAt.getTime(),
        notice_id: row.notice_id ? String(row.notice_id) : null,
        notice_status: row.notice_status ? String(row.notice_status) : null,
        notice_subject: row.notice_subject ? String(row.notice_subject) : null,
        notice_sent_at: row.notice_sent_at
          ? (row.notice_sent_at instanceof Date ? row.notice_sent_at.toISOString() : String(row.notice_sent_at))
          : null,
        batch_count: Number(row.batch_count) || 0,
      };
    }),
    total,
    page,
    pageSize,
    threshold: settings.threshold,
    startAt: settings.startAt ? settings.startAt.toISOString() : null,
  };
}

export interface CeoOverview {
  total_count: number;
  total_amount: number;
  qualifying_count: number;
  qualifying_amount: number;
  below_count: number;
  below_amount: number;
  covered_count: number;
  covered_amount: number;
  sent_count: number;
  sent_amount: number;
  pending_count: number;
  failed_count: number;
  missing_count: number;
  missing_amount: number;
  prelaunch_count: number;
  depletion_sent: number;
  depletion_pending: number;
  depletion_failed: number;
  threshold: number;
  start_at: string | null;
  smtp_configured: boolean;
}

export async function getCeoOverview(from: Date, to: Date): Promise<CeoOverview> {
  const settings = await loadCeoNoticeSettings();
  const startAt = settings.startAt ?? new Date(0);
  const required = requiredNoticeSql('$3');
  const { rows } = await pool.query(
    `SELECT
       COUNT(*)::int AS total_count,
       COALESCE(SUM(s.amount), 0)::float AS total_amount,
       COUNT(*) FILTER (WHERE ${required})::int AS qualifying_count,
       COALESCE(SUM(s.amount) FILTER (WHERE ${required}), 0)::float AS qualifying_amount,
       COUNT(*) FILTER (WHERE NOT ${required})::int AS below_count,
       COALESCE(SUM(s.amount) FILTER (WHERE NOT ${required}), 0)::float AS below_amount,
       COUNT(*) FILTER (WHERE ${required} AND ns.notice_id IS NOT NULL)::int AS covered_count,
       COALESCE(SUM(s.amount) FILTER (WHERE ${required} AND ns.notice_id IS NOT NULL), 0)::float AS covered_amount,
       COUNT(*) FILTER (WHERE ${required} AND n.status = 'sent')::int AS sent_count,
       COALESCE(SUM(s.amount) FILTER (WHERE ${required} AND n.status = 'sent'), 0)::float AS sent_amount,
       COUNT(*) FILTER (WHERE ${required} AND n.status IN ('pending', 'sending'))::int AS pending_count,
       COUNT(*) FILTER (WHERE ${required} AND n.status = 'failed')::int AS failed_count,
       COUNT(*) FILTER (WHERE ${required} AND ns.notice_id IS NULL AND s.sold_at >= $4::timestamptz)::int AS missing_count,
       COALESCE(SUM(s.amount) FILTER (WHERE ${required} AND ns.notice_id IS NULL AND s.sold_at >= $4::timestamptz), 0)::float AS missing_amount,
       COUNT(*) FILTER (WHERE ${required} AND ns.notice_id IS NULL AND s.sold_at < $4::timestamptz)::int AS prelaunch_count
     FROM sales s
     LEFT JOIN ceo_notice_sales ns ON ns.sale_id = s.id
     LEFT JOIN ceo_notices n ON n.id = ns.notice_id
     WHERE s.sold_at >= $1::timestamptz AND s.sold_at < $2::timestamptz AND s.voided_at IS NULL
       AND (s.payment_status IS NULL OR s.payment_status = 'paid')`,
    [from, to, settings.threshold, startAt]
  );
  const main = rows[0] || {};

  const { rows: depletionRows } = await pool.query(
    `SELECT
       COUNT(*) FILTER (WHERE status = 'sent')::int AS sent,
       COUNT(*) FILTER (WHERE status IN ('pending', 'sending'))::int AS pending,
       COUNT(*) FILTER (WHERE status = 'failed')::int AS failed
     FROM ceo_notices
     WHERE kind = 'depletion' AND created_at >= $1::timestamptz AND created_at < $2::timestamptz`,
    [from, to]
  );
  const depletion = depletionRows[0] || {};

  return {
    total_count: Number(main.total_count) || 0,
    total_amount: Number(main.total_amount) || 0,
    qualifying_count: Number(main.qualifying_count) || 0,
    qualifying_amount: Number(main.qualifying_amount) || 0,
    below_count: Number(main.below_count) || 0,
    below_amount: Number(main.below_amount) || 0,
    covered_count: Number(main.covered_count) || 0,
    covered_amount: Number(main.covered_amount) || 0,
    sent_count: Number(main.sent_count) || 0,
    sent_amount: Number(main.sent_amount) || 0,
    pending_count: Number(main.pending_count) || 0,
    failed_count: Number(main.failed_count) || 0,
    missing_count: Number(main.missing_count) || 0,
    missing_amount: Number(main.missing_amount) || 0,
    prelaunch_count: Number(main.prelaunch_count) || 0,
    depletion_sent: Number(depletion.sent) || 0,
    depletion_pending: Number(depletion.pending) || 0,
    depletion_failed: Number(depletion.failed) || 0,
    threshold: settings.threshold,
    start_at: settings.startAt ? settings.startAt.toISOString() : null,
    smtp_configured: isSmtpConfigured(),
  };
}

export interface CeoDepletionItem {
  id: string;
  voucher_code: string;
  status: string;
  subject: string;
  recipient: string | null;
  error: string | null;
  sent_at: string | null;
  created_at: string;
  tier_slot: number;
  pct: number;
  used_mb: number;
  total_mb: number;
}

export async function getCeoDepletions(
  status: string = 'all',
  page = 1,
  pageSize = 25
): Promise<{ rows: CeoDepletionItem[]; total: number; page: number; pageSize: number }> {
  const safePage = Math.max(1, Math.trunc(Number(page) || 1));
  const safeSize = Math.min(100, Math.max(10, Math.trunc(Number(pageSize) || 25)));
  const params: any[] = ['depletion'];
  let statusSql = '';
  if (['sent', 'pending', 'failed'].includes(String(status))) {
    params.push(String(status));
    statusSql = ` AND status = $2`;
  }
  const count = await pool.query(
    `SELECT COUNT(*)::int AS total FROM ceo_notices WHERE kind = $1${statusSql}`,
    params
  );
  const listParams = [...params, safeSize, (safePage - 1) * safeSize];
  const { rows } = await pool.query(
    `SELECT id, voucher_code, status, subject, recipient, error, sent_at, created_at, payload
       FROM ceo_notices
      WHERE kind = $1${statusSql}
      ORDER BY created_at DESC
      LIMIT $${listParams.length - 1} OFFSET $${listParams.length}`,
    listParams
  );
  return {
    rows: rows.map((row: any) => {
      const payload = (row.payload ?? {}) as Record<string, unknown>;
      return {
        id: String(row.id),
        voucher_code: String(row.voucher_code || ''),
        status: String(row.status || 'pending'),
        subject: String(row.subject || ''),
        recipient: row.recipient ? String(row.recipient) : null,
        error: row.error ? String(row.error) : null,
        sent_at: row.sent_at ? (row.sent_at instanceof Date ? row.sent_at.toISOString() : String(row.sent_at)) : null,
        created_at: row.created_at instanceof Date ? row.created_at.toISOString() : String(row.created_at || ''),
        tier_slot: Number(payload.tier_slot) || 80,
        pct: Number(payload.pct) || 0,
        used_mb: Number(payload.used_mb) || 0,
        total_mb: Number(payload.total_mb) || 0,
      };
    }),
    total: Number(count.rows[0]?.total) || 0,
    page: safePage,
    pageSize: safeSize,
  };
}

/** Merge a failed notice back into the queue and send immediately. */
export async function resendCeoNotice(id: string): Promise<boolean> {
  const { rowCount } = await pool.query(
    `UPDATE ceo_notices
        SET status = 'pending',
            attempts = 0,
            error = NULL,
            next_attempt_at = NOW(),
            resend_count = resend_count + 1
      WHERE id = $1`,
    [id]
  );
  if ((rowCount ?? 0) === 0) return false;
  return dispatchCeoNotice(id);
}

export interface QueueMissingResult {
  queued: boolean;
  reason?: string;
  notice_id?: string;
}

/** Queue a notice for a sale that predates the feature or lost its outbox row. */
export async function queueMissingCeoSaleNotice(saleId: string): Promise<QueueMissingResult> {
  const { rows } = await pool.query(
    `SELECT id FROM ceo_notice_sales WHERE sale_id = $1 LIMIT 1`,
    [saleId]
  );
  if (rows.length > 0) {
    return { queued: false, reason: 'already_linked', notice_id: String(rows[0].id) };
  }
  const settings = await loadCeoNoticeSettings();
  // An explicit backfill is allowed even when the sale predates the feature.
  const noticeId = await queueSaleNotice(saleId, { ...settings, startAt: null });
  if (!noticeId) return { queued: false, reason: 'below_threshold_or_disabled' };
  void dispatchCeoNotice(noticeId);
  return { queued: true, notice_id: noticeId };
}

export interface TestSendResult {
  sent: boolean;
  recipients: string[];
  subject: string;
}

export async function sendCeoTestEmail(kind: 'sale' | 'depletion'): Promise<TestSendResult> {
  const settings = await loadCeoNoticeSettings();
  const target = await resolveCeoRecipients(settings);
  const rendered = buildTestNoticeEmail(kind);
  if (target.recipients.length === 0) {
    return { sent: false, recipients: [], subject: rendered.subject };
  }
  const sent = await sendTransactionalEmail({
    to: target.recipients,
    subject: `[TEST] ${rendered.subject}`,
    html: rendered.html,
    fromName: 'Preyone UltraNet',
    fromEmail: 'support@preyone.com',
  });
  try {
    await pool.query(
      `INSERT INTO ceo_notices (kind, dedupe_key, recipient, subject, status, payload, sent_at, error)
       VALUES ('test', $1, $2, $3, $4, $5::jsonb, $6, $7)`,
      [
        `test:${randomUUID()}`,
        target.recipients.join(','),
        `[TEST] ${rendered.subject}`,
        sent ? 'sent' : 'failed',
        JSON.stringify({ test_kind: kind }),
        sent ? new Date() : null,
        sent ? null : 'SMTP relay did not accept the test',
      ]
    );
  } catch (err) {
    console.error('[ceo-notices] could not record test send', err);
  }
  return { sent, recipients: target.recipients, subject: rendered.subject };
}
