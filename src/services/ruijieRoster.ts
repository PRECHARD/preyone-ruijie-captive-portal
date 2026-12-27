import type { PoolClient } from 'pg';
import { pool } from '../db/pool';
import { getAllRuijieVouchers, isRuijieCloudConfigured } from './ruijieCloud';
import type { RuijieVoucher } from './ruijieCloud';
import { hasBackgroundBudget } from './ruijieRateLimiter';

/**
 * Shared Ruijie voucher roster.
 *
 * Ruijie's open API enforces a very small quota and answers
 * `{ code: 44, msg: "Too many requests" }` long before our own traffic looks
 * heavy. Pulling the roster separately from every PM2 worker, on every open
 * admin tab (the consumption tab used to poll every 30s) and on every alert
 * sweep exhausted it, which is what made voucher creation fail and the
 * consumption tab show "ruijie_unavailable".
 *
 * One snapshot row in Postgres is the rendezvous point:
 *   - fresh (< TTL)   → serve it, no upstream call at all;
 *   - stale           → refresh once (at pageSize=200, 5 calls for ~834
 *                       vouchers), and if upstream is throttled keep serving
 *                       the last good snapshot marked `stale`;
 *   - no snapshot yet → propagate the error so callers can fall back to local
 *                       voucher rows.
 *
 * The in-memory copy keeps the exchange cheap within a worker and is the
 * fallback if the cache table has not been migrated yet.
 */

export interface RuijieRoster {
  vouchers: RuijieVoucher[];
  /** When the snapshot was actually pulled from Ruijie; null when never. */
  fetchedAt: Date | null;
  /** True when this answer comes from the cache because the pull failed. */
  stale: boolean;
}

export interface GetRuijieRosterOptions {
  /**
   * Periodic sweep / cache refresh: stay inside the background minute share
   * and skip the pull (serve the cached snapshot) when there is not enough
   * background headroom. Interactive readers leave this false.
   */
  background?: boolean;
  /**
   * Maximum accepted snapshot age for this caller. Used by the Consumption
   * tab to get a ~2-minute live reading even when the global idle TTL is
   * longer. Clamped to the same 15s floor as the configured TTL.
   */
  maxAgeMs?: number;
  /** Manual refresh: bypass the freshness check (still metered by the guard). */
  forceRefresh?: boolean;
}

const DEFAULT_TTL_MS = 120_000;
const parsedTtl = Number(process.env.RUIJIE_ROSTER_TTL_MS ?? DEFAULT_TTL_MS);
/** Never hammer upstream more than once every 15s even if misconfigured. */
const TTL_MS = Number.isFinite(parsedTtl) && parsedTtl >= 15_000 ? parsedTtl : DEFAULT_TTL_MS;
const MIN_TTL_MS = 15_000;

/** One full roster pull at pageSize=200 is 5 pages + at most one token call. */
const ROSTER_BACKGROUND_CALLS = 6;

let memory: { vouchers: RuijieVoucher[]; fetchedAt: Date } | null = null;
let pendingFetch: Promise<RuijieRoster | null> | null = null;
let warnedAboutCacheTable = false;

/**
 * Cross-worker lease. A stale snapshot is refreshed by exactly one PM2 worker;
 * the others serve the last good snapshot instead of firing their own
 * multi-page pull and exhausting the tenant quota in the same second.
 */
const REFRESH_LOCK = 'preyone:ruijie-roster-refresh';

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function resolveTtl(maxAgeMs?: number): number {
  if (maxAgeMs == null) return TTL_MS;
  const n = Number(maxAgeMs);
  if (!Number.isFinite(n)) return TTL_MS;
  return Math.max(MIN_TTL_MS, Math.trunc(n));
}

function snapshotFrom(payload: unknown, fetchedAt: unknown): { vouchers: RuijieVoucher[]; fetchedAt: Date } | null {
  if (!Array.isArray(payload)) return null;
  const at = fetchedAt instanceof Date ? fetchedAt : new Date(String(fetchedAt));
  if (Number.isNaN(at.getTime())) return null;
  return { vouchers: payload as RuijieVoucher[], fetchedAt: at };
}

async function readSnapshot(): Promise<{ vouchers: RuijieVoucher[]; fetchedAt: Date } | null> {
  try {
    const { rows } = await pool.query(
      'SELECT payload, fetched_at FROM ruijie_roster_cache WHERE id = 1'
    );
    const stored = rows.length > 0 ? snapshotFrom(rows[0].payload, rows[0].fetched_at) : null;
    if (stored) return stored;
  } catch (err) {
    if (!warnedAboutCacheTable) {
      warnedAboutCacheTable = true;
      const msg = err instanceof Error ? err.message : String(err);
      console.warn('[ruijie-roster] cache table unavailable, using in-memory snapshot:', msg);
    }
  }
  return memory;
}

