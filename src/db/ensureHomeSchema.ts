import { pool } from '../db/pool';

/**
 * Boot-time safety net for the Preyone Home additions (scenes, leads and the
 * product_line marker). The canonical schema lives in
 * db/migrations/v13_home_scenes_leads.sql; this mirrors it with IF NOT EXISTS
 * so a deploy that forgot `npm run migrate` still gets a working dashboard
 * instead of a 500 on the first scene. Never blocks boot.
 */
export async function ensureHomeSchema(): Promise<void> {
  const client = await pool.connect();
  try {
    // Two pm2 cluster workers boot together. CREATE TABLE IF NOT EXISTS is not
    // atomic against pg_type, so serialize the whole bootstrap with a
    // transaction-scoped advisory lock instead of racing duplicate-type errors.
    await client.query('BEGIN');
    await client.query(`SELECT pg_advisory_xact_lock(hashtext('preyone_home_schema_v13'))`);
    await client.query(`
    CREATE TABLE IF NOT EXISTS iot_scenes (
      id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      company_id   UUID NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
      name         TEXT NOT NULL,
      description  TEXT,
      icon         TEXT NOT NULL DEFAULT 'spark',
      actions      JSONB NOT NULL DEFAULT '[]'::jsonb,
      enabled      BOOLEAN NOT NULL DEFAULT TRUE,
      last_run_at  TIMESTAMPTZ,
      created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      UNIQUE (company_id, name)
    );
    CREATE INDEX IF NOT EXISTS idx_iot_scenes_company
      ON iot_scenes (company_id, created_at DESC);

    CREATE TABLE IF NOT EXISTS home_leads (
      id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      name        TEXT NOT NULL,
      email       TEXT NOT NULL,
      phone       TEXT,
      location    TEXT,
      home_type   TEXT,
      budget      TEXT,
      message     TEXT,
      source      TEXT NOT NULL DEFAULT 'homeautomate.preyone.com/contact',
      status      TEXT NOT NULL DEFAULT 'new'
                  CHECK (status IN ('new', 'contacted', 'qualified', 'won', 'lost')),
      created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE INDEX IF NOT EXISTS idx_home_leads_created
      ON home_leads (created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_home_leads_status
      ON home_leads (status, created_at DESC);

    ALTER TABLE companies ADD COLUMN IF NOT EXISTS product_line TEXT NOT NULL DEFAULT 'wifi';
  `);
    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw err;
  } finally {
    client.release();
  }
}
