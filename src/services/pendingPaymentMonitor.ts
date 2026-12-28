import { pool } from "../db/pool";
import { getRuijieRoster } from "./ruijieRoster";
import { isRuijieCloudConfigured } from "./ruijieCloud";
import { sendMail } from "./notificationService";
import { buildPendingPaymentsDigestEmail, buildPendingPaymentActivatedEmail } from "./ceoNoticeTemplates";

const SWEEP_MS = 10 * 60 * 1000;
let lastSweep = 0;
let lastDigestDay = "";

function dayKey(d = new Date()) {
  return d.toISOString().slice(0, 10);
}

async function getRecipients(): Promise<string[]> {
  try {
    const { rows } = await pool.query(
      `SELECT value FROM settings WHERE key = 'pending_payment_recipients' LIMIT 1`
    );
    const raw = String(rows[0]?.value || "").trim();
    const list = raw
      ? raw.split(/[\n,;]+/).map((s) => s.trim()).filter(Boolean)
      : [];
    if (list.length > 0) return list;
  } catch {}
  const fallback = String(process.env.CEO_NOTICE_EMAIL || "ceo@preyone.com").trim();
  return fallback ? [fallback] : [];
}

function pctUsed(usedMB: number | null, totalMB: number | null): number | null {
  if (usedMB == null || totalMB == null || !(totalMB > 0)) return null;
  return (usedMB / totalMB) * 100;
}

export async function runPendingPaymentSweep(): Promise<void> {
  const now = Date.now();
  if (now - lastSweep < 60_000) return; // cheap guard for multi-worker
  lastSweep = now;

  const { rows: pending } = await pool.query(
    `SELECT s.id AS sale_id, s.voucher_code, s.amount, s.currency, s.sold_at, s.sold_by_name,
            s.payment_note, v.package_tier, v.data_limit_gb, v.is_uncapped, v.holder_name, v.holder_phone
       FROM sales s
       LEFT JOIN vouchers v ON v.id = s.voucher_id
      WHERE s.payment_status = 'pending_payment' AND s.voided_at IS NULL
      ORDER BY s.sold_at DESC
      LIMIT 500`
  );
  if (pending.length === 0) return;

  // Usage map from Ruijie roster when available.
  const usageByCode = new Map<string, { usedMB: number | null; totalMB: number | null }>();
  if (isRuijieCloudConfigured()) {
    try {
      const roster = await getRuijieRoster();
      for (const r of roster.vouchers as any[]) {
        const code = String(r.code || r.voucherCode || r.codeNo || r.username || "").trim().toLowerCase();
        if (!code) continue;
        const usedMB = r.usedMB ?? r.used_mb ?? r.quotaUsedMb ?? (r.usedQuota != null ? Number(r.usedQuota) : null) ?? (r.trafficUsedBytes != null ? Number(r.trafficUsedBytes) / (1024 * 1024) : null);
        const totalMB = r.totalMB ?? r.total_mb ?? r.quotaMb ?? (r.totalQuota != null ? Number(r.totalQuota) : null) ?? (r.trafficTotalBytes != null ? Number(r.trafficTotalBytes) / (1024 * 1024) : null);
        usageByCode.set(code, {
          usedMB: usedMB == null || !Number.isFinite(Number(usedMB)) ? null : Number(usedMB),
          totalMB: totalMB == null || !Number.isFinite(Number(totalMB)) ? null : Number(totalMB),
        });
      }
    } catch (err) {
      console.warn("[pending-payment] roster unavailable", (err as any)?.message || err);
    }
  }

  // 20% used reminder (one-time per sale).
  for (const row of pending as any[]) {
    const code = String(row.voucher_code || "").trim().toLowerCase();
    if (!code) continue;
    const isUncapped = !!row.is_uncapped;
    const usage = usageByCode.get(code);
    const totalMB = usage?.totalMB ?? (row.data_limit_gb != null ? Number(row.data_limit_gb) * 1024 : null);
    const usedMB = usage?.usedMB ?? null;
    const pct = isUncapped ? null : pctUsed(usedMB, totalMB);
    if (pct == null || pct < 20) continue;

    const claim = await pool.query(
      `INSERT INTO voucher_payment_reminder_state (sale_id, voucher_code, usage20_claimed_at, updated_at)
       VALUES ($1, $2, NOW(), NOW())
       ON CONFLICT (sale_id) DO UPDATE
         SET usage20_claimed_at = COALESCE(voucher_payment_reminder_state.usage20_claimed_at, NOW()),
             updated_at = NOW()
       WHERE voucher_payment_reminder_state.usage20_claimed_at IS NULL
       RETURNING sale_id`,
      [row.sale_id, code]
    );
    if (claim.rows.length === 0) continue;

    const amount = row.amount == null ? null : Number(row.amount);
    const msg = `Your voucher ${code.toUpperCase()} has used ${pct.toFixed(0)}% of its data and still has a pending payment${amount != null ? ` of $${amount.toFixed(2)} ${row.currency || "USD"}` : ""}. Please settle the outstanding payment.`;
    await pool.query(
      `INSERT INTO voucher_payment_notices (voucher_code, sale_id, kind, amount, message)
       VALUES ($1, $2, 'pending_payment_reminder', $3, $4)`,
      [code, row.sale_id, row.amount, msg]
    );
    console.log("[pending-payment] 20% reminder created", { code, saleId: row.sale_id, pct: Number(pct.toFixed(1)) });
  }

  // Daily digest email.
  const today = dayKey();
  if (lastDigestDay === today) return;
  // Claim digest once per day globally using settings row as a lightweight lock.
  const claimed = await pool.query(
    `INSERT INTO settings (key, value) VALUES ('pending_payment_digest_day', $1)
     ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value
     WHERE settings.value IS DISTINCT FROM EXCLUDED.value
     RETURNING key`,
    [today]
  );
  if (claimed.rows.length === 0) { lastDigestDay = today; return; }
  lastDigestDay = today;

  const recipients = await getRecipients();
  if (recipients.length === 0) return;

  const { subject, text, html } = buildPendingPaymentsDigestEmail({
    rows: (pending as any[]).map((r) => ({
      voucherCode: String(r.voucher_code || ""),
      packageTier: r.package_tier || null,
      amount: Number(r.amount || 0),
      currency: r.currency || "USD",
      holderName: r.holder_name || null,
      holderPhone: r.holder_phone || null,
      soldAt: r.sold_at || null,
      soldByName: r.sold_by_name || null,
      paymentNote: r.payment_note || null,
    })),
    generatedAt: new Date(),
  });

  for (const to of recipients) {
    try {
      await sendMail(to, subject, html, undefined, undefined, undefined, undefined, text);
    } catch (err) {
      console.warn("[pending-payment] digest email failed", { to, err: (err as any)?.message || err });
    }
  }
}

