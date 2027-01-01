import { createHash, createHmac, timingSafeEqual } from 'crypto';
import { pool } from '../db/pool';

/**
 * Voucher security: stable serials, signed verification links, shelf life and
 * batch integrity.
 *
 * Everything here is ADDITIVE. It never changes voucher redemption, the
 * captive portal, RADIUS replies or the Ruijie mint paths — it only stamps
 * new facts onto the `vouchers` row at issuance and reads them back for
 * verification:
 *
 *   - `serial_no`        — persistent, printed on the card, HWID for support
 *   - `signature`        — HMAC over code+serial+tier+shelf expiry; powers the
 *                          public signed verify link / QR. Without the server
 *                          secret a printed link cannot be forged for a code
 *                          that was never issued.
 *   - `shelf_expires_at` — the "redeem by" deadline for stock that has never
 *                          been used. Once a voucher is redeemed the package
 *                          duration runs from first use; the shelf deadline no
 *                          longer applies to it. An explicit staff `expires_at`
 *                          still wins over the shelf default.
 *   - `batch_*`          — bulk batches carry an id, index, count and an HMAC
 *                          digest of every (code, serial) pair, so a batch can
 *                          be re-audited later and any swapped/deleted row
 *                          shows up as a digest mismatch.
 */

export const VOUCHER_SHELF_SETTING_KEY = 'voucher_shelf_life_days';
export const DEFAULT_SHELF_DAYS = 90;
const SIGNATURE_DOMAIN = 'preyone-voucher-v1';
const BATCH_DOMAIN = 'preyone-voucher-batch-v1';

type Queryable = {
  query: (sql: string, params?: unknown[]) => Promise<{ rows: any[] }>;
};

function clampShelfDays(raw: unknown): number {
  const n = Number(raw);
  if (!Number.isFinite(n) || n <= 0) return DEFAULT_SHELF_DAYS;
  return Math.min(3650, Math.max(1, Math.floor(n)));
}

/** Shelf life from env only (sync contexts). DB setting wins when loaded. */
export function getEnvShelfDays(): number {
  return clampShelfDays(process.env.VOUCHER_SHELF_DAYS);
}

/**
 * Resolve the shelf-life window for new issuance: the `settings` row an admin
 * can tune without a redeploy, then env, then the 90-day default. Never
 * throws — a settings read failure must not block a sale.
 */
export async function loadShelfDays(client?: Queryable): Promise<number> {
  try {
    const q = client ?? pool;
    const { rows } = await q.query(
      'SELECT value FROM settings WHERE key = $1',
      [VOUCHER_SHELF_SETTING_KEY]
    );
    if (rows.length > 0) return clampShelfDays(rows[0].value);
  } catch {
    // fall through to env/default
  }
  return getEnvShelfDays();
}

export function computeShelfExpiresAt(issuedAt: Date, shelfDays: number): Date {
  return new Date(issuedAt.getTime() + clampShelfDays(shelfDays) * 86_400_000);
}

/**
 * Validate a staff-supplied `expiresAt` at issuance. A voucher born already
 * expired is how stock quietly becomes unsellable-full-price refunds, so the
 * API rejects it instead of persisting it.
 */
export type ExplicitExpiryResult =
  | { ok: true; expiresAt: string | null }
  | { ok: false; error: string };

export function parseExplicitExpiry(
  value: string | null | undefined,
  now: Date = new Date()
): ExplicitExpiryResult {
  if (value == null || String(value).trim() === '') return { ok: true, expiresAt: null };
  const parsed = new Date(String(value));
  if (Number.isNaN(parsed.getTime())) {
    return { ok: false, error: 'expiresAt must be a valid date' };
  }
  if (parsed.getTime() <= now.getTime()) {
    return { ok: false, error: 'expiresAt must be in the future' };
  }
  return { ok: true, expiresAt: parsed.toISOString() };
}

