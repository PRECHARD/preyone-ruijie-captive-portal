import axios from 'axios';
import { attachRuijieQuotaGuard } from './ruijieRateLimiter';
import {
  RuijieApiError,
  RATE_LIMIT_CODE,
  isRateLimitError,
  isLocalQuotaError,
} from './ruijieErrors';

// Re-exported so every existing `from '../services/ruijieCloud'` import of the
// error vocabulary keeps working unchanged.
export { RuijieApiError, RATE_LIMIT_CODE, isRateLimitError, isLocalQuotaError };

// Derived from axios.create() rather than importing the named `AxiosInstance`
// type: under this project's commonjs/node10 resolution the named export
// resolves to a namespace and cannot be used as a type. `axios.create()`
// already returns AxiosInstance, so this is the same type with no cast.
type AxiosInstance = ReturnType<typeof axios.create>;

const RUIJIE_BASE_URL = 'https://cloud.ruijienetworks.com';
const ACCESS_TOKEN_URL = '/service/api/oauth20/client/access_token';
const USERGROUP_LIST_URL = '/service/api/intl/usergroup/list';
// Package ΓåÆ Ruijie User Group auto-provisioning. The path mirrors the Ruijie
// Cloud console's own user-group config screen and is overridable so a tenant
// whose API surface differs can be pointed at the right endpoint without a
// code change. The caller (ruijieUserGroups.ts) always degrades to the local
// cache when this route rejects or throttles.
const USERGROUP_CONFIG_URL =
  process.env.RUIJIE_USERGROUP_CONFIG_PATH || '/service/api/intl/usergroup/config_group_userManagement_menu';
const VOUCHER_CREATE_URL = '/service/api/open/auth/voucher/create';
const VOUCHER_GET_LIST_URL = '/service/api/open/auth/voucher/getList';
// Post-redemption MAC authorisation ("unblock this device now"). Best-effort
// only: the gateway still authorises through ext_login/RADIUS, so a tenant that
// does not expose this route (or is out of quota) must never fail a redemption.
// Overridable so a different API surface needs no code change.
const CLIENT_AUTHORIZE_URL =
  process.env.RUIJIE_AUTHORIZE_PATH || '/service/api/open/auth/authorize';

const TOKEN_TTL_MS = 50 * 60 * 1000;

const AUTH_ERROR_CODES = [4010, 4011, 4013];

// Ruijie returns HTTP 200 { code: 3, msg: "Login timeout" } when the cached
// access token has expired server-side (observed 2026-10-08 on voucher/create).
// code=3 alone is too generic to force-refresh on, so also require the message.
const AUTH_ERROR_MESSAGE = /login timeout/i;

function isAuthError(err: unknown): err is RuijieApiError {
  if (!(err instanceof RuijieApiError)) return false;
  return AUTH_ERROR_CODES.includes(Number(err.code)) || AUTH_ERROR_MESSAGE.test(err.message);
}

// Writes (voucher minting) are user-initiated, so they are retried briefly
// before giving up: the quota window often frees within a couple of seconds.
const CREATE_RATE_LIMIT_RETRY_MS = [1200, 3500];

async function withRateLimitRetry<T>(fn: () => Promise<T>): Promise<T> {
  let attempt = 0;
  for (;;) {
    try {
      return await fn();
    } catch (err) {
      if (!isRateLimitError(err) || attempt >= CREATE_RATE_LIMIT_RETRY_MS.length) throw err;
      const delay = CREATE_RATE_LIMIT_RETRY_MS[attempt] + Math.floor(Math.random() * 300);
      attempt += 1;
      await new Promise((resolve) => setTimeout(resolve, delay));
    }
  }
}

// Reads (roster pulls) are cached upstream (see ruijieRoster.ts). Once Ruijie
// says "Too many requests" the whole worker stops reading for a cooldown, so
// background sweeps cannot keep the quota pinned at zero.
const READ_COOLDOWN_MS = (() => {
  const parsed = Number(process.env.RUIJIE_READ_COOLDOWN_MS ?? 60_000);
  return Number.isFinite(parsed) && parsed >= 5_000 ? parsed : 60_000;
})();
let readCooldownUntil = 0;

export function ruijieReadCooldownMsRemaining(): number {
  return Math.max(0, readCooldownUntil - Date.now());
}