export function startPendingPaymentMonitor() {
  const run = () => { runPendingPaymentSweep().catch((err) => console.error("[pending-payment] sweep failed", err)); };
  run();
  setInterval(run, SWEEP_MS);
}



export async function notifyPendingVoucherActivated(input: {
  voucherId: string;
  voucherCode: string;
  activatedAt?: Date;
}): Promise<void> {
  try {
    const { rows } = await pool.query(
      `SELECT s.id AS sale_id, s.amount, s.currency, s.sold_at, s.sold_by_name, s.payment_note, s.activation_notice_sent_at,
              v.code AS voucher_code, v.package_tier, v.holder_name, v.holder_phone
         FROM sales s
         JOIN vouchers v ON v.id = s.voucher_id
        WHERE s.voucher_id = $1 AND s.payment_status = 'pending_payment' AND s.voided_at IS NULL
        ORDER BY s.sold_at DESC
        LIMIT 1`,
      [input.voucherId]
    );
    const sale = (rows as any[])[0];
    if (!sale || sale.activation_notice_sent_at) return;

    const { subject, text, html } = buildPendingPaymentActivatedEmail({
      voucherCode: sale.voucher_code || input.voucherCode,
      packageTier: sale.package_tier || null,
      amount: Number(sale.amount || 0),
      currency: sale.currency || 'USD',
      holderName: sale.holder_name || null,
      holderPhone: sale.holder_phone || null,
      soldAt: sale.sold_at || null,
      soldByName: sale.sold_by_name || null,
      activatedAt: input.activatedAt || new Date(),
      paymentNote: sale.payment_note || null,
    });

    const recipients = await getRecipients();
    let sent = false;
    for (const to of recipients) {
      try {
        const ok = await sendMail(to, subject, html, undefined, undefined, undefined, undefined, text);
        sent = sent || ok;
      } catch (err) {
        console.error("[pending-payment] activation notice send failed:", err);
      }
    }

    if (sent || recipients.length === 0) {
      await pool.query(`UPDATE sales SET activation_notice_sent_at = NOW() WHERE id = $1 AND activation_notice_sent_at IS NULL`, [sale.sale_id]).catch(() => {});
    }
  } catch (err) {
    console.error("[pending-payment] activation notice error:", err);
  }
}
