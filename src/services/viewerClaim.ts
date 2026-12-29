import crypto from 'crypto';
import type { Request, Response } from 'express';
import { pool } from '../db/pool';

export const VIEWER_COOKIE = 'pv_viewer';
const COOKIE_MAX_AGE_MS = 400 * 24 * 60 * 60 * 1000; // ~400 days

function sha256Hex(value: string): string {
  return crypto.createHash('sha256').update(value).digest('hex');
}

function newToken(): string {
  return crypto.randomBytes(32).toString('base64url');
}

function parseCookies(header: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!header) return out;
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    const k = part.slice(0, idx).trim();
    const v = part.slice(idx + 1).trim();
    if (!k) continue;
    try { out[k] = decodeURIComponent(v); } catch { out[k] = v; }
  }
  return out;
}

export function readViewerToken(req: Request): string | null {
  const cookies = parseCookies(req.headers.cookie);
  const t = cookies[VIEWER_COOKIE];
  if (!t || typeof t !== 'string') return null;
  if (t.length < 20 || t.length > 256) return null;
  return t;
}

export function ensureViewerToken(req: Request, res: Response): string {
  const existing = readViewerToken(req);
  if (existing) return existing;
  const token = newToken();
  const secure = (req.protocol === 'https') || String(req.headers['x-forwarded-proto'] || '').includes('https');
  res.cookie(VIEWER_COOKIE, token, {
    httpOnly: true,
    sameSite: 'lax',
    secure,
    path: '/',
    maxAge: COOKIE_MAX_AGE_MS,
  });
  return token;
}

export function normalizeVoucherCode(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const code = raw.trim().toLowerCase();
  return code.length >= 3 && code.length <= 64 ? code : null;
}

export type ViewerClaimResult =
  | { ok: true; claimed: boolean }
  | { ok: false; status: 403; error: 'voucher_linked_to_another_device' };

/**
 * True for real browser / in-app-webview clients. Diagnostics scripts (curl,
 * wget, Postman, …) deliberately fall outside this: a support check with a
 * throwaway HTTP client must never create the customer's permanent device
 * claim (the token cookie is discarded, stranding the customer on
 * "linked to another device" for a device they have never seen).
 */
export function isBrowserLikeRequest(req: Request): boolean {
  const ua = typeof req.headers['user-agent'] === 'string' ? req.headers['user-agent'] : '';
  return /Mozilla\/5\.0/i.test(ua);
}

/**
 * How many distinct browsers may view this voucher's usage at once: the
 * voucher's own device parameter (`max_devices`, minted from its package),
 * falling back to the package default and finally to 1 — the same
 * never-open-ended rule deviceBinding.getDeviceLimit uses for the network
 * devices themselves. A caller that already knows the limit (Ruijie-only
 * vouchers, whose `maxClients` comes from the roster) may pass it as a hint;
 * a positive hint wins so no extra DB read is needed on that path.
 *
 * Lookup failures resolve to the hint/1 rather than failing closed here:
 * the claim check below still fails closed on its own DB errors.
 */
export async function viewerDeviceLimit(code: string, hint?: number | null): Promise<number> {
  if (hint != null && Number.isFinite(Number(hint)) && Number(hint) > 0) {
    return Math.trunc(Number(hint));
  }
  try {
    const res = await pool.query(
      `SELECT COALESCE(NULLIF(v.max_devices, 0), NULLIF(p.max_devices, 0), 1)::int AS viewer_limit
         FROM vouchers v
         LEFT JOIN packages p ON p.tier_name = v.package_tier AND p.deleted_at IS NULL
        WHERE UPPER(v.code) = UPPER($1)
        LIMIT 1`,
      [code]
    );
    const n = Number(res?.rows?.[0]?.viewer_limit);
    return Number.isFinite(n) && n > 0 ? Math.trunc(n) : 1;
  } catch {
    return 1;
  }
}

/**
 * Enforce "this voucher's usage may be viewed from at most <device limit>
 * browsers" — the limit is the voucher's own device parameter, so a
 * 1-device voucher links to one phone while a 2-device voucher (e.g. PreFam)
 * can be viewed from both phones at the same time.
 * - This browser already holds a slot => allow (touch last_seen_at).
 * - A slot is free => claim it atomically for this browser.
 * - All slots belong to other browsers => deny (no data).
 * Non-browser clients never create a slot (see isBrowserLikeRequest).
 *
 * Fails CLOSED on DB errors (returns 403-like generic denial) to avoid leaking.
 */