// ── Secrets ────────────────────────────────────────────────────────────────

let warnedDefaultSecret = false;

export function getVoucherSecuritySecret(): string {
  const direct = process.env.VOUCHER_SECURITY_SECRET?.trim();
  if (direct) return direct;
  const jwtSecret = process.env.JWT_SECRET?.trim();
  if (jwtSecret && jwtSecret !== 'preyone-jwt-secret-change-in-production') {
    // Domain-separated derivation so voucher signatures are not reusable as
    // JWTs (or vice versa) even though they share the root secret.
    return createHmac('sha256', jwtSecret).update(SIGNATURE_DOMAIN).digest('hex');
  }
  if (!warnedDefaultSecret) {
    warnedDefaultSecret = true;
    console.warn(
      'WARNING: neither VOUCHER_SECURITY_SECRET nor a strong JWT_SECRET is set; ' +
      'voucher signatures use an insecure fallback. Set VOUCHER_SECURITY_SECRET in .env.'
    );
  }
  return createHmac('sha256', 'preyone-jwt-secret-change-in-production')
    .update(SIGNATURE_DOMAIN)
    .digest('hex');
}

// ── Serials ────────────────────────────────────────────────────────────────

/**
 * Deterministic per-voucher serial: `EWJ20261209-48291037`.
 *
 * Deterministic (hash of code + issue date + attempt) rather than random so
 * the same value comes back on every reprint, and unique in practice because
 * it is derived from the already-unique voucher code. This replaces the old
 * `voucherSerial()` renderers, which minted a fresh random suffix on every
 * PNG/JPEG — two prints of one voucher disagreed about its serial.
 */
export function generateVoucherSerial(
  code: string,
  issuedAt: Date = new Date(),
  attempt = 0
): string {
  const letters = String(code || '').replace(/[^a-zA-Z]/g, '').toUpperCase();
  const prefix = (letters.slice(0, 3) || 'PYN').padEnd(3, 'N');
  const yyyymmdd = issuedAt.toISOString().slice(0, 10).replace(/-/g, '');
  const digest = createHash('sha256')
    .update(`${String(code || '').toLowerCase()}|${yyyymmdd}|${attempt}`)
    .digest('hex');
  const suffix = (parseInt(digest.slice(0, 8), 16) % 90_000_000) + 10_000_000;
  return `${prefix}${yyyymmdd}-${suffix}`;
}

// ── Signatures & verify links ─────────────────────────────────────────────

export interface VoucherSignatureInput {
  code: string;
  serialNo: string;
  packageTier?: string | null;
  shelfExpiresAt?: string | Date | null;
}

function shelfIso(value: string | Date | null | undefined): string {
  if (value == null || value === '') return '';
  const d = value instanceof Date ? value : new Date(value);
  return Number.isNaN(d.getTime()) ? '' : d.toISOString();
}

export function signVoucher(input: VoucherSignatureInput): string {
  const payload = [
    SIGNATURE_DOMAIN,
    String(input.code || '').toLowerCase(),
    String(input.serialNo || '').toUpperCase(),
    String(input.packageTier || ''),
    shelfIso(input.shelfExpiresAt),
  ].join('|');
  return createHmac('sha256', getVoucherSecuritySecret()).update(payload).digest('hex');
}

export function verifyVoucherSignature(
  input: VoucherSignatureInput & { signature?: string | null }
): boolean {
  const provided = String(input.signature || '').trim().toLowerCase();
  if (!provided || !input.serialNo) return false;
  const expected = signVoucher(input);
  const a = Buffer.from(expected, 'utf8');
  const b = Buffer.from(provided, 'utf8');
  if (a.length !== b.length) return false;
  try {
    return timingSafeEqual(a, b);
  } catch {
    return false;
  }
}

