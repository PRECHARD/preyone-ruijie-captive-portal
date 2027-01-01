import { useState, useEffect, useCallback, useRef, Fragment } from 'react';
import { useAuth } from '../context/AuthContext';
import { api, paymentsApi } from '../api/client';
import { showToast } from '../utils/toast';
import { drawVoucherCanvas, voucherSerial } from '../utils/voucherCard';
import { formatVoucherExpiry, parseVoucherDate } from '../utils/voucherExpiry';
import { shareVoucherJpeg, openWhatsAppWithText, voucherUsageUrl } from '../utils/voucherShare';
import jsPDF from 'jspdf';
import { playVoucherSound, playAlertSound } from '../utils/sound';
import { isAdminOnlyTier, packagesForMinting } from '../utils/packages';
import PendingApprovals from '../components/PendingApprovals';
import PendingPaymentsPanel from '../components/PendingPaymentsPanel';
import Modal from '../components/Modal';
import './Vouchers.css';

interface Package {
  tier_name: string;
  display_name: string;
  price_amount: string;
  billing_period: string;
  duration_min: number;
  bandwidth_mbps_up: number;
  bandwidth_mbps_down: number;
  data_limit_gb: number | null;
  is_uncapped: boolean;
  /** Derived server-side from src/config/packages.ts. */
  ceo_exclusive?: boolean;
}

  interface Voucher {
    id: string;
    code: string;
    price_amount: string;
    duration_min: number;
    bandwidth_mbps_up: number;
    bandwidth_mbps_down: number;
    data_limit_gb: number | null;
    is_uncapped: boolean;
    max_uses: number;
    used_count: number;
    expires_at: string;
    created_at: string;
    package_tier: string | null;
    // Returned by GET /admin/vouchers (admin.ts, the LATERAL joins) but not part
    // of the core row. Optional so the create/bulk flows, which build partial
    // voucher objects, stay type-compatible.
    status?: string | null;
    first_redeemed_at?: string | null;
    activated_at?: string | null;
    last_seen_at?: string | null;
    ruijie_sync_status?: string | null;
    ruijie_voucher_id?: string | null;
    max_devices?: number | null;
    effective_max_devices?: number | null;
    device_count?: number;
    bound_macs?: string[] | null;
    devices?: Array<{
      mac_address: string;
      label: string | null;
      is_active: boolean;
      is_primary?: boolean | null;
      bound_at: string | null;
      last_seen_at: string | null;
      unbound_at: string | null;
      unbound_by?: string | null;
      unbound_reason?: string | null;
    }> | null;
    // Voucher-security stamps (server: voucherSecurity.ts). Persisted at
    // issuance; verify_url is the signed public link rendered as the card QR.
    serial_no?: string | null;
    signature?: string | null;
    shelf_expires_at?: string | null;
    verify_url?: string | null;
    batch_id?: string | null;
    batch_index?: number | null;
    batch_count?: number | null;
    batch_digest?: string | null;
    phone?: string | null;
    mac_address?: string | null;
    first_name?: string | null;
    last_name?: string | null;
    alias?: string | null;
    redemption_name?: string | null;
    redemption_mac?: string | null;
    redemption_ip?: string | null;
    redemption_at?: string | null;
    redemptions?: Array<{
      full_name: string | null;
      mac_address: string | null;
      ip_address: string | null;
      redeemed_at: string;
    }> | null;
    traffic_used_bytes?: number;
    traffic_total_bytes?: number | null;
    // Captured by the >=$4.99 holder modal (POST /vouchers) and editable via
    // PATCH /vouchers/:id. Rendered on the voucher canvas when present.
    holder_name?: string | null;
    holder_phone?: string | null;
    // Sold-by display name returned by the voucher list query's admin_users join.
    sold_by_name?: string | null;
    // Renewal ledger summary from the voucher list query. The voucher keeps one
    // created_at; every renewal has its own sales.sold_at.
    renewal_count?: number;
    last_renewed_at?: string | null;
    last_renewal_amount?: number | null;
    // Returned by the list query (admin.ts SELECT) and /vouchers/:id/renew.
    is_disabled?: boolean;
    deleted_at?: string | null;
    voided_at?: string | null;
    void_reason?: string | null;
    // Latest sale payment state from the list query's `sale` LATERAL join.
    payment_status?: string | null;
    sale_id?: string | null;
    sale_amount?: string | number | null;
    sale_currency?: string | null;
    sale_payment_method?: string | null;
    sale_payment_reference?: string | null;
    payment_note?: string | null;
    paid_at?: string | null;
  }

interface ApprovalRequest {
  id: string;
  request_type: string;
  package_tier: string;
  price_amount: number;
  voucher_code: string;
  max_uses: number;
  count: number;
  voucher_count: number;
  status: string;
  requested_by_name: string;
  created_at: string;
  approved_at: string | null;
  approved_by_name: string | null;
  voucher_data: { code?: string; codes?: string[] } | null;
}

interface ClockStatus {
  clockedIn: boolean;
  log: { clock_in: string } | null;
}

const APPROVAL_TIERS = ['PreMax', 'PreUltra', 'PreExecutive'];

function fmtDur(m: number): string {
  if (!m) return '—';
  if (m >= 43200) return Math.round(m / 43200) + 'mo';
  if (m >= 1440) return Math.round(m / 1440) + 'd';
  if (m >= 60) return Math.round(m / 60) + 'h';
  return m + 'min';
}

/**
 * Ledger timestamps (created / activated / last seen / first redeemed).
 *
 * `vouchers.expires_at` is NULL for "never expires", and `expires_at` columns
 * used to be handed to `new Date(null)`, which is epoch 0 — that is where the
 * "1/1/1970" rows in the detail sheet came from. Null/garbage now renders `—`
 * so an absent stored date is never invented here (the customer-facing share
 * text is the one place a date is derived; see utils/voucherExpiry.ts).
 */
function fmtDate(d?: string | number | null): string {
  const parsed = parseVoucherDate(d);
  return parsed ? parsed.toLocaleString(undefined, { hourCycle: 'h23' }) : '—';
}

const PAYMENT_METHODS = ['Cash', 'EcoCash', 'OneMoney', 'Omari', 'InnBucks'];
const IS_MOBILE_MONEY = (m: string) => m !== 'Cash';
// Rails that must be PAID via Pesepay prompt before the PIN is usable.
// OneMoney stays record-only (no Pesepay rail); Cash is pay-at-till.
const RAIL_METHODS = ['EcoCash', 'Omari', 'InnBucks'];
const isRailMethod = (m: string) => RAIL_METHODS.includes(m);

// One mapping for every status badge so the list and the detail sheet can
// never disagree. Only a live or a disabled code earns colour; `Expired` and
// anything unexpected fall through to a quiet grey.
const statusTone = (status?: string | null) =>
  status === 'Active' ? 'yes'
    : status === 'Voided' ? 'no'
    : status === 'Disabled' ? 'no'
    : status === 'Unused' ? 'idle'
    : 'muted';
const lc = (s?: string) => (s || '').toLowerCase();

