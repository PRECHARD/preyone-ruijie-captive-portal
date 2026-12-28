import { pool } from './pool';

/**
 * Sales analytics are ledger-first.
 *
 * A voucher is minted once, but it can be renewed/resold many times. Every
 * renewal writes its own `sales` row with `sale_type='renewal'` and its own
 * `sold_at`. Reading `vouchers.price_amount` / `vouchers.created_at` here made
 * renewals disappear from "today" and showed the voucher's creation date as if
 * it were the sale date. These helpers now read `sales` and join the voucher
 * only for display metadata.
 *
 * Pending-payment sales are tracked for collection but are NOT counted as
 * collected revenue until payment_status becomes 'paid'.
 */
const PAID_SALE_SQL = "(s.payment_status IS NULL OR s.payment_status = 'paid')";
export interface StaffSalesItem {
  package_name: string;
  quantity: number;
  price: number;
  total_revenue: number;
}

export async function getStaffDailySalesItemized(staffId: string): Promise<StaffSalesItem[]> {
  const { rows } = await pool.query(
    `SELECT
       COALESCE(v.package_tier, 'Standard') AS package_name,
       COUNT(s.id)::int AS quantity,
       s.amount::float AS price,
       COALESCE(SUM(s.amount), 0)::float AS total_revenue
     FROM sales s
     LEFT JOIN vouchers v ON v.id = s.voucher_id
     WHERE s.sold_by = $1
       AND s.sold_at >= CURRENT_DATE
       AND s.voided_at IS NULL
       AND (s.payment_status IS NULL OR s.payment_status = 'paid')
     GROUP BY COALESCE(v.package_tier, 'Standard'), s.amount
     ORDER BY quantity DESC`,
    [staffId]
  );
  return rows.map((r: any) => ({
    package_name: r.package_name,
    quantity: parseInt(r.quantity, 10),
    price: parseFloat(r.price) || 0,
    total_revenue: parseFloat(r.total_revenue) || 0,
  }));
}

export async function getPlatformDailySalesItemized(): Promise<StaffSalesItem[]> {
  const { rows } = await pool.query(
    `SELECT
       COALESCE(v.package_tier, 'Standard') AS package_name,
       COUNT(s.id)::int AS quantity,
       s.amount::float AS price,
       COALESCE(SUM(s.amount), 0)::float AS total_revenue
     FROM sales s
     LEFT JOIN vouchers v ON v.id = s.voucher_id
     WHERE s.sold_at >= CURRENT_DATE
       AND s.voided_at IS NULL
       AND (s.payment_status IS NULL OR s.payment_status = 'paid')
     GROUP BY COALESCE(v.package_tier, 'Standard'), s.amount
     ORDER BY quantity DESC`
  );
  return rows.map((r: any) => ({
    package_name: r.package_name,
    quantity: parseInt(r.quantity, 10),
    price: parseFloat(r.price) || 0,
    total_revenue: parseFloat(r.total_revenue) || 0,
  }));
}

export async function getStaffDailyRevenue(staffId: string): Promise<number> {
  const { rows } = await pool.query(
    `SELECT COALESCE(SUM(s.amount), 0) AS total
     FROM sales s
     WHERE s.sold_by = $1 AND s.sold_at >= CURRENT_DATE AND s.voided_at IS NULL
       AND (s.payment_status IS NULL OR s.payment_status = 'paid')`,
    [staffId]
  );
  return parseFloat(rows[0]?.total) || 0;
}

export async function getPlatformDailyRevenue(): Promise<number> {
  const { rows } = await pool.query(
    `SELECT COALESCE(SUM(s.amount), 0) AS total
     FROM sales s
     WHERE s.sold_at >= CURRENT_DATE AND s.voided_at IS NULL
       AND (s.payment_status IS NULL OR s.payment_status = 'paid')`
  );
  return parseFloat(rows[0]?.total) || 0;
}

export async function getPlatformYesterdayRevenue(): Promise<number> {
  const { rows } = await pool.query(
    `SELECT COALESCE(SUM(s.amount), 0) AS total
     FROM sales s
     WHERE s.sold_at >= CURRENT_DATE - INTERVAL '1 day'
       AND s.sold_at < CURRENT_DATE AND s.voided_at IS NULL
       AND (s.payment_status IS NULL OR s.payment_status = 'paid')`
  );
  return parseFloat(rows[0]?.total) || 0;
}