export async function assertOrClaimViewer(
  req: Request,
  res: Response,
  rawVoucherCode: unknown,
  opts?: { maxDevices?: number | null }
): Promise<ViewerClaimResult> {
  const code = normalizeVoucherCode(rawVoucherCode);
  // Should not happen (caller validates), but never allow an unscoped claim.
  if (!code) return { ok: false, status: 403, error: 'voucher_linked_to_another_device' };

  const ua = typeof req.headers['user-agent'] === 'string' ? req.headers['user-agent'].slice(0, 200) : null;
  const browserLike = isBrowserLikeRequest(req);
  // Non-browser clients never mint a token/cookie and never create a claim.
  // If browsers have already claimed the voucher, a matching cookie still
  // passes; with slots free, the read is allowed but leaves claiming to the
  // customer's own browsers.
  const token = browserLike ? ensureViewerToken(req, res) : readViewerToken(req);
  const hash = token ? sha256Hex(token) : '';

  try {
    const limit = await viewerDeviceLimit(code, opts?.maxDevices);
    const existing = await pool.query(
      `SELECT viewer_hash FROM voucher_viewer_claims WHERE voucher_code = $1`,
      [code]
    );
    const hashes = (existing.rows || []).map((r: any) => String(r.viewer_hash));
    const mine = !!hash && hashes.includes(hash);

    if (mine) {
      await pool.query(
        `UPDATE voucher_viewer_claims SET last_seen_at = NOW(), user_agent = COALESCE($2, user_agent) WHERE voucher_code = $1 AND viewer_hash = $3`,
        [code, ua, hash]
      ).catch(() => undefined);
      return { ok: true, claimed: false };
    }

    if (!browserLike) {
      return hashes.length < limit
        ? { ok: true, claimed: false }
        : { ok: false, status: 403, error: 'voucher_linked_to_another_device' };
    }

    if (hashes.length < limit) {
      // Claim a free slot in one statement: the COUNT guard and the insert
      // land together, and ON CONFLICT makes a repeat claim idempotent.
      const ins = await pool.query(
        `INSERT INTO voucher_viewer_claims (voucher_code, viewer_hash, user_agent, created_at, last_seen_at)
         SELECT $1, $2, $3, NOW(), NOW()
          WHERE (SELECT COUNT(*) FROM voucher_viewer_claims WHERE voucher_code = $1) < $4
         ON CONFLICT (voucher_code, viewer_hash) DO NOTHING
         RETURNING voucher_code`,
        [code, hash, ua, limit]
      );
      if (ins.rows && ins.rows.length > 0) {
        return { ok: true, claimed: true };
      }
      // Lost a race for the last slot (or already claimed): re-read once —
      // if this browser is in the list now, it holds a slot.
      const again = await pool.query(
        `SELECT viewer_hash FROM voucher_viewer_claims WHERE voucher_code = $1`,
        [code]
      );
      const againHashes = (again.rows || []).map((r: any) => String(r.viewer_hash));
      if (hash && againHashes.includes(hash)) {
        return { ok: true, claimed: false };
      }
    }

    return { ok: false, status: 403, error: 'voucher_linked_to_another_device' };
  } catch (err) {
    // Fail closed: do not leak voucher data when the claim store is unavailable.
    console.error('[viewer-claim] check failed', err);
    return { ok: false, status: 403, error: 'voucher_linked_to_another_device' };
  }
}

export async function resetViewerClaim(voucherCode: unknown): Promise<boolean> {
  const code = normalizeVoucherCode(voucherCode);
  if (!code) return false;
  const r = await pool.query(`DELETE FROM voucher_viewer_claims WHERE voucher_code = $1`, [code]);
  return (r.rowCount ?? 0) > 0;
}

export async function getViewerClaim(voucherCode: unknown): Promise<{ claimed: boolean; claimCount: number; createdAt: string | null; lastSeenAt: string | null } | null> {
  const code = normalizeVoucherCode(voucherCode);
  if (!code) return null;
  const { rows } = await pool.query(
    `SELECT MIN(created_at) AS created_at, MAX(last_seen_at) AS last_seen_at, COUNT(*)::int AS claim_count
       FROM voucher_viewer_claims WHERE voucher_code = $1`,
    [code]
  );
  const count = Number(rows[0]?.claim_count) || 0;
  if (count === 0) return { claimed: false, claimCount: 0, createdAt: null, lastSeenAt: null };
  return {
    claimed: true,
    claimCount: count,
    createdAt: rows[0].created_at ? new Date(rows[0].created_at).toISOString() : null,
    lastSeenAt: rows[0].last_seen_at ? new Date(rows[0].last_seen_at).toISOString() : null,
  };
}