export default function Vouchers() {
  const { user } = useAuth();
  const role = user?.role || 'Staff';
  const isMgmt = role === 'CEO' || role === 'Manager';
  const needsClockIn = role !== 'CEO';
  // admin.ts puts company.admin on renew/reset-mac/disable/delete. It is seeded
  // for CEO, Manager, SUPER_ADMIN and COMPANY_ADMIN — never Staff — so without
  // this gate Staff would see the buttons and only ever get a 403 back.
  const canManageVoucher =
    user?.permissions?.includes('company.admin') ||
    ['CEO', 'Manager', 'SUPER_ADMIN', 'COMPANY_ADMIN'].includes(role);

  const [clockStatus, setClockStatus] = useState<ClockStatus | null>(null);
  const [packages, setPackages] = useState<Package[]>([]);
  // Promo tiers (prePromo_Monthly) are CEO-only: hide them from every mint
  // picker for Staff/Manager. POST /vouchers still answers 403 if bypassed.
  const mintPackages = packagesForMinting(packages, user);
  const adminOnlyTiers = new Set(packages.filter(p => p.ceo_exclusive).map(p => p.tier_name));
  const isAdminOnlyPackageTier = (tierName?: string | null) => isAdminOnlyTier(tierName) || (!!tierName && adminOnlyTiers.has(tierName));
  const [selectedPkg, setSelectedPkg] = useState<Package | null>(null);
  const [vCode, setVCode] = useState('');
  const [vPrice, setVPrice] = useState('');
  const [vUses, setVUses] = useState(1);
  const [vPayMethod, setVPayMethod] = useState('Cash');
  const [vPendingPayment, setVPendingPayment] = useState(false);
  const [vPendingNote, setVPendingNote] = useState('');
  const [vPayRef, setVPayRef] = useState('');
  const [pendingRefreshTick, setPendingRefreshTick] = useState(0);
  const [vouchers, setVouchers] = useState<Voucher[]>([]);
  const [vStatus, setVStatus] = useState<{ type: string; msg: string } | null>(null);
  const [sharingWa, setSharingWa] = useState(false);
  const [creating, setCreating] = useState(false);

  const [bulkTier, setBulkTier] = useState('');
  const [bulkCount, setBulkCount] = useState(2);
  const [bulkPrice, setBulkPrice] = useState('');
  const [bulkPayMethod, setBulkPayMethod] = useState('Cash');
  const [bulkPayRef, setBulkPayRef] = useState('');
  const [bulkPendingPayment, setBulkPendingPayment] = useState(false);
  const [bulkPendingNote, setBulkPendingNote] = useState('');
  const [bulkStatus, setBulkStatus] = useState<{ type: string; msg: string } | null>(null);
  const [bulkCreating, setBulkCreating] = useState(false);
  const [bulkResults, setBulkResults] = useState<any>(null);

  const [pendingApprovals, setPendingApprovals] = useState<ApprovalRequest[]>([]);
  const [myApprovals, setMyApprovals] = useState<ApprovalRequest[]>([]);

  const processedApprovalIds = useRef<Set<string>>(new Set());

  const [voucherCardData, setVoucherCardData] = useState<any>(null);

  // Detail-drawer activity (activations/bindings/WISPr/Ruijie) — fetched fresh
  // on open and after Release/Reset so cards + Activity never show stale data.
  const [activity, setActivity] = useState<any>(null);
  const [activityLoading, setActivityLoading] = useState(false);
  const detailIdRef = useRef<string | null>(null);

  const fetchActivity = useCallback(async (voucherId: string) => {
    setActivityLoading(true);
    try {
      const data = await api.get<any>(`/vouchers/${voucherId}/activity`);
      if (detailIdRef.current === voucherId) setActivity(data);
    } catch { /* row laterals remain as fallback */ }
    finally { if (detailIdRef.current === voucherId) setActivityLoading(false); }
  }, []);


  // Mobile-money sale awaiting payment: voucher(s) minted disabled, PIN
  // released only when the Pesepay intent settles (poll below).
  const [pendingPay, setPendingPay] = useState<null | {
    kind: 'single' | 'bulk' | 'renew';
    intentId: string;
    statusToken: string;
    redirectUrl?: string | null;
    referenceNumber?: string;
    railLabel: string;
    voucherData?: any;
    bulkData?: any;
    renewTargetId?: string;
  }>(null);
  const [pendingPayError, setPendingPayError] = useState('');
  const [pendingPayBusy, setPendingPayBusy] = useState(false);
  const [expandedApproval, setExpandedApproval] = useState<string | null>(null);
  const [detailVoucher, setDetailVoucher] = useState<Voucher | null>(null);

  useEffect(() => {
    detailIdRef.current = detailVoucher?.id ?? null;
    if (detailVoucher?.id) void fetchActivity(detailVoucher.id);
    else setActivity(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [detailVoucher?.id]);
  const [releasingMac, setReleasingMac] = useState(false);

  // ── Renew / Resell ──
  // Re-arms an expired or spent voucher under the same PIN. The backend books a
  // sale_type='renewal' row on every call, so the revenue always lands in the
  // reports — the price field therefore defaults from the voucher but is never
  // blanked out to a zero.
  const [renewTarget, setRenewTarget] = useState<Voucher | null>(null);
  const [renewDuration, setRenewDuration] = useState(60);
  const [renewPrice, setRenewPrice] = useState('');
  const [renewPayMethod, setRenewPayMethod] = useState('Cash');
  const [renewPayPhone, setRenewPayPhone] = useState('');
  const [renewPayRef, setRenewPayRef] = useState('');
  const [renewResetQuota, setRenewResetQuota] = useState(true);
  // '' = keep the voucher on its current package. Any other value is a tier
  // swap the backend applies alongside the renewal (speed, quota, validity).
  const [renewPackageTier, setRenewPackageTier] = useState('');
  const [renewSaving, setRenewSaving] = useState(false);
  const [renewError, setRenewError] = useState('');
  // Synchronous double-submit latch. `renewSaving` only updates after React
  // re-renders, so two clicks in the same tick would both see `false` and book
  // two sales rows. A ref flips immediately, before any await.
  const renewInFlight = useRef(false);
  // Stamp of the last successful list sync, surfaced as the "Live" pill so an
  // operator can tell at a glance whether what they are reading is current.
  const [lastSyncedAt, setLastSyncedAt] = useState<Date | null>(null);
  const [listStatus, setListStatus] = useState('all');
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [voucherSearch, setVoucherSearch] = useState('');
  const voucherSearchRef = useRef<HTMLInputElement | null>(null);
  const [syncingStatuses, setSyncingStatuses] = useState(false);

  const [deleteTarget, setDeleteTarget] = useState<Voucher | null>(null);
  const [deleteBusy, setDeleteBusy] = useState(false);

  // Void/unvoid (Manager/CEO): nullify + full sale reversal, reversible.
  // Styled confirm modal for single-voucher actions (replaces window.confirm/prompt).
  const [actionModal, setActionModal] = useState<null | {
    kind: 'disable' | 'extend' | 'reset' | 'viewer-reset' | 'archive' | 'restore';
    voucher: Voucher;
    minutes?: string;
  }>(null);
  const [actionError, setActionError] = useState('');

  // Bulk selection actions (Void / Archive / Delete over marked rows).
  const [bulkAction, setBulkAction] = useState<null | { kind: 'void' | 'archive' | 'delete' }>(null);
  const [bulkReason, setBulkReason] = useState('');
  const [bulkBusy, setBulkBusy] = useState(false);
  const [bulkProgress, setBulkProgress] = useState(0);

  const [voidTarget, setVoidTarget] = useState<Voucher | null>(null);
  const [voidMode, setVoidMode] = useState<'void' | 'unvoid'>('void');
  const [voidReason, setVoidReason] = useState('');
  const [voidBusy, setVoidBusy] = useState(false);

  // ── High-stakes (>= $4.99) customer capture + inline holder editing ──
  // The modal intercepts generation so no >=$4.99 voucher can be created
  // without a customer name; Edit Holder patches holder_name/holder_phone via
  // PATCH /vouchers/:id (backend allowlists those two fields only).
  const HOLDER_THRESHOLD = 4.99;
  const [holderModal, setHolderModal] = useState<'single' | 'bulk' | null>(null);
  const [holderName, setHolderName] = useState('');
  const [holderPhone, setHolderPhone] = useState('');
  const [holderSaving, setHolderSaving] = useState(false);
  const [holderError, setHolderError] = useState('');
  const [editHolderVoucher, setEditHolderVoucher] = useState<Voucher | null>(null);
  const [editName, setEditName] = useState('');
  const [editPhone, setEditPhone] = useState('');
  const [editSaving, setEditSaving] = useState(false);
  const [voucherActionBusy, setVoucherActionBusy] = useState<string | null>(null);
  // Transient "copied" confirmation for PIN copy buttons (label + glow state).
  const [copiedPin, setCopiedPin] = useState<string | null>(null);
  const copiedTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const markPinCopied = useCallback((pin: string) => {
    setCopiedPin(pin);
    if (copiedTimerRef.current) clearTimeout(copiedTimerRef.current);
    copiedTimerRef.current = setTimeout(() => setCopiedPin(null), 1800);
  }, []);
  const [editError, setEditError] = useState('');

  const loadClockStatus = useCallback(() => {
    if (needsClockIn) {
      api.get<ClockStatus>('/clock-status').then(setClockStatus).catch(() => {});
    }
  }, [needsClockIn]);

  useEffect(() => {
    loadClockStatus();
    const interval = setInterval(loadClockStatus, 30000);
    return () => clearInterval(interval);
  }, [loadClockStatus]);

  useEffect(() => {
    api.get<Package[]>('/packages').then(setPackages).catch(() => {});
    api.get<{ vouchers: Voucher[] }>('/vouchers').then(data => setVouchers(data.vouchers)).catch(() => {});
    // Staff: opening Vouchers means they've seen their approved requests —
    // clears the persistent "new approvals" badge (POST /notifications/acknowledge).
    api.post('/notifications/acknowledge').catch(() => {});
    if (isMgmt) {
      api.get<ApprovalRequest[]>('/vouchers/pending-approvals').then(setPendingApprovals).catch(() => {});
    }
    // Initial myApprovals fetch — record already-approved IDs so they don't trigger
    api.get<ApprovalRequest[]>('/vouchers/my-approvals').then(approvals => {
      setMyApprovals(approvals);
      for (const a of approvals) {
        if (a.status === 'approved') processedApprovalIds.current.add(a.id);
      }
    }).catch(() => {});
  }, [isMgmt]);

  // The list is the operator's live view of the network: a client redeems, a
  // handset binds, an expiry passes — none of that waits for someone to refresh
  // this screen. So it re-reads itself:
  //   1. Every page is walked. The endpoint defaults to 25 rows and this UI has
  //      no pager, so a single call silently hid everything older than the
  //      newest page — which is why already-bound codes looked like they had
  //      vanished from the list.
  //   2. On an interval, merging into any open detail sheet so the drawer never
  //      contradicts the row behind it.
  useEffect(() => {
    let cancelled = false;

    const sync = async () => {
      try {
        const all: Voucher[] = [];
        // The server-side status filter decides the working set (the default
        // query excludes archived rows entirely), so switching tabs re-walks
        // THAT set instead of filtering whatever happened to be loaded.
        const suffix = listStatus === 'all' ? '' : `&status=${encodeURIComponent(listStatus)}`;
        // 200 is the server's cap; loop until a short page ends the walk.
        for (let page = 1; page <= 20; page++) {
          const data = await api.get<{ vouchers: Voucher[] }>(`/vouchers?pageSize=200&page=${page}${suffix}`);
          const rows = data?.vouchers ?? [];
          all.push(...rows);
          if (rows.length < 200) break;
        }
        if (cancelled) return;
        setVouchers(all);
        setLastSyncedAt(new Date());
        setDetailVoucher(prev => (prev ? all.find(r => r.id === prev.id) ?? prev : prev));
      } catch {
        // A dropped request keeps the last good snapshot on screen rather than
        // blanking a list the operator is part-way through reading.
      }
    };

    sync();
    const interval = setInterval(sync, 10000);
    return () => { cancelled = true; clearInterval(interval); };
  }, [listStatus, pendingRefreshTick]);

  // Poll myApprovals to detect newly-approved items and show card/bulk results
  useEffect(() => {
    const interval = setInterval(async () => {
      try {
        const approvals = await api.get<ApprovalRequest[]>('/vouchers/my-approvals');
        setMyApprovals(approvals);
        for (const a of approvals) {
          if (a.status === 'approved' && !processedApprovalIds.current.has(a.id)) {
            processedApprovalIds.current.add(a.id);
const codes = a.voucher_data?.codes;
              const code = a.voucher_data?.code;
              if (a.request_type === 'single' && (code || codes?.[0])) {
                const pkg = packages.find(p => p.tier_name === a.package_tier);
                setVoucherCardData({
                  code: lc(code || codes?.[0]),
                package_tier: a.package_tier,
                price_amount: a.price_amount?.toString() || '',
                max_uses: a.max_uses,
                duration_min: pkg?.duration_min || 60,
                bandwidth_mbps_up: pkg?.bandwidth_mbps_up || 2,
                bandwidth_mbps_down: pkg?.bandwidth_mbps_down || 5,
                data_limit_gb: pkg?.data_limit_gb ?? null,
                is_uncapped: pkg?.is_uncapped ?? false,
              });
              showToast({ title: 'Voucher Approved', message: `"${lc(code || codes?.[0])}" is ready to share`, type: 'success' });
              playVoucherSound();
            } else if (a.request_type === 'bulk' && codes?.length) {
              const pkg = packages.find(p => p.tier_name === a.package_tier);
              setBulkResults(codes.map((c: string) => ({
                code: c,
                package_tier: a.package_tier,
                price_amount: a.price_amount?.toString() || '',
                duration_min: pkg?.duration_min || 60,
                bandwidth_mbps_up: pkg?.bandwidth_mbps_up || 2,
                bandwidth_mbps_down: pkg?.bandwidth_mbps_down || 5,
                data_limit_gb: pkg?.data_limit_gb ?? null,
                is_uncapped: pkg?.is_uncapped ?? false,
                max_uses: a.max_uses,
              })));
              showToast({ title: 'Bulk Vouchers Approved', message: `${codes.length} voucher(s) ready to share`, type: 'success' });
              playVoucherSound();
            }
          }
        }
      } catch {}
    }, 15000);
    return () => clearInterval(interval);
  }, [packages]);

  const generateCode = useCallback((_tier: string) => {
    // 6-digit numeric PIN (leading zeros allowed). Kept as a string so the
    // voucher code is never mangled by number formatting.
    const n = Math.floor(Math.random() * 1_000_000);
    return String(n).padStart(6, '0');
  }, []);

  const selectPackage = useCallback((tier: string) => {
    const pkg = packages.find(p => p.tier_name === tier) || null;
    setSelectedPkg(pkg);
    if (pkg) {
      setVCode(generateCode(pkg.tier_name));
      setVPrice(pkg.price_amount);
      if (!['PreCore', 'PreBizPlus', 'PreFam', 'PreBizPro', 'PreMax', 'PreUltra', 'PreExecutive'].includes(pkg.tier_name)) setVUses(1);
    }
  }, [packages, generateCode]);

  const isClockedIn = !needsClockIn || clockStatus?.clockedIn === true;

  const handleClockIn = async () => {
    try {
      await api.post('/clock-in');
      await loadClockStatus();
      setVStatus({ type: 'success', msg: 'Clocked in successfully' });
    } catch (err: any) {
      setVStatus({ type: 'error', msg: err.message || 'Failed to clock in' });
    }
  };

  const handleClockOut = async () => {
    try {
      await api.post('/clock-out');
      await loadClockStatus();
      setVStatus({ type: 'success', msg: 'Clocked out' });
    } catch (err: any) {
      setVStatus({ type: 'error', msg: err.message || 'Failed to clock out' });
    }
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedPkg) { setVStatus({ type: 'error', msg: 'Select a package tier' }); return; }
    if (!vCode) { setVStatus({ type: 'error', msg: 'Code required' }); return; }
    if (!vPrice) { setVStatus({ type: 'error', msg: 'Sale price required' }); return; }
    if (vUses < 1) { setVStatus({ type: 'error', msg: 'Max uses must be at least 1' }); return; }
    if (needsClockIn && !isClockedIn) { setVStatus({ type: 'error', msg: 'You must clock in before selling vouchers.' }); return; }

    // High-stakes gate: >= $4.99 intercepts and demands customer details
    // BEFORE the voucher is generated. Mobile-money rails always demand
    // holder details too — the payer phone is where the prompt pops.
    if (isRailMethod(vPayMethod) || parseFloat(vPrice) >= HOLDER_THRESHOLD) {
      setHolderError('');
      setHolderModal('single');
      return;
    }
    await submitCreate('', '');
  };

  // Cash/record-only success landing (rail sales land here only after the
  // payment confirms — see the pending-payment poll below).
  const finishSingleCreate = (data: any) => {
    const wasPending = data?.payment_status === 'pending_payment' || !!data?.payment_pending_collection;
    const msg = wasPending
      ? `Voucher "${lc(data.code)}" created and recorded as PENDING PAYMENT — not counted as collected revenue until marked paid.`
      : `Voucher "${lc(data.code)}" created successfully.`;
    setVStatus({ type: 'success', msg });
    setVoucherCardData(data);
    setSelectedPkg(null);
    setVCode('');
    setVPrice('');
    setVUses(1);
    setVPayMethod('Cash');
    setVPendingPayment(false);
    setVPendingNote('');
    setVPayRef('');
    if (wasPending) setPendingRefreshTick(t => t + 1);
    api.get<{ vouchers: Voucher[] }>('/vouchers').then(d => setVouchers(d.vouchers)).catch(() => {});
    showToast({ title: wasPending ? 'Pending Payment Recorded' : 'Voucher Created', message: `"${lc(data.code)}" ${wasPending ? 'issued on credit — collect payment later' : 'created successfully'}`, type: 'success' });
    playVoucherSound();
  };

  // Generation half of handleCreate — runs only after the holder gate (or for
  // sub-threshold sales, which skip the modal entirely).
  const submitCreate = async (hName: string, hPhone: string): Promise<boolean> => {
    if (!selectedPkg) return false;
    setCreating(true);
    setVStatus(null);
    try {
      const data = await api.post<any>('/vouchers', {
        code: vCode,
        maxUses: vUses,
        packageTier: selectedPkg.tier_name,
        priceAmount: parseFloat(vPrice),
        paymentMethod: vPayMethod,
        pendingPayment: vPendingPayment,
        paymentNote: vPendingPayment ? (vPendingNote.trim() || undefined) : undefined,
        paymentReference: IS_MOBILE_MONEY(vPayMethod) ? vPayRef.trim() : undefined,
        holderName: hName.trim() || undefined,
        holderPhone: hPhone.trim() || undefined,
      });
      if (data.payment_pending) {
        // Minted disabled — PIN is released only when the payment confirms.
        setPendingPayError('');
        setPendingPay({
          kind: 'single',
          intentId: data.intentId,
          statusToken: data.statusToken,
          redirectUrl: data.redirectUrl,
          referenceNumber: data.referenceNumber,
          railLabel: data.payment_method || vPayMethod,
          voucherData: data,
        });
        return true;
      }
      finishSingleCreate(data);
      return true;
    } catch (err: any) {
      if (err.requiresApproval) {
        setVStatus({ type: 'approval', msg: err.message || 'Approval required' });
      } else {
        setVStatus({ type: 'error', msg: err.message || 'Failed to create voucher' });
      }
      return false;
    } finally {
      setCreating(false);
    }
  };

  // Modal confirm: validates, then generates with the captured customer.
  const submitHolderModal = async () => {
    if (!holderName.trim()) { setHolderError('Customer full name is required for this sale.'); return; }
    const railMethod = holderModal === 'bulk' ? bulkPayMethod : vPayMethod;
    if (isRailMethod(railMethod)) {
      if (!/^\+?\d{9,15}$/.test(holderPhone.replace(/[\s-]/g, ''))) {
        setHolderError('A valid payer phone number is required — the payment prompt pops on this number.');
        return;
      }
    } else if (holderPhone.trim() && !/^\+?[0-9\s-]{7,20}$/.test(holderPhone.trim())) {
      setHolderError('Enter a valid phone number, e.g. +263771234567.');
      return;
    }
    setHolderSaving(true);
    setHolderError('');
    const ok = holderModal === 'single'
      ? await submitCreate(holderName, holderPhone)
      : await submitBulk(holderName, holderPhone);
    setHolderSaving(false);
    if (ok) {
      setHolderModal(null);
      setHolderName('');
      setHolderPhone('');
    }
  };

  // Inline holder edit — PATCH allowlists holderName/holderPhone server-side,
  // so PIN, price and expiry can never be touched from here.
  const saveEditHolder = async () => {
    if (!editHolderVoucher) return;
    setEditSaving(true);
    setEditError('');
    try {
      const id = editHolderVoucher.id;
      const name = editName.trim();
      const phone = editPhone.trim();
      await api.patch(`/vouchers/${id}`, { holderName: name, holderPhone: phone });
      setEditHolderVoucher(null);
      setVouchers(prev => prev.map(x => (x.id === id ? { ...x, holder_name: name || null, holder_phone: phone || null } : x)));
      setDetailVoucher(prev => (prev && prev.id === id ? { ...prev, holder_name: name || null, holder_phone: phone || null } : prev));
      showToast({ title: 'Holder Updated', message: `"${lc(editHolderVoucher.code)}" holder details saved`, type: 'success' });
    } catch (err: any) {
      setEditError(err.message || 'Failed to update holder');
    } finally {
      setEditSaving(false);
    }
  };

  // ── Disable / re-enable + extend expiry (POST /vouchers/:id/…) ──
  const reloadVouchers = () => {
    const suffix = listStatus === 'all' ? '' : `?status=${encodeURIComponent(listStatus)}`;
    api.get<{ vouchers: Voucher[] }>(`/vouchers${suffix}`).then(data => setVouchers(data.vouchers)).catch(() => {});
  };

  const handleToggleDisable = (v: Voucher) => {
    setActionError('');
    setActionModal({ kind: 'disable', voucher: v });
  };

  const doToggleDisable = async (v: Voucher): Promise<boolean> => {
    const disable = v.status !== 'Disabled';
    setVoucherActionBusy(v.id);
    try {
      const data = await api.post<any>(`/vouchers/${v.id}/disable`, { disabled: disable });
      const remote = data?.ruijie_sync;
      showToast({
        title: disable ? 'Voucher Disabled' : 'Voucher Enabled',
        message: `"${lc(v.code)}" is now ${disable ? 'disabled' : 'active'}` +
          (remote?.disabled ? ' · Ruijie Cloud updated' : remote?.skipped ? ` · local only (${remote.reason || 'Ruijie copy not found'})` : ''),
        type: 'success',
      });
      reloadVouchers();
      setDetailVoucher(prev => (prev && prev.id === v.id ? { ...prev, status: disable ? 'Disabled' : undefined } : prev));
      return true;
    } catch (err: any) {
      showToast({ title: 'Failed', message: err.message || 'Could not update voucher', type: 'error' });
      return false;
    } finally {
      setVoucherActionBusy(null);
    }
  };

  const handleExtend = (v: Voucher) => {
    setActionError('');
    setActionModal({ kind: 'extend', voucher: v, minutes: '1440' });
  };

  const doExtend = async (v: Voucher, minutes: number): Promise<boolean> => {
    setVoucherActionBusy(v.id);
    try {
      const data = await api.post<{ expires_at: string | null; ruijie_sync?: any }>(`/vouchers/${v.id}/extend`, { minutes });
      const remote = data.ruijie_sync;
      showToast({
        title: 'Voucher Extended',
        message: `"${lc(v.code)}" +${minutes} min (new expiry: ${data.expires_at ? fmtDate(data.expires_at) : 'never'})` +
          (remote?.reset ? ' · Ruijie Cloud reset' : remote?.skipped ? ` · local only (${remote.reason || 'Ruijie copy active/not found'})` : ''),
        type: 'success',
      });
      reloadVouchers();
      setDetailVoucher(prev => (prev && prev.id === v.id ? { ...prev, expires_at: data.expires_at ?? prev.expires_at } : prev));
      return true;
    } catch (err: any) {
      showToast({ title: 'Failed', message: err.message || 'Could not extend voucher', type: 'error' });
      return false;
    } finally {
      setVoucherActionBusy(null);
    }
  };

  // ── Ruijie Cloud recovery — POST /vouchers/:id/reset-ruijie ──
  // Clears the cloud usage/expiry counters without touching local history or
  // booking a sale. Use this when the gateway still says an expired PIN is
  // expired after the local record has been renewed/extended.
  const handleResetRuijie = (v: Voucher) => {
    setActionError('');
    setActionModal({ kind: 'reset', voucher: v });
  };

  const doResetRuijie = async (v: Voucher): Promise<boolean> => {
    setVoucherActionBusy(v.id);
    try {
      const data = await api.post<any>(`/vouchers/${v.id}/reset-ruijie`);
      showToast({
        title: 'Ruijie Cloud reset',
        message: data?.message || `Voucher ${lc(v.code)} reset in Ruijie Cloud`,
        type: 'success',
      });
      reloadVouchers();
      void fetchActivity(v.id);
      return true;
    } catch (err: any) {
      showToast({ title: 'Ruijie reset failed', message: err.message || 'Could not reset the Ruijie voucher.', type: 'error' });
      return false;
    } finally {
      setVoucherActionBusy(null);
    }
  };

  // ── Archive (soft-delete) — DELETE /vouchers/:id (management only) ──
  // Reset the /data PWA viewer-device link - POST /vouchers/:id/viewer-claim/reset
  // Recovery path when the customer changed phones or cleared browser data.
  // The next device to open /data with this PIN becomes the linked viewer.
  const handleResetViewerLink = (v: Voucher) => {
    setActionError('');
    setActionModal({ kind: 'viewer-reset', voucher: v });
  };

  const doResetViewerLink = async (v: Voucher): Promise<boolean> => {
    setVoucherActionBusy(v.id);
    try {
      const data = await api.post<any>(`/vouchers/${v.id}/viewer-claim/reset`);
      showToast({
        title: 'Portal device link reset',
        message: data?.message || `Viewer device link reset for voucher ${lc(v.code)}.`,
        type: 'success',
      });
      setActivity((prev: any) => (prev && prev.voucher?.id === v.id
        ? { ...prev, viewer_claim: { claimed: false, createdAt: null, lastSeenAt: null } }
        : prev));
      void fetchActivity(v.id);
      return true;
    } catch (err: any) {
      showToast({ title: 'Could not reset device link', message: err.message || 'Please try again.', type: 'error' });
      return false;
    } finally {
      setVoucherActionBusy(null);
    }
  };

  const handleArchive = (v: Voucher) => {
    setActionError('');
    setActionModal({ kind: 'archive', voucher: v });
  };

  const doArchive = async (v: Voucher): Promise<boolean> => {
    setVoucherActionBusy(v.id);
    try {
      await api.del(`/vouchers/${v.id}`);
      showToast({ title: 'Voucher Archived', message: `"${lc(v.code)}" archived`, type: 'success' });
      reloadVouchers();
      setDetailVoucher(null);
      return true;
    } catch (err: any) {
      showToast({ title: 'Failed', message: err.message || 'Could not archive voucher', type: 'error' });
      return false;
    } finally {
      setVoucherActionBusy(null);
    }
  };

  // ── Void / unvoid — POST /vouchers/:id/void|unvoid (management only) ──
  const confirmVoid = async () => {
    if (!voidTarget || voidBusy) return;
    const reason = voidReason.trim();
    if (reason.length < 3) {
      showToast({ title: 'Reason required', message: 'Enter a void reason (at least 3 characters).', type: 'error' });
      return;
    }
    setVoidBusy(true);
    try {
      const data = await api.post<any>(`/vouchers/${voidTarget.id}/void`, { reason });
      const remote = data?.ruijie_sync;
      showToast({
        title: 'Voucher Voided',
        message: `"${lc(data.code)}" nullified · $${Number(data.reversed_total || 0).toFixed(2)} reversed` +
          (remote?.disabled ? ' · Ruijie disabled' : remote?.skipped ? ` · local only (${remote.reason || 'Ruijie copy not found'})` : ''),
        type: 'warning',
      });
      setDetailVoucher(prev => (prev && prev.id === data.id
        ? { ...prev, voided_at: data.voided_at, void_reason: data.void_reason, is_disabled: true, status: 'Voided' }
        : prev));
      setVoidTarget(null);
      setVoidReason('');
      reloadVouchers();
    } catch (err: any) {
      showToast({ title: 'Could not void voucher', message: err.message || 'Please try again.', type: 'error' });
    } finally {
      setVoidBusy(false);
    }
  };

  const confirmUnvoid = async () => {
    if (!voidTarget || voidBusy) return;
    setVoidBusy(true);
    try {
      const reason = voidReason.trim();
      const data = await api.post<any>(`/vouchers/${voidTarget.id}/unvoid`, reason ? { reason } : {});
      showToast({
        title: 'Voucher Restored',
        message: `"${lc(data.code)}" restored · $${Number(data.restored_total || 0).toFixed(2)} put back`,
        type: 'success',
      });
      setDetailVoucher(prev => (prev && prev.id === data.id
        ? { ...prev, voided_at: null, void_reason: null, is_disabled: false, status: undefined }
        : prev));
      setVoidTarget(null);
      setVoidReason('');
      reloadVouchers();
    } catch (err: any) {
      showToast({ title: 'Could not restore voucher', message: err.message || 'Please try again.', type: 'error' });
    } finally {
      setVoidBusy(false);
    }
  };

  // ── Restore archived (soft-deleted) voucher — POST /vouchers/:id/restore ──
  const handleRestore = (v: Voucher) => {
    setActionError('');
    setActionModal({ kind: 'restore', voucher: v });
  };

  const doRestore = async (v: Voucher): Promise<boolean> => {
    setVoucherActionBusy(v.id);
    try {
      const data = await api.post<any>(`/vouchers/${v.id}/restore`, {});
      showToast({ title: 'Voucher Restored', message: `"${lc(v.code)}" restored from archive`, type: 'success' });
      setDetailVoucher(prev => (prev && prev.id === v.id ? { ...prev, deleted_at: null, is_disabled: data.is_disabled } : prev));
      reloadVouchers();
      return true;
    } catch (err: any) {
      showToast({ title: 'Failed', message: err.message || 'Could not restore voucher', type: 'error' });
      return false;
    } finally {
      setVoucherActionBusy(null);
    }
  };

  const closeActionModal = () => {
    if (voucherActionBusy) return;
    setActionModal(null);
    setActionError('');
  };

  const confirmAction = async () => {
    if (!actionModal || voucherActionBusy) return;
    const { kind, voucher } = actionModal;
    let ok = false;
    if (kind === 'disable') ok = await doToggleDisable(voucher);
    else if (kind === 'reset') ok = await doResetRuijie(voucher);
    else if (kind === 'viewer-reset') ok = await doResetViewerLink(voucher);
    else if (kind === 'archive') ok = await doArchive(voucher);
    else if (kind === 'restore') ok = await doRestore(voucher);
    else if (kind === 'extend') {
      const minutes = parseInt(actionModal.minutes ?? '', 10);
      if (!Number.isFinite(minutes) || minutes <= 0 || minutes > 525600) {
        setActionError('Enter minutes between 1 and 525600 (1 year).');
        return;
      }
      ok = await doExtend(voucher, minutes);
    }
    if (ok) {
      setActionModal(null);
      setActionError('');
    }
  };

  // ── Bulk actions over marked rows (same per-voucher endpoints, sequential) ──
  const confirmBulkAction = async () => {
    if (!bulkAction || bulkBusy) return;
    const kind = bulkAction.kind;
    const targets = selectedVouchers.filter(v => (kind === 'void' ? !v.voided_at : !v.deleted_at));
    const skipped = selectedVouchers.length - targets.length;
    if (kind === 'void' && bulkReason.trim().length < 3) {
      showToast({ title: 'Reason required', message: 'Enter a void reason (at least 3 characters).', type: 'error' });
      return;
    }
    if (targets.length === 0) {
      setBulkAction(null);
      showToast({
        title: 'Nothing to do',
        message: skipped > 0 ? `${skipped} selected voucher(s) already ${kind === 'void' ? 'voided' : 'archived'}.` : 'Select at least one voucher.',
        type: 'warning',
      });
      return;
    }
    setBulkBusy(true);
    setBulkProgress(0);
    let done = 0;
    const failed: string[] = [];
    for (let i = 0; i < targets.length; i++) {
      setBulkProgress(i + 1);
      const t = targets[i];
      try {
        if (kind === 'void') await api.post(`/vouchers/${t.id}/void`, { reason: bulkReason.trim() });
        else await api.del(`/vouchers/${t.id}`);
        done++;
      } catch {
        failed.push(lc(t.code));
      }
    }
    setBulkBusy(false);
    setBulkAction(null);
    setBulkReason('');
    setSelectedIds(new Set());
    reloadVouchers();
    showToast({
      title: `Bulk ${kind} complete`,
      message: `${done} of ${targets.length} voucher(s) ${kind === 'void' ? 'voided' : kind === 'archive' ? 'archived' : 'deleted'}` +
        (skipped ? ` · ${skipped} skipped (already ${kind === 'void' ? 'voided' : 'archived'})` : '') +
        (failed.length ? ` · failed: ${failed.slice(0, 3).join(', ')}${failed.length > 3 ? ` +${failed.length - 3} more` : ''}` : ''),
      type: failed.length ? 'error' : 'success',
    });
  };

  const handleApprovalRequest = async () => {
    if (!selectedPkg) return;
    try {
      const data = await api.post<any>('/vouchers/request-approval', {
        requestType: 'single',
        packageTier: selectedPkg.tier_name,
        priceAmount: vPrice ? parseFloat(vPrice) : undefined,
        code: vCode,
        maxUses: vUses,
        paymentMethod: vPayMethod,
        paymentReference: IS_MOBILE_MONEY(vPayMethod) ? vPayRef.trim() : undefined,
      });
      setVStatus({ type: 'success', msg: '✓ ' + data.message });
      api.get<ApprovalRequest[]>('/vouchers/my-approvals').then(setMyApprovals).catch(() => {});
    } catch (err: any) {
      setVStatus({ type: 'error', msg: err.message || 'Failed to submit request' });
    }
  };

  const handleBulk = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!bulkTier) { setBulkStatus({ type: 'error', msg: 'Select a package tier' }); return; }
    if (bulkCount < 2 || bulkCount > 100) { setBulkStatus({ type: 'error', msg: 'Count must be 2-100' }); return; }
    if (needsClockIn && !isClockedIn) { setBulkStatus({ type: 'error', msg: 'You must clock in before selling vouchers.' }); return; }

    // High-stakes gate (unit price: custom price, else package price).
    // Mobile-money rails always capture holder/payer details first.
    const bulkPkg = packages.find(p => p.tier_name === bulkTier);
    const unitPrice = bulkPrice ? parseFloat(bulkPrice) : parseFloat(bulkPkg?.price_amount || '0');
    if (isRailMethod(bulkPayMethod) || unitPrice >= HOLDER_THRESHOLD) {
      setHolderError('');
      setHolderModal('bulk');
      return;
    }
    await submitBulk('', '');
  };

  const finishBulkCreate = (data: any) => {
    const wasPending = bulkPendingPayment;
    const msg = wasPending
      ? `${data.message || 'Bulk vouchers created'} · Recorded as PENDING PAYMENT — not counted as collected revenue until marked paid.`
      : data.message;
    setBulkStatus({ type: 'success', msg });
    setBulkResults(data.vouchers);
    setBulkPendingPayment(false);
    setBulkPendingNote('');
    setBulkPayRef('');
    if (wasPending) setPendingRefreshTick(t => t + 1);
    api.get<{ vouchers: Voucher[] }>('/vouchers').then(d => setVouchers(d.vouchers)).catch(() => {});
    showToast({ title: wasPending ? 'Pending Payments Recorded' : 'Bulk Vouchers', message: msg, type: 'success' });
    playVoucherSound();
  };

  const submitBulk = async (hName: string, hPhone: string): Promise<boolean> => {
    setBulkCreating(true);
    setBulkStatus(null);
    try {
      const data = await api.post<any>('/vouchers/bulk', {
        count: bulkCount,
        packageTier: bulkTier,
        priceAmount: bulkPrice ? parseFloat(bulkPrice) : undefined,
        paymentMethod: bulkPayMethod,
        pendingPayment: bulkPendingPayment,
        paymentNote: bulkPendingPayment ? (bulkPendingNote.trim() || undefined) : undefined,
        paymentReference: IS_MOBILE_MONEY(bulkPayMethod) ? bulkPayRef.trim() : undefined,
        holderName: hName.trim() || undefined,
        holderPhone: hPhone.trim() || undefined,
      });
      if (data.payment_pending) {
        setPendingPayError('');
        setPendingPay({
          kind: 'bulk',
          intentId: data.intentId,
          statusToken: data.statusToken,
          redirectUrl: data.redirectUrl,
          referenceNumber: data.referenceNumber,
          railLabel: data.payment_method || bulkPayMethod,
          bulkData: data,
        });
        return true;
      }
      finishBulkCreate(data);
      return true;
    } catch (err: any) {
      if (err.requiresApproval) {
        setBulkStatus({ type: 'approval', msg: err.message || 'Approval required' });
      } else {
        setBulkStatus({ type: 'error', msg: err.message || 'Failed to generate bulk' });
      }
      return false;
    } finally {
      setBulkCreating(false);
    }
  };

  const handleBulkApprovalRequest = async () => {
    try {
      const data = await api.post<any>('/vouchers/request-approval', {
        requestType: 'bulk',
        packageTier: bulkTier,
        priceAmount: bulkPrice ? parseFloat(bulkPrice) : undefined,
        count: bulkCount,
        paymentMethod: bulkPayMethod,
        paymentReference: IS_MOBILE_MONEY(bulkPayMethod) ? bulkPayRef.trim() : undefined,
      });
      setBulkStatus({ type: 'success', msg: '✓ ' + data.message });
      api.get<ApprovalRequest[]>('/vouchers/my-approvals').then(setMyApprovals).catch(() => {});
    } catch (err: any) {
      setBulkStatus({ type: 'error', msg: err.message || 'Failed' });
    }
  };

  const handleApprove = async (id: string) => {
    try {
      const data = await api.post<any>(`/vouchers/approvals/${id}/approve`);
      setPendingApprovals(prev => prev.filter(a => a.id !== id));
      setVStatus({ type: 'success', msg: data.message || 'Approved' });
      api.get<{ vouchers: Voucher[] }>('/vouchers').then(data => setVouchers(data.vouchers)).catch(() => {});
      showToast({ title: 'Approved', message: data.message || 'Voucher request approved', type: 'success' });
      playAlertSound();
    } catch (err: any) {
      setVStatus({ type: 'error', msg: err.message || 'Failed to approve' });
    }
  };

  const handleReject = async (id: string) => {
    try {
      const data = await api.post<any>(`/vouchers/approvals/${id}/reject`);
      setPendingApprovals(prev => prev.filter(a => a.id !== id));
      setVStatus({ type: 'success', msg: data.message || 'Rejected' });
      showToast({ title: 'Rejected', message: data.message || 'Voucher request rejected', type: 'warning' });
      playAlertSound();
    } catch (err: any) {
      setVStatus({ type: 'error', msg: err.message || 'Failed to reject' });
    }
  };

  // Releases every active device binding. The endpoint deactivates rather than
  // deletes, so the redemption history survives and re-binding the same MAC later
  // stays idempotent. It is gated on COMPANY_ADMIN server-side -- a 403 lands in
  // the catch below rather than failing silently.
  const handleReleaseMac = async (voucher: Voucher) => {
    if (releasingMac) return;
    setReleasingMac(true);
    try {
      const data = await api.post<any>(`/vouchers/${voucher.id}/reset-mac`);
      const released = Number(data?.released ?? 0);
      showToast({
        title: 'MAC bindings released',
        message: data?.message || `Released ${released} device slot(s) on ${lc(voucher.code)}`,
        type: 'success',
      });
      setDetailVoucher(prev => (prev ? { ...prev, bound_macs: [], device_count: 0, devices: [] } : prev));
      reloadVouchers();
      void fetchActivity(voucher.id);
    } catch (err: any) {
      showToast({ title: 'Could not release bindings', message: err.message || 'Please try again.', type: 'error' });
    } finally {
      setReleasingMac(false);
    }
  };

  const refreshVouchers = () => {
    api.get<{ vouchers: Voucher[] }>('/vouchers').then(d => setVouchers(d.vouchers)).catch(() => {});
  };

  const syncVoucherStatuses = async () => {
    setSyncingStatuses(true);
    try {
      const result = await api.post<any>('/vouchers/sync-status');
      if (result?.errors?.length) throw new Error(result.errors[0]);
      const all: Voucher[] = [];
      const suffix = listStatus === 'all' ? '' : `&status=${encodeURIComponent(listStatus)}`;
      for (let page = 1; page <= 20; page++) {
        const data = await api.get<{ vouchers: Voucher[] }>(`/vouchers?pageSize=200&page=${page}${suffix}`);
        const rows = data?.vouchers ?? [];
        all.push(...rows);
        if (rows.length < 200) break;
      }
      setVouchers(all);
      setLastSyncedAt(new Date());
      showToast({
        title: 'Voucher statuses synced',
        message: result?.skipped
          ? 'Ruijie sync is not configured or is already running.'
          : `${result?.updated ?? 0} of ${result?.matched ?? 0} matched vouchers refreshed.`,
        type: 'success',
      });
    } catch (err: any) {
      showToast({
        title: 'Status sync failed',
        message: err?.message || 'Please try again.',
        type: 'error',
      });
    } finally {
      setSyncingStatuses(false);
    }
  };

  // Seeds the renew modal. Duration comes from the voucher's own package so a
  // renewal buys exactly what the client bought the first time; price is
  // pre-filled but editable, since a renewal is a real cash transaction.
  const openRenew = (v: Voucher) => {
    setRenewTarget(v);
    setRenewDuration(v.duration_min || 60);
    setRenewPrice(v.price_amount ? parseFloat(v.price_amount).toFixed(2) : '');
    setRenewPayMethod('Cash');
    setRenewPayPhone(v.holder_phone || '');
    setRenewPayRef('');
    setRenewResetQuota(true);
    setRenewPackageTier('');
    setRenewError('');
  };

  // Selecting a package pulls its validity, price, data quota and speed onto
  // the form in one go, so swapping tiers is a single choice rather than four
  // separate edits. Duration and amount stay editable afterwards.
  const applyRenewPackage = (tier: string) => {
    setRenewPackageTier(tier);
    if (!tier) return;
    const pkg = packages.find(p => p.tier_name === tier);
    if (!pkg) return;
    if (pkg.duration_min) setRenewDuration(pkg.duration_min);
    if (pkg.price_amount) setRenewPrice(parseFloat(String(pkg.price_amount)).toFixed(2));
  };
  const renewSelectedPkg = renewPackageTier
    ? packages.find(p => p.tier_name === renewPackageTier) ?? null
    : null;

  const submitRenew = async () => {
    if (!renewTarget || renewSaving || renewInFlight.current) return;
    const price = parseFloat(renewPrice);
    if (!Number.isFinite(price) || price <= 0) {
      setRenewError('Enter the amount the client paid for this renewal.');
      return;
    }
    if (!Number.isFinite(renewDuration) || renewDuration <= 0) {
      setRenewError('Enter a validity period greater than zero minutes.');
      return;
    }
    if (renewDuration > 525600) {
      setRenewError('A single renewal cannot exceed 525600 minutes (1 year).');
      return;
    }
    if (isRailMethod(renewPayMethod) && !/^\+?\d{9,15}$/.test(renewPayPhone.replace(/[\s-]/g, ''))) {
      setRenewError('Enter a valid payer phone number — the payment prompt pops on this number.');
      return;
    }
    renewInFlight.current = true;
    setRenewSaving(true);
    setRenewError('');
    try {
      const data = await api.post<any>(`/vouchers/${renewTarget.id}/renew`, {
        durationMin: renewDuration,
        priceAmount: price,
        paymentMethod: renewPayMethod,
        paymentReference: isRailMethod(renewPayMethod) ? undefined : (renewPayRef.trim() || undefined),
        holderPhone: isRailMethod(renewPayMethod) ? renewPayPhone.trim() : undefined,
        resetDataQuota: renewResetQuota,
        packageTier: renewPackageTier || undefined,
      });
      if (data.payment_pending) {
        setPendingPayError('');
        setPendingPay({
          kind: 'renew',
          intentId: data.intentId,
          statusToken: data.statusToken,
          redirectUrl: data.redirectUrl,
          referenceNumber: data.referenceNumber,
          railLabel: data.payment_method || renewPayMethod,
          renewTargetId: renewTarget.id,
        });
        return;
      }
      showToast({
        title: 'Voucher renewed',
        message: data?.message || `${lc(renewTarget.code)} resold for $${price.toFixed(2)} - sale recorded`,
        type: 'success',
      });
      setRenewTarget(null);
      const id = renewTarget.id;
      // The API returns the updated voucher row at `data.voucher` (plus sale/meta
      // fields at top level). Merge the actual voucher row so package/price/
      // duration/data/expiry changes from an upgrade are reflected everywhere
      // (detail, share PNG/text, lists) immediately.
      const updated = { ...(data?.voucher ?? data), id, sale: undefined };
      setVouchers(prev => prev.map(x => (x.id === id ? { ...x, ...updated } : x)));
      setDetailVoucher(prev => (prev && prev.id === id ? { ...prev, ...updated } : prev));
      refreshVouchers();
    } catch (err: any) {
      setRenewError(err.message || 'Could not renew this voucher.');
    } finally {
      renewInFlight.current = false;
      setRenewSaving(false);
    }
  };

  // ── Mobile-money pending payment: poll the intent until it settles ──
  const finishPendingPayment = () => {
    if (!pendingPay) return;
    const pp = pendingPay;
    setPendingPay(null);
    setPendingPayError('');
    if (pp.kind === 'single' && pp.voucherData) {
      finishSingleCreate({ ...pp.voucherData, is_disabled: false });
    } else if (pp.kind === 'bulk' && pp.bulkData) {
      finishBulkCreate({ ...pp.bulkData, message: `${pp.bulkData.count} voucher(s) paid and enabled` });
    } else if (pp.kind === 'renew') {
      showToast({ title: 'Payment confirmed', message: 'Renewal applied — the voucher is live again.', type: 'success' });
      setRenewTarget(null);
      reloadVouchers();
      if (pp.renewTargetId) {
        api.get<{ vouchers: Voucher[] }>('/vouchers').then(d => {
          const fresh = d.vouchers.find(x => x.id === pp.renewTargetId);
          if (fresh) setDetailVoucher(prev => (prev && prev.id === pp.renewTargetId ? fresh : prev));
        }).catch(() => {});
      }
    }
  };

  const cancelPendingPay = async () => {
    if (!pendingPay || pendingPayBusy) return;
    setPendingPayBusy(true);
    try {
      await paymentsApi.post('/pesepay/cancel', { intentId: pendingPay.intentId, token: pendingPay.statusToken });
    } catch { /* best effort — intent reconciliation will expire it */ }
    setPendingPayBusy(false);
    setPendingPay(null);
    setPendingPayError('');
    showToast({
      title: 'Payment cancelled',
      message: 'The voucher stays disabled until it is paid — delete the unpaid voucher or retry with a fresh sale.',
      type: 'warning',
    });
    reloadVouchers();
  };

  useEffect(() => {
    if (!pendingPay?.intentId || !pendingPay?.statusToken) return;
    let cancelled = false;
    const started = Date.now();
    const poll = async () => {
      if (cancelled) return;
      if (Date.now() - started > 300_000) {
        setPendingPayError('Still waiting for confirmation. If the client was charged, check the voucher list before retrying.');
        return;
      }
      try {
        const st = await paymentsApi.get<{ status: string }>(
          `/pesepay/status/${encodeURIComponent(pendingPay.intentId)}?token=${encodeURIComponent(pendingPay.statusToken)}`
        );
        if (cancelled) return;
        if (st.status === 'SUCCESS') {
          finishPendingPayment();
        } else if (st.status === 'FAILED') {
          showToast({
            title: 'Payment not completed',
            message: 'No payment was confirmed. The voucher stays disabled — fix the phone/payment and try again, or delete the unpaid voucher.',
            type: 'error',
          });
          setPendingPay(null);
          setPendingPayError('');
          reloadVouchers();
        }
      } catch { /* transient — keep polling */ }
    };
    const t = window.setInterval(() => { void poll(); }, 4000);
    void poll();
    return () => { cancelled = true; window.clearInterval(t); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pendingPay?.intentId]);

  // ── Search + paste-to-find ────────────────────────────────────────────────
  // Operators usually paste a PIN straight from WhatsApp. Normalise edge
  // whitespace and casing on paste/type, and fall back to a focused input when
  // the browser refuses programmatic clipboard reads (insecure origin, Safari,
  // or a denied permission prompt).
  const handleVoucherSearchPaste = (event: React.ClipboardEvent<HTMLInputElement>) => {
    const text = event.clipboardData?.getData('text') ?? '';
    if (!text) return;
    event.preventDefault();
    setVoucherSearch(text.trim().toUpperCase());
  };

  const pasteVoucherSearch = async () => {
    try {
      if (!navigator.clipboard?.readText) throw new Error('clipboard_unavailable');
      const text = await navigator.clipboard.readText();
      const clean = text.trim().toUpperCase();
      if (!clean) {
        showToast({ title: 'Clipboard empty', message: 'Copy a voucher code first, then press Paste.', type: 'info' });
        return;
      }
      setVoucherSearch(clean);
    } catch {
      voucherSearchRef.current?.focus();
      showToast({
        title: 'Paste with the keyboard',
        message: 'Clipboard access was blocked. Press Ctrl+V (⌘V on Mac) in the search field.',
        type: 'info',
      });
    }
  };

  const clearVoucherSearch = () => {
    setVoucherSearch('');
    voucherSearchRef.current?.focus();
  };

  const confirmDelete = async () => {
    if (!deleteTarget || deleteBusy) return;
    setDeleteBusy(true);
    try {
      const data = await api.del<any>(`/vouchers/${deleteTarget.id}`);
      showToast({ title: 'Voucher deleted', message: data?.message || `${lc(deleteTarget.code)} removed`, type: 'warning' });
      const id = deleteTarget.id;
      setDeleteTarget(null);
      setDetailVoucher(prev => (prev && prev.id === id ? null : prev));
      setVouchers(prev => prev.filter(x => x.id !== id));
    } catch (err: any) {
      showToast({ title: 'Could not delete voucher', message: err.message || 'Please try again.', type: 'error' });
    } finally {
      setDeleteBusy(false);
    }
  };

  const downloadVoucherJPEG = () => {
    if (!voucherCardData) return;
    renderVoucherJPEG(voucherCardData, voucherCardData.sold_by_name || user?.fullName || 'Prechard Muvirimi');
  };

  const renderVoucherJPEG = async (data: any, issuedByName: string) => {
    const c = document.createElement('canvas');
    c.width = 800; c.height = 450;
    await drawVoucherCanvas(c, data, issuedByName);
    const blob = await new Promise<Blob | null>(resolve => c.toBlob(resolve, 'image/jpeg', 0.95));
    if (!blob) return;
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.download = 'voucher-' + lc(data.code) + '.jpeg';
    link.href = url;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 3000);
    setVStatus({ type: 'success', msg: `Downloaded ${lc(data.code) || 'voucher'}.jpeg` });
    setTimeout(() => setVStatus(null), 2000);
  };

  // High-quality JPEG export of a single voucher's canvas card. The PIN is
  // lowercased inside drawVoucherCanvas, so the filename uses the lowercased
  // code to keep them strict and consistent.
  const generateVoucherJpegBlob = async (voucher: Voucher): Promise<{ url: string; blob: Blob; fileName: string }> => {
    const c = document.createElement('canvas');
    c.width = 800; c.height = 450;
    await drawVoucherCanvas(c, voucher, user?.fullName || 'Preyone UltraNet');
    const blob = await new Promise<Blob | null>(resolve => c.toBlob(resolve, 'image/jpeg', 0.95));
    if (!blob) throw new Error('Could not render voucher image');
    return { url: URL.createObjectURL(blob), blob, fileName: 'voucher-' + (voucher.code || 'preyone').toLowerCase() + '.jpeg' };
  };

  const handleDownloadJpeg = async (voucher: Voucher) => {
    try {
      const { url, fileName } = await generateVoucherJpegBlob(voucher);
      const link = document.createElement('a');
      link.href = url;
      link.download = fileName;
      document.body.appendChild(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 3000);
    } catch (err: any) {
      showToast({ title: 'Download failed', message: err?.message || 'Could not create the voucher JPEG.', type: 'error' });
    }
  };

  const printVoucherPdf = async (voucher: Voucher) => {
    const c = document.createElement('canvas');
    c.width = 800; c.height = 450;
    await drawVoucherCanvas(c, voucher, user?.fullName || 'Preyone UltraNet');
    const doc = new jsPDF('portrait', 'mm', 'a4');
    const imgData = c.toDataURL('image/jpeg', 0.95);
    const pw = 210, ph = 297, m = 10;
    const iw = pw - m * 2, ih = iw * 450 / 800;
    doc.addImage(imgData, 'JPEG', (pw - iw) / 2, (ph - ih) / 2, iw, ih);
    const url = URL.createObjectURL(doc.output('blob'));
    const w = window.open('', '_blank', 'width=900,height=600');
    if (!w) {
      URL.revokeObjectURL(url);
      showToast({ title: 'Pop-up blocked', message: 'Allow pop-ups, then try printing again.', type: 'error' });
      return;
    }
    w.document.write(
      '<!doctype html><html><head><title>Preyone Voucher</title>' +
      '<style>html,body{margin:0;padding:0;height:100%;}embed{display:block;width:100%;height:100%;border:0;}</style>' +
      '</head><body><embed src="' + url + '" type="application/pdf" />' +
      '<script>window.addEventListener("load",function(){setTimeout(function(){window.focus();window.print();},500);});</scr' + 'ipt>' +
      '</body></html>'
    );
    w.document.close();
  };

  const printVoucherPDF = async () => {
    if (!voucherCardData) return;
    const c = document.createElement('canvas');
    c.width = 800; c.height = 450;
    await drawVoucherCanvas(c, voucherCardData, user?.fullName || 'Preyone UltraNet');
    const doc = new jsPDF('portrait', 'mm', 'a4');
    const imgData = c.toDataURL('image/jpeg', 0.95);
    const pw = 210, ph = 297, m = 10;
    const iw = pw - m * 2, ih = iw * 450 / 800;
    doc.addImage(imgData, 'JPEG', (pw - iw) / 2, (ph - ih) / 2, iw, ih);
    doc.save('preyone-voucher-' + (voucherCardData.code || '').toLowerCase() + '.pdf');
  };

  const printBulkPDFs = async () => {
    if (!bulkResults || bulkResults.length === 0) return;
    const doc = new jsPDF('portrait', 'mm', 'a4');
    const pw = 210, ph = 297, m = 8, cols = 3, rows = 2, perPage = cols * rows;
    const cw = (pw - m * 2) / cols, ch = (ph - m * 2) / rows;
    for (let i = 0; i < bulkResults.length; i++) {
      if (i > 0 && i % perPage === 0) doc.addPage();
      const c = document.createElement('canvas');
      c.width = 800; c.height = 450;
      await drawVoucherCanvas(c, bulkResults[i], user?.fullName || 'Preyone UltraNet');
      const imgData = c.toDataURL('image/jpeg', 0.95);
      const col = i % cols, row = Math.floor(i / cols) % rows;
      const pad = 3;
      let iw = cw - pad * 2, ih = iw * 450 / 800;
      if (ih > ch - pad * 2) { ih = ch - pad * 2; iw = ih * 800 / 450; }
      const x = m + col * cw + (cw - iw) / 2;
      const y = m + row * ch + (ch - ih) / 2;
      doc.setDrawColor(210, 210, 210);
      doc.setLineWidth(0.2);
      doc.rect(m + col * cw + 1, m + row * ch + 1, cw - 2, ch - 2, 'S');
      doc.addImage(imgData, 'JPEG', x, y, iw, ih);
    }
    doc.save('preyone-bulk-vouchers.pdf');
  };

  const copyCode = (code: string) => {
    navigator.clipboard.writeText(code);
    markPinCopied(code.toLowerCase());
    setVStatus({ type: 'success', msg: 'Code copied' });
    setTimeout(() => setVStatus(null), 2000);
  };

  /**
   * "Copy All" copies the voucher PIN and nothing else. Staff paste it straight
   * into WhatsApp/usernames, and the old behaviour (full multi-line voucher
   * blurb) put the package, price and URL on the clipboard instead of the code.
   */
  const copyVoucherPin = (code?: string | null) => {
    const pin = lc(code ?? '');
    if (!pin) {
      setVStatus({ type: 'error', msg: 'No voucher PIN to copy' });
      setTimeout(() => setVStatus(null), 2500);
      return;
    }
    navigator.clipboard.writeText(pin);
    markPinCopied(pin);
    setVStatus({ type: 'success', msg: `PIN ${pin} copied` });
    setTimeout(() => setVStatus(null), 2000);
  };

  const buildVoucherWaText = (v: Voucher) => [
    '*Preyone Voucher*',
    '',
    `Code: ${lc(v.code)}`,
    `Package: ${v.package_tier || 'Standard'}`,
    `Price: ${v.price_amount ? '$' + parseFloat(v.price_amount).toFixed(2) : '—'}`,
    `Duration: ${fmtDur(v.duration_min)}`,
    `Speed: ${v.bandwidth_mbps_up}/${v.bandwidth_mbps_down} Mbps`,
    `Data: ${v.is_uncapped ? 'Unlimited' : (v.data_limit_gb ?? 'Unlimited') + ' GB'}`,
    `Valid until: ${formatVoucherExpiry(v)}`,
    'Connect: https://wifi.preyone.com',
    `Check usage: ${voucherUsageUrl(v.code)}`,
    '',
    '_Thank you for choosing Preyone_',
  ].join('\n');

  const shareWhatsApp = async (target?: Voucher) => {
    const data: any = target || voucherCardData;
    if (!data || sharingWa) return;
    const code = lc(data.code);
    if (!code) return;
    setSharingWa(true);
    setVStatus({ type: 'success', msg: 'Preparing the voucher image…' });
    try {
      // Renders the same canvas card as Download/Print and hands WhatsApp a real
      // JPEG File via the native share sheet; desktop falls back to download +
      // clipboard + WhatsApp Web (see utils/voucherShare.ts).
      const result = await shareVoucherJpeg({
        data: {
          code: data.code,
          package_tier: data.package_tier,
          price_amount: data.price_amount,
          duration_min: data.duration_min,
          is_uncapped: data.is_uncapped,
          data_limit_gb: data.data_limit_gb,
          bandwidth_mbps_up: data.bandwidth_mbps_up,
          bandwidth_mbps_down: data.bandwidth_mbps_down,
          holder_name: data.holder_name || [data.first_name, data.last_name].filter(Boolean).join(' ') || data.alias || data.redemption_name || null,
          // Security stamps must ride along or the shared card renders with
          // no verification QR (Download/Print pass the full row and do).
          serial_no: data.serial_no ?? null,
          verify_url: data.verify_url ?? null,
          expires_at: data.expires_at,
          activated_at: data.activated_at,
          created_at: data.created_at,
        },
        code,
        issuedByName: user?.fullName || 'Preyone UltraNet',
        text: buildVoucherWaText(data),
      });
      setVStatus({ type: result.method === 'failed' ? 'error' : 'success', msg: result.message });
    } catch {
      setVStatus({ type: 'error', msg: 'Could not prepare the voucher image.' });
    } finally {
      setSharingWa(false);
      setTimeout(() => setVStatus(null), 6000);
    }
  };

  const copyAllVoucher = () => {
    if (!voucherCardData) return;
    copyVoucherPin(voucherCardData.code);
  };

  function buildBarcodeHtml() {
    var bars = '';
    var seq = [3, 6, 2, 7, 4];
    for (var bi = 0; bi < 32; bi++) {
      var bw = seq[bi % 5];
      bars += '<span style="width:' + (bw * 2) + 'px"></span>';
    }
    return bars;
  }

  const voucherSerialNum = voucherCardData ? voucherSerial(voucherCardData.code, voucherCardData.serial_no, voucherCardData.created_at) : '';

  const isRestrictedTier = selectedPkg && APPROVAL_TIERS.includes(selectedPkg.tier_name);
  const createDisabled = creating || (needsClockIn && !isClockedIn && !isRestrictedTier);
  const listStatuses = ['all', 'Unused', 'Active', 'Online', 'Expired', 'Disabled', 'Voided', 'Archived'];
  const searchTerm = voucherSearch.trim().toUpperCase();
  const compactSearch = searchTerm.replace(/\s+/g, '');
  const compactPhoneSearch = searchTerm.replace(/[\s-]/g, '');
  const filteredVouchers = vouchers.filter(v => {
    // Archived rows carry derived status 'Disabled' server-side; the tab's
    // effective status comes from deleted_at so the filter can ever match.
    const effectiveStatus = v.deleted_at ? 'Archived' : (v.status || 'Unknown');
    // 'Online' is a presence filter (server-side, same device_count derivation
    // as the row badges) rather than a voucher_status: match on live devices
    // so it can never be dropped by the status comparison below.
    if (listStatus === 'Online') {
      if ((v.device_count ?? 0) <= 0) return false;
    } else if (listStatus !== 'all' && effectiveStatus !== listStatus) return false;
    if (!searchTerm) return true;

    const code = String(v.code || '').toUpperCase();
    if (code.includes(searchTerm) || code.replace(/\s+/g, '').includes(compactSearch)) return true;

    const holder = [v.holder_name, v.first_name, v.last_name, v.alias, v.redemption_name]
      .filter(Boolean)
      .join(' ')
      .toUpperCase();
    if (holder.includes(searchTerm)) return true;

    const phone = [v.holder_phone, v.phone].filter(Boolean).join(' ').replace(/\s+/g, '');
    return phone.includes(compactPhoneSearch);
  });

  const selectedVouchers = filteredVouchers.filter(v => selectedIds.has(v.id));
  const allFilteredSelected = filteredVouchers.length > 0 && filteredVouchers.every(v => selectedIds.has(v.id));
  const toggleSelectOne = (id: string) => setSelectedIds(prev => {
    const next = new Set(prev);
    if (next.has(id)) next.delete(id); else next.add(id);
    return next;
  });
  const toggleSelectAll = () => {
    setSelectedIds(allFilteredSelected ? new Set() : new Set(filteredVouchers.map(v => v.id)));
  };

  return (
    <div className="vouchers-page">
      <div className="section-head">
        <div>
          <h2 className="section-head-title">Create Voucher</h2>
          <p className="section-head-desc">Issue new access vouchers for clients</p>
        </div>
      </div>

      {/* Clock-in / Clock-out Banner */}
      {needsClockIn && clockStatus !== null && (
        <div className={'clock-banner ' + (isClockedIn ? 'clocked-in' : 'clocked-out')}>
          <span className="clock-status-icon">{isClockedIn ? '✓' : '✕'}</span>
          <span>
            {isClockedIn
              ? 'Clocked In' + (clockStatus?.log ? ' since ' + new Date(clockStatus.log.clock_in).toLocaleTimeString(undefined, { hourCycle: 'h23' }) : '')
              : 'You are clocked out. You must clock in before selling vouchers.'}
          </span>
          <button className="clock-toggle-btn" onClick={isClockedIn ? handleClockOut : handleClockIn}>
            {isClockedIn ? 'Clock Out' : 'Clock In'}
          </button>
        </div>
      )}

      {/* Create Voucher Form */}
      <div className="card">
        <form onSubmit={handleCreate} className="voucher-form">
          <div className="section-head" style={{ marginTop: 0, marginBottom: '0.75rem' }}>
            <h3 className="section-head-title" style={{ fontSize: '0.8rem' }}>Select Package Tier</h3>
            <p className="section-head-desc">Choose a plan to auto-generate voucher parameters</p>
          </div>

          <div className="package-grid">
            {mintPackages.map(pkg => (
              <div
                key={pkg.tier_name}
                className={'package-card' + (selectedPkg?.tier_name === pkg.tier_name ? ' package-card--selected' : '') + (isAdminOnlyPackageTier(pkg.tier_name) ? ' package-card--admin-only' : '')}
                onClick={() => selectPackage(pkg.tier_name)}
              >
                <div className="pkg-check"><svg viewBox="0 0 12 12"><path d="M2 6l3 3 5-5" stroke="#fff" strokeWidth="2" fill="none" /></svg></div>
                {isAdminOnlyPackageTier(pkg.tier_name) && <div className="pkg-admin-only">Admin only</div>}
                <div className="pkg-display">{pkg.display_name}</div>
                <div className="pkg-tier">{pkg.tier_name}</div>
                <div className="pkg-price-row">
                  <span className="pkg-price money">${parseFloat(pkg.price_amount).toFixed(2)}</span>
                  <span className="pkg-currency">{pkg.billing_period}</span>
                </div>
                <div className="pkg-badges">
                  <span className="pkg-badge"><svg viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.5"><circle cx="6" cy="6" r="5" /><path d="M6 3v3l2 2" /></svg>{fmtDur(pkg.duration_min)}</span>
                  <span className="pkg-badge"><svg viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.5"><path d="M1 4h10M1 8h10" /><rect x="1" y="2" width="10" height="8" rx="1" /></svg>{pkg.bandwidth_mbps_up}/{pkg.bandwidth_mbps_down} Mbps</span>
                  <span className="pkg-badge"><svg viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.5"><rect x="2" y="1" width="8" height="10" rx="1" /><path d="M2 5h8" /></svg>{pkg.is_uncapped ? 'Unlim' : pkg.data_limit_gb != null ? `${pkg.data_limit_gb}GB` : '—'}</span>
                </div>
              </div>
            ))}
          </div>

          <div className={'voucher-code-bar' + (selectedPkg && !createDisabled ? ' voucher-code-bar--ready' : '')}>
            <div className="vcb-selected">
              <span className="vcb-pkg-badge">{selectedPkg?.tier_name || '—'}</span>
              {selectedPkg && isAdminOnlyPackageTier(selectedPkg.tier_name) && <span className="badge badge--admin-only" style={{ marginLeft: 8 }}>Admin only</span>}
            </div>
            {/* Voucher code is minted/generated automatically; no manual code entry. */}
            <div className="vcb-meta vcb-meta--price">
              <label>Sale Price</label>
              <div className="stepper">
                <button type="button" className="stepper-btn" onClick={() => setVPrice(p => Math.max(0, parseFloat(p || '0') - 0.5).toFixed(2))} disabled={!selectedPkg || createDisabled}>&minus;</button>
                <input type="text" className="stepper-input" value={vPrice || ''} placeholder="0.00" onChange={e => { const v = e.target.value; if (v === '' || /^\d*\.?\d*$/.test(v)) setVPrice(v); }} />
                <button type="button" className="stepper-btn" onClick={() => setVPrice(p => (parseFloat(p || '0') + 0.5).toFixed(2))} disabled={!selectedPkg || createDisabled}>+</button>
              </div>
            </div>
            <div className="vcb-meta vcb-meta--uses">
              <label>Max Users</label>
              <div className="stepper">
                <button type="button" className="stepper-btn" onClick={() => setVUses(u => Math.max(1, u - 1))}
                  disabled={!!(selectedPkg && !['PreCore', 'PreBizPlus', 'PreFam', 'PreBizPro', 'PreMax', 'PreUltra', 'PreExecutive'].includes(selectedPkg.tier_name))}>&minus;</button>
                <input type="number" className="stepper-input" value={vUses} min="1" max="100"
                  onChange={e => { const n = parseInt(e.target.value); if (!isNaN(n)) setVUses(Math.max(1, Math.min(100, n))); }}
                  disabled={!!(selectedPkg && !['PreCore', 'PreBizPlus', 'PreFam', 'PreBizPro', 'PreMax', 'PreUltra', 'PreExecutive'].includes(selectedPkg.tier_name))} />
                <button type="button" className="stepper-btn" onClick={() => setVUses(u => Math.min(100, u + 1))}
                  disabled={!!(selectedPkg && !['PreCore', 'PreBizPlus', 'PreFam', 'PreBizPro', 'PreMax', 'PreUltra', 'PreExecutive'].includes(selectedPkg.tier_name))} >+</button>
              </div>
            </div>
            <div className="vcb-meta">
              <label>Payment Method</label>
              <select className="form-select" style={{ height: '2.3rem', padding: '0 0.6rem' }} value={vPayMethod} onChange={e => { const m = e.target.value; setVPayMethod(m); if (m === 'Cash') setVPayRef(''); if (isRailMethod(m)) setVPendingPayment(false); }} disabled={createDisabled || !selectedPkg}>
                {PAYMENT_METHODS.map(m => <option key={m} value={m}>{m}</option>)}
              </select>
            </div>
            {IS_MOBILE_MONEY(vPayMethod) && !isRailMethod(vPayMethod) && (
              <div className="vcb-meta" style={{ minWidth: 150 }}>
                <label>Pesepay Reference</label>
                <input type="text" className="stepper-input" value={vPayRef} placeholder="e.g. MP2609... or txn id" onChange={e => setVPayRef(e.target.value)} />
              </div>
            )}
            {vPendingPayment && !isRailMethod(vPayMethod) && (
              <div className="vcb-meta" style={{ minWidth: 190 }}>
                <label>Pending Note (optional)</label>
                <input type="text" className="stepper-input" value={vPendingNote} maxLength={240} placeholder="e.g. Will pay Friday" onChange={e => setVPendingNote(e.target.value)} />
              </div>
            )}
            {!isRailMethod(vPayMethod) && (
              <div className="vcb-meta" style={{ minWidth: 210 }}>
                <label>Collection</label>
                <button
                  type="button"
                  onClick={() => setVPendingPayment(v => !v)}
                  disabled={createDisabled || !selectedPkg}
                  aria-pressed={vPendingPayment}
                  style={{
                    height: '2.3rem',
                    padding: '0 14px',
                    borderRadius: 999,
                    border: vPendingPayment ? '1px solid rgba(245,158,11,0.65)' : '1px solid rgba(0,229,255,0.22)',
                    background: vPendingPayment ? 'linear-gradient(135deg, rgba(245,158,11,0.22), rgba(245,158,11,0.08))' : 'rgba(0,229,255,0.04)',
                    color: vPendingPayment ? '#fcd34d' : '#9bdde8',
                    fontSize: '0.76rem',
                    fontWeight: 700,
                    letterSpacing: '0.02em',
                    cursor: (createDisabled || !selectedPkg) ? 'not-allowed' : 'pointer',
                    boxShadow: vPendingPayment ? '0 0 0 1px rgba(245,158,11,0.12), 0 0 18px rgba(245,158,11,0.12)' : 'inset 0 0 0 1px rgba(0,229,255,0.04)',
                    transition: 'all 160ms ease',
                    whiteSpace: 'nowrap',
                  }}
                  title={vPendingPayment ? 'Voucher will be issued now; payment will be collected later.' : 'Mark as pending if the client will pay later.'}
                >
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                    <span style={{ width: 8, height: 8, borderRadius: 999, background: vPendingPayment ? '#f59e0b' : '#34d399', boxShadow: vPendingPayment ? '0 0 10px rgba(245,158,11,0.7)' : '0 0 10px rgba(52,211,153,0.55)' }} />
                    {vPendingPayment ? 'Pay later (pending)' : 'Payment collected'}
                  </span>
                </button>
              </div>
            )}
            <button type="submit" className="btn-primary" disabled={createDisabled}>
              {creating ? 'Creating...' : 'Create'}
            </button>
          </div>

          {vStatus && (
            <div className={'form-status form-status--' + (vStatus.type === 'approval' ? 'cyan' : vStatus.type)} style={{ marginTop: '0.75rem' }}>
              {vStatus.type === 'approval' ? (
                <>
                  <strong>{vStatus.msg}</strong>
                  <br /><br />
                  <button className="btn-primary" style={{ fontSize: '0.8rem', padding: '0.5rem 1rem' }} onClick={handleApprovalRequest}>
                    Submit for Management Approval
                  </button>
                </>
              ) : vStatus.msg}
            </div>
          )}
        </form>
      </div>

      {/* Voucher Card + Download */}
      {voucherCardData && (
        <div className="voucher-card-wrap">
          <div className="preyone-voucher">
            <div className="brand-ribbon"><div className="ribbon-text">PREYONE WI-FI</div></div>
            <div className="voucher-content">
              <div className="voucher-header">
                <div className="logo-group">
                  <h1 style={{ color: '#000' }}>PREYONE</h1>
                  <p className="subtitle" style={{ color: '#000', fontWeight: 700 }}>ULTRANET WIFI CONNECTIVITY</p>
                </div>
                <div className="badge-container"><div className="access-badge">PREMIUM ACCESS</div></div>
              </div>
              <div className="specs-grid">
                <div className="spec-block" style={{ background: '#f1f5f9' }}><span className="spec-label" style={{ color: '#64748b' }}>DATA PROFILE</span><span className="spec-value" style={{ color: '#0f172a' }}>{voucherCardData.is_uncapped ? 'Unlimited' : (voucherCardData.data_limit_gb ?? 'Unlimited') + ' GB'}</span></div>
                <div className="spec-block text-right" style={{ background: '#f1f5f9' }}><span className="spec-label" style={{ color: '#64748b' }}>BANDWIDTH PROFILE</span><span className="spec-value" style={{ color: '#0f172a' }}>{voucherCardData.bandwidth_mbps_up} Mbps</span></div>
                <div className="spec-block" style={{ background: '#f1f5f9' }}><span className="spec-label" style={{ color: '#64748b' }}>SALE PRICE</span><span className="spec-value" style={{ color: '#0f172a' }}><span className="money money--sm" style={{ color: '#059669' }}>{voucherCardData.price_amount ? '$' + parseFloat(voucherCardData.price_amount).toFixed(2) : ''}</span></span></div>
                <div className="spec-block text-right" style={{ background: '#f1f5f9' }}><span className="spec-label" style={{ color: '#64748b' }}>VALIDITY TIMELINE</span><span className="spec-value highlight-blue" style={{ color: '#0284c7' }}>{fmtDur(voucherCardData.duration_min)}</span></div>
              </div>
              <div className="token-container">
                <span className="token-title" style={{ color: '#64748b' }}>WI-FI VOUCHER PIN</span>
                <div className="token-box" style={{ background: '#f8fafc', borderColor: '#cbd5e1' }}>
                  <span className="token-string" style={{ color: '#0284c7', cursor: 'pointer' }} onClick={() => copyCode(lc(voucherCardData.code))}>
                    {lc(voucherCardData.code)}
                  </span>
                </div>
              </div>
              <div className="voucher-footer">
                <div className="meta-terms">
                  <p className="infrastructure">Starlink Business Infrastructure Optimized</p>
                  <p className="support">Support Helpdesk: +263 771 327 202</p>
                </div>
                <div className="barcode-wrapper">
                  <div className="simulated-barcode" aria-hidden="true" dangerouslySetInnerHTML={{ __html: buildBarcodeHtml() }} />
                  <span className="serial-no">{voucherSerialNum}</span>
                </div>
              </div>
        </div>
      </div>

      <div className="voucher-card-actions-bar">
            <button className="btn-action btn-action--wa" onClick={() => { void shareWhatsApp(); }} disabled={sharingWa}>
              <svg viewBox="0 0 24 24" width="14" height="14" fill="currentColor"><path d="M17.472 14.382c-.297-.149-1.758-.867-2.03-.967-.273-.099-.471-.148-.67.15-.197.297-.767.966-.94 1.164-.173.199-.347.223-.644.075-.297-.15-1.255-.463-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.298-.347.446-.52.149-.174.198-.298.298-.497.099-.198.05-.371-.025-.52-.075-.149-.669-1.612-.916-2.207-.242-.579-.487-.5-.669-.51-.173-.008-.371-.01-.57-.01-.198 0-.52.074-.792.372-.272.297-1.04 1.016-1.04 2.479 0 1.462 1.065 2.875 1.213 3.074.149.198 2.096 3.2 5.077 4.487.709.306 1.262.489 1.694.625.712.227 1.36.195 1.871.118.571-.085 1.758-.719 2.006-1.413.248-.694.248-1.289.173-1.413-.074-.124-.272-.198-.57-.347m-5.421 7.403h-.004a9.87 9.87 0 01-5.031-1.378l-.361-.214-3.741.982.998-3.648-.235-.374a9.86 9.86 0 01-1.51-5.26c.001-5.45 4.436-9.884 9.888-9.884 2.64 0 5.122 1.03 6.988 2.898a9.825 9.825 0 012.893 6.994c-.003 5.45-4.437 9.884-9.885 9.884m8.413-18.297A11.815 11.815 0 0012.05 0C5.495 0 .16 5.335.157 11.892c0 2.096.547 4.142 1.588 5.945L.057 24l6.305-1.654a11.882 11.882 0 005.683 1.448h.005c6.554 0 11.89-5.335 11.893-11.893a11.821 11.821 0 00-3.48-8.413z"/></svg>
              {sharingWa ? 'Preparing…' : 'WhatsApp'}
            </button>
            <button className="btn-action btn-action--copy" onClick={copyAllVoucher}>
              <svg viewBox="0 0 20 20" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2"><rect x="5" y="2" width="13" height="15" rx="2"/><polyline points="2 5 2 18 15 18"/></svg>
              Copy All
            </button>
            <button className="btn-action btn-action--download" onClick={downloadVoucherJPEG}>
              <svg viewBox="0 0 20 20" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2"><path d="M10 3v12M5 10l5 5 5-5" /><path d="M3 16v1a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-1" /></svg>
              Download Voucher
            </button>
            <button className="btn-action btn-action--download" onClick={printVoucherPDF}>
              <svg viewBox="0 0 20 20" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2"><path d="M4 4h12v12H4z"/><path d="M7 10h6M10 7v6"/></svg>
              Download PDF
            </button>
          </div>
        </div>
      )}

      {/* Bulk Section */}
      <div style={{ marginTop: '2rem' }}>
        <div className="section-head">
          <h2 className="section-head-title">Bulk Voucher Creation</h2>
          <p className="section-head-desc">Generate multiple vouchers at once (up to 100)</p>
        </div>
        <div className="card" style={{ padding: '1rem' }}>
          <form onSubmit={handleBulk} className="bulk-form">
            <div className="form-field">
              <label>Package Tier</label>
              <select value={bulkTier} onChange={e => { const t = e.target.value; setBulkTier(t); const pkg = packages.find(p => p.tier_name === t); if (pkg) setBulkPrice(pkg.price_amount); }} className="form-select">
                <option value="">Select package...</option>
                {mintPackages.map(p => (
                  <option key={p.tier_name} value={p.tier_name}>{p.display_name} ({p.tier_name}) - ${parseFloat(p.price_amount).toFixed(2)}{isAdminOnlyPackageTier(p.tier_name) ? ' [Admin only]' : ''}</option>
                ))}
              </select>
            </div>
            <div className="form-field" style={{ maxWidth: 200 }}>
              <label>Sale Price</label>
              <div className="stepper stepper--wide">
                <button type="button" className="stepper-btn" onClick={() => setBulkPrice(p => Math.max(0, parseFloat(p || '0') - 0.5).toFixed(2))} disabled={bulkCreating}>&minus;</button>
                <input type="text" className="stepper-input" value={bulkPrice || ''} placeholder="0.00" onChange={e => { const v = e.target.value; if (v === '' || /^\d*\.?\d*$/.test(v)) setBulkPrice(v); }} />
                <button type="button" className="stepper-btn" onClick={() => setBulkPrice(p => (parseFloat(p || '0') + 0.5).toFixed(2))} disabled={bulkCreating}>+</button>
              </div>
            </div>
            <div className="form-field" style={{ maxWidth: 130 }}>
              <label>Users</label>
              <div className="stepper">
                <button type="button" className="stepper-btn" onClick={() => setBulkCount(c => Math.max(2, c - 1))} disabled={bulkCreating}>&minus;</button>
                <input type="number" className="stepper-input" value={bulkCount} min="2" max="100"
                  onChange={e => { const n = parseInt(e.target.value); if (!isNaN(n)) setBulkCount(Math.max(2, Math.min(100, n))); }} />
                <button type="button" className="stepper-btn" onClick={() => setBulkCount(c => Math.min(100, c + 1))} disabled={bulkCreating}>+</button>
              </div>
            </div>
            <div className="form-field" style={{ maxWidth: 190 }}>
              <label>Payment Method</label>
              <select className="form-select" value={bulkPayMethod} onChange={e => { const m = e.target.value; setBulkPayMethod(m); if (m === 'Cash') setBulkPayRef(''); if (isRailMethod(m)) setBulkPendingPayment(false); }} disabled={bulkCreating}>
                {PAYMENT_METHODS.map(m => <option key={m} value={m}>{m}</option>)}
              </select>
            </div>
            {IS_MOBILE_MONEY(bulkPayMethod) && !isRailMethod(bulkPayMethod) && (
              <div className="form-field" style={{ maxWidth: 200 }}>
                <label>Pesepay Reference</label>
                <input type="text" className="stepper-input" value={bulkPayRef} placeholder="e.g. MP2609... or txn id" onChange={e => setBulkPayRef(e.target.value)} />
              </div>
            )}
            {bulkPendingPayment && !isRailMethod(bulkPayMethod) && (
              <div className="form-field" style={{ maxWidth: 220 }}>
                <label>Pending Note (optional)</label>
                <input type="text" className="stepper-input" value={bulkPendingNote} maxLength={240} placeholder="e.g. Pay on delivery" onChange={e => setBulkPendingNote(e.target.value)} />
              </div>
            )}
            {!isRailMethod(bulkPayMethod) && (
              <div className="form-field" style={{ minWidth: 210 }}>
                <label>Collection</label>
                <button
                  type="button"
                  onClick={() => setBulkPendingPayment(v => !v)}
                  disabled={bulkCreating}
                  aria-pressed={bulkPendingPayment}
                  style={{
                    height: '2.3rem',
                    padding: '0 14px',
                    borderRadius: 999,
                    border: bulkPendingPayment ? '1px solid rgba(245,158,11,0.65)' : '1px solid rgba(0,229,255,0.22)',
                    background: bulkPendingPayment ? 'linear-gradient(135deg, rgba(245,158,11,0.22), rgba(245,158,11,0.08))' : 'rgba(0,229,255,0.04)',
                    color: bulkPendingPayment ? '#fcd34d' : '#9bdde8',
                    fontSize: '0.76rem',
                    fontWeight: 700,
                    letterSpacing: '0.02em',
                    cursor: bulkCreating ? 'not-allowed' : 'pointer',
                    boxShadow: bulkPendingPayment ? '0 0 0 1px rgba(245,158,11,0.12), 0 0 18px rgba(245,158,11,0.12)' : 'inset 0 0 0 1px rgba(0,229,255,0.04)',
                    transition: 'all 160ms ease',
                    whiteSpace: 'nowrap',
                  }}
                  title={bulkPendingPayment ? 'Voucher will be issued now; payment will be collected later.' : 'Mark as pending if the client will pay later.'}
                >
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                    <span style={{ width: 8, height: 8, borderRadius: 999, background: bulkPendingPayment ? '#f59e0b' : '#34d399', boxShadow: bulkPendingPayment ? '0 0 10px rgba(245,158,11,0.7)' : '0 0 10px rgba(52,211,153,0.55)' }} />
                    {bulkPendingPayment ? 'Pay later (pending)' : 'Payment collected'}
                  </span>
                </button>
              </div>
            )}
            <button type="submit" className="btn-primary" disabled={bulkCreating || (needsClockIn && !isClockedIn && !bulkTier)} style={{ flexShrink: 0, height: '2.3rem' }}>
              {bulkCreating ? 'Generating...' : 'Generate Bulk'}
            </button>
          </form>

          {bulkStatus && (
            <div className={'form-status form-status--' + (bulkStatus.type === 'approval' ? 'cyan' : bulkStatus.type)} style={{ marginTop: '0.75rem' }}>
              {bulkStatus.type === 'approval' ? (
                <>
                  <strong>{bulkStatus.msg}</strong><br /><br />
                  <button className="btn-primary" style={{ fontSize: '0.8rem', padding: '0.5rem 1rem' }} onClick={handleBulkApprovalRequest}>
                    Submit for Management Approval
                  </button>
                </>
              ) : bulkStatus.msg}
            </div>
          )}

          {bulkResults && (
            <div className="card" style={{ padding: '1rem', marginTop: '1rem' }}>
              <div style={{ display: 'flex', gap: '0.3rem', flexWrap: 'wrap' }}>
                {bulkResults.map((v: any, i: number) => (
                  <span key={i} className="bulk-code-chip" onClick={() => copyCode(lc(v.code))} title="Click to copy">{lc(v.code)}</span>
                ))}
              </div>
              <div className="voucher-card-actions-bar" style={{ marginTop: '0.75rem' }}>
                <button className="btn-action btn-action--wa" onClick={() => {
                  const msg = bulkResults.map((v: any) => {
                    const pin = lc(v.code);
                    const tier = v.package_tier || 'Custom';
                    const price = v.price_amount ? ' $' + parseFloat(v.price_amount).toFixed(2) : '';
                    return `Code: ${pin} | ${tier}${price}\nConnect: https://wifi.preyone.com\nCheck usage: ${voucherUsageUrl(pin)}`;
                  }).join('\n\n');
                  openWhatsAppWithText(`*Preyone Bulk Vouchers*\n\n${msg}\n\n_Thank you for choosing Preyone_`);
                }}>
                  <svg viewBox="0 0 24 24" width="14" height="14" fill="currentColor"><path d="M17.472 14.382c-.297-.149-1.758-.867-2.03-.967-.273-.099-.471-.148-.67.15-.197.297-.767.966-.94 1.164-.173.199-.347.223-.644.075-.297-.15-1.255-.463-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.298-.347.446-.52.149-.174.198-.298.298-.497.099-.198.05-.371-.025-.52-.075-.149-.669-1.612-.916-2.207-.242-.579-.487-.5-.669-.51-.173-.008-.371-.01-.57-.01-.198 0-.52.074-.792.372-.272.297-1.04 1.016-1.04 2.479 0 1.462 1.065 2.875 1.213 3.074.149.198 2.096 3.2 5.077 4.487.709.306 1.262.489 1.694.625.712.227 1.36.195 1.871.118.571-.085 1.758-.719 2.006-1.413.248-.694.248-1.289.173-1.413-.074-.124-.272-.198-.57-.347m-5.421 7.403h-.004a9.87 9.87 0 01-5.031-1.378l-.361-.214-3.741.982.998-3.648-.235-.374a9.86 9.86 0 01-1.51-5.26c.001-5.45 4.436-9.884 9.888-9.884 2.64 0 5.122 1.03 6.988 2.898a9.825 9.825 0 012.893 6.994c-.003 5.45-4.437 9.884-9.885 9.884m8.413-18.297A11.815 11.815 0 0012.05 0C5.495 0 .16 5.335.157 11.892c0 2.096.547 4.142 1.588 5.945L.057 24l6.305-1.654a11.882 11.882 0 005.683 1.448h.005c6.554 0 11.89-5.335 11.893-11.893a11.821 11.821 0 00-3.48-8.413z"/></svg>
                  WhatsApp
                </button>
                <button className="btn-action btn-action--copy" onClick={() => {
                  const all = bulkResults.map((v: any) => v.code).join('\n');
                  navigator.clipboard.writeText(all);
                  setBulkStatus({ type: 'success', msg: 'All codes copied' });
                }}>
                  <svg viewBox="0 0 20 20" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2"><rect x="5" y="2" width="13" height="15" rx="2"/><polyline points="2 5 2 18 15 18"/></svg>
                  Copy All
                </button>
                <button className="btn-action btn-action--download" onClick={() => {
                  bulkResults.forEach((v: any, i: number) => {
                    setTimeout(() => renderVoucherJPEG(v, v.sold_by_name || user?.fullName || 'Prechard Muvirimi'), i * 500);
                  });
                  setBulkStatus({ type: 'success', msg: 'Downloading ' + bulkResults.length + ' vouchers...' });
                }}>
                  <svg viewBox="0 0 20 20" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2"><path d="M10 3v12M5 10l5 5 5-5" /><path d="M3 16v1a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-1" /></svg>
                  Download Vouchers
                </button>
                <button className="btn-action btn-action--download" onClick={() => { printBulkPDFs(); setBulkStatus({ type: 'success', msg: 'Generating PDF with ' + bulkResults.length + ' vouchers...' }); }}>
                  <svg viewBox="0 0 20 20" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2"><path d="M4 4h12v12H4z"/><path d="M7 10h6M10 7v6"/></svg>
                  Download PDFs
                </button>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Pending Approvals (Manager/CEO) */}
      {isMgmt && (
        <div style={{ marginTop: '2rem' }}>
          <div className="section-head">
            <h2 className="section-head-title">Pending Voucher Approvals</h2>
            <p className="section-head-desc">Staff requests awaiting your authorization</p>
          </div>
          {pendingApprovals.length > 0 ? (
            <>
              <div style={{ marginBottom: 10 }}>
                <PendingApprovals
                  pending={pendingApprovals.length}
                  title="Pending Approvals"
                  message="Awaiting your authorization"
                />
              </div>
              <div className="card card-table approvals-scroll">
              <table className="data-table">
                <thead><tr><th>Staff</th><th>Type</th><th>Package</th><th>Amount</th><th>Count</th><th>Requested</th><th>Actions</th></tr></thead>
                <tbody>
                  {pendingApprovals.map(a => (
                    <tr key={a.id}>
                      <td style={{ color: '#fff', fontWeight: 600 }}>{a.requested_by_name}</td>
                      <td>{a.request_type}</td>
                      <td>{a.package_tier}</td>
                      <td><span className="money money--sm">{a.price_amount ? '$' + Number(a.price_amount).toFixed(2) : '—'}</span></td>
                      <td>{a.voucher_count ?? 1}</td>
                      <td style={{ fontSize: 11, color: 'var(--text-dim)' }}>{a.created_at ? new Date(a.created_at).toLocaleString(undefined, { hourCycle: 'h23' }) : ''}</td>
                      <td>
                        <div style={{ display: 'flex', gap: 6 }}>
                          <button className="btn-sm btn-approve" onClick={() => handleApprove(a.id)}>
                            <svg viewBox="0 0 16 16" width="12" height="12" fill="none" stroke="currentColor" strokeWidth="2"><path d="M13 4L6 12l-3-3"/></svg>
                            Approve
                          </button>
                          <button className="btn-sm btn-reject" onClick={() => handleReject(a.id)}>
                            <svg viewBox="0 0 16 16" width="12" height="12" fill="none" stroke="currentColor" strokeWidth="2"><path d="M4 4l8 8M12 4l-8 8"/></svg>
                            Reject
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            </>
          ) : (
            <PendingApprovals pending={0} />
          )}
        </div>
      )}

      {/* Pending Payments — placed below Pending Approvals, same section-head UI */}
      <PendingPaymentsPanel
        heading="section"
        refreshToken={pendingRefreshTick}
        onChanged={() => setPendingRefreshTick(t => t + 1)}
      />

      {/* My Approval Requests */}
      {!isMgmt && (
      <div className="card" style={{ marginTop: '1.5rem' }}>
        <div style={{ padding: '12px 16px', borderBottom: '1px solid var(--border)', fontWeight: 600, fontSize: 13 }}>My Approval Requests</div>
        {myApprovals.length > 0 ? (
          <div className="card-table">
            <table className="data-table">
              <thead><tr><th>Code</th><th>Package</th><th>Type</th><th>Amount</th><th>Status</th><th>Created</th><th>Approved By</th></tr></thead>
              <tbody>
                {myApprovals.map((a: ApprovalRequest) => {
                  const isExpanded = expandedApproval === a.id;
                  const codes = (a.voucher_data?.codes || (a.voucher_data?.code ? [a.voucher_data.code] : [])).map(c => lc(c));
                  const isApproved = a.status === 'approved' && codes.length > 0;
                  const pkg = packages.find(p => p.tier_name === a.package_tier);
                  return (
                    <Fragment key={a.id}>
                      <tr className={isExpanded ? 'row-selected' : ''}>
                        <td>
                          {isApproved ? (
                            <span className="code-cell clickable" onClick={() => setExpandedApproval(isExpanded ? null : a.id)} style={{ cursor: 'pointer', borderBottom: '1px dashed var(--text-muted)' }}>
                              {codes.length === 1 ? codes[0] : codes[0] + ' +' + (codes.length - 1) + ' more'}
                            </span>
                          ) : (
                            <span className="code-cell">{lc(a.voucher_data?.code) || '—'}</span>
                          )}
                        </td>
                        <td>{a.package_tier || '—'}</td>
                        <td style={{ fontSize: 11, textTransform: 'uppercase', color: 'var(--text-dim)' }}>{a.request_type || '—'}</td>
                        <td><span className="money money--sm">{a.price_amount ? '$' + Number(a.price_amount).toFixed(2) : '—'}</span></td>
                        <td><span className={'badge badge--' + (a.status === 'approved' ? 'yes' : a.status === 'rejected' ? 'no' : 'warn')}>{a.status}</span></td>
                        <td>{fmtDate(a.created_at)}</td>
                        <td>{a.approved_by_name || '—'}</td>
                      </tr>
                      {isExpanded && (
                        <tr className="expand-row">
                          <td colSpan={7}>
                            <div style={{ padding: '1rem 1.25rem' }}>
                              {codes.length > 1 && (
                                <div style={{ display: 'flex', gap: '0.3rem', flexWrap: 'wrap', marginBottom: '0.75rem' }}>
                                  {codes.map((c, i) => (
                                    <span key={i} className="bulk-code-chip" onClick={() => copyCode(c)} title="Click to copy">{c}</span>
                                  ))}
                                </div>
                              )}
                              <div className="voucher-card-actions-bar" style={{ marginTop: 0 }}>
                                <button className="btn-action btn-action--wa" onClick={() => {
                                  const msg = codes.map((c: string) => {
                                    const pin = lc(c);
                                    const tier = a.package_tier || 'Custom';
                                    const price = a.price_amount ? ' $' + Number(a.price_amount).toFixed(2) : '';
                                    return `Code: ${pin} | ${tier}${price}\nConnect: https://wifi.preyone.com\nCheck usage: ${voucherUsageUrl(pin)}`;
                                  }).join('\n\n');
                                  openWhatsAppWithText(`*Preyone Vouchers*\n\n${msg}\n\n_Thank you for choosing Preyone_`);
                                }}>
                                  <svg viewBox="0 0 24 24" width="14" height="14" fill="currentColor"><path d="M17.472 14.382c-.297-.149-1.758-.867-2.03-.967-.273-.099-.471-.148-.67.15-.197.297-.767.966-.94 1.164-.173.199-.347.223-.644.075-.297-.15-1.255-.463-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.298-.347.446-.52.149-.174.198-.298.298-.497.099-.198.05-.371-.025-.52-.075-.149-.669-1.612-.916-2.207-.242-.579-.487-.5-.669-.51-.173-.008-.371-.01-.57-.01-.198 0-.52.074-.792.372-.272.297-1.04 1.016-1.04 2.479 0 1.462 1.065 2.875 1.213 3.074.149.198 2.096 3.2 5.077 4.487.709.306 1.262.489 1.694.625.712.227 1.36.195 1.871.118.571-.085 1.758-.719 2.006-1.413.248-.694.248-1.289.173-1.413-.074-.124-.272-.198-.57-.347m-5.421 7.403h-.004a9.87 9.87 0 01-5.031-1.378l-.361-.214-3.741.982.998-3.648-.235-.374a9.86 9.86 0 01-1.51-5.26c.001-5.45 4.436-9.884 9.888-9.884 2.64 0 5.122 1.03 6.988 2.898a9.825 9.825 0 012.893 6.994c-.003 5.45-4.437 9.884-9.885 9.884m8.413-18.297A11.815 11.815 0 0012.05 0C5.495 0 .16 5.335.157 11.892c0 2.096.547 4.142 1.588 5.945L.057 24l6.305-1.654a11.882 11.882 0 005.683 1.448h.005c6.554 0 11.89-5.335 11.893-11.893a11.821 11.821 0 00-3.48-8.413z"/></svg>
                                  WhatsApp
                                </button>
                                <button className="btn-action btn-action--copy" onClick={() => {
                                  navigator.clipboard.writeText(codes.join('\n'));
                                  showToast({ title: 'Copied', message: 'All codes copied', type: 'success' });
                                }}>
                                  <svg viewBox="0 0 20 20" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2"><rect x="5" y="2" width="13" height="15" rx="2"/><polyline points="2 5 2 18 15 18"/></svg>
                                  Copy All
                                </button>
                                <button className="btn-action btn-action--download" onClick={() => {
                                  codes.forEach((c: string, i: number) => {
                                    setTimeout(() => renderVoucherJPEG({
                                      code: c,
                                      package_tier: a.package_tier,
                                      price_amount: a.price_amount?.toString() || '',
                                      max_uses: a.max_uses,
                                      duration_min: pkg?.duration_min || 60,
                                      bandwidth_mbps_up: pkg?.bandwidth_mbps_up || 2,
                                      bandwidth_mbps_down: pkg?.bandwidth_mbps_down || 5,
                                      data_limit_gb: pkg?.data_limit_gb ?? null,
                                      is_uncapped: pkg?.is_uncapped ?? false,
                                    }, user?.fullName || 'Prechard Muvirimi'), i * 500);
                                  });
                                  showToast({ title: 'Downloading', message: 'Downloading ' + codes.length + ' voucher(s)...', type: 'success' });
                                }}>
                                  <svg viewBox="0 0 20 20" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2"><path d="M10 3v12M5 10l5 5 5-5" /><path d="M3 16v1a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-1" /></svg>
                                  {codes.length > 1 ? 'Download Vouchers' : 'Download Voucher'}
                                </button>
                              </div>
                            </div>
                          </td>
                        </tr>
                      )}
                    </Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : (
          <div style={{ padding: '40px', textAlign: 'center', color: 'var(--text-muted)' }}>No approval requests yet.</div>
        )}
      </div>
      )}

      {/* Voucher List */}
      <div className="section-head" style={{ marginTop: '2rem', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '0.75rem', flexWrap: 'wrap' }}>
        <h2 className="section-head-title" style={{ margin: 0 }}>Voucher List</h2>
        <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap' }}>
          <div className="voucher-search" role="search">
            <svg className="voucher-search__icon" viewBox="0 0 20 20" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
              <circle cx="8.5" cy="8.5" r="5.5" />
              <path d="M13 13l4 4" />
            </svg>
            <input
              ref={voucherSearchRef}
              className="voucher-search__input"
              type="search"
              value={voucherSearch}
              onChange={e => setVoucherSearch(e.target.value.toUpperCase())}
              onPaste={handleVoucherSearchPaste}
              placeholder="Search code, holder or phone"
              aria-label="Search vouchers by code, holder name or phone"
              spellCheck={false}
              autoComplete="off"
            />
            {voucherSearch && (
              <button
                type="button"
                className="voucher-search__clear"
                onClick={clearVoucherSearch}
                aria-label="Clear voucher search"
                title="Clear search"
              >
                <svg viewBox="0 0 16 16" width="12" height="12" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
                  <path d="M4 4l8 8M12 4l-8 8" />
                </svg>
              </button>
            )}
            <button
              type="button"
              className="voucher-search__paste"
              onClick={() => { void pasteVoucherSearch(); }}
              title="Paste a voucher code from the clipboard"
            >
              Paste
            </button>
          </div>
          <select
            className="form-select"
            aria-label="Filter vouchers by status"
            value={listStatus}
            onChange={e => { setListStatus(e.target.value); setSelectedIds(new Set()); }}
            style={{ width: 140, padding: '0.35rem 0.5rem', fontSize: '0.8rem' }}
          >
            {listStatuses.map(status => (
              <option key={status} value={status}>{status === 'all' ? 'All statuses' : status}</option>
            ))}
          </select>
          {canManageVoucher && (
            <button
              type="button"
              className="btn-sm"
              onClick={syncVoucherStatuses}
              disabled={syncingStatuses}
              title="Pull the latest usage, online state and expiry from Ruijie Cloud for online and staff-issued vouchers."
            >
              {syncingStatuses ? 'Syncing…' : 'Sync Statuses'}
            </button>
          )}
          <span
            className="live-pill"
            title="Re-reads every 10 seconds, so redemptions, bound devices and statuses stay current without a manual reload."
          >
            <span className="live-dot" />
            <span className="live-pill__label">Live</span>
            <span className="live-pill__time">{lastSyncedAt ? `synced ${lastSyncedAt.toLocaleTimeString(undefined, { hourCycle: 'h23' })}` : 'syncing…'}</span>
          </span>
        </div>
      </div>
      {isMgmt && selectedVouchers.length > 0 && (
        <div className="bulk-action-bar" role="region" aria-label="Bulk voucher actions">
          <span className="bulk-action-bar__count">{selectedVouchers.length} selected</span>
          <button type="button" className="btn-sm btn-danger" onClick={() => { setBulkReason(''); setBulkAction({ kind: 'void' }); }}>Void</button>
          <button type="button" className="btn-sm" onClick={() => setBulkAction({ kind: 'archive' })}>Archive</button>
          <button type="button" className="btn-sm btn-danger" onClick={() => setBulkAction({ kind: 'delete' })}>Delete</button>
          <button type="button" className="btn-sm" onClick={() => setSelectedIds(new Set())}>Clear</button>
        </div>
      )}
      <div className="card card-table">
        {vouchers.length === 0 ? (
          <div className="table-empty"><p>No vouchers created yet.</p></div>
        ) : filteredVouchers.length === 0 ? (
          <div className="table-empty">
            <p>{searchTerm ? `No vouchers match “${voucherSearch.trim()}”.` : 'No vouchers match this status.'}</p>
          </div>
        ) : (
          <table className="data-table">
            <thead><tr><th style={{ width: 36 }}><input type="checkbox" className="voucher-check" aria-label="Select all vouchers" checked={allFilteredSelected} onChange={toggleSelectAll} /></th><th>Code</th><th>Status</th><th>Price</th><th>Duration</th><th>Bandwidth</th><th>Data</th><th>Max Uses</th><th>Used</th><th>Devices</th><th>Package</th><th>Created</th><th>Actions</th></tr></thead>
            <tbody>
              {filteredVouchers.map(v => {
                const bound = (v.device_count ?? 0) > 0;
                const maxDevices = v.effective_max_devices ?? v.max_devices;
                const uses = v.used_count || 0;
                const maxUses = Math.max(1, v.max_uses || 1);
                const usedPct = Math.min(100, Math.round((uses / maxUses) * 100));
                const adminOnly = isAdminOnlyPackageTier(v.package_tier);
                return (
                <tr key={v.id} className={adminOnly ? 'voucher-row--admin-only' : undefined}>
                  <td><input type="checkbox" className="voucher-check" aria-label={`Select voucher ${lc(v.code)}`} checked={selectedIds.has(v.id)} onChange={() => toggleSelectOne(v.id)} /></td>
                  <td><span className="code-cell" onClick={() => copyCode(lc(v.code))} title="Click to copy">{lc(v.code)}</span></td>
                  <td>
                    <span className="cell-badges">
                      <span className={`badge badge--${statusTone(v.deleted_at ? 'Archived' : v.status)}`}>{v.deleted_at ? 'Archived' : (v.status || 'Unknown')}</span>
                      {v.payment_status === 'pending_payment' && (
                        <span
                          className="badge"
                          style={{ background: 'rgba(245,158,11,0.14)', border: '1px solid rgba(245,158,11,0.45)', color: '#fcd34d' }}
                          title={`Payment pending${v.payment_note ? ` · ${v.payment_note}` : ''} — record it in the Pending Payments panel`}
                        >
                          Payment pending
                        </span>
                      )}
                      {isAdminOnlyPackageTier(v.package_tier) && (
                        <span className="badge badge--admin-only" title="This voucher package is only available for admin/CEO issue">
                          Admin only
                        </span>
                      )}
                      {bound && (
                        <span className="badge badge--live" title="Bound to at least one device right now">
                          <span className="live-dot" />In use
                        </span>
                      )}
                      {!bound && v.status === 'Active' && !v.deleted_at && (
                        <span className="badge badge--offline" title="Voucher is active but no device is currently online">
                          <span className="live-dot" />Offline
                        </span>
                      )}
                      {(v.renewal_count ?? 0) > 0 && (
                        <span
                          className="badge badge--renewal"
                          title={`Renewed ${v.renewal_count} time${v.renewal_count === 1 ? '' : 's'}${v.last_renewed_at ? ` · last ${fmtDate(v.last_renewed_at)}` : ''}`}
                        >
                          ↻ {v.renewal_count}
                        </span>
                      )}
                    </span>
                  </td>
                  <td><span className="money money--sm">{v.price_amount ? '$' + parseFloat(v.price_amount).toFixed(2) : '—'}</span></td>
                  <td>{fmtDur(v.duration_min)}</td>
                  <td>{v.bandwidth_mbps_up}/{v.bandwidth_mbps_down} Mbps</td>
                  <td>{v.is_uncapped || v.data_limit_gb == null ? 'Unlimited' : `${v.data_limit_gb} GB`}</td>
                  <td>{v.max_uses}</td>
                  <td>
                    <span className="used-cell">
                      <span className="used-bar"><span className="used-bar__fill" style={{ width: `${usedPct}%` }} /></span>
                      <span className="used-cell__n">{uses}/{v.max_uses}</span>
                    </span>
                  </td>
                  <td>
                    <span
                      className={`dev-chip ${bound ? 'dev-chip--live' : 'dev-chip--idle'}`}
                      title={`${v.device_count ?? 0} of ${maxDevices ?? '—'} device slots in use`}
                    >
                      {bound && <span className="live-dot" />}
                      {v.device_count ?? 0}/{maxDevices ?? '—'}
                    </span>
                  </td>
                  <td>{v.package_tier || <span className="muted">—</span>}</td>
                  <td>{fmtDate(v.created_at)}</td>
                  <td>
                    <div className="row-actions">
                      <button
                        className="btn-sm row-action"
                        onClick={() => setDetailVoucher(v)}
                        aria-label={`View details for voucher ${lc(v.code)}`}
                      >
                        <svg className="row-action__icon" viewBox="0 0 20 20" width="13" height="13" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true">
                          <path d="M1.8 10S4.6 4.5 10 4.5 18.2 10 18.2 10 15.4 15.5 10 15.5 1.8 10 1.8 10Z" />
                          <circle cx="10" cy="10" r="2.6" />
                        </svg>
                        <span>Details</span>
                      </button>
                      <button
                        className="btn-sm row-action"
                        onClick={() => {
                          setEditHolderVoucher(v);
                          setEditName(v.holder_name || '');
                          setEditPhone(v.holder_phone || '');
                          setEditError('');
                        }}
                        aria-label={`Edit holder for voucher ${lc(v.code)}`}
                      >
                        <svg className="row-action__icon" viewBox="0 0 20 20" width="13" height="13" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true">
                          <circle cx="8" cy="6.5" r="3" />
                          <path d="M2.5 17c.4-3 2.6-4.8 5.5-4.8 1.2 0 2.2.3 3.1.9" />
                          <path d="M13.2 12.2l4.1 4.1M15.6 10.7l1.7 1.7-2.4 2.4-1.7-1.7z" />
                        </svg>
                        <span>Edit Holder</span>
                      </button>
                      <button
                        className="btn-sm row-action"
                        disabled={voucherActionBusy === v.id || !!v.voided_at}
                        onClick={() => handleToggleDisable(v)}
                        aria-label={`${v.status === 'Disabled' ? 'Enable' : 'Disable'} voucher ${lc(v.code)}`}
                      >
                        <svg className="row-action__icon" viewBox="0 0 20 20" width="13" height="13" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true">
                          <path d="M10 2.5v6" />
                          <path d="M5.6 4.7a7 7 0 1 0 8.8 0" />
                        </svg>
                        <span>{voucherActionBusy === v.id ? 'Working…' : v.status === 'Disabled' ? 'Enable' : 'Disable'}</span>
                      </button>
                      <button
                        className="btn-sm row-action"
                        disabled={voucherActionBusy === v.id || !!v.voided_at}
                        onClick={() => handleExtend(v)}
                        aria-label={`Extend voucher ${lc(v.code)}`}
                      >
                        <svg className="row-action__icon" viewBox="0 0 20 20" width="13" height="13" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true">
                          <circle cx="9" cy="11" r="6.2" />
                          <path d="M9 7.5V11l2.4 1.5" />
                          <path d="M14.5 2.8l1.7 1.7-2.1 2.1" />
                        </svg>
                        <span>Extend</span>
                      </button>
                    </div>
                  </td>
                </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>

      {/* ── High-stakes (>= $4.99) customer capture — gates generation ── */}
      {holderModal && (() => {
        const gatePrice = holderModal === 'single'
          ? parseFloat(vPrice || '0')
          : (bulkPrice ? parseFloat(bulkPrice) : parseFloat(packages.find(p => p.tier_name === bulkTier)?.price_amount || '0'));
        return (
          <Modal
            open
            onClose={() => { if (!holderSaving) setHolderModal(null); }}
            title={holderModal === 'single' ? 'Customer Details Required' : 'Batch Customer Details'}
          >
            <div className="holder-capture">
              <p className="holder-capture__lead">
                This sale is <strong>${gatePrice.toFixed(2)}</strong>{holderModal === 'bulk' ? ' per voucher' : ''} — record the customer before the voucher{holderModal === 'bulk' ? 's are' : ' is'} generated.
              </p>
              <label className="holder-capture__label" htmlFor="holder-name-input">Customer Full Name / Holder Name *</label>
              <input
                id="holder-name-input"
                className="holder-capture__input"
                value={holderName}
                onChange={e => setHolderName(e.target.value)}
                placeholder="e.g. Tendai Moyo"
                maxLength={120}
                autoFocus
              />
              <label className="holder-capture__label" htmlFor="holder-phone-input">Phone Number</label>
              <input
                id="holder-phone-input"
                className="holder-capture__input"
                value={holderPhone}
                onChange={e => setHolderPhone(e.target.value)}
                placeholder="+263 77 123 4567"
                inputMode="tel"
                maxLength={32}
              />
              {holderError && <p className="holder-capture__error" role="alert">{holderError}</p>}
              <div className="holder-capture__actions">
                <button className="btn-sm" onClick={() => setHolderModal(null)} disabled={holderSaving}>Cancel</button>
                <button
                  className="btn-action btn-action--download"
                  onClick={submitHolderModal}
                  disabled={holderSaving || !holderName.trim()}
                >
                  {holderSaving ? 'Generating…' : 'Confirm & Generate'}
                </button>
              </div>
            </div>
          </Modal>
        );
      })()}

      {/* ── Edit Holder (row action → PATCH /vouchers/:id) ── */}
      {editHolderVoucher && (
        <Modal
          open
          onClose={() => { if (!editSaving) setEditHolderVoucher(null); }}
          title={`Edit Holder — ${lc(editHolderVoucher.code)}`}
        >
          <div className="holder-capture">
            <p className="holder-capture__lead">
              Updates <strong>holder name</strong> and <strong>phone</strong> only. PIN, price, expiry and uses stay locked.
            </p>
            <label className="holder-capture__label" htmlFor="edit-holder-name">Customer Full Name / Holder Name</label>
            <input
              id="edit-holder-name"
              className="holder-capture__input"
              value={editName}
              onChange={e => setEditName(e.target.value)}
              placeholder="e.g. Tendai Moyo"
              maxLength={120}
              autoFocus
            />
            <label className="holder-capture__label" htmlFor="edit-holder-phone">Phone Number</label>
            <input
              id="edit-holder-phone"
              className="holder-capture__input"
              value={editPhone}
              onChange={e => setEditPhone(e.target.value)}
              placeholder="+263 77 123 4567"
              inputMode="tel"
              maxLength={32}
            />
            {editError && <p className="holder-capture__error" role="alert">{editError}</p>}
            <div className="holder-capture__actions">
              <button className="btn-sm" onClick={() => setEditHolderVoucher(null)} disabled={editSaving}>Cancel</button>
              <button
                className="btn-action btn-action--download"
                onClick={saveEditHolder}
                disabled={editSaving || (!editName.trim() && !editPhone.trim())}
              >
                {editSaving ? 'Saving…' : 'Save Holder'}
              </button>
            </div>
          </div>
        </Modal>
      )}

      {detailVoucher && (() => {
        const v = detailVoucher;
        const act = activity && activity.voucher?.id === v.id ? activity : null;
        const actBindings: any[] | null = act?.bindings ?? null;
        const actActive = actBindings ? actBindings.filter((b: any) => b.is_active) : null;
        const maxDevices = v.effective_max_devices ?? v.max_devices ?? null;
        const macs = Array.isArray(v.bound_macs) ? v.bound_macs : [];
        const gb = (b?: number | null) => (b == null ? null : (b / (1024 ** 3)).toFixed(2) + ' GB');
        const trafficUsed = gb(v.traffic_used_bytes);
        const trafficTotal = v.traffic_total_bytes == null ? null : gb(v.traffic_total_bytes);
        const holderName = v.holder_name || [v.first_name, v.last_name].filter(Boolean).join(' ') || v.alias || null;
        // Redemption row is the source of truth for the person + MAC + login time;
        // the captured holder name (Customer Details Required) outranks it because
        // it is the name staff recorded at the sale, and the users account only
        // supplements it.
        const redemptionName = v.holder_name || v.redemption_name || holderName || null;
        const redemptionMac = v.redemption_mac || v.mac_address || null;
        const redemptionAt = v.redemption_at || v.first_redeemed_at || null;
        const redemptionPhone = v.holder_phone || v.phone || null;
        const theRedemptions = act?.activations ?? (Array.isArray(v.redemptions) ? v.redemptions : []);
        const devices = actBindings ?? ((Array.isArray(v.devices) && v.devices.length > 0)
          ? v.devices
          : macs.map(m => ({ mac_address: m, label: null, is_active: true, is_primary: false, bound_at: null, last_seen_at: null, unbound_at: null, unbound_by: null, unbound_reason: null })));
        const activeDevices = actActive ? actActive.length : (v.device_count ?? devices.length);
        const maxUses = Math.max(1, v.max_uses || 1);
        const usedUses = v.used_count || 0;
        const usedPct = Math.min(100, Math.round((usedUses / maxUses) * 100));
        const dataLabel = v.is_uncapped || v.data_limit_gb == null ? 'Unlimited' : `${v.data_limit_gb} GB`;
        const trafficLabel = trafficUsed ? `${trafficUsed}${trafficTotal ? ' / ' + trafficTotal : ''}` : 'No usage recorded';
        const expiryLabel = v.expires_at
          ? fmtDate(v.expires_at)
          : v.shelf_expires_at && !(v.used_count > 0)
            ? fmtDate(v.shelf_expires_at)
            : 'Never expires';
        const sessionLabel = actActive?.find((b: any) => b.is_primary)?.mac_address || actActive?.[0]?.mac_address || act?.latestUser?.mac_address || redemptionMac || 'No MAC captured';
        const sessionMeta = act?.latestUser?.session_expires_at
          ? `Live until ${fmtDate(act.latestUser.session_expires_at)}`
          : redemptionAt
            ? `Redeemed ${fmtDate(redemptionAt)}`
            : v.last_seen_at
              ? `Last seen ${fmtDate(v.last_seen_at)}`
              : 'No session yet';
        const viewerClaim = act?.viewer_claim ?? null;

        return (
          <Modal open onClose={() => setDetailVoucher(null)} title={`Voucher ${lc(v.code)}`} wide>
            <div className="voucher-detail voucher-detail--streamlined">
              <div className="vd-head">
                <div className="vd-head__identity">
                  <span className="vd-eyebrow">Voucher PIN</span>
                  <div className={`vd-code${copiedPin === lc(v.code) ? ' is-copied' : ''}`} onClick={() => copyCode(lc(v.code))} title="Click to copy">{lc(v.code)}{copiedPin === lc(v.code) ? ' ✓' : ''}</div>
                </div>
                <div className="vd-head__meta">
                  <span className={`badge badge--${statusTone(v.deleted_at ? 'Archived' : v.status)}`}>{v.deleted_at ? 'Archived' : (v.status || 'Unknown')}</span>
                  {v.payment_status === 'pending_payment' && (
                    <span className="badge" style={{ background: 'rgba(245,158,11,0.14)', border: '1px solid rgba(245,158,11,0.45)', color: '#fcd34d' }}>Payment pending</span>
                  )}
                  {isAdminOnlyPackageTier(v.package_tier) && (
                    <span className="badge badge--admin-only" title="This voucher package is only available for admin/CEO issue">Admin only</span>
                  )}
                  {activeDevices > 0 && (
                    <span className="badge badge--live"><span className="live-dot" />In use</span>
                  )}
                  {activeDevices === 0 && v.status === 'Active' && !v.deleted_at && (
                    <span className="badge badge--offline"><span className="live-dot" />Offline</span>
                  )}
                  <span className="vd-head__package">{v.package_tier || 'Custom'}</span>
                </div>
              </div>

              <div className="vd-telemetry">
                <div className="vd-tile">
                  <span className="vd-label">Plan &amp; Price</span>
                  <span className="vd-tile__value">{v.package_tier || 'Custom'}</span>
                  <span className="vd-tile__meta">{v.price_amount ? '$' + parseFloat(v.price_amount).toFixed(2) : 'No price recorded'}</span>
                </div>

                {v.payment_status === 'pending_payment' && (
                  <div className="vd-tile" style={{ borderColor: 'rgba(245,158,11,0.4)' }}>
                    <span className="vd-label">Payment Pending</span>
                    <span className="vd-tile__value" style={{ color: '#fcd34d' }}>
                      {v.sale_amount != null
                        ? '$' + Number(v.sale_amount).toFixed(2)
                        : (v.price_amount ? '$' + parseFloat(String(v.price_amount)).toFixed(2) : '—')}
                    </span>
                    <span className="vd-tile__meta">
                      {v.payment_note ? `Note: ${v.payment_note} · ` : ''}
                      Record payment in the Pending Payments section below Pending Approvals.
                    </span>
                  </div>
                )}

                {v.deleted_at && (
                  <div className="vd-tile">
                    <span className="vd-label">Archived</span>
                    <span className="vd-tile__value">{fmtDate(v.deleted_at)}</span>
                    <span className="vd-tile__meta">Soft-deleted — traceable here, restorable by Manager/CEO</span>
                  </div>
                )}

                {v.voided_at && (
                  <div className="vd-tile">
                    <span className="vd-label">Voided</span>
                    <span className="vd-tile__value">{fmtDate(v.voided_at)}</span>
                    <span className="vd-tile__meta">{v.void_reason || 'No reason recorded'}</span>
                  </div>
                )}

                <div className="vd-tile">
                  <span className="vd-label">Quota &amp; Speed</span>
                  <span className="vd-tile__value">{dataLabel}</span>
                  <span className="vd-tile__meta">{v.bandwidth_mbps_up}/{v.bandwidth_mbps_down} Mbps · {trafficLabel}</span>
                </div>

                <div className="vd-tile">
                  <span className="vd-label">Validity &amp; Expiry</span>
                  <span className="vd-tile__value">{fmtDur(v.duration_min)}</span>
                  <span className="vd-tile__meta">Expires {expiryLabel}</span>
                  {(v.renewal_count ?? 0) > 0 && (
                    <span className="vd-tile__meta vd-tile__meta--renewal">
                      ↻ Renewed {v.renewal_count}×{v.last_renewed_at ? ` · last ${fmtDate(v.last_renewed_at)}` : ''}
                    </span>
                  )}
                </div>

                <div className="vd-tile">
                  <span className="vd-label">Usage &amp; Devices</span>
                  <span className="vd-tile__value">{usedUses}/{v.max_uses} uses</span>
                  <span className="vd-tile__meta">{activeDevices}/{maxDevices ?? '—'} device slots</span>
                  <span className="vd-meter" aria-hidden="true"><span className="vd-meter__fill" style={{ width: `${usedPct}%` }} /></span>
                </div>

                <div className="vd-tile">
                  <span className="vd-label">Subscriber</span>
                  <span className="vd-tile__value">{redemptionName || 'Unassigned'}</span>
                  <span className="vd-tile__meta">{redemptionPhone || 'No phone on file'}</span>
                </div>

                <div className="vd-tile">
                  <span className="vd-label">Session / MAC</span>
                  <span className="vd-tile__value vd-mono">{sessionLabel}</span>
                  <span className="vd-tile__meta">{sessionMeta}</span>
                </div>

                <div className={`vd-tile vd-tile--portal-link${viewerClaim?.claimed ? ' is-linked' : ''}`}>
                  <span className="vd-label">/data Portal Link</span>
                  <span className="vd-tile__value">
                    {viewerClaim == null
                      ? 'Checking...'
                      : viewerClaim.claimed
                        ? 'Linked device'
                        : 'Not linked yet'}
                  </span>
                  <span className="vd-tile__meta">
                    {viewerClaim?.claimed
                      ? `First opened ${viewerClaim.createdAt ? fmtDate(viewerClaim.createdAt) : 'unknown'}${viewerClaim.lastSeenAt ? ` / last seen ${fmtDate(viewerClaim.lastSeenAt)}` : ''}`
                      : 'The next device to open /data with this PIN links automatically.'}
                  </span>
                </div>

                {(v.serial_no || v.verify_url) && (
                  <div className="vd-tile">
                    <span className="vd-label">Serial &amp; Verification</span>
                    <span className="vd-tile__value vd-mono">{v.serial_no || '—'}</span>
                    <span className="vd-tile__meta">
                      {v.shelf_expires_at && !(v.used_count > 0)
                        ? `Redeem by ${fmtDate(v.shelf_expires_at)}`
                        : 'Service time runs from first use'}
                    </span>
                    {v.verify_url && (
                      <a
                        className="vd-tile__meta"
                        href={v.verify_url}
                        target="_blank"
                        rel="noreferrer"
                        style={{ color: '#00F0FF', textDecoration: 'none' }}
                      >
                        Open signed verify link
                      </a>
                    )}
                    {v.batch_id && (
                      <span className="vd-tile__meta">
                        Batch {v.batch_index != null ? `${v.batch_index + 1}/${v.batch_count ?? '?'}` : ''}{v.batch_digest ? ` · digest ${String(v.batch_digest).slice(0, 10)}…` : ''}
                      </span>
                    )}
                  </div>
                )}
              </div>

              <details className="vd-activity">
                <summary className="vd-activity__summary">
                  <span>Activity &amp; bindings</span>
                  <span className="vd-activity__hint">
                    {theRedemptions.length} activation{theRedemptions.length === 1 ? '' : 's'} · {devices.length} device{devices.length === 1 ? '' : 's'}
                  </span>
                </summary>
                <div className="vd-activity__body">
                  {activityLoading && !act && <p className="muted">Loading activity…</p>}
                  <div className="vd-activity__column">
                    <h5 className="vd-activity__title">Activation history</h5>
                    {theRedemptions.length > 0 ? (
                      <ul className="vd-macs vd-macs--stack">
                        {theRedemptions.map((red: any, i: number) => (
                          <li key={i}>
                            {red.full_name || 'Unknown person'}
                            {red.mac_address ? ` · ${red.mac_address}` : ''}
                            {red.ip_address ? ` · ${red.ip_address}` : ''}
                            {red.redeemed_at ? ` · ${fmtDate(red.redeemed_at)}` : ''}
                          </li>
                        ))}
                      </ul>
                    ) : (
                      <p className="muted">No activations yet — this PIN has never been redeemed.</p>
                    )}
                  </div>
                  <div className="vd-activity__column">
                    <h5 className="vd-activity__title">Bound devices</h5>
                    {devices.length > 0 ? (
                      <ul className="vd-macs vd-macs--stack">
                        {devices.map((d: any, i: number) => {
                          const macKey = (m: unknown) => String(m || '').replace(/[^0-9a-f]/gi, '').toLowerCase();
                          const ipFor = (act?.activations ?? theRedemptions).find((a: any) => macKey(a.mac_address) === macKey(d.mac_address))?.ip_address;
                          const slot = d.is_active
                            ? ` · device ${actActive ? Math.max(1, actActive.findIndex((b: any) => b.mac_address === d.mac_address) + 1) : i + 1}/${maxDevices ?? '?'}`
                            : '';
                          return (
                            <li key={d.id ?? d.mac_address + String(i)}>
                              <span className="vd-mono">{d.mac_address}</span>
                              {d.label ? ` · ${d.label}` : ''}
                              {slot}
                              {d.is_primary ? ' · primary device' : ''}
                              {ipFor ? ` · IP ${ipFor}` : ''}
                              {d.bound_at ? ` · bound ${fmtDate(d.bound_at)}` : ''}
                              {d.last_seen_at ? ` · last seen ${fmtDate(d.last_seen_at)}` : ''}
                              {!d.is_active ? ` · released${d.unbound_at ? ` ${fmtDate(d.unbound_at)}` : ''}${d.unbound_reason ? ` (${d.unbound_reason})` : ''}` : ''}
                            </li>
                          );
                        })}
                      </ul>
                    ) : (
                      <p className="muted">No devices bound yet.</p>
                    )}
                  </div>
                  {act && (
                    <div className="vd-activity__column" style={{ gridColumn: '1 / -1' }}>
                      <h5 className="vd-activity__title">Ruijie Cloud record</h5>
                      {act.ruijie?.found ? (
                        <p className="muted" style={{ margin: 0 }}>
                          First used {act.ruijie.firstUseTime ? fmtDate(act.ruijie.firstUseTime) : '—'} · last login {act.ruijie.loginTime ? fmtDate(act.ruijie.loginTime) : '—'} · used {act.ruijie.usedQuotaMb ?? 0}MB of {act.ruijie.quotaMb ? `${act.ruijie.quotaMb}MB` : 'unlimited'} · {act.ruijie.currentClients ?? 0}/{act.ruijie.maxClients ?? '—'} clients{act.ruijie.expiryTime ? ` · expires ${fmtDate(act.ruijie.expiryTime)}` : ''}{Number(act.ruijie.disableStatus) !== 0 ? ' · disabled in Ruijie' : ''}
                        </p>
                      ) : act.ruijie?.notConfigured ? null : (
                        <p className="muted" style={{ margin: 0 }}>No live Ruijie record found for this PIN.</p>
                      )}
                    </div>
                  )}
                </div>
              </details>

              <div className="vd-actionbar">
                {canManageVoucher && !v.voided_at && !v.deleted_at && (
                  <div className="vd-actionbar__row">
                    <span className="vd-actionbar__label">Lifecycle &amp; Ruijie/Session</span>
                    <div className="vd-actionbar__group vd-actionbar__group--primary">
                    <button className="btn-sm vd-action vd-action--renew" onClick={() => openRenew(v)}>
                      <svg viewBox="0 0 20 20" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
                        <path d="M16.5 8.5A6.5 6.5 0 1 0 16 13" />
                        <path d="M16.5 3.5v5h-5" />
                      </svg>
                      Renew / Resell
                    </button>
                    <button className={`btn-sm vd-action${voucherActionBusy === v.id ? ' is-busy' : ''}`} disabled={voucherActionBusy === v.id} onClick={() => handleExtend(v)}>
                      <svg viewBox="0 0 20 20" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
                        <circle cx="9" cy="11" r="6.2" />
                        <path d="M9 7.5V11l2.4 1.5" />
                        <path d="M14.8 2.6l1.8 1.8-2.1 2.1" />
                      </svg>
                      {voucherActionBusy === v.id ? 'Working…' : 'Extend Expiry'}
                    </button>
                    <button
                      className="btn-sm vd-action"
                      onClick={() => handleReleaseMac(v)}
                      disabled={releasingMac || activeDevices === 0}
                      title="Release every active device binding"
                    >
                      <svg viewBox="0 0 20 20" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
                        <path d="M8 12l4-4" />
                        <path d="M6.5 9.5l-1.6 1.6a2.8 2.8 0 0 0 4 4l1.6-1.6" />
                        <path d="M13.5 10.5l1.6-1.6a2.8 2.8 0 0 0-4-4L9.5 6.5" />
                      </svg>
                      {releasingMac ? 'Releasing…' : 'Release Bindings'}
                    </button>
                    <button
                      className="btn-sm vd-action"
                      onClick={() => handleResetViewerLink(v)}
                      disabled={voucherActionBusy === v.id || !viewerClaim?.claimed}
                      title={viewerClaim?.claimed
                        ? 'Unlink the /data usage viewer so the customer can open this PIN on a new phone or browser'
                        : 'This voucher is not linked to a /data viewer yet'}
                    >
                      <svg viewBox="0 0 20 20" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
                        <path d="M8.5 11.5l3-3" />
                        <path d="M7 9.5l-1.4 1.4a2.6 2.6 0 0 0 3.7 3.7L10.7 13" />
                        <path d="M13 10.5l1.4-1.4a2.6 2.6 0 0 0-3.7-3.7L9.3 7" />
                        <path d="M3.5 3.5l13 13" />
                      </svg>
                      Reset /data Link
                    </button>
                    <button
                      className="btn-sm vd-action"
                      disabled={voucherActionBusy === v.id}
                      onClick={() => handleResetRuijie(v)}
                      title="Clear Ruijie Cloud usage and expiry so the same PIN is usable again"
                    >
                      <svg viewBox="0 0 20 20" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
                        <path d="M16.5 8.5A6.5 6.5 0 1 0 16 13" />
                        <path d="M16.5 3.5v5h-5" />
                      </svg>
                      {voucherActionBusy === v.id ? 'Resetting…' : 'Reset Ruijie'}
                    </button>
                    </div>
                  </div>
                )}

                <div className="vd-actionbar__row">
                  <span className="vd-actionbar__label">Share &amp; Output</span>
                  <div className="vd-actionbar__group vd-actionbar__group--share">
                  <button className={`btn-sm vd-action${copiedPin === lc(v.code) ? ' is-copied' : ''}`} onClick={() => copyVoucherPin(v.code)} title="Copy the voucher PIN only">
                    <svg viewBox="0 0 20 20" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
                      <rect x="6" y="2.5" width="11" height="13" rx="2" />
                      <path d="M3 6v10a2 2 0 0 0 2 2h8" />
                    </svg>
                    {copiedPin === lc(v.code) ? 'Copied ✓' : 'Copy PIN'}
                  </button>
                  <button className="btn-sm vd-action" onClick={() => handleDownloadJpeg(v)}>
                    <svg viewBox="0 0 20 20" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
                      <path d="M10 3v10M6 9.5l4 4 4-4" />
                      <path d="M3 16v1a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-1" />
                    </svg>
                    Download JPEG
                  </button>
                  <button className="btn-sm vd-action" onClick={() => printVoucherPdf(v)}>
                    <svg viewBox="0 0 20 20" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
                      <path d="M5 7V3h10v4" />
                      <rect x="3" y="7" width="14" height="7" rx="1.5" />
                      <path d="M6 11h8v6H6z" />
                    </svg>
                    Print
                  </button>
                  <button className="btn-sm vd-action vd-action--wa" onClick={() => { void shareWhatsApp(v); }} aria-label="Share voucher on WhatsApp" title="Share on WhatsApp" disabled={sharingWa}>
                    <svg viewBox="0 0 20 20" width="14" height="14" fill="currentColor" aria-hidden="true">
                      <path d="M10 2.4a7.6 7.6 0 0 0-6.5 11.5L2.5 17.5l3.7-1a7.6 7.6 0 1 0 3.8-14.1Zm0 1.6a6 6 0 1 1-3 11.2l-.4-.2-2.1.6.6-2-.2-.4A6 6 0 0 1 10 4Zm-2.3 2.8c-.2 0-.4.1-.6.3-.2.2-.7.7-.7 1.5s.6 1.6.7 1.8c.1.2 1.2 1.9 3 2.6 1.5.6 1.8.5 2.2.5.4 0 1.3-.5 1.5-1 .2-.5.2-.9.1-1-.1-.1-.2-.2-.4-.3l-1.4-.7c-.2-.1-.4-.1-.5.1l-.7.9c-.1.1-.3.1-.4.1-.2-.1-.8-.3-1.5-.9-.6-.5-1-1.1-1.1-1.3-.1-.2 0-.3.1-.4l.3-.4c.1-.1.1-.2.2-.4 0-.1 0-.3-.1-.4l-.6-1.4c-.1-.3-.3-.3-.4-.3h-.5Z" />
                    </svg>
                    {sharingWa ? 'Preparing…' : 'WhatsApp'}
                  </button>
                  </div>
                </div>

                {(canManageVoucher || isMgmt) && (
                  <div className="vd-actionbar__row vd-actionbar__row--danger">
                    <span className="vd-actionbar__label">Status &amp; Destructive</span>
                    <div className="vd-actionbar__group vd-actionbar__group--danger">
                    {canManageVoucher && !v.voided_at && !v.deleted_at && (
                      <button
                        className={`btn-sm vd-action ${v.status === 'Disabled' ? 'vd-action--enable' : 'vd-action--disable'}${voucherActionBusy === v.id ? ' is-busy' : ''}`}
                        disabled={voucherActionBusy === v.id}
                        onClick={() => handleToggleDisable(v)}
                      >
                        <svg viewBox="0 0 20 20" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
                          <path d="M10 2.5v6" />
                          <path d="M5.6 4.7a7 7 0 1 0 8.8 0" />
                        </svg>
                        {voucherActionBusy === v.id ? 'Working…' : v.status === 'Disabled' ? 'Enable' : 'Disable'}
                      </button>
                    )}
                    {isMgmt && (!v.voided_at ? (
                      <button
                        className="btn-sm vd-action vd-action--danger"
                        disabled={voucherActionBusy === v.id}
                        onClick={() => { setVoidMode('void'); setVoidReason(''); setVoidTarget(v); }}
                        title="Nullify this voucher and reverse its sales in full"
                      >
                        <svg viewBox="0 0 20 20" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
                          <circle cx="10" cy="10" r="7" />
                          <path d="M5.5 5.5l9 9" />
                        </svg>
                        Void
                      </button>
                    ) : (
                      <button
                        className="btn-sm vd-action vd-action--enable"
                        disabled={voucherActionBusy === v.id}
                        onClick={() => { setVoidMode('unvoid'); setVoidReason(''); setVoidTarget(v); }}
                        title="Restore this voided voucher and its reversed sales"
                      >
                        <svg viewBox="0 0 20 20" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
                          <path d="M4 9h8a5 5 0 0 1 0 10H7" />
                          <path d="M7 5l-3 4 3 4" />
                        </svg>
                        Unvoid
                      </button>
                    ))}

                    {isMgmt && (v.deleted_at ? (
                      <button className="btn-sm vd-action vd-action--enable" disabled={voucherActionBusy === v.id} onClick={() => handleRestore(v)} title="Restore this archived voucher">
                        <svg viewBox="0 0 20 20" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
                          <path d="M4 9h8a5 5 0 0 1 0 10H7" />
                          <path d="M7 5l-3 4 3 4" />
                        </svg>
                        Restore
                      </button>
                    ) : (
                      <>
                        <button className="btn-sm vd-action" disabled={voucherActionBusy === v.id} onClick={() => handleArchive(v)} title="Soft-delete this voucher (history preserved)">
                          <svg viewBox="0 0 20 20" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
                            <path d="M3 6h14M5 6v11h10V6M8 6V3h4v3" />
                            <path d="M8 9v5M12 9v5" />
                          </svg>
                          Archive
                        </button>
                        <button className="btn-sm vd-action vd-action--danger" onClick={() => setDeleteTarget(v)}>
                          <svg viewBox="0 0 20 20" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
                            <path d="M4 6h12M6 6v11h8V6M8 6V3h4v3" />
                            <path d="M8 9v5M12 9v5" />
                          </svg>
                          Delete
                        </button>
                      </>
                    ))}
                    </div>
                  </div>
                )}
              </div>
            </div>
          </Modal>
        );
      })()}
      {/* ── Renew / Resell (POST /vouchers/:id/renew) ──
          Same PIN, new period, and the payment is written to `sales` as
          sale_type='renewal', so resale revenue counts towards every report. */}
      {renewTarget && (
        <Modal
          open
          onClose={() => { if (!renewSaving) setRenewTarget(null); }}
          title={`Renew / Resell — ${lc(renewTarget.code)}`}
        >
          <div className="holder-capture">
            <p className="holder-capture__lead">
              Issues <strong>{lc(renewTarget.code)}</strong> for another period instead of minting a new PIN.
              The client keeps their code, bound devices stay attached, and this payment is booked as a
              <strong> new sale</strong>.
            </p>

            <label className="holder-capture__label" htmlFor="renew-package">Package</label>
            <select
              id="renew-package"
              className="holder-capture__input"
              value={renewPackageTier}
              onChange={e => applyRenewPackage(e.target.value)}
            >
              <option value="">
                Keep {renewTarget.package_tier ? `${renewTarget.package_tier} (current)` : 'the current package'}
              </option>
              {mintPackages.map(p => (
                <option key={p.tier_name} value={p.tier_name}>
                  {p.display_name || p.tier_name} — ${parseFloat(String(p.price_amount || 0)).toFixed(2)} · {fmtDur(p.duration_min)} · {p.is_uncapped || p.data_limit_gb == null ? 'Unlimited' : `${p.data_limit_gb} GB`} · {p.bandwidth_mbps_up}/{p.bandwidth_mbps_down} Mbps
                </option>
              ))}
            </select>

            {renewSelectedPkg && (
              <>
                <div className="vd-grid" style={{ marginTop: 8 }}>
                  <div className="vd-cell"><span className="vd-label">Speed</span><span className="vd-value">{renewSelectedPkg.bandwidth_mbps_up}/{renewSelectedPkg.bandwidth_mbps_down} Mbps</span></div>
                  <div className="vd-cell"><span className="vd-label">Data quota</span><span className="vd-value">{renewSelectedPkg.is_uncapped || renewSelectedPkg.data_limit_gb == null ? 'Unlimited' : `${renewSelectedPkg.data_limit_gb} GB`}</span></div>
                  <div className="vd-cell"><span className="vd-label">Validity</span><span className="vd-value">{fmtDur(renewSelectedPkg.duration_min)}</span></div>
                  <div className="vd-cell"><span className="vd-label">Price</span><span className="vd-value">${parseFloat(String(renewSelectedPkg.price_amount || 0)).toFixed(2)}</span></div>
                </div>
                <p className="renew-hint">
                  Swaps {renewTarget.package_tier || 'custom'} → {renewSelectedPkg.tier_name}: speed, data quota,
                  validity and device cap are copied onto the voucher. PIN, bound devices and history are untouched.
                </p>
              </>
            )}

            <label className="holder-capture__label" htmlFor="renew-duration">Additional duration (minutes)</label>
            <input
              id="renew-duration"
              className="holder-capture__input"
              type="number"
              min={1}
              max={525600}
              value={renewDuration}
              onChange={e => setRenewDuration(parseInt(e.target.value || '0', 10))}
            />
            <p className="renew-hint">{fmtDur(renewDuration)} of access{renewTarget.expires_at ? ` on top of ${fmtDate(renewTarget.expires_at)}` : ''}</p>

            <label className="holder-capture__label" htmlFor="renew-price">Amount paid (USD) *</label>
            <input
              id="renew-price"
              className="holder-capture__input"
              type="number"
              min="0.01"
              step="0.5"
              inputMode="decimal"
              value={renewPrice}
              onChange={e => setRenewPrice(e.target.value)}
              placeholder="0.00"
              autoFocus
            />

            <label className="holder-capture__label" htmlFor="renew-pay-method">Payment method</label>
            <select
              id="renew-pay-method"
              className="holder-capture__input"
              value={renewPayMethod}
              onChange={e => { setRenewPayMethod(e.target.value); if (e.target.value === 'Cash') setRenewPayRef(''); }}
            >
              {PAYMENT_METHODS.map(m => <option key={m} value={m}>{m}</option>)}
            </select>

            {isRailMethod(renewPayMethod) && (
              <>
                <label className="holder-capture__label" htmlFor="renew-pay-phone">Payer phone (prompt pops here)</label>
                <input
                  id="renew-pay-phone"
                  className="holder-capture__input"
                  value={renewPayPhone}
                  onChange={e => setRenewPayPhone(e.target.value)}
                  placeholder="+263771234567"
                  maxLength={20}
                />
              </>
            )}

            {IS_MOBILE_MONEY(renewPayMethod) && !isRailMethod(renewPayMethod) && (
              <>
                <label className="holder-capture__label" htmlFor="renew-pay-ref">Payment reference</label>
                <input
                  id="renew-pay-ref"
                  className="holder-capture__input"
                  value={renewPayRef}
                  onChange={e => setRenewPayRef(e.target.value)}
                  placeholder="Transaction / approval code"
                  maxLength={64}
                />
              </>
            )}

            <label className="renew-check">
              <input
                type="checkbox"
                checked={renewResetQuota}
                onChange={e => setRenewResetQuota(e.target.checked)}
              />
              <span>Reset the data quota so the new period starts fresh</span>
            </label>
            <p className="renew-hint">Uncheck to carry the client's remaining data over. Redemption uses are always reset.</p>

            {renewError && <p className="holder-capture__error" role="alert">{renewError}</p>}
            <div className="holder-capture__actions">
              <button className="btn-sm" onClick={() => setRenewTarget(null)} disabled={renewSaving}>Cancel</button>
              <button className="btn-action btn-action--download" onClick={submitRenew} disabled={renewSaving}>
                {renewSaving ? 'Recording…' : `Renew for $${(parseFloat(renewPrice) || 0).toFixed(2)}`}
              </button>
            </div>
          </div>
        </Modal>
      )}

      {/* ── Single-voucher action confirm (Disable / Extend / Reset / Archive / Restore) ── */}
      {actionModal && (
        <Modal
          open
          onClose={closeActionModal}
          title={
            actionModal.kind === 'disable'
              ? `${actionModal.voucher.status !== 'Disabled' ? 'Disable' : 'Enable'} ${lc(actionModal.voucher.code)}?`
              : actionModal.kind === 'extend'
                ? `Extend ${lc(actionModal.voucher.code)}`
                : actionModal.kind === 'reset'
                  ? `Reset Ruijie - ${lc(actionModal.voucher.code)}?`
                  : actionModal.kind === 'viewer-reset'
                    ? `Reset /data link - ${lc(actionModal.voucher.code)}?`
                  : actionModal.kind === 'archive'
                    ? `Archive ${lc(actionModal.voucher.code)}?`
                    : `Restore ${lc(actionModal.voucher.code)}?`
          }
        >
          <div className="holder-capture">
            <p className="holder-capture__lead">
              {actionModal.kind === 'disable'
                ? (actionModal.voucher.status !== 'Disabled'
                  ? <>Disable voucher <strong>{lc(actionModal.voucher.code)}</strong>? It can no longer be redeemed — locally or in Ruijie Cloud. You can re-enable it any time.</>
                  : <>Re-enable voucher <strong>{lc(actionModal.voucher.code)}</strong>? It becomes redeemable again.</>)
                : actionModal.kind === 'extend'
                  ? <>Extend validity of <strong>{lc(actionModal.voucher.code)}</strong>. The extension adds to the current expiry when it is still in the future.</>
                  : actionModal.kind === 'reset'
                    ? <>Reset voucher <strong>{lc(actionModal.voucher.code)}</strong> in Ruijie Cloud? This clears its cloud usage and expiry counters so the same PIN can be redeemed again. Local sales history is not changed.</>
                    : actionModal.kind === 'viewer-reset'
                      ? <>Reset the <strong>/data portal device link</strong> for <strong>{lc(actionModal.voucher.code)}</strong>? The customer&apos;s current viewer device will lose access to usage details, and the next device to open this PIN on /data will be linked automatically. This reset is recorded in the audit log.</>
                    : actionModal.kind === 'archive'
                      ? <>Archive voucher <strong>{lc(actionModal.voucher.code)}</strong>? It will be soft-deleted (disabled + hidden from working lists). Redemption history is preserved and it stays traceable under the Archived filter.</>
                      : <>Restore archived voucher <strong>{lc(actionModal.voucher.code)}</strong>? It becomes redeemable again{actionModal.voucher.voided_at ? ' once unvoided (it stays voided/disabled until then)' : ''}.</>}
            </p>
            {actionModal.kind === 'extend' && (
              <>
                <label className="holder-capture__label" htmlFor="vd-extend-minutes">Extend by (minutes)</label>
                <input
                  id="vd-extend-minutes"
                  aria-label="Extension minutes"
                  type="number"
                  min={1}
                  max={525600}
                  className="holder-capture__input"
                  value={actionModal.minutes ?? '1440'}
                  onChange={e => setActionModal({ ...actionModal, minutes: e.target.value })}
                  disabled={!!voucherActionBusy}
                />
                <div className="extend-presets">
                  {[{ m: '60', l: '1 hour' }, { m: '1440', l: '1 day' }, { m: '10080', l: '1 week' }, { m: '43200', l: '30 days' }].map(p => (
                    <button
                      key={p.m}
                      type="button"
                      className={`btn-sm${actionModal.minutes === p.m ? ' btn-primary' : ''}`}
                      onClick={() => setActionModal({ ...actionModal, minutes: p.m })}
                      disabled={!!voucherActionBusy}
                    >
                      {p.l}
                    </button>
                  ))}
                </div>
                {actionError && <p className="holder-capture__error" role="alert">{actionError}</p>}
              </>
            )}
            <div className="holder-capture__actions">
              <button className="btn-sm" onClick={closeActionModal} disabled={!!voucherActionBusy}>Keep voucher</button>
              <button
                className={`btn-sm ${actionModal.kind === 'disable' && actionModal.voucher.status !== 'Disabled' ? 'btn-danger' : actionModal.kind === 'archive' ? 'btn-danger' : 'btn-primary'}`}
                onClick={() => void confirmAction()}
                disabled={!!voucherActionBusy}
              >
                {voucherActionBusy
                  ? 'Working…'
                  : actionModal.kind === 'disable'
                    ? (actionModal.voucher.status !== 'Disabled' ? 'Disable' : 'Enable')
                    : actionModal.kind === 'extend'
                      ? 'Extend validity'
                      : actionModal.kind === 'reset'
                        ? 'Reset Ruijie'
                        : actionModal.kind === 'viewer-reset'
                          ? 'Reset /data link'
                        : actionModal.kind === 'archive'
                          ? 'Archive voucher'
                          : 'Restore voucher'}
              </button>
            </div>
          </div>
        </Modal>
      )}

      {/* ── Bulk actions over marked rows (Void / Archive / Delete) ── */}
      {bulkAction && (
        <Modal
          open
          onClose={() => { if (!bulkBusy) setBulkAction(null); }}
          title={bulkAction.kind === 'void' ? `Void ${selectedVouchers.length} voucher(s)?` : bulkAction.kind === 'archive' ? `Archive ${selectedVouchers.length} voucher(s)?` : `Delete ${selectedVouchers.length} voucher(s)?`}
        >
          <div className="holder-capture">
            <p className="holder-capture__lead">
              {bulkAction.kind === 'void'
                ? <>This <strong>nullifies {selectedVouchers.length} voucher(s)</strong>: disabled locally and in Ruijie Cloud, live sessions ended, and <strong>every recorded sale reversed in full</strong> (including handed-over amounts). Each voucher can be unvoided individually later.</>
                : bulkAction.kind === 'archive'
                  ? <>This <strong>archives {selectedVouchers.length} voucher(s)</strong>: soft-deleted (disabled + hidden from working lists). History is preserved — find them under the Archived filter and restore any time. Sales are <strong>not</strong> reversed; use Void for that.</>
                  : <>This <strong>deletes {selectedVouchers.length} voucher(s)</strong>: soft-deleted and hidden from working lists (restorable from the Archived filter). Sales are <strong>not</strong> reversed — use Void to reverse the money.</>}
            </p>
            {bulkAction.kind === 'void' && (
              <div className="auth-field">
                <label>Void reason (required)</label>
                <input
                  value={bulkReason}
                  onChange={e => setBulkReason(e.target.value)}
                  placeholder="e.g. Batch sold at wrong price, fraud"
                  disabled={bulkBusy}
                />
              </div>
            )}
            <div className="holder-capture__actions">
              <button className="btn-sm" onClick={() => { if (!bulkBusy) setBulkAction(null); }} disabled={bulkBusy}>Keep vouchers</button>
              <button
                className={`btn-sm ${bulkAction.kind === 'archive' ? 'btn-primary' : 'btn-danger'}`}
                onClick={() => void confirmBulkAction()}
                disabled={bulkBusy || (bulkAction.kind === 'void' && bulkReason.trim().length < 3)}
              >
                {bulkBusy
                  ? `Working ${bulkProgress}/${selectedVouchers.length}…`
                  : bulkAction.kind === 'void'
                    ? `Void ${selectedVouchers.length} voucher(s)`
                    : bulkAction.kind === 'archive'
                      ? `Archive ${selectedVouchers.length} voucher(s)`
                      : `Delete ${selectedVouchers.length} voucher(s)`}
              </button>
            </div>
          </div>
        </Modal>
      )}

      {/* ── Mobile-money pending payment — PIN released only on confirmation ── */}
      {pendingPay && (
        <Modal open onClose={() => void cancelPendingPay()} title="Waiting for payment">
          <div className="holder-capture" style={{ textAlign: 'center' }}>
            <p className="holder-capture__lead">
              Check the client's <strong>{pendingPay.railLabel}</strong> phone — approve the payment prompt to release the voucher PIN.
            </p>
            {pendingPay.referenceNumber && <p className="hint">Reference: {pendingPay.referenceNumber}</p>}
            {pendingPayError && <div className="form-status form-status--error" style={{ marginTop: 10 }}>{pendingPayError}</div>}
            <div className="holder-capture__actions" style={{ justifyContent: 'center', marginTop: 14 }}>
              {pendingPay.redirectUrl && (
                <button className="btn-sm btn-primary" onClick={() => { if (pendingPay.redirectUrl) window.open(pendingPay.redirectUrl, '_blank', 'noopener'); }}>
                  Open payment page
                </button>
              )}
              <button className="btn-sm" onClick={() => void cancelPendingPay()} disabled={pendingPayBusy}>
                {pendingPayBusy ? 'Cancelling…' : 'Cancel payment'}
              </button>
            </div>
            <p className="hint" style={{ marginTop: 10 }}>
              The voucher stays disabled until Pesepay confirms payment. Keep this window open — the PIN appears here automatically.
            </p>
          </div>
        </Modal>
      )}

      {/* ── Void / unvoid (POST /vouchers/:id/void|unvoid) — nullify + full sale reversal ── */}
      {voidTarget && (
        <Modal
          open
          onClose={() => { if (!voidBusy) { setVoidTarget(null); setVoidReason(''); } }}
          title={voidMode === 'void' ? `Void ${lc(voidTarget.code)}?` : `Unvoid ${lc(voidTarget.code)}?`}
        >
          <div className="holder-capture">
            <p className="holder-capture__lead">
              {voidMode === 'void' ? (
                <>This <strong>nullifies</strong> <strong>{lc(voidTarget.code)}</strong>: disabled here and in Ruijie Cloud,
                live sessions ended, device bindings released, and <strong>every recorded sale reversed in full</strong> —
                including handed-over amounts, which come back out of their cash handovers. A Manager/CEO can unvoid it later.</>
              ) : (
                <>This <strong>restores</strong> <strong>{lc(voidTarget.code)}</strong>: re-enabled here and in Ruijie Cloud,
                and its reversed sales and handover totals are put back. Customers must sign in again — old sessions are not restored.</>
              )}
            </p>
            <div className="auth-field">
              <label>{voidMode === 'void' ? 'Void reason (required)' : 'Reason (optional)'}</label>
              <input
                value={voidReason}
                onChange={e => setVoidReason(e.target.value)}
                placeholder="e.g. Sold at wrong price, duplicate, fraud"
                disabled={voidBusy}
              />
            </div>
            <div className="holder-capture__actions">
              <button className="btn-sm" onClick={() => { setVoidTarget(null); setVoidReason(''); }} disabled={voidBusy}>Keep voucher</button>
              <button
                className={voidMode === 'void' ? 'btn-sm btn-danger' : 'btn-sm btn-primary'}
                onClick={voidMode === 'void' ? confirmVoid : confirmUnvoid}
                disabled={voidBusy || (voidMode === 'void' && voidReason.trim().length < 3)}
              >
                {voidBusy ? 'Working…' : voidMode === 'void' ? 'Void voucher' : 'Unvoid voucher'}
              </button>
            </div>
          </div>
        </Modal>
      )}

      {/* ── Delete (DELETE /vouchers/:id) — soft delete, reverses nothing ── */}
      {deleteTarget && (
        <Modal
          open
          onClose={() => { if (!deleteBusy) setDeleteTarget(null); }}
          title={`Delete ${lc(deleteTarget.code)}?`}
        >
          <div className="holder-capture">
            <p className="holder-capture__lead">
              This <strong>soft-deletes</strong> <strong>{lc(deleteTarget.code)}</strong> and disables it so the code
              can no longer be redeemed. Redemption and device history are kept, but the voucher will no longer appear
              in your active lists.
            </p>
            <p className="holder-capture__lead">
              Already received money for it? Use <strong>Renew / Resell</strong> instead — that re-arms the same PIN
              and records the payment.
            </p>
            <div className="holder-capture__actions">
              <button className="btn-sm" onClick={() => setDeleteTarget(null)} disabled={deleteBusy}>Keep voucher</button>
              <button
                className="btn-sm btn-danger"
                onClick={confirmDelete}
                disabled={deleteBusy}
              >
                {deleteBusy ? 'Deleting…' : 'Delete permanently'}
              </button>
            </div>
          </div>
        </Modal>
      )}
    </div>
  );
}
