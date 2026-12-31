import fs from 'fs';
import path from 'path';
import { pool } from './pool';
import { STARLINK_PLANS } from '../plans/starlinkPlans';
import type { RetrievalRecord } from '../services/aiRetrieval';
import { normalizeSite, type SiteId } from '../services/aiRetrieval';

export interface KnowledgeRow {
  id: string;
  title: string;
  category: string;
  target_sites: string[];
  content: string;
  keywords: string[];
  is_active: boolean;
  has_embedding: boolean;
  created_at: string;
  updated_at: string;
}

interface PackageRow {
  tier_name: string;
  display_name: string;
  price_amount: string | number;
  price_currency: string;
  billing_period: string;
  duration_min: number;
  data_limit_gb: string | number | null;
  is_uncapped: boolean;
  bandwidth_mbps_up: number;
  bandwidth_mbps_down: number;
  max_devices: number | null;
}

let ready: Promise<void> | null = null;

export function knowledgeReady(): Promise<void> {
  if (!ready) {
    ready = ensureKnowledgeSchema().catch((err) => {
      ready = null;
      throw err;
    });
  }
  return ready;
}

/** Idempotent CREATE + seed. Safe at boot and from `npm run migrate`. */
export async function ensureKnowledgeSchema(): Promise<void> {
  const files = ['v9_ai_knowledge.sql', 'v14_ai_knowledge_site_profiles.sql'];
  for (const file of files) {
    const sqlPath = path.resolve(__dirname, '../../db/migrations', file);
    if (!fs.existsSync(sqlPath)) {
      if (file.startsWith('v9')) throw new Error(`Knowledge schema file missing: ${sqlPath}`);
      continue;
    }
    await pool.query(fs.readFileSync(sqlPath, 'utf8'));
  }
}

const LIST_COLUMNS = `
  id, title, category, target_sites, content, keywords, is_active,
  (embedding IS NOT NULL) AS has_embedding, created_at, updated_at
`;

export async function listKnowledge(options: {
  siteId?: string | null;
  search?: string | null;
  includeInactive?: boolean;
}): Promise<KnowledgeRow[]> {
  const site = options.siteId ? normalizeSite(options.siteId) : null;
  const search = options.search?.trim() || null;
  const { rows } = await pool.query<KnowledgeRow>(
    `SELECT ${LIST_COLUMNS}
       FROM knowledge_records
      WHERE ($1::text IS NULL OR target_sites && ARRAY[$1, 'all']::text[])
        AND ($2::text IS NULL OR title ILIKE $3 OR content ILIKE $3 OR EXISTS (
              SELECT 1 FROM unnest(keywords) AS keyword WHERE keyword ILIKE $3
            ))
        AND ($4::boolean OR is_active = TRUE)
      ORDER BY updated_at DESC
      LIMIT 200`,
    [site, search, search ? `%${search}%` : null, Boolean(options.includeInactive)],
  );
  return rows;
}

export async function getKnowledge(id: string): Promise<KnowledgeRow | null> {
  const { rows } = await pool.query<KnowledgeRow>(
    `SELECT ${LIST_COLUMNS} FROM knowledge_records WHERE id = $1`,
    [id],
  );
  return rows[0] || null;
}

export async function insertKnowledge(input: {
  title: string;
  category: string;
  targetSites: string[];
  content: string;
  keywords: string[];
  embedding: number[] | null;
  isActive: boolean;
}): Promise<KnowledgeRow> {
  const { rows } = await pool.query<KnowledgeRow>(
    `INSERT INTO knowledge_records
       (title, category, target_sites, content, keywords, embedding, is_active)
     VALUES ($1, $2, $3::text[], $4, $5::text[], $6::jsonb, $7)
     RETURNING ${LIST_COLUMNS}`,
    [
      input.title,
      input.category,
      input.targetSites,
      input.content,
      input.keywords,
      input.embedding ? JSON.stringify(input.embedding) : null,
      input.isActive,
    ],
  );
  return rows[0];
}

export async function updateKnowledge(id: string, input: {
  title: string;
  category: string;
  targetSites: string[];
  content: string;
  keywords: string[];
  embedding: number[] | null;
  isActive: boolean;
  keepEmbedding?: boolean;
}): Promise<KnowledgeRow | null> {
  const { rows } = await pool.query<KnowledgeRow>(
    `UPDATE knowledge_records
        SET title = $2,
            category = $3,
            target_sites = $4::text[],
            content = $5,
            keywords = $6::text[],
            embedding = CASE WHEN $8::boolean THEN embedding ELSE $7::jsonb END,
            is_active = $9,
            updated_at = NOW()
      WHERE id = $1
      RETURNING ${LIST_COLUMNS}`,
    [
      id,
      input.title,
      input.category,
      input.targetSites,
      input.content,
      input.keywords,
      input.embedding ? JSON.stringify(input.embedding) : null,
      Boolean(input.keepEmbedding),
      input.isActive,
    ],
  );
  return rows[0] || null;
}

