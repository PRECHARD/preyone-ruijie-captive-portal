import axios from 'axios';
import { attachRuijieQuotaGuard } from './ruijieRateLimiter';
import {
  getAllRuijieVouchers,
  isRuijieCloudConfigured,
  RuijieApiError,
  withTokenRefresh,
  type RuijieVoucher,
} from './ruijieCloud';
import { getRuijieRoster } from './ruijieRoster';

/**
 * Ruijie Cloud console voucher administration.
 *
 * The public Open API (`/service/api/open/auth/voucher/*`) only supports
 * create and getList. The Cloud console itself updates, resets and disables
 * vouchers through these internal endpoints, and they accept the same
 * `access_token` the Open API uses:
 *
 *   POST /service/api/intlSamVoucher/voucher/update
 *   POST /service/api/intlSamVoucher/voucher/reset
 *   POST /service/api/intlSamVoucher/voucher/disableChanges
 *
 * `voucher/update` is a full-record update: the console sends the row it got
 * from getList plus edits. We do the same, carrying the remote record forward
 * so unchanged fields (comment, nameRef, limits, MAC binding) are preserved.
 */

const WEB_UPDATE_URL = '/service/api/intlSamVoucher/voucher/update';
const WEB_RESET_URL = '/service/api/intlSamVoucher/voucher/reset';
const WEB_DISABLE_URL = '/service/api/intlSamVoucher/voucher/disableChanges';

function baseUrl(): string {
  return (process.env.RUIJIE_CLOUD_BASE_URL || 'https://cloud.ruijienetworks.com').replace(/\/$/, '');
}

function groupId(): string {
  return process.env.RUIJIE_CLOUD_GROUP_ID || '';
}

function webClient() {
  return attachRuijieQuotaGuard(
    axios.create({
      baseURL: baseUrl(),
      timeout: 20_000,
      headers: { 'Content-Type': 'application/json' },
    })
  );
}

function assertOk(payload: unknown, context: string): asserts payload is Record<string, any> {
  const body = payload as Record<string, any> | null;
  if (!body || typeof body !== 'object' || body.code !== 0) {
    const msg = body?.msg || body?.message || body?.errorReason || 'Unknown Ruijie API error';
    throw new RuijieApiError(body?.code ?? 'unknown', `${context}: ${msg}`);
  }
  // Some console endpoints wrap the real result in voucherData.
  const inner = body.voucherData as Record<string, any> | undefined;
  if (inner && typeof inner === 'object' && inner.code != null && inner.code !== 0) {
    throw new RuijieApiError(inner.code, `${context}: ${inner.msg || inner.message || 'voucherData error'}`);
  }
}

/** Locate the live cloud record for a local voucher PIN. */
export async function findRuijieVoucherByCode(code: string): Promise<RuijieVoucher | null> {
  if (!isRuijieCloudConfigured()) return null;
  const needle = String(code || '').trim().toLowerCase();
  if (!needle) return null;
  const matches = (v: RuijieVoucher) =>
    String(v.voucherCode || v.codeNo || '').trim().toLowerCase() === needle;

  // Prefer the shared roster cache; it is one request every two minutes for
  // the whole console. A cached record from before this feature may lack the
  // console UUID, so fall through to a direct page walk in that case.
  try {
    const roster = await getRuijieRoster();
    const hit = roster.vouchers.find(matches);
    if (hit?.uuid && hit.tenantId) return hit;
  } catch {
    // Roster unavailable — the direct walk below is the fallback.
  }

  try {
    const all = await getAllRuijieVouchers({ pageSize: 200 });
    return all.find(matches) ?? null;
  } catch {
    return null;
  }
}

export interface RuijieVoucherPatch {
  /** Clear used quota/time/count so the renewed PIN is usable again. */
  resetUsage?: boolean;
  /** Reset when the cloud copy is expired or depleted, even if resetUsage was not set. */
  resetIfExpired?: boolean;
  /** Toggle the cloud disable flag to this value. */
  disabled?: boolean;
  /** Package-swap policy fields. Omit to keep the remote record unchanged. */
  userGroupId?: string | number;
  profileId?: string;
  timePeriodMin?: number;
  quotaMb?: number;
  maxClients?: number;
  downloadRateLimit?: number;
  uploadRateLimit?: number;
  /** Holder metadata (stored by Ruijie console voucher API). */
  firstName?: string;
  lastName?: string;
  phone?: string;
}

export interface RuijieVoucherSyncResult {
  synced: boolean;
  skipped: boolean;
  reason?: string;
  updated: boolean;
  reset: boolean;
  disabled: boolean;
}

function cleanBody(body: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(Object.entries(body).filter(([, value]) => value !== undefined && value !== null));
}

/** The cloud says the code is no longer usable until it is reset/re-armed. */
export function isRuijieVoucherExpiredOrDepleted(remote: RuijieVoucher, now = Date.now()): boolean {
  if (remote.expiryTime != null && remote.expiryTime <= now) return true;
  const quota = Number(remote.quotaMb ?? 0);
  const used = Number(remote.usedQuotaMb ?? 0);
  if (quota > 0 && used >= quota) return true;
  const status = String(remote.status ?? '').trim();
  return status === '3'; // cloud status 3 = expired
}

