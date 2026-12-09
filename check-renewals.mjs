// TEMPORARY read-only aggregate check — deleted after use. Prints counts only.
import pg from 'pg';
import fs from 'fs';

const env = {};
for (const line of fs.readFileSync('/opt/preyone-portal/.env', 'utf8').split(/\r?\n/)) {
  const m = line.match(/^([A-Z0-9_]+)=(.*)$/);
  if (m) env[m[1]] = m[2];
}
const client = new pg.Client({
  host: env.DB_HOST || 'localhost',
  port: Number(env.DB_PORT || 5432),
  database: env.DB_NAME || 'captive_portal',
  user: env.DB_USER || 'postgres',
  password: env.DB_PASSWORD || '',
});
await client.connect();
const { rows } = await client.query(
  `WITH rn AS (
     SELECT voucher_id, MAX(sold_at) AS last_renewed_at, COUNT(*)::int AS n
       FROM sales WHERE sale_type = 'renewal' GROUP BY voucher_id
   )
   SELECT count(*)::int AS renewed_vouchers,
          count(*) FILTER (WHERE v.activated_at IS NULL)::int AS activated_null,
          count(*) FILTER (WHERE v.activated_at IS NOT NULL AND v.activated_at < rn.last_renewed_at)::int AS activated_before_last_renewal,
          count(*) FILTER (WHERE v.used_count > 0)::int AS used_after_renewal
     FROM vouchers v JOIN rn ON rn.voucher_id = v.id`
);
console.log(JSON.stringify(rows[0]));
await client.end();