export async function deactivateKnowledge(id: string): Promise<boolean> {
  const result = await pool.query(
    `UPDATE knowledge_records SET is_active = FALSE, updated_at = NOW() WHERE id = $1`,
    [id],
  );
  return (result.rowCount || 0) > 0;
}

export async function deleteKnowledge(id: string): Promise<boolean> {
  const result = await pool.query(`DELETE FROM knowledge_records WHERE id = $1`, [id]);
  return (result.rowCount || 0) > 0;
}

export async function loadRecordsForSite(siteId: SiteId): Promise<RetrievalRecord[]> {
  const { rows } = await pool.query<{
    id: string;
    title: string;
    category: string;
    content: string;
    keywords: string[] | null;
    embedding: number[] | null;
  }>(
    `SELECT id, title, category, content, keywords, embedding
       FROM knowledge_records
      WHERE is_active = TRUE
        AND (target_sites && ARRAY[$1, 'all']::text[])
      ORDER BY updated_at DESC
      LIMIT 500`,
    [siteId],
  );
  return rows.map((row) => ({
    id: row.id,
    title: row.title,
    category: row.category,
    content: row.content,
    keywords: row.keywords || [],
    embedding: Array.isArray(row.embedding) ? row.embedding : null,
  }));
}

function formatDuration(minutes: number): string {
  if (!Number.isFinite(minutes) || minutes <= 0) return 'duration not set';
  if (minutes % 1440 === 0) {
    const days = minutes / 1440;
    return days === 1 ? '1 day' : `${days} days`;
  }
  if (minutes % 60 === 0) {
    const hours = minutes / 60;
    return hours === 1 ? '1 hour' : `${hours} hours`;
  }
  return `${minutes} minutes`;
}

function formatPackage(row: PackageRow): string {
  const price = Number(row.price_amount);
  const money = Number.isFinite(price) ? `${row.price_currency || 'USD'} ${price.toFixed(2)}` : 'price not set';
  const data = row.is_uncapped
    ? 'uncapped data'
    : (row.data_limit_gb == null ? 'data cap not set' : `${row.data_limit_gb} GB data cap`);
  const devices = row.max_devices == null ? 'device limit not set' : `${row.max_devices} device${row.max_devices === 1 ? '' : 's'}`;
  return `${row.display_name} (${row.tier_name}): ${money}, ${row.billing_period}, ${formatDuration(Number(row.duration_min))}, ${data}, ${row.bandwidth_mbps_up} Mbps up / ${row.bandwidth_mbps_down} Mbps down, ${devices}.`;
}

/** Live catalogs are retrieved records, not guesses. Prices stay current with the database and plan file. */
export async function liveCatalogRecords(siteId: SiteId): Promise<RetrievalRecord[]> {
  const records: RetrievalRecord[] = [];
  if (siteId === 'wifi' || siteId === 'preyone' || siteId === 'all') {
    try {
      const { rows } = await pool.query<PackageRow>(
        `SELECT tier_name, display_name, price_amount, price_currency, billing_period,
                duration_min, data_limit_gb, is_uncapped, bandwidth_mbps_up, bandwidth_mbps_down, max_devices
           FROM packages
          WHERE deleted_at IS NULL
            AND COALESCE(status, 'active') <> 'archived'
          ORDER BY price_amount ASC`,
      );
      if (rows.length) {
        records.push({
          id: 'live-wifi-packages',
          title: 'Current Wi-Fi voucher packages',
          category: 'WiFi',
          content: `Live catalog. Quote these prices, durations and data caps exactly. Do not add packages that are not listed.\n${rows.map(formatPackage).join('\n')}`,
          keywords: ['price', 'prices', 'package', 'packages', 'voucher', 'wifi', 'data', 'duration', 'plan', ...rows.flatMap((row) => [row.tier_name, row.display_name])],
        });
      }
    } catch (err) {
      console.warn('Wi-Fi package catalog unavailable for AI support:', (err as Error).message);
    }
  }

  if (siteId === 'starlink' || siteId === 'preyone' || siteId === 'all') {
    const lines = STARLINK_PLANS.map((plan) => `${plan.name}: USD ${plan.priceUsd} per month. ${plan.perks.join('; ')}.`);
    records.push({
      id: 'live-starlink-plans',
      title: 'Current Starlink plans',
      category: 'Starlink',
      content: `Live catalog. Monthly USD prices. Quote exactly. Customer-facing payment is Preyone Payment. Do not name the payment gateway.\n${lines.join('\n')}`,
      keywords: ['starlink', 'plan', 'plans', 'price', 'prices', 'residential', 'business', 'monthly', ...STARLINK_PLANS.map((plan) => plan.name)],
    });
  }

  return records;
}
