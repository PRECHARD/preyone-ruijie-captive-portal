import { pool } from '../db/pool';
import type { RuijieVoucher } from './ruijieCloud';
import { fupForTier, formatGB, usedGBFromMB } from '../config/fup';
import { sendMail } from './notificationService';

interface FupCandidate {
  voucherCode: string;
  packageTier: string;
  holderName: string | null;
  holderPhone: string | null;
  usedMB: number;
  thresholdGB: number;
  cycleKey: string;
}

function cycleKeyFor(row: { activated_at: any; last_renewed_at: any; renewal_count: any }): string {
  const renewed = row.last_renewed_at ? new Date(row.last_renewed_at).toISOString() : '';
  const activated = row.activated_at ? new Date(row.activated_at).toISOString() : '';
  const count = Number(row.renewal_count ?? 0);
  return `${count}:${renewed || activated || 'none'}`;
}

async function loadFupRecipients(): Promise<string[]> {
  try {
    const { rows } = await pool.query(
      `SELECT value FROM settings WHERE key = 'fup_alert_recipients' LIMIT 1`
    );
    const raw = String(rows[0]?.value || '').trim();
    if (raw) {
      return raw.split(/[,\s;]+/).map(s => s.trim()).filter(Boolean);
    }
  } catch { /* fall back */ }
  const fallback = String(process.env.CEO_NOTICE_EMAIL || 'ceo@preyone.com').trim();
  return fallback ? [fallback] : [];
}

function buildFupEmail(c: FupCandidate): { subject: string; text: string; html: string } {
  const usedGB = usedGBFromMB(c.usedMB) ?? 0;
  const usedStr = formatGB(usedGB);
  const codeTail = c.voucherCode.slice(-4).toUpperCase();
  const subject = `FUP reached — ${c.packageTier} · voucher …${codeTail} (${usedStr} / ${c.thresholdGB} GB)`;
  const who = [c.holderName || 'Unknown holder', c.holderPhone ? `(${c.holderPhone})` : ''].filter(Boolean).join(' ');
  const text = [
    `Fair Usage Policy threshold reached`,
    ``,
    `Holder: ${who}`,
    `Voucher: ${c.voucherCode} (${c.packageTier})`,
    `Usage: ${usedStr} GB used of ${c.thresholdGB} GB FUP allowance`,
    `Cycle: ${c.cycleKey}`,
    ``,
    `Action required: manually enforce FUP speed reduction / deprioritization for this voucher in Ruijie Cloud as per policy.`,
    `The customer has been notified on their /data portal. This alert fires once per voucher cycle.`,
  ].join('\n');

  const esc = (v: string) => v.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
  const html = `
  <div style="font-family:Arial,sans-serif;max-width:640px;margin:0 auto;color:#142033">
    <h2 style="margin:0 0 8px;color:#0b5fff">Fair Usage Policy threshold reached</h2>
    <p style="margin:0 0 16px;color:#445">A voucher has reached its FUP allowance. Manual speed enforcement is required.</p>
    <table style="border-collapse:collapse;width:100%;font-size:14px">
      <tr><td style="padding:8px;border-bottom:1px solid #e6ebf2;color:#667">Holder</td><td style="padding:8px;border-bottom:1px solid #e6ebf2;font-weight:600">${esc(who)}</td></tr>
      <tr><td style="padding:8px;border-bottom:1px solid #e6ebf2;color:#667">Voucher</td><td style="padding:8px;border-bottom:1px solid #e6ebf2;font-weight:600">${esc(c.voucherCode)} (${esc(c.packageTier)})</td></tr>
      <tr><td style="padding:8px;border-bottom:1px solid #e6ebf2;color:#667">Usage</td><td style="padding:8px;border-bottom:1px solid #e6ebf2;font-weight:700;color:#b45309">${esc(usedStr)} GB used / ${c.thresholdGB} GB allowance</td></tr>
      <tr><td style="padding:8px;border-bottom:1px solid #e6ebf2;color:#667">Cycle</td><td style="padding:8px;border-bottom:1px solid #e6ebf2">${esc(c.cycleKey)}</td></tr>
    </table>
    <p style="margin:16px 0 0;padding:12px 14px;background:#fff8e6;border:1px solid #f2d28a;border-radius:8px">
      <strong>Action required:</strong> manually enforce FUP speed reduction / deprioritization for this voucher in Ruijie Cloud as per policy.
    </p>
    <p style="margin:12px 0 0;color:#667;font-size:12px">The customer was notified on their /data portal. This alert fires once per voucher cycle and re-arms on renewal/reset.</p>
  </div>`;
  return { subject, text, html };
}