/** Reset cloud usage/expiry so the same PIN can be redeemed again. */
export async function resetRuijieVoucherUsage(remote: RuijieVoucher): Promise<void> {
  if (!remote.uuid) throw new RuijieApiError('config', 'Ruijie voucher UUID is missing');
  const gid = groupId();
  if (!gid) throw new RuijieApiError('config', 'RUIJIE_CLOUD_GROUP_ID is not configured');
  try {
    await postVoucherAction(
      WEB_RESET_URL,
      { group_id: gid },
      {
        recordList: [remote.uuid],
        voucherCode: remote.voucherCode || remote.codeNo,
      },
      `voucher/reset ${remote.voucherCode || remote.codeNo}`
    );
  } catch (err) {
    // The console returns a business error when the voucher is already in the
    // unused state. That is the desired end state for renewal/recovery, so it
    // is idempotent success rather than a failed sync.
    if (
      err instanceof RuijieApiError &&
      /no need reset|not used status|already.*unused/i.test(err.message)
    ) {
      return;
    }
    throw err;
  }
}

async function postVoucherAction(
  path: string,
  query: Record<string, string>,
  body: Record<string, unknown>,
  context: string
): Promise<void> {
  await withTokenRefresh(async (accessToken) => {
    const params = new URLSearchParams({ ...query, access_token: accessToken });
    const res = await webClient().post(`${path}?${params.toString()}`, body);
    assertOk(res.data, context);
  });
}

/** Update the cloud record, then reset/enable it as requested. */
export async function syncRuijieVoucher(
  remote: RuijieVoucher,
  patch: RuijieVoucherPatch
): Promise<RuijieVoucherSyncResult> {
  const result: RuijieVoucherSyncResult = {
    synced: true,
    skipped: false,
    updated: false,
    reset: false,
    disabled: false,
  };

  if (!remote.uuid) {
    return { ...result, synced: false, skipped: true, reason: 'remote_uuid_missing' };
  }
  if (!remote.tenantId) {
    return { ...result, synced: false, skipped: true, reason: 'remote_tenant_missing' };
  }

  const gid = groupId();
  if (!gid) {
    return { ...result, synced: false, skipped: true, reason: 'ruijie_group_not_configured' };
  }

  // The cloud console's edit endpoint only accepts editable policy fields.
  // Expiry is derived from the profile/period and is re-armed by `reset`, not
  // by writing an expiry timestamp. Only call update when a package swap or
  // holder metadata changes.
  const policyChanged =
    patch.userGroupId !== undefined ||
    patch.profileId !== undefined ||
    patch.timePeriodMin !== undefined ||
    patch.quotaMb !== undefined ||
    patch.maxClients !== undefined ||
    patch.downloadRateLimit !== undefined ||
    patch.uploadRateLimit !== undefined ||
    patch.firstName !== undefined ||
    patch.lastName !== undefined ||
    patch.phone !== undefined;

  if (policyChanged) {
    const body = cleanBody({
      uuid: remote.uuid,
      voucherCode: remote.voucherCode || remote.codeNo,
      tenantId: remote.tenantId,
      groupId: Number(gid),
      userGroupId:
        patch.userGroupId != null
          ? Number(patch.userGroupId)
          : remote.userGroupId != null
            ? Number(remote.userGroupId)
            : undefined,
      profileId: patch.profileId ?? remote.profileId,
      nameRef: remote.nameRef,
      timePeriod: patch.timePeriodMin ?? remote.timePeriodMin,
      quota: patch.quotaMb ?? remote.quotaMb,
      maxClients: patch.maxClients ?? remote.maxClients,
      downloadRateLimit: patch.downloadRateLimit ?? remote.downloadRateLimit,
      uploadRateLimit: patch.uploadRateLimit ?? remote.uploadRateLimit,
      bindMac: remote.bindMac,
      packagePrice: remote.packagePrice,
      packageName: remote.packageName,
      userGroupName: remote.userGroupName,
      comment: remote.comment,
      disableStatus: remote.disableStatus,
      limitClients: remote.limitClients,
      firstName: patch.firstName ?? remote.firstName,
      lastName: patch.lastName ?? remote.lastName,
      phone: patch.phone ?? remote.phone,
    });
    await postVoucherAction(
      WEB_UPDATE_URL,
      { tenantId: remote.tenantId, groupId: gid, group_id: gid },
      body,
      `voucher/update ${remote.voucherCode || remote.codeNo}`
    );
    result.updated = true;
  }

  if (patch.resetUsage || (patch.resetIfExpired && isRuijieVoucherExpiredOrDepleted(remote))) {
    await resetRuijieVoucherUsage(remote);
    result.reset = true;
  }

  const wantDisabled = patch.disabled;
  const isDisabled = Number(remote.disableStatus ?? 0) !== 0;
  if (wantDisabled !== undefined && wantDisabled !== isDisabled) {
    // The console endpoint toggles the flag; it takes no explicit value.
    await postVoucherAction(
      WEB_DISABLE_URL,
      { groupId: gid },
      { recordList: [remote.uuid] },
      `voucher/disableChanges ${remote.voucherCode || remote.codeNo}`
    );
    result.disabled = true;
  }

  return result;
}
