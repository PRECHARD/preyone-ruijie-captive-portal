import crypto from 'crypto';
import { pool } from '../db/pool';
import { buildEmailShell, sendTransactionalEmail } from './notificationService';
import { recordCustomerEvent } from './customerIdentityService';
import { configureWebPush } from './voucherMonitorService';
import webpush from 'web-push';

type Queryable = { query: (sql: string, params?: any[]) => Promise<{ rows: any[]; rowCount?: number }> };

export interface AudienceFilter {
  tier?: string | null;
  daysSinceLastExpiryMin?: number | null;
  daysSinceLastExpiryMax?: number | null;
  loyaltyStreakMin?: number | null;
  preliteStampsMin?: number | null;
  hasFreePreliteCredit?: boolean | null;
  limit?: number | null;
}

export interface PromotionRecord {
  id: string;
  name: string;
  status: string;
  payload: any;
  starts_at: string | null;
  ends_at: string | null;
  created_at: string;
}

function getUnsubSecret(): string {
  return process.env.CUSTOMER_JWT_SECRET || process.env.JWT_SECRET || 'preyone-jwt-secret-change-in-production';
}

export function signUnsubscribeToken(customerId: string, purpose = 'promotional_offers'): string {
  const body = `${customerId}|${purpose}`;
  const sig = crypto.createHmac('sha256', getUnsubSecret()).update(body).digest('hex');
  return Buffer.from(JSON.stringify({ c: customerId, p: purpose, s: sig })).toString('base64url');
}

export function verifyUnsubscribeToken(token: string): { customerId: string; purpose: string } | null {
  try {
    const parsed = JSON.parse(Buffer.from(token, 'base64url').toString('utf8'));
    const body = `${parsed.c}|${parsed.p}`;
    const sig = crypto.createHmac('sha256', getUnsubSecret()).update(body).digest('hex');
    if (sig !== parsed.s) return null;
    return { customerId: String(parsed.c), purpose: String(parsed.p) };
  } catch { return null; }
}

function buildAudienceWhere(filter: AudienceFilter, opts?: { requirePush?: boolean; requireEmail?: boolean }) {
  const where: string[] = ["c.status = 'active'"];
  const params: any[] = [];

  // Consent at evaluation/send time (critical rule).
  where.push(`EXISTS (
    SELECT 1 FROM wifi_customer_consents con
     WHERE con.customer_id = c.id
       AND con.purpose = 'promotional_offers'
       AND con.granted = TRUE
       AND con.withdrawn_at IS NULL
       AND con.created_at = (
         SELECT MAX(c2.created_at) FROM wifi_customer_consents c2
          WHERE c2.customer_id = con.customer_id AND c2.purpose = 'promotional_offers'
       )
  )`);

  if (filter.loyaltyStreakMin != null) {
    params.push(Number(filter.loyaltyStreakMin));
    where.push(`COALESCE(lp.consecutive_months,0) >= $${params.length}`);
  }
  if (filter.preliteStampsMin != null) {
    params.push(Number(filter.preliteStampsMin));
    where.push(`COALESCE(lp.prelite_stamps,0) >= $${params.length}`);
  }
  if (filter.hasFreePreliteCredit === true) {
    where.push(`COALESCE(lp.free_prelite_credits,0) > 0`);
  }
  if (filter.tier) {
    params.push(String(filter.tier));
    where.push(`EXISTS (
      SELECT 1 FROM vouchers v
       WHERE v.customer_id = c.id AND v.deleted_at IS NULL AND v.package_tier = $${params.length}
    )`);
  }
  if (filter.daysSinceLastExpiryMin != null || filter.daysSinceLastExpiryMax != null) {
    const min = filter.daysSinceLastExpiryMin == null ? null : Number(filter.daysSinceLastExpiryMin);
    const max = filter.daysSinceLastExpiryMax == null ? null : Number(filter.daysSinceLastExpiryMax);
    if (min != null) { params.push(min); where.push(`EXISTS (SELECT 1 FROM vouchers v WHERE v.customer_id=c.id AND v.expires_at IS NOT NULL GROUP BY v.customer_id HAVING EXTRACT(EPOCH FROM (NOW() - MAX(v.expires_at)))/86400 >= $${params.length})`); }
    if (max != null) { params.push(max); where.push(`EXISTS (SELECT 1 FROM vouchers v WHERE v.customer_id=c.id AND v.expires_at IS NOT NULL GROUP BY v.customer_id HAVING EXTRACT(EPOCH FROM (NOW() - MAX(v.expires_at)))/86400 <= $${params.length})`); }
  }
  if (opts?.requireEmail) {
    where.push(`EXISTS (SELECT 1 FROM wifi_customer_identities i WHERE i.customer_id=c.id AND i.type='email')`);
  }
  if (opts?.requirePush) {
    where.push(`EXISTS (SELECT 1 FROM push_subscriptions ps WHERE ps.customer_id=c.id)`);
  }
  return { where: where.join(' AND '), params };
}