export async function getPlatformWeeklyRevenue(): Promise<{ day: string; revenue: number }[]> {
  const { rows } = await pool.query(
    `SELECT TO_CHAR(d, 'Dy') AS day,
            COALESCE(SUM(s.amount), 0) AS revenue
     FROM generate_series(CURRENT_DATE - INTERVAL '6 days', CURRENT_DATE, INTERVAL '1 day') AS d
     LEFT JOIN sales s ON s.sold_at >= d AND s.sold_at < d + INTERVAL '1 day' AND s.voided_at IS NULL
       AND (s.payment_status IS NULL OR s.payment_status = 'paid')
     GROUP BY d
     ORDER BY d`
  );
  return rows.map((r: any) => ({
    day: r.day,
    revenue: parseFloat(r.revenue) || 0,
  }));
}

export async function getPlatformMonthlyRevenue(): Promise<number> {
  const { rows } = await pool.query(
    `SELECT COALESCE(SUM(s.amount), 0) AS total
     FROM sales s
     WHERE DATE_TRUNC('month', s.sold_at) = DATE_TRUNC('month', CURRENT_DATE)
       AND s.voided_at IS NULL
       AND (s.payment_status IS NULL OR s.payment_status = 'paid')`
  );
  return parseFloat(rows[0]?.total) || 0;
}

export async function getPlatformMonthlyTarget(): Promise<number> {
  try {
    const { rows } = await pool.query(
      `SELECT COALESCE(MAX(target_amount), 0) AS target
       FROM (
         SELECT target_amount
         FROM sales_targets
         WHERE target_month = DATE_TRUNC('month', CURRENT_DATE)
         LIMIT 1
         UNION ALL SELECT 0
       ) t`
    );
    return parseFloat(rows[0]?.target) || 0;
  } catch (e) {
    return 0;
  }
}

export async function getStaffSalesMatrix(): Promise<any[]> {
  const { rows } = await pool.query(
    `SELECT a.id,
            a.full_name,
            a.role,
            COUNT(s.id) FILTER (
              WHERE s.sold_at >= CURRENT_DATE
                AND s.voided_at IS NULL
                AND (s.payment_status IS NULL OR s.payment_status = 'paid')
            )::int AS vouchers_sold_today,
            COALESCE(SUM(s.amount) FILTER (
              WHERE s.sold_at >= CURRENT_DATE
                AND s.voided_at IS NULL
                AND (s.payment_status IS NULL OR s.payment_status = 'paid')
            ), 0)::float AS revenue_today,
            MAX(s.sold_at) FILTER (
              WHERE s.voided_at IS NULL
                AND (s.payment_status IS NULL OR s.payment_status = 'paid')
            ) AS last_active
     FROM admin_users a
     LEFT JOIN sales s ON s.sold_by = a.id AND s.voided_at IS NULL
       AND (s.payment_status IS NULL OR s.payment_status = 'paid')
     WHERE a.deleted_at IS NULL
     GROUP BY a.id, a.full_name, a.role
     ORDER BY revenue_today DESC, vouchers_sold_today DESC`
  );
  return rows;
}

export async function getHourlySalesVelocity(days = 1): Promise<{ hour: number; volume: number; revenue: number }[]> {
  const { rows } = await pool.query(
    `SELECT EXTRACT(HOUR FROM s.sold_at)::int AS hour,
            COUNT(s.id)::int AS volume,
            COALESCE(SUM(s.amount), 0)::float AS revenue
     FROM sales s
     WHERE s.sold_at >= CURRENT_TIMESTAMP - ($1::int * INTERVAL '1 day')
       AND s.voided_at IS NULL
       AND (s.payment_status IS NULL OR s.payment_status = 'paid')
     GROUP BY hour
     ORDER BY hour`,
    [Math.max(1, Math.trunc(days))]
  );
  return rows.map((r: any) => ({
    hour: parseInt(r.hour, 10),
    volume: parseInt(r.volume, 10),
    revenue: parseFloat(r.revenue) || 0,
  }));
}

export async function getRecentActivity(limit = 20): Promise<any[]> {
  const { rows } = await pool.query(
    `SELECT s.id,
            s.voucher_code AS code,
            COALESCE(v.package_tier, 'Standard') AS package_name,
            s.amount::float AS price_amount,
            s.sold_at AS created_at,
            a.full_name AS sold_by_name,
            s.sale_type,
            s.voided_at,
            s.payment_status
     FROM sales s
     LEFT JOIN vouchers v ON v.id = s.voucher_id
     LEFT JOIN admin_users a ON a.id = s.sold_by
     WHERE s.sold_at >= CURRENT_TIMESTAMP - INTERVAL '24 hours'
       AND s.voided_at IS NULL
       AND (s.payment_status IS NULL OR s.payment_status = 'paid')
     ORDER BY s.sold_at DESC
     LIMIT $1`,
    [Math.max(1, Math.trunc(limit))]
  );
  return rows;
}

