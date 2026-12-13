import { pool } from '../db/pool';

/**
 * Telemetry retention for Preyone Home.
 *
 * `iot_telemetry` grows on every device sample (bridges post every few
 * seconds), so without pruning it becomes the largest table in the database.
 * The dashboard only charts up to 30 days, so the default retention is 90
 * days for telemetry and Starlink samples, and 180 days for the audit trail.
 * Override with IOT_TELEMETRY_RETENTION_DAYS / IOT_EVENT_RETENTION_DAYS /
 * STARLINK_SAMPLE_RETENTION_DAYS (0 disables a prune).
 */

const DAY_MS = 24 * 60 * 60 * 1000;

function retentionDays(name: string, fallback: number): number {
  const value = Number(process.env[name]);
  return Number.isFinite(value) && value >= 0 ? Math.floor(value) : fallback;
}

export interface HomeRetentionResult {
  telemetry: number;
  starlinkSamples: number;
  events: number;
}

export async function pruneHomeTelemetry(): Promise<HomeRetentionResult> {
  const telemetryDays = retentionDays('IOT_TELEMETRY_RETENTION_DAYS', 90);
  const starlinkDays = retentionDays('STARLINK_SAMPLE_RETENTION_DAYS', 90);
  const eventDays = retentionDays('IOT_EVENT_RETENTION_DAYS', 180);

  const telemetry = telemetryDays
    ? await pool.query(
        `DELETE FROM iot_telemetry WHERE recorded_at < NOW() - ($1::int * INTERVAL '1 day')`,
        [telemetryDays]
      )
    : { rowCount: 0 };
  const starlinkSamples = starlinkDays
    ? await pool.query(
        `DELETE FROM starlink_uptime_samples WHERE recorded_at < NOW() - ($1::int * INTERVAL '1 day')`,
        [starlinkDays]
      )
    : { rowCount: 0 };
  const events = eventDays
    ? await pool.query(
        `DELETE FROM iot_events WHERE created_at < NOW() - ($1::int * INTERVAL '1 day')`,
        [eventDays]
      )
    : { rowCount: 0 };

  return {
    telemetry: telemetry.rowCount ?? 0,
    starlinkSamples: starlinkSamples.rowCount ?? 0,
    events: events.rowCount ?? 0,
  };
}

/** Run once shortly after boot, then daily. Never blocks server startup. */
export function startHomeTelemetryRetention(): void {
  const run = () => {
    pruneHomeTelemetry()
      .then((result) => {
        console.log(
          `[home-retention] pruned telemetry=${result.telemetry} starlink=${result.starlinkSamples} events=${result.events}`
        );
      })
      .catch((err) => {
        console.error('[home-retention] prune failed:', err instanceof Error ? err.message : err);
      });
  };
  const first = setTimeout(run, 15_000);
  first.unref?.();
  const daily = setInterval(run, DAY_MS);
  daily.unref?.();
}