export interface RuijieUserGroup {
  id: string;
  name: string;
  authProfileId: string;
  timePeriodMin?: number;
  quotaMb?: number;
  noOfDevice?: number;
  rateLimitKbps?: number;
  bindMac?: number;
  comment?: string;
  groupId?: string;
}

export interface RuijieVoucher {
  codeNo: string;
  voucherCode?: string;
  /** Internal cloud UUID. Required by the console's update/reset/disable APIs. */
  uuid?: string;
  tenantId?: string;
  expiryTime?: number;
  profile?: string;
  profileId?: string;
  userGroupId?: string;
  userGroupName?: string;
  nameRef?: string;
  status?: string;
  comment?: string;
  packagePrice?: number;
  downloadRateLimit?: number;
  uploadRateLimit?: number;
  bindMac?: number;
  limitClients?: number;
  createTime?: number;
  // ΓöÇΓöÇ Accounting (verified live 2026-10-15) ΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇΓöÇ
  // quota/usedQuota are MEGABYTES (quota: 5120 == 5 GB preLite_Daily),
  // usedTime is minutes of accumulated login time, loginTime is epoch-ms of
  // the most recent login, currentClients is how many devices are on the
  // voucher right now, disableStatus is 0 while the voucher is usable.
  // These are keyed by the voucher CODE itself ΓÇö the gateway enforces the
  // bundle against exactly these counters.
  quotaMb?: number;
  usedQuotaMb?: number;
  usedTimeMin?: number;
  usedCount?: number;
  timePeriodMin?: number;
  loginTime?: number;
  firstUseTime?: number;
  currentClients?: number;
  maxClients?: number;
  onlineStatus?: boolean | number | string;
  packageName?: string;
  disableStatus?: number;
  /** Holder metadata (stored by Ruijie console voucher API). */
  firstName?: string;
  lastName?: string;
  phone?: string;
  email?: string;
}

function toNum(v: unknown): number | undefined {
  if (v == null || v === '') return undefined;
  const n = Number(v);
  return Number.isFinite(n) ? n : undefined;
}

let cachedToken: { accessToken: string; expiresAt: number } | null = null;

export function resetRuijieCloudCache(): void {
  cachedToken = null;
  readCooldownUntil = 0;
}

export function isRuijieCloudConfigured(): boolean {
  return Boolean(
    process.env.RUIJIE_CLOUD_APPID &&
    process.env.RUIJIE_CLOUD_SECRET &&
    process.env.RUIJIE_CLOUD_GROUP_ID
  );
}

function getConfig() {
  return {
    appid: process.env.RUIJIE_CLOUD_APPID || '',
    secret: process.env.RUIJIE_CLOUD_SECRET || '',
    groupId: process.env.RUIJIE_CLOUD_GROUP_ID || '',
    token: process.env.RUIJIE_CLOUD_TOKEN || '',
    baseUrl: process.env.RUIJIE_CLOUD_BASE_URL || RUIJIE_BASE_URL,
  };
}

function client(): AxiosInstance {
  // Every outbound call (token exchange included) is metered by the cluster-wide
  // quota guard before it leaves the process ΓÇö see ruijieRateLimiter.ts.
  return attachRuijieQuotaGuard(axios.create({
    baseURL: getConfig().baseUrl,
    timeout: 15000,
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
  }));
}

function failIfNotZero(payload: unknown, context: string): asserts payload is { [k: string]: any } {
  const body = payload as { [k: string]: any };
  if (!body || typeof body !== 'object' || body.code !== 0) {
    const msg = body?.msg || body?.message || body?.errorReason || 'Unknown Ruijie API error';
    throw new RuijieApiError(body?.code ?? 'unknown', `${context}: ${msg}`);
  }
}

// Ruijie returns expiryTime either as a numeric epoch-ms string (getList) or as a
// "YYYY-MM-DD HH:mm:ss" string (create). Normalize both to epoch-ms; return
// undefined for anything unparseable so callers store NULL instead of NaN
// (ruijie_expiry is a BIGINT column ΓÇö inserting NaN would error).
function parseExpiry(value: unknown): number | undefined {
  if (value == null) return undefined;
  if (typeof value === 'number') return Number.isFinite(value) ? value : undefined;
  const raw = String(value).trim();
  if (!raw) return undefined;
  if (/^\d+$/.test(raw)) return Number(raw);
  const parsed = Date.parse(raw.replace(' ', 'T') + (raw.includes('T') ? '' : 'Z'));
  return Number.isNaN(parsed) ? undefined : parsed;
}