async function writeSnapshot(vouchers: RuijieVoucher[]): Promise<Date> {
  const fetchedAt = new Date();
  memory = { vouchers, fetchedAt };
  try {
    const { rows } = await pool.query(
      `INSERT INTO ruijie_roster_cache (id, payload, fetched_at)
       VALUES (1, $1::jsonb, $2)
       ON CONFLICT (id) DO UPDATE
         SET payload = EXCLUDED.payload, fetched_at = EXCLUDED.fetched_at
       RETURNING fetched_at`,
      [JSON.stringify(vouchers), fetchedAt]
    );
    const stored = rows[0]?.fetched_at ? new Date(rows[0].fetched_at) : null;
    if (stored && !Number.isNaN(stored.getTime())) return stored;
  } catch (err) {
    if (!warnedAboutCacheTable) {
      warnedAboutCacheTable = true;
      const msg = err instanceof Error ? err.message : String(err);
      console.warn('[ruijie-roster] cache table unavailable, using in-memory snapshot:', msg);
    }
  }
  return fetchedAt;
}

function isFresh(at: Date, ttlMs: number): boolean {
  return Date.now() - at.getTime() < ttlMs;
}

/**
 * Current roster, from cache when possible. Throws only when Ruijie is
 * unreachable AND no snapshot has ever been stored — callers then fall back
 * to local voucher rows.
 */
export async function getRuijieRoster(options: GetRuijieRosterOptions = {}): Promise<RuijieRoster> {
  if (!isRuijieCloudConfigured()) {
    return { vouchers: [], fetchedAt: null, stale: false };
  }

  const background = options.background === true;
  const ttlMs = resolveTtl(options.maxAgeMs);
  const cached = await readSnapshot();
  if (!options.forceRefresh && cached && isFresh(cached.fetchedAt, ttlMs)) {
    return { vouchers: cached.vouchers, fetchedAt: cached.fetchedAt, stale: false };
  }

  if (!pendingFetch) {
    // A background sweep must leave the interactive reserve alone, and needs
    // enough headroom for every page up front instead of stalling half-way
    // through a 5-page pull. Interactive readers (Consumption tab, sales,
    // customer lookups) may use the full metered minute budget.
    if (background && cached && !(await hasBackgroundBudget(ROSTER_BACKGROUND_CALLS))) {
      return { vouchers: cached.vouchers, fetchedAt: cached.fetchedAt, stale: true };
    }
    pendingFetch = (async (): Promise<RuijieRoster | null> => {
      let client: PoolClient | null = null;
      let locked = false;
      try {
        client = await pool.connect();
        const lock = await client.query(
          `SELECT pg_try_advisory_lock(hashtext($1)::bigint) AS locked`,
          [REFRESH_LOCK]
        );
        locked = Boolean(lock.rows[0]?.locked);
      } catch {
        // Cache table / pool unavailable: fall back to the uncoordinated pull.
        client?.release();
        client = null;
        locked = true;
      }

      if (!locked) {
        client?.release();
        return null;
      }

      try {
        const vouchers = await getAllRuijieVouchers({ pageSize: 200, background });
        const fetchedAt = await writeSnapshot(vouchers);
        return { vouchers, fetchedAt, stale: false };
      } finally {
        if (client) {
          await client
            .query(`SELECT pg_advisory_unlock(hashtext($1)::bigint)`, [REFRESH_LOCK])
            .catch(() => undefined);
          client.release();
        }
      }
    })().finally(() => {
      // Runs for both the leased and the not-leased path.
      pendingFetch = null;
    });
  }
  const pending = pendingFetch;

  try {
    const refreshed = await pending;
    if (refreshed) return refreshed;

    // Another worker holds the lease. Wait for its fresher snapshot (normal
    // start or a 5-page pull in flight; up to ~9s) before falling back to the
    // last good one instead of piling on a second upstream pull.
    let fallback = cached;
    for (let attempt = 0; attempt < 60; attempt += 1) {
      const latest = await readSnapshot();
      if (latest) {
        fallback = latest;
        if (isFresh(latest.fetchedAt, ttlMs)) {
          return { vouchers: latest.vouchers, fetchedAt: latest.fetchedAt, stale: false };
        }
      }
      await sleep(150);
    }
    if (fallback) {
      return {
        vouchers: fallback.vouchers,
        fetchedAt: fallback.fetchedAt,
        stale: !isFresh(fallback.fetchedAt, ttlMs),
      };
    }
    throw new Error('roster refresh already in progress on another worker');
  } catch (err) {
    if (cached) {
      const msg = err instanceof Error ? err.message : String(err);
      console.warn('[ruijie-roster] refresh failed, serving cached snapshot:', msg);
      return { vouchers: cached.vouchers, fetchedAt: cached.fetchedAt, stale: true };
    }
    throw err;
  }
}

/**
 * Mark the shared roster stale after a mutation (renewal/reset) so the next
 * read performs ONE coalesced refresh. No Ruijie call is made here; the quota
 * guard still applies to the eventual refresh.
 */
export async function invalidateRuijieRoster(): Promise<void> {
  memory = null;
  try {
    await pool.query(
      `UPDATE ruijie_roster_cache SET fetched_at = to_timestamp(0) WHERE id = 1`
    );
  } catch {
    // Best-effort: memory is already cleared for this worker, and other
    // workers will refresh once their own snapshot ages out.
  }
}

/** Test-only: drop the process-local snapshot and any in-flight pull. */
export function __resetRuijieRosterForTests(): void {
  memory = null;
  pendingFetch = null;
  warnedAboutCacheTable = false;
}