/**
 * Verify a signature carried by a printed/scanable link. Links emit a
 * truncated 32-hex (128-bit) prefix of the full HMAC — short enough for a
 * camera-reliable QR density — while the stored signature stays full-length.
 * Accepts any provided length 32..64 that matches the expected prefix, so
 * previously printed full-length links keep verifying.
 */
export function verifyVoucherLinkSignature(
  input: VoucherSignatureInput,
  providedSignature?: string | null
): boolean {
  const provided = String(providedSignature || '').trim().toLowerCase();
  if (provided.length < 32 || provided.length > 64) return false;
  const expected = signVoucher(input).slice(0, provided.length);
  const a = Buffer.from(expected, 'utf8');
  const b = Buffer.from(provided, 'utf8');
  if (a.length !== b.length) return false;
  try {
    return timingSafeEqual(a, b);
  } catch {
    return false;
  }
}

export function getVoucherVerifyBaseUrl(): string {
  const raw = process.env.VOUCHER_VERIFY_BASE_URL?.trim().replace(/\/+$/, '');
  if (raw && /^https?:\/\/[^/]+/i.test(raw)) return raw;
  return 'https://wifi.preyone.com';
}

export function buildVoucherVerifyUrl(input: {
  code: string;
  serialNo: string;
  signature: string;
}): string {
  // Short link by design: the serial travels inside the signature payload,
  // so the URL needs only the code + a 128-bit signature prefix. Fewer
  // characters = a lower-density QR that phone cameras actually lock onto.
  const code = encodeURIComponent(String(input.code || '').toLowerCase());
  const sig = encodeURIComponent(String(input.signature || '').slice(0, 32));
  return `${getVoucherVerifyBaseUrl()}/verify/voucher/${code}?sig=${sig}`;
}

// ── Issuance ───────────────────────────────────────────────────────────────

export interface PreparedVoucherSecurity {
  serial_no: string;
  signature: string;
  shelf_expires_at: string;
  /** Explicit staff expiry to store in `expires_at` (null = shelf only). */
  expires_at: string | null;
}

/**
 * Compute every security stamp for a voucher being issued, in one place so
 * single sales, bulk batches, approvals and online completions all persist
 * identical facts.
 */
export function prepareVoucherSecurity(input: {
  code: string;
  packageTier?: string | null;
  issuedAt?: Date;
  shelfDays: number;
  explicitExpiresAt?: string | null;
  attempt?: number;
}): PreparedVoucherSecurity {
  const issuedAt = input.issuedAt ?? new Date();
  const shelf = input.explicitExpiresAt
    ? new Date(input.explicitExpiresAt)
    : computeShelfExpiresAt(issuedAt, input.shelfDays);
  const serial_no = generateVoucherSerial(input.code, issuedAt, input.attempt ?? 0);
  const signature = signVoucher({
    code: input.code,
    serialNo: serial_no,
    packageTier: input.packageTier ?? null,
    shelfExpiresAt: shelf,
  });
  return {
    serial_no,
    signature,
    shelf_expires_at: shelf.toISOString(),
    expires_at: input.explicitExpiresAt ? new Date(input.explicitExpiresAt).toISOString() : null,
  };
}

// ── Batch integrity ────────────────────────────────────────────────────────

export interface BatchEntry {
  code: string;
  serialNo: string;
}

/**
 * HMAC digest over the sorted (code, serial) pairs of a batch. Order-free so
 * re-auditing never depends on row order; any added, removed or edited code
 * changes the digest.
 */
export function computeBatchDigest(entries: BatchEntry[]): string {
  const pairs = entries
    .map((e) => `${String(e.code || '').toLowerCase()}:${String(e.serialNo || '').toUpperCase()}`)
    .sort();
  const payload = `${BATCH_DOMAIN}|${pairs.length}|${pairs.join('|')}`;
  return createHmac('sha256', getVoucherSecuritySecret()).update(payload).digest('hex');
}

// ── Status ─────────────────────────────────────────────────────────────────