export async function getRuijieAccessToken(
  forceRefresh = false,
  opts: { background?: boolean } = {}
): Promise<string> {
  if (!forceRefresh && cachedToken && cachedToken.expiresAt > Date.now()) {
    return cachedToken.accessToken;
  }
  const cfg = getConfig();
  if (!cfg.appid || !cfg.secret) throw new RuijieApiError('config', 'RUIJIE_CLOUD_APPID/RUIJIE_CLOUD_SECRET not configured');

  const requestConfig: Record<string, unknown> = { headers: { 'Content-Type': 'application/json' } };
  if (opts.background) requestConfig.ruijieBackground = true;
  const res = await client().post(
    `${ACCESS_TOKEN_URL}?token=${encodeURIComponent(cfg.token)}`,
    { appid: cfg.appid, secret: cfg.secret },
    requestConfig as any
  );
  const data = res.data as { code?: number; msg?: string; accessToken?: string; access_token?: string };
  failIfNotZero(res.data, `access_token (appid=${cfg.appid}) -> HTTP ${res.status}`);
  const accessToken = data.accessToken || data.access_token;
  if (!accessToken) throw new RuijieApiError('no_token', 'Ruijie access_token missing from response');
  cachedToken = { accessToken, expiresAt: Date.now() + TOKEN_TTL_MS };
  return accessToken;
}

export async function withTokenRefresh<T>(
  fn: (accessToken: string) => Promise<T>,
  opts: { background?: boolean } = {}
): Promise<T> {
  try {
    const token = await getRuijieAccessToken(false, opts);
    return await fn(token);
  } catch (err) {
    if (isAuthError(err)) {
      const fresh = await getRuijieAccessToken(true, opts);
      return await fn(fresh);
    }
    throw err;
  }
}

function resolveVoucherData(payload: unknown): { [k: string]: any } | null {
  const body = payload as { [k: string]: any };
  if (!body || typeof body !== 'object') return null;
  for (const probe of [body.voucherData, body.data?.voucherData, body.data?.data?.voucherData, body.data]) {
    if (probe && typeof probe === 'object') return probe;
  }
  return null;
}

export async function getRuijieUserGroups(): Promise<RuijieUserGroup[]> {
  return withTokenRefresh(async (accessToken) => {
    const cfg = getConfig();
    const res = await client().get(
      `${USERGROUP_LIST_URL}/${cfg.groupId}?pageIndex=0&pageSize=1000&access_token=${encodeURIComponent(accessToken)}`
    );
    failIfNotZero(res.data, `usergroup/list (groupId=${cfg.groupId}) -> HTTP ${res.status}`);
    const data = res.data.data as { [k: string]: any } | any[];
    const list = Array.isArray(data) ? data : data?.list ?? data?.userGroupList ?? [];
    if (!Array.isArray(list)) throw new RuijieApiError('bad_shape', 'Ruijie usergroup list returned no array');
    return list.map((g: any) => ({
      id: String(g.id),
      name: String(g.name || g.userGroupName || g.groupName || ''),
      authProfileId: String(g.authProfileId || g.authprofile || g.profile || ''),
      timePeriodMin: g.timePeriod != null ? Number(g.timePeriod) : g.timePeriodMin != null ? Number(g.timePeriodMin) : undefined,
      quotaMb: g.quota != null ? Number(g.quota) : g.quotaMb != null ? Number(g.quotaMb) : undefined,
      noOfDevice: g.noOfDevice != null ? Number(g.noOfDevice) : g.deviceLimit != null ? Number(g.deviceLimit) : undefined,
      rateLimitKbps: g.downloadRateLimit != null ? Number(g.downloadRateLimit) : g.rateLimit != null ? Number(g.rateLimit) : g.rateLimitKbps != null ? Number(g.rateLimitKbps) : undefined,
      bindMac: g.bindMac != null ? Number(g.bindMac) : undefined,
      comment: g.comment != null ? String(g.comment) : undefined,
      groupId: g.groupId != null ? String(g.groupId) : undefined,
    }));
  });
}

export interface RuijieUserGroupPolicy {
  /** User group name shown in the Ruijie Cloud console. */
  name: string;
  comment?: string;
  timePeriodMin?: number | null;
  /** Megabytes; 0/null means unlimited. */
  quotaMb?: number | null;
  noOfDevice?: number | null;
  rateLimitKbpsUp?: number | null;
  rateLimitKbpsDown?: number | null;
}

