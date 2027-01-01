import { Router, Request, Response } from 'express';
import { invalidateRuijieRoster } from '../services/ruijieRoster';
import { invalidateUsageVoucherCache } from './usage';
import crypto from 'crypto';
import bcrypt from 'bcryptjs';
import rateLimit from 'express-rate-limit';
import { pool } from '../db/pool';
import { requireAdminAuth, requireRole } from '../middleware/adminAuth';
import { houseCompanyId, requireHouseCeo } from '../middleware/houseCeo';
import { isPlanTier, syncPlanModules, tierById } from '../plans/entitlements';
import { syncSaleToLedgerAndStock } from '../db/accounting';
import { bindDevice, listDevices, normalizeMac, unbindDevice } from '../services/deviceBinding';
import { resetViewerClaim, getViewerClaim } from '../services/viewerClaim';
import {
  attachVoucherVerifyUrl,
  computeBatchDigest,
  loadShelfDays,
  parseExplicitExpiry,
  prepareVoucherSecurity,
  verifyVoucherSignature,
} from '../services/voucherSecurity';
import { generateDocumentVerifyCode } from '../utils/documentVerifyCode';
import { PERMISSIONS, requirePermission, scopeUserVoucherCodeCondition, scopeVoucherCondition } from '../middleware/rbac';
import { recordAuditLog } from './adminAuth';
import { withCompanyBranding } from '../utils/companyBranding';
import {
  sendAdminApprovedNotification,
  sendAdminRejectedNotification,
  sendCashHandoverDecisionEmail,
  sendCashHandoverSubmittedEmail,
  sendClientProvisionedEmail,
  sendPasswordResetEmail,
  sendSubscriptionPaymentReceiptEmail,
} from '../services/notificationService';
import {
  getCeoDepletions,
  getCeoLedger,
  getCeoNoticeSettingsView,
  getCeoOverview,
  previewCeoNotice,
  previewSampleCeoNotice,
  queueBulkSaleNoticeInTransaction,
  queueMissingCeoSaleNotice,
  queueSaleNotice,
  queueSaleNoticeInTransaction,
  resendCeoNotice,
  saveCeoNoticeSettings,
  sendCeoTestEmail,
} from '../services/ceoNoticeService';
import { findRuijieProfile, isRuijieCloudConfigured, mintRuijieVoucherForTier } from '../services/ruijieMint';
import { queueRuijieUserGroupProvisioning } from '../services/ruijieUserGroups';
import {
  findRuijieVoucherByCode,
  isRuijieVoucherExpiredOrDepleted,
  resetRuijieVoucherUsage,
  syncRuijieVoucher,
  type RuijieVoucherSyncResult,
} from '../services/ruijieVoucherAdmin';
import { normalizeHolderName, normalizeHolderPhone, toRuijieHolderFields } from '../services/voucherHolder';
import { notifyPendingPaymentCreated } from '../services/pendingPaymentMonitor';
import { rememberVoucherSessionLink } from '../services/voucherBindingService';
import { sendSupportReply } from '../services/supportMail';
import {
  appendSupportSent,
  getSupportMessage,
  isSupportInboxConfigured,
  listSupportContacts,
  listSupportMailboxes,
  listSupportMessages,
  moveSupportMessage,
  saveSupportDraft,
} from '../services/supportInbox';
import { TIER_CATALOG } from './subscription';
import { initiateVoucherSaleIntent, voucherSaleMethodLabel } from './payments';
import { buildSubscriptionInvoicePdf } from '../services/subscriptionInvoicePdf';
import {
  BUSINESS_PROFILES,
  CURRENCIES,
  INVOICE_TEMPLATES,
  POS_THEMES,
} from '../catalog/ecosystem';
import {
  getStaffDailySalesItemized,
  getPlatformDailySalesItemized,
  getStaffDailyRevenue,
  getPlatformDailyRevenue,
  getPlatformYesterdayRevenue,
  getPlatformWeeklyRevenue,
  getPlatformMonthlyRevenue,
  getPlatformMonthlyTarget,
  getStaffSalesMatrix,
  getHourlySalesVelocity,
  getRecentActivity,
} from '../db/sales';
import { RuijieApiError } from '../services/ruijieCloud';
import { syncRuijieVoucherStatuses } from '../services/ruijieVoucherStatusSync';
import { loadRevenueTarget, parseRevenueTarget, saveRevenueTarget } from '../services/revenueTarget';
import ExcelJS from 'exceljs';
import path from 'path';
import fs from 'fs';

export const adminRouter = Router();

adminRouter.use(requireAdminAuth);

const adminGeneralLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 600,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many requests. Try again later.' },
});
adminRouter.use(adminGeneralLimiter);

// When Ruijie Cloud is configured it is the network's single source of access:
// every staff-sold code MUST be minted from Ruijie (never a local placeholder).
// Returns null when Ruijie is not configured so legacy local minting continues.
interface StaffRuijieMint {
  code: string;
  profile: string;
  userGroupId: string;
  expiryTime: number | null;
}
interface StaffRuijieMintOptions {
  holderName?: string | null;
  holderPhone?: string | null;
}

function generateNumericPin(length = 6): string {
  // 6-digit numeric PIN, string-preserving leading zeros.
  const max = 10 ** length;
  const n = crypto.randomInt(0, max);
  return String(n).padStart(length, '0');
}

async function staffRuijieMint(
  packageTier: string,
  comment: string,
  options: StaffRuijieMintOptions = {}
): Promise<StaffRuijieMint | null> {
  if (!isRuijieCloudConfigured()) return null;
  const minted = await mintRuijieVoucherForTier(packageTier, comment, {
    holderName: options.holderName,
    holderPhone: options.holderPhone,
  });
  return {
    code: minted.codeNo,
    profile: minted.profile,
    userGroupId: minted.userGroupId,
    expiryTime: minted.expiryTime ?? null,
  };
}

const RUIJIE_VOUCHER_AUDIT_SQL = `INSERT INTO ruijie_vouchers
  (code_no, tier_name, user_group_id, profile_uuid, ruijie_expiry, payment_id, source, comment)
  VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`;

adminRouter.get('/users', async (req: Request, res: Response) => {
  if (req.adminUser!.role === 'Staff') {
    const { rows } = await pool.query(
      `SELECT u.id, u.full_name, u.phone, u.voucher_code, u.accepted_tos, u.mac_address, u.ip_address, u.created_at, u.session_expires_at
       FROM users u
       WHERE u.voucher_code IN (SELECT code FROM vouchers WHERE sold_by = $1)
       ORDER BY u.created_at DESC LIMIT 500`,
      [req.adminUser!.id]
    );
    res.json(rows);
  } else {
    const { rows } = await pool.query(
      'SELECT id, full_name, phone, voucher_code, accepted_tos, mac_address, ip_address, created_at, session_expires_at FROM users ORDER BY created_at DESC LIMIT 500'
    );
    res.json(rows);
  }
});

adminRouter.get('/access-log', async (req: Request, res: Response) => {
  const params: any[] = [];
  const scope = scopeVoucherCondition(req, params);
  let query = `
    SELECT al.id, al.event, al.mac_address, al.ip_address, al.detail, al.created_at, u.full_name
      FROM access_log al
      LEFT JOIN users u ON u.id = al.user_id
      LEFT JOIN vouchers v ON UPPER(u.voucher_code) = UPPER(v.code)
  `;
  if (scope) query += ` WHERE ${scope}`;
  query += ' ORDER BY al.created_at DESC LIMIT 1000';
  const { rows } = await pool.query(query, params);
  res.json(rows);
});

const ACCESS_LOG_EVENTS = ['login', 'radius_accept', 'radius_reject', 'radius_stop'] as const;

// Paginated event stream for the Access Logs page. Kept separate from the
// legacy /access-log array endpoint so existing consumers and tests are
// untouched. Filters run in SQL so totals cover the whole range, not just the
// current page; `summary` deliberately ignores the event chip so the chip
// counts stay stable while one event type is selected.
adminRouter.get('/access-logs', async (req: Request, res: Response) => {
  const event = typeof req.query.event === 'string' ? req.query.event : 'all';
  const range = typeof req.query.range === 'string' ? req.query.range : '7d';
  const q = typeof req.query.q === 'string' ? req.query.q.trim().slice(0, 120) : '';
  const parsedSize = parseInt(String(req.query.pageSize ?? ''), 10);
  const pageSize = Number.isFinite(parsedSize) ? Math.min(Math.max(parsedSize, 1), 200) : 50;
  const parsedPage = parseInt(String(req.query.page ?? ''), 10);
  const page = Number.isFinite(parsedPage) ? Math.max(parsedPage, 1) : 1;

  const buildFilters = (includeEvent: boolean) => {
    const params: any[] = [];
    const clauses: string[] = [];

    const scope = scopeVoucherCondition(req, params);
    if (scope) clauses.push(scope);

    if (range === 'today') {
      clauses.push(`al.created_at >= date_trunc('day', NOW())`);
    } else if (range === '7d' || range === '30d') {
      params.push(range === '7d' ? 7 : 30);
      clauses.push(`al.created_at >= NOW() - ($${params.length}::int * INTERVAL '1 day')`);
    }

    if (q) {
      params.push(`%${q}%`);
      const i = params.length;
      clauses.push(`(
        u.full_name ILIKE $${i} OR al.mac_address ILIKE $${i} OR
        al.ip_address::text ILIKE $${i} OR al.detail ILIKE $${i} OR
        al.event ILIKE $${i} OR al.request_url ILIKE $${i} OR
        al.request_method ILIKE $${i} OR al.http_status::text ILIKE $${i}
      )`);
    }

    if (includeEvent && event !== 'all') {
      if (event === 'other') {
        clauses.push(`al.event NOT IN (${ACCESS_LOG_EVENTS.map((_, i) => `$${params.length + i + 1}`).join(', ')})`);
        params.push(...ACCESS_LOG_EVENTS);
      } else if ((ACCESS_LOG_EVENTS as readonly string[]).includes(event)) {
        params.push(event);
        clauses.push(`al.event = $${params.length}`);
      }
    }

    return { clauses, params };
  };

  const from = `
    FROM access_log al
    LEFT JOIN users u ON u.id = al.user_id
    LEFT JOIN vouchers v ON UPPER(u.voucher_code) = UPPER(v.code)
  `;
  const whereSql = (clauses: string[]) => clauses.length ? ` WHERE ${clauses.join(' AND ')}` : '';

  const pageFilters = buildFilters(true);
  const summaryFilters = buildFilters(false);
  const pageWhere = whereSql(pageFilters.clauses);
  const summaryWhere = whereSql(summaryFilters.clauses);

  const [countRes, summaryRes] = await Promise.all([
    pool.query(`SELECT count(*)::int AS n ${from} ${pageWhere}`, pageFilters.params),
    pool.query(
      `SELECT COUNT(*)::int AS total,
              COUNT(*) FILTER (WHERE al.event = 'radius_accept')::int AS accepts,
              COUNT(*) FILTER (WHERE al.event = 'radius_reject')::int AS rejects,
              COUNT(*) FILTER (WHERE al.event = 'radius_stop')::int AS stops,
              COUNT(*) FILTER (WHERE al.event = 'login')::int AS sign_ins,
              (COUNT(DISTINCT regexp_replace(upper(al.mac_address), '[^0-9A-F]', '', 'g'))
                FILTER (WHERE al.mac_address IS NOT NULL))::int AS devices
         ${from} ${summaryWhere}`,
      summaryFilters.params
    ),
  ]);
  const total: number = countRes.rows[0]?.n ?? 0;

  const limitIdx = pageFilters.params.length + 1;
  const offsetIdx = pageFilters.params.length + 2;
  const { rows } = await pool.query(
    `SELECT al.id, al.event, al.mac_address, al.ip_address, al.detail,
            al.request_url, al.http_status, al.request_method, al.created_at,
            u.full_name
       ${from} ${pageWhere}
      ORDER BY al.created_at DESC, al.id DESC
      LIMIT $${limitIdx} OFFSET $${offsetIdx}`,
    [...pageFilters.params, pageSize, (page - 1) * pageSize]
  );

  const s = summaryRes.rows[0] ?? {};
  res.json({
    rows,
    total,
    page,
    pageSize,
    summary: {
      total: Number(s.total ?? 0),
      accepts: Number(s.accepts ?? 0),
      rejects: Number(s.rejects ?? 0),
      stops: Number(s.stops ?? 0),
      signIns: Number(s.sign_ins ?? 0),
      devices: Number(s.devices ?? 0),
    },
  });
});



adminRouter.get('/packages', async (_req: Request, res: Response) => {
  const { rows } = await pool.query(
    'SELECT * FROM packages WHERE deleted_at IS NULL ORDER BY price_amount ASC'
  );
  res.json(rows);
});

// Mobile-money rails that must be PAID (Pesepay prompt to the holder phone)
// before the minted PIN is usable. Cash/OneMoney stay record-only: the sale
// is booked immediately and no prompt is pushed.
const RAIL_BY_METHOD: Record<string, 'ecocash' | 'innbucks' | 'omari'> = {
  ecocash: 'ecocash',
  innbucks: 'innbucks',
  omari: 'omari',
};
function railForMethod(method: string | undefined): 'ecocash' | 'innbucks' | 'omari' | null {
  if (!method) return null;
  return RAIL_BY_METHOD[method.trim().toLowerCase()] ?? null;
}
const SALE_PHONE_RE = /^\+?\d{9,15}$/;

adminRouter.post('/vouchers', async (req: Request, res: Response) => {
  const { code, maxUses = 1, expiresAt, priceAmount, packageTier, paymentMethod, paymentReference, holderName, holderPhone, pendingPayment, paymentNote } = req.body as {
    code: string; maxUses?: number; expiresAt?: string; priceAmount?: number | null; packageTier?: string;
    paymentMethod?: string; paymentReference?: string; holderName?: string; holderPhone?: string;
    pendingPayment?: boolean; paymentNote?: string;
  };

  const saleMethod = paymentMethod && paymentMethod.trim() ? paymentMethod.trim() : 'Cash';
  const saleReference = paymentReference && paymentReference.trim() ? paymentReference.trim() : null;
  const holderNameValue = normalizeHolderName(holderName) ? normalizeHolderName(holderName)!.slice(0, 120) : null;
  const holderPhoneValue = holderPhone && holderPhone.trim() ? holderPhone.trim().slice(0, 32) : null;
  const pendingPaymentValue = pendingPayment === true;
  const paymentNoteValue = typeof paymentNote === 'string' && paymentNote.trim() ? paymentNote.trim().slice(0, 240) : null;

  // Mobile-money rails are payment-first: the voucher is minted DISABLED and
  // only enabled + sold when the Pesepay prompt to the holder phone confirms.
  const rail = railForMethod(saleMethod);
  if (pendingPaymentValue && rail) {
    res.status(422).json({ error: 'Pending payment is not supported for mobile-money/check-out payments. Use Cash/manual collection for pay-later sales.' });
    return;
  }
  if (rail) {
    if (!holderNameValue) { res.status(422).json({ error: 'Holder name is required for mobile-money sales.' }); return; }
    if (!holderPhoneValue || !SALE_PHONE_RE.test(holderPhoneValue.replace(/[\s-]/g, ''))) {
      res.status(422).json({ error: 'A valid payer phone number is required for mobile-money sales.' }); return;
    }
    if (!priceAmount || !(Number(priceAmount) > 0)) {
      res.status(422).json({ error: 'A sale price is required for mobile-money sales.' }); return;
    }
    if (pendingPaymentValue) {
      res.status(422).json({ error: 'Pending payment is not used for mobile-money rails. Mobile-money sales are confirmed automatically by the payment prompt.' });
      return;
    }
  }
  if (pendingPaymentValue && (!priceAmount || !(Number(priceAmount) > 0))) {
    res.status(422).json({ error: 'A sale price is required when issuing a voucher as pending payment.' });
    return;
  }

  let durationMin = 60;
  let dataLimitGb: number | null = null;
  let isUncapped = true;
  let bandwidthUp = 2;
  let bandwidthDown = 5;
  let maxDevices: number | null = null;
  let resolvedPackageTier: string | null = null;

  if (!code && !isRuijieCloudConfigured()) { res.status(422).json({ error: 'code is required' }); return; }

  // Voucher security: never issue a voucher that is already expired. An
  // explicit expiresAt overrides the default shelf window; an absent one
  // gets the shelf deadline (redeem-by) stamped below instead of NULL.
  const explicitExpiry = parseExplicitExpiry(expiresAt);
  if (!explicitExpiry.ok) { res.status(422).json({ error: explicitExpiry.error }); return; }

  // Staff and Manager must be clocked in to sell vouchers
  if (req.adminUser!.role !== 'CEO') {
    const clockedIn = await requireClockedIn(req.adminUser!.id);
    if (!clockedIn) {
      res.status(403).json({ error: 'You must clock in before selling vouchers.' });
      return;
    }
  }

  const approvalTiers = ['PreMax', 'PreUltra', 'PreExecutive'];
  if (packageTier && req.adminUser!.role === 'Staff' && approvalTiers.includes(packageTier)) {
    res.status(403).json({
      error: 'Staff cannot sell Restricted packages. Submit an approval request for management authorization.',
      requiresApproval: true
    });
    return;
  }

  if (packageTier) {
    const { rows: pkgs } = await pool.query(
      `SELECT tier_name, display_name, duration_min, data_limit_gb, is_uncapped, bandwidth_mbps_up, bandwidth_mbps_down, max_devices
       FROM packages WHERE tier_name = $1 AND deleted_at IS NULL`,
      [packageTier]
    );
    if (pkgs.length === 0) { res.status(422).json({ error: 'Package not found' }); return; }
    const pkg = pkgs[0];
    durationMin = pkg.duration_min;
    dataLimitGb = pkg.data_limit_gb;
    isUncapped = pkg.is_uncapped;
    bandwidthUp = pkg.bandwidth_mbps_up;
    bandwidthDown = pkg.bandwidth_mbps_down;
    maxDevices = pkg.max_devices;
    resolvedPackageTier = pkg.tier_name;
  }

  const soldBy = req.adminUser!.role === 'Staff' ? req.adminUser!.id : (priceAmount ? req.adminUser!.id : null);

  // Ruijie Cloud: the code shown to the customer comes from the mint, never the
  // staff-typed value. A sale without a resolvable package cannot be minted.
  let ruijieMint: StaffRuijieMint | null = null;
  if (isRuijieCloudConfigured()) {
    if (!resolvedPackageTier) {
      throw new RuijieApiError('missing_tier', 'Ruijie Cloud requires a package tier to mint a voucher');
    }
    ruijieMint = await staffRuijieMint(resolvedPackageTier, `Staff sale by ${req.adminUser!.fullName}`, {
      holderName: holderNameValue,
      holderPhone: holderPhoneValue,
    });
  }
  // Canonical stored PIN is lowercase. Authentication is case-insensitive
  // (gateway + portal compare UPPER(code)), and every output path renders the
  // stored code, so one case at the source keeps preview/JPEG/PDF/print/share,
  // admin lists and copy-PIN all presenting the same lowercase PIN.
  const voucherCode = ruijieMint
    ? ruijieMint.code
    : (code ? String(code).trim().toLowerCase() : generateNumericPin());

  const security = prepareVoucherSecurity({
    code: voucherCode,
    packageTier: resolvedPackageTier,
    shelfDays: await loadShelfDays(),
    explicitExpiresAt: explicitExpiry.expiresAt,
  });

  const { rows } = await pool.query(
    `INSERT INTO vouchers (code, duration_min, max_uses, expires_at, data_limit_gb, is_uncapped, bandwidth_mbps_up, bandwidth_mbps_down, sold_by, price_amount, package_tier, max_devices, holder_name, holder_phone, ruijie_sync_status, ruijie_voucher_id, serial_no, signature, shelf_expires_at, batch_count, batch_digest, is_disabled)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, 1, $20, $21) RETURNING *`,
    [voucherCode, durationMin, maxUses, security.expires_at, dataLimitGb, isUncapped, bandwidthUp, bandwidthDown, soldBy, priceAmount ?? null, resolvedPackageTier, maxDevices,
     holderNameValue, holderPhoneValue, ruijieMint ? 'synced' : null, ruijieMint ? ruijieMint.code : null,
     security.serial_no, security.signature, security.shelf_expires_at,
     computeBatchDigest([{ code: voucherCode, serialNo: security.serial_no }]), !!rail]
  );

  if (ruijieMint) {
    await pool.query(RUIJIE_VOUCHER_AUDIT_SQL, [
      ruijieMint.code, resolvedPackageTier, ruijieMint.userGroupId, ruijieMint.profile,
      ruijieMint.expiryTime ?? null, null, 'staff', null,
    ]);
  }

  // Log sale if price was set (rail sales are booked by the payment
  // fulfilment on confirmation -- never before the client has paid)
  let pendingSaleId: string | null = null;
  if (!rail && priceAmount && soldBy && rows.length > 0) {
    if (pendingPaymentValue) {
      const sale = await pool.query(
        `INSERT INTO sales (voucher_id, voucher_code, sold_by, sold_by_name, amount, currency, payment_method, payment_reference, payment_status, payment_note)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'pending_payment', $9)
         RETURNING id`,
        [rows[0].id, rows[0].code, soldBy, req.adminUser!.fullName, priceAmount, 'USD', saleMethod, saleReference, paymentNoteValue]
      );
      pendingSaleId = sale?.rows?.[0]?.id ? String(sale.rows[0].id) : null;
      if (pendingSaleId) {
        void notifyPendingPaymentCreated({ saleIds: [pendingSaleId] }).catch((err) => {
          console.error('[pending-payment] single create notice failed', err);
        });
      }
    } else {
      const sale = await pool.query(
        `INSERT INTO sales (voucher_id, voucher_code, sold_by, sold_by_name, amount, currency, payment_method, payment_reference, payment_status)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'paid')
         RETURNING id`,
        [rows[0].id, rows[0].code, soldBy, req.adminUser!.fullName, priceAmount, 'USD', saleMethod, saleReference]
      );
      if (sale?.rows?.[0]?.id) {
        await queueSaleNotice(String(sale.rows[0].id));
      }
    }
  }

  if (rail) {
    const intent = await initiateVoucherSaleIntent({
      adminUser: req.adminUser!,
      amount: Number(priceAmount),
      rail,
      purpose: 'voucher_sale',
      targetVoucherId: rows[0].id,
      clientName: holderNameValue!,
      clientPhone: holderPhoneValue!,
      reasonForPayment: `Voucher ${rows[0].code} — ${resolvedPackageTier || 'Custom'}`,
      packageTier: resolvedPackageTier,
      metadata: { packageTier: resolvedPackageTier },
    });
    if (!intent.ok) {
      // No prompt went out — tombstone the just-minted voucher so staff
      // resubmit cleanly instead of leaving a disabled orphan in lists.
      await pool.query(`UPDATE vouchers SET deleted_at = NOW(), is_disabled = TRUE WHERE id = $1`, [rows[0].id]);
      res.status(502).json({ error: intent.error, voucher_id: rows[0].id });
      return;
    }
    res.status(201).json({
      ...attachVoucherVerifyUrl({ ...rows[0], package_tier: resolvedPackageTier }),
      payment_pending: true,
      payment_method: voucherSaleMethodLabel(rail),
      intentId: intent.intentId,
      statusToken: intent.statusToken,
      redirectUrl: intent.redirectUrl ?? null,
      referenceNumber: intent.reference,
    });
    return;
  }

  res.status(201).json({
    ...attachVoucherVerifyUrl({ ...rows[0], package_tier: resolvedPackageTier }),
    ...(pendingSaleId ? {
      payment_pending_collection: true,
      payment_status: 'pending_payment',
      pending_sale_id: pendingSaleId,
    } : {}),
  });
});

// ── Voucher list: server-side search / filter / sort / pagination ──
//
// Status is NOT selected from a stored column. It comes from the voucher_status
// view, which derives it from used_count / expires_at / is_disabled at read time,
// so the table can never claim a voucher is Active while RADIUS is rejecting it.
//
// The subscriber/usage columns are LATERAL lookups rather than plain joins: a
// voucher can have many users, many bound devices and many past sessions, and
// joining them together directly would multiply the row count and make the
// traffic SUM wrong.
const VOUCHER_SORT_COLUMNS: Record<string, string> = {
  created_at: 'v.created_at',
  renewed_at: 'COALESCE(ren.last_renewed_at, v.created_at)',
  code: 'v.code',
  price: 'v.price_amount',
  activated_at: 'v.activated_at',
  expires_at: 'v.expires_at',
  duration: 'v.duration_min',
  used: 'v.used_count',
  status: 'vs.status',
};
const VOUCHER_STATUS_VALUES = ['Unused', 'Active', 'Expired', 'Disabled', 'Voided'];

adminRouter.get('/vouchers', async (req: Request, res: Response) => {
  const params: any[] = [];
  const where: string[] = ['v.deleted_at IS NULL'];

  // Staff only ever see the codes they sold themselves.
  if (req.adminUser!.role === 'Staff') {
    params.push(req.adminUser!.id);
    where.push(`v.sold_by = $${params.length}`);
  }

  const search = typeof req.query.search === 'string' ? req.query.search.trim() : '';
  if (search) {
    params.push(`%${search.toLowerCase()}%`);
    where.push(`lower(v.code) LIKE $${params.length}`);
  }

  const status = typeof req.query.status === 'string' ? req.query.status : '';
  // 'Archived' is not a voucher_status value: it flips the working set to
  // soft-deleted rows so archived vouchers stay traceable/searchable by code
  // instead of vanishing from every list.
  if (status === 'Archived') {
    where[0] = 'v.deleted_at IS NOT NULL';
  } else if (status === 'Online') {
    // Presence is derived, not a voucher_status value: exactly the CASE the
    // list SELECT uses for device_count (fresh Ruijie client count for synced
    // vouchers, active local bindings otherwise), so the Online filter can
    // never disagree with the "In use" badge on the rows it returns. The
    // subquery form keeps it valid in the count query too, which deliberately
    // excludes the LATERAL joins.
    where.push(`(CASE WHEN v.ruijie_sync_status = 'synced'
                       THEN COALESCE(v.ruijie_active_clients, 0)
                       ELSE (SELECT COUNT(*) FROM voucher_devices vd
                              WHERE vd.voucher_id = v.id AND vd.is_active)
                  END > 0)`);
  } else if (VOUCHER_STATUS_VALUES.includes(status)) {
    params.push(status);
    where.push(`vs.status = $${params.length}`);
  }

  const tier = typeof req.query.tier === 'string' ? req.query.tier : '';
  if (tier) {
    params.push(tier);
    where.push(`v.package_tier = $${params.length}`);
  }

  const sortKey = typeof req.query.sort === 'string' && VOUCHER_SORT_COLUMNS[req.query.sort]
    ? req.query.sort
    : 'renewed_at';
  const sortDir = req.query.dir === 'asc' ? 'ASC' : 'DESC';

  const parsedSize = parseInt(String(req.query.pageSize ?? ''), 10);
  const pageSize = Number.isFinite(parsedSize) ? Math.min(Math.max(parsedSize, 1), 200) : 25;
  const parsedPage = parseInt(String(req.query.page ?? ''), 10);
  const page = Number.isFinite(parsedPage) ? Math.max(parsedPage, 1) : 1;

  const whereSql = where.join(' AND ');
  // Deliberately excludes the LATERAL joins: counting must not depend on them.
  const countFrom = `FROM vouchers v LEFT JOIN voucher_status vs ON vs.id = v.id WHERE ${whereSql}`;
  // Snapshot the params: `params` is reused and mutated with LIMIT/OFFSET below,
  // so handing the same array to both queries would let the count observe them.
  const countRes = await pool.query(`SELECT count(*)::int AS n ${countFrom}`, [...params]);
  const total: number = countRes.rows[0]?.n ?? 0;

  const dataFrom = `
    FROM vouchers v
    LEFT JOIN voucher_status vs ON vs.id = v.id
    -- Redemption source of truth: every activation writes a row here with the
    -- person's name, the device MAC and the login time, so any redeemed code
    -- (cloud or local) can be accounted for even when no users account exists.
    LEFT JOIN LATERAL (
      SELECT vr.full_name AS redemption_name,
             vr.mac_address AS redemption_mac,
             vr.ip_address AS redemption_ip,
             vr.created_at AS redemption_at
      FROM voucher_redemptions vr
      WHERE vr.voucher_id = v.id
      ORDER BY vr.created_at DESC
      LIMIT 1
    ) sub ON TRUE
    LEFT JOIN LATERAL (
      SELECT u.first_name, u.last_name, u.alias, u.phone, u.mac_address
      FROM users u
      WHERE u.voucher_code = v.code
      ORDER BY u.created_at DESC
      LIMIT 1
    ) usr ON TRUE
    LEFT JOIN LATERAL (
      SELECT count(*) FILTER (WHERE vd.is_active)::int AS device_count,
             array_agg(vd.mac_address ORDER BY vd.bound_at) FILTER (WHERE vd.is_active) AS bound_macs,
             COALESCE(
               json_agg(json_build_object(
                 'mac_address', vd.mac_address,
                 'label', vd.label,
                 'is_active', vd.is_active,
                 'is_primary', vd.is_primary,
                 'bound_at', vd.bound_at,
                 'last_seen_at', vd.last_seen_at,
                 'unbound_at', vd.unbound_at,
                 'unbound_by', vd.unbound_by,
                 'unbound_reason', vd.unbound_reason
               ) ORDER BY vd.bound_at) FILTER (WHERE vd.is_active),
               '[]'::json
             ) AS devices
      FROM voucher_devices vd
      WHERE vd.voucher_id = v.id
    ) dev ON TRUE
    LEFT JOIN LATERAL (
      SELECT COALESCE(
               json_agg(json_build_object(
                 'full_name', vr.full_name,
                 'mac_address', vr.mac_address,
                 'ip_address', vr.ip_address,
                 'redeemed_at', vr.created_at
               ) ORDER BY vr.created_at),
               '[]'::json
             ) AS redemptions
      FROM voucher_redemptions vr
      WHERE vr.voucher_id = v.id
    ) red ON TRUE
    LEFT JOIN LATERAL (
      SELECT COALESCE(SUM(w.data_used_bytes), 0)::bigint AS used_bytes
      FROM wispr_profiles w
      JOIN users u2 ON u2.id = w.user_id
      WHERE u2.voucher_code = v.code
    ) traffic ON TRUE
    LEFT JOIN LATERAL (
      SELECT COUNT(*)::int AS renewal_count,
             MAX(s.sold_at) AS last_renewed_at,
             MAX(s.amount)::float AS last_renewal_amount
      FROM sales s
      WHERE s.voucher_id = v.id AND s.sale_type = 'renewal' AND s.voided_at IS NULL
    ) ren ON TRUE
    LEFT JOIN LATERAL (
      SELECT s.id AS sale_id, s.payment_status, s.amount AS sale_amount, s.currency AS sale_currency,
             s.paid_at, s.payment_method AS sale_payment_method, s.payment_reference AS sale_payment_reference,
             s.payment_note, s.sold_at AS sale_sold_at, s.sold_by_name AS sale_sold_by_name
      FROM sales s
      WHERE s.voucher_id = v.id AND s.voided_at IS NULL
      ORDER BY s.sold_at DESC
      LIMIT 1
    ) sale ON TRUE
    WHERE ${whereSql}`;

  const limitIdx = params.length + 1;
  const offsetIdx = params.length + 2;
  params.push(pageSize, (page - 1) * pageSize);

  const { rows } = await pool.query(
    `SELECT v.*,
            vs.status,
            sub.redemption_name, sub.redemption_mac, sub.redemption_ip, sub.redemption_at,
            usr.first_name, usr.last_name, usr.alias, usr.phone, usr.mac_address,
            -- Activation time for the CURRENT cycle. After a renewal, the
            -- first redemption at/after the last renewal sale is this cycle's
            -- activation (exact moment the customer came back online); the
            -- stored activated_at column — stamped at renewal — covers the
            -- renewed-but-not-yet-redeemed window; the first-ever redemption
            -- remains the fallback for never-renewed codes. Deriving it here
            -- means codes redeemed from now on get an activation time WITHOUT
            -- adding a write to auth.ts, which AGENTS.md marks as protected.
            COALESCE(
              (SELECT MIN(vr.created_at) FROM voucher_redemptions vr
                WHERE vr.voucher_id = v.id
                  AND vr.created_at >= COALESCE(ren.last_renewed_at, '-infinity'::timestamptz)),
              v.activated_at,
              (SELECT MIN(vr.created_at) FROM voucher_redemptions vr WHERE vr.voucher_id = v.id)
            ) AS first_redeemed_at,
            -- "In use" prefers the fresh Ruijie roster count; the local binding
            -- table is only a fallback for codes that have never been synced.
            CASE WHEN v.ruijie_sync_status = 'synced'
                 THEN COALESCE(v.ruijie_active_clients, 0)
                 ELSE COALESCE(dev.device_count, 0) END AS device_count,
            COALESCE(
              NULLIF(v.ruijie_max_clients, 0),
              NULLIF(v.max_devices, 0),
              (SELECT p.max_devices FROM packages p
                WHERE p.tier_name = v.package_tier AND p.deleted_at IS NULL
                LIMIT 1)
            ) AS effective_max_devices,
            dev.bound_macs,
            dev.devices,
            red.redemptions,
            COALESCE(traffic.used_bytes, 0) AS traffic_used_bytes,
            CASE WHEN v.is_uncapped OR v.data_limit_gb IS NULL THEN NULL
                 ELSE (v.data_limit_gb * 1073741824)::bigint END AS traffic_total_bytes,
            COALESCE(ren.renewal_count, 0) AS renewal_count,
            ren.last_renewed_at,
            ren.last_renewal_amount,
            sale.sale_id,
            sale.payment_status,
            sale.sale_amount,
            sale.sale_currency,
            sale.paid_at,
            sale.sale_payment_method,
            sale.sale_payment_reference,
            sale.payment_note,
            sale.sale_sold_at,
            sale.sale_sold_by_name
     ${dataFrom}
     ORDER BY ${VOUCHER_SORT_COLUMNS[sortKey]} ${sortDir} NULLS LAST, v.id ASC
     LIMIT $${limitIdx} OFFSET $${offsetIdx}`,
    params
  );

  res.json({ vouchers: rows.map((r: any) => attachVoucherVerifyUrl(r)), total, page, pageSize });
});

// Pull the latest Ruijie lifecycle counters for every local voucher matched by
// code. Additive: only used_count / activated_at / last_seen_at / expires_at
// and the Ruijie sync markers are written; payment and pool metadata are not.
adminRouter.post(
  '/vouchers/sync-status',
  requirePermission(PERMISSIONS.COMPANY_ADMIN),
  async (_req: Request, res: Response) => {
    const result = await syncRuijieVoucherStatuses({ force: true });
    res.json(result);
  }
);

/**
 * Load a voucher for mutation, enforcing the Staff scope so a staff account can
 * never reach another seller's voucher by guessing its id.
 */
async function loadScopedVoucher(
  adminUserId: string,
  role: string,
  voucherId: string
): Promise<any | null> {
  const params: any[] = [voucherId];
  let sql = `SELECT id, code, package_tier, expires_at, is_disabled, deleted_at, used_count, max_uses,
                    price_amount, duration_min, data_limit_gb, is_uncapped,
                    bandwidth_mbps_up, bandwidth_mbps_down, max_devices, activated_at, voided_at,
                    serial_no, signature, shelf_expires_at, batch_id, batch_index, batch_count, batch_digest,
                    holder_name, holder_phone
             FROM vouchers v WHERE v.id = $1 AND v.deleted_at IS NULL`;
  if (role === 'Staff') {
    params.push(adminUserId);
    sql += ` AND v.sold_by = $2`;
  }
  const { rows } = await pool.query(sql, params);
  return rows[0] ?? null;
}

adminRouter.post('/vouchers/:id/disable', requirePermission(PERMISSIONS.COMPANY_ADMIN), async (req: Request, res: Response) => {
  const voucher = await loadScopedVoucher(req.adminUser!.id, req.adminUser!.role, req.params.id);
  if (!voucher) { res.status(404).json({ error: 'Voucher not found' }); return; }
  if (voucher.voided_at) { res.status(409).json({ error: 'Voucher is voided — unvoid it before enabling/disabling.' }); return; }

  // Default to disabling; an explicit `disabled: false` re-enables.
  const disabled = req.body?.disabled !== false;
  let ruijieSync: RuijieVoucherSyncResult = {
    synced: false,
    skipped: true,
    reason: 'not_attempted',
    updated: false,
    reset: false,
    disabled: false,
  };
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const { rows } = await client.query(
      `UPDATE vouchers SET is_disabled = $1 WHERE id = $2 RETURNING id, code, is_disabled`,
      [disabled, voucher.id]
    );

    const remote = await findRuijieVoucherByCode(voucher.code);
    if (remote) {
      try {
        ruijieSync = await syncRuijieVoucher(remote, { disabled });
      } catch (err: any) {
        await client.query('ROLLBACK').catch(() => undefined);
        res.status(502).json({
          error: `Voucher ${disabled ? 'disable' : 'enable'} not saved: Ruijie Cloud rejected the change — ${err?.message || 'unknown Ruijie error'}`,
        });
        return;
      }
    } else {
      ruijieSync = {
        synced: false,
        skipped: true,
        reason: 'not_found_in_ruijie',
        updated: false,
        reset: false,
        disabled: false,
      };
    }

    await client.query('COMMIT');
    await recordAuditLog(
      req.adminUser!.id,
      req.adminUser!.fullName,
      disabled ? 'voucher_disable' : 'voucher_enable',
      'voucher',
      voucher.id,
      `${disabled ? 'Disabled' : 'Enabled'} voucher ${voucher.code}` +
        ` · Ruijie ${ruijieSync.disabled ? 'toggled' : `not toggled (${ruijieSync.reason || 'already in sync'})`}`
    );
    res.json({ ...rows[0], ruijie_sync: ruijieSync });
  } catch (err) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw err;
  } finally {
    client.release();
  }
});

// ── Holder edit: customer name/phone ONLY ──
// Strict allowlist — any other field in the body is rejected outright, so this
// route can never alter PIN, price, expiry or any session-state column.
// Scoped via loadScopedVoucher (Staff may fix holders on their own sales).
adminRouter.patch('/vouchers/:id', async (req: Request, res: Response) => {
  const raw = (req.body ?? {}) as Record<string, unknown>;
  const allowed = ['holderName', 'holderPhone'];
  const extra = Object.keys(raw).filter((k) => !allowed.includes(k));
  if (extra.length > 0) {
    res.status(422).json({ error: `Field(s) not editable here: ${extra.join(', ')}. Only holderName/holderPhone.` });
    return;
  }
  if (!('holderName' in raw) && !('holderPhone' in raw)) {
    res.status(422).json({ error: 'Nothing to update. Provide holderName and/or holderPhone.' });
    return;
  }

  const voucher = await loadScopedVoucher(req.adminUser!.id, req.adminUser!.role, req.params.id);
  if (!voucher) { res.status(404).json({ error: 'Voucher not found' }); return; }

  const holderName = raw.holderName == null || String(raw.holderName).trim() === '' ? null : String(raw.holderName).trim().slice(0, 120);
  const holderPhone = raw.holderPhone == null || String(raw.holderPhone).trim() === '' ? null : String(raw.holderPhone).trim().slice(0, 32);

  const { rows } = await pool.query(
    `UPDATE vouchers SET holder_name = $2, holder_phone = $3
      WHERE id = $1 AND deleted_at IS NULL
      RETURNING id, code, holder_name, holder_phone`,
    [voucher.id, holderName, holderPhone]
  );
  if (!rows[0]) { res.status(404).json({ error: 'Voucher not found' }); return; }

  await recordAuditLog(
    req.adminUser!.id,
    req.adminUser!.fullName,
    'voucher_holder_update',
    'voucher',
    voucher.id,
    `Holder for ${voucher.code}: name="${holderName ?? ''}" phone="${holderPhone ?? ''}"`
  );

  // Best-effort: keep Ruijie Cloud holder metadata in sync with admin edits.
  try {
    const remote = await findRuijieVoucherByCode(voucher.code);
    if (remote) {
      await syncRuijieVoucher(remote, toRuijieHolderFields({ holderName, holderPhone }));
    }
  } catch (err) {
    console.warn(`[admin] holder sync to Ruijie failed for ${voucher.code}: ${err instanceof Error ? err.message : String(err)}`);
  }
  res.json(rows[0]);
});

// ── Support desk: inbox preview + branded reply ──
// Reads the support mailbox over IMAP and sends replies through the same
// branded admin shell as the automatic acknowledgement. Both are gated on
// COMPANY_ADMIN and degrade to `configured: false` when SUPPORT_IMAP_* is absent.
adminRouter.get('/support/mailboxes', requirePermission(PERMISSIONS.COMPANY_ADMIN), async (_req: Request, res: Response) => {
  if (!isSupportInboxConfigured()) {
    res.json({ configured: false, mailboxes: [] });
    return;
  }
  const mailboxes = await listSupportMailboxes();
  res.json({ configured: true, mailboxes });
});

adminRouter.get('/support/messages', requirePermission(PERMISSIONS.COMPANY_ADMIN), async (req: Request, res: Response) => {
  if (!isSupportInboxConfigured()) {
    res.json({ configured: false, messages: [] });
    return;
  }
  const mailbox = typeof req.query.mailbox === 'string' && req.query.mailbox.trim() ? req.query.mailbox.trim() : 'INBOX';
  const messages = await listSupportMessages(40, mailbox);
  res.json({ configured: true, mailbox, messages });
});

adminRouter.get('/support/messages/:uid', requirePermission(PERMISSIONS.COMPANY_ADMIN), async (req: Request, res: Response) => {
  if (!isSupportInboxConfigured()) {
    res.status(503).json({ error: 'The support inbox is not connected yet.' });
    return;
  }
  const mailbox = typeof req.query.mailbox === 'string' && req.query.mailbox.trim() ? req.query.mailbox.trim() : 'INBOX';
  const message = await getSupportMessage(Number(req.params.uid), mailbox);
  if (!message) { res.status(404).json({ error: 'Message not found' }); return; }
  res.json(message);
});

adminRouter.post('/support/messages/:uid/move', requirePermission(PERMISSIONS.COMPANY_ADMIN), async (req: Request, res: Response) => {
  if (!isSupportInboxConfigured()) { res.status(503).json({ error: 'The support inbox is not connected yet.' }); return; }
  const { from, to } = (req.body ?? {}) as { from?: string; to?: string };
  if (!from || !to) { res.status(422).json({ error: 'from and to mailboxes are required' }); return; }
  const moved = await moveSupportMessage(Number(req.params.uid), String(from), String(to));
  if (!moved) { res.status(404).json({ error: 'Message not found' }); return; }
  res.json({ message: 'Message moved' });
});

adminRouter.post('/support/drafts', requirePermission(PERMISSIONS.COMPANY_ADMIN), async (req: Request, res: Response) => {
  if (!isSupportInboxConfigured()) { res.status(503).json({ error: 'The support inbox is not connected yet.' }); return; }
  const { to, subject, body, inReplyTo } = (req.body ?? {}) as {
    to?: string; subject?: string; body?: string; inReplyTo?: string;
  };
  const toAddr = String(to ?? '').trim().slice(0, 254);
  const bodyText = String(body ?? '').trim().slice(0, 20000);
  if (!toAddr || !bodyText) { res.status(422).json({ error: 'Recipient and message are required to save a draft' }); return; }
  await saveSupportDraft({
    to: toAddr,
    subject: String(subject ?? '').trim().slice(0, 200) || 'Reply from Preyone Support',
    body: bodyText,
    inReplyTo: inReplyTo ? String(inReplyTo).slice(0, 998) : null,
  });
  res.status(201).json({ message: 'Draft saved to the mailbox' });
});

adminRouter.get('/support/contacts', requirePermission(PERMISSIONS.COMPANY_ADMIN), async (_req: Request, res: Response) => {
  if (!isSupportInboxConfigured()) { res.json({ configured: false, contacts: [] }); return; }
  const contacts = await listSupportContacts(200);
  res.json({ configured: true, contacts });
});

// ── Support console settings (persisted in the DB, shared by all workers) ──
adminRouter.get('/support/settings', requirePermission(PERMISSIONS.COMPANY_ADMIN), async (_req: Request, res: Response) => {
  const { rows } = await pool.query(
    `SELECT signature, signature_enabled, notify_enabled, updated_at
       FROM support_mail_settings WHERE id = 1`
  );
  res.json(rows[0] ?? { signature: '', signature_enabled: true, notify_enabled: false, updated_at: null });
});

adminRouter.put('/support/settings', requirePermission(PERMISSIONS.COMPANY_ADMIN), async (req: Request, res: Response) => {
  const { signature, signatureEnabled, notifyEnabled } = (req.body ?? {}) as {
    signature?: string; signatureEnabled?: boolean; notifyEnabled?: boolean;
  };
  if (signature !== undefined && typeof signature !== 'string') {
    res.status(422).json({ error: 'signature must be a string' }); return;
  }
  const { rows } = await pool.query(
    `UPDATE support_mail_settings
        SET signature = COALESCE($1, signature),
            signature_enabled = COALESCE($2, signature_enabled),
            notify_enabled = COALESCE($3, notify_enabled),
            updated_by = $4,
            updated_at = NOW()
      WHERE id = 1
      RETURNING signature, signature_enabled, notify_enabled, updated_at`,
    [
      signature !== undefined ? signature.slice(0, 2000) : null,
      signatureEnabled !== undefined ? !!signatureEnabled : null,
      notifyEnabled !== undefined ? !!notifyEnabled : null,
      req.adminUser!.id,
    ]
  );
  res.json(rows[0]);
});

// Relay delivery events (sent / delivered / bounced...) for desktop notifications.
adminRouter.get('/support/events', requirePermission(PERMISSIONS.COMPANY_ADMIN), async (req: Request, res: Response) => {
  const since = typeof req.query.since === 'string' && req.query.since.trim() ? req.query.since.trim() : null;
  const { rows } = await pool.query(
    `SELECT id, event, email, message_id, subject, reason, created_at
       FROM support_mail_events
      WHERE ($1::timestamptz IS NULL OR created_at > $1::timestamptz)
      ORDER BY created_at DESC LIMIT 50`,
    [since]
  );
  res.json(rows);
});

adminRouter.post('/support/send', requirePermission(PERMISSIONS.COMPANY_ADMIN), async (req: Request, res: Response) => {
  const { to, subject, body, bodyHtml, inReplyTo, clientName } = (req.body ?? {}) as {
    to?: string; subject?: string; body?: string; bodyHtml?: string; inReplyTo?: string; clientName?: string;
  };
  const toAddr = String(to ?? '').trim().slice(0, 254);
  if (!/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(toAddr)) {
    res.status(422).json({ error: 'A valid recipient email is required' }); return;
  }
  const bodyText = String(body ?? '').trim().slice(0, 20000);
  const bodyHtmlText = bodyHtml ? String(bodyHtml).slice(0, 100000) : undefined;
  if (!bodyText && !bodyHtmlText) { res.status(422).json({ error: 'Message body is required' }); return; }
  const subjectText = String(subject ?? '').trim().slice(0, 200) || 'Reply from Preyone Support';

  const sent = await sendSupportReply({
    to: toAddr,
    subject: subjectText,
    body: bodyText,
    bodyHtml: bodyHtmlText,
    inReplyTo: inReplyTo ? String(inReplyTo).slice(0, 998) : null,
    clientName: clientName ? String(clientName).slice(0, 120) : null,
  });
  if (!sent) { res.status(502).json({ error: 'The mail relay did not accept the message' }); return; }

  // SMTP does not put the message in the mailbox's Sent folder - file it here
  // so the console and the mailbox agree on what was sent. Best-effort: the
  // mail already left, so a filing failure must not report the send as failed.
  let filedInSent = false;
  try {
    filedInSent = await appendSupportSent({
      to: toAddr,
      subject: subjectText,
      body: bodyText,
      inReplyTo: inReplyTo ? String(inReplyTo).slice(0, 998) : null,
    });
  } catch (err) {
    console.warn(`[admin] support reply sent but not filed in Sent: ${err instanceof Error ? err.message : String(err)}`);
  }

  await recordAuditLog(
    req.adminUser!.id,
    req.adminUser!.fullName,
    'support_reply_send',
    'email',
    toAddr,
    `Support reply to ${toAddr}: ${subjectText}`
  );
  res.status(201).json({ message: `Reply sent to ${toAddr}`, filedInSent });
});

adminRouter.post('/vouchers/:id/extend', requirePermission(PERMISSIONS.COMPANY_ADMIN), async (req: Request, res: Response) => {
  const voucher = await loadScopedVoucher(req.adminUser!.id, req.adminUser!.role, req.params.id);
  if (!voucher) { res.status(404).json({ error: 'Voucher not found' }); return; }
  if (voucher.voided_at) { res.status(409).json({ error: 'Voucher is voided — unvoid it before extending.' }); return; }

  const minutes = parseInt(String(req.body?.minutes ?? ''), 10);
  if (!Number.isFinite(minutes) || minutes <= 0) {
    res.status(422).json({ error: 'minutes must be a positive integer' }); return;
  }
  // Cap a single call so a fat-fingered value cannot mint a decade of free access.
  if (minutes > 60 * 24 * 365) {
    res.status(422).json({ error: 'minutes cannot exceed 525600 (1 year)' }); return;
  }

  const extendSessions = req.body?.extendSessions === true;
  let ruijieSync: RuijieVoucherSyncResult = {
    synced: false,
    skipped: true,
    reason: 'not_attempted',
    updated: false,
    reset: false,
    disabled: false,
  };
  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    // expires_at is the CODE's shelf life and is often NULL ("never expires").
    // COALESCE anchors that extension to now instead of failing on the NULL.
    const { rows } = await client.query(
      `UPDATE vouchers
       SET expires_at = COALESCE(expires_at, NOW()) + ($1::text || ' minutes')::interval
       WHERE id = $2
       RETURNING id, code, expires_at`,
      [minutes, voucher.id]
    );

    let sessionsTouched = 0;
    if (extendSessions) {
      // Push live subscriber sessions out by the same amount. Separate from the
      // shelf life because they are different clocks — see the activated_at
      // comment in src/db/migrate.ts for why these three are not merged.
      const sres = await client.query(
        `UPDATE users
         SET session_expires_at = COALESCE(session_expires_at, NOW()) + ($1::text || ' minutes')::interval
         WHERE voucher_code = $2 AND session_expires_at IS NOT NULL
         RETURNING id`,
        [minutes, voucher.code]
      );
      sessionsTouched = sres.rowCount ?? 0;
    }

    // Ruijie Cloud computes a live voucher's expiry from its own profile period;
    // the console has no "add minutes" edit. If the cloud copy is expired or
    // depleted, reset it so the next redemption gets a fresh period. An active
    // cloud copy is left alone rather than wiping a customer's remaining usage.
    const remote = await findRuijieVoucherByCode(voucher.code);
    if (remote) {
      if (isRuijieVoucherExpiredOrDepleted(remote)) {
        try {
          await resetRuijieVoucherUsage(remote);
          ruijieSync = {
            synced: true,
            skipped: false,
            updated: false,
            reset: true,
            disabled: false,
          };
        } catch (err: any) {
          await client.query('ROLLBACK').catch(() => undefined);
          res.status(502).json({
            error: `Expiry not saved: Ruijie Cloud rejected the voucher reset — ${err?.message || 'unknown Ruijie error'}`,
          });
          return;
        }
      } else {
        ruijieSync = {
          synced: false,
          skipped: true,
          reason: 'active_cloud_period_left_unchanged',
          updated: false,
          reset: false,
          disabled: false,
        };
      }
    } else {
      ruijieSync = {
        synced: false,
        skipped: true,
        reason: 'not_found_in_ruijie',
        updated: false,
        reset: false,
        disabled: false,
      };
    }

    await client.query('COMMIT');
    await recordAuditLog(
      req.adminUser!.id,
      req.adminUser!.fullName,
      'voucher_extend',
      'voucher',
      voucher.id,
      `Extended voucher ${voucher.code} by ${minutes} min${extendSessions ? ` (+${sessionsTouched} live sessions)` : ''}` +
        ` · Ruijie ${ruijieSync.reset ? 'reset' : `not reset (${ruijieSync.reason || 'unknown'})`}`
    );
    res.json({ ...rows[0], sessions_extended: sessionsTouched, ruijie_sync: ruijieSync });
  } catch (err) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw err;
  } finally {
    client.release();
  }
});

// ── Renew / Resell ───────────────────────────────────────────────────────────
//
// Re-arms an EXPIRED (or spent) voucher for another paid period under the SAME
// PIN, so the client keeps their code and no new voucher has to be minted.
//
// Invariants:
//   1. The code has to become redeemable again. auth.ts signup rejects when
//      `used_count >= max_uses` or `expires_at < now`, so both are reset here
//      and is_disabled is cleared. Device bindings are deliberately LEFT ALONE:
//      the same phone keeps its slot and "Release Bindings" stays available.
//   2. The revenue must not slip. Every revenue report reads `FROM sales`, so
//      each renewal INSERTs its own row tagged sale_type='renewal'.
//   3. A renewal is a real sale: non-CEO staff must be clocked in and the amount
//      must be > 0, exactly like POST /vouchers.
//
// Expiry extends from the CURRENT expiry when it is still in the future, so
// renewing early adds time instead of overwriting what the client paid for.
// The arithmetic stays in Postgres (`GREATEST(NOW(), ...)` + interval), so it
// follows the database's configured timezone consistently with every other
// voucher timestamp, including DST boundaries.
adminRouter.post('/vouchers/:id/renew', requirePermission(PERMISSIONS.COMPANY_ADMIN), async (req: Request, res: Response) => {
  const voucher = await loadScopedVoucher(req.adminUser!.id, req.adminUser!.role, req.params.id);
  if (!voucher) { res.status(404).json({ error: 'Voucher not found' }); return; }
  if (voucher.voided_at) { res.status(409).json({ error: 'Voucher is voided — unvoid it before renewing/reselling.' }); return; }

  // A renewal books money, so it follows the same clock-in rule as a new sale.
  if (req.adminUser!.role !== 'CEO') {
    const clockedIn = await requireClockedIn(req.adminUser!.id);
    if (!clockedIn) { res.status(403).json({ error: 'You must clock in before selling vouchers.' }); return; }
  }

  const body = (req.body ?? {}) as Record<string, unknown>;

  // Optional tier swap: the modal offers a package picker, and the client
  // expects its speed, quota and device cap to move with the renewal. The
  // earlier UI-only version sent packageTier but this route ignored it.
  const requestedTier = typeof body.packageTier === 'string' && body.packageTier.trim()
    ? body.packageTier.trim()
    : null;
  let pkg: {
    tier_name: string;
    duration_min: number;
    data_limit_gb: number | null;
    is_uncapped: boolean;
    bandwidth_mbps_up: number;
    bandwidth_mbps_down: number;
    max_devices: number | null;
    price_amount: string | number | null;
  } | null = null;
  if (requestedTier) {
    const { rows } = await pool.query(
      `SELECT tier_name, duration_min, data_limit_gb, is_uncapped,
              bandwidth_mbps_up, bandwidth_mbps_down, max_devices, price_amount
         FROM packages WHERE tier_name = $1 AND deleted_at IS NULL`,
      [requestedTier]
    );
    if (rows.length === 0) { res.status(422).json({ error: 'Package not found' }); return; }
    pkg = rows[0];
  }

  const durationRaw = body.durationMin === undefined || body.durationMin === null || body.durationMin === ''
    ? pkg?.duration_min ?? voucher.duration_min ?? 60
    : parseInt(String(body.durationMin), 10);
  if (!Number.isFinite(durationRaw) || durationRaw <= 0) {
    res.status(422).json({ error: 'durationMin must be a positive integer' }); return;
  }
  if (durationRaw > 60 * 24 * 365) {
    res.status(422).json({ error: 'durationMin cannot exceed 525600 (1 year)' }); return;
  }

  const priceRaw = body.priceAmount === undefined || body.priceAmount === null || body.priceAmount === ''
    ? (pkg?.price_amount != null ? Number(pkg.price_amount) : voucher.price_amount == null ? null : Number(voucher.price_amount))
    : Number(body.priceAmount);
  // Non-positive revenue would be a freebie, not a resale — those belong on
  // /vouchers/:id/extend, which books nothing. Rejecting here guarantees every
  // renewal lands in `sales` and the reported figure can never drift.
  if (priceRaw == null || !Number.isFinite(priceRaw) || priceRaw <= 0) {
    res.status(422).json({ error: 'priceAmount must be greater than 0 — this is a paid resale' }); return;
  }
  const priceAmount = Math.round(priceRaw * 100) / 100;

  const resetDataQuota = body.resetDataQuota !== false;
  const saleMethod = typeof body.paymentMethod === 'string' && body.paymentMethod.trim() ? body.paymentMethod.trim() : 'Cash';
  const saleReference = typeof body.paymentReference === 'string' && body.paymentReference.trim() ? body.paymentReference.trim() : null;

  // Mobile-money renewals are payment-first: the voucher is disabled now
  // (no extension yet), the prompt pops on the holder phone, and the renewal
  // itself is applied by the payment fulfilment on confirmation. The spec
  // (duration / tier swap / quota reset / price) rides in intent metadata.
  const rail = railForMethod(saleMethod);
  if (rail) {
    const payerPhone = (typeof body.holderPhone === 'string' && body.holderPhone.trim())
      ? body.holderPhone.trim().slice(0, 32)
      : voucher.holder_phone;
    const payerName = (typeof body.holderName === 'string' && body.holderName.trim())
      ? body.holderName.trim().slice(0, 120)
      : voucher.holder_name;
    if (!payerPhone || !SALE_PHONE_RE.test(String(payerPhone).replace(/[\s-]/g, ''))) {
      res.status(422).json({ error: 'A valid payer phone number is required for a mobile-money renewal. Add the holder phone on the voucher first.' });
      return;
    }
    const wasDisabled = !!voucher.is_disabled;
    await pool.query(`UPDATE vouchers SET is_disabled = TRUE WHERE id = $1`, [voucher.id]);
    const intent = await initiateVoucherSaleIntent({
      adminUser: req.adminUser!,
      amount: priceAmount,
      rail,
      purpose: 'voucher_renewal',
      targetVoucherId: voucher.id,
      clientName: payerName || 'Voucher client',
      clientPhone: String(payerPhone),
      reasonForPayment: `Voucher renewal ${voucher.code} — ${requestedTier || voucher.package_tier || 'Custom'}`,
      packageTier: requestedTier ?? voucher.package_tier,
      metadata: { durationMin: durationRaw, resetDataQuota, requestedTier, priceAmount },
    });
    if (!intent.ok) {
      await pool.query(`UPDATE vouchers SET is_disabled = $2 WHERE id = $1`, [voucher.id, wasDisabled]);
      res.status(502).json({ error: intent.error });
      return;
    }
    res.status(201).json({
      id: voucher.id,
      code: voucher.code,
      payment_pending: true,
      renewed: false,
      payment_method: voucherSaleMethodLabel(rail),
      intentId: intent.intentId,
      statusToken: intent.statusToken,
      redirectUrl: intent.redirectUrl ?? null,
      referenceNumber: intent.reference,
    });
    return;
  }

  let ruijieSync: RuijieVoucherSyncResult = {
    synced: false,
    skipped: true,
    reason: 'not_attempted',
    updated: false,
    reset: false,
    disabled: false,
  };

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    // Serialise concurrent renewals of the same PIN. Two managers clicking at
    // once must not both read "no recent renewal" and book twice.
    await client.query(`SELECT pg_advisory_xact_lock(hashtext($1)::bigint)`, [`voucher-renew:${voucher.id}`]);

    // Double-click guard. The client also latches synchronously, but the server
    // remains the last line of defence. A previous renewal inside ten seconds
    // is treated as the same click; a genuine later resale is unaffected.
    const { rows: recentRenewals } = await client.query(
      `SELECT id FROM sales
        WHERE voucher_id = $1 AND sale_type = 'renewal'
          AND sold_at > NOW() - INTERVAL '10 seconds'
        LIMIT 1`,
      [voucher.id]
    );
    if (recentRenewals.length > 0) {
      await client.query('ROLLBACK');
      res.status(409).json({
        error: 'A renewal for this voucher was recorded moments ago. Wait a few seconds, then refresh if you need to renew it again.',
      });
      return;
    }

    // Ruijie Cloud keeps its own usage/expiry state. A renewal must reset that
    // copy or the customer reaches the gateway and is still told the voucher is
    // expired. The remote sync happens before COMMIT: if the cloud rejects it,
    // the local renewal and sale row roll back instead of drifting.
    const remote = await findRuijieVoucherByCode(voucher.code);
    if (remote) {
      const patch: {
        resetUsage: boolean;
        disabled: boolean;
        userGroupId?: string;
        profileId?: string;
        timePeriodMin?: number;
        quotaMb?: number;
        maxClients?: number;
        downloadRateLimit?: number;
        uploadRateLimit?: number;
      } = { resetUsage: true, disabled: false };
      if (pkg) {
        const profile = await findRuijieProfile(pkg.tier_name);
        if (profile) {
          patch.userGroupId = profile.ruijie_user_group_id;
          patch.profileId = profile.ruijie_profile_uuid;
          patch.timePeriodMin = profile.time_period_min ?? durationRaw;
          patch.quotaMb = profile.quota_mb ?? (pkg.data_limit_gb != null ? Math.round(pkg.data_limit_gb * 1024) : 0);
          patch.maxClients = profile.no_of_device ?? pkg.max_devices ?? undefined;
          if (profile.rate_limit_kbps != null) {
            patch.downloadRateLimit = profile.rate_limit_kbps;
            patch.uploadRateLimit = profile.rate_limit_kbps;
          }
        }
      }
      try {
        ruijieSync = await syncRuijieVoucher(remote, patch);
      } catch (err: any) {
        await client.query('ROLLBACK').catch(() => undefined);
        res.status(502).json({
          error: `Renewal not saved: Ruijie Cloud rejected the voucher reset — ${err?.message || 'unknown Ruijie error'}`,
        });
        return;
      }
    } else {
      ruijieSync = {
        synced: false,
        skipped: true,
        reason: 'not_found_in_ruijie',
        updated: false,
        reset: false,
        disabled: false,
      };
    }

    const { rows } = await client.query(
      `UPDATE vouchers
          SET expires_at     = GREATEST(NOW(), COALESCE(expires_at, NOW())) + ($1::text || ' minutes')::interval,
              used_count     = 0,
              -- A renewal starts a fresh activation cycle: record the current
              -- moment as this cycle's activated date. The voucher list, the
              -- consumption detail and /api/check-usage all read activated_at,
              -- so the renewed cycle shows its own date everywhere instead of
              -- the voucher's original first-ever activation. A post-renewal
              -- redemption still supersedes this in derivations (exact
              -- activation moment); until then this is the cycle anchor.
              activated_at   = NOW(),
              is_disabled    = FALSE,
              data_consumed_mb = CASE WHEN $2::boolean THEN 0 ELSE data_consumed_mb END,
              package_tier   = COALESCE($3::text, package_tier),
              -- The period the client just bought drives the next session,
              -- even when it differs from the package's catalogue duration.
              duration_min   = $1::int,
              data_limit_gb  = CASE WHEN $3::text IS NULL THEN data_limit_gb ELSE $4::numeric END,
              is_uncapped    = CASE WHEN $3::text IS NULL THEN is_uncapped ELSE $5::boolean END,
              bandwidth_mbps_up   = COALESCE($6::int, bandwidth_mbps_up),
              bandwidth_mbps_down = COALESCE($7::int, bandwidth_mbps_down),
              max_devices    = CASE WHEN $3::text IS NULL THEN max_devices ELSE $8::int END,
              price_amount   = $9::numeric
        WHERE id = $10
        RETURNING id, code, expires_at, used_count, max_uses, price_amount, duration_min,
                  is_disabled, package_tier, data_limit_gb, is_uncapped, activated_at,
                  bandwidth_mbps_up, bandwidth_mbps_down, max_devices`,
      [
        durationRaw,
        resetDataQuota,
        requestedTier,
        pkg?.data_limit_gb ?? null,
        pkg?.is_uncapped ?? null,
        pkg?.bandwidth_mbps_up ?? null,
        pkg?.bandwidth_mbps_down ?? null,
        pkg?.max_devices ?? null,
        priceAmount,
        voucher.id,
      ]
    );

    // Resolve customer (if any) and snapshot pricing. Discount is applied only when
    // a known customer is eligible; otherwise this is a transparent snapshot.
    let renewalCustomerId: string | null = (voucher as any).customer_id ?? null;
    let discountType: string | null = null;
    let discountAmount = 0;
    let finalPrice = priceAmount;
    try {
      const { resolveOrCreateCustomer } = await import('../services/customerIdentityService');
      const { applyMonthlyLoyaltyForSale } = await import('../services/loyaltyService');
      if (!renewalCustomerId && (voucher.holder_phone || (voucher as any).holder_name)) {
        const resolved = await resolveOrCreateCustomer({
          fullName: (voucher as any).holder_name || null,
          phone: voucher.holder_phone || null,
          source: 'renewal',
          allowCreate: false,
        }, client);
        renewalCustomerId = resolved?.customer?.id ?? null;
      }
      if (renewalCustomerId) {
        const pkgCode = requestedTier || voucher.package_tier || '';
        const loyalty = await applyMonthlyLoyaltyForSale(client, {
          customerId: renewalCustomerId,
          packageCode: pkgCode,
          listPrice: priceAmount,
          purchasedAt: new Date(),
          expiresAt: rows[0]?.expires_at ? new Date(rows[0].expires_at) : null,
          renewal: true,
        });
        if (loyalty.quote.eligible) {
          discountType = loyalty.quote.discountType;
          discountAmount = loyalty.quote.discountAmount;
          finalPrice = loyalty.quote.finalPrice;
        }
      }
    } catch (e) {
      console.error('[renewal] loyalty snapshot failed (non-fatal):', e);
    }

    const { rows: saleRows } = await client.query(
      `INSERT INTO sales (voucher_id, voucher_code, sold_by, sold_by_name, amount, currency, payment_method, payment_reference, sale_type,
                          customer_id, list_price, discount_type, discount_amount, final_price, commission_base_amount)
       VALUES ($1, $2, $3, $4, $5, 'USD', $6, $7, 'renewal', $8, $9, $10, $11, $12, $12)
       RETURNING id, amount, currency, sale_type, sold_at, discount_amount, final_price`,
      [voucher.id, voucher.code, req.adminUser!.id, req.adminUser!.fullName, finalPrice, saleMethod, saleReference,
       renewalCustomerId, priceAmount, discountType, discountAmount, finalPrice]
    );

    if (saleRows[0]?.id) {
      await queueSaleNoticeInTransaction(client, String(saleRows[0].id));
    }

    await client.query('COMMIT');

    // Renewal changed DB state and reset Ruijie counters; drop cached roster/
    // usage maps so the next /data poll sees the fresh quota immediately.
    // No Ruijie call here ? the next read does ONE coalesced refresh.
    invalidateUsageVoucherCache();
    void invalidateRuijieRoster().catch(() => undefined);

    await recordAuditLog(
      req.adminUser!.id,
      req.adminUser!.fullName,
      'voucher_renew',
      'voucher',
      voucher.id,
      `Renewed voucher ${voucher.code} +${durationRaw} min for $${priceAmount.toFixed(2)} (${saleMethod})` +
        `${requestedTier ? ` · package ${requestedTier}` : ''}` +
        `${resetDataQuota ? ' · data quota reset' : ' · data quota carried over'}` +
        ` · Ruijie ${ruijieSync.synced ? 'reset + synced' : `not synced (${ruijieSync.reason || 'unknown'})`}`
    );

    res.status(201).json({
      ...rows[0],
      sale: saleRows[0],
      renewed: true,
      package_swapped: requestedTier,
      data_quota_reset: resetDataQuota,
      ruijie_sync: ruijieSync,
      message: `${voucher.code} renewed — expires ${rows[0].expires_at}` +
        (ruijieSync.synced ? ' · Ruijie Cloud reset' : ' · Ruijie Cloud was not updated'),
    });
  } catch (err) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw err;
  } finally {
    client.release();
  }
});

// Manual cloud recovery: clear the Ruijie usage/expiry counters without
// touching local history or booking a sale. This is the emergency button for
// a PIN the gateway still calls expired.
adminRouter.post('/vouchers/:id/reset-ruijie', requirePermission(PERMISSIONS.COMPANY_ADMIN), async (req: Request, res: Response) => {
  const voucher = await loadScopedVoucher(req.adminUser!.id, req.adminUser!.role, req.params.id);
  if (!voucher) { res.status(404).json({ error: 'Voucher not found' }); return; }
  if (voucher.voided_at) { res.status(409).json({ error: 'Voucher is voided — unvoid it before resetting Ruijie usage.' }); return; }
  const remote = await findRuijieVoucherByCode(voucher.code);
  if (!remote) {
    res.status(404).json({ error: `Voucher ${voucher.code} was not found in Ruijie Cloud` });
    return;
  }
  try {
    await resetRuijieVoucherUsage(remote);
  } catch (err: any) {
    res.status(502).json({ error: `Ruijie Cloud reset failed — ${err?.message || 'unknown Ruijie error'}` });
    return;
  }
  await recordAuditLog(
    req.adminUser!.id,
    req.adminUser!.fullName,
    'voucher_reset_ruijie',
    'voucher',
    voucher.id,
    `Reset Ruijie Cloud usage/expiry for voucher ${voucher.code}`
  );
  res.json({
    message: `Ruijie Cloud voucher ${voucher.code} reset — usage and expiry cleared`,
    ruijie_sync: { synced: true, skipped: false, updated: false, reset: true, disabled: false },
  });
});

// Manual FUP speed control. FUP enforcement stays a deliberate human action:
// this route pushes the chosen upload/download rate limit to Ruijie Cloud and
// mirrors it onto the local voucher row that drives portal/WISPr limits. It
// never resets usage, renews or changes the customer's activation state.
adminRouter.post('/vouchers/:id/speed', requirePermission(PERMISSIONS.COMPANY_ADMIN), async (req: Request, res: Response) => {
  const raw = (req.body ?? {}) as Record<string, unknown>;
  const upMbps = Number(raw.bandwidthMbpsUp);
  const downMbps = Number(raw.bandwidthMbpsDown);
  if (
    !Number.isInteger(upMbps) || upMbps < 1 || upMbps > 1000 ||
    !Number.isInteger(downMbps) || downMbps < 1 || downMbps > 1000
  ) {
    res.status(422).json({
      error: 'bandwidthMbpsUp and bandwidthMbpsDown must be whole numbers between 1 and 1000.',
    });
    return;
  }

  const voucher = await loadScopedVoucher(req.adminUser!.id, req.adminUser!.role, req.params.id);
  if (!voucher) { res.status(404).json({ error: 'Voucher not found' }); return; }
  if (voucher.voided_at) {
    res.status(409).json({ error: 'Voucher is voided — unvoid it before changing its speed.' });
    return;
  }
  if (!isRuijieCloudConfigured()) {
    res.status(503).json({ error: 'Ruijie Cloud is not configured; the voucher speed was not changed.' });
    return;
  }

  const remote = await findRuijieVoucherByCode(voucher.code);
  if (!remote) {
    res.status(404).json({ error: `Voucher ${voucher.code} was not found in Ruijie Cloud` });
    return;
  }

  let ruijieSync: RuijieVoucherSyncResult;
  try {
    ruijieSync = await syncRuijieVoucher(remote, {
      downloadRateLimit: Math.round(downMbps * 1024),
      uploadRateLimit: Math.round(upMbps * 1024),
    });
  } catch (err: any) {
    res.status(502).json({ error: `Ruijie Cloud speed update failed — ${err?.message || 'unknown Ruijie error'}` });
    return;
  }
  if (!ruijieSync.synced || !ruijieSync.updated) {
    res.status(502).json({
      error: `Ruijie Cloud did not apply the speed change (${ruijieSync.reason || 'no update made'}).`,
    });
    return;
  }

  const { rows } = await pool.query(
    `UPDATE vouchers
        SET bandwidth_mbps_up = $2, bandwidth_mbps_down = $3
      WHERE id = $1 AND deleted_at IS NULL
      RETURNING id, code, bandwidth_mbps_up, bandwidth_mbps_down`,
    [voucher.id, upMbps, downMbps]
  );
  if (!rows[0]) { res.status(404).json({ error: 'Voucher not found' }); return; }

  invalidateUsageVoucherCache();
  void invalidateRuijieRoster().catch(() => undefined);

  await recordAuditLog(
    req.adminUser!.id,
    req.adminUser!.fullName,
    'voucher_speed_update',
    'voucher',
    voucher.id,
    `Speed for ${voucher.code}: ${voucher.bandwidth_mbps_up}/${voucher.bandwidth_mbps_down} Mbps -> ${upMbps}/${downMbps} Mbps (upload/download) · Ruijie Cloud updated`
  );

  res.json({
    message: `Voucher ${voucher.code} speed set to ${upMbps}/${downMbps} Mbps in Ruijie Cloud`,
    voucher: rows[0],
    ruijie_sync: ruijieSync,
  });
});

// Record a pending voucher sale as paid. The sale only counts as collected
// revenue once marked paid. Also drops a PWA notice so the /data portal can
// tell the client their payment was received.
// Mark all pending-payment sales in a voucher batch as paid (COMPANY_ADMIN only).
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
adminRouter.post('/vouchers/batch/:batchId/mark-paid', requirePermission(PERMISSIONS.COMPANY_ADMIN), async (req: Request, res: Response) => {
  const { batchId } = req.params;
  if (!batchId || !UUID_RE.test(batchId)) { res.status(400).json({ error: 'A valid batchId is required' }); return; }
  const body = (req.body ?? {}) as Record<string, unknown>;
  const pm = typeof body.paymentMethod === 'string' && body.paymentMethod.trim() ? body.paymentMethod.trim().slice(0, 64) : null;
  const pr = typeof body.paymentReference === 'string' && body.paymentReference.trim() ? body.paymentReference.trim().slice(0, 128) : null;
  const pn = typeof body.paymentNote === 'string' && body.paymentNote.trim() ? body.paymentNote.trim().slice(0, 240) : null;
  const now = new Date().toISOString();
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const { rows: sales } = await client.query(
      `SELECT s.id, s.voucher_id, s.voucher_code, s.amount, s.currency, s.payment_method, s.payment_reference, s.payment_note
         FROM sales s JOIN vouchers v ON v.id = s.voucher_id
        WHERE v.batch_id = $1 AND s.payment_status = 'pending_payment' AND s.voided_at IS NULL
        ORDER BY s.sold_at ASC
        FOR UPDATE OF s`,
      [batchId]
    );
    if (sales.length === 0) {
      await client.query('ROLLBACK');
      res.status(404).json({ error: 'No pending-payment sales found for this batch' });
      return;
    }
    const marked: any[] = [];
    for (const sale of sales as any[]) {
      const { rows: updatedRows } = await client.query(
        `UPDATE sales SET payment_status='paid', paid_at=NOW(), paid_by=$2, paid_by_name=$3,
                payment_method=COALESCE($4,payment_method), payment_reference=COALESCE($5,payment_reference),
                payment_note=COALESCE($6,payment_note)
          WHERE id=$1
          RETURNING id, voucher_id, voucher_code, amount, currency, payment_status, paid_at, payment_method, payment_reference, payment_note`,
        [sale.id, req.adminUser!.id, req.adminUser!.fullName, pm, pr, pn]
      );
      const updated = updatedRows[0];
      const noticeCode = String(updated?.voucher_code || sale.voucher_code || '').trim().toLowerCase();
      await client.query(`UPDATE voucher_payment_notices SET acknowledged_at=NOW() WHERE sale_id=$1 AND kind='pending_payment_reminder' AND acknowledged_at IS NULL`, [sale.id]);
      const msg = `Payment received for voucher ${noticeCode.toUpperCase()}${updated?.amount != null ? ` ($${Number(updated.amount).toFixed(2)} ${updated.currency || 'USD'})` : ''}. Thank you.`;
      await client.query(`INSERT INTO voucher_payment_notices (voucher_code,sale_id,kind,amount,message) VALUES ($1,$2,'payment_received',$3,$4)`, [noticeCode, sale.id, updated?.amount ?? sale.amount ?? null, msg]);
      await client.query(
        `INSERT INTO system_audit_log (id, actor_id, actor_name, action, entity_type, entity_id, ip_address, detail) VALUES (gen_random_uuid(), $1,$2,'voucher_payment_received','voucher',$3,$4,$5)`,
        [req.adminUser!.id, req.adminUser!.fullName, sale.voucher_id, req.ip, JSON.stringify({ voucherCode: sale.voucher_code, saleId: sale.id, batchId, amount: updated?.amount ?? sale.amount ?? null, currency: updated?.currency ?? sale.currency ?? 'USD', paidAt: now, paymentMethod: updated?.payment_method ?? sale.payment_method ?? 'Cash', source: 'batch_mark_paid' })]
      );
      marked.push(updated);
    }
    await client.query('COMMIT');
    for (const s of marked) {
      if (!s?.id) continue;
      void queueSaleNotice(String(s.id)).catch((err) => {
        console.error('[pending-payment] paid batch sale notice failed', err);
      });
    }
    res.json({ success: true, batchId, count: marked.length, sales: marked });
  } catch (err) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw err;
  } finally {
    client.release();
  }
});

adminRouter.post('/vouchers/:id/mark-paid', requirePermission(PERMISSIONS.COMPANY_ADMIN), async (req: Request, res: Response) => {
  const body = (req.body ?? {}) as Record<string, unknown>;
  // null means "keep the method recorded on the sale". Forcing 'Cash' here used
  // to rewrite a manual EcoCash/transfer credit sale as Cash when the operator
  // simply clicked Mark Paid.
  const paymentMethod = typeof body.paymentMethod === 'string' && body.paymentMethod.trim() ? body.paymentMethod.trim().slice(0, 64) : null;
  const paymentReference = typeof body.paymentReference === 'string' && body.paymentReference.trim() ? body.paymentReference.trim().slice(0, 128) : null;
  const paymentNote = typeof body.paymentNote === 'string' && body.paymentNote.trim() ? body.paymentNote.trim().slice(0, 240) : null;

  if (!UUID_RE.test(req.params.id)) { res.status(400).json({ error: 'A valid voucher id is required' }); return; }
  // Deliberately include archived (soft-deleted) vouchers: money owed on a
  // credit sale must still be collectible even if the voucher was archived.
  const { rows: voucherRows } = await pool.query(
    `SELECT id, code FROM vouchers WHERE id = $1`,
    [req.params.id]
  );
  const voucher = voucherRows[0];
  if (!voucher) { res.status(404).json({ error: 'Voucher not found' }); return; }

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const { rows: saleRows } = await client.query(
      `SELECT id, voucher_code, amount, currency, payment_status
         FROM sales
        WHERE voucher_id = $1 AND voided_at IS NULL
        ORDER BY sold_at DESC
        LIMIT 1
        FOR UPDATE`,
      [voucher.id]
    );
    const sale = saleRows[0];
    if (!sale) {
      await client.query('ROLLBACK');
      res.status(404).json({ error: 'No sale record found for this voucher.' });
      return;
    }
    if (String(sale.payment_status || 'paid') === 'paid') {
      await client.query('ROLLBACK');
      res.status(409).json({ error: 'This sale is already marked as paid.' });
      return;
    }
    if (String(sale.payment_status) !== 'pending_payment') {
      await client.query('ROLLBACK');
      res.status(409).json({ error: 'Only a pending-payment sale can be marked as paid.' });
      return;
    }

    const { rows: updated } = await client.query(
      `UPDATE sales
          SET payment_status = 'paid',
              paid_at = NOW(),
              paid_by = $2,
              paid_by_name = $3,
              payment_method = COALESCE($4, payment_method),
              payment_reference = COALESCE($5, payment_reference),
              payment_note = COALESCE($6, payment_note)
        WHERE id = $1
        RETURNING id, voucher_code, amount, currency, payment_status, paid_at, payment_method, payment_reference, payment_note`,
      [sale.id, req.adminUser!.id, req.adminUser!.fullName, paymentMethod, paymentReference, paymentNote]
    );

    const noticeCode = String(sale.voucher_code || voucher.code || '').trim().toLowerCase();
    await client.query(
      `INSERT INTO voucher_payment_notices (voucher_code, sale_id, kind, amount, message)
       VALUES ($1, $2, 'payment_received', $3, $4)`,
      [
        noticeCode,
        sale.id,
        sale.amount,
        `Payment received for voucher ${noticeCode.toUpperCase()} (${Number(sale.amount).toFixed(2)} ${sale.currency || 'USD'}). Thank you.`,
      ]
    );

    // Clear any outstanding pending-payment reminder for this sale/voucher.
    await client.query(
      `UPDATE voucher_payment_notices
          SET acknowledged_at = NOW()
        WHERE sale_id = $1 AND kind = 'pending_payment_reminder' AND acknowledged_at IS NULL`,
      [sale.id]
    );

    await client.query('COMMIT');

    await recordAuditLog(
      req.adminUser!.id,
      req.adminUser!.fullName,
      'voucher_payment_received',
      'voucher',
      voucher.id,
      `Marked pending payment as paid for ${voucher.code} · ${Number(sale.amount).toFixed(2)} ${sale.currency || 'USD'} · ${updated[0]?.payment_method || paymentMethod || 'Cash'}${paymentReference ? ' · ref ' + paymentReference : ''}`
    );

    // The sale is now collected revenue: emit the normal CEO/ledger sale notice
    // (best-effort; never fails the payment confirmation).
    void queueSaleNotice(String(sale.id)).catch((err) => {
      console.error('[pending-payment] paid sale notice failed', err);
    });

    res.json({
      message: `Payment recorded for voucher ${voucher.code}.`,
      sale: updated[0],
    });
  } catch (err) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw err;
  } finally {
    client.release();
  }
});

// Link an online client MAC to a voucher PIN from the Sessions table. Writes
// the same voucher_devices binding the RADIUS auth path uses, so
// resolveVoucherBindings() resolves this device on the very next sessions poll
// (and the PIN stops showing "No PIN" permanently).
adminRouter.post('/sessions/bind', requirePermission(PERMISSIONS.COMPANY_ADMIN), async (req: Request, res: Response) => {
  const body = (req.body ?? {}) as Record<string, unknown>;
  const macNorm = normalizeMac(typeof body.mac === 'string' ? body.mac : '');
  const voucherCodeRaw = typeof body.voucherCode === 'string' ? body.voucherCode.trim().toLowerCase() : '';
  if (!macNorm) { res.status(422).json({ error: 'A valid device MAC is required.' }); return; }
  if (!voucherCodeRaw) { res.status(422).json({ error: 'Enter the voucher PIN to link.' }); return; }

  const { rows } = await pool.query(
    `SELECT id, code, package_tier, max_devices, holder_name
       FROM vouchers
      WHERE lower(code) = lower($1)
        AND deleted_at IS NULL
        AND (expires_at IS NULL OR expires_at > NOW())
      LIMIT 1`,
    [voucherCodeRaw]
  );
  if (rows.length === 0) { res.status(404).json({ error: 'Voucher PIN not found or expired.' }); return; }
  const voucher = rows[0];

  const outcome = await bindDevice({
    voucherId: voucher.id,
    voucherCode: voucher.code,
    tierName: voucher.package_tier,
    maxDevices: voucher.max_devices,
    mac: macNorm,
  });
  if (!outcome.ok) {
    if (outcome.reason === 'device_limit_reached') {
      res.status(409).json({
        error: `Device limit reached (${outcome.activeDevices}/${outcome.limit} devices). Release an existing binding for this voucher first.`,
        activeDevices: outcome.activeDevices,
        limit: outcome.limit,
      });
      return;
    }
    res.status(422).json({ error: 'Invalid MAC address.' });
    return;
  }

  // Also persist the MAC -> PIN link so the Sessions account stays resolved
  // even if the local device binding is released later.
  await rememberVoucherSessionLink({
    mac: macNorm,
    voucherCode: voucher.code,
    holderName: voucher.holder_name ?? null,
    source: 'manual',
  });

  await recordAuditLog(
    req.adminUser!.id,
    req.adminUser!.fullName,
    'voucher_device_bind_manual',
    'voucher',
    voucher.id,
    `Linked device ${macNorm} to voucher ${voucher.code} from Sessions${outcome.bound ? '' : ' (already bound)'}`
  );
  res.json({
    success: true,
    mac: macNorm,
    voucherCode: String(voucher.code).toLowerCase(),
    bound: outcome.bound,
    activeDevices: outcome.activeDevices,
    limit: outcome.limit,
  });
});

adminRouter.post('/vouchers/:id/reset-mac', requirePermission(PERMISSIONS.COMPANY_ADMIN), async (req: Request, res: Response) => {
  const voucher = await loadScopedVoucher(req.adminUser!.id, req.adminUser!.role, req.params.id);
  if (!voucher) { res.status(404).json({ error: 'Voucher not found' }); return; }

  // Deactivate rather than delete, matching unbindDevice(): the audit trail
  // survives and re-binding the same MAC later stays idempotent.
  const { rows } = await pool.query(
    `UPDATE voucher_devices
     SET is_active = FALSE, is_primary = FALSE, unbound_at = NOW(),
         unbound_by = $2, unbound_reason = 'Admin released all device slots (reset-mac)'
     WHERE voucher_id = $1 AND is_active
     RETURNING mac_address`,
    [voucher.id, req.adminUser!.id]
  );
  await recordAuditLog(
    req.adminUser!.id,
    req.adminUser!.fullName,
    'voucher_reset_mac',
    'voucher',
    voucher.id,
    `Released ${rows.length} device slot(s) on voucher ${voucher.code}`
  );
  res.json({ message: `Released ${rows.length} device slot(s)`, released: rows.length });
});

// ── Voucher security surfaces ──────────────────────────────────────────────
// Read-only security snapshot, audited single-device unbind, and bulk-batch
// integrity re-audit. All additive: none of these change redemption, RADIUS
// or Ruijie behaviour. COMPANY_ADMIN mirrors reset-mac (Staff is scoped to
// own sales by loadScopedVoucher anyway, but releasing devices is a
// management action).

adminRouter.get('/vouchers/:id/security', requirePermission(PERMISSIONS.COMPANY_ADMIN), async (req: Request, res: Response) => {
  const voucher = await loadScopedVoucher(req.adminUser!.id, req.adminUser!.role, req.params.id);
  if (!voucher) { res.status(404).json({ error: 'Voucher not found' }); return; }

  const signatureValid = voucher.serial_no && voucher.signature
    ? verifyVoucherSignature({
        code: voucher.code,
        serialNo: voucher.serial_no,
        packageTier: voucher.package_tier,
        shelfExpiresAt: voucher.shelf_expires_at,
        signature: voucher.signature,
      })
    : false;

  res.json(attachVoucherVerifyUrl({
    voucher_id: voucher.id,
    code: voucher.code,
    serial_no: voucher.serial_no,
    signature: voucher.signature,
    signature_valid: signatureValid,
    package_tier: voucher.package_tier,
    shelf_expires_at: voucher.shelf_expires_at,
    expires_at: voucher.expires_at,
    activated_at: voucher.activated_at,
    used_count: voucher.used_count,
    max_uses: voucher.max_uses,
    batch: {
      batch_id: voucher.batch_id,
      batch_index: voucher.batch_index,
      batch_count: voucher.batch_count,
      batch_digest: voucher.batch_digest,
    },
    devices: await listDevices(voucher.id),
    viewer_claim: await getViewerClaim(voucher.code).catch(() => null),
  }));
});

// Release ONE bound device (the customer-facing self-service DELETE keeps
// working independently). Stamps who released the slot and why, on top of the
// admin_audit_log row, so a device change is always traceable to a person.
adminRouter.post('/vouchers/:id/unbind-device', requirePermission(PERMISSIONS.COMPANY_ADMIN), async (req: Request, res: Response) => {
  const voucher = await loadScopedVoucher(req.adminUser!.id, req.adminUser!.role, req.params.id);
  if (!voucher) { res.status(404).json({ error: 'Voucher not found' }); return; }

  const macNorm = normalizeMac(typeof req.body?.mac === 'string' ? req.body.mac : null);
  if (!macNorm) { res.status(422).json({ error: 'A valid device MAC is required' }); return; }
  const reason = typeof req.body?.reason === 'string' && req.body.reason.trim()
    ? req.body.reason.trim().slice(0, 200)
    : 'Admin unbind';

  const removed = await unbindDevice(voucher.id, macNorm, {
    unboundBy: req.adminUser!.id,
    unboundReason: reason,
  });
  if (!removed) {
    res.status(404).json({ error: 'No active device with that MAC is bound to this voucher' });
    return;
  }

  await recordAuditLog(
    req.adminUser!.id,
    req.adminUser!.fullName,
    'voucher_device_unbind',
    'voucher',
    voucher.id,
    `Unbound device ${macNorm} from voucher ${voucher.code} — ${reason}`
  );
  res.json({ message: `Device ${macNorm} unbound from voucher ${voucher.code}`, mac_address: macNorm });
});

// Reset the /data PWA viewer claim for a voucher so the next device that
// opens it can link. Audited: this is the recovery path when a customer
// changed phones or cleared browser data (or a leaked PIN was claimed first).
adminRouter.post('/vouchers/:id/viewer-claim/reset', requirePermission(PERMISSIONS.COMPANY_ADMIN), async (req: Request, res: Response) => {
  const voucher = await loadScopedVoucher(req.adminUser!.id, req.adminUser!.role, req.params.id);
  if (!voucher) { res.status(404).json({ error: 'Voucher not found' }); return; }

  const code = String(voucher.code || '').trim().toLowerCase();
  const before = await getViewerClaim(code);
  const removed = await resetViewerClaim(code);

  await recordAuditLog(
    req.adminUser!.id,
    req.adminUser!.fullName,
    'voucher_viewer_claim_reset',
    'voucher',
    voucher.id,
    `Reset /data viewer device claim for voucher ${voucher.code} (was_claimed=${before?.claimed ? 'yes' : 'no'})`
  );

  res.json({
    message: removed
      ? `Viewer device link reset for voucher ${voucher.code}. The next device to open /data with this PIN will be linked.`
      : `No viewer device link was set for voucher ${voucher.code}.`,
    was_claimed: !!before?.claimed,
  });
});

// Recompute a bulk batch's digest from the stored rows and compare it with
// the digest stamped at issuance. Any code added, removed or edited after
// the batch was created shows up as digest_valid=false.
adminRouter.get('/vouchers/batch/:batchId/integrity', requirePermission(PERMISSIONS.COMPANY_ADMIN), async (req: Request, res: Response) => {
  const batchId = req.params.batchId;
  const { rows } = await pool.query(
    `SELECT code, serial_no, batch_digest, batch_count
       FROM vouchers
      WHERE batch_id = $1
      ORDER BY batch_index ASC, code ASC`,
    [batchId]
  );
  if (rows.length === 0) { res.status(404).json({ error: 'Batch not found' }); return; }

  const computed = computeBatchDigest(rows.map((r: any) => ({
    code: String(r.code || ''),
    serialNo: String(r.serial_no || ''),
  })));
  const stored = rows[0].batch_digest ? String(rows[0].batch_digest) : null;
  const consistent = rows.every((r: any) => (r.batch_digest ? String(r.batch_digest) : null) === stored);

  res.json({
    batch_id: batchId,
    count: rows.length,
    expected_count: rows[0].batch_count ?? null,
    digest_valid: consistent && stored !== null && stored === computed,
    stored_digest: stored,
    computed_digest: computed,
  });
});

adminRouter.delete('/vouchers/:id', requirePermission(PERMISSIONS.COMPANY_ADMIN), async (req: Request, res: Response) => {
  const voucher = await loadScopedVoucher(req.adminUser!.id, req.adminUser!.role, req.params.id);
  if (!voucher) { res.status(404).json({ error: 'Voucher not found' }); return; }

  // Soft delete only. A hard DELETE would cascade through voucher_redemptions and
  // voucher_devices and erase the redemption history this table exists to show.
  // is_disabled is set too so a still-referenced code cannot be redeemed.
  const { rows } = await pool.query(
    `UPDATE vouchers SET deleted_at = NOW(), is_disabled = TRUE
     WHERE id = $1 AND deleted_at IS NULL
     RETURNING code`,
    [voucher.id]
  );
  await recordAuditLog(
    req.adminUser!.id,
    req.adminUser!.fullName,
    'voucher_delete',
    'voucher',
    voucher.id,
    `Deleted voucher ${voucher.code}`
  );
  res.json({ message: `Voucher ${rows[0].code} deleted`, code: rows[0].code });
});

// ── Voucher activity: activations, bindings, portal account, WISPr session ──
// Everything the detail drawer’s “Activity & bindings” section renders, in one
// call: every redemption (name/MAC/IP/time), every device binding ever made
// (active slots first-class, released kept for history), the latest portal
// account, the latest WISPr session, and the live Ruijie Cloud record
// (best-effort — the roster-cached lookup never fails the endpoint).
// Staff are scoped to their own sales; archived/voided vouchers included.
adminRouter.get('/pending-payments', requirePermission(PERMISSIONS.COMPANY_ADMIN), async (_req: Request, res: Response) => {
  const [rowsRes, aggRes] = await Promise.all([
    pool.query(
      `SELECT s.id, s.id AS sale_id, s.voucher_id, s.voucher_code, s.amount, s.currency, s.payment_status, s.payment_method,
              s.payment_reference, s.payment_note, s.sold_at, s.sold_by_name, s.paid_at,
              v.package_tier, v.holder_name, v.holder_phone, v.is_disabled, v.expires_at, v.batch_id,
              v.batch_index, v.batch_count,
              CASE WHEN v.batch_id IS NULL THEN s.amount
                   ELSE SUM(s.amount) OVER (PARTITION BY v.batch_id) END::float AS batch_pending_total,
              CASE WHEN v.batch_id IS NULL THEN 1
                   ELSE COUNT(*) OVER (PARTITION BY v.batch_id) END::int AS batch_pending_count,
              v.price_amount::float AS voucher_price_amount,
              CASE WHEN v.batch_id IS NULL THEN v.price_amount
                   ELSE v.price_amount * COALESCE(v.batch_count, 1) END::float AS batch_expected_total,
              vs.status AS voucher_status
         FROM sales s
         LEFT JOIN vouchers v ON v.id = s.voucher_id
         LEFT JOIN voucher_status vs ON vs.id = v.id
        WHERE s.payment_status = 'pending_payment' AND s.voided_at IS NULL
        ORDER BY s.sold_at DESC
        LIMIT 500`
    ),
    pool.query(
      `SELECT COUNT(*)::int AS count, COALESCE(SUM(amount), 0)::float AS total_amount
         FROM sales
        WHERE payment_status = 'pending_payment' AND voided_at IS NULL`
    ),
  ]);
  const rows = rowsRes.rows;
  const agg = aggRes.rows[0] || {};
  const totalAmount = Number(agg.total_amount) || 0;
  res.json({
    pending: rows,
    count: Number(agg.count) || rows.length,
    totalAmount,
    truncated: rows.length < (Number(agg.count) || rows.length),
  });
});

adminRouter.get('/vouchers/:id/activity', async (req: Request, res: Response) => {
  const params: any[] = [req.params.id];
  let sql = `SELECT id, code, package_tier, price_amount, duration_min, max_uses, used_count,
                    data_limit_gb, is_uncapped, bandwidth_mbps_up, bandwidth_mbps_down,
                    max_devices, holder_name, holder_phone, activated_at, expires_at,
                    is_disabled, deleted_at, voided_at, created_at
             FROM vouchers WHERE id = $1`;
  if (req.adminUser!.role === 'Staff') {
    params.push(req.adminUser!.id);
    sql += ` AND sold_by = $2`;
  }
  const { rows: vRows } = await pool.query(sql, params);
  const voucher = vRows[0];
  if (!voucher) { res.status(404).json({ error: 'Voucher not found' }); return; }

  const [activationsRes, bindingsRes, userRes, wisprRes, viewerClaim] = await Promise.all([
    pool.query(
      `SELECT id, full_name, mac_address, ip_address::text AS ip_address, created_at
         FROM voucher_redemptions WHERE voucher_id = $1
        ORDER BY created_at DESC LIMIT 50`,
      [voucher.id]
    ),
    pool.query(
      `SELECT id, mac_address, mac_norm, label, is_active, is_primary, bound_at, last_seen_at,
              unbound_at, unbound_reason, user_id
         FROM voucher_devices WHERE voucher_id = $1
        ORDER BY bound_at DESC`,
      [voucher.id]
    ),
    pool.query(
      `SELECT full_name, phone, mac_address, ip_address::text AS ip_address, session_expires_at, created_at
         FROM users WHERE UPPER(voucher_code) = UPPER($1)
        ORDER BY created_at DESC LIMIT 1`,
      [voucher.code]
    ),
    pool.query(
      `SELECT w.mac_address, w.session_start, w.session_end, w.data_used_bytes, w.data_quota_bytes,
              w.bandwidth_up_kbps, w.bandwidth_down_kbps, w.is_uncapped
         FROM wispr_profiles w
         JOIN users u ON u.id = w.user_id
        WHERE UPPER(u.voucher_code) = UPPER($1)
        ORDER BY w.session_end DESC NULLS LAST, w.session_start DESC NULLS LAST
        LIMIT 1`,
      [voucher.code]
    ),
    getViewerClaim(voucher.code).catch(() => null),
  ]);

  let ruijie: Record<string, unknown> = { found: false };
  if (isRuijieCloudConfigured()) {
    try {
      const remote = await findRuijieVoucherByCode(voucher.code);
      if (remote) {
        const iso = (n?: number) => (n && n > 0 ? new Date(n).toISOString() : null);
        ruijie = {
          found: true,
          code: remote.voucherCode || remote.codeNo,
          status: remote.status ?? null,
          disableStatus: remote.disableStatus ?? null,
          onlineStatus: remote.onlineStatus ?? null,
          expiryTime: iso(remote.expiryTime),
          firstUseTime: iso(remote.firstUseTime),
          loginTime: iso(remote.loginTime),
          usedTimeMin: remote.usedTimeMin ?? null,
          quotaMb: remote.quotaMb ?? null,
          usedQuotaMb: remote.usedQuotaMb ?? null,
          timePeriodMin: remote.timePeriodMin ?? null,
          currentClients: remote.currentClients ?? null,
          maxClients: remote.maxClients ?? null,
          userGroupName: remote.userGroupName ?? null,
          downloadRateLimit: remote.downloadRateLimit ?? null,
          uploadRateLimit: remote.uploadRateLimit ?? null,
        };
      }
    } catch {
      ruijie = { found: false, error: 'unavailable' };
    }
  } else {
    ruijie = { found: false, notConfigured: true };
  }

  res.json({
    voucher,
    activations: activationsRes.rows,
    bindings: bindingsRes.rows,
    latestUser: userRes.rows[0] ?? null,
    wispr: wisprRes.rows[0] ?? null,
    viewer_claim: viewerClaim,
    ruijie,
  });
});

// ── Restore archived voucher: clear the soft-delete tombstone ──
// Archived (DELETE) vouchers stay fully traceable: they appear under the
// Archived list filter, searchable by code, with this audit trail. Restoring
// re-enables the code unless it is also voided (voided_at wins — a voided
// voucher stays disabled until unvoided).
adminRouter.post('/vouchers/:id/restore', requirePermission(PERMISSIONS.COMPANY_ADMIN), async (req: Request, res: Response) => {
  const params: any[] = [req.params.id];
  let sql = `SELECT id, code, deleted_at, voided_at, is_disabled FROM vouchers WHERE id = $1`;
  if (req.adminUser!.role === 'Staff') {
    params.push(req.adminUser!.id);
    sql += ` AND sold_by = $2`;
  }
  const { rows: found } = await pool.query(sql, params);
  const voucher = found[0];
  if (!voucher) { res.status(404).json({ error: 'Voucher not found' }); return; }
  if (!voucher.deleted_at) { res.status(409).json({ error: 'Voucher is not archived.' }); return; }

  const wasVoided = !!voucher.voided_at;
  const { rows } = await pool.query(
    `UPDATE vouchers
     SET deleted_at = NULL, is_disabled = CASE WHEN voided_at IS NOT NULL THEN TRUE ELSE FALSE END
     WHERE id = $1 RETURNING id, code, is_disabled`,
    [voucher.id]
  );
  await recordAuditLog(
    req.adminUser!.id,
    req.adminUser!.fullName,
    'voucher_restore',
    'voucher',
    voucher.id,
    `Restored archived voucher ${voucher.code}${wasVoided ? ' (remains voided)' : ''}`
  );
  res.json({ id: rows[0].id, code: rows[0].code, deleted_at: null, is_disabled: rows[0].is_disabled });
});

// ── Void / unvoid (Manager/CEO): nullify a voucher and reverse its sales ──
//
// Void is the permanent-feeling counterpart to the reversible Disable:
// the code is disabled locally AND in Ruijie Cloud, live portal sessions are
// expired (gateway RADIUS auth keys off users.session_expires_at), device
// bindings are released, any pooled Ruijie copy is marked voided, and EVERY
// sale recorded against the voucher is reversed in full — sales.voided_at is
// stamped (revenue aggregations exclude voided sales) and handed-over
// cash_handover totals are decremented. A reason is required and audit-logged.
// Unvoid symmetrically re-enables the code (locally + in Ruijie), clears the
// void stamps and restores handover totals; sessions/device bindings are NOT
// restored — the customer simply signs in again with the re-enabled code.
// Unlike DELETE, void does not set deleted_at, so the voucher stays visible
// (derived status 'Voided') and manageable for unvoid.

async function loadVoidableVoucher(client: any, adminUserId: string, role: string, voucherId: string): Promise<any | null> {
  const params: any[] = [voucherId];
  let sql = `SELECT id, code, package_tier, is_disabled, deleted_at, voided_at, void_reason
             FROM vouchers WHERE id = $1 FOR UPDATE`;
  if (role === 'Staff') {
    params.push(adminUserId);
    sql = `SELECT v.id, v.code, v.package_tier, v.is_disabled, v.deleted_at, v.voided_at, v.void_reason
           FROM vouchers v WHERE v.id = $1 AND v.sold_by = $2 FOR UPDATE`;
  }
  const { rows } = await client.query(sql, params);
  return rows[0] ?? null;
}

adminRouter.post('/vouchers/:id/void', requirePermission(PERMISSIONS.COMPANY_ADMIN), async (req: Request, res: Response) => {
  const reason = typeof req.body?.reason === 'string' ? req.body.reason.trim() : '';
  if (reason.length < 3 || reason.length > 500) {
    res.status(422).json({ error: 'A void reason (3-500 characters) is required.' }); return;
  }

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const voucher = await loadVoidableVoucher(client, req.adminUser!.id, req.adminUser!.role, req.params.id);
    if (!voucher) { await client.query('ROLLBACK'); res.status(404).json({ error: 'Voucher not found' }); return; }
    if (voucher.voided_at) { await client.query('ROLLBACK'); res.status(409).json({ error: 'Voucher is already voided.' }); return; }

    const { rows: updatedRows } = await client.query(
      `UPDATE vouchers SET is_disabled = TRUE, voided_at = NOW(), voided_by = $1, void_reason = $2
       WHERE id = $3 RETURNING id, code, voided_at`,
      [req.adminUser!.id, reason, voucher.id]
    );

    let ruijieSync: RuijieVoucherSyncResult = {
      synced: false, skipped: true, reason: 'not_attempted', updated: false, reset: false, disabled: false,
    };
    const remote = await findRuijieVoucherByCode(voucher.code);
    if (remote) {
      try {
        ruijieSync = await syncRuijieVoucher(remote, { disabled: true });
      } catch (err: any) {
        await client.query('ROLLBACK').catch(() => undefined);
        res.status(502).json({
          error: `Void not saved: Ruijie Cloud rejected the change — ${err?.message || 'unknown Ruijie error'}`,
        });
        return;
      }
    } else {
      ruijieSync = { synced: false, skipped: true, reason: 'not_found_in_ruijie', updated: false, reset: false, disabled: false };
    }

    // Cut live access immediately: gateway/RADIUS auth requires a future
    // users.session_expires_at, and device bindings must not survive a void.
    await client.query(
      `UPDATE users SET session_expires_at = NOW()
       WHERE UPPER(voucher_code) = UPPER($1) AND session_expires_at > NOW()`,
      [voucher.code]
    );
    await client.query(
      `UPDATE voucher_devices SET is_active = FALSE, unbound_at = NOW(), unbound_by = $1, unbound_reason = 'Voucher voided'
       WHERE voucher_id = $2 AND is_active = TRUE`,
      [req.adminUser!.id, voucher.id]
    );
    await client.query(
      `UPDATE ruijie_vouchers SET pool_status = 'voided'
       WHERE code_no = $1 AND pool_status IN ('available', 'assigned')`,
      [voucher.code]
    );

    // Full sale reversal: stamp every live sale of this voucher voided and
    // unwind handed-over handover totals (pending sales simply drop out of
    // revenue/handover eligibility while voided_at is set).
    const { rows: sales } = await client.query(
      `SELECT id, amount, handover_id, handover_status FROM sales
       WHERE voucher_id = $1 AND voided_at IS NULL FOR UPDATE`,
      [voucher.id]
    );
    let reversedTotal = 0;
    for (const sale of sales) {
      const amount = Number(sale.amount) || 0;
      reversedTotal += amount;
      await client.query(
        `UPDATE sales SET voided_at = NOW(), voided_by = $1 WHERE id = $2`,
        [req.adminUser!.id, sale.id]
      );
      if (sale.handover_id && sale.handover_status === 'handed_over') {
        await client.query(
          `UPDATE cash_handovers
           SET total_amount = GREATEST(total_amount - $1, 0), sale_count = GREATEST(sale_count - 1, 0)
           WHERE id = $2`,
          [amount, sale.handover_id]
        );
      }
    }

    await client.query('COMMIT');
    await recordAuditLog(
      req.adminUser!.id,
      req.adminUser!.fullName,
      'voucher_void',
      'voucher',
      voucher.id,
      `Voided voucher ${voucher.code} · reason: ${reason} · reversed $${reversedTotal.toFixed(2)} (${sales.length} sale(s))` +
        ` · Ruijie ${ruijieSync.disabled ? 'disabled' : `not disabled (${ruijieSync.reason || 'already in sync'})`}`
    );
    res.json({
      id: updatedRows[0].id,
      code: updatedRows[0].code,
      voided_at: updatedRows[0].voided_at,
      void_reason: reason,
      is_disabled: true,
      reversed_sales: sales.map((s: any) => s.id),
      reversed_total: reversedTotal,
      ruijie_sync: ruijieSync,
    });
  } catch (err) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw err;
  } finally {
    client.release();
  }
});

adminRouter.post('/vouchers/:id/unvoid', requirePermission(PERMISSIONS.COMPANY_ADMIN), async (req: Request, res: Response) => {
  const reason = typeof req.body?.reason === 'string' ? req.body.reason.trim().slice(0, 500) : '';

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const voucher = await loadVoidableVoucher(client, req.adminUser!.id, req.adminUser!.role, req.params.id);
    if (!voucher) { await client.query('ROLLBACK'); res.status(404).json({ error: 'Voucher not found' }); return; }
    if (!voucher.voided_at) { await client.query('ROLLBACK'); res.status(409).json({ error: 'Voucher is not voided.' }); return; }

    let ruijieSync: RuijieVoucherSyncResult = {
      synced: false, skipped: true, reason: 'not_attempted', updated: false, reset: false, disabled: false,
    };
    const remote = await findRuijieVoucherByCode(voucher.code);
    if (remote) {
      try {
        ruijieSync = await syncRuijieVoucher(remote, { disabled: false });
      } catch (err: any) {
        await client.query('ROLLBACK').catch(() => undefined);
        res.status(502).json({
          error: `Unvoid not saved: Ruijie Cloud rejected the change — ${err?.message || 'unknown Ruijie error'}`,
        });
        return;
      }
    } else {
      ruijieSync = { synced: false, skipped: true, reason: 'not_found_in_ruijie', updated: false, reset: false, disabled: false };
    }

    const { rows: updatedRows } = await client.query(
      `UPDATE vouchers SET is_disabled = FALSE, voided_at = NULL, voided_by = NULL, void_reason = NULL
       WHERE id = $1 RETURNING id, code`,
      [voucher.id]
    );

    await client.query(
      `UPDATE ruijie_vouchers
       SET pool_status = CASE WHEN payment_id IS NULL THEN 'available' ELSE 'assigned' END
       WHERE code_no = $1 AND pool_status = 'voided'`,
      [voucher.code]
    );

    // Restore the sales void stamped on this voucher and re-add any
    // handed-over amounts to their handover totals (symmetric with void).
    // Live sessions/bindings are deliberately NOT restored.
    const { rows: sales } = await client.query(
      `SELECT id, amount, handover_id, handover_status FROM sales
       WHERE voucher_id = $1 AND voided_at IS NOT NULL FOR UPDATE`,
      [voucher.id]
    );
    let restoredTotal = 0;
    for (const sale of sales) {
      const amount = Number(sale.amount) || 0;
      restoredTotal += amount;
      await client.query(
        `UPDATE sales SET voided_at = NULL, voided_by = NULL WHERE id = $1`,
        [sale.id]
      );
      if (sale.handover_id && sale.handover_status === 'handed_over') {
        await client.query(
          `UPDATE cash_handovers
           SET total_amount = total_amount + $1, sale_count = sale_count + 1
           WHERE id = $2`,
          [amount, sale.handover_id]
        );
      }
    }

    await client.query('COMMIT');
    await recordAuditLog(
      req.adminUser!.id,
      req.adminUser!.fullName,
      'voucher_unvoid',
      'voucher',
      voucher.id,
      `Unvoided voucher ${voucher.code}${reason ? ` · reason: ${reason}` : ''} · restored $${restoredTotal.toFixed(2)} (${sales.length} sale(s))` +
        ` · Ruijie ${ruijieSync.disabled ? 'toggled' : `not toggled (${ruijieSync.reason || 'already in sync'})`}`
    );
    res.json({
      id: updatedRows[0].id,
      code: updatedRows[0].code,
      voided_at: null,
      is_disabled: false,
      restored_sales: sales.map((s: any) => s.id),
      restored_total: restoredTotal,
      ruijie_sync: ruijieSync,
    });
  } catch (err) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw err;
  } finally {
    client.release();
  }
});

// ── Staff Sales (any role — staff see own sales) ──

// The ledger is the source of truth: one voucher can produce a `new` sale and
// any number of `renewal` sales, each on its own date. Reading vouchers here
// hid every renewal on a voucher created before the selected range, and showed
// the voucher's creation date instead of the actual sale date. `sold_at` is the
// sale date; `voucher_created_at` is kept separate and never substituted.
adminRouter.get('/my-sales', async (req: Request, res: Response) => {
  const { rows } = await pool.query(
    `SELECT s.id,
            s.voucher_id,
            s.voucher_code AS code,
            s.amount,
            s.amount AS price_amount,
            s.currency,
            s.payment_method,
            s.payment_reference,
            s.sale_type,
            s.sold_at,
            s.sold_at AS created_at,
            s.handover_status,
            s.voided_at,
            s.payment_status,
            s.paid_at,
            s.payment_note,
            v.package_tier,
            v.duration_min,
            v.used_count,
            v.max_uses,
            v.holder_name,
            v.holder_phone,
            v.created_at AS voucher_created_at,
            v.expires_at,
            v.batch_id,
            v.batch_index,
            v.batch_count,
            a.full_name AS sold_by_name
       FROM sales s
       LEFT JOIN vouchers v ON v.id = s.voucher_id
       LEFT JOIN admin_users a ON a.id = s.sold_by AND a.deleted_at IS NULL
      WHERE s.sold_by = $1
      ORDER BY s.sold_at DESC`,
    [req.adminUser!.id]
  );
  // Voided sales stay listed (marked) for accountability but never count
  // toward the seller's totals — the sale was reversed in full. Pending-payment
  // (credit) sales are also listed for visibility, but count as revenue only
  // once payment_status becomes 'paid'.
  const liveRows = rows.filter((r: any) => !r.voided_at);
  const paidRows = liveRows.filter((r: any) => !r.payment_status || r.payment_status === 'paid');
  const pendingRows = liveRows.filter((r: any) => r.payment_status === 'pending_payment');
  const totalAmount = paidRows.reduce((sum: number, r: any) => sum + (Number(r.amount) || 0), 0);
  const totalSales = paidRows.length;
  const totalNewSales = paidRows.filter((r: any) => r.sale_type !== 'renewal').length;
  const totalRenewals = paidRows.filter((r: any) => r.sale_type === 'renewal').length;
  res.json({
    sales: rows,
    totalAmount,
    totalSales,
    totalNewSales,
    totalRenewals,
    pendingCount: pendingRows.length,
    pendingAmount: pendingRows.reduce((sum: number, r: any) => sum + (Number(r.amount) || 0), 0),
    currency: rows[0]?.currency || 'USD',
  });
});


// ── Monthly revenue target (canonical) ──
//
// GET  /api/admin/revenue-target  → any authenticated admin (progress widgets)
// POST /api/admin/revenue-target  → COMPANY_ADMIN (CEO / Manager) only
// PUT  /api/admin/revenue-target  → alias of POST, so both verbs work
//
// Stored additively in `settings`; `/api/admin/reports/revenue-target` keeps
// working as an alias and shares the same service helpers.

adminRouter.get('/revenue-target', async (_req: Request, res: Response) => {
  res.json(await loadRevenueTarget());
});

const saveRevenueTargetHandler = async (req: Request, res: Response) => {
  const parsed = parseRevenueTarget((req.body ?? {}).target);
  if (!parsed.ok) {
    res.status(400).json({ error: parsed.error });
    return;
  }
  const actor = req.adminUser;
  const actorName = String(actor?.fullName || actor?.email || 'admin');
  res.json({ ok: true, ...(await saveRevenueTarget(parsed.value, actorName)) });
};

adminRouter.post(
  '/revenue-target',
  requirePermission(PERMISSIONS.COMPANY_ADMIN),
  saveRevenueTargetHandler
);
adminRouter.put(
  '/revenue-target',
  requirePermission(PERMISSIONS.COMPANY_ADMIN),
  saveRevenueTargetHandler
);

// ── Shared Sales Excel Builder (neon purple theme) ──

const DPB = 'FF2D1B69';   // dark purple-blue (header bg)
const NP = 'FFA855F7';     // neon purple (accent)
const LP = 'FFF3E8FF';     // light purple (alt rows)
const RD = 'FFB91C1C';     // red (total row bg)
const NV = 'FF000080';     // navy blue (title)
const WH = 'FFFFFFFF';     // white

async function loadCompany(): Promise<any | null> {
  const { rows } = await pool.query('SELECT * FROM companies ORDER BY created_at LIMIT 1');
  return rows[0] || null;
}

async function sendStyledSalesExcel(
  res: Response,
  rows: any[],
  opts: {
    sheetName: string;
    columns: { header: string; width: number }[];
    subtitle: string | null;
    mapRow: (r: any) => (string | number)[];
    fileName: string;
    /** Total row value; defaults to summing all row price_amount values. */
    totalAmount?: number;
  }
): Promise<void> {
  const { sheetName, columns, subtitle, mapRow, fileName } = opts;
  const colCount = columns.length;
  const lastCol = String.fromCharCode(64 + colCount);
  const company = (await loadCompany()) || {};
  const brandName = (company?.name as string) || 'Preyone';

  const wb = new ExcelJS.Workbook();
  wb.creator = company?.name || 'Preyone Network';
  const ws = wb.addWorksheet(sheetName);
  ws.columns = columns;

  // Clear row 1 auto-headers from column defs (we set headers at row ~11-12)
  for (let i = 1; i <= colCount; i++) ws.getRow(1).getCell(i).value = '';

  // White fill on rows 1-11, cols A-E to hide grid lines in the header area
  for (let r = 1; r <= 11; r++) {
    for (let c = 1; c <= 5; c++) {
      ws.getRow(r).getCell(c).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFFFFFF' } };
    }
  }

  // Logo — left edge, 16:9 ratio preserved
  let logoFile = 'staff-excel-preyonelogo.png';
  if (company?.logo_path && !/^https?:/.test(company.logo_path)) {
    const cand = path.join(__dirname, '..', '..', 'public', 'images', company.logo_path);
    if (fs.existsSync(cand)) logoFile = company.logo_path;
  }
  const logoPath = path.join(__dirname, '..', '..', 'public', 'images', logoFile);
  if (fs.existsSync(logoPath)) {
    const logoImg = wb.addImage({ filename: logoPath, extension: 'png' });
    ws.addImage(logoImg, { tl: { col: 0, row: 0 }, ext: { width: 320, height: 180 } });
  }

  // Freeze rows 1-12 (logo through header) so they stay visible when scrolling
  ws.views = [{ state: 'frozen', ySplit: 12 }];

  // 3 blank rows between logo and heading
  for (let i = 5; i <= 7; i++) ws.getRow(i).height = 15;

  // Title — Copperplate Gothic, navy blue
  ws.mergeCells(`A8:${lastCol}8`);
  ws.getCell('A8').value = brandName;
  ws.getCell('A8').font = { name: 'Copperplate Gothic', size: 18, bold: true, color: { argb: NV } };

  // Subtitle
  let r = 9;
  const sub = subtitle || (company?.tagline as string) || null;
  if (sub) {
    ws.mergeCells(`A${r}:${lastCol}${r}`);
    ws.getCell(`A${r}`).value = sub;
    ws.getCell(`A${r}`).font = { name: 'Calibri', size: 12, color: { argb: DPB } };
    r++;
  }

  // Date
  ws.mergeCells(`A${r}:${lastCol}${r}`);
  ws.getCell(`A${r}`).value = `Generated: ${new Date().toLocaleString()}`;
  ws.getCell(`A${r}`).font = { name: 'Calibri', size: 10, italic: true, color: { argb: DPB } };
  r++;

  const contact = [company?.support_phone, company?.website, company?.email].filter(Boolean).join('  ·  ');
  if (contact) {
    ws.mergeCells(`A${r}:${lastCol}${r}`);
    ws.getCell(`A${r}`).value = contact;
    ws.getCell(`A${r}`).font = { name: 'Calibri', size: 9, italic: true, color: { argb: NP } };
    r++;
  }
  if (company?.address) {
    ws.mergeCells(`A${r}:${lastCol}${r}`);
    ws.getCell(`A${r}`).value = company.address;
    ws.getCell(`A${r}`).font = { name: 'Calibri', size: 9, italic: true, color: { argb: NP } };
    r++;
  }

  const hrRow = r + 1;
  ws.views = [{ state: 'frozen', ySplit: hrRow }];
  const hr = ws.getRow(hrRow);
  hr.values = columns.map(c => c.header);
  hr.height = 38;
  for (let i = 1; i <= colCount; i++) {
    const c = hr.getCell(i);
    c.font = { name: 'Calibri', size: 13, bold: true, color: { argb: WH } };
    c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: DPB } };
    c.border = { top: { style: 'thin', color: { argb: DPB } }, bottom: { style: 'medium', color: { argb: NP } }, left: { style: 'thin', color: { argb: DPB } }, right: { style: 'thin', color: { argb: DPB } } };
    c.alignment = { horizontal: 'center', vertical: 'middle' };
  }

  // Data rows
  const priceIdx = columns.findIndex(c => c.header.startsWith('Price (')) + 1;
  if (priceIdx > 0) hr.getCell(priceIdx).value = `Price (${(company?.currency as string) || 'USD'})`;
  let rowNum = hrRow + 1;
  for (const r of rows) {
    const dRow = ws.getRow(rowNum);
    const isAlt = rowNum % 2 === 0;
    dRow.values = mapRow(r);
    dRow.height = 22;
    for (let i = 1; i <= colCount; i++) {
      const c = dRow.getCell(i);
      c.font = { name: 'Calibri', size: 10, color: { argb: isAlt ? DPB : DPB } };
      if (isAlt) {
        c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: LP } };
      }
      c.border = { top: { style: 'thin', color: { argb: 'FFE9D5FF' } }, bottom: { style: 'thin', color: { argb: 'FFE9D5FF' } }, left: { style: 'thin', color: { argb: 'FFE9D5FF' } }, right: { style: 'thin', color: { argb: 'FFE9D5FF' } } };
      c.alignment = { horizontal: 'center', vertical: 'middle' };
    }
    dRow.getCell(1).font = { name: 'Consolas', size: 10, color: { argb: NP }, bold: true };
    if (priceIdx > 0) {
      dRow.getCell(priceIdx).font = { name: 'Calibri', size: 10, bold: true, color: { argb: DPB } };
    }
    rowNum++;
  }

  // Total row — red bg, white bold, larger. Callers can pass a collected-only
  // amount (excluding pending_payment rows) so credit sales never inflate it.
  const totalAmount = opts.totalAmount != null
    ? opts.totalAmount
    : rows.reduce((s: number, r: any) => s + (parseFloat(r.price_amount) || 0), 0);
  const totalRow = ws.getRow(rowNum);
  totalRow.height = 36;
  totalRow.getCell(1).value = '';
  totalRow.getCell(2).value = 'TOTAL';
  if (priceIdx > 0) totalRow.getCell(priceIdx).value = totalAmount.toFixed(2);
  const usesIdx = columns.findIndex(c => c.header === 'Uses') + 1;
  if (usesIdx > 0) totalRow.getCell(usesIdx).value = `${rows.length} sale(s)`;
  for (let i = 1; i <= colCount; i++) {
    if (totalRow.getCell(i).value == null) totalRow.getCell(i).value = '';
    const c = totalRow.getCell(i);
    c.font = { name: 'Calibri', size: 12, bold: true, color: { argb: WH } };
    c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: RD } };
    c.border = { top: { style: 'medium', color: { argb: 'FF7F1D1D' } }, bottom: { style: 'medium', color: { argb: 'FF7F1D1D' } }, left: { style: 'thin', color: { argb: RD } }, right: { style: 'thin', color: { argb: RD } } };
    c.alignment = { horizontal: 'center', vertical: 'middle' };
  }
  totalRow.getCell(2).font = { name: 'Calibri', size: 12, bold: true, color: { argb: WH } };
  if (priceIdx > 0) totalRow.getCell(priceIdx).font = { name: 'Calibri', size: 14, bold: true, color: { argb: WH } };

  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  const brandFile = brandName.replace(/[^A-Za-z0-9 _-]/g, '').replace(/\s+/g, '_') || 'Preyone';
  const finalName = (fileName as string).replace(/^Preyone/, brandFile);
  res.setHeader('Content-Disposition', `attachment; filename="${finalName}"`);
  await wb.xlsx.write(res);
  res.end();
}

// ── My Sales Export (Excel) ──

adminRouter.get('/my-sales/export', async (req: Request, res: Response) => {
  try {
    const { rows } = await pool.query(
      `SELECT s.id,
              s.voucher_code AS code,
              s.amount,
              s.currency,
              s.sale_type,
              s.sold_at,
              s.payment_method,
              s.payment_reference,
              s.handover_status,
              s.payment_status,
              s.paid_at,
              v.package_tier,
              v.used_count,
              v.max_uses,
              v.created_at AS voucher_created_at
         FROM sales s
         LEFT JOIN vouchers v ON v.id = s.voucher_id
        WHERE s.sold_by = $1 AND s.voided_at IS NULL
        ORDER BY s.sold_at DESC`,
      [req.adminUser!.id]
    );
    await sendStyledSalesExcel(res, rows, {
      sheetName: 'My Sales',
      columns: [
        { header: 'Sold At', width: 22 },
        { header: 'Type', width: 12 },
        { header: 'Code', width: 18 },
        { header: 'Package', width: 22 },
        { header: 'Amount (USD)', width: 16 },
        { header: 'Paid Via', width: 14 },
        { header: 'Payment', width: 16 },
        { header: 'Reference', width: 22 },
        { header: 'Handover', width: 14 },
        { header: 'Uses', width: 12 },
      ],
      subtitle: `Staff: ${req.adminUser!.fullName}`,
      mapRow: (r: any) => [
        r.sold_at ? new Date(r.sold_at).toLocaleString() : '',
        r.sale_type === 'renewal' ? 'Renewal' : 'New',
        r.code || '',
        r.package_tier || '',
        Number(r.amount || 0).toFixed(2),
        r.payment_method || 'Cash',
        r.payment_status === 'pending_payment' ? 'Pending payment' : 'Paid',
        r.payment_reference || '',
        r.handover_status || 'pending',
        `${r.used_count || 0}/${r.max_uses || 1}`,
      ],
      totalAmount: rows
        .filter((r: any) => !r.voided_at && (!r.payment_status || r.payment_status === 'paid'))
        .reduce((s: number, r: any) => s + (Number(r.amount) || 0), 0),
      fileName: `Preyone_Sales_${req.adminUser!.fullName.replace(/\s+/g, '_')}.xlsx`,
    });
  } catch (err: any) {
    console.error('Export error:', err.message, err.stack);
    res.status(500).json({ error: 'Export failed: ' + err.message });
  }
});

// ── Staff Sales Aggregated (CEO/Manager only) ──
//
// Sales are attributed by `vouchers.sold_by`, which can be any admin account —
// including the CEO and company admins. The earlier `role IN ('Staff','Manager')`
// filter silently dropped every CEO sale (204 vouchers / $512.14 in production),
// so every role that can sell is included here.

const SELLING_ROLES = `('Staff', 'Manager', 'CEO', 'COMPANY_ADMIN', 'SUPER_ADMIN')`;

adminRouter.get('/staff-sales', requirePermission(PERMISSIONS.COMPANY_ADMIN), async (_req: Request, res: Response) => {
  const { rows: staffSummary } = await pool.query(`
    SELECT a.id, a.full_name, a.role,
           COUNT(s.id)::int AS total_sales,
           COALESCE(SUM(s.amount), 0)::float AS total_amount,
           COALESCE(sc.commission_pct, 0)::float AS commission_pct,
           ROUND(COALESCE(SUM(COALESCE(s.commission_base_amount, s.final_price, s.amount)), 0) * COALESCE(sc.commission_pct, 0) / 100.0, 2)::float AS commission_due
    FROM admin_users a
    INNER JOIN sales s ON s.sold_by = a.id AND s.voided_at IS NULL
      AND (s.payment_status IS NULL OR s.payment_status = 'paid')
    LEFT JOIN staff_commissions sc ON sc.staff_id = a.id
    WHERE a.role IN ${SELLING_ROLES} AND a.deleted_at IS NULL
    GROUP BY a.id, a.full_name, a.role, sc.commission_pct
    ORDER BY total_amount DESC
  `);
  const { rows: allSales } = await pool.query(`
    SELECT s.id, s.voucher_id, s.voucher_code AS code, v.package_tier,
           s.amount, s.amount AS price_amount, s.currency, s.sale_type,
           s.sold_at, s.sold_at AS created_at, s.payment_method, s.payment_reference,
           s.handover_status, s.voided_at, s.payment_status, s.paid_at, s.payment_note,
           v.used_count, v.max_uses, v.created_at AS voucher_created_at,
           v.batch_id, v.batch_index, v.batch_count,
           s.sold_by, a.full_name AS sold_by_name, a.role AS sold_by_role
    FROM sales s
    LEFT JOIN vouchers v ON v.id = s.voucher_id
    LEFT JOIN admin_users a ON a.id = s.sold_by AND a.deleted_at IS NULL
    WHERE s.sold_by IS NOT NULL
    ORDER BY s.sold_at DESC
    LIMIT 500
  `);
  const { rows: dailyBreakdown } = await pool.query(`
    SELECT DATE(s.sold_at) AS sale_date, a.full_name, a.role,
           COUNT(s.id)::int AS sales_count,
           COALESCE(SUM(s.amount), 0)::float AS total_amount
    FROM sales s
    INNER JOIN admin_users a ON a.id = s.sold_by AND a.deleted_at IS NULL
    WHERE a.role IN ${SELLING_ROLES} AND s.voided_at IS NULL
      AND (s.payment_status IS NULL OR s.payment_status = 'paid')
    GROUP BY DATE(s.sold_at), a.full_name, a.role
    ORDER BY sale_date DESC, a.full_name ASC
    LIMIT 365
  `);

  const totals = staffSummary.reduce(
    (acc: { sales: number; amount: number; commissionDue: number }, row: any) => {
      acc.sales += Number(row.total_sales) || 0;
      acc.amount += Number(row.total_amount) || 0;
      acc.commissionDue += Number(row.commission_due) || 0;
      return acc;
    },
    { sales: 0, amount: 0, commissionDue: 0 }
  );

  res.json({ staffSummary, allSales, dailyBreakdown, totals });
});

// ── All Staff Sales Export (Excel, CEO/Manager only) ──

adminRouter.get('/staff-sales/export', requirePermission(PERMISSIONS.COMPANY_ADMIN), async (req: Request, res: Response) => {
  try {
    const { rows } = await pool.query(
      `SELECT s.id, s.voucher_code AS code, s.amount, s.currency, s.sale_type,
              s.sold_at, s.payment_method, s.handover_status, s.payment_status,
              v.package_tier, v.used_count, v.max_uses,
              s.sold_by, a.full_name AS sold_by_name
         FROM sales s
         LEFT JOIN vouchers v ON v.id = s.voucher_id
         LEFT JOIN admin_users a ON a.id = s.sold_by AND a.deleted_at IS NULL
        WHERE s.sold_by IS NOT NULL AND s.voided_at IS NULL
        ORDER BY s.sold_at DESC`
    );
    await sendStyledSalesExcel(res, rows, {
      sheetName: 'Staff Sales',
      columns: [
        { header: 'Sold At', width: 22 },
        { header: 'Type', width: 12 },
        { header: 'Code', width: 18 },
        { header: 'Package', width: 22 },
        { header: 'Amount (USD)', width: 16 },
        { header: 'Paid Via', width: 14 },
        { header: 'Payment', width: 16 },
        { header: 'Handover', width: 14 },
        { header: 'Uses', width: 12 },
        { header: 'Sold By', width: 20 },
      ],
      subtitle: 'All Staff Sales',
      mapRow: (r: any) => [
        r.sold_at ? new Date(r.sold_at).toLocaleString() : '',
        r.sale_type === 'renewal' ? 'Renewal' : 'New',
        r.code || '',
        r.package_tier || '',
        Number(r.amount || 0).toFixed(2),
        r.payment_method || 'Cash',
        r.payment_status === 'pending_payment' ? 'Pending payment' : 'Paid',
        r.handover_status || 'pending',
        `${r.used_count || 0}/${r.max_uses || 1}`,
        r.sold_by_name || '—',
      ],
      totalAmount: rows
        .filter((r: any) => !r.payment_status || r.payment_status === 'paid')
        .reduce((s: number, r: any) => s + (Number(r.amount) || 0), 0),
      fileName: 'Preyone_All_Staff_Sales.xlsx',
    });
  } catch (err: any) {
    console.error('Staff export error:', err.message, err.stack);
    res.status(500).json({ error: 'Export failed: ' + err.message });
  }
});

// ── Per-Staff Sales Export (Excel, CEO/Manager only) ──

adminRouter.get('/staff-sales/export/:staffId', requirePermission(PERMISSIONS.COMPANY_ADMIN), async (req: Request, res: Response) => {
  try {
    const { staffId } = req.params;
    const { rows: staffRows } = await pool.query(
      'SELECT full_name FROM admin_users WHERE id = $1 AND deleted_at IS NULL', [staffId]
    );
    if (!staffRows.length) {
      res.status(404).json({ error: 'Staff not found' });
      return;
    }
    const staffName = staffRows[0].full_name;
    const { rows } = await pool.query(
      `SELECT s.id, s.voucher_code AS code, s.amount, s.currency, s.sale_type,
              s.sold_at, s.payment_method, s.handover_status, s.payment_status,
              v.package_tier, v.used_count, v.max_uses,
              s.sold_by, a.full_name AS sold_by_name
         FROM sales s
         LEFT JOIN vouchers v ON v.id = s.voucher_id
         LEFT JOIN admin_users a ON a.id = s.sold_by AND a.deleted_at IS NULL
        WHERE s.sold_by = $1 AND s.voided_at IS NULL
        ORDER BY s.sold_at DESC`,
      [staffId]
    );
    await sendStyledSalesExcel(res, rows, {
      sheetName: staffName,
      columns: [
        { header: 'Sold At', width: 22 },
        { header: 'Type', width: 12 },
        { header: 'Code', width: 18 },
        { header: 'Package', width: 22 },
        { header: 'Amount (USD)', width: 16 },
        { header: 'Paid Via', width: 14 },
        { header: 'Payment', width: 16 },
        { header: 'Handover', width: 14 },
        { header: 'Uses', width: 12 },
      ],
      subtitle: `Staff: ${staffName}`,
      mapRow: (r: any) => [
        r.sold_at ? new Date(r.sold_at).toLocaleString() : '',
        r.sale_type === 'renewal' ? 'Renewal' : 'New',
        r.code || '',
        r.package_tier || '',
        Number(r.amount || 0).toFixed(2),
        r.payment_method || 'Cash',
        r.payment_status === 'pending_payment' ? 'Pending payment' : 'Paid',
        r.handover_status || 'pending',
        `${r.used_count || 0}/${r.max_uses || 1}`,
      ],
      totalAmount: rows
        .filter((r: any) => !r.payment_status || r.payment_status === 'paid')
        .reduce((s: number, r: any) => s + (Number(r.amount) || 0), 0),
      fileName: `Preyone_Sales_${staffName.replace(/\s+/g, '_')}.xlsx`,
    });
  } catch (err: any) {
    console.error('Per-staff export error:', err.message, err.stack);
    res.status(500).json({ error: 'Export failed: ' + err.message });
  }
});

adminRouter.get('/admin-users', requirePermission(PERMISSIONS.COMPANY_ADMIN), async (_req: Request, res: Response) => {
  const { rows } = await pool.query(
    'SELECT id, full_name, email, phone, role, created_at FROM admin_users WHERE deleted_at IS NULL ORDER BY created_at DESC'
  );
  res.json(rows);
});

// ── Consolidated Dashboard (cached 30s) ──

const dashboardCache: { data: any; expiresAt: number } = { data: null, expiresAt: 0 };

adminRouter.get('/dashboard', requirePermission(PERMISSIONS.COMPANY_ADMIN), async (_req: Request, res: Response) => {
  if (Date.now() < dashboardCache.expiresAt && dashboardCache.data) {
    res.json(dashboardCache.data);
    return;
  }
  try {
    const { rows: totalUsers } = await pool.query(`SELECT COUNT(*)::int AS count FROM users`);
    const { rows: vouchersCreated } = await pool.query(`SELECT COUNT(*)::int AS count FROM vouchers`);
    const { rows: vouchersUsed } = await pool.query(`SELECT COUNT(*)::int AS count FROM vouchers WHERE used_count > 0`);
    const PAID = `(payment_status IS NULL OR payment_status = 'paid')`;
    const { rows: totalRevenueR } = await pool.query(`SELECT COALESCE(SUM(amount), 0)::float AS total FROM sales WHERE voided_at IS NULL AND ${PAID}`);
    const { rows: pendingPayments } = await pool.query(`SELECT COUNT(*)::int AS count, COALESCE(SUM(amount), 0)::float AS total FROM transactions WHERE status = 'pending'`);
    const { rows: pendingCredit } = await pool.query(`SELECT COUNT(*)::int AS count, COALESCE(SUM(amount), 0)::float AS total FROM sales WHERE payment_status = 'pending_payment' AND voided_at IS NULL`);
    const { rows: activeSessions } = await pool.query(`SELECT COUNT(*)::int AS count FROM users WHERE session_expires_at > NOW()`);
    const { rows: dailyR } = await pool.query(`SELECT COALESCE(SUM(amount), 0)::float AS amount, COUNT(*)::int AS count FROM sales WHERE sold_at >= CURRENT_DATE AND voided_at IS NULL AND ${PAID}`);
    const { rows: weeklyR } = await pool.query(`SELECT COALESCE(SUM(amount), 0)::float AS amount, COUNT(*)::int AS count FROM sales WHERE sold_at >= DATE_TRUNC('week', CURRENT_DATE) AND voided_at IS NULL AND ${PAID}`);
    const { rows: monthlyR } = await pool.query(`SELECT COALESCE(SUM(amount), 0)::float AS amount, COUNT(*)::int AS count FROM sales WHERE sold_at >= DATE_TRUNC('month', CURRENT_DATE) AND voided_at IS NULL AND ${PAID}`);
    const { rows: dailySales } = await pool.query(`SELECT DATE(sold_at) AS day, COALESCE(SUM(amount),0)::float AS revenue, COUNT(*)::int AS count FROM sales WHERE sold_at >= NOW() - INTERVAL '14 days' AND voided_at IS NULL AND ${PAID} GROUP BY DATE(sold_at) ORDER BY day`);
    const { rows: dailySignups } = await pool.query(`SELECT DATE(created_at) AS day, COUNT(*)::int AS count FROM users WHERE created_at >= NOW() - INTERVAL '14 days' GROUP BY DATE(created_at) ORDER BY day`);
    const { rows: byTier } = await pool.query(`SELECT v.package_tier, COUNT(s.id)::int AS count, COALESCE(SUM(s.amount),0)::float AS total FROM sales s JOIN vouchers v ON v.id = s.voucher_id WHERE v.package_tier IS NOT NULL AND s.amount > 0 AND s.voided_at IS NULL AND (s.payment_status IS NULL OR s.payment_status = 'paid') GROUP BY v.package_tier ORDER BY total DESC`);
    const { rows: recentSales } = await pool.query(`SELECT s.voucher_code, s.amount, s.currency, s.sold_by_name, s.sold_at, s.voided_at FROM sales s WHERE s.voided_at IS NULL AND (s.payment_status IS NULL OR s.payment_status = 'paid') ORDER BY s.sold_at DESC LIMIT 10`);
    const { rows: [activeVouchers] } = await pool.query(`SELECT COUNT(*)::int AS count FROM vouchers WHERE expires_at > NOW() AND used_count > 0`);
    const { rows: [dataToday] } = await pool.query(`SELECT COALESCE(SUM(data_used_bytes), 0)::bigint AS total_bytes FROM wispr_profiles WHERE session_start >= CURRENT_DATE`);
    const { rows: [fupCount] } = await pool.query(`SELECT COUNT(*)::int AS count FROM wispr_profiles WHERE data_quota_bytes > 0 AND data_used_bytes >= data_quota_bytes AND session_end IS NULL`);
    const { rows: sales24h } = await pool.query(`SELECT h.hour, COALESCE(s.count, 0)::int AS count, COALESCE(s.revenue, 0)::float AS revenue FROM (SELECT generate_series(DATE_TRUNC('hour', NOW() - INTERVAL '23 hours'), DATE_TRUNC('hour', NOW()), INTERVAL '1 hour') AS hour) h LEFT JOIN (SELECT DATE_TRUNC('hour', sold_at) AS hour, COUNT(*)::int AS count, COALESCE(SUM(amount),0)::float AS revenue FROM sales WHERE sold_at >= NOW() - INTERVAL '24 hours' AND voided_at IS NULL AND (payment_status IS NULL OR payment_status = 'paid') GROUP BY DATE_TRUNC('hour', sold_at)) s ON h.hour = s.hour ORDER BY h.hour`);
    const { rows: [apStatus] } = await pool.query(`SELECT COUNT(*)::int AS total, COUNT(*) FILTER (WHERE status = 'online')::int AS online FROM ap_devices`);

    const daily = dailyR[0] || { amount: 0, count: 0 };
    const weekly = weeklyR[0] || { amount: 0, count: 0 };
    const monthly = monthlyR[0] || { amount: 0, count: 0 };

    const result = {
      metrics: {
        totalUsers: totalUsers[0]?.count ?? 0,
        vouchersCreated: vouchersCreated[0]?.count ?? 0,
        vouchersUsed: vouchersUsed[0]?.count ?? 0,
        totalRevenue: totalRevenueR[0]?.total ?? 0,
        activeSessions: activeSessions[0]?.count ?? 0,
        pendingPayments: { count: pendingPayments[0]?.count ?? 0, total: pendingPayments[0]?.total ?? 0 },
        pendingCreditPayments: { count: pendingCredit[0]?.count ?? 0, total: pendingCredit[0]?.total ?? 0 },
        activeVouchers: activeVouchers?.count ?? 0,
        dataConsumedToday: dataToday?.total_bytes ?? 0,
        fupTriggered: fupCount?.count ?? 0,
        apOnline: apStatus?.online ?? 0,
        apTotal: apStatus?.total ?? 0,
      },
      sales: { daily, weekly, monthly },
      charts: { dailySales, dailySignups },
      sales24h,
      byTier,
      recentSales,
    };
    dashboardCache.data = result;
    dashboardCache.expiresAt = Date.now() + 30000;
    res.json(result);
  } catch (err: any) {
    console.error('Dashboard endpoint error:', err.message, err.query);
    if (dashboardCache.data) {
      res.json(dashboardCache.data);
      return;
    }
    res.status(500).json({ error: 'Dashboard query failed' });
  }
});

// ── UltraNet WiFi sector dashboard ─────────────────────────────────
// Aggregates ACCESS-POINT / gateway / captive-portal session state ONLY.
// No transit or POS tables are read here (sector isolation).
adminRouter.get('/dashboard/wifi', async (_req: Request, res: Response) => {
  try {
    const [apRes, gwRes, clientRes, voucherRes, logRes, redemptionRes] = await Promise.all([
      pool.query(
        `SELECT name, model, mac_address, ip_address, location, status,
                firmware_version, uptime_seconds, clients_count, last_seen
         FROM ap_devices ORDER BY name`
      ),
      pool.query(
        `SELECT dev_model,
                COUNT(*) FILTER (WHERE last_seen >= NOW() - interval '3 minutes')::int AS online,
                COUNT(*)::int AS total
         FROM gateway_heartbeats GROUP BY dev_model ORDER BY total DESC`
      ),
      pool.query(
        `SELECT u.id AS user_id, u.full_name, u.mac_address, u.ip_address,
                u.created_at AS connected_at, u.session_expires_at,
                u.voucher_code, u.user_agent, v.package_tier,
                wp.bandwidth_up_kbps, wp.bandwidth_down_kbps,
                wp.data_used_bytes, wp.data_quota_bytes, wp.session_start
         FROM users u
         LEFT JOIN vouchers v ON UPPER(u.voucher_code) = UPPER(v.code)
         LEFT JOIN LATERAL (
           SELECT bandwidth_up_kbps, bandwidth_down_kbps, data_used_bytes,
                  data_quota_bytes, session_start
           FROM wispr_profiles wp2
           WHERE wp2.user_id = u.id AND wp2.session_end IS NULL
           ORDER BY wp2.session_start DESC LIMIT 1
         ) wp ON TRUE
         WHERE u.session_expires_at > NOW()
         ORDER BY wp.session_start DESC NULLS LAST
         LIMIT 200`
      ),
      pool.query(
        `SELECT
           (SELECT COUNT(*)::int FROM users WHERE session_expires_at > NOW()) AS active_sessions,
           (SELECT COUNT(DISTINCT voucher_code)::int FROM users WHERE session_expires_at > NOW() AND voucher_code IS NOT NULL) AS active_vouchers,
           (SELECT COUNT(*)::int FROM voucher_redemptions WHERE created_at >= date_trunc('day', NOW())) AS redeemed_today,
           (SELECT COUNT(*)::int FROM vouchers WHERE created_at >= date_trunc('day', NOW()) AND deleted_at IS NULL) AS created_today,
           (SELECT COUNT(*)::int FROM voucher_approvals WHERE status = 'pending') AS pending_approvals,
           (SELECT COUNT(*)::int FROM access_log WHERE created_at >= date_trunc('day', NOW())) AS connections_today,
           (SELECT COUNT(*)::int FROM users WHERE created_at >= date_trunc('day', NOW())) AS signups_today,
           (SELECT COUNT(*)::int FROM access_log WHERE event = 'radius_accept' AND created_at >= date_trunc('day', NOW())) AS auth_accepts,
           (SELECT COUNT(*)::int FROM access_log WHERE event = 'radius_reject' AND created_at >= date_trunc('day', NOW())) AS auth_rejects`
      ),
      pool.query(
        `SELECT al.id, al.event, al.mac_address, al.ip_address, al.detail,
                al.created_at, u.voucher_code
         FROM access_log al
         LEFT JOIN users u ON u.id = al.user_id
         ORDER BY al.created_at DESC LIMIT 25`
      ),
      pool.query(
        `SELECT vr.voucher_code, vr.full_name AS redeemed_by, vr.mac_address,
                vr.ip_address, vr.created_at AS redeemed_at,
                u.full_name AS holder_name, u.alias, u.phone, u.user_agent,
                v.package_tier, v.price_amount
         FROM voucher_redemptions vr
         LEFT JOIN users u ON u.id = vr.user_id
         LEFT JOIN vouchers v ON v.id = vr.voucher_id
         ORDER BY vr.created_at DESC LIMIT 50`
      ),
    ]);

    const aps = apRes.rows;
    const vouchers = voucherRes.rows[0] || {};
    // Real RADIUS decisions today (recorded by the gateway auth routes into
    // access_log) — the dashboard's Auth Success tile is computed from these,
    // not a redeemed/connections proxy.
    const authAccepts = Number(vouchers.auth_accepts) || 0;
    const authRejects = Number(vouchers.auth_rejects) || 0;
    const authRate = authAccepts + authRejects > 0
      ? Math.round((authAccepts / (authAccepts + authRejects)) * 100)
      : 0;

    res.json({
      aps: {
        total: aps.length,
        online: aps.filter((a: any) => a.status === 'online').length,
        offline: aps.filter((a: any) => a.status === 'offline').length,
        clients: aps.reduce((s: number, a: any) => s + (a.clients_count || 0), 0),
        gateways: { total: gwRes.rows.reduce((s: number, g: any) => s + g.total, 0), online: gwRes.rows.reduce((s: number, g: any) => s + g.online, 0), byModel: gwRes.rows },
      },
      apsList: aps,
      clients: clientRes.rows,
      vouchers: {
        activeSessions: vouchers.active_sessions || 0,
        activeVouchers: vouchers.active_vouchers || 0,
        redeemedToday: vouchers.redeemed_today || 0,
        createdToday: vouchers.created_today || 0,
        pendingApprovals: vouchers.pending_approvals || 0,
        connectionsToday: vouchers.connections_today || 0,
        signupsToday: vouchers.signups_today || 0,
        authSuccessRate: authRate,
        authAccepts,
        authRejects,
      },
      connectionLog: logRes.rows,
      voucherUsage: redemptionRes.rows,
    });
  } catch (err: any) {
    console.error('WiFi dashboard error:', err.message, err.query);
    res.status(500).json({ error: 'WiFi dashboard query failed' });
  }
});

// Unified EcoCash ledger: one row per money movement, whatever table it landed
// in. Revenue used to read `transactions` only, so rejected checkouts (which
// never create a transaction) and gateway failures were invisible.
const ECO_LEDGER_CTE = `
  WITH eco_ledger AS (
    -- Voucher purchases that made it as far as a transaction row.
    SELECT
      'transaction'::text          AS source,
      t.id::text                   AS id,
      t.created_at                 AS created_at,
      t.completed_at               AS completed_at,
      t.package_tier               AS tier,
      t.amount::float              AS amount,
      t.currency                   AS currency,
      t.payment_method             AS method,
      t.status::text               AS status,
      t.voucher_code               AS voucher_code,
      COALESCE(p.pesepay_reference, p.merchant_reference) AS reference,
      p.phone_number               AS phone_number,
      u.full_name                  AS client_name,
      t.sold_by_name               AS sold_by_name,
      NULL::text                   AS reason
    FROM transactions t
    LEFT JOIN payments p ON p.id = t.payment_id
    LEFT JOIN users u ON u.id = t.user_id

    UNION ALL

    -- Payments that never produced a transaction (gateway rejected/failed).
    SELECT
      'payment', p.id::text, p.created_at, p.completed_at,
      pk.tier_name, p.amount::float, p.currency, p.payment_method, p.status::text,
      p.voucher_code,
      COALESCE(p.pesepay_reference, p.merchant_reference),
      p.phone_number, u.full_name, NULL,
      p.error_message
    FROM payments p
    LEFT JOIN packages pk ON pk.id = p.package_id
    LEFT JOIN users u ON u.id = p.user_id
    WHERE NOT EXISTS (SELECT 1 FROM transactions t2 WHERE t2.payment_id = p.id)

    UNION ALL

    -- Pesepay intents (POS / invoice / starlink rails).
    SELECT
      'intent', i.id::text, i.created_at, i.completed_at,
      COALESCE(i.plan_tier, i.purpose), i.amount::float, i.currency, i.payment_method, i.status::text,
      NULL, COALESCE(i.provider_reference, i.reference), NULL, NULL, NULL,
      i.reason_for_payment
    FROM pesepay_intents i

    UNION ALL

    -- Checkouts rejected before they became payments (the 422 black-hole).
    SELECT
      'rejected', a.id::text, a.created_at, NULL::timestamptz,
      a.package_tier, a.amount::float, a.currency, a.payment_method, 'rejected'::text,
      NULL, NULL, a.raw_phone, NULL, NULL,
      a.reason
    FROM payment_attempts a
  )
`;

adminRouter.get('/revenue', requirePermission(PERMISSIONS.COMPANY_ADMIN), async (_req: Request, res: Response) => {
  const { rows: revenue } = await pool.query(`
    SELECT COALESCE(SUM(amount), 0)::float AS total_revenue
    FROM transactions WHERE status = 'completed'
  `);
  const { rows: pending } = await pool.query(`
    SELECT COALESCE(SUM(amount), 0)::float AS total_pending
    FROM transactions WHERE status = 'pending'
  `);
  const { rows: salesRev } = await pool.query(`
    SELECT COALESCE(SUM(amount) FILTER (WHERE payment_status IS NULL OR payment_status = 'paid'), 0)::float AS total_sales,
           COUNT(*) FILTER (WHERE payment_status = 'pending_payment')::int AS credit_count,
           COALESCE(SUM(amount) FILTER (WHERE payment_status = 'pending_payment'), 0)::float AS credit_total
    FROM sales WHERE voided_at IS NULL
  `);
  const { rows: handoverPending } = await pool.query(`
    SELECT COALESCE(SUM(total_amount), 0)::float AS total_pending
    FROM cash_handovers WHERE status = 'pending'
  `);
  const { rows: handoverApproved } = await pool.query(`
    SELECT COALESCE(SUM(total_amount), 0)::float AS total_approved
    FROM cash_handovers WHERE status = 'approved'
  `);
  const { rows: ledger } = await pool.query(`
    ${ECO_LEDGER_CTE}
    SELECT * FROM eco_ledger ORDER BY created_at DESC LIMIT 250
  `);
  const { rows: ledgerSummary } = await pool.query(`
    ${ECO_LEDGER_CTE}
    SELECT status,
           COUNT(*)::int AS count,
           COALESCE(SUM(amount), 0)::float AS amount
    FROM eco_ledger
    GROUP BY status
  `);
  const { rows: recentTx } = await pool.query(`
    SELECT t.id, t.package_tier, t.amount, t.currency, t.status, t.created_at, t.completed_at,
           t.voucher_code AS code, t.sold_by_name, t.payment_method,
           p.phone_number, p.pesepay_reference AS payment_reference,
           u.full_name AS user_name, u.phone AS user_phone
    FROM transactions t
    LEFT JOIN payments p ON p.id = t.payment_id
    LEFT JOIN users u ON u.id = t.user_id
    ORDER BY t.created_at DESC LIMIT 100
  `);

  const summary: Record<string, { count: number; amount: number }> = {};
  for (const row of ledgerSummary) {
    summary[row.status] = { count: row.count, amount: row.amount };
  }

  res.json({
    totalRevenue: revenue[0].total_revenue + handoverApproved[0].total_approved,
    salesRevenue: salesRev[0].total_sales,
    creditPending: { count: Number(salesRev[0]?.credit_count) || 0, total: Number(salesRev[0]?.credit_total) || 0 },
    combinedRevenue: revenue[0].total_revenue + handoverApproved[0].total_approved,
    pendingRevenue: pending[0].total_pending + handoverPending[0].total_pending + (Number(salesRev[0]?.credit_total) || 0),
    handoverPending: handoverPending[0].total_pending,
    handoverApproved: handoverApproved[0].total_approved,
    ledger,
    summary,
    recentTransactions: recentTx,
  });
});

// ── Dashboard Sales (daily/weekly/monthly) ──

adminRouter.get('/dashboard/sales', requirePermission(PERMISSIONS.COMPANY_ADMIN), async (_req: Request, res: Response) => {
  const { rows: daily } = await pool.query(`
    SELECT COALESCE(SUM(amount), 0)::float AS amount, COUNT(*)::int AS count
    FROM sales WHERE sold_at >= CURRENT_DATE AND voided_at IS NULL
      AND (payment_status IS NULL OR payment_status = 'paid')
  `);
  const { rows: weekly } = await pool.query(`
    SELECT COALESCE(SUM(amount), 0)::float AS amount, COUNT(*)::int AS count
    FROM sales WHERE sold_at >= DATE_TRUNC('week', CURRENT_DATE) AND voided_at IS NULL
      AND (payment_status IS NULL OR payment_status = 'paid')
  `);
  const { rows: monthly } = await pool.query(`
    SELECT COALESCE(SUM(amount), 0)::float AS amount, COUNT(*)::int AS count
    FROM sales WHERE sold_at >= DATE_TRUNC('month', CURRENT_DATE) AND voided_at IS NULL
      AND (payment_status IS NULL OR payment_status = 'paid')
  `);
  const { rows: total } = await pool.query(`
    SELECT COALESCE(SUM(amount), 0)::float AS amount, COUNT(*)::int AS count FROM sales
    WHERE voided_at IS NULL AND (payment_status IS NULL OR payment_status = 'paid')
  `);
  const { rows: byStaff } = await pool.query(`
    SELECT s.sold_by_name, COUNT(*)::int AS count, COALESCE(SUM(s.amount), 0)::float AS total
    FROM sales s WHERE s.voided_at IS NULL AND (s.payment_status IS NULL OR s.payment_status = 'paid')
    GROUP BY s.sold_by_name ORDER BY total DESC
  `);
  const { rows: recent } = await pool.query(`
    SELECT s.voucher_code, s.amount, s.currency, s.sold_by_name, s.sold_at, s.voided_at, s.payment_status
    FROM sales s WHERE s.voided_at IS NULL AND (s.payment_status IS NULL OR s.payment_status = 'paid')
    ORDER BY s.sold_at DESC LIMIT 50
  `);
  const { rows: creditPending } = await pool.query(`
    SELECT COUNT(*)::int AS count, COALESCE(SUM(amount), 0)::float AS total
    FROM sales WHERE payment_status = 'pending_payment' AND voided_at IS NULL
  `);
  res.json({
    daily: daily[0], weekly: weekly[0], monthly: monthly[0], total: total[0], byStaff, recent,
    creditPending: { count: Number(creditPending[0]?.count) || 0, total: Number(creditPending[0]?.total) || 0 },
  });
});

// ── Staff Time Tracking ──

adminRouter.post('/clock-in', async (req: Request, res: Response) => {
  const { rows: existing } = await pool.query(
    `SELECT id FROM staff_time_logs WHERE admin_user_id = $1 AND clock_out IS NULL LIMIT 1`,
    [req.adminUser!.id]
  );
  if (existing.length > 0) {
    res.status(409).json({ error: 'Already clocked in. Clock out first.' });
    return;
  }
  const { rows } = await pool.query(
    `INSERT INTO staff_time_logs (admin_user_id) VALUES ($1) RETURNING *`,
    [req.adminUser!.id]
  );
  // Notify CEO/Manager that staff clocked in
  insertAlert('staff_clock_in', 'info', `${req.adminUser!.fullName} clocked in`,
    `${req.adminUser!.fullName} (${req.adminUser!.role}) started their shift.`,
    'time', rows[0].id.toString());
  res.status(201).json(rows[0]);
});

adminRouter.post('/clock-out', async (req: Request, res: Response) => {
  const { rows: existing } = await pool.query(
    `SELECT id, clock_in FROM staff_time_logs WHERE admin_user_id = $1 AND clock_out IS NULL ORDER BY clock_in DESC LIMIT 1`,
    [req.adminUser!.id]
  );
  if (existing.length === 0) {
    res.status(409).json({ error: 'Not clocked in. Clock in first.' });
    return;
  }

  // Enforce handover: check for unhanded CASH sales. Must match the
  // available-sales/submit filter exactly, otherwise a non-cash pending sale
  // (e.g. EcoCash) would block clock-out forever with no way to hand it over.
  const { rows: unhanded } = await pool.query(
    `SELECT COUNT(*)::int AS cnt, COALESCE(SUM(amount), 0)::numeric AS total FROM sales
     WHERE sold_by = $1 AND (handover_status IS NULL OR handover_status = 'pending')
       AND (payment_method IS NULL OR payment_method = 'Cash') AND voided_at IS NULL
       AND (payment_status IS NULL OR payment_status = 'paid')`,
    [req.adminUser!.id]
  );
  if (unhanded[0].cnt > 0) {
    await insertHandoverReminder(
      req.adminUser!.id,
      req.adminUser!.fullName,
      unhanded[0].cnt,
      parseFloat(String(unhanded[0].total))
    );
    res.status(409).json({
      error: `You have ${unhanded[0].cnt} unhanded sale(s). Please submit a cash handover before clocking out.`,
      requiresHandover: true,
      unhandedCount: unhanded[0].cnt,
    });
    return;
  }

  const log = existing[0];
  const durationMin = Math.round((Date.now() - new Date(log.clock_in).getTime()) / 60000);
  const { rows } = await pool.query(
    `UPDATE staff_time_logs SET clock_out = NOW(), duration_min = $1 WHERE id = $2 RETURNING *`,
    [durationMin, log.id]
  );
  // Notify CEO/Manager that staff clocked out
  insertAlert('staff_clock_out', 'info', `${req.adminUser!.fullName} clocked out`,
    `${req.adminUser!.fullName} clocked out after ${durationMin} minutes.`,
    'time', rows[0].id.toString());
  res.json(rows[0]);
});

adminRouter.get('/clock-status', async (req: Request, res: Response) => {
  const { rows } = await pool.query(
    `SELECT id, clock_in, clock_out, duration_min FROM staff_time_logs WHERE admin_user_id = $1 AND clock_out IS NULL ORDER BY clock_in DESC LIMIT 1`,
    [req.adminUser!.id]
  );
  res.json({ clockedIn: rows.length > 0, log: rows[0] || null });
});

adminRouter.get('/time-logs', async (req: Request, res: Response) => {
  if (req.adminUser!.role === 'CEO' || req.adminUser!.role === 'Manager') {
    const { rows: logs } = await pool.query(`
      SELECT t.id, t.admin_user_id, a.full_name, a.role, t.clock_in, t.clock_out, t.duration_min
      FROM staff_time_logs t
      LEFT JOIN admin_users a ON a.id = t.admin_user_id AND a.deleted_at IS NULL
      ORDER BY t.clock_in DESC LIMIT 500
    `);
    const { rows: summary } = await pool.query(`
      SELECT a.id, a.full_name, a.role,
        COUNT(t.id)::int AS total_shifts,
        COALESCE(SUM(t.duration_min), 0)::int AS total_minutes
      FROM admin_users a
      LEFT JOIN staff_time_logs t ON t.admin_user_id = a.id
      WHERE a.deleted_at IS NULL
      GROUP BY a.id, a.full_name, a.role
      ORDER BY total_minutes DESC
    `);
    res.json({ logs, summary });
  } else {
    const { rows } = await pool.query(
      `SELECT id, clock_in, clock_out, duration_min
       FROM staff_time_logs WHERE admin_user_id = $1
       ORDER BY clock_in DESC LIMIT 200`,
      [req.adminUser!.id]
    );
    res.json({ logs: rows, summary: [] });
  }
});

// ── Staff Management (CEO/Manager only) ──

adminRouter.get('/staff', requirePermission(PERMISSIONS.COMPANY_ADMIN), async (_req: Request, res: Response) => {
  const { rows } = await pool.query(
    `SELECT id, full_name, email, phone, role, approved, created_at
     FROM admin_users WHERE role IN ('Staff', 'Manager') AND deleted_at IS NULL ORDER BY created_at DESC`
  );
  res.json(rows);
});

adminRouter.get('/staff-pending', requirePermission(PERMISSIONS.COMPANY_ADMIN), async (_req: Request, res: Response) => {
  const { rows } = await pool.query(
    `SELECT id, full_name, email, phone, role, created_at
     FROM admin_users WHERE role IN ('Staff', 'Manager') AND approved = FALSE AND deleted_at IS NULL ORDER BY created_at DESC`
  );
  res.json(rows);
});

adminRouter.post('/staff-approve/:id', requirePermission(PERMISSIONS.COMPANY_ADMIN), async (req: Request, res: Response) => {
  const { id } = req.params;
  const { rows } = await pool.query(
    `UPDATE admin_users SET approved = TRUE WHERE id = $1 AND role = 'Staff' RETURNING id, full_name, email, role, approved`,
    [id]
  );
  if (rows.length === 0) { res.status(404).json({ error: 'Staff account not found' }); return; }
  const approvedUser = rows[0];
  await recordAuditLog(req.adminUser!.id, req.adminUser!.fullName, 'staff_approve', 'admin_user', id, `Approved ${approvedUser.full_name}`);
  sendAdminApprovedNotification(approvedUser.email, approvedUser.full_name);
  res.json({ message: 'Staff account approved', user: approvedUser });
});

adminRouter.post('/staff-reject/:id', requirePermission(PERMISSIONS.COMPANY_ADMIN), async (req: Request, res: Response) => {
  const { id } = req.params;
  const { rows } = await pool.query(
    `UPDATE admin_users SET deleted_at = NOW(), status = 'inactive' WHERE id = $1 AND role = 'Staff' AND approved = FALSE AND deleted_at IS NULL RETURNING id, full_name, email`,
    [id]
  );
  if (rows.length === 0) { res.status(404).json({ error: 'Pending staff account not found' }); return; }
  await recordAuditLog(req.adminUser!.id, req.adminUser!.fullName, 'staff_reject', 'admin_user', id, `Rejected ${rows[0].full_name}`);
  sendAdminRejectedNotification(rows[0].email, rows[0].full_name);
  res.json({ message: 'Staff account rejected and removed' });
});

// Staff online/offline status (CEO/Manager only)
adminRouter.get('/staff-status', requirePermission(PERMISSIONS.COMPANY_ADMIN), async (_req: Request, res: Response) => {
  const { rows } = await pool.query(
    `SELECT a.id, a.full_name, a.role, a.approved,
            t.id AS shift_id, t.clock_in, t.clock_out,
            CASE WHEN t.id IS NOT NULL AND t.clock_out IS NULL THEN true ELSE false END AS is_online
     FROM admin_users a
     LEFT JOIN LATERAL (
       SELECT id, clock_in, clock_out FROM staff_time_logs WHERE admin_user_id = a.id ORDER BY clock_in DESC LIMIT 1
     ) t ON true
     WHERE a.role IN ('Staff', 'Manager') AND a.deleted_at IS NULL
     ORDER BY is_online DESC, a.full_name ASC`
  );
  const onlineCount = rows.filter((r: any) => r.is_online).length;
  res.json({ statuses: rows, onlineCount, totalStaff: rows.length });
});

adminRouter.post('/staff-deactivate/:id', requirePermission(PERMISSIONS.COMPANY_ADMIN), async (req: Request, res: Response) => {
  const { id } = req.params;
  const { rows } = await pool.query(
    `UPDATE admin_users SET approved = FALSE WHERE id = $1 AND role = 'Staff' RETURNING id, full_name, email, role, approved`,
    [id]
  );
  if (rows.length === 0) { res.status(404).json({ error: 'Staff account not found' }); return; }
  await recordAuditLog(req.adminUser!.id, req.adminUser!.fullName, 'staff_deactivate', 'admin_user', id, `Deactivated ${rows[0].full_name}`);
  res.json({ message: 'Staff account deactivated', user: rows[0] });
});

adminRouter.post('/staff-activate/:id', requirePermission(PERMISSIONS.COMPANY_ADMIN), async (req: Request, res: Response) => {
  const { id } = req.params;
  const { rows } = await pool.query(
    `UPDATE admin_users SET approved = TRUE WHERE id = $1 AND role = 'Staff' RETURNING id, full_name, email, role, approved`,
    [id]
  );
  if (rows.length === 0) { res.status(404).json({ error: 'Staff account not found' }); return; }
  await recordAuditLog(req.adminUser!.id, req.adminUser!.fullName, 'staff_activate', 'admin_user', id, `Activated ${rows[0].full_name}`);
  res.json({ message: 'Staff account activated', user: rows[0] });
});

adminRouter.post('/staff-remove/:id', requirePermission(PERMISSIONS.COMPANY_ADMIN), async (req: Request, res: Response) => {
  const { id } = req.params;
  const { rows } = await pool.query(
    `UPDATE admin_users SET deleted_at = NOW(), status = 'inactive' WHERE id = $1 AND role = 'Staff' AND deleted_at IS NULL RETURNING id, full_name`,
    [id]
  );
  if (rows.length === 0) { res.status(404).json({ error: 'Staff account not found' }); return; }
  await recordAuditLog(req.adminUser!.id, req.adminUser!.fullName, 'staff_remove', 'admin_user', id, `Removed staff ${rows[0].full_name}`);
  res.json({ message: 'Staff account removed' });
});

// ── Voucher Redemptions (any role) ──

adminRouter.get('/voucher-redemptions', async (req: Request, res: Response) => {
  const voucherId = req.query.voucher_id as string | undefined;
  const params: any[] = [];
  const conditions: string[] = [];
  if (voucherId) {
    params.push(voucherId);
    conditions.push(`vr.voucher_id = $${params.length}`);
  }
  const scope = scopeVoucherCondition(req, params);
  if (scope) conditions.push(scope);
  let query = `
    SELECT vr.id, vr.voucher_code, vr.full_name, vr.mac_address, vr.ip_address, vr.created_at,
           v.code AS voucher_code_lookup
    FROM voucher_redemptions vr
    LEFT JOIN vouchers v ON v.id = vr.voucher_id
  `;
  if (conditions.length > 0) query += ` WHERE ${conditions.join(' AND ')}`;
  query += ' ORDER BY vr.created_at DESC LIMIT 1000';
  const { rows } = await pool.query(query, params);
  res.json(rows);
});

// ── Active Sessions / Real-time Usage (any role) ──

adminRouter.get('/active-sessions', async (req: Request, res: Response) => {
  // Active users with voucher + package details
  const userParams: any[] = [];
  const userScope = scopeUserVoucherCodeCondition(req, userParams, 'u');
  const { rows: activeUsers } = await pool.query(`
    SELECT u.id, u.full_name, u.phone, u.voucher_code, u.mac_address, u.ip_address,
           u.session_expires_at, u.created_at,
           v.duration_min, v.max_uses, v.used_count, v.data_limit_gb, v.is_uncapped,
           v.bandwidth_mbps_up, v.bandwidth_mbps_down, v.price_amount AS voucher_price,
           COALESCE(v.code, u.voucher_code) AS voucher_code,
           wp.data_used_bytes, wp.data_quota_bytes, wp.session_start
    FROM users u
    LEFT JOIN vouchers v ON UPPER(u.voucher_code) = UPPER(v.code)
    LEFT JOIN wispr_profiles wp ON wp.user_id = u.id
    WHERE u.session_expires_at > NOW()
    ${userScope ? 'AND ' + userScope : ''}
    ORDER BY u.created_at DESC
  `, userParams);
  // Count connected users per voucher code
  const perVoucherParams: any[] = [];
  const perVoucherScope = scopeUserVoucherCodeCondition(req, perVoucherParams, 'users');
  const { rows: perVoucher } = await pool.query(`
    SELECT voucher_code, COUNT(*)::int AS connected_users
    FROM users WHERE session_expires_at > NOW()
    ${perVoucherScope ? 'AND ' + perVoucherScope : ''}
    GROUP BY voucher_code ORDER BY connected_users DESC
  `, perVoucherParams);
  // Total active users
  const totalActiveParams: any[] = [];
  const totalActiveScope = scopeUserVoucherCodeCondition(req, totalActiveParams, 'users');
  const { rows: totalActive } = await pool.query(`
    SELECT COUNT(*)::int AS count FROM users WHERE session_expires_at > NOW()
    ${totalActiveScope ? 'AND ' + totalActiveScope : ''}
  `, totalActiveParams);
  // Total vouchers redeemed
  const { rows: totalRedeemed } = await pool.query(`
    SELECT COUNT(*)::int AS count FROM voucher_redemptions
  `);

  // Enrich active users with calculated fields
  const enriched = activeUsers.map((u: any) => {
    const dataLimit = u.data_limit_gb ? u.data_limit_gb * 1024 * 1024 * 1024 : null;
    const dataUsed = u.data_used_bytes ? parseInt(u.data_used_bytes) : 0;
    const dataLeft = dataLimit ? Math.max(0, dataLimit - dataUsed) : (u.is_uncapped ? -1 : 0);
    const usagePercent = dataLimit && dataLimit > 0 ? ((dataUsed / dataLimit) * 100).toFixed(1) : null;
    const expiresAt = u.session_expires_at ? new Date(u.session_expires_at).getTime() : null;
    const timeLeft = expiresAt ? Math.max(0, expiresAt - Date.now()) : 0;
    const timeLeftMin = Math.round(timeLeft / 60000);
    return {
      ...u,
      data_used_bytes: dataUsed,
      data_limit_bytes: dataLimit,
      data_left_bytes: dataLeft,
      usage_percent: usagePercent,
      time_left_min: timeLeftMin,
    };
  });

  res.json({
    totalActive: totalActive[0].count,
    totalRedeemed: totalRedeemed[0].count,
    perVoucher,
    activeUsers: enriched,
  });
});

// ── Manager Management (CEO only) ──

adminRouter.get('/managers', requirePermission(PERMISSIONS.SYSTEM_DEVELOPER), async (_req: Request, res: Response) => {
  const { rows } = await pool.query(
    `SELECT id, full_name, email, phone, role, approved, created_at
     FROM admin_users WHERE role = 'Manager' AND deleted_at IS NULL ORDER BY created_at DESC`
  );
  res.json(rows);
});

adminRouter.post('/manager-promote/:id', requirePermission(PERMISSIONS.SYSTEM_DEVELOPER), async (req: Request, res: Response) => {
  const { id } = req.params;
  // Check manager slot isn't taken (max 2)
  const { rows: existing } = await pool.query(
    `SELECT COUNT(*)::int AS cnt FROM admin_users WHERE role = 'Manager' AND deleted_at IS NULL`
  );
  if (existing[0].cnt >= 2) {
    res.status(409).json({ error: 'Maximum 2 Manager accounts allowed. Demote an existing Manager first.' });
    return;
  }
  const { rows } = await pool.query(
    `UPDATE admin_users SET role = 'Manager', approved = TRUE WHERE id = $1 AND role = 'Staff' RETURNING id, full_name, email, role`,
    [id]
  );
  if (rows.length === 0) { res.status(404).json({ error: 'Staff account not found' }); return; }
  await recordAuditLog(req.adminUser!.id, req.adminUser!.fullName, 'manager_promote', 'admin_user', id, `Promoted ${rows[0].full_name} to Manager`);
  res.json({ message: 'Staff promoted to Manager', user: rows[0] });
});

adminRouter.post('/manager-demote/:id', requirePermission(PERMISSIONS.SYSTEM_DEVELOPER), async (req: Request, res: Response) => {
  const { id } = req.params;
  const { rows } = await pool.query(
    `UPDATE admin_users SET role = 'Staff', approved = TRUE WHERE id = $1 AND role = 'Manager' RETURNING id, full_name, email, role`,
    [id]
  );
  if (rows.length === 0) { res.status(404).json({ error: 'Manager account not found' }); return; }
  await recordAuditLog(req.adminUser!.id, req.adminUser!.fullName, 'manager_demote', 'admin_user', id, `Demoted ${rows[0].full_name} to Staff`);
  res.json({ message: 'Manager demoted to Staff', user: rows[0] });
});

adminRouter.post('/manager-remove/:id', requirePermission(PERMISSIONS.SYSTEM_DEVELOPER), async (req: Request, res: Response) => {
  const { id } = req.params;
  // Prevent CEO from removing themselves
  if (id === req.adminUser!.id) {
    res.status(400).json({ error: 'Cannot remove your own account' });
    return;
  }
  const { rows } = await pool.query(
    `UPDATE admin_users SET deleted_at = NOW(), status = 'inactive' WHERE id = $1 AND role = 'Manager' AND deleted_at IS NULL RETURNING id, full_name`,
    [id]
  );
  if (rows.length === 0) { res.status(404).json({ error: 'Manager account not found' }); return; }
  await recordAuditLog(req.adminUser!.id, req.adminUser!.fullName, 'manager_remove', 'admin_user', id, `Removed Manager ${rows[0].full_name}`);
  res.json({ message: 'Manager removed' });
});

// ── Settings (CEO only) ──

adminRouter.get('/settings', requirePermission(PERMISSIONS.SYSTEM_DEVELOPER), async (_req: Request, res: Response) => {
  const { rows } = await pool.query('SELECT key, value, updated_at FROM settings ORDER BY key');
  const settingsMap: Record<string, string> = {};
  rows.forEach((r: any) => { settingsMap[r.key] = r.value; });
  res.json(settingsMap);
});

adminRouter.put('/settings', requirePermission(PERMISSIONS.SYSTEM_DEVELOPER), async (req: Request, res: Response) => {
  const settings = req.body as Record<string, string>;
  const keys = Object.keys(settings);
  if (keys.length === 0) { res.status(422).json({ error: 'No settings provided' }); return; }

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    for (const key of keys) {
      await client.query(
        `INSERT INTO settings (key, value, updated_at, updated_by)
         VALUES ($1, $2, NOW(), $3)
         ON CONFLICT (key) DO UPDATE SET value = $2, updated_at = NOW(), updated_by = $3`,
        [key, settings[key], req.adminUser!.id]
      );
    }
    await client.query('COMMIT');
    await recordAuditLog(req.adminUser!.id, req.adminUser!.fullName, 'settings_update', undefined, undefined, `Updated ${keys.length} setting(s)`);
    res.json({ message: `${keys.length} setting(s) updated` });
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
});

// ── Admin Audit Log (CEO only) ──

adminRouter.get('/audit-log', requirePermission(PERMISSIONS.SYSTEM_DEVELOPER), async (_req: Request, res: Response) => {
  const { rows } = await pool.query(
    `SELECT id, admin_name, action, target_type, target_id, detail, created_at
     FROM admin_audit_log ORDER BY created_at DESC LIMIT 500`
  );
  res.json(rows);
});

// ── CSV Revenue Export (CEO only) ──

adminRouter.get('/revenue/export', requirePermission(PERMISSIONS.SYSTEM_DEVELOPER), async (_req: Request, res: Response) => {
  const { rows } = await pool.query(
    `SELECT t.id, t.package_tier, t.amount, t.currency, t.status, t.created_at, t.completed_at,
            u.full_name AS user_name, u.phone AS user_phone
     FROM transactions t
     LEFT JOIN users u ON u.id = t.user_id
     WHERE t.status = 'completed'
     ORDER BY t.created_at DESC`
  );

  const header = 'Transaction ID,Package Tier,Amount,Currency,Status,Created,Completed,User Name,User Phone\n';
  const csv = header + rows.map((r: any) =>
    `"${r.id}","${r.package_tier}",${r.amount},"${r.currency}","${r.status}","${r.created_at}","${r.completed_at || ''}","${(r.user_name || '').replace(/"/g, '""')}","${(r.user_phone || '').replace(/"/g, '""')}"`
  ).join('\n');

  res.setHeader('Content-Type', 'text/csv');
  res.setHeader('Content-Disposition', 'attachment; filename="preyone-revenue-export.csv"');
  res.send(csv);
});

adminRouter.get('/charts', requirePermission(PERMISSIONS.COMPANY_ADMIN), async (_req: Request, res: Response) => {
  // Daily user signups for last 7 days
  const { rows: dailySignups } = await pool.query(`
    SELECT DATE(created_at) AS day, COUNT(*)::int AS count
    FROM users
    WHERE created_at >= NOW() - INTERVAL '7 days'
    GROUP BY DATE(created_at)
    ORDER BY day
  `);
  // Active sessions right now
  const { rows: activeSessions } = await pool.query(`
    SELECT COUNT(*)::int AS count FROM users WHERE session_expires_at > NOW()
  `);
  // Expired sessions
  const { rows: expiredSessions } = await pool.query(`
    SELECT COUNT(*)::int AS count FROM users WHERE session_expires_at IS NOT NULL AND session_expires_at <= NOW()
  `);
  // Revenue data for last 7 days
  const { rows: dailyRevenue } = await pool.query(`
    SELECT DATE(created_at) AS day, COALESCE(SUM(amount), 0)::float AS revenue
    FROM transactions WHERE status = 'completed' AND created_at >= NOW() - INTERVAL '7 days'
    GROUP BY DATE(created_at) ORDER BY day
  `);
  // Sales data for last 7 days (collected sales only — credit vouchers are
  // tracked under pending payments until marked paid).
  const { rows: dailySales } = await pool.query(`
    SELECT DATE(sold_at) AS day, COALESCE(SUM(amount), 0)::float AS revenue, COUNT(*)::int AS count
    FROM sales WHERE sold_at >= NOW() - INTERVAL '7 days' AND voided_at IS NULL
      AND (payment_status IS NULL OR payment_status = 'paid')
    GROUP BY DATE(sold_at) ORDER BY day
  `);

  res.json({
    dailySignups,
    activeSessions: activeSessions[0].count,
    expiredSessions: expiredSessions[0].count,
    dailyRevenue,
    dailySales,
  });
});

// ═══════════════════════════════════════════════════════
// NEW: AP Health Dashboard
// ═══════════════════════════════════════════════════════

adminRouter.get('/ap-devices', requirePermission(PERMISSIONS.SYSTEM_DEVELOPER), async (_req: Request, res: Response) => {
  const { rows } = await pool.query(
    'SELECT * FROM ap_devices ORDER BY name ASC'
  );
  res.json(rows);
});

adminRouter.post('/ap-devices', requirePermission(PERMISSIONS.SYSTEM_DEVELOPER), async (req: Request, res: Response) => {
  const { name, model, macAddress, ipAddress, location } = req.body as {
    name: string; model?: string; macAddress: string; ipAddress?: string; location?: string;
  };
  if (!name || !macAddress) { res.status(422).json({ error: 'name and macAddress required' }); return; }
  const { rows } = await pool.query(
    `INSERT INTO ap_devices (name, model, mac_address, ip_address, location)
     VALUES ($1, $2, $3, $4, $5) RETURNING *`,
    [name, model || null, macAddress.toUpperCase(), ipAddress || null, location || null]
  );
  res.status(201).json(rows[0]);
});

adminRouter.put('/ap-devices/:id', requirePermission(PERMISSIONS.SYSTEM_DEVELOPER), async (req: Request, res: Response) => {
  const { id } = req.params;
  const { name, model, macAddress, ipAddress, location, status, firmwareVersion, clientsCount } = req.body as any;
  const { rows } = await pool.query(
    `UPDATE ap_devices SET
      name = COALESCE($1, name),
      model = COALESCE($2, model),
      mac_address = COALESCE($3, mac_address),
      ip_address = COALESCE($4, ip_address),
      location = COALESCE($5, location),
      status = COALESCE($6, status),
      firmware_version = COALESCE($7, firmware_version),
      clients_count = COALESCE($8, clients_count)
     WHERE id = $9 RETURNING *`,
    [name, model, macAddress ? macAddress.toUpperCase() : null, ipAddress, location, status, firmwareVersion, clientsCount, id]
  );
  if (rows.length === 0) { res.status(404).json({ error: 'AP device not found' }); return; }
  res.json(rows[0]);
});

adminRouter.delete('/ap-devices/:id', requirePermission(PERMISSIONS.SYSTEM_DEVELOPER), async (req: Request, res: Response) => {
  const { id } = req.params;
  const { rows } = await pool.query('DELETE FROM ap_devices WHERE id = $1 RETURNING id', [id]);
  if (rows.length === 0) { res.status(404).json({ error: 'AP device not found' }); return; }
  res.json({ message: 'AP device removed' });
});

adminRouter.get('/ap-health', async (_req: Request, res: Response) => {
  const { rows: devices } = await pool.query('SELECT * FROM ap_devices ORDER BY name ASC');
  const total = devices.length;
  const online = devices.filter((d: any) => d.status === 'online').length;
  const offline = devices.filter((d: any) => d.status === 'offline').length;
  const warning = devices.filter((d: any) => d.status === 'warning').length;
  const totalClients = devices.reduce((sum: number, d: any) => sum + (d.clients_count || 0), 0);

  // Recent bandwidth snapshots
  const { rows: recentBw } = await pool.query(`
    SELECT ap_id, SUM(bytes_up)::bigint AS bytes_up, SUM(bytes_down)::bigint AS bytes_down,
           AVG(clients_count)::int AS avg_clients, MAX(recorded_at) AS last_recorded
    FROM ap_bandwidth_snapshots
    WHERE recorded_at >= NOW() - INTERVAL '1 hour'
    GROUP BY ap_id
  `);

  res.json({ total, online, offline, warning, totalClients, devices, recentBw });
});

// ═══════════════════════════════════════════════════════
// NEW: Real-time Bandwidth Monitor
// ═══════════════════════════════════════════════════════

adminRouter.get('/bandwidth', async (_req: Request, res: Response) => {
  // Aggregate bandwidth from wispr_profiles (per-user actual usage)
  const { rows: aggregate } = await pool.query(`
    SELECT
      COALESCE(SUM(data_used_bytes), 0)::bigint AS total_bytes_used,
      COUNT(*)::int AS total_profiles,
      COALESCE(SUM(data_quota_bytes), 0)::bigint AS total_quota
    FROM wispr_profiles
    WHERE session_end IS NULL
  `);

  // Hourly bandwidth snapshots for last 24h
  const { rows: hourly } = await pool.query(`
    SELECT
      DATE_TRUNC('hour', recorded_at) AS hour,
      SUM(bytes_up)::bigint AS bytes_up,
      SUM(bytes_down)::bigint AS bytes_down
    FROM ap_bandwidth_snapshots
    WHERE recorded_at >= NOW() - INTERVAL '24 hours'
    GROUP BY DATE_TRUNC('hour', recorded_at)
    ORDER BY hour
  `);

  // Active user count now
  const { rows: activeNow } = await pool.query(`
    SELECT COUNT(*)::int AS count FROM users WHERE session_expires_at > NOW()
  `);

  res.json({
    totalBytesUsed: aggregate[0].total_bytes_used,
    totalProfiles: aggregate[0].total_profiles,
    totalQuota: aggregate[0].total_quota,
    activeNow: activeNow[0].count,
    hourly,
  });
});

adminRouter.get('/bandwidth/top-users', async (req: Request, res: Response) => {
  const params: any[] = [];
  const scope = scopeVoucherCondition(req, params);
  const { rows } = await pool.query(`
    SELECT u.id, u.full_name, u.mac_address, u.ip_address,
           wp.data_used_bytes, wp.data_quota_bytes, wp.bandwidth_up_kbps, wp.bandwidth_down_kbps,
           wp.session_start, wp.is_uncapped
    FROM wispr_profiles wp
    INNER JOIN users u ON u.id = wp.user_id
    LEFT JOIN vouchers v ON UPPER(u.voucher_code) = UPPER(v.code)
    WHERE wp.session_end IS NULL
    ${scope ? 'AND ' + scope : ''}
    ORDER BY wp.data_used_bytes DESC
    LIMIT 20
  `, params);
  res.json(rows);
});

// ═══════════════════════════════════════════════════════
// NEW: Peak Hour / Usage Analytics
// ═══════════════════════════════════════════════════════

adminRouter.get('/peak-hours', requirePermission(PERMISSIONS.COMPANY_ADMIN), async (_req: Request, res: Response) => {
  // User signups grouped by hour for last 7 days
  const { rows: signupHours } = await pool.query(`
    SELECT EXTRACT(HOUR FROM created_at)::int AS hour, COUNT(*)::int AS count
    FROM users
    WHERE created_at >= NOW() - INTERVAL '7 days'
    GROUP BY EXTRACT(HOUR FROM created_at)
    ORDER BY hour
  `);

  // Access log events grouped by hour for last 7 days
  const { rows: accessHours } = await pool.query(`
    SELECT EXTRACT(HOUR FROM created_at)::int AS hour, COUNT(*)::int AS count
    FROM access_log
    WHERE created_at >= NOW() - INTERVAL '7 days'
    GROUP BY EXTRACT(HOUR FROM created_at)
    ORDER BY hour
  `);

  // Daily active session peak (from users table, session creation day)
  const { rows: dailyPeaks } = await pool.query(`
    SELECT DATE(created_at) AS day, COUNT(*)::int AS signups
    FROM users
    WHERE created_at >= NOW() - INTERVAL '30 days'
    GROUP BY DATE(created_at)
    ORDER BY day
  `);

  res.json({ signupHours, accessHours, dailyPeaks });
});

// ═══════════════════════════════════════════════════════
// NEW: Alerting System
// ═══════════════════════════════════════════════════════

// Voucher-linked alerts carry the voucher code so the console can deep-link
// straight to that voucher in the Consumption tab (FUP alerts set target_type
// 'voucher' + target_id).
const ALERT_WITH_TARGET_FROM = `
  FROM alerts a
  LEFT JOIN vouchers v ON a.target_type = 'voucher' AND v.id::text = a.target_id`;

adminRouter.get('/alerts', async (req: Request, res: Response) => {
  const role = req.adminUser!.role;
  if (role === 'Staff') {
    // Staff sees only alerts specifically addressed to them
    const { rows: active } = await pool.query(`
      SELECT a.*, v.code AS target_code ${ALERT_WITH_TARGET_FROM}
      WHERE a.acknowledged = FALSE AND a.admin_id = $1 ORDER BY a.created_at DESC
    `, [req.adminUser!.id]);
    const { rows: all } = await pool.query(`
      SELECT a.*, v.code AS target_code ${ALERT_WITH_TARGET_FROM}
      WHERE a.admin_id = $1 ORDER BY a.created_at DESC LIMIT 100
    `, [req.adminUser!.id]);
    const { rows: counts } = await pool.query(`
      SELECT severity, COUNT(*)::int AS count FROM alerts WHERE acknowledged = FALSE AND admin_id = $1 GROUP BY severity
    `, [req.adminUser!.id]);
    res.json({ active, all, counts, totalUnacknowledged: active.length });
  } else {
    // CEO/Manager see all management alerts (admin_id IS NULL)
    const { rows: active } = await pool.query(`
      SELECT a.*, v.code AS target_code ${ALERT_WITH_TARGET_FROM}
      WHERE a.acknowledged = FALSE AND a.admin_id IS NULL ORDER BY a.created_at DESC
    `);
    const { rows: all } = await pool.query(`
      SELECT a.*, v.code AS target_code ${ALERT_WITH_TARGET_FROM}
      WHERE a.admin_id IS NULL ORDER BY a.created_at DESC LIMIT 100
    `);
    const { rows: counts } = await pool.query(`
      SELECT severity, COUNT(*)::int AS count FROM alerts WHERE acknowledged = FALSE AND admin_id IS NULL GROUP BY severity
    `);
    res.json({ active, all, counts, totalUnacknowledged: active.length });
  }
});

adminRouter.post('/alerts/:id/acknowledge', async (req: Request, res: Response) => {
  const { id } = req.params;
  const { rows } = await pool.query(
    `UPDATE alerts SET acknowledged = TRUE, acknowledged_by = $1 WHERE id = $2 AND acknowledged = FALSE RETURNING *`,
    [req.adminUser!.id, id]
  );
  if (rows.length === 0) { res.status(404).json({ error: 'Alert not found or already acknowledged' }); return; }
  await recordAuditLog(req.adminUser!.id, req.adminUser!.fullName, 'alert_acknowledge', 'alert', id, `Acknowledged: ${rows[0].title}`);
  res.json(rows[0]);
});

// ═══════════════════════════════════════════════════════
// NEW: MAC Blacklist / Whitelist Management
// ═══════════════════════════════════════════════════════

adminRouter.get('/blacklist', requirePermission(PERMISSIONS.SYSTEM_DEVELOPER), async (_req: Request, res: Response) => {
  const { rows } = await pool.query(
    `SELECT b.*, a.full_name AS blocked_by_name
     FROM mac_blacklist b
     LEFT JOIN admin_users a ON a.id = b.blocked_by AND a.deleted_at IS NULL
     ORDER BY b.created_at DESC`
  );
  res.json(rows);
});

adminRouter.post('/blacklist', requirePermission(PERMISSIONS.SYSTEM_DEVELOPER), async (req: Request, res: Response) => {
  const { macAddress, reason } = req.body as { macAddress: string; reason?: string };
  if (!macAddress) { res.status(422).json({ error: 'macAddress required' }); return; }
  const mac = macAddress.toUpperCase();
  // Check not already blacklisted
  const { rows: existing } = await pool.query('SELECT id FROM mac_blacklist WHERE mac_address = $1', [mac]);
  if (existing.length > 0) { res.status(409).json({ error: 'MAC already blacklisted' }); return; }
  const { rows } = await pool.query(
    `INSERT INTO mac_blacklist (mac_address, reason, blocked_by) VALUES ($1, $2, $3) RETURNING *`,
    [mac, reason || null, req.adminUser!.id]
  );
  await recordAuditLog(req.adminUser!.id, req.adminUser!.fullName, 'blacklist_add', 'mac', mac, `Blacklisted ${mac}: ${reason || 'No reason'}`);
  res.status(201).json(rows[0]);
});

adminRouter.delete('/blacklist/:id', requirePermission(PERMISSIONS.SYSTEM_DEVELOPER), async (req: Request, res: Response) => {
  const { id } = req.params;
  const { rows } = await pool.query('DELETE FROM mac_blacklist WHERE id = $1 RETURNING mac_address', [id]);
  if (rows.length === 0) { res.status(404).json({ error: 'Blacklist entry not found' }); return; }
  await recordAuditLog(req.adminUser!.id, req.adminUser!.fullName, 'blacklist_remove', 'mac', rows[0].mac_address, `Unblacklisted ${rows[0].mac_address}`);
  res.json({ message: 'MAC removed from blacklist' });
});

adminRouter.get('/whitelist', requirePermission(PERMISSIONS.SYSTEM_DEVELOPER), async (_req: Request, res: Response) => {
  const { rows } = await pool.query(
    `SELECT w.*, a.full_name AS added_by_name
     FROM mac_whitelist w
     LEFT JOIN admin_users a ON a.id = w.added_by AND a.deleted_at IS NULL
     ORDER BY w.created_at DESC`
  );
  res.json(rows);
});

adminRouter.post('/whitelist', requirePermission(PERMISSIONS.SYSTEM_DEVELOPER), async (req: Request, res: Response) => {
  const { macAddress, label } = req.body as { macAddress: string; label?: string };
  if (!macAddress) { res.status(422).json({ error: 'macAddress required' }); return; }
  const mac = macAddress.toUpperCase();
  const { rows: existing } = await pool.query('SELECT id FROM mac_whitelist WHERE mac_address = $1', [mac]);
  if (existing.length > 0) { res.status(409).json({ error: 'MAC already whitelisted' }); return; }
  const { rows } = await pool.query(
    `INSERT INTO mac_whitelist (mac_address, label, added_by) VALUES ($1, $2, $3) RETURNING *`,
    [mac, label || null, req.adminUser!.id]
  );
  await recordAuditLog(req.adminUser!.id, req.adminUser!.fullName, 'whitelist_add', 'mac', mac, `Whitelisted ${mac}: ${label || 'No label'}`);
  res.status(201).json(rows[0]);
});

adminRouter.delete('/whitelist/:id', requirePermission(PERMISSIONS.SYSTEM_DEVELOPER), async (req: Request, res: Response) => {
  const { id } = req.params;
  const { rows } = await pool.query('DELETE FROM mac_whitelist WHERE id = $1 RETURNING mac_address', [id]);
  if (rows.length === 0) { res.status(404).json({ error: 'Whitelist entry not found' }); return; }
  await recordAuditLog(req.adminUser!.id, req.adminUser!.fullName, 'whitelist_remove', 'mac', rows[0].mac_address, `Removed ${rows[0].mac_address} from whitelist`);
  res.json({ message: 'MAC removed from whitelist' });
});

// ═══════════════════════════════════════════════════════
// NEW: Bulk Voucher Operations
// ═══════════════════════════════════════════════════════

adminRouter.post('/vouchers/bulk', async (req: Request, res: Response) => {
  const { count = 10, packageTier, priceAmount, expiresAt, paymentMethod, paymentReference, holderName, holderPhone, pendingPayment, paymentNote } = req.body as {
    count?: number; packageTier?: string; priceAmount?: number; expiresAt?: string;
    paymentMethod?: string; paymentReference?: string; holderName?: string; holderPhone?: string;
    pendingPayment?: boolean; paymentNote?: string;
  };

  const saleMethod = paymentMethod && paymentMethod.trim() ? paymentMethod.trim() : 'Cash';
  const saleReference = paymentReference && paymentReference.trim() ? paymentReference.trim() : null;
  const holderNameValue = normalizeHolderName(holderName) ? normalizeHolderName(holderName)!.slice(0, 120) : null;
  const holderPhoneValue = holderPhone && holderPhone.trim() ? holderPhone.trim().slice(0, 32) : null;
  const pendingPaymentValue = pendingPayment === true;
  const paymentNoteValue = typeof paymentNote === 'string' && paymentNote.trim() ? paymentNote.trim().slice(0, 240) : null;

  // Mobile-money rails are payment-first (see POST /vouchers): the batch is
  // minted disabled and enabled + sold only when the single bulk payment
  // (unit price x count) confirms.
  const rail = railForMethod(saleMethod);
  if (pendingPaymentValue && rail) {
    res.status(422).json({ error: 'Pending payment is not supported for mobile-money/check-out payments. Use Cash/manual collection for pay-later sales.' });
    return;
  }
  if (rail) {
    if (!holderNameValue) { res.status(422).json({ error: 'Holder name is required for mobile-money sales.' }); return; }
    if (!holderPhoneValue || !SALE_PHONE_RE.test(holderPhoneValue.replace(/[\s-]/g, ''))) {
      res.status(422).json({ error: 'A valid payer phone number is required for mobile-money sales.' }); return;
    }
    if (!priceAmount || !(Number(priceAmount) > 0)) {
      res.status(422).json({ error: 'A sale price is required for mobile-money sales.' }); return;
    }
  }
  if (pendingPaymentValue && (!priceAmount || !(Number(priceAmount) > 0))) {
    res.status(422).json({ error: 'A sale amount is required when recording a pending payment.' });
    return;
  }

  if (!packageTier) { res.status(422).json({ error: 'packageTier required' }); return; }
  if (count < 1 || count > 100) { res.status(422).json({ error: 'count must be between 1 and 100' }); return; }

  // Voucher security: a bulk batch must not be born expired (see POST /vouchers).
  const explicitExpiry = parseExplicitExpiry(expiresAt);
  if (!explicitExpiry.ok) { res.status(422).json({ error: explicitExpiry.error }); return; }

  // Staff cannot create bulk vouchers at all — must request approval
  if (req.adminUser!.role === 'Staff') {
    res.status(403).json({
      error: 'Staff cannot sell Bulk vouchers. Only Management may approve the sale. Submit an approval request.',
      requiresApproval: true
    });
    return;
  }

  // Manager must be clocked in to create bulk vouchers
  if (req.adminUser!.role === 'Manager') {
    const clockedIn = await requireClockedIn(req.adminUser!.id);
    if (!clockedIn) {
      res.status(403).json({ error: 'You must clock in before selling vouchers.' });
      return;
    }
  }

  // Lookup package
  const { rows: pkgs } = await pool.query(
    `SELECT tier_name, duration_min, data_limit_gb, is_uncapped, bandwidth_mbps_up, bandwidth_mbps_down, max_devices
     FROM packages WHERE tier_name = $1 AND deleted_at IS NULL`,
    [packageTier]
  );
  if (pkgs.length === 0) { res.status(422).json({ error: 'Package not found' }); return; }
  const pkg = pkgs[0];

  // Ruijie Cloud: mint all codes up front (one API call each, quantity=1) so the
  // HTTP work never happens inside the DB transaction.
  let ruijieMints: StaffRuijieMint[] = [];
  if (isRuijieCloudConfigured()) {
    for (let i = 0; i < count; i++) {
      const m = await staffRuijieMint(packageTier, `Bulk by ${req.adminUser!.fullName}`, {
        holderName: holderNameValue,
        holderPhone: holderPhoneValue,
      });
      if (!m) break;
      ruijieMints.push(m);
    }
  }
  const created: any[] = [];
  const ceoBatchId = crypto.randomUUID();
  const ceoSaleIds: string[] = [];
  const pendingSaleIds: string[] = [];
  const shelfDays = await loadShelfDays();

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    for (let i = 0; i < count; i++) {
      const code = ruijieMints.length > i ? ruijieMints[i].code : generateNumericPin();

      const security = prepareVoucherSecurity({
        code,
        packageTier,
        shelfDays,
        explicitExpiresAt: explicitExpiry.expiresAt,
      });

      const ruijieMint = ruijieMints.length > i ? ruijieMints[i] : null;
      const { rows } = await client.query(
        `INSERT INTO vouchers (code, duration_min, max_uses, expires_at, data_limit_gb, is_uncapped, bandwidth_mbps_up, bandwidth_mbps_down, sold_by, price_amount, package_tier, max_devices, holder_name, holder_phone, ruijie_sync_status, ruijie_voucher_id, serial_no, signature, shelf_expires_at, batch_id, batch_index, batch_count, is_disabled)
         VALUES ($1, $2, 1, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20, $21, $22) RETURNING *`,
        [code, pkg.duration_min, security.expires_at, pkg.data_limit_gb, pkg.is_uncapped, pkg.bandwidth_mbps_up, pkg.bandwidth_mbps_down, req.adminUser!.id, priceAmount || null, packageTier, pkg.max_devices, holderNameValue, holderPhoneValue,
         ruijieMint ? 'synced' : null, ruijieMint ? ruijieMint.code : null,
         security.serial_no, security.signature, security.shelf_expires_at, ceoBatchId, i, count, !!rail]
      );

      if (ruijieMints.length > i) {
        await client.query(RUIJIE_VOUCHER_AUDIT_SQL, [
          ruijieMints[i].code, packageTier, ruijieMints[i].userGroupId, ruijieMints[i].profile,
          ruijieMints[i].expiryTime ?? null, null, 'staff', null,
        ]);
      }

      // Log sale if price set (rail sales are booked by the payment
      // fulfilment on confirmation -- never before the client has paid)
      if (!rail && priceAmount && priceAmount > 0) {
        const paymentStatus = pendingPaymentValue ? 'pending_payment' : 'paid';
        const sale = await client.query(
          `INSERT INTO sales (voucher_id, voucher_code, sold_by, sold_by_name, amount, currency, payment_method, payment_reference, payment_status, payment_note)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
           RETURNING id`,
          [rows[0].id, rows[0].code, req.adminUser!.id, req.adminUser!.fullName, priceAmount, 'USD', saleMethod, saleReference, paymentStatus, pendingPaymentValue ? paymentNoteValue : null]
        );
        // Pending-payment vouchers are tracked as owed (not collected revenue).
        // Don't emit a "sale completed" notice until payment is marked received.
        if (pendingPaymentValue && sale?.rows?.[0]?.id) pendingSaleIds.push(String(sale.rows[0].id));
        if (!pendingPaymentValue && sale?.rows?.[0]?.id) ceoSaleIds.push(String(sale.rows[0].id));
      }
      created.push(rows[0]);
    }

    // Batch integrity: stamp the HMAC digest of every (code, serial) pair on
    // the whole batch, inside the same transaction, so the batch can be
    // re-audited later (GET /vouchers/batch/:batchId/integrity).
    const batchDigest = computeBatchDigest(created.map((v: any) => ({
      code: String(v.code || ''),
      serialNo: String(v.serial_no || ''),
    })));
    await client.query(
      'UPDATE vouchers SET batch_digest = $1 WHERE batch_id = $2',
      [batchDigest, ceoBatchId]
    );
    for (const v of created) v.batch_digest = batchDigest;

    if (ceoSaleIds.length > 0 && priceAmount && priceAmount > 0) {
      await queueBulkSaleNoticeInTransaction(client, {
        batchId: ceoBatchId,
        saleIds: ceoSaleIds,
        unitAmount: Number(priceAmount),
        totalAmount: Number(priceAmount) * ceoSaleIds.length,
        packageTier,
        paymentMethod: saleMethod,
        soldBy: req.adminUser!.fullName,
      });
    }

    await client.query('COMMIT');

    if (pendingSaleIds.length > 0) {
      void notifyPendingPaymentCreated({ saleIds: pendingSaleIds, batchId: ceoBatchId }).catch((err) => {
        console.error('[pending-payment] bulk create notice failed', err);
      });
    }

    if (rail) {
      const intent = await initiateVoucherSaleIntent({
        adminUser: req.adminUser!,
        amount: Number(priceAmount) * count,
        rail,
        purpose: 'voucher_sale',
        targetVoucherId: created[0].id,
        clientName: holderNameValue!,
        clientPhone: holderPhoneValue!,
        reasonForPayment: `Bulk vouchers ${created[0].code} x${count} — ${packageTier}`,
        packageTier,
        metadata: { packageTier, batchId: ceoBatchId, count, unitPrice: Number(priceAmount) },
      });
      if (!intent.ok) {
        await pool.query(`UPDATE vouchers SET deleted_at = NOW(), is_disabled = TRUE WHERE batch_id = $1`, [ceoBatchId]);
        res.status(502).json({ error: intent.error, batch_id: ceoBatchId });
        return;
      }
      await recordAuditLog(req.adminUser!.id, req.adminUser!.fullName, 'bulk_voucher_create', 'voucher', undefined, `Created ${count} vouchers for ${packageTier} · payment pending (${voucherSaleMethodLabel(rail)}, ref ${intent.reference})`);
      res.status(201).json({
        message: `${count} voucher(s) created — awaiting payment`,
        count,
        batch_id: ceoBatchId,
        vouchers: created.map((v: any) => attachVoucherVerifyUrl(v)),
        payment_pending: true,
        payment_method: voucherSaleMethodLabel(rail),
        intentId: intent.intentId,
        statusToken: intent.statusToken,
        redirectUrl: intent.redirectUrl ?? null,
        referenceNumber: intent.reference,
      });
      return;
    }

    await recordAuditLog(req.adminUser!.id, req.adminUser!.fullName, 'bulk_voucher_create', 'voucher', undefined, `Created ${count} vouchers for ${packageTier}${pendingPaymentValue ? ' · payment pending' : ''}`);
    res.status(201).json({
      message: `${count} voucher(s) created`,
      count,
      batch_id: ceoBatchId,
      vouchers: created.map((v: any) => attachVoucherVerifyUrl(v)),
      ...(pendingPaymentValue ? { payment_pending_collection: true, payment_status: 'pending_payment' } : {}),
    });
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
});

// ═══════════════════════════════════════════════════════
// Voucher Approval Workflow (Staff → Manager/CEO)
// ═══════════════════════════════════════════════════════

const APPROVAL_TIERS = ['PreMax', 'PreUltra', 'PreExecutive'];

async function insertAlert(type: string, severity: string, title: string, message: string, targetType: string, targetId: string, adminId?: string) {
  try {
    await pool.query(
      `INSERT INTO alerts (type, severity, title, message, target_type, target_id, admin_id) VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      [type, severity, title, message, targetType, targetId, adminId || null]
    );
  } catch (_) { /* alert logging is best-effort */ }
}

// Targeted reminder to ONE staff member about pending cash handover(s).
// Deduped: if an unacknowledged reminder of this type already exists for the
// staff member, do not insert another (staff see only their own alerts).
async function insertHandoverReminder(adminId: string, fullName: string, count: number, total: number) {
  try {
    await pool.query(
      `INSERT INTO alerts (type, severity, title, message, target_type, target_id, admin_id)
       SELECT 'cash_handover_reminder', 'warning', 'Cash Handover Required',
              $1, 'cash_handover', NULL, $2
       WHERE NOT EXISTS (
         SELECT 1 FROM alerts
         WHERE type = 'cash_handover_reminder' AND admin_id = $2 AND acknowledged = FALSE
       )`,
      [`You have ${count} pending cash sale(s) totalling $${total.toFixed(2)}. Submit your handover in My Sales before clocking out.`, adminId]
    );
  } catch (_) { /* alert logging is best-effort */ }
}

// Helper: check if user is clocked in (for Staff/Manager voucher creation)
async function requireClockedIn(adminId: string): Promise<boolean> {
  const { rows } = await pool.query(
    `SELECT id FROM staff_time_logs WHERE admin_user_id = $1 AND clock_out IS NULL LIMIT 1`,
    [adminId]
  );
  return rows.length > 0;
}

// Staff submits an approval request
adminRouter.post('/vouchers/request-approval', async (req: Request, res: Response) => {
  const { requestType, packageTier, priceAmount, count, code, maxUses, paymentMethod, paymentReference, holderName, holderPhone } = req.body as {
    requestType: string; packageTier: string; priceAmount?: number; count?: number; code?: string; maxUses?: number;
    paymentMethod?: string; paymentReference?: string; holderName?: string; holderPhone?: string;
  };

  if (!requestType || !packageTier) {
    res.status(422).json({ error: 'requestType and packageTier required' }); return;
  }
  if (requestType !== 'single' && requestType !== 'bulk') {
    res.status(422).json({ error: 'requestType must be single or bulk' }); return;
  }

  const { rows: pkgs } = await pool.query(
    'SELECT tier_name FROM packages WHERE tier_name = $1 AND deleted_at IS NULL', [packageTier]
  );
  if (pkgs.length === 0) { res.status(422).json({ error: 'Package not found' }); return; }

  // Staff can request bulk + restricted tiers; Manager/CEO bypasses
  if (req.adminUser!.role !== 'Staff') {
    res.status(403).json({ error: 'Only Staff need approval. Create vouchers directly.' }); return;
  }

  const holderNameValue = normalizeHolderName(holderName) ? normalizeHolderName(holderName)!.slice(0, 120) : null;
  const holderPhoneValue = holderPhone && holderPhone.trim() ? holderPhone.trim().slice(0, 32) : null;
  const { rows } = await pool.query(
    `INSERT INTO voucher_approvals (requested_by, requested_by_name, request_type, package_tier, voucher_count, price_amount, max_uses, voucher_data)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING *`,
    [req.adminUser!.id, req.adminUser!.fullName, requestType, packageTier, count || 1, priceAmount || null, maxUses || 1,
     JSON.stringify({
       code: code || null,
       paymentMethod: (paymentMethod && paymentMethod.trim()) ? paymentMethod.trim() : 'Cash',
       paymentReference: (paymentReference && paymentReference.trim()) ? paymentReference.trim() : null,
       holderName: holderNameValue,
       holderPhone: holderPhoneValue,
     })]
  );

  await recordAuditLog(req.adminUser!.id, req.adminUser!.fullName, 'voucher_approval_request', 'voucher_approval', rows[0].id,
    `Requested ${requestType} voucher(s) for ${packageTier}${priceAmount ? ' ($' + priceAmount + ')' : ''}`);

  // Alert for management + specific alert for the requesting staff
  await insertAlert('voucher_approval_request', 'info', 'Voucher Approval Request',
    `${req.adminUser!.fullName} requested ${count || 1} ${requestType} voucher(s) for ${packageTier}`,
    'voucher_approval', rows[0].id);
  await insertAlert('voucher_approval_submitted', 'info', 'Approval Request Submitted',
    `Your request for ${count || 1} ${requestType} voucher(s) for ${packageTier} has been submitted for approval.`,
    'voucher_approval', rows[0].id, req.adminUser!.id);

  res.status(201).json({ message: 'Approval request submitted. Awaiting management approval.', approval: rows[0] });
});

// Manager/CEO views pending approvals
adminRouter.get('/vouchers/pending-approvals', requirePermission(PERMISSIONS.COMPANY_ADMIN), async (_req: Request, res: Response) => {
  const { rows } = await pool.query(
    `SELECT * FROM voucher_approvals WHERE status = 'pending' ORDER BY created_at DESC`
  );
  res.json(rows);
});

// Manager/CEO approves a request
adminRouter.post('/vouchers/approvals/:id/approve', requirePermission(PERMISSIONS.COMPANY_ADMIN), async (req: Request, res: Response) => {
  const { id } = req.params;

  const { rows: existing } = await pool.query(
    'SELECT * FROM voucher_approvals WHERE id = $1', [id]
  );
  if (existing.length === 0) { res.status(404).json({ error: 'Approval request not found' }); return; }
  const approval = existing[0];
  if (approval.status !== 'pending') { res.status(400).json({ error: 'Request already ' + approval.status }); return; }

  const pkgRes = await pool.query(
    `SELECT tier_name, duration_min, data_limit_gb, is_uncapped, bandwidth_mbps_up, bandwidth_mbps_down, max_devices
     FROM packages WHERE tier_name = $1 AND deleted_at IS NULL`, [approval.package_tier]
  );
  if (pkgRes.rows.length === 0) { res.status(422).json({ error: 'Package not found' }); return; }
  const pkg = pkgRes.rows[0];

  const created: any[] = [];
  const count = approval.voucher_count || 1;
  const ceoSaleIds: string[] = [];
  const batchId = crypto.randomUUID();
  const shelfDays = await loadShelfDays();

  // Ruijie Cloud: mint all codes up front so HTTP work happens before BEGIN.
  let ruijieMints: StaffRuijieMint[] = [];
  const approvalHolderName = normalizeHolderName(approval.voucher_data?.holderName) ? normalizeHolderName(approval.voucher_data?.holderName)!.slice(0, 120) : null;
  const approvalHolderPhone = approval.voucher_data?.holderPhone && String(approval.voucher_data.holderPhone).trim()
    ? String(approval.voucher_data.holderPhone).trim().slice(0, 32)
    : null;
  if (isRuijieCloudConfigured()) {
    for (let i = 0; i < count; i++) {
      const m = await staffRuijieMint(approval.package_tier, `Approval by ${req.adminUser!.fullName}`, {
        holderName: approvalHolderName,
        holderPhone: approvalHolderPhone,
      });
      if (!m) break;
      ruijieMints.push(m);
    }
  }

  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    for (let i = 0; i < count; i++) {
      const voucherCode = ruijieMints.length > i
        ? ruijieMints[i].code
        : (approval.request_type === 'single' && approval.voucher_data?.code
          ? String(approval.voucher_data.code || '').trim().toLowerCase()
          : generateNumericPin());

      const security = prepareVoucherSecurity({
        code: voucherCode,
        packageTier: approval.package_tier,
        shelfDays,
      });

      const ruijieMint = ruijieMints.length > i ? ruijieMints[i] : null;
      const { rows: vrows } = await client.query(
        `INSERT INTO vouchers (code, duration_min, max_uses, expires_at, data_limit_gb, is_uncapped, bandwidth_mbps_up, bandwidth_mbps_down, sold_by, price_amount, package_tier, max_devices, holder_name, holder_phone, ruijie_sync_status, ruijie_voucher_id, serial_no, signature, shelf_expires_at, batch_id, batch_index, batch_count)
         VALUES ($1, $2, $3, NULL, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20, $21) RETURNING *`,
         [voucherCode, pkg.duration_min, approval.max_uses || 1, pkg.data_limit_gb, pkg.is_uncapped, pkg.bandwidth_mbps_up, pkg.bandwidth_mbps_down,
          approval.requested_by, approval.price_amount || null, approval.package_tier, pkg.max_devices,
          approvalHolderName, approvalHolderPhone,
          ruijieMint ? 'synced' : null, ruijieMint ? ruijieMint.code : null,
          security.serial_no, security.signature, security.shelf_expires_at, batchId, i, count]
      );

      if (ruijieMints.length > i) {
        await client.query(RUIJIE_VOUCHER_AUDIT_SQL, [
          ruijieMints[i].code, approval.package_tier, ruijieMints[i].userGroupId, ruijieMints[i].profile,
          ruijieMints[i].expiryTime ?? null, null, 'staff', null,
        ]);
      }

      if (approval.price_amount && approval.price_amount > 0) {
        const sale = await client.query(
          `INSERT INTO sales (voucher_id, voucher_code, sold_by, sold_by_name, amount, currency, payment_method, payment_reference)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
           RETURNING id`,
          [vrows[0].id, vrows[0].code, approval.requested_by, approval.requested_by_name, approval.price_amount, 'USD',
           approval.voucher_data?.paymentMethod || 'Cash', approval.voucher_data?.paymentReference || null]
        );
        if (sale?.rows?.[0]?.id) ceoSaleIds.push(String(sale.rows[0].id));
      }
      created.push(vrows[0]);
    }

    // Batch integrity digest, stamped in-transaction (see bulk route).
    const batchDigest = computeBatchDigest(created.map((v: any) => ({
      code: String(v.code || ''),
      serialNo: String(v.serial_no || ''),
    })));
    await client.query('UPDATE vouchers SET batch_digest = $1 WHERE batch_id = $2', [batchDigest, batchId]);
    for (const v of created) v.batch_digest = batchDigest;

    if (ceoSaleIds.length > 0 && approval.price_amount && approval.price_amount > 0) {
      await queueBulkSaleNoticeInTransaction(client, {
        batchId: `approval:${id}`,
        saleIds: ceoSaleIds,
        unitAmount: Number(approval.price_amount),
        totalAmount: Number(approval.price_amount) * ceoSaleIds.length,
        packageTier: approval.package_tier,
        paymentMethod: approval.voucher_data?.paymentMethod || 'Cash',
        soldBy: approval.requested_by_name,
      });
    }

    await client.query(
      `UPDATE voucher_approvals SET status = 'approved', approved_by = $1, approved_by_name = $2, approved_at = NOW(), updated_at = NOW(), voucher_data = $3::jsonb
       WHERE id = $4`,
      [req.adminUser!.id, req.adminUser!.fullName, JSON.stringify({
        ...(approval.voucher_data && typeof approval.voucher_data === 'object' ? approval.voucher_data : {}),
        codes: created.map((v: any) => v.code),
      }), id]
    );

    await client.query('COMMIT');

    await recordAuditLog(req.adminUser!.id, req.adminUser!.fullName, 'voucher_approval_approve', 'voucher_approval', id,
      `Approved ${count} ${approval.request_type} voucher(s) for ${approval.package_tier} (requested by ${approval.requested_by_name})`);

    await insertAlert('voucher_approval_approved', 'success', 'Voucher Request Approved',
      `${approval.requested_by_name}'s ${approval.request_type} voucher request for ${approval.package_tier} was approved by ${req.adminUser!.fullName}`,
      'voucher_approval', id);
    await insertAlert('voucher_approval_approved_notify', 'success', 'Your Voucher Request Was Approved',
      `Your ${approval.request_type} voucher request for ${approval.package_tier} was approved by ${req.adminUser!.fullName}. You can now download the vouchers.`,
      'voucher_approval', id, approval.requested_by);

    res.json({ message: `${count} voucher(s) approved and created`, count, batch_id: batchId, vouchers: created.map((v: any) => attachVoucherVerifyUrl(v)) });
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
});

// Manager/CEO rejects a request
adminRouter.post('/vouchers/approvals/:id/reject', requirePermission(PERMISSIONS.COMPANY_ADMIN), async (req: Request, res: Response) => {
  const { id } = req.params;
  const { rows: existing } = await pool.query('SELECT * FROM voucher_approvals WHERE id = $1', [id]);
  if (existing.length === 0) { res.status(404).json({ error: 'Approval request not found' }); return; }
  if (existing[0].status !== 'pending') { res.status(400).json({ error: 'Request already ' + existing[0].status }); return; }

  await pool.query(
    `UPDATE voucher_approvals SET status = 'rejected', approved_by = $1, approved_by_name = $2, approved_at = NOW(), updated_at = NOW()
     WHERE id = $3`,
    [req.adminUser!.id, req.adminUser!.fullName, id]
  );

  await recordAuditLog(req.adminUser!.id, req.adminUser!.fullName, 'voucher_approval_reject', 'voucher_approval', id,
    `Rejected ${existing[0].request_type} voucher request for ${existing[0].package_tier} by ${existing[0].requested_by_name}`);

  await insertAlert('voucher_approval_rejected', 'warning', 'Voucher Request Rejected',
    `${existing[0].requested_by_name}'s ${existing[0].request_type} voucher request for ${existing[0].package_tier} was rejected by ${req.adminUser!.fullName}`,
    'voucher_approval', id);
  await insertAlert('voucher_approval_rejected_notify', 'warning', 'Your Voucher Request Was Rejected',
    `Your ${existing[0].request_type} voucher request for ${existing[0].package_tier} was rejected by ${req.adminUser!.fullName}.`,
    'voucher_approval', id, existing[0].requested_by);

  res.json({ message: 'Request rejected' });
});

// Staff views their approved/rejected requests
adminRouter.get('/vouchers/my-approvals', async (req: Request, res: Response) => {
  const { rows } = await pool.query(
    `SELECT * FROM voucher_approvals WHERE requested_by = $1 ORDER BY created_at DESC LIMIT 50`,
    [req.adminUser!.id]
  );
  res.json(rows);
});

// ═══════════════════════════════════════════════════════
// Staff Dashboard Stats (own data only)
// ═══════════════════════════════════════════════════════

adminRouter.get('/staff/stats', async (req: Request, res: Response) => {
  const staffId = req.adminUser!.id;

  const { rows: activeSessions } = await pool.query(`
    SELECT COUNT(*)::int AS count FROM users
    WHERE session_expires_at > NOW()
    AND voucher_code IN (SELECT code FROM vouchers WHERE sold_by = $1)
  `, [staffId]);

  const { rows: totalUsers } = await pool.query(`
    SELECT COUNT(*)::int AS count FROM users
    WHERE voucher_code IN (SELECT code FROM vouchers WHERE sold_by = $1)
  `, [staffId]);

  const { rows: vouchersCreated } = await pool.query(`
    SELECT COUNT(*)::int AS count FROM vouchers WHERE sold_by = $1
  `, [staffId]);

  const { rows: vouchersUsed } = await pool.query(`
    SELECT COUNT(*)::int AS count FROM vouchers
    WHERE sold_by = $1 AND used_count > 0
  `, [staffId]);

  res.json({
    activeSessions: activeSessions[0].count,
    totalUsers: totalUsers[0].count,
    vouchersCreated: vouchersCreated[0].count,
    vouchersUsed: vouchersUsed[0].count,
  });
});

// ═══════════════════════════════════════════════════════
// Cash Handover Routes (Staff → Manager/CEO)
// ═══════════════════════════════════════════════════════

const HANDOVER_EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

/**
 * Who receives a handover email. Exactly two audiences, never a staff blast:
 *  - every approved CEO/Manager account (the reviewers), and
 *  - ONLY the one staff member the handover belongs to (the submitter on
 *    submit; the handover's owner on approve/reject).
 *
 * Other staff accounts are never included. CASH_HANDOVER_RECIPIENTS is
 * additive, so an extra mailbox (e.g. accounts@) can be copied without
 * dropping the managers or widening the staff audience.
 * Falls back to admin@preyone.com so a production with no manager account
 * still notifies someone.
 */
export async function cashHandoverRecipients(relatedStaffEmail?: string | null): Promise<string[]> {
  const out = new Set<string>();

  // Management reviewers (CEO + Manager) are always included.
  try {
    const result = await pool.query(
      `SELECT email FROM admin_users
        WHERE role IN ('CEO', 'Manager') AND approved = TRUE
          AND deleted_at IS NULL AND email IS NOT NULL`
    );
    for (const row of result?.rows ?? []) {
      const email = String(row.email || '').trim().toLowerCase();
      if (HANDOVER_EMAIL_RE.test(email)) out.add(email);
    }
  } catch (err) {
    console.error('Handover recipient lookup failed:', err);
  }

  // Optional extra recipients are added on top of the reviewers.
  const configured = (process.env.CASH_HANDOVER_RECIPIENTS || '')
    .split(/[,;]/)
    .map((email) => email.trim().toLowerCase())
    .filter((email) => HANDOVER_EMAIL_RE.test(email));
  for (const email of configured) out.add(email);

  // Only the staff member this handover belongs to gets the staff copy.
  if (relatedStaffEmail && HANDOVER_EMAIL_RE.test(relatedStaffEmail.trim().toLowerCase())) {
    out.add(relatedStaffEmail.trim().toLowerCase());
  }

  if (out.size === 0) out.add('admin@preyone.com');
  return [...out];
}

async function staffEmailFor(staffId: string): Promise<string | null> {
  try {
    const { rows } = await pool.query(
      `SELECT email FROM admin_users WHERE id = $1 AND deleted_at IS NULL`,
      [staffId]
    );
    return rows[0]?.email ?? null;
  } catch {
    return null;
  }
}

// Get sales available for handover (Staff's unhanded sales)
adminRouter.get('/cash-handovers/available-sales', async (req: Request, res: Response) => {
  const { rows } = await pool.query(
    `SELECT s.*, v.code AS voucher_code, v.package_tier
     FROM sales s
     INNER JOIN vouchers v ON v.id = s.voucher_id
     WHERE s.sold_by = $1 AND (s.handover_status IS NULL OR s.handover_status = 'pending')
       AND (s.payment_method IS NULL OR s.payment_method = 'Cash') AND s.voided_at IS NULL
       AND (s.payment_status IS NULL OR s.payment_status = 'paid')
     ORDER BY s.sold_at DESC`,
    [req.adminUser!.id]
  );
  const totalAvailable = rows.reduce((sum: number, r: any) => sum + (parseFloat(r.amount) || 0), 0);
  res.json({ sales: rows, totalAvailable, count: rows.length });
});

// Staff submits a cash handover
adminRouter.post('/cash-handovers', async (req: Request, res: Response) => {
  const { saleIds } = req.body as { saleIds: string[] };
  if (!saleIds || saleIds.length === 0) {
    res.status(422).json({ error: 'At least one sale required' }); return;
  }

  // Verify all sales belong to this staff and are unhanded
  const { rows: sales } = await pool.query(
    `SELECT s.* FROM sales s
     WHERE s.id = ANY($1::uuid[]) AND s.sold_by = $2 AND (s.handover_status IS NULL OR s.handover_status = 'pending')
       AND (s.payment_method IS NULL OR s.payment_method = 'Cash') AND s.voided_at IS NULL
       AND (s.payment_status IS NULL OR s.payment_status = 'paid')`,
    [saleIds, req.adminUser!.id]
  );

  if (sales.length !== saleIds.length) {
    res.status(422).json({ error: 'Some sales not found, already handed over, or not yours' }); return;
  }

  const totalAmount = sales.reduce((sum: number, s: any) => sum + (parseFloat(s.amount) || 0), 0);

  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    const { rows: handovers } = await client.query(
      `INSERT INTO cash_handovers (staff_id, staff_name, total_amount, sale_count)
       VALUES ($1, $2, $3, $4) RETURNING *`,
      [req.adminUser!.id, req.adminUser!.fullName, totalAmount, sales.length]
    );
    const handover = handovers[0];

    // Update all sales in this handover
    await client.query(
      `UPDATE sales SET handover_id = $1, handover_status = 'handed_over'
       WHERE id = ANY($2::uuid[])`,
      [handover.id, saleIds]
    );

    await client.query('COMMIT');

    await recordAuditLog(req.adminUser!.id, req.adminUser!.fullName, 'cash_handover_submit', 'cash_handover', handover.id,
      `Handed over $${totalAmount.toFixed(2)} from ${sales.length} sale(s)`);

    await insertAlert('cash_handover_request', 'info', 'Cash Handover Submitted',
      `${req.adminUser!.fullName} handed over $${totalAmount.toFixed(2)} from ${sales.length} sale(s) for approval`,
      'cash_handover', handover.id);

    // The staff member acted on their reminder(s) — clear them so the next
    // pending sale (if any) raises a fresh, accurate reminder instead of
    // being hidden behind a stale unacknowledged one.
    try {
      await pool.query(
        `UPDATE alerts SET acknowledged = TRUE
         WHERE type = 'cash_handover_reminder' AND admin_id = $1 AND acknowledged = FALSE`,
        [req.adminUser!.id]
      );
    } catch (_) { /* best-effort */ }

    void cashHandoverRecipients(req.adminUser!.email)
      .then((recipients) => sendCashHandoverSubmittedEmail(recipients, {
        handoverId: handover.id,
        staffName: req.adminUser!.fullName,
        amount: totalAmount,
        saleCount: sales.length,
        submittedAt: handover.created_at,
      }))
      .catch((err) => console.error('Handover submitted email failed:', err));

    res.status(201).json({ message: `Handover of $${totalAmount.toFixed(2)} submitted for approval`, handover });
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
});

// Manager/CEO views pending handovers
adminRouter.get('/cash-handovers/pending', requirePermission(PERMISSIONS.COMPANY_ADMIN), async (_req: Request, res: Response) => {
  const { rows } = await pool.query(
    `SELECT * FROM cash_handovers WHERE status = 'pending' ORDER BY created_at DESC`
  );
  // Include the sales for each handover
  const result = [];
  for (const h of rows) {
    const { rows: sales } = await pool.query(
      `SELECT s.*, v.code AS voucher_code, v.package_tier
       FROM sales s
       INNER JOIN vouchers v ON v.id = s.voucher_id
       WHERE s.handover_id = $1`,
      [h.id]
    );
    result.push({ ...h, sales });
  }
  res.json(result);
});

// Manager/CEO approves a handover
adminRouter.post('/cash-handovers/:id/approve', requirePermission(PERMISSIONS.COMPANY_ADMIN), async (req: Request, res: Response) => {
  const { id } = req.params;
  const { rows: existing } = await pool.query('SELECT * FROM cash_handovers WHERE id = $1', [id]);
  if (existing.length === 0) { res.status(404).json({ error: 'Handover not found' }); return; }
  if (existing[0].status !== 'pending') { res.status(400).json({ error: 'Handover already ' + existing[0].status }); return; }

  await pool.query(
    `UPDATE cash_handovers SET status = 'approved', approved_by = $1, approved_by_name = $2, approved_at = NOW()
     WHERE id = $3`,
    [req.adminUser!.id, req.adminUser!.fullName, id]
  );

  await recordAuditLog(req.adminUser!.id, req.adminUser!.fullName, 'cash_handover_approve', 'cash_handover', id,
    `Approved handover of $${parseFloat(existing[0].total_amount).toFixed(2)} from ${existing[0].staff_name}`);

  await insertAlert('cash_handover_approved', 'success', 'Cash Handover Approved',
    `${existing[0].staff_name}'s cash handover of $${parseFloat(existing[0].total_amount).toFixed(2)} was approved by ${req.adminUser!.fullName}`,
    'cash_handover', id);

  // Targeted follow-up for the staff member: tell them whether they are now
  // clear to clock out (pending CASH sales must all be handed over first).
  if (existing[0].staff_id) {
    let remaining = 0;
    let remainingTotal = 0;
    try {
      const { rows: rem } = await pool.query(
        `SELECT COUNT(*)::int AS cnt, COALESCE(SUM(amount), 0)::numeric AS total
         FROM sales
         WHERE sold_by = $1 AND (handover_status IS NULL OR handover_status = 'pending')
           AND (payment_method IS NULL OR payment_method = 'Cash') AND voided_at IS NULL
           AND (payment_status IS NULL OR payment_status = 'paid')`,
        [existing[0].staff_id]
      );
      remaining = rem[0]?.cnt ?? 0;
      remainingTotal = parseFloat(String(rem[0]?.total ?? 0));
    } catch (_) { /* best-effort */ }
    const msg = remaining > 0
      ? `Your handover of $${parseFloat(existing[0].total_amount).toFixed(2)} was approved by ${req.adminUser!.fullName}. You still have ${remaining} pending cash sale(s) ($${remainingTotal.toFixed(2)}) to hand over before you can clock out.`
      : `Your handover of $${parseFloat(existing[0].total_amount).toFixed(2)} was approved by ${req.adminUser!.fullName}. Your sales are fully handed over — you can now clock out.`;
    await insertAlert('cash_handover_approved', 'success', 'Handover Approved', msg, 'cash_handover', id, existing[0].staff_id);

    const staffEmail = await staffEmailFor(existing[0].staff_id);
    void cashHandoverRecipients(staffEmail)
      .then((recipients) => sendCashHandoverDecisionEmail(recipients, 'approved', {
        handoverId: id,
        staffName: existing[0].staff_name,
        amount: parseFloat(existing[0].total_amount),
        saleCount: existing[0].sale_count,
        submittedAt: existing[0].created_at,
        decidedBy: req.adminUser!.fullName,
        remainingCount: remaining,
        remainingAmount: remainingTotal,
      }))
      .catch((err) => console.error('Handover approved email failed:', err));
  }

  res.json({ message: 'Cash handover approved' });
});

// Manager/CEO rejects a handover
adminRouter.post('/cash-handovers/:id/reject', requirePermission(PERMISSIONS.COMPANY_ADMIN), async (req: Request, res: Response) => {
  const { id } = req.params;
  const { rows: existing } = await pool.query('SELECT * FROM cash_handovers WHERE id = $1', [id]);
  if (existing.length === 0) { res.status(404).json({ error: 'Handover not found' }); return; }
  if (existing[0].status !== 'pending') { res.status(400).json({ error: 'Handover already ' + existing[0].status }); return; }

  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    await client.query(
      `UPDATE cash_handovers SET status = 'rejected', approved_by = $1, approved_by_name = $2, approved_at = NOW()
       WHERE id = $3`,
      [req.adminUser!.id, req.adminUser!.fullName, id]
    );

    // Return sales to pending status
    await client.query(
      `UPDATE sales SET handover_id = NULL, handover_status = 'pending'
       WHERE handover_id = $1`,
      [id]
    );

    await client.query('COMMIT');

    await recordAuditLog(req.adminUser!.id, req.adminUser!.fullName, 'cash_handover_reject', 'cash_handover', id,
      `Rejected handover of $${parseFloat(existing[0].total_amount).toFixed(2)} from ${existing[0].staff_name}`);

    await insertAlert('cash_handover_rejected', 'warning', 'Cash Handover Rejected',
      `${existing[0].staff_name}'s cash handover of $${parseFloat(existing[0].total_amount).toFixed(2)} was rejected by ${req.adminUser!.fullName}. Sales returned to pending.`,
      'cash_handover', id);

    // Targeted follow-up: the staff member must fix and resubmit.
    if (existing[0].staff_id) {
      await insertAlert('cash_handover_rejected', 'warning', 'Handover Rejected',
        `Your handover of $${parseFloat(existing[0].total_amount).toFixed(2)} was rejected by ${req.adminUser!.fullName}. The ${existing[0].sale_count} sale(s) are back to pending — submit a new handover before clocking out.`,
        'cash_handover', id, existing[0].staff_id);

      const staffEmail = await staffEmailFor(existing[0].staff_id);
      void cashHandoverRecipients(staffEmail)
        .then((recipients) => sendCashHandoverDecisionEmail(recipients, 'rejected', {
          handoverId: id,
          staffName: existing[0].staff_name,
          amount: parseFloat(existing[0].total_amount),
          saleCount: existing[0].sale_count,
          submittedAt: existing[0].created_at,
          decidedBy: req.adminUser!.fullName,
          remainingCount: existing[0].sale_count,
          remainingAmount: parseFloat(existing[0].total_amount),
        }))
        .catch((err) => console.error('Handover rejected email failed:', err));
    }

    res.json({ message: 'Cash handover rejected. Sales returned to pending.' });
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
});

// Staff views their handover history
adminRouter.get('/cash-handovers/my', async (req: Request, res: Response) => {
  const { rows } = await pool.query(
    `SELECT * FROM cash_handovers WHERE staff_id = $1 ORDER BY created_at DESC LIMIT 50`,
    [req.adminUser!.id]
  );
  res.json(rows);
});

// ═══════════════════════════════════════════════════════
// NEW: Customer Experience KPIs
// ═══════════════════════════════════════════════════════

adminRouter.get('/customer-kpis', requirePermission(PERMISSIONS.COMPANY_ADMIN), async (_req: Request, res: Response) => {
  // Average session duration
  const { rows: avgSession } = await pool.query(`
    SELECT COALESCE(AVG(EXTRACT(EPOCH FROM (COALESCE(session_expires_at, NOW()) - created_at)) / 60), 0)::float AS avg_duration_min
    FROM users WHERE session_expires_at IS NOT NULL
  `);

  // Average data per user
  const { rows: avgData } = await pool.query(`
    SELECT COALESCE(AVG(data_used_bytes), 0)::bigint AS avg_bytes_per_user
    FROM wispr_profiles
  `);

  // Reconnection rate (users who have used multiple vouchers)
  const { rows: reconnectStats } = await pool.query(`
    SELECT
      COUNT(DISTINCT mac_address) AS unique_macs,
      COUNT(*)::int AS total_uses,
      CASE WHEN COUNT(DISTINCT mac_address) > 0
        THEN ROUND((COUNT(*)::numeric - COUNT(DISTINCT mac_address)::numeric) / COUNT(*)::numeric * 100, 1)
        ELSE 0 END AS reconnect_rate
    FROM voucher_redemptions
  `);

  // Top packages sold
  const { rows: topPackages } = await pool.query(`
    SELECT COALESCE(v.package_tier, 'Unknown') AS package_tier, COUNT(s.id)::int AS count
    FROM sales s
    JOIN vouchers v ON v.id = s.voucher_id
    WHERE v.package_tier IS NOT NULL AND s.voided_at IS NULL
    GROUP BY v.package_tier ORDER BY count DESC LIMIT 5
  `);

  // Session success rate (ratio of completed sessions)
  const totalUsers = (await pool.query('SELECT COUNT(*)::int AS count FROM users')).rows[0].count;
  const expiredSessions = (await pool.query(`
    SELECT COUNT(*)::int AS count FROM users WHERE session_expires_at IS NOT NULL AND session_expires_at <= NOW()
  `)).rows[0].count;

  res.json({
    avgSessionDurationMin: Math.round(avgSession[0].avg_duration_min * 10) / 10,
    avgBytesPerUser: avgData[0].avg_bytes_per_user,
    reconnectRate: reconnectStats[0].reconnect_rate || 0,
    uniqueMacs: reconnectStats[0].unique_macs || 0,
    totalRedemptionUses: reconnectStats[0].total_uses || 0,
    topPackages,
    totalUsers,
    completedSessions: expiredSessions,
    completionRate: totalUsers > 0 ? Math.round((expiredSessions / totalUsers) * 1000) / 10 : 0,
  });
});

// ═══════════════════════════════════════════════════════
// NEW: Network-wide QoS View
// ═══════════════════════════════════════════════════════

adminRouter.get('/qos-view', async (_req: Request, res: Response) => {
  const { rows: qosData } = await pool.query(`
    SELECT
      u.id AS user_id, u.full_name, u.mac_address, u.ip_address, u.voucher_code,
      wp.bandwidth_up_kbps, wp.bandwidth_down_kbps,
      wp.data_used_bytes, wp.data_quota_bytes, wp.is_uncapped,
      wp.session_start,
      p.bandwidth_mbps_up AS package_bw_up, p.bandwidth_mbps_down AS package_bw_down,
      p.tier_name, p.display_name
    FROM wispr_profiles wp
    INNER JOIN users u ON u.id = wp.user_id
    LEFT JOIN vouchers v ON UPPER(u.voucher_code) = UPPER(v.code)
    LEFT JOIN packages p ON v.data_limit_gb IS NOT DISTINCT FROM p.data_limit_gb AND p.deleted_at IS NULL
      AND v.bandwidth_mbps_up = p.bandwidth_mbps_up
      AND v.bandwidth_mbps_down = p.bandwidth_mbps_down
    WHERE wp.session_end IS NULL
    ORDER BY wp.data_used_bytes DESC
  `);

  // Aggregate QoS stats
  const totalProfiles = qosData.length;
  const throttled = qosData.filter((r: any) => r.bandwidth_up_kbps < (r.package_bw_up || 0) * 1000).length;

  res.json({
    totalActiveProfiles: totalProfiles,
    throttledUsers: throttled,
    matchingQoS: totalProfiles - throttled,
    profiles: qosData,
  });
});

// ═══════════════════════════════════════════════════════
// Notification counts for polling
// ═══════════════════════════════════════════════════════

adminRouter.get('/notifications/count', async (req: Request, res: Response) => {
  const role = req.adminUser!.role;
  const result: any = {};

  // Unread broadcasts for all roles
  const { rows: unreadBcasts } = await pool.query(
    `SELECT COUNT(*)::int AS count FROM broadcast_notifications WHERE NOT (read_by @> $1::jsonb)`,
    [JSON.stringify([req.adminUser!.id])]
  );
  result.unreadBroadcasts = unreadBcasts[0].count;

  if (role === 'CEO' || role === 'Manager') {
    const { rows: pendingApprovals } = await pool.query(
      `SELECT COUNT(*)::int AS count FROM voucher_approvals WHERE status = 'pending'`
    );
    const { rows: pendingHandovers } = await pool.query(
      `SELECT COUNT(*)::int AS count FROM cash_handovers WHERE status = 'pending'`
    );
    const { rows: pendingStaff } = await pool.query(
      `SELECT COUNT(*)::int AS count FROM admin_users WHERE role IN ('Staff', 'Manager') AND approved = FALSE AND deleted_at IS NULL`
    );
    result.pendingApprovals = pendingApprovals[0].count;
    result.pendingHandovers = pendingHandovers[0].count;
    result.pendingStaff = pendingStaff[0].count;
  }

  if (role === 'Staff') {
    const { rows: approved } = await pool.query(
      `SELECT COUNT(*)::int AS count FROM voucher_approvals WHERE requested_by = $1 AND status = 'approved' AND (voucher_data->>'notified' IS NULL OR voucher_data->>'notified' = 'false')`,
      [req.adminUser!.id]
    );
    result.newApproved = approved[0].count;
  }

  // Total = sum of all pending items
  result.total = (result.pendingApprovals || 0) + (result.pendingHandovers || 0) + (result.newApproved || 0) + result.unreadBroadcasts;

  res.json(result);
});

// Allow Staff to mark notifications as seen
adminRouter.post('/notifications/acknowledge', async (req: Request, res: Response) => {
  if (req.adminUser!.role === 'Staff') {
    await pool.query(
      `UPDATE voucher_approvals SET voucher_data = jsonb_set(COALESCE(voucher_data, '{}'::jsonb), '{notified}', '"true"')
       WHERE requested_by = $1 AND status = 'approved' AND (voucher_data->>'notified' IS NULL OR voucher_data->>'notified' = 'false')`,
      [req.adminUser!.id]
    );
  }
  res.json({ message: 'ok' });
});

// ═══════════════════════════════════════════════════════
// NEW: Bandwidth Snapshot ingestion (for Ruijie AP integration)
// ═══════════════════════════════════════════════════════

adminRouter.post('/bandwidth/snapshot', async (req: Request, res: Response) => {
  const { apId, bytesUp, bytesDown, clientsCount } = req.body as {
    apId: string; bytesUp: number; bytesDown: number; clientsCount?: number;
  };
  if (!apId) { res.status(422).json({ error: 'apId required' }); return; }
  const { rows } = await pool.query(
    `INSERT INTO ap_bandwidth_snapshots (ap_id, bytes_up, bytes_down, clients_count)
     VALUES ($1, $2, $3, $4) RETURNING *`,
    [apId, bytesUp || 0, bytesDown || 0, clientsCount || 0]
  );
  res.status(201).json(rows[0]);
});

// ═══════════════════════════════════════════════════════
// CEO: Package Management (CRUD)
// ═══════════════════════════════════════════════════════

adminRouter.get('/packages/manage', requirePermission(PERMISSIONS.SYSTEM_DEVELOPER), async (_req: Request, res: Response) => {
  const { rows } = await pool.query(`
    SELECT p.*,
           s.sync_status AS ruijie_sync_status,
           s.last_error AS ruijie_sync_error,
           (vp.id IS NOT NULL) AS ruijie_mapped
      FROM packages p
      LEFT JOIN ruijie_user_group_sync s ON s.tier_name = p.tier_name
      LEFT JOIN voucher_profiles vp ON vp.tier_name = p.tier_name AND vp.active = TRUE
     WHERE p.deleted_at IS NULL
     ORDER BY p.price_amount ASC`);
  res.json(rows);
});

adminRouter.post('/packages', requirePermission(PERMISSIONS.SYSTEM_DEVELOPER), async (req: Request, res: Response) => {
  const { tierName, displayName, priceAmount, priceCurrency, billingPeriod, durationMin, dataLimitGb, isUncapped, bandwidthUp, bandwidthDown, maxDevices } = req.body as any;
  if (!tierName || !displayName || priceAmount === undefined) {
    res.status(422).json({ error: 'tierName, displayName, and priceAmount are required' }); return;
  }
  const { rows } = await pool.query(
    `INSERT INTO packages (tier_name, display_name, price_amount, price_currency, billing_period, duration_min, data_limit_gb, is_uncapped, bandwidth_mbps_up, bandwidth_mbps_down, max_devices)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING *`,
    [tierName, displayName, priceAmount, priceCurrency || 'USD', billingPeriod || 'daily', durationMin || 1440, dataLimitGb ?? null, !!isUncapped, bandwidthUp || 2, bandwidthDown || 2, maxDevices ?? null]
  );
  await recordAuditLog(req.adminUser!.id, req.adminUser!.fullName, 'package_create', 'package', rows[0].id, `Created package ${tierName}`);
  // Provision the Ruijie User Group on a throttled background call so the tier
  // becomes sellable (voucher_profiles mapping) without blocking/failing the
  // save on Ruijie quota. The admin UI reads ruijie_user_group_queued.
  const ruijieUserGroupQueued = queueRuijieUserGroupProvisioning(rows[0].tier_name);
  res.status(201).json({ ...rows[0], ruijie_user_group_queued: ruijieUserGroupQueued });
});

adminRouter.put('/packages/:id', requirePermission(PERMISSIONS.SYSTEM_DEVELOPER), async (req: Request, res: Response) => {
  const { id } = req.params;
  const fields = req.body as any;
  const sets: string[] = []; const vals: any[] = []; let idx = 1;
  for (const [k, v] of Object.entries(fields)) {
    const col = ({ tierName: 'tier_name', displayName: 'display_name', priceAmount: 'price_amount', priceCurrency: 'price_currency', billingPeriod: 'billing_period', durationMin: 'duration_min', dataLimitGb: 'data_limit_gb', isUncapped: 'is_uncapped', bandwidthUp: 'bandwidth_mbps_up', bandwidthDown: 'bandwidth_mbps_down', maxDevices: 'max_devices' } as any)[k];
    if (col) { sets.push(`${col} = $${idx++}`); vals.push(v); }
  }
  if (sets.length === 0) { res.status(422).json({ error: 'No valid fields' }); return; }
  vals.push(id);
  const { rows } = await pool.query(`UPDATE packages SET ${sets.join(', ')}, updated_at = NOW() WHERE id = $${idx} RETURNING *`, vals);
  if (rows.length === 0) { res.status(404).json({ error: 'Package not found' }); return; }
  await recordAuditLog(req.adminUser!.id, req.adminUser!.fullName, 'package_update', 'package', id, `Updated package ${rows[0].tier_name}`);
  const ruijieUserGroupQueued = queueRuijieUserGroupProvisioning(rows[0].tier_name);
  res.json({ ...rows[0], ruijie_user_group_queued: ruijieUserGroupQueued });
});

adminRouter.delete('/packages/:id', requirePermission(PERMISSIONS.SYSTEM_DEVELOPER), async (req: Request, res: Response) => {
  const { id } = req.params;
  const { rows } = await pool.query('UPDATE packages SET deleted_at = NOW(), status = \'archived\' WHERE id = $1 AND deleted_at IS NULL RETURNING tier_name', [id]);
  if (rows.length === 0) { res.status(404).json({ error: 'Package not found' }); return; }
  await recordAuditLog(req.adminUser!.id, req.adminUser!.fullName, 'package_delete', 'package', id, `Deleted package ${rows[0].tier_name}`);
  res.json({ message: `Package ${rows[0].tier_name} deleted` });
});

// ═══════════════════════════════════════════════════════
// CEO: Maintenance Mode
// ═══════════════════════════════════════════════════════

adminRouter.get('/maintenance', requirePermission(PERMISSIONS.SYSTEM_DEVELOPER), async (_req: Request, res: Response) => {
  const { rows } = await pool.query("SELECT value FROM settings WHERE key = 'maintenance_mode'");
  const { rows: msgRows } = await pool.query("SELECT value FROM settings WHERE key = 'maintenance_message'");
  res.json({
    enabled: rows.length > 0 && rows[0].value === 'true',
    message: msgRows.length > 0 ? msgRows[0].value : 'System under maintenance. Please check back later.',
  });
});

adminRouter.put('/maintenance', requirePermission(PERMISSIONS.SYSTEM_DEVELOPER), async (req: Request, res: Response) => {
  const { enabled, message } = req.body as { enabled: boolean; message?: string };
  await pool.query(
    `INSERT INTO settings (key, value, updated_at, updated_by) VALUES ('maintenance_mode', $1, NOW(), $2)
     ON CONFLICT (key) DO UPDATE SET value = $1, updated_at = NOW(), updated_by = $2`,
    [enabled ? 'true' : 'false', req.adminUser!.id]
  );
  if (message) {
    await pool.query(
      `INSERT INTO settings (key, value, updated_at, updated_by) VALUES ('maintenance_message', $1, NOW(), $2)
       ON CONFLICT (key) DO UPDATE SET value = $1, updated_at = NOW(), updated_by = $2`,
      [message, req.adminUser!.id]
    );
  }
  await recordAuditLog(req.adminUser!.id, req.adminUser!.fullName, 'maintenance_toggle', undefined, undefined, `Maintenance mode: ${enabled ? 'ON' : 'OFF'}`);
  res.json({ message: `Maintenance mode ${enabled ? 'enabled' : 'disabled'}` });
});

// ═══════════════════════════════════════════════════════
// CEO: Data Retention Policy
// ═══════════════════════════════════════════════════════

adminRouter.get('/retention', requirePermission(PERMISSIONS.SYSTEM_DEVELOPER), async (_req: Request, res: Response) => {
  const { rows } = await pool.query('SELECT * FROM retention_policies LIMIT 1');
  res.json(rows[0] || { session_days: 90, access_log_days: 30, audit_log_days: 365 });
});

adminRouter.put('/retention', requirePermission(PERMISSIONS.SYSTEM_DEVELOPER), async (req: Request, res: Response) => {
  const { sessionDays, accessLogDays, auditLogDays } = req.body as any;
  const { rows } = await pool.query(
    `UPDATE retention_policies SET session_days = $1, access_log_days = $2, audit_log_days = $3, updated_by = $4, updated_at = NOW() RETURNING *`,
    [sessionDays ?? 90, accessLogDays ?? 30, auditLogDays ?? 365, req.adminUser!.id]
  );
  await recordAuditLog(req.adminUser!.id, req.adminUser!.fullName, 'retention_update', undefined, undefined, `Retention: sessions=${sessionDays}d, access_log=${accessLogDays}d, audit=${auditLogDays}d`);
  res.json(rows[0]);
});

// ═══════════════════════════════════════════════════════
// CEO: Staff Commission Management
// ═══════════════════════════════════════════════════════

adminRouter.get('/commissions', requirePermission(PERMISSIONS.SYSTEM_DEVELOPER), async (_req: Request, res: Response) => {
  const { rows } = await pool.query(
    `SELECT sc.id, sc.staff_id, sc.commission_pct, sc.updated_at, au.full_name, au.email
     FROM staff_commissions sc
     RIGHT JOIN admin_users au ON au.id = sc.staff_id AND au.role IN ('Staff', 'Manager') AND au.deleted_at IS NULL
     ORDER BY au.full_name`
  );
  res.json(rows);
});

adminRouter.put('/commissions/:staffId', requirePermission(PERMISSIONS.SYSTEM_DEVELOPER), async (req: Request, res: Response) => {
  const { staffId } = req.params;
  const { commissionPct } = req.body as { commissionPct: number };
  if (commissionPct < 0 || commissionPct > 100) {
    res.status(422).json({ error: 'Commission must be 0-100%' }); return;
  }
  const { rows } = await pool.query(
    `INSERT INTO staff_commissions (staff_id, commission_pct, updated_by)
     VALUES ($1, $2, $3)
     ON CONFLICT (staff_id) DO UPDATE SET commission_pct = $2, updated_by = $3, updated_at = NOW()
     RETURNING *`,
    [staffId, commissionPct, req.adminUser!.id]
  );
  const { rows: staff } = await pool.query('SELECT full_name FROM admin_users WHERE id = $1 AND deleted_at IS NULL', [staffId]);
  await recordAuditLog(req.adminUser!.id, req.adminUser!.fullName, 'commission_set', 'staff_commission', staffId, `Set ${staff[0]?.full_name || staffId} commission to ${commissionPct}%`);
  res.json(rows[0]);
});

// ═══════════════════════════════════════════════════════
// CEO: Broadcast to All Admins
// ═══════════════════════════════════════════════════════

adminRouter.post('/broadcast', requirePermission(PERMISSIONS.SYSTEM_DEVELOPER), async (req: Request, res: Response) => {
  const { title, message } = req.body as { title: string; message: string };
  if (!title || !message) { res.status(422).json({ error: 'title and message required' }); return; }
  const { rows } = await pool.query(
    `INSERT INTO broadcast_notifications (title, message, created_by, created_by_name)
     VALUES ($1, $2, $3, $4) RETURNING *`,
    [title, message, req.adminUser!.id, req.adminUser!.fullName]
  );
  await recordAuditLog(req.adminUser!.id, req.adminUser!.fullName, 'broadcast', 'broadcast', rows[0].id, `Broadcast: ${title}`);
  res.status(201).json(rows[0]);
});

adminRouter.get('/broadcasts', async (req: Request, res: Response) => {
  const { rows } = await pool.query(
    `SELECT *, NOT (read_by @> $1::jsonb) AS is_unread FROM broadcast_notifications ORDER BY created_at DESC LIMIT 50`,
    [JSON.stringify([req.adminUser!.id])]
  );
  // Mask read_by for privacy
  const sanitized = rows.map((r: any) => {
    const { read_by, ...rest } = r;
    return rest;
  });
  res.json(sanitized);
});

// Mark broadcast as read by current user
adminRouter.post('/broadcasts/:id/read', async (req: Request, res: Response) => {
  const { id } = req.params;
  await pool.query(
    `UPDATE broadcast_notifications SET read_by = read_by || $1::jsonb WHERE id = $2 AND NOT (read_by @> $1::jsonb)`,
    [JSON.stringify([req.adminUser!.id]), id]
  );
  res.json({ message: 'marked as read' });
});

// Mark all broadcasts as read by current user
adminRouter.post('/broadcasts/read-all', async (req: Request, res: Response) => {
  const currentId = JSON.stringify([req.adminUser!.id]);
  const { rows } = await pool.query(
    `SELECT COUNT(*)::int AS cnt FROM broadcast_notifications WHERE NOT (read_by @> $1::jsonb)`,
    [currentId]
  );
  await pool.query(
    `UPDATE broadcast_notifications SET read_by = read_by || $1::jsonb WHERE NOT (read_by @> $1::jsonb)`,
    [currentId]
  );
  res.json({ message: `${rows[0].cnt} broadcast(s) marked as read` });
});

// ═══════════════════════════════════════════════════════
// CEO: Kill Switch - force-disconnect all active sessions
// ═══════════════════════════════════════════════════════

adminRouter.post('/kill-sessions', requirePermission(PERMISSIONS.SYSTEM_DEVELOPER), async (req: Request, res: Response) => {
  const { rows } = await pool.query(
    `UPDATE users SET session_expires_at = NOW() WHERE session_expires_at > NOW() RETURNING id`
  );
  // Also expire all active WISPr profiles
  await pool.query(
    `UPDATE wispr_profiles SET session_end = NOW() WHERE session_end IS NULL`
  );
  const count = rows.length;
  await recordAuditLog(req.adminUser!.id, req.adminUser!.fullName, 'kill_sessions', undefined, undefined, `Force-disconnected ${count} active session(s)`);
  await insertAlert('kill_switch', 'critical', 'Kill Switch Activated',
    `${req.adminUser!.fullName} force-disconnected all ${count} active sessions system-wide.`,
    'system', 'kill');
  res.json({ message: `${count} active session(s) terminated` });
});

// ═══════════════════════════════════════════════════════
// CEO: White-Label Branding
// ═══════════════════════════════════════════════════════

adminRouter.get('/branding', requirePermission(PERMISSIONS.SYSTEM_DEVELOPER), async (_req: Request, res: Response) => {
  const { rows } = await pool.query('SELECT * FROM branding LIMIT 1');
  res.json(rows[0] || { portal_title: 'Preyone WiFi', primary_color: '#ff00ff', accent_color: '#6a0dad' });
});

adminRouter.put('/branding', requirePermission(PERMISSIONS.SYSTEM_DEVELOPER), async (req: Request, res: Response) => {
  const { portalTitle, voucherHeader, voucherFooter, primaryColor, accentColor } = req.body as any;
  const { rows } = await pool.query(
    `UPDATE branding SET portal_title = COALESCE($1, portal_title), voucher_header = COALESCE($2, voucher_header), voucher_footer = COALESCE($3, voucher_footer), primary_color = COALESCE($4, primary_color), accent_color = COALESCE($5, accent_color), updated_by = $6, updated_at = NOW() RETURNING *`,
    [portalTitle || null, voucherHeader || null, voucherFooter || null, primaryColor || null, accentColor || null, req.adminUser!.id]
  );
  await recordAuditLog(req.adminUser!.id, req.adminUser!.fullName, 'branding_update', undefined, undefined, `Updated branding: title="${portalTitle}"`);
  res.json(rows[0]);
});

// ═══════════════════════════════════════════════════════
// CEO: Backup Manager
// ═══════════════════════════════════════════════════════

adminRouter.post('/backup', requirePermission(PERMISSIONS.SYSTEM_DEVELOPER), async (req: Request, res: Response) => {
  // Export key data as JSON snapshot (no pg_dump dependency)
  const dump: any = {};
  const tables = ['packages', 'users', 'vouchers', 'payments', 'admin_users', 'sales', 'settings', 'branding', 'retention_policies', 'staff_commissions', 'ap_devices', 'mac_blacklist', 'mac_whitelist'];
  for (const table of tables) {
    const { rows } = await pool.query(`SELECT * FROM ${table}`);
    dump[table] = rows;
  }

  const REDACTED = '[REDACTED]';
  const sensitiveCols = ['password_hash', 'reset_token', 'reset_password_token', 'reset_token_expires_at', 'reset_password_expires_at', 'email_verification_token', 'jwt_secret'];
  for (const table of Object.keys(dump)) {
    for (const row of dump[table]) {
      for (const col of sensitiveCols) {
        if (col in row) row[col] = row[col] ? REDACTED : null;
      }
    }
  }

  const json = JSON.stringify(dump, null, 2);
  const fileName = `preyone-backup-${new Date().toISOString().slice(0, 10)}.json`;
  // Store backup metadata in DB
  const { rows: logRow } = await pool.query(
    `INSERT INTO backup_logs (file_name, file_size, created_by, created_by_name)
     VALUES ($1, $2, $3, $4) RETURNING *`,
    [fileName, Buffer.byteLength(json, 'utf8'), req.adminUser!.id, req.adminUser!.fullName]
  );
  await recordAuditLog(req.adminUser!.id, req.adminUser!.fullName, 'backup_create', 'backup', logRow[0].id, `Created backup: ${fileName} (${(Buffer.byteLength(json, 'utf8') / 1024).toFixed(1)} KB)`);
  res.setHeader('Content-Type', 'application/json');
  res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`);
  res.json({ backupId: logRow[0].id, fileName, fileSize: Buffer.byteLength(json, 'utf8'), data: JSON.parse(json) });
});

adminRouter.get('/backup/logs', requirePermission(PERMISSIONS.SYSTEM_DEVELOPER), async (_req: Request, res: Response) => {
  const { rows } = await pool.query('SELECT * FROM backup_logs ORDER BY created_at DESC LIMIT 50');
  res.json(rows);
});

// ═══════════════════════════════════════════════════════
// CEO: Scheduled Reports
// ═══════════════════════════════════════════════════════

adminRouter.get('/report-schedules', requirePermission(PERMISSIONS.SYSTEM_DEVELOPER), async (_req: Request, res: Response) => {
  const { rows } = await pool.query('SELECT * FROM report_schedules ORDER BY created_at DESC');
  res.json(rows);
});

adminRouter.post('/report-schedules', requirePermission(PERMISSIONS.SYSTEM_DEVELOPER), async (req: Request, res: Response) => {
  const { frequency, recipients, enabled } = req.body as { frequency: string; recipients: string[]; enabled: boolean };
  if (!['daily', 'weekly', 'monthly'].includes(frequency)) {
    res.status(422).json({ error: 'frequency must be daily, weekly, or monthly' }); return;
  }
  const { rows } = await pool.query(
    `INSERT INTO report_schedules (frequency, recipients, enabled, created_by)
     VALUES ($1, $2, $3, $4) RETURNING *`,
    [frequency, JSON.stringify(recipients || []), !!enabled, req.adminUser!.id]
  );
  await recordAuditLog(req.adminUser!.id, req.adminUser!.fullName, 'report_schedule_create', 'report_schedule', rows[0].id, `Created ${frequency} report schedule`);
  res.status(201).json(rows[0]);
});

adminRouter.put('/report-schedules/:id', requirePermission(PERMISSIONS.SYSTEM_DEVELOPER), async (req: Request, res: Response) => {
  const { id } = req.params;
  const { frequency, recipients, enabled } = req.body as any;
  const sets: string[] = []; const vals: any[] = []; let idx = 1;
  if (frequency) { sets.push(`frequency = $${idx++}`); vals.push(frequency); }
  if (recipients !== undefined) { sets.push(`recipients = $${idx++}`); vals.push(JSON.stringify(recipients)); }
  if (enabled !== undefined) { sets.push(`enabled = $${idx++}`); vals.push(!!enabled); }
  sets.push('updated_at = NOW()');
  vals.push(id);
  if (sets.length === 1) { res.status(422).json({ error: 'No fields to update' }); return; }
  const { rows } = await pool.query(`UPDATE report_schedules SET ${sets.join(', ')} WHERE id = $${idx} RETURNING *`, vals);
  if (rows.length === 0) { res.status(404).json({ error: 'Schedule not found' }); return; }
  res.json(rows[0]);
});

adminRouter.delete('/report-schedules/:id', requirePermission(PERMISSIONS.SYSTEM_DEVELOPER), async (req: Request, res: Response) => {
  const { id } = req.params;
  const { rows } = await pool.query('DELETE FROM report_schedules WHERE id = $1 RETURNING id', [id]);
  if (rows.length === 0) { res.status(404).json({ error: 'Schedule not found' }); return; }
  res.json({ message: 'Schedule deleted' });
});

// ═══════════════════════════════════════════════════════
// POS: Company profile (single source of truth for receipts/invoices)
// ═══════════════════════════════════════════════════════

adminRouter.get('/catalogues', requireRole('CEO'), async (_req: Request, res: Response) => {
  const readCatalog = async <T>(table: string, fallback: T[]): Promise<T[]> => {
    try {
      const { rows } = await pool.query(`SELECT * FROM ${table} WHERE is_active = TRUE ORDER BY id`);
      return rows.length > 0 ? (rows as unknown as T[]) : fallback;
    } catch {
      return fallback; // table absent before the v3 migration has run
    }
  };
  const [invoiceTemplates, posThemes] = await Promise.all([
    readCatalog('invoice_templates', INVOICE_TEMPLATES),
    readCatalog('pos_themes', POS_THEMES),
  ]);
  res.json({
    invoiceTemplates,
    posThemes,
    businessProfiles: BUSINESS_PROFILES,
    currencies: CURRENCIES,
    planTiers: TIER_CATALOG,
  });
});

// Logo upload for the Global Settings Hub and the invoice Company & Branding
// panel.
//
// The browser sends a FileReader data URL, so no multipart parser is needed.
// The bytes are decoded, size- and magic-checked, then written under
// public/images so every SPA renders the same same-origin URL (CSP-safe, no
// external host). Persisting companies.logo_url/logo_path is what makes the
// new mark appear on invoices, quotes and receipts after a reload — the old
// handler only echoed the data URL back and never saved it.
adminRouter.post('/company/logo', requireRole('CEO', 'Manager'), async (req: Request, res: Response) => {
  const dataUrl = typeof req.body?.dataUrl === 'string' ? req.body.dataUrl : '';
  const match = /^data:image\/(png|jpe?g|webp);base64,([A-Za-z0-9+/=\s]+)$/i.exec(dataUrl);
  if (!match) {
    res.status(422).json({ error: 'Logo must be a PNG, JPEG or WebP data URL' });
    return;
  }
  const ext = match[1].toLowerCase() === 'jpeg' ? 'jpg' : match[1].toLowerCase();
  const bytes = Buffer.from(match[2].replace(/\s/g, ''), 'base64');
  if (bytes.length === 0) {
    res.status(422).json({ error: 'Logo image is empty' });
    return;
  }
  if (bytes.length > 512 * 1024) {
    res.status(413).json({ error: 'Logo too large — keep it under 512 KB' });
    return;
  }
  const magicOk =
    (ext === 'png' && bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) ||
    (ext === 'jpg' && bytes[0] === 0xff && bytes[1] === 0xd8) ||
    (ext === 'webp' && bytes.subarray(0, 4).toString('ascii') === 'RIFF' && bytes.subarray(8, 12).toString('ascii') === 'WEBP');
  if (!magicOk) {
    res.status(422).json({ error: 'Logo file content does not match its declared image type' });
    return;
  }

  const filename = `company-logo-${Date.now()}-${crypto.randomBytes(4).toString('hex')}.${ext}`;
  const imagesDir = path.join(__dirname, '..', '..', 'public', 'images');
  fs.mkdirSync(imagesDir, { recursive: true });
  fs.writeFileSync(path.join(imagesDir, filename), bytes);

  const publicUrl = `/images/${filename}`;
  const companyId = await portalCompanyScope(req);
  if (!companyId) {
    res.status(403).json({
      error: 'No company assigned to this account.',
      code: 'NO_COMPANY_SCOPE',
    });
    return;
  }
  const slot = req.body?.slot === 'receipt' ? 'receipt' : 'company';
  const { rows } = await pool.query(
    slot === 'receipt'
      ? `UPDATE companies
            SET invoice_settings = COALESCE(invoice_settings, '{}'::jsonb)
                  || jsonb_build_object(
                       'receipt',
                       COALESCE(invoice_settings->'receipt', '{}'::jsonb)
                         || jsonb_build_object('logoUrl', $1::text)
                     ),
                updated_at = NOW()
          WHERE id = $2
          RETURNING id`
      : `UPDATE companies
            SET logo_url = $1, logo_path = $2, updated_at = NOW()
          WHERE id = $3
          RETURNING id`,
    slot === 'receipt' ? [publicUrl, companyId] : [publicUrl, filename, companyId]
  );
  if (rows.length === 0) {
    res.status(404).json({ error: 'Company not found' });
    return;
  }
  await recordAuditLog(
    req.adminUser!.id,
    req.adminUser!.fullName,
    slot === 'receipt' ? 'company_receipt_logo_update' : 'company_logo_update',
    'companies',
    rows[0].id,
    `${slot === 'receipt' ? 'Receipt' : 'Company'} logo updated (${filename})`
  );
  res.json({ logoUrl: publicUrl, filename, bytes: bytes.length, slot });
});

/**
 * Resolve the portal company a console session may read or write.
 *
 * The session's portal_company_id is authoritative. Only an account that is
 * genuinely unbound (legacy super-admin) may fall back to the house tenant,
 * and only while exactly one company exists — the same rule requireCompany
 * applies. A regular tenant must never inherit the first-created row.
 */
async function portalCompanyScope(req: Request): Promise<string | null> {
  const bound =
    (req.adminUser as { portalCompanyId?: string | null } | undefined)?.portalCompanyId ?? null;
  if (bound) return bound;
  const { rows } = await pool.query('SELECT id FROM companies ORDER BY created_at ASC LIMIT 2');
  return rows.length === 1 ? (rows[0].id as string) : null;
}

adminRouter.get('/company', requireRole('CEO'), async (req: Request, res: Response) => {
  const companyId = await portalCompanyScope(req);
  if (!companyId) {
    res.status(403).json({
      error: 'No company assigned to this account.',
      code: 'NO_COMPANY_SCOPE',
    });
    return;
  }
  const { rows } = await pool.query('SELECT * FROM companies WHERE id = $1', [companyId]);
  if (rows.length === 0) {
    res.status(404).json({ error: 'Company not found' });
    return;
  }
  res.json(withCompanyBranding(rows[0]));
});

adminRouter.put('/company', requireRole('CEO'), async (req: Request, res: Response) => {
  const companyId = await portalCompanyScope(req);
  if (!companyId) {
    res.status(403).json({
      error: 'No company assigned to this account.',
      code: 'NO_COMPANY_SCOPE',
    });
    return;
  }
  const {
    name, tagline, address, email, supportPhone, website, logoPath,
    currency, taxPct, invoicePrefix, quotePrefix, receiptFooter, termsText,
    logoUrl, businessProfile, invoiceTemplateId, posThemeId, posHardware, invoiceSettings,
  } = req.body as any;
  if (invoiceTemplateId != null) {
    const [tpl, houseId] = await Promise.all([
      pool.query('SELECT is_house_only FROM invoice_templates WHERE id = $1', [invoiceTemplateId]).catch(() => ({
        rows: [] as any[],
      })),
      houseCompanyId(),
    ]);
    if (tpl.rows[0]?.is_house_only && houseId !== companyId) {
      res.status(422).json({
        error: 'Preyone Classic is the house template and cannot be used by a client company.',
        code: 'HOUSE_TEMPLATE_ONLY',
      });
      return;
    }
  }
  const clean = (v: unknown, max: number): string | null => {
    if (v === undefined || v === null) return null;
    return String(v).replace(/\u0000/g, '').trim().slice(0, max);
  };
  const { rows } = await pool.query(
    // Every nullable text parameter needs an explicit ::text cast. PostgreSQL
    // cannot infer a type for a bare $n used only inside `CASE WHEN $n IS NULL`
    // / `NULLIF($n, '')`, so a settings save on a freshly provisioned company
    // failed with 42P18 ("could not determine data type of parameter $2").
    `UPDATE companies SET
       name                = COALESCE(NULLIF($1::text, ''), name),
       tagline             = CASE WHEN $2::text IS NULL THEN tagline ELSE NULLIF($2::text, '') END,
       address             = CASE WHEN $3::text IS NULL THEN address ELSE NULLIF($3::text, '') END,
       email               = CASE WHEN $4::text IS NULL THEN email ELSE NULLIF($4::text, '') END,
       support_phone       = CASE WHEN $5::text IS NULL THEN support_phone ELSE NULLIF($5::text, '') END,
       website             = CASE WHEN $6::text IS NULL THEN website ELSE NULLIF($6::text, '') END,
       logo_path           = COALESCE($7,  logo_path),
       currency            = COALESCE(NULLIF($8::text, ''), currency),
       tax_pct             = COALESCE($9::numeric,  tax_pct),
       invoice_prefix      = CASE WHEN $10::text IS NULL THEN invoice_prefix ELSE NULLIF($10::text, '') END,
       quote_prefix        = CASE WHEN $11::text IS NULL THEN quote_prefix ELSE NULLIF($11::text, '') END,
       receipt_footer      = CASE WHEN $12::text IS NULL THEN receipt_footer ELSE NULLIF($12::text, '') END,
       terms_text          = CASE WHEN $13::text IS NULL THEN terms_text ELSE NULLIF($13::text, '') END,
       logo_url            = COALESCE($14, logo_url),
       business_profile    = COALESCE($15, business_profile),
       invoice_template_id = COALESCE($16, invoice_template_id),
       pos_theme_id        = COALESCE($17, pos_theme_id),
       pos_hardware        = COALESCE($18::jsonb, pos_hardware),
       invoice_settings    = COALESCE($19::jsonb, invoice_settings),
       updated_by          = $20, updated_at = NOW()
     WHERE id = $21
     RETURNING *`,
    [clean(name, 160), clean(tagline, 240), clean(address, 400), clean(email, 240), clean(supportPhone, 60),
     clean(website, 240), logoPath ?? null, clean(currency, 8)?.toUpperCase() ?? null,
     taxPct == null ? null : Math.min(100, Math.max(0, Number(taxPct) || 0)),
     clean(invoicePrefix, 12)?.toUpperCase() ?? null,
     clean(quotePrefix, 12)?.toUpperCase() ?? null, clean(receiptFooter, 500), clean(termsText, 4000), logoUrl ?? null,
     businessProfile ?? null, invoiceTemplateId ?? null, posThemeId ?? null,
     posHardware != null ? JSON.stringify(posHardware) : null,
     invoiceSettings != null ? JSON.stringify(invoiceSettings) : null,
     req.adminUser!.id, companyId]
  );
  if (rows.length === 0) {
    res.status(404).json({ error: 'Company not found' });
    return;
  }
  await recordAuditLog(req.adminUser!.id, req.adminUser!.fullName, 'company_update', 'companies', rows[0]?.id, `Company profile updated`);
  res.json(withCompanyBranding(rows[0]));
});

// ═══════════════════════════════════════════════════════
// Client tenants & subscriptions (house CEO only)
// ═══════════════════════════════════════════════════════

const TENANT_CURRENCIES = new Set(['USD', 'ZWG']);

/** Document prefixes are printed on every document; keep them filename-safe. */
function cleanTenantPrefix(value: unknown, fallback: string): string {
  const cleaned = String(value ?? '')
    .toUpperCase()
    .replace(/[^A-Z0-9._/-]+/g, '')
    .replace(/[-/._]+$/, '')
    .slice(0, 12);
  return cleaned || fallback;
}

function tenantDurationDays(value: unknown): number {
  const n = Math.floor(Number(value));
  if (!Number.isFinite(n)) return 30;
  return Math.min(3650, Math.max(1, n));
}

function isUuid(value: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
}

/** All portal companies, their house plan and live device usage. */
adminRouter.get(
  '/tenants/portal-list',
  requireRole('CEO'),
  requireHouseCeo,
  async (req: Request, res: Response) => {
    const houseId = req.houseCompanyId!;
    const { rows } = await pool.query(
      `SELECT c.id, c.name, c.currency, c.plan_type, c.max_devices, c.account_number,
              c.subscription_status, c.subscription_expires_at, c.created_at,
              owner.full_name AS owner_name,
              owner.email     AS owner_email,
              owner.phone     AS owner_phone,
              COALESCE(dev.active, 0)::int AS active_devices,
              (c.id = $1) AS is_house
         FROM companies c
         LEFT JOIN LATERAL (
           SELECT a.full_name, a.email, a.phone
             FROM admin_users a
            WHERE a.portal_company_id = c.id AND a.role = 'CEO'
            ORDER BY a.created_at ASC
            LIMIT 1
         ) owner ON TRUE
         LEFT JOIN LATERAL (
           SELECT COUNT(*)::int AS active
             FROM pos_devices d
            WHERE d.company_id = c.id AND d.status = 'active'
         ) dev ON TRUE
        ORDER BY c.created_at ASC`,
      [houseId]
    );

    const now = Date.now();
    const tenants = rows.map((row) => {
      const tier = tierById(row.plan_type);
      const expires = row.subscription_expires_at
        ? new Date(row.subscription_expires_at).getTime()
        : null;
      let status = 'Active';
      if (row.subscription_status === 'suspended') status = 'Suspended';
      else if (row.subscription_status === 'expired' || (expires !== null && expires <= now)) {
        status = 'Expired';
      } else if (expires !== null && expires <= now + 7 * 86_400_000) {
        status = 'Expiring Soon';
      }
      return {
        id: row.id,
        name: row.name,
        currency: row.currency,
        plan_type: row.plan_type,
        plan_name: tier?.name ?? null,
        plan_price: tier?.price ?? null,
        account_number: row.account_number ?? null,
        max_devices: Number(row.max_devices ?? tier?.devices ?? 0),
        active_devices: Number(row.active_devices ?? 0),
        subscription_status: row.subscription_status,
        subscription_expires_at: row.subscription_expires_at,
        owner_name: row.owner_name ?? null,
        owner_email: row.owner_email ?? null,
        owner_phone: row.owner_phone ?? null,
        is_house: Boolean(row.is_house),
        status,
        till_code: row.id,
      };
    });

    res.json({ houseCompanyId: houseId, tenants });
  }
);

/**
 * Atomic client onboarding: tenant + CEO login + module mirror rows.
 *
 * Nothing here trusts a company id from the browser; the new tenant is created
 * inside the transaction and every child row points at it. The house CEO is
 * the only caller (requireHouseCeo above).
 */
adminRouter.post(
  '/tenants/provision',
  requireRole('CEO'),
  requireHouseCeo,
  async (req: Request, res: Response) => {
    const body = req.body ?? {};
    const businessName = typeof body.businessName === 'string' ? body.businessName.trim() : '';
    const tagline = typeof body.tagline === 'string' ? body.tagline.trim() : '';
    const businessProfile = typeof body.businessProfile === 'string' ? body.businessProfile.trim() : '';
    const currency = typeof body.currency === 'string' ? body.currency.trim().toUpperCase() : '';
    const planType = typeof body.planType === 'string' ? body.planType.trim() : '';
    const ownerName = typeof body.ownerName === 'string' ? body.ownerName.trim() : '';
    const ownerEmail = typeof body.ownerEmail === 'string' ? body.ownerEmail.trim().toLowerCase() : '';
    const ownerPhone = typeof body.ownerPhone === 'string' ? body.ownerPhone.trim() : '';
    const tempPassword = typeof body.tempPassword === 'string' ? body.tempPassword : '';
    const requestedPin = typeof body.posPin === 'string' ? body.posPin.trim() : '';
    const taxPct = Number(body.taxPct);
    const durationDays = tenantDurationDays(body.durationDays);

    if (!businessName) {
      res.status(422).json({ error: 'Business name is required' });
      return;
    }
    if (!BUSINESS_PROFILES.some((p) => p.id === businessProfile)) {
      res.status(422).json({
        error: `businessProfile must be one of: ${BUSINESS_PROFILES.map((p) => p.id).join(', ')}`,
      });
      return;
    }
    if (!TENANT_CURRENCIES.has(currency)) {
      res.status(422).json({ error: 'currency must be USD or ZWG' });
      return;
    }
    if (!isPlanTier(planType)) {
      res.status(422).json({ error: 'planType is not a valid Preyone plan' });
      return;
    }
    if (!ownerName || !ownerEmail || !ownerPhone) {
      res.status(422).json({ error: 'Owner name, email and phone are required' });
      return;
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(ownerEmail)) {
      res.status(422).json({ error: 'Owner email is not valid' });
      return;
    }
    if (tempPassword.length < 8) {
      res.status(422).json({ error: 'Temporary password must be at least 8 characters' });
      return;
    }
    if (requestedPin && !/^\d{4,8}$/.test(requestedPin)) {
      res.status(422).json({ error: 'POS PIN must be 4–8 digits' });
      return;
    }
    if (!Number.isFinite(taxPct) || taxPct < 0 || taxPct > 100) {
      res.status(422).json({ error: 'taxPct must be between 0 and 100' });
      return;
    }

    const tier = tierById(planType)!;
    const invoicePrefix = cleanTenantPrefix(body.invoicePrefix, 'INV');
    const quotePrefix = cleanTenantPrefix(body.quotePrefix, 'QUO');
    let invoiceTemplateId =
      body.invoiceTemplateId == null || body.invoiceTemplateId === ''
        ? null
        : Math.min(20, Math.max(1, Math.floor(Number(body.invoiceTemplateId))));
    const posThemeId = Math.min(20, Math.max(1, Math.floor(Number(body.posThemeId) || 1)));

    const client = await pool.connect();
    try {
      await client.query('BEGIN');

      const duplicate = await client.query(
        'SELECT 1 FROM admin_users WHERE lower(email) = lower($1) LIMIT 1',
        [ownerEmail]
      );
      if (duplicate.rows.length > 0) {
        await client.query('ROLLBACK');
        res.status(409).json({
          error: 'An account with that owner email already exists.',
          code: 'EMAIL_IN_USE',
        });
        return;
      }

      // Tenants must never receive the Preyone Classic sheet. When the caller
      // does not choose a template, give this tenant the least-used public
      // design so consecutive clients do not look identical.
      try {
        if (invoiceTemplateId === null) {
          const pick = await client.query(
            `SELECT t.id
               FROM invoice_templates t
               LEFT JOIN companies c ON c.invoice_template_id = t.id
              WHERE t.is_active AND NOT t.is_house_only
              GROUP BY t.id
              ORDER BY COUNT(c.id) ASC, t.id ASC
              LIMIT 1`
          );
          invoiceTemplateId = Number(pick.rows[0]?.id) || 2;
        } else {
          const tpl = await client.query(
            'SELECT is_house_only FROM invoice_templates WHERE id = $1 AND is_active',
            [invoiceTemplateId]
          );
          if (tpl.rows[0]?.is_house_only) {
            await client.query('ROLLBACK');
            res.status(422).json({
              error: 'Preyone Classic is the house template and cannot be assigned to a client.',
              code: 'HOUSE_TEMPLATE_ONLY',
            });
            return;
          }
        }
      } catch {
        /* pre-migration database: keep the public default */
        invoiceTemplateId = invoiceTemplateId ?? 2;
      }

      const companyRes = await client.query(
        `INSERT INTO companies
           (name, tagline, email, support_phone, currency, tax_pct,
            invoice_prefix, quote_prefix, business_profile,
            invoice_template_id, pos_theme_id,
            plan_type, subscription_status, subscription_expires_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,'active',
                 NOW() + ($13 || ' days')::interval)
         RETURNING id, name, tagline, email, support_phone, currency, tax_pct,
                   invoice_prefix, quote_prefix, business_profile,
                   invoice_template_id, pos_theme_id, plan_type, max_devices,
                   subscription_status, subscription_expires_at, account_number, created_at`,
        [
          businessName,
          tagline || null,
          ownerEmail,
          ownerPhone,
          currency,
          taxPct,
          invoicePrefix,
          quotePrefix,
          businessProfile,
          invoiceTemplateId,
          posThemeId,
          planType,
          String(durationDays),
        ]
      );
      const company = companyRes.rows[0];

      const passwordHash = await bcrypt.hash(tempPassword, 12);
      // Every plan includes POS, so a freshly provisioned CEO can sign into
      // the till immediately. A PIN is generated when the form leaves it blank
      // and is sent once in the welcome email; only the bcrypt hash is stored.
      const posPin = requestedPin || String(crypto.randomInt(100000, 1000000));
      const pinHash = await bcrypt.hash(posPin, 10);
      const ownerRes = await client.query(
        `INSERT INTO admin_users
           (full_name, email, phone, role, password_hash, pin_hash,
            approved, email_verified, status, portal_company_id)
         VALUES ($1,$2,$3,'CEO',$4,$5,TRUE,TRUE,'active',$6)
         RETURNING id, full_name, email, phone, role, approved, email_verified, status,
                   (pin_hash IS NOT NULL) AS has_pin`,
        [ownerName, ownerEmail, ownerPhone, passwordHash, pinHash, company.id]
      );

      await syncPlanModules(client, company.id, planType);
      await client.query('COMMIT');

      // The tenant is already committed. An audit-log failure must not turn a
      // successful onboarding into a 500 the caller would retry.
      await recordAuditLog(
        req.adminUser!.id,
        req.adminUser!.fullName,
        'tenant_provision',
        'companies',
        company.id,
        `Provisioned ${businessName} on ${tier.name} for ${durationDays} days`
      ).catch(() => undefined);

      const welcomeSent = await sendClientProvisionedEmail({
        to: ownerEmail,
        ownerName,
        companyName: businessName,
        planName: tier.name,
        durationDays,
        expiresAt: company.subscription_expires_at,
        tempPassword,
        pin: posPin,
        tillCode: company.id,
        accountNumber: company.account_number,
      }).catch(() => false);

      res.status(201).json({
        company,
        owner: ownerRes.rows[0],
        plan_name: tier.name,
        duration_days: durationDays,
        till_code: company.id,
        account_number: company.account_number,
        pos_pin_set: true,
        welcome_email_sent: welcomeSent,
        login_urls: {
          invoice: 'https://invoice.preyone.com',
          pos: 'https://pos.preyone.com',
        },
      });
    } catch (err) {
      await client.query('ROLLBACK');
      // A concurrent provision can win the email race after our pre-check.
      if ((err as { code?: string }).code === '23505') {
        res.status(409).json({
          error: 'An account with that owner email already exists.',
          code: 'EMAIL_IN_USE',
        });
        return;
      }
      throw err;
    } finally {
      client.release();
    }
  }
);

/**
 * Record a cash subscription payment in the HOUSE tenant, then extend the
 * client tenant in the same transaction.
 *
 * The revenue document deliberately belongs to Preyone, not to the client:
 * booking it in the client's ledger would inflate their sales and corrupt
 * their VAT/AR reports. The client row only ever receives the entitlement.
 */
adminRouter.post(
  '/tenants/:id/cash-subscription',
  requireRole('CEO'),
  requireHouseCeo,
  async (req: Request, res: Response) => {
    const targetId = String(req.params.id ?? '');
    if (!isUuid(targetId)) {
      res.status(422).json({ error: 'Client id is not a valid UUID' });
      return;
    }

    const planType = typeof req.body?.planType === 'string' ? req.body.planType.trim() : '';
    if (!isPlanTier(planType)) {
      res.status(422).json({ error: 'planType is not a valid Preyone plan' });
      return;
    }
    const tier = tierById(planType)!;
    const amountUsd = Math.round(Number(req.body?.amountUsd ?? tier.price) * 100) / 100;
    if (!Number.isFinite(amountUsd) || amountUsd <= 0) {
      res.status(422).json({ error: 'amountUsd must be a positive amount' });
      return;
    }
    const durationDays = tenantDurationDays(req.body?.durationDays);
    const notes = typeof req.body?.notes === 'string' ? req.body.notes.trim().slice(0, 500) : '';
    const houseId = req.houseCompanyId!;
    const me = req.adminUser!;

    const client = await pool.connect();
    try {
      await client.query('BEGIN');

      const targetRes = await client.query(
        `SELECT id, name, email, plan_type, subscription_status, subscription_expires_at
           FROM companies WHERE id = $1 FOR UPDATE`,
        [targetId]
      );
      if (targetRes.rows.length === 0) {
        await client.query('ROLLBACK');
        res.status(404).json({ error: 'Client company not found' });
        return;
      }
      const target = targetRes.rows[0];
      if (target.id === houseId) {
        await client.query('ROLLBACK');
        res.status(400).json({
          error: 'The house tenant cannot bill itself a client subscription.',
          code: 'HOUSE_TENANT_NOT_BILLABLE',
        });
        return;
      }

      const houseRes = await client.query(
        `SELECT id, name, currency, tax_pct FROM companies WHERE id = $1 FOR UPDATE`,
        [houseId]
      );
      const house = houseRes.rows[0];
      if (!house) {
        await client.query('ROLLBACK');
        res.status(500).json({ error: 'House company is not configured' });
        return;
      }

      // Cash belongs in a shift drawer. Reuse the operator's open house shift,
      // or open a zero-float one exactly like the till checkout does.
      let shiftId: string;
      const openShift = await client.query(
        `SELECT id FROM pos_shifts
          WHERE company_id = $1 AND cashier_id = $2 AND status = 'open'
          LIMIT 1`,
        [houseId, me.id]
      );
      if (openShift.rows.length > 0) {
        shiftId = openShift.rows[0].id;
      } else {
        const created = await client.query(
          `INSERT INTO pos_shifts (cashier_id, opening_float, company_id)
           VALUES ($1, 0, $2) RETURNING id`,
          [me.id, houseId]
        );
        shiftId = created.rows[0].id;
      }

      const seq = await client.query(`SELECT nextval('pos_doc_number_seq') AS v`);
      const docNumber = `RCP-${String(seq.rows[0].v).padStart(4, '0')}`;
      const taxPct = Number(house.tax_pct) || 0;
      const lineDescription = `${tier.name} Subscription — ${durationDays} Days (${target.name})`;
      const docNotes = [lineDescription, notes].filter(Boolean).join(' · ');
      const reference = `SUB-${String(target.id).slice(0, 8).toUpperCase()}`;

      const docRes = await client.query(
        `INSERT INTO pos_documents
           (doc_number, doc_type, channel, status, cashier_id, shift_id,
            issue_date, subtotal, discount_pct, tax_pct, total, amount_paid,
            notes, company_id, currency)
         VALUES ($1,'sale','till','paid',$2,$3,CURRENT_DATE,$4,0,$5,$4,$4,$6,$7,$8)
         RETURNING *`,
        [
          docNumber,
          me.id,
          shiftId,
          amountUsd,
          taxPct,
          docNotes,
          houseId,
          house.currency || 'USD',
        ]
      );
      const doc = docRes.rows[0];

      const verified = await client.query(
        `UPDATE pos_documents SET verify_code = $1 WHERE id = $2 RETURNING *`,
        [generateDocumentVerifyCode(), doc.id]
      );
      const savedDoc = verified.rows[0];

      await client.query(
        `INSERT INTO pos_document_items
           (document_id, description, details, price, qty, line_total, position)
         VALUES ($1,$2,'{}'::text[],$3,1,$3,0)`,
        [doc.id, lineDescription, amountUsd]
      );

      const payRes = await client.query(
        `INSERT INTO pos_document_payments
           (document_id, amount, method, reference, recorded_by, shift_id)
         VALUES ($1,$2,'cash',$3,$4,$5)
         RETURNING id`,
        [doc.id, amountUsd, reference, me.id, shiftId]
      );

      const ledger = await syncSaleToLedgerAndStock(client, {
        companyId: houseId,
        documentId: doc.id,
        paymentId: Number(payRes.rows[0].id),
        amount: amountUsd,
        method: 'cash',
        docType: 'sale',
        docNumber,
        reference,
        taxPct,
        currency: house.currency || 'USD',
        alreadyDecrementedStock: true,
      });

      const updatedRes = await client.query(
        `UPDATE companies SET
           plan_type              = $2,
           subscription_status    = 'active',
           subscription_expires_at =
             GREATEST(COALESCE(subscription_expires_at, NOW()), NOW())
             + ($3 || ' days')::interval,
           reminder_3day_sent     = FALSE,
           reminder_1day_sent     = FALSE,
           updated_at             = NOW()
         WHERE id = $1
         RETURNING id, name, plan_type, max_devices, subscription_status,
                   subscription_expires_at, account_number`,
        [target.id, planType, String(durationDays)]
      );

      await syncPlanModules(client, target.id, planType);
      await client.query('COMMIT');

      await recordAuditLog(
        me.id,
        me.fullName,
        'tenant_cash_subscription',
        'companies',
        target.id,
        `${tier.name} cash sale ${docNumber} (${house.currency || 'USD'} ${amountUsd.toFixed(
          2
        )}) extended ${target.name} by ${durationDays} days`
      ).catch(() => undefined);

      const invoiceNumber = `PINV-${Date.now().toString(36).toUpperCase()}-${crypto
        .randomBytes(2)
        .toString('hex')
        .toUpperCase()}`;
      const invoicePdf = buildSubscriptionInvoicePdf({
        invoiceNumber,
        issuedAt: new Date(),
        companyName: target.name,
        accountNumber: updatedRes.rows[0].account_number || '-',
        billingEmail: target.email || null,
        planName: tier.name,
        amount: amountUsd,
        currency: house.currency || 'USD',
        paymentMethod: 'Cash (house CEO)',
        reference,
        expiresAt: new Date(updatedRes.rows[0].subscription_expires_at || Date.now()),
        devices: tier.devices,
      });
      const receiptSent = target.email
        ? await sendSubscriptionPaymentReceiptEmail({
            to: target.email,
            companyName: target.name,
            planName: tier.name,
            amount: amountUsd,
            currency: house.currency || 'USD',
            method: 'Cash (house CEO)',
            reference,
            paidAt: new Date(),
            expiresAt: updatedRes.rows[0].subscription_expires_at,
            accountNumber: updatedRes.rows[0].account_number,
            invoiceNumber,
            invoicePdf,
            devices: tier.devices,
          }).catch(() => false)
        : false;

      res.json({
        subscription: updatedRes.rows[0],
        plan_name: tier.name,
        duration_days: durationDays,
        receipt_email_sent: receiptSent,
        receipt: {
          document_id: savedDoc.id,
          doc_number: savedDoc.doc_number,
          doc_type: savedDoc.doc_type,
          status: savedDoc.status,
          amount: amountUsd,
          currency: house.currency || 'USD',
          shift_id: shiftId,
          reference,
          ledger_id: ledger.ledgerId,
          company_id: houseId,
          company_name: house.name,
        },
      });
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  }
);

/**
 * House CEO: send a client owner a fresh password-reset link.
 *
 * Passwords are never stored or recoverable — only a bcrypt hash exists — so
 * recovery is a one-hour reset token emailed to the owner. The token is never
 * returned to the caller.
 */
adminRouter.post(
  '/tenants/:id/password-reset',
  requireRole('CEO'),
  requireHouseCeo,
  async (req: Request, res: Response) => {
    const targetId = String(req.params.id ?? '');
    if (!isUuid(targetId)) {
      res.status(422).json({ error: 'Client id is not a valid UUID' });
      return;
    }

    const { rows } = await pool.query(
      `SELECT u.id, u.full_name, u.email, c.name AS company_name
         FROM companies c
         JOIN admin_users u
           ON u.portal_company_id = c.id AND u.role = 'CEO'
        WHERE c.id = $1
        ORDER BY u.created_at ASC
        LIMIT 1`,
      [targetId]
    );
    const owner = rows[0];
    if (!owner) {
      res.status(404).json({
        error: 'That client has no CEO account on file.',
        code: 'NO_CLIENT_CEO',
      });
      return;
    }

    const token = crypto.randomBytes(32).toString('hex');
    const expiresAt = new Date(Date.now() + 60 * 60 * 1000);
    await pool.query(
      `UPDATE admin_users
          SET reset_token = $1, reset_token_expires_at = $2
        WHERE id = $3`,
      [token, expiresAt, owner.id]
    );

    const sent = await sendPasswordResetEmail(
      owner.email,
      token,
      owner.full_name,
      'invoice'
    ).catch(() => false);

    await recordAuditLog(
      req.adminUser!.id,
      req.adminUser!.fullName,
      'tenant_password_reset',
      'admin_user',
      owner.id,
      `Password reset link for ${owner.company_name} (${owner.email})`
    ).catch(() => undefined);

    res.json({
      ok: true,
      sent,
      email: owner.email,
      message: sent
        ? `A password reset link was emailed to ${owner.email}.`
        : `The reset link was generated, but the email could not be sent. Check SMTP configuration.`,
    });
  }
);

/** House CEO: set/replace the client CEO's POS PIN. */
adminRouter.post(
  '/tenants/:id/ceo-pin',
  requireRole('CEO'),
  requireHouseCeo,
  async (req: Request, res: Response) => {
    const targetId = String(req.params.id ?? '');
    if (!isUuid(targetId)) {
      res.status(422).json({ error: 'Client id is not a valid UUID' });
      return;
    }
    const pin = typeof req.body?.pin === 'string' ? req.body.pin.trim() : '';
    if (!/^\d{4,8}$/.test(pin)) {
      res.status(422).json({ error: 'POS PIN must be 4–8 digits' });
      return;
    }
    const { rows } = await pool.query(
      `SELECT u.id, u.full_name, u.email
         FROM admin_users u
        WHERE u.portal_company_id = $1 AND u.role = 'CEO'
        ORDER BY u.created_at ASC LIMIT 1`,
      [targetId]
    );
    const owner = rows[0];
    if (!owner) {
      res.status(404).json({ error: 'That client has no CEO account on file.' });
      return;
    }
    const hash = await bcrypt.hash(pin, 10);
    await pool.query('UPDATE admin_users SET pin_hash = $1 WHERE id = $2', [hash, owner.id]);
    await recordAuditLog(
      req.adminUser!.id,
      req.adminUser!.fullName,
      'tenant_ceo_pin',
      'admin_user',
      owner.id,
      `POS PIN set for ${owner.email}`
    ).catch(() => undefined);
    res.json({ ok: true, user: { id: owner.id, full_name: owner.full_name, email: owner.email } });
  }
);

// ═══════════════════════════════════════════════════════
// POS: Devices & Endpoints (desktop / web / android)
// ═══════════════════════════════════════════════════════

/**
 * Which devices may this console session see or mutate?
 *
 * House staff (CEO/Manager bound to the first-created Preyone company) keep
 * the platform-wide registry. A client CEO/Manager only ever sees and mutates
 * rows whose company_id is their own. Unbound accounts fall back only while a
 * single company exists, mirroring requireCompany.
 */
async function adminDeviceScope(
  req: Request
): Promise<{ house: boolean; companyId: string | null }> {
  const houseId = await houseCompanyId();
  const portal = req.adminUser?.portalCompanyId ?? null;
  if (portal && houseId && portal === houseId) return { house: true, companyId: houseId };
  if (portal) return { house: false, companyId: portal };
  const { rows } = await pool.query('SELECT id FROM companies ORDER BY created_at ASC LIMIT 2');
  if (rows.length === 1) return { house: true, companyId: rows[0].id as string };
  return { house: false, companyId: null };
}

function noDeviceScope(res: Response): void {
  res.status(403).json({
    error: 'No company assigned to this account.',
    code: 'NO_COMPANY_SCOPE',
  });
}

adminRouter.get('/devices', requireRole('CEO', 'Manager'), async (req: Request, res: Response) => {
  const scope = await adminDeviceScope(req);
  if (!scope.companyId) {
    noDeviceScope(res);
    return;
  }
  const type = typeof req.query.type === 'string' ? req.query.type : undefined;
  const params: unknown[] = [];
  const where: string[] = [];
  if (!scope.house) {
    params.push(scope.companyId);
    where.push(`d.company_id = $${params.length}`);
  }
  if (type) {
    params.push(type);
    where.push(`d.device_type = $${params.length}`);
  }
  const { rows } = await pool.query(
    `SELECT d.*, c.name AS company_name
       FROM pos_devices d
       LEFT JOIN companies c ON c.id = d.company_id
       ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
       ORDER BY d.last_seen DESC NULLS LAST, d.created_at DESC`,
    params
  );
  res.json(rows);
});

adminRouter.post('/devices', requireRole('CEO', 'Manager'), async (req: Request, res: Response) => {
  const { deviceId, deviceType, name, branch, appVersion, serverUrl, status, notes } = req.body as any;
  if (!deviceId || !['desktop', 'web', 'android'].includes(deviceType)) {
    res.status(422).json({ error: 'deviceId and deviceType (desktop|web|android) are required' }); return;
  }
  const scope = await adminDeviceScope(req);
  if (!scope.companyId) {
    noDeviceScope(res);
    return;
  }
  const { rows } = await pool.query(
    `INSERT INTO pos_devices (device_id, device_type, name, branch, app_version, server_url, status, notes, company_id)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
     ON CONFLICT (device_id) DO UPDATE SET
       device_type = EXCLUDED.device_type,
       name = EXCLUDED.name,
       branch = EXCLUDED.branch,
       app_version = EXCLUDED.app_version,
       server_url = EXCLUDED.server_url,
       status = EXCLUDED.status,
       notes = EXCLUDED.notes,
       company_id = COALESCE(pos_devices.company_id, EXCLUDED.company_id),
       updated_at = NOW()
     WHERE pos_devices.company_id IS NULL
        OR pos_devices.company_id = EXCLUDED.company_id
        OR $10::boolean
     RETURNING *`,
    [
      deviceId, deviceType, name || deviceId, branch ?? null, appVersion ?? null,
      serverUrl ?? null, status || 'registered', notes ?? null, scope.companyId, scope.house,
    ]
  );
  if (rows.length === 0) {
    res.status(409).json({
      error: 'This device is already registered to another company.',
      code: 'DEVICE_ALREADY_PAIRED',
    });
    return;
  }
  await recordAuditLog(req.adminUser!.id, req.adminUser!.fullName, 'pos_device_register', 'pos_device', rows[0].id, `Registered ${deviceType} device ${deviceId}`);
  res.status(201).json(rows[0]);
});

adminRouter.put('/devices/:id', requireRole('CEO', 'Manager'), async (req: Request, res: Response) => {
  const { id } = req.params;
  const { deviceId, deviceType, name, branch, appVersion, serverUrl, status, notes } = req.body as any;
  if (
    deviceId === undefined && deviceType === undefined && name === undefined &&
    branch === undefined && appVersion === undefined && serverUrl === undefined &&
    status === undefined && notes === undefined
  ) {
    res.status(422).json({ error: 'No fields to update' });
    return;
  }
  const scope = await adminDeviceScope(req);
  if (!scope.companyId) {
    noDeviceScope(res);
    return;
  }
  const sets: string[] = []; const vals: any[] = [];
  const setField = (column: string, value: unknown) => {
    vals.push(value);
    sets.push(`${column} = $${vals.length}`);
  };
  if (deviceId)                 setField('device_id', deviceId);
  if (deviceType)               setField('device_type', deviceType);
  if (name !== undefined)       setField('name', name);
  if (branch !== undefined)     setField('branch', branch);
  if (appVersion !== undefined) setField('app_version', appVersion);
  if (serverUrl !== undefined)  setField('server_url', serverUrl);
  if (status)                   setField('status', status);
  if (notes !== undefined)      setField('notes', notes);
  sets.push('updated_at = NOW()');
  vals.push(id);
  const whereId = `$${vals.length}`;
  let filter = `id = ${whereId}`;
  if (!scope.house) {
    vals.push(scope.companyId);
    filter += ` AND company_id = $${vals.length}`;
  }
  const { rows } = await pool.query(
    `UPDATE pos_devices SET ${sets.join(', ')} WHERE ${filter} RETURNING *`,
    vals
  );
  if (rows.length === 0) { res.status(404).json({ error: 'Device not found' }); return; }
  res.json(rows[0]);
});

adminRouter.post('/devices/:id/suspend', requireRole('CEO', 'Manager'), async (req: Request, res: Response) => {
  const { id } = req.params;
  const scope = await adminDeviceScope(req);
  if (!scope.companyId) {
    noDeviceScope(res);
    return;
  }
  const params = scope.house ? [id] : [id, scope.companyId];
  const filter = scope.house ? 'id = $1' : 'id = $1 AND company_id = $2';
  const { rows } = await pool.query(
    `UPDATE pos_devices SET status = 'suspended', updated_at = NOW() WHERE ${filter} RETURNING *`,
    params
  );
  if (rows.length === 0) { res.status(404).json({ error: 'Device not found' }); return; }
  await recordAuditLog(req.adminUser!.id, req.adminUser!.fullName, 'pos_device_suspend', 'pos_device', id, `Suspended device ${rows[0].device_id}`);
  res.json(rows[0]);
});

adminRouter.post('/devices/:id/activate', requireRole('CEO', 'Manager'), async (req: Request, res: Response) => {
  const { id } = req.params;
  const scope = await adminDeviceScope(req);
  if (!scope.companyId) {
    noDeviceScope(res);
    return;
  }
  const params = scope.house ? [id] : [id, scope.companyId];
  const filter = scope.house ? 'id = $1' : 'id = $1 AND company_id = $2';
  const { rows } = await pool.query(
    `UPDATE pos_devices SET status = 'active', updated_at = NOW() WHERE ${filter} RETURNING *`,
    params
  );
  if (rows.length === 0) { res.status(404).json({ error: 'Device not found' }); return; }
  await recordAuditLog(req.adminUser!.id, req.adminUser!.fullName, 'pos_device_activate', 'pos_device', id, `Activated device ${rows[0].device_id}`);
  res.json(rows[0]);
});

adminRouter.delete('/devices/:id', requireRole('CEO'), async (req: Request, res: Response) => {
  const { id } = req.params;
  const scope = await adminDeviceScope(req);
  if (!scope.companyId) {
    noDeviceScope(res);
    return;
  }
  const params = scope.house ? [id] : [id, scope.companyId];
  const filter = scope.house ? 'id = $1' : 'id = $1 AND company_id = $2';
  const { rows } = await pool.query(
    `DELETE FROM pos_devices WHERE ${filter} RETURNING id, device_id`,
    params
  );
  if (rows.length === 0) { res.status(404).json({ error: 'Device not found' }); return; }
  await recordAuditLog(req.adminUser!.id, req.adminUser!.fullName, 'pos_device_delete', 'pos_device', id, `Removed device ${rows[0].device_id}`);
  res.json({ message: 'Device removed' });
});
adminRouter.get('/dashboard/ultranet/sales-summary', async (req: Request, res: Response) => {
  try {
    const user = req.adminUser!;
    // "My Sales (Today)" is personal for every role — Staff, Manager and CEO
    // all sell vouchers, so the card must reflect the signed-in user's own
    // vouchers rather than being pinned to 0 for supervisors.
    const [mySales, platformDaily, platformYesterday, weekly, monthly, target, matrix, velocity, activity] = await Promise.all([
      getStaffDailyRevenue(user.id),
      getPlatformDailyRevenue(),
      getPlatformYesterdayRevenue(),
      getPlatformWeeklyRevenue(),
      getPlatformMonthlyRevenue(),
      getPlatformMonthlyTarget(),
      getStaffSalesMatrix(),
      getHourlySalesVelocity(1),
      getRecentActivity(20),
    ]);
    // Package breakdown: Staff see their own, supervisors see the team's.
    const [itemized] = await Promise.all([
      user.role === 'Staff' ? getStaffDailySalesItemized(user.id) : getPlatformDailySalesItemized(),
    ]);
    res.json({ mySales, platformDaily, platformYesterday, weekly, monthly, target, matrix, velocity, activity, itemized });
  } catch (e: any) {
    res.status(500).json({ error: e.message });
  }
});


// ═══════════════════════════════════════════════════════
// CEO ledger notices (sale + depletion emails)
// ═══════════════════════════════════════════════════════

function ceoNoticeRange(req: Request): { from: Date; to: Date } {
  const now = new Date();
  const parse = (value: unknown, fallback: Date): Date => {
    const raw = String(value ?? '').trim();
    if (!raw) return fallback;
    const parsed = new Date(raw);
    return Number.isNaN(parsed.getTime()) ? fallback : parsed;
  };
  const from = parse(req.query.from, new Date(now.getFullYear(), now.getMonth(), 1));
  let to = parse(req.query.to, new Date(now.getTime() + 24 * 60 * 60 * 1000));
  if (to.getTime() <= from.getTime()) to = new Date(from.getTime() + 24 * 60 * 60 * 1000);
  return { from, to };
}

adminRouter.get('/ceo-notices/overview', requireRole('CEO'), async (req: Request, res: Response) => {
  try {
    const { from, to } = ceoNoticeRange(req);
    res.json(await getCeoOverview(from, to));
  } catch (e: any) {
    res.status(500).json({ error: e.message });
  }
});

adminRouter.get('/ceo-notices/ledger', requireRole('CEO'), async (req: Request, res: Response) => {
  try {
    const { from, to } = ceoNoticeRange(req);
    const data = await getCeoLedger({
      from,
      to,
      status: req.query.status ? String(req.query.status) : undefined,
      q: req.query.q ? String(req.query.q) : undefined,
      page: Number(req.query.page) || 1,
      pageSize: Number(req.query.pageSize) || 25,
    });
    res.json(data);
  } catch (e: any) {
    res.status(500).json({ error: e.message });
  }
});

adminRouter.get('/ceo-notices/depletions', requireRole('CEO'), async (req: Request, res: Response) => {
  try {
    const data = await getCeoDepletions(
      req.query.status ? String(req.query.status) : 'all',
      Number(req.query.page) || 1,
      Number(req.query.pageSize) || 25
    );
    res.json(data);
  } catch (e: any) {
    res.status(500).json({ error: e.message });
  }
});

adminRouter.get('/ceo-notices/settings', requireRole('CEO'), async (_req: Request, res: Response) => {
  try {
    res.json(await getCeoNoticeSettingsView());
  } catch (e: any) {
    res.status(500).json({ error: e.message });
  }
});

adminRouter.put('/ceo-notices/settings', requireRole('CEO'), async (req: Request, res: Response) => {
  try {
    const body = req.body || {};
    const saved = await saveCeoNoticeSettings(
      {
        saleAlerts: body.saleAlerts == null ? undefined : body.saleAlerts === true || body.saleAlerts === 'true' || body.saleAlerts === 1,
        depletionAlerts:
          body.depletionAlerts == null
            ? undefined
            : body.depletionAlerts === true || body.depletionAlerts === 'true' || body.depletionAlerts === 1,
        threshold: body.threshold,
        recipients: body.recipients,
      },
      req.adminUser!.id
    );
    await recordAuditLog(
      req.adminUser!.id,
      req.adminUser!.fullName,
      'ceo_notice_settings_update',
      'settings',
      'ceo_notices',
      `CEO notices: sales ${saved.saleAlerts ? 'on' : 'off'}, depletion ${saved.depletionAlerts ? 'on' : 'off'}, threshold $${saved.threshold.toFixed(2)}, recipients ${saved.recipients.join(', ') || 'none'}`
    );
    res.json(saved);
  } catch (e: any) {
    res.status(500).json({ error: e.message });
  }
});

adminRouter.get('/ceo-notices/sample', requireRole('CEO'), async (req: Request, res: Response) => {
  try {
    const kind = String(req.query.kind || 'sale') === 'depletion' ? 'depletion' : 'sale';
    res.json(await previewSampleCeoNotice(kind));
  } catch (e: any) {
    res.status(500).json({ error: e.message });
  }
});

adminRouter.get('/ceo-notices/:id/preview', requireRole('CEO'), async (req: Request, res: Response) => {
  try {
    const preview = await previewCeoNotice(req.params.id);
    if (!preview) {
      res.status(404).json({ error: 'Notice not found' });
      return;
    }
    res.json(preview);
  } catch (e: any) {
    res.status(500).json({ error: e.message });
  }
});

adminRouter.post('/ceo-notices/:id/resend', requireRole('CEO'), async (req: Request, res: Response) => {
  try {
    const sent = await resendCeoNotice(req.params.id);
    if (!sent) {
      res.status(409).json({ error: 'Notice could not be sent. Check SMTP and the recipient list.' });
      return;
    }
    await recordAuditLog(
      req.adminUser!.id,
      req.adminUser!.fullName,
      'ceo_notice_resend',
      'ceo_notice',
      req.params.id,
      'Resent a CEO ledger notice'
    );
    res.json({ sent: true });
  } catch (e: any) {
    res.status(500).json({ error: e.message });
  }
});

adminRouter.post('/ceo-notices/queue-missing', requireRole('CEO'), async (req: Request, res: Response) => {
  try {
    const saleId = String(req.body?.sale_id || '').trim();
    if (!saleId) {
      res.status(422).json({ error: 'sale_id required' });
      return;
    }
    const result = await queueMissingCeoSaleNotice(saleId);
    await recordAuditLog(
      req.adminUser!.id,
      req.adminUser!.fullName,
      'ceo_notice_queue_missing',
      'sale',
      saleId,
      result.queued ? 'Queued a missing CEO ledger notice' : `Did not queue: ${result.reason || 'unknown'}`
    );
    res.json(result);
  } catch (e: any) {
    res.status(500).json({ error: e.message });
  }
});

adminRouter.post('/ceo-notices/test', requireRole('CEO'), async (req: Request, res: Response) => {
  try {
    const kind = String(req.body?.kind || 'sale') === 'depletion' ? 'depletion' : 'sale';
    const result = await sendCeoTestEmail(kind);
    if (!result.sent) {
      res.status(502).json({
        error: result.recipients.length
          ? 'SMTP did not accept the test message.'
          : 'No CEO recipient is configured.',
        ...result,
      });
      return;
    }
    await recordAuditLog(
      req.adminUser!.id,
      req.adminUser!.fullName,
      'ceo_notice_test',
      'settings',
      kind,
      `Sent a ${kind} test notice to ${result.recipients.join(', ')}`
    );
    res.json(result);
  } catch (e: any) {
    res.status(500).json({ error: e.message });
  }
});

// ── Phase 3: Customers & Loyalty / Promotions (admin) ─────────────────────

adminRouter.get('/wifi-customers/search', requirePermission(PERMISSIONS.COMPANY_ADMIN), async (req: Request, res: Response) => {
  const q = String(req.query.q || '').trim();
  if (!q) { res.json({ customers: [] }); return; }
  const like = `%${q.toLowerCase()}%`;
  const { rows } = await pool.query(
    `SELECT DISTINCT c.*
       FROM wifi_customers c
       LEFT JOIN wifi_customer_identities i ON i.customer_id = c.id
       LEFT JOIN vouchers v ON v.customer_id = c.id
      WHERE lower(c.full_name) LIKE $1
         OR lower(i.value) LIKE $1
         OR lower(v.code) LIKE $1
         OR lower(v.serial_no) LIKE $1
      ORDER BY c.created_at DESC
      LIMIT 50`,
    [like]
  );
  res.json({ customers: rows });
});

adminRouter.get('/wifi-customers/:id', requirePermission(PERMISSIONS.COMPANY_ADMIN), async (req: Request, res: Response) => {
  const id = req.params.id;
  const c = await pool.query(`SELECT * FROM wifi_customers WHERE id=$1`, [id]);
  if (!c.rows[0]) { res.status(404).json({ error: 'Customer not found' }); return; }
  const [identities, loyalty, consents, vouchers, sales, events] = await Promise.all([
    pool.query(`SELECT * FROM wifi_customer_identities WHERE customer_id=$1 ORDER BY created_at DESC`, [id]),
    pool.query(`SELECT * FROM wifi_customer_loyalty_profiles WHERE customer_id=$1`, [id]),
    pool.query(`SELECT * FROM wifi_customer_consents WHERE customer_id=$1 ORDER BY created_at DESC LIMIT 50`, [id]),
    pool.query(`SELECT id, code, package_tier, price_amount, duration_min, data_limit_gb, is_uncapped, expires_at, created_at, activated_at, is_disabled FROM vouchers WHERE customer_id=$1 ORDER BY created_at DESC LIMIT 100`, [id]),
    pool.query(`SELECT id, voucher_code, amount, list_price, discount_type, discount_amount, final_price, commission_base_amount, currency, payment_method, sale_type, sold_at FROM sales WHERE customer_id=$1 ORDER BY sold_at DESC LIMIT 100`, [id]),
    pool.query(`SELECT * FROM wifi_customer_events WHERE customer_id=$1 ORDER BY created_at DESC LIMIT 100`, [id]),
  ]);
  await recordAuditLog(req.adminUser!.id, req.adminUser!.fullName, 'wifi_customer_view', 'wifi_customer', id, `Viewed customer 360 ${id}`);
  await pool.query(`INSERT INTO wifi_customer_events (customer_id, event_type, metadata) VALUES ($1,'customer_pii_viewed',$2::jsonb)`, [id, JSON.stringify({ by: req.adminUser!.id, byName: req.adminUser!.fullName })]);
  res.json({ customer: c.rows[0], identities: identities.rows, loyalty: loyalty.rows[0] || null, consents: consents.rows, vouchers: vouchers.rows, sales: sales.rows, events: events.rows });
});

adminRouter.post('/wifi-customers/:id/adjust-loyalty', requirePermission(PERMISSIONS.COMPANY_ADMIN), async (req: Request, res: Response) => {
  const id = req.params.id;
  const reason = String(req.body?.reason || '').trim();
  if (!reason) { res.status(400).json({ error: 'Reason is required' }); return; }
  const fields: string[] = [];
  const vals: any[] = [id];
  const add = (col: string, val: any) => { vals.push(val); fields.push(`${col}=$${vals.length}`); };
  if (req.body?.consecutive_months != null) add('consecutive_months', Math.max(0, Number(req.body.consecutive_months)||0));
  if (req.body?.prelite_stamps != null) add('prelite_stamps', Math.max(0, Number(req.body.prelite_stamps)||0));
  if (req.body?.free_prelite_credits != null) add('free_prelite_credits', Math.max(0, Number(req.body.free_prelite_credits)||0));
  if (req.body?.current_tier_streak != null) add('current_tier_streak', Math.max(0, Number(req.body.current_tier_streak)||0));
  if (fields.length === 0) { res.status(400).json({ error: 'No adjustment fields provided' }); return; }
  await pool.query(`INSERT INTO wifi_customer_loyalty_profiles (customer_id) VALUES ($1) ON CONFLICT (customer_id) DO NOTHING`, [id]);
  const before = await pool.query(`SELECT * FROM wifi_customer_loyalty_profiles WHERE customer_id=$1`, [id]);
  const after = await pool.query(`UPDATE wifi_customer_loyalty_profiles SET ${fields.join(', ')}, updated_at=NOW() WHERE customer_id=$1 RETURNING *`, vals);
  await pool.query(`INSERT INTO wifi_customer_events (customer_id, event_type, metadata) VALUES ($1,'loyalty_adjusted',$2::jsonb)`, [id, JSON.stringify({ reason, before: before.rows[0], after: after.rows[0], by: req.adminUser!.id, byName: req.adminUser!.fullName })]);
  await recordAuditLog(req.adminUser!.id, req.adminUser!.fullName, 'wifi_loyalty_adjust', 'wifi_customer', id, reason);
  res.json({ ok: true, loyalty: after.rows[0] });
});

adminRouter.get('/wifi-ambiguous-identities', requirePermission(PERMISSIONS.COMPANY_ADMIN), async (_req: Request, res: Response) => {
  const { rows } = await pool.query(`SELECT * FROM wifi_ambiguous_identities_review ORDER BY created_at DESC LIMIT 200`);
  res.json({ items: rows });
});

adminRouter.post('/wifi-ambiguous-identities/:id/resolve', requirePermission(PERMISSIONS.COMPANY_ADMIN), async (req: Request, res: Response) => {
  const id = req.params.id;
  const action = String(req.body?.action || 'dismiss'); // dismiss | link
  const customerId = req.body?.customerId ? String(req.body.customerId) : null;
  const note = String(req.body?.note || '').trim() || null;
  const row = await pool.query(`SELECT * FROM wifi_ambiguous_identities_review WHERE id=$1`, [id]);
  if (!row.rows[0]) { res.status(404).json({ error: 'Not found' }); return; }
  const item = row.rows[0];

  if (action === 'link' && customerId) {
    // Manual merge/link: attach identity to selected customer (audited).
    await pool.query(`INSERT INTO wifi_customer_identities (customer_id, type, value, is_primary) VALUES ($1,$2,$3,false) ON CONFLICT (type, value) DO NOTHING`, [customerId, item.identity_type, item.identity_value]);
    await pool.query(`UPDATE wifi_ambiguous_identities_review SET status='resolved', notes=$2, resolved_at=NOW() WHERE id=$1`, [id, note || `linked to ${customerId}`]);
    await pool.query(`INSERT INTO wifi_customer_events (customer_id, event_type, metadata) VALUES ($1,'identity_manually_linked',$2::jsonb)`, [customerId, JSON.stringify({ reviewId: id, type: item.identity_type, value: item.identity_value, by: req.adminUser!.id, byName: req.adminUser!.fullName, note })]);
    await recordAuditLog(req.adminUser!.id, req.adminUser!.fullName, 'wifi_identity_link', 'wifi_customer', customerId, `Linked ${item.identity_type} ${item.identity_value} (${id})`);
  } else {
    await pool.query(`UPDATE wifi_ambiguous_identities_review SET status='dismissed', notes=$2, resolved_at=NOW() WHERE id=$1`, [id, note || 'dismissed']);
    await recordAuditLog(req.adminUser!.id, req.adminUser!.fullName, 'wifi_identity_review_dismiss', 'wifi_ambiguous_identity', id, note || 'dismissed');
  }
  res.json({ ok: true });
});

adminRouter.get('/wifi-promotions', requirePermission(PERMISSIONS.COMPANY_ADMIN), async (_req: Request, res: Response) => {
  const { rows } = await pool.query(`SELECT * FROM wifi_promotions ORDER BY created_at DESC LIMIT 200`);
  res.json({ promotions: rows });
});

adminRouter.post('/wifi-promotions', requirePermission(PERMISSIONS.COMPANY_ADMIN), async (req: Request, res: Response) => {
  const name = String(req.body?.name || '').trim();
  if (!name) { res.status(400).json({ error: 'Name is required' }); return; }
  // Never store PII in payload; only rules/message metadata.
  const payload = {
    filter: req.body?.filter || {},
    channel: req.body?.channel || 'email',
    subject: String(req.body?.subject || name),
    message: String(req.body?.message || ''),
    actionUrl: req.body?.actionUrl ? String(req.body.actionUrl) : null,
  };
  const { rows } = await pool.query(
    `INSERT INTO wifi_promotions (name, status, payload, starts_at, ends_at) VALUES ($1,'draft',$2::jsonb,$3,$4) RETURNING *`,
    [name, JSON.stringify(payload), req.body?.startsAt || null, req.body?.endsAt || null]
  );
  await recordAuditLog(req.adminUser!.id, req.adminUser!.fullName, 'wifi_promotion_create', 'wifi_promotion', rows[0].id, name);
  res.json({ promotion: rows[0] });
});

adminRouter.post('/wifi-promotions/:id/preview', requirePermission(PERMISSIONS.COMPANY_ADMIN), async (req: Request, res: Response) => {
  const { rows } = await pool.query(`SELECT * FROM wifi_promotions WHERE id=$1`, [req.params.id]);
  if (!rows[0]) { res.status(404).json({ error: 'Promotion not found' }); return; }
  const promo = rows[0];
  const filter = (promo.payload?.filter || req.body?.filter || {});
  const channel = (req.body?.channel || promo.payload?.channel || 'email');
  const { previewPromotionAudience } = await import('../services/promotionsService');
  const preview = await previewPromotionAudience(filter);
  res.json({ ok: true, audienceCount: preview.count, channel, filter });
});

adminRouter.post('/wifi-promotions/:id/dispatch', requirePermission(PERMISSIONS.COMPANY_ADMIN), async (req: Request, res: Response) => {
  const { rows } = await pool.query(`SELECT * FROM wifi_promotions WHERE id=$1`, [req.params.id]);
  if (!rows[0]) { res.status(404).json({ error: 'Promotion not found' }); return; }
  const promo = rows[0];
  const payload = promo.payload || {};
  const channel = String(req.body?.channel || payload.channel || 'email') as any;
  const filter = req.body?.filter || payload.filter || {};
  const { dispatchPromotion } = await import('../services/promotionsService');
  const result = await dispatchPromotion({
    promotionId: promo.id,
    channel,
    filter,
    subject: String(req.body?.subject || payload.subject || promo.name),
    message: String(req.body?.message || payload.message || ''),
    actionUrl: req.body?.actionUrl || payload.actionUrl || null,
    actorId: req.adminUser!.id,
    actorName: req.adminUser!.fullName,
  });
  await recordAuditLog(req.adminUser!.id, req.adminUser!.fullName, 'wifi_promotion_dispatch', 'wifi_promotion', promo.id, `channel=${channel} sent=${result.sent} failed=${result.failed}`);
  res.json(result);
});

adminRouter.get('/wifi-promotions/:id/metrics', requirePermission(PERMISSIONS.COMPANY_ADMIN), async (req: Request, res: Response) => {
  const id = req.params.id;
  const [promo, logs, redemptions] = await Promise.all([
    pool.query(`SELECT * FROM wifi_promotions WHERE id=$1`, [id]),
    pool.query(`SELECT status, channel, COUNT(*)::int AS n FROM wifi_notification_log WHERE template_key=$1 GROUP BY status, channel ORDER BY channel, status`, [id]),
    pool.query(`SELECT COUNT(*)::int AS n FROM wifi_promotion_redemptions WHERE promotion_id=$1`, [id]),
  ]);
  if (!promo.rows[0]) { res.status(404).json({ error: 'Promotion not found' }); return; }
  res.json({ promotion: promo.rows[0], logs: logs.rows, redemptions: redemptions.rows[0]?.n || 0 });
});

adminRouter.get('/wifi-discount-commission-summary', requirePermission(PERMISSIONS.COMPANY_ADMIN), async (req: Request, res: Response) => {
  const { rows } = await pool.query(
    `SELECT s.id, s.sold_at, s.sold_by_name, s.voucher_code, v.package_tier,
            s.list_price, s.discount_type, s.discount_amount, s.final_price, s.commission_base_amount,
            s.amount, s.currency, s.sale_type,
            COALESCE(sc.commission_pct, CASE WHEN a.role='CEO' THEN 0 ELSE 10 END)::float AS commission_pct,
            ROUND(COALESCE(s.commission_base_amount, s.final_price, s.amount) * COALESCE(sc.commission_pct, CASE WHEN a.role='CEO' THEN 0 ELSE 10 END) / 100.0, 2)::float AS commission_due
       FROM sales s
       LEFT JOIN vouchers v ON v.id = s.voucher_id
       LEFT JOIN admin_users a ON a.id = s.sold_by
       LEFT JOIN staff_commissions sc ON sc.staff_id = s.sold_by
      WHERE s.voided_at IS NULL
      ORDER BY s.sold_at DESC
      LIMIT 200`
  );
  const totals = await pool.query(
    `SELECT
        COALESCE(SUM(list_price),0)::float AS list_price,
        COALESCE(SUM(discount_amount),0)::float AS discount_amount,
        COALESCE(SUM(COALESCE(final_price, amount)),0)::float AS final_price,
        COALESCE(SUM(COALESCE(commission_base_amount, final_price, amount)),0)::float AS commission_base_amount
       FROM sales WHERE voided_at IS NULL`
  );
  res.json({ rows, totals: totals.rows[0] });
});