export async function runFupAlertSweep(vouchers: RuijieVoucher[]): Promise<{ checked: number; triggered: number; emailed: number; skipped: number }> {
  const out = { checked: 0, triggered: 0, emailed: 0, skipped: 0 };
  if (vouchers.length === 0) return out;

  // Only consider vouchers that have a code and usage.
  const candidates = vouchers.filter(v => v.voucherCode && Number(v.usedQuotaMb) > 0);
  if (candidates.length === 0) return out;

  const codes = candidates.map(v => String(v.voucherCode).trim().toLowerCase());
  // Fetch local voucher info for these codes (package tier + holder + cycle).
  const { rows: localRows } = await pool.query(
    `SELECT v.code, v.package_tier, v.holder_name, v.holder_phone, v.activated_at, v.expires_at, v.is_disabled, v.deleted_at,
            (SELECT COUNT(*)::int FROM sales s WHERE s.voucher_id = v.id AND s.sale_type = 'renewal' AND s.voided_at IS NULL) AS renewal_count,
            (SELECT MAX(s.sold_at) FROM sales s WHERE s.voucher_id = v.id AND s.sale_type = 'renewal' AND s.voided_at IS NULL) AS last_renewed_at
     FROM vouchers v
     WHERE LOWER(v.code) = ANY($1::text[])`,
    [codes]
  );
  const localByCode = new Map<string, any>();
  for (const r of localRows) localByCode.set(String(r.code).trim().toLowerCase(), r);

  const recipients = await loadFupRecipients();

  for (const v of candidates) {
    const code = String(v.voucherCode).trim().toLowerCase();
    const local = localByCode.get(code);
    const tier = local?.package_tier ? String(local.package_tier) : (v.packageName ? String(v.packageName) : null);
    const plan = fupForTier(tier);
    if (!plan) continue; // not an FUP-configured unlimited tier
    if (local?.deleted_at || local?.is_disabled) continue;

    const usedMB = Number(v.usedQuotaMb);
    if (!Number.isFinite(usedMB) || usedMB < 0) continue;
    const usedGB = usedGBFromMB(usedMB) ?? 0;
    if (usedGB < plan.thresholdGB) continue;

    out.checked += 1;
    const cycleKey = local ? cycleKeyFor(local) : `ruijie:${v.expiryTime ?? 'none'}`;

    // Atomic cross-cluster claim: one row per voucher+threshold+cycle.
    const claim = await pool.query(
      `INSERT INTO voucher_fup_state (voucher_code, threshold_gb, cycle_key, last_used_mb, claimed_at)
       VALUES ($1, $2, $3, $4, NOW())
       ON CONFLICT (voucher_code, threshold_gb, cycle_key) DO NOTHING
       RETURNING voucher_code`,
      [code, plan.thresholdGB, cycleKey, usedMB]
    );

    let shouldNotify = claim.rows.length > 0;
    // If already claimed but email previously failed, retry email once per sweep.
    let stateRow: any = null;
    if (!shouldNotify) {
      const s = await pool.query(
        `SELECT email_status, email_attempts, admin_alerted_at FROM voucher_fup_state WHERE voucher_code=$1 AND threshold_gb=$2 AND cycle_key=$3`,
        [code, plan.thresholdGB, cycleKey]
      );
      stateRow = s.rows[0] || null;
      if (stateRow && stateRow.email_status !== 'sent' && Number(stateRow.email_attempts || 0) < 5) {
        shouldNotify = true; // retry email only
      } else {
        // update last_used_mb for visibility
        await pool.query(
          `UPDATE voucher_fup_state SET last_used_mb=$4 WHERE voucher_code=$1 AND threshold_gb=$2 AND cycle_key=$3`,
          [code, plan.thresholdGB, cycleKey, usedMB]
        ).catch(() => undefined);
        out.skipped += 1;
        continue;
      }
    }

    out.triggered += 1;

    const candidate: FupCandidate = {
      voucherCode: code,
      packageTier: plan.displayName || String(tier || plan.tierName),
      holderName: local?.holder_name ? String(local.holder_name) : null,
      holderPhone: local?.holder_phone ? String(local.holder_phone) : null,
      usedMB,
      thresholdGB: plan.thresholdGB,
      cycleKey,
    };

    // Admin portal alert (once).
    if (claim.rows.length > 0) {
      try {
        const title = `FUP reached: ${candidate.packageTier} …${code.slice(-4).toUpperCase()}`;
        const message = `${candidate.holderName || 'Unknown holder'}${candidate.holderPhone ? ` (${candidate.holderPhone})` : ''} — voucher ${code} (${candidate.packageTier}) has reached ${formatGB(usedGB)} GB of its ${plan.thresholdGB} GB Fair Usage Policy allowance. Action: manually enforce FUP speed reduction/deprioritization in Ruijie Cloud. Customer notified on /data portal.`;
        await pool.query(
          `INSERT INTO alerts (type, severity, title, message, target_type, target_id)
           VALUES ($1, $2, $3, $4, $5, $6)`,
          ['fup_limit', 'warning', title, message, 'voucher', local?.id ?? null]
        );
        await pool.query(
          `UPDATE voucher_fup_state SET admin_alerted_at = NOW() WHERE voucher_code=$1 AND threshold_gb=$2 AND cycle_key=$3`,
          [code, plan.thresholdGB, cycleKey]
        ).catch(() => undefined);
      } catch (err) {
        console.error('[fup-monitor] admin alert insert failed', err);
      }

      // Customer-visible FUP event (for /data pending channel).
      try {
        await pool.query(
          `INSERT INTO voucher_fup_events (voucher_code, threshold_gb, used_mb, cycle_key)
           VALUES ($1, $2, $3, $4)`,
          [code, plan.thresholdGB, usedMB, cycleKey]
        );
      } catch (err) {
        console.error('[fup-monitor] fup event insert failed', err);
      }
    }

    // Email (retry-safe).
    if (recipients.length > 0) {
      try {
        const { subject, text, html } = buildFupEmail(candidate);
        let anySent = false;
        for (const to of recipients) {
          const ok = await sendMail(to, subject, html, undefined, undefined, undefined, undefined, text);
          anySent = anySent || ok;
        }
        await pool.query(
          `UPDATE voucher_fup_state
              SET email_status=$4, email_attempts = email_attempts + 1,
                  email_sent_at = CASE WHEN $4 = 'sent' THEN NOW() ELSE email_sent_at END,
                  last_used_mb = $5
            WHERE voucher_code=$1 AND threshold_gb=$2 AND cycle_key=$3`,
          [code, plan.thresholdGB, cycleKey, anySent ? 'sent' : 'failed', usedMB]
        ).catch(() => undefined);
        if (anySent) out.emailed += 1;
      } catch (err) {
        console.error('[fup-monitor] email failed', err);
        await pool.query(
          `UPDATE voucher_fup_state SET email_status='failed', email_attempts = email_attempts + 1, last_used_mb=$4
            WHERE voucher_code=$1 AND threshold_gb=$2 AND cycle_key=$3`,
          [code, plan.thresholdGB, cycleKey, usedMB]
        ).catch(() => undefined);
      }
    } else {
      await pool.query(
        `UPDATE voucher_fup_state SET email_status='no_recipients', last_used_mb=$4
          WHERE voucher_code=$1 AND threshold_gb=$2 AND cycle_key=$3`,
        [code, plan.thresholdGB, cycleKey, usedMB]
      ).catch(() => undefined);
    }
  }

  return out;
}