export interface UpsertedRuijieUserGroup {
  id?: string;
  policy: RuijieUserGroupPolicy;
}

/**
 * Create or update the Ruijie Cloud User Group that backs a package.
 *
 * Ruijie keys user groups by the group name inside the tenant, so the call is
 * an upsert: sending the same `name` with a new policy updates the existing
 * group instead of creating a duplicate. The returned id is cached by the
 * caller; when Ruijie omits it the local row keeps its previous value.
 */
export async function upsertRuijieUserGroup(
  policy: RuijieUserGroupPolicy
): Promise<UpsertedRuijieUserGroup> {
  if (!policy.name) throw new RuijieApiError('config', 'Ruijie user group needs a name');
  return withTokenRefresh(async (accessToken) => {
    const cfg = getConfig();
    const res = await client().post(
      `${USERGROUP_CONFIG_URL}/${cfg.groupId}?access_token=${encodeURIComponent(accessToken)}`,
      {
        groupId: cfg.groupId,
        name: policy.name,
        comment: (policy.comment || policy.name).slice(0, 50),
        timePeriod: policy.timePeriodMin ?? null,
        quota: policy.quotaMb ?? 0,
        noOfDevice: policy.noOfDevice ?? 1,
        upRateLimit: policy.rateLimitKbpsUp ?? 0,
        downloadRateLimit: policy.rateLimitKbpsDown ?? 0,
        bindMac: 0,
      },
      { headers: { 'Content-Type': 'application/json' } }
    );
    failIfNotZero(
      res.data,
      `usergroup/config_group_userManagement_menu (groupId=${cfg.groupId}) -> HTTP ${res.status}`
    );
    const data = (res.data as { [k: string]: any })?.data ?? {};
    const id = data.id ?? data.userGroupId ?? data.groupId;
    return { id: id != null ? String(id) : undefined, policy };
  });
}

export interface CreateRuijieVoucherInput {
  profile: string;
  userGroupId: string;
  comment?: string;
  /** Per-request timeout. The default axios client timeout is 15s. */
  timeoutMs?: number;
  /** Voucher holder first name (Ruijie console field, max 60 chars). */
  firstName?: string;
  /** Voucher holder last name (Ruijie console field, max 60 chars). */
  lastName?: string;
  /** Voucher holder phone (Ruijie console field, numeric, max 25 chars). */
  phone?: string;
}

export async function createRuijieVoucher(input: CreateRuijieVoucherInput): Promise<RuijieVoucher> {
  if (!input.profile || !input.userGroupId) {
    throw new RuijieApiError('config', `No Ruijie profile mapping for package`);
  }
  return withRateLimitRetry(() => withTokenRefresh(async (accessToken) => {
    const cfg = getConfig();
    const comment = (input.comment || '').slice(0, 50);
    const firstName = input.firstName?.trim().slice(0, 60) || undefined;
    const lastName = input.lastName?.trim().slice(0, 60) || undefined;
    const phone = input.phone?.replace(/\D+/g, '').slice(0, 25) || undefined;
    const res = await client().post(
      `${VOUCHER_CREATE_URL}/${cfg.groupId}?access_token=${encodeURIComponent(accessToken)}`,
      {
        quantity: 1,
        profile: input.profile,
        userGroupId: input.userGroupId,
        comment,
        // Numeric 6-digit PINs (Ruijie createCodeType 3). Existing alphanumeric
        // vouchers remain redeemable because auth stores/looks up code strings.
        createCodeType: '3',
        codeSize: 6,
        ...(firstName ? { firstName } : {}),
        ...(lastName ? { lastName } : {}),
        ...(phone ? { phone } : {}),
      },
      {
        headers: { 'Content-Type': 'application/json' },
        ...(input.timeoutMs != null ? { timeout: input.timeoutMs } : {}),
      }
    );
    failIfNotZero(res.data, `voucher/create (groupId=${cfg.groupId}) -> HTTP ${res.status}`);
    const vd = resolveVoucherData(res.data);
    if (!vd || vd.code !== 0) {
      const msg = vd?.msg || vd?.message || 'Ruijie voucherData.code was not 0';
      throw new RuijieApiError(vd?.code ?? 'voucher_data', `voucher/create inner envelope failed: ${msg}`);
    }
    const entry = Array.isArray(vd.list) ? vd.list[0] : undefined;
    const codeNo = entry?.codeNo ?? entry?.voucherCode;
    if (!codeNo) throw new RuijieApiError('no_code', 'Ruijie create returned no codeNo');
    return {
      codeNo: String(codeNo),
      voucherCode: entry?.voucherCode != null ? String(entry.voucherCode) : undefined,
      expiryTime: parseExpiry(entry?.expiryTime),
      profile: entry?.profile != null ? String(entry.profile) : input.profile,
      userGroupId: entry?.userGroupId != null ? String(entry.userGroupId) : input.userGroupId,
      comment,
      firstName: entry?.firstName != null ? String(entry.firstName) : firstName,
      lastName: entry?.lastName != null ? String(entry.lastName) : lastName,
      phone: entry?.phone != null ? String(entry.phone) : phone,
    };
  }));
}