export interface ShelfStatusRow {
  used_count?: number | null;
  activated_at?: string | Date | null;
  shelf_expires_at?: string | Date | null;
  expires_at?: string | Date | null;
  is_disabled?: boolean | null;
  deleted_at?: string | Date | null;
  /** Voucher data limit in GB (capped plans). */
  data_limit_gb?: number | string | null;
  /** Whether the plan is uncapped. */
  is_uncapped?: boolean | null;
  /** Consumed data in MB (local accounting). */
  data_consumed_mb?: number | string | null;
  /** Max redemptions/uses allowed. */
  max_uses?: number | null;
}

/** True when an UNUSED voucher's redeem-by deadline has passed. */
export function isShelfExpired(row: ShelfStatusRow, now: Date = new Date()): boolean {
  if (row.activated_at) return false;
  if (Number(row.used_count ?? 0) > 0) return false;
  if (!row.shelf_expires_at) return false;
  const shelf = new Date(row.shelf_expires_at);
  return !Number.isNaN(shelf.getTime()) && shelf.getTime() <= now.getTime();
}

/** True when a capped voucher has consumed all its data allowance. */
export function isDataDepleted(row: ShelfStatusRow): boolean {
  if (row.is_uncapped) return false;
  const limitGb = row.data_limit_gb == null ? NaN : Number(row.data_limit_gb);
  if (!Number.isFinite(limitGb) || limitGb <= 0) return false;
  const usedMb = row.data_consumed_mb == null ? NaN : Number(row.data_consumed_mb);
  if (!Number.isFinite(usedMb)) return false;
  return usedMb >= limitGb * 1024 - 0.01;
}

export type VoucherSecurityStatus =
  | 'unused'
  | 'active'
  | 'depleted'
  | 'expired'
  | 'shelf_expired'
  | 'disabled';

/**
 * Customer-facing status for verification screens. Mirrors the voucher_status
 * view precedence (disabled > explicit expiry > shelf expiry > redeemed),
 * with shelf expiry reported distinctly so support can say "this code was
 * never redeemed before its redeem-by date" instead of a bare "expired".
 */
export function voucherSecurityStatus(
  row: ShelfStatusRow,
  now: Date = new Date()
): VoucherSecurityStatus {
  if (row.is_disabled || row.deleted_at) return 'disabled';
  if (row.expires_at) {
    const exp = new Date(row.expires_at);
    if (!Number.isNaN(exp.getTime()) && exp.getTime() <= now.getTime()) return 'expired';
  }
  if (isShelfExpired(row, now)) return 'shelf_expired';
  // Data depletion is a real "used up" state for capped bundles. We only mark
  // it when we have concrete usage evidence (data_consumed_mb) to avoid false
  // positives for time-based vouchers that have simply been redeemed once.
  if (isDataDepleted(row)) return 'depleted';
  if (Number(row.used_count ?? 0) > 0) return 'active';
  return 'unused';
}

// ── Response shaping ───────────────────────────────────────────────────────

/**
 * Add `verify_url` (and backfill a missing signature in-memory) to a voucher
 * API row. Rows minted before this feature were backfilled by migration, so
 * the recompute path is only a safety net for rows built in-memory by tests
 * or preview flows.
 */
export function attachVoucherVerifyUrl<T extends Record<string, any>>(row: T): T {
  if (!row || typeof row !== 'object') return row;
  const code = row.code ? String(row.code) : '';
  const serialNo = row.serial_no ? String(row.serial_no) : '';
  if (!code || !serialNo) return row;
  const signature = row.signature
    ? String(row.signature)
    : signVoucher({
        code,
        serialNo,
        packageTier: row.package_tier ?? null,
        shelfExpiresAt: row.shelf_expires_at ?? null,
      });
  return {
    ...row,
    signature,
    verify_url: buildVoucherVerifyUrl({ code, serialNo, signature }),
  };
}