export async function previewPromotionAudience(filter: AudienceFilter, db: Queryable = pool) {
  const { where, params } = buildAudienceWhere(filter);
  const { rows } = await db.query(
    `SELECT COUNT(*)::int AS count
       FROM wifi_customers c
       LEFT JOIN wifi_customer_loyalty_profiles lp ON lp.customer_id = c.id
      WHERE ${where}`,
    params
  );
  return { count: Number(rows[0]?.count || 0) };
}

export async function listAudience(filter: AudienceFilter, opts: { channel: 'email'|'web_push'|'in_app'; limit?: number }, db: Queryable = pool) {
  const limit = Math.min(Math.max(Number(opts.limit || filter.limit || 500), 1), 5000);
  const { where, params } = buildAudienceWhere(filter, { requireEmail: opts.channel === 'email', requirePush: opts.channel === 'web_push' });
  params.push(limit);
  const { rows } = await db.query(
    `SELECT c.id AS customer_id,
            (SELECT i.value FROM wifi_customer_identities i WHERE i.customer_id=c.id AND i.type='email' ORDER BY i.is_primary DESC, i.created_at DESC LIMIT 1) AS email,
            COALESCE(lp.consecutive_months,0) AS consecutive_months,
            COALESCE(lp.prelite_stamps,0) AS prelite_stamps,
            COALESCE(lp.free_prelite_credits,0) AS free_prelite_credits
       FROM wifi_customers c
       LEFT JOIN wifi_customer_loyalty_profiles lp ON lp.customer_id = c.id
      WHERE ${where}
      ORDER BY c.created_at DESC
      LIMIT $${params.length}`,
    params
  );
  // Return only ids/contact handle needed for delivery; caller must not persist PII in promotion payload.
  return rows;
}

