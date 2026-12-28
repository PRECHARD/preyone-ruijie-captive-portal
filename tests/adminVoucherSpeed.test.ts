import "express-async-errors";
import { describe, it, expect, vi, beforeEach } from "vitest";
import express from "express";
import request from "supertest";

const { mockPoolQuery, mockRecordAuditLog } = vi.hoisted(() => ({
  mockPoolQuery: vi.fn(),
  mockRecordAuditLog: vi.fn().mockResolvedValue(undefined),
}));

const {
  mockFindRuijieVoucherByCode,
  mockSyncRuijieVoucher,
  mockIsRuijieCloudConfigured,
  mockInvalidateUsageVoucherCache,
  mockInvalidateRuijieRoster,
} = vi.hoisted(() => ({
  mockFindRuijieVoucherByCode: vi.fn(),
  mockSyncRuijieVoucher: vi.fn(),
  mockIsRuijieCloudConfigured: vi.fn(),
  mockInvalidateUsageVoucherCache: vi.fn(),
  mockInvalidateRuijieRoster: vi.fn().mockResolvedValue(undefined),
}));

vi.mock("../src/db/pool", () => ({ pool: { query: mockPoolQuery } }));
vi.mock("../src/middleware/adminAuth", () => ({
  requireAdminAuth: (req: any, _res: any, next: any) => {
    req.adminUser = { id: "admin-1", email: "ceo@test", role: "CEO", fullName: "Boss" };
    next();
  },
  requireAdminAuthAllowLocked: (_req: any, _res: any, next: any) => next(),
  requireRole: () => (_req: any, _res: any, next: any) => next(),
}));
vi.mock("../src/middleware/rbac", () => ({
  PERMISSIONS: {
    SYSTEM_DEVELOPER: "system.developer",
    COMPANY_ADMIN: "company.admin",
    OPERATIONS_MANAGE: "operations.manage",
    FINANCE_VIEW: "finance.view",
    TRANSIT_FIELD_APP: "transit.field_app",
    ROUTE_TEMPLATES_MANAGE: "route.templates.manage",
  },
  requirePermission: () => (_req: any, _res: any, next: any) => next(),
  scopeVoucherCondition: () => null,
  scopeUserVoucherCodeCondition: () => null,
  loadPermissions: vi.fn().mockResolvedValue([]),
  FIELD_STAFF_ROLES: ["CONDUCTOR", "DRIVER", "TICKET_SELLER"],
}));
vi.mock("../src/routes/adminAuth", async () => {
  const actual: any = await vi.importActual("../src/routes/adminAuth");
  return { ...actual, recordAuditLog: mockRecordAuditLog };
});
vi.mock("../src/services/ruijieMint", () => ({
  findRuijieProfile: vi.fn(),
  isRuijieCloudConfigured: mockIsRuijieCloudConfigured,
  mintRuijieVoucherForTier: vi.fn(),
}));
vi.mock("../src/services/ruijieVoucherAdmin", () => ({
  findRuijieVoucherByCode: mockFindRuijieVoucherByCode,
  isRuijieVoucherExpiredOrDepleted: vi.fn(),
  resetRuijieVoucherUsage: vi.fn(),
  syncRuijieVoucher: mockSyncRuijieVoucher,
}));
vi.mock("../src/services/ruijieRoster", () => ({ invalidateRuijieRoster: mockInvalidateRuijieRoster }));
vi.mock("../src/routes/usage", () => ({ invalidateUsageVoucherCache: mockInvalidateUsageVoucherCache }));

import { adminRouter } from "../src/routes/admin";

function createApp() {
  const app = express();
  app.use(express.json());
  app.use("/api/admin", adminRouter);
  return app;
}

const VOUCHER = {
  id: "v-1",
  code: "precore-ab12",
  package_tier: "PreCore",
  expires_at: null,
  is_disabled: false,
  deleted_at: null,
  voided_at: null,
  used_count: 1,
  max_uses: 1,
  bandwidth_mbps_up: 10,
  bandwidth_mbps_down: 10,
};

describe("POST /api/admin/vouchers/:id/speed", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockIsRuijieCloudConfigured.mockReturnValue(true);
    mockFindRuijieVoucherByCode.mockResolvedValue({ uuid: "r-1", tenantId: "t-1", codeNo: "precore-ab12" });
    mockSyncRuijieVoucher.mockResolvedValue({ synced: true, skipped: false, updated: true, reset: false, disabled: false });
    mockPoolQuery.mockImplementation(async (sql: string) => {
      if (sql.includes("FROM vouchers v") && sql.includes("WHERE v.id = $1")) {
        return { rows: [VOUCHER] };
      }
      if (sql.includes("UPDATE vouchers")) {
        return { rows: [{ id: "v-1", code: "precore-ab12", bandwidth_mbps_up: 2, bandwidth_mbps_down: 3 }] };
      }
      return { rows: [] };
    });
  });

  it("applies FUP speed in Ruijie and updates local bandwidth", async () => {
    const res = await request(createApp())
      .post("/api/admin/vouchers/v-1/speed")
      .send({ bandwidthMbpsUp: 2, bandwidthMbpsDown: 3 });

    expect(res.status).toBe(200);
    expect(res.body.message).toMatch(/2\/3 Mbps/);
    expect(mockFindRuijieVoucherByCode).toHaveBeenCalledWith("precore-ab12");
    expect(mockSyncRuijieVoucher).toHaveBeenCalledWith(
      expect.objectContaining({ uuid: "r-1" }),
      { uploadRateLimit: 2048, downloadRateLimit: 3072 }
    );
    expect(mockInvalidateUsageVoucherCache).toHaveBeenCalled();
    expect(mockInvalidateRuijieRoster).toHaveBeenCalled();
    expect(mockRecordAuditLog).toHaveBeenCalledWith(
      "admin-1",
      "Boss",
      "voucher_speed_update",
      "voucher",
      "v-1",
      expect.stringContaining("10/10 Mbps -> 2/3 Mbps")
    );
  });

  it("rejects invalid speeds", async () => {
    const res = await request(createApp())
      .post("/api/admin/vouchers/v-1/speed")
      .send({ bandwidthMbpsUp: 0, bandwidthMbpsDown: 2 });

    expect(res.status).toBe(422);
    expect(mockSyncRuijieVoucher).not.toHaveBeenCalled();
  });

  it("fails cleanly when Ruijie does not apply the change", async () => {
    mockSyncRuijieVoucher.mockResolvedValue({ synced: false, skipped: true, reason: "remote_uuid_missing" });

    const res = await request(createApp())
      .post("/api/admin/vouchers/v-1/speed")
      .send({ bandwidthMbpsUp: 2, bandwidthMbpsDown: 2 });

    expect(res.status).toBe(502);
    expect(res.body.error).toMatch(/did not apply/i);
    expect(mockPoolQuery.mock.calls.some((c: any[]) => String(c[0]).includes("UPDATE vouchers"))).toBe(false);
  });
});
