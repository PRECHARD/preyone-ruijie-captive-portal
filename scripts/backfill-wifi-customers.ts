import 'dotenv/config';
import { pool } from '../src/db/pool';
import { normalizeEmail, normalizePhone, resolveOrCreateCustomer, linkSaleAndVoucher } from '../src/services/customerIdentityService';

type Row = { id: string; full_name: string | null; phone: string | null; email: string | null; voucher_code: string | null };

async function main() {
  const execute = process.argv.includes('--execute');
  const dryRun = !execute || process.argv.includes('--dry-run');
  console.log(`[backfill-wifi-customers] mode=${dryRun ? 'dry-run' : 'execute'}`);

  const users = await pool.query<Row>(
    `SELECT id, full_name, phone, email, voucher_code FROM users WHERE customer_id IS NULL ORDER BY created_at ASC LIMIT 5000`
  );

  const report = { scanned: users.rows.length, candidates: 0, ambiguous: 0, created: 0, linked: 0, skipped: 0 };
  for (const u of users.rows) {
    const email = normalizeEmail(u.email);
    const phone = normalizePhone(u.phone);
    if (!email && !phone) { report.skipped++; continue; }
    // detect ambiguity first
    const owners = new Set<string>();
    if (email) {
      const r = await pool.query(`SELECT customer_id FROM wifi_customer_identities WHERE type='email' AND value=$1`, [email]);
      r.rows.forEach((x: any) => owners.add(String(x.customer_id)));
    }
    if (phone) {
      const r = await pool.query(`SELECT customer_id FROM wifi_customer_identities WHERE type='phone' AND value=$1`, [phone]);
      r.rows.forEach((x: any) => owners.add(String(x.customer_id)));
    }
    if (owners.size > 1) { report.ambiguous++; continue; }
    report.candidates++;
    if (dryRun) continue;

    const resolved = await resolveOrCreateCustomer({ fullName: u.full_name, email, phone, source: 'backfill_users', allowCreate: true });
    if (!resolved) { report.ambiguous++; continue; }
    if (resolved.created) report.created++;
    if (resolved.ambiguous) report.ambiguous++;
    await linkSaleAndVoucher(pool, { customerId: resolved.customer.id, userId: u.id, voucherCode: u.voucher_code, source: 'backfill_users' });
    report.linked++;
  }

  console.log(JSON.stringify(report, null, 2));
  await pool.end();
}

main().catch((e) => { console.error(e); process.exit(1); });