export interface AuthorizeRuijieClientInput {
  /** Client (station) MAC the gateway is holding in its captive state. */
  macAddress: string;
  /** The PIN that paid for this session, when known. */
  voucherCode?: string;
  /** Defaults to the configured tenant group id. */
  userGroupId?: string;
  /** Per-request timeout. Defaults to 5s; this call is never on a blocking path. */
  timeoutMs?: number;
}

export interface AuthorizedRuijieClient {
  macAddress: string;
  code: number;
}

/**
 * Ask Ruijie Cloud to authorise a client MAC straight after a local redemption.
 *
 * Deliberately NOT retried: the caller (`ruijieAuthorize.ts`) is a fire-and-forget
 * hook after the response, and the gateway's own ext_login/RADIUS path is what
 * actually grants access. Retrying here would burn the tenant's small quota for
 * no customer-visible benefit.
 */
export async function authorizeRuijieClient(
  input: AuthorizeRuijieClientInput
): Promise<AuthorizedRuijieClient> {
  const macAddress = String(input.macAddress || '').trim();
  if (!macAddress) throw new RuijieApiError('config', 'No client MAC to authorize');
  return withTokenRefresh(async (accessToken) => {
    const cfg = getConfig();
    const res = await client().post(
      `${CLIENT_AUTHORIZE_URL}/${cfg.groupId}?access_token=${encodeURIComponent(accessToken)}`,
      {
        mac: macAddress,
        userGroupId: input.userGroupId || cfg.groupId,
        ...(input.voucherCode ? { voucherCode: input.voucherCode } : {}),
      },
      {
        headers: { 'Content-Type': 'application/json' },
        timeout: input.timeoutMs ?? 5_000,
      }
    );
    failIfNotZero(res.data, `auth/authorize (groupId=${cfg.groupId}) -> HTTP ${res.status}`);
    return { macAddress, code: 0 };
  });
}

export interface GetRuijieVouchersInput {
  start?: number;
  pageSize?: number;
  /** Optional Ruijie status filter (1=unused, 2=active, 3=expired/finished). */
  includeStatus?: string;
  /** Periodic roster/sweep read: keep it inside the background quota share. */
  background?: boolean;
}