export async function dispatchPromotion(args: {
  promotionId: string;
  channel: 'email'|'web_push'|'in_app';
  filter: AudienceFilter;
  subject?: string;
  message: string;
  actionUrl?: string;
  actorId?: string;
  actorName?: string;
}) {
  const promoRes = await pool.query(`SELECT * FROM wifi_promotions WHERE id=$1`, [args.promotionId]);
  const promo = promoRes.rows[0];
  if (!promo) throw new Error('Promotion not found');

  const audience = await listAudience(args.filter, { channel: args.channel, limit: args.filter.limit ?? 1000 });
  let sent = 0; let failed = 0;

  for (const row of audience) {
    const customerId = String(row.customer_id);
    try {
      // Re-check consent at send time (critical).
      const consent = await pool.query(
        `SELECT granted, withdrawn_at FROM wifi_customer_consents WHERE customer_id=$1 AND purpose='promotional_offers' ORDER BY created_at DESC LIMIT 1`,
        [customerId]
      );
      const latest = consent.rows[0];
      if (!latest || !latest.granted || latest.withdrawn_at) {
        await pool.query(`INSERT INTO wifi_notification_log (customer_id, channel, purpose, template_key, status, payload) VALUES ($1,$2,'promotional_offers',$3,'skipped_no_consent',$4::jsonb)`,
          [customerId, args.channel, args.promotionId, JSON.stringify({ promotionId: args.promotionId })]);
        continue;
      }

      if (args.channel === 'email') {
        const email = row.email ? String(row.email) : null;
        if (!email) { failed++; continue; }
        const unsubToken = signUnsubscribeToken(customerId, 'promotional_offers');
        const unsubUrl = `https://wifi.preyone.com/api/customer/v1/consents/unsubscribe?token=${encodeURIComponent(unsubToken)}`;
        const body = `
          <p style="margin:0 0 14px;color:#e5e7eb;font-size:15px;line-height:1.7">${escapeHtml(args.message)}</p>
          ${args.actionUrl ? `<p style="margin:0 0 18px"><a href="${escapeAttr(args.actionUrl)}" style="display:inline-block;background:#7c3aed;color:#fff;text-decoration:none;padding:12px 20px;border-radius:10px;font-weight:700">View offer</a></p>` : ''}
          <p style="margin:0;color:#94a3b8;font-size:12px;line-height:1.7">You’re receiving this because you opted in to promotional offers. <a href="${escapeAttr(unsubUrl)}" style="color:#a78bfa">Unsubscribe</a></p>`;
        const ok = await sendTransactionalEmail({ to: email, subject: args.subject || promo.name || 'Preyone offer', html: buildEmailShell(args.subject || promo.name || 'Preyone offer', body) });
        await pool.query(`INSERT INTO wifi_notification_log (customer_id, channel, purpose, template_key, status, payload) VALUES ($1,'email','promotional_offers',$2,$3,$4::jsonb)`,
          [customerId, args.promotionId, ok ? 'sent' : 'failed', JSON.stringify({ promotionId: args.promotionId, hasAction: !!args.actionUrl })]);
        ok ? sent++ : failed++;
      } else if (args.channel === 'web_push') {
        if (!configureWebPush()) { failed++; continue; }
        const subs = await pool.query(`SELECT endpoint, p256dh, auth FROM push_subscriptions WHERE customer_id=$1`, [customerId]);
        if (subs.rows.length === 0) {
          await pool.query(`INSERT INTO wifi_notification_log (customer_id, channel, purpose, template_key, status, payload) VALUES ($1,'web_push','promotional_offers',$2,'no_subscription',$3::jsonb)`,
            [customerId, args.promotionId, JSON.stringify({ promotionId: args.promotionId })]);
          continue;
        }
        let okAny = false;
        for (const sub of subs.rows) {
          try {
            await webpush.sendNotification({ endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } } as any, JSON.stringify({ title: args.subject || promo.name, body: args.message, url: args.actionUrl || '/', action: 'view_card' }));
            okAny = true;
          } catch (e: any) {
            const status = e?.statusCode;
            if (status === 404 || status === 410) await pool.query('DELETE FROM push_subscriptions WHERE endpoint=$1', [sub.endpoint]);
          }
        }
        await pool.query(`INSERT INTO wifi_notification_log (customer_id, channel, purpose, template_key, status, payload) VALUES ($1,'web_push','promotional_offers',$2,$3,$4::jsonb)`,
          [customerId, args.promotionId, okAny ? 'sent' : 'failed', JSON.stringify({ promotionId: args.promotionId })]);
        okAny ? sent++ : failed++;
      } else {
        await pool.query(`INSERT INTO wifi_notification_log (customer_id, channel, purpose, template_key, status, payload) VALUES ($1,'in_app','promotional_offers',$2,'recorded',$3::jsonb)`,
          [customerId, args.promotionId, JSON.stringify({ promotionId: args.promotionId, message: args.message, actionUrl: args.actionUrl || null })]);
        sent++;
      }

      await recordCustomerEvent(pool, customerId, 'promotion_dispatched', { promotionId: args.promotionId, channel: args.channel });
    } catch (e) {
      failed++;
      await pool.query(`INSERT INTO wifi_notification_log (customer_id, channel, purpose, template_key, status, payload) VALUES ($1,$2,'promotional_offers',$3,'failed',$4::jsonb)`,
        [customerId, args.channel, args.promotionId, JSON.stringify({ promotionId: args.promotionId, error: String((e as any)?.message || e) })]);
    }
  }

  await pool.query(`UPDATE wifi_promotions SET status='sent', updated_at=NOW() WHERE id=$1`, [args.promotionId]);
  await recordCustomerEvent(pool, null, 'promotion_send_completed', { promotionId: args.promotionId, channel: args.channel, sent, failed, actorId: args.actorId || null, actorName: args.actorName || null });
  return { ok: true, sent, failed, audience: audience.length };
}

function escapeHtml(v: string) { return String(v).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;'); }
function escapeAttr(v: string) { return escapeHtml(v).replace(/'/g,'&#39;'); }
