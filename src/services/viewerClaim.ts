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
 * Enforce "this voucher is linked to the first device that viewed it".
 * - No existing claim => atomically claim for this device.
 * - Existing claim matches this device token => allow (touch last_seen_at).
 * - Existing claim belongs to another device => deny (no data).
 *
 * Fails CLOSED on DB errors (returns 403-like generic denial) to avoid leaking.
 */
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

export async function assertOrClaimViewer(
  req: Request,
  res: Response,
  rawVoucherCode: unknown
): Promise<ViewerClaimResult> {
  const code = normalizeVoucherCode(rawVoucherCode);
  // Should not happen (caller validates), but never allow an unscoped claim.
  if (!code) return { ok: false, status: 403, error: 'voucher_linked_to_another_device' };

  const ua = typeof req.headers['user-agent'] === 'string' ? req.headers['user-agent'].slice(0, 200) : null;
  const browserLike = isBrowserLikeRequest(req);
  // Non-browser clients never mint a token/cookie and never create a claim.
  // If a browser has already claimed the voucher, a matching cookie still
  // passes and any other token is refused; with no claim yet, the read is
  // allowed but leaves the first-claim for the customer's own browser.
  const token = browserLike ? ensureViewerToken(req, res) : readViewerToken(req);
  const hash = token ? sha256Hex(token) : '';

  try {
    const existing = await pool.query(
      `SELECT viewer_hash FROM voucher_viewer_claims WHERE voucher_code = $1`,
      [code]
    );
    if (!browserLike && existing.rows.length === 0) {
      return { ok: true, claimed: false };
    }
    if (existing.rows.length === 0) {
      // Atomic first-claim: only one concurrent request wins.
      const ins = await pool.query(
        `INSERT INTO voucher_viewer_claims (voucher_code, viewer_hash, user_agent, created_at, last_seen_at)
         VALUES ($1, $2, $3, NOW(), NOW())
         ON CONFLICT (voucher_code) DO NOTHING
         RETURNING voucher_code`,
        [code, hash, ua]
      );
      if (ins.rows.length > 0) {
        return { ok: true, claimed: true };
      }
      // Lost race — fall through to re-read and compare.
    }

    const row = (existing.rows.length > 0 ? existing.rows[0] : (await pool.query(
      `SELECT viewer_hash FROM voucher_viewer_claims WHERE voucher_code = $1`,
      [code]
    )).rows[0]);

    if (row && String(row.viewer_hash) === hash) {
      await pool.query(
        `UPDATE voucher_viewer_claims SET last_seen_at = NOW(), user_agent = COALESCE($2, user_agent) WHERE voucher_code = $1`,
        [code, ua]
      ).catch(() => undefined);
      return { ok: true, claimed: false };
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

export async function getViewerClaim(voucherCode: unknown): Promise<{ claimed: boolean; createdAt: string | null; lastSeenAt: string | null } | null> {
  const code = normalizeVoucherCode(voucherCode);
  if (!code) return null;
  const { rows } = await pool.query(
    `SELECT created_at, last_seen_at FROM voucher_viewer_claims WHERE voucher_code = $1`,
    [code]
  );
  if (rows.length === 0) return { claimed: false, createdAt: null, lastSeenAt: null };
  return {
    claimed: true,
    createdAt: rows[0].created_at ? new Date(rows[0].created_at).toISOString() : null,
    lastSeenAt: rows[0].last_seen_at ? new Date(rows[0].last_seen_at).toISOString() : null,
  };
}