export async function getRuijieVouchers(input: GetRuijieVouchersInput = {}): Promise<RuijieVoucher[]> {
  const start = input.start ?? 0;
  const pageSize = input.pageSize ?? 20;
  if (readCooldownUntil > Date.now()) {
    const left = Math.ceil((readCooldownUntil - Date.now()) / 1000);
    throw new RuijieApiError(
      RATE_LIMIT_CODE,
      `voucher/getList skipped: cooling down after "Too many requests" (${left}s left)`
    );
  }
  const background = input.background === true;
  const statusQuery = input.includeStatus != null && String(input.includeStatus).trim() !== ''
    ? `&status=${encodeURIComponent(String(input.includeStatus).trim())}`
    : '';
  try {
    return await withTokenRefresh(async (accessToken) => {
      const cfg = getConfig();
      const res = await client().get(
        `${VOUCHER_GET_LIST_URL}/${cfg.groupId}?access_token=${encodeURIComponent(accessToken)}&start=${start}&pageSize=${pageSize}${statusQuery}`,
        background ? ({ ruijieBackground: true } as any) : undefined
      );
      failIfNotZero(res.data, `voucher/getList (groupId=${cfg.groupId}) -> HTTP ${res.status}`);
      const vd = resolveVoucherData(res.data);
      const list = vd?.list ?? vd?.voucherList ?? [];
      if (!Array.isArray(list)) throw new RuijieApiError('bad_shape', 'Ruijie voucher getList returned no array');
      return list.map((v: any) => ({
        codeNo: String(v.codeNo ?? v.voucherCode ?? ''),
        voucherCode: v.voucherCode != null ? String(v.voucherCode) : v.codeNo != null ? String(v.codeNo) : undefined,
        uuid: v.uuid != null ? String(v.uuid) : undefined,
        tenantId: v.tenantId != null ? String(v.tenantId) : undefined,
        expiryTime: parseExpiry(v.expiryTime ?? v.expireTime ?? v.expire_time),
        profile: v.profile != null ? String(v.profile) : undefined,
        profileId: v.profileId != null ? String(v.profileId) : undefined,
        userGroupId: v.userGroupId != null ? String(v.userGroupId) : undefined,
        userGroupName: v.userGroupName != null ? String(v.userGroupName) : undefined,
        nameRef: v.nameRef != null ? String(v.nameRef) : undefined,
        status: v.status != null ? String(v.status) : undefined,
        comment: v.comment != null ? String(v.comment) : undefined,
        packagePrice: toNum(v.packagePrice),
        downloadRateLimit: toNum(v.downloadRateLimit),
        uploadRateLimit: toNum(v.uploadRateLimit),
        bindMac: toNum(v.bindMac),
        limitClients: toNum(v.limitClients),
        createTime: parseExpiry(v.createTime),
        quotaMb: toNum(v.quota ?? v.quotaMb),
        usedQuotaMb: toNum(v.usedQuota ?? v.usedQuotaMb),
        usedTimeMin: toNum(v.usedTime ?? v.usedTimeMin),
        usedCount: toNum(v.usedCount ?? v.used_count),
        timePeriodMin: toNum(v.timePeriod ?? v.timePeriodMin),
        loginTime: toNum(v.loginTime ?? v.login_time),
        firstUseTime: parseExpiry(v.firstUseTime ?? v.first_use_time ?? v.firstLoginTime),
        currentClients: toNum(v.currentClients ?? v.current_clients),
        maxClients: toNum(v.maxClients),
        onlineStatus: v.onlineStatus ?? v.online_status,
        packageName: v.packageName != null ? String(v.packageName) : undefined,
        disableStatus: toNum(v.disableStatus ?? v.disable_status),
        firstName: v.firstName != null ? String(v.firstName) : v.first_name != null ? String(v.first_name) : undefined,
        lastName: v.lastName != null ? String(v.lastName) : v.last_name != null ? String(v.last_name) : undefined,
        phone: v.phone != null ? String(v.phone) : undefined,
        email: v.email != null ? String(v.email) : undefined,
      }));
    }, { background });
  } catch (err) {
    // A local quota-guard refusal is our own pacing, not an upstream throttle.
    // Only Ruijie's real "Too many requests" should start the read cooldown,
    // otherwise one skipped page freezes every roster read for another minute.
    if (isRateLimitError(err) && !isLocalQuotaError(err)) {
      readCooldownUntil = Date.now() + READ_COOLDOWN_MS;
    }
    throw err;
  }
}

/**
 * Every voucher in the tenant group: pages getList until a short page.
 * Ruijie caps pageSize at 200 (accepted live), so the 834-voucher production
 * roster costs 5 requests instead of 9 — it fits inside the background
 * minute budget and leaves room for the token exchange. Callers should still
 * cache the result; see ruijieRoster.ts and usage.ts ruijieVoucherByCode().
 *
 * `background` defaults to false (interactive). Periodic sweeps pass true so
 * their calls stay below the reserved background share.
 */
export async function getAllRuijieVouchers(
  opts: { pageSize?: number; maxPages?: number; background?: boolean } = {}
): Promise<RuijieVoucher[]> {
  const pageSize = Math.max(1, opts.pageSize ?? 200);
  const maxPages = opts.maxPages ?? 50;
  const background = opts.background === true;
  const out: RuijieVoucher[] = [];
  for (let page = 0; page < maxPages; page++) {
    const batch = await getRuijieVouchers({ start: page * pageSize, pageSize, background });
    out.push(...batch);
    if (batch.length < pageSize) break;
  }
  return out;
}
