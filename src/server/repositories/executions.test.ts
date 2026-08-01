import { createHash } from "node:crypto";

import { beforeEach, describe, expect, it, vi } from "vitest";

import type { TenantContext } from "@/server/tenant/context";

const databaseMocks = vi.hoisted(() => ({
  getPrisma: vi.fn(),
}));

vi.mock("@/server/db/prisma", () => databaseMocks);

import {
  abortReservedExecutionBeforeProvider,
  reserveExecutionForApprovedRequest,
} from "./executions";

const tenant: TenantContext = {
  workspaceId: "workspace_test",
  actorUserId: "user_test",
  membershipId: "membership_test",
  role: "OWNER",
  workspaceStatus: "active",
  policyVersion: 1,
  requestId: "req_executiontest00000001",
  actorType: "user",
  authSource: "mcp",
};

const executionId = "cmr9lskk2000x0kkzgtp3xr6z";
const approvalId = "cmr9lo8xz000l0kkzk4xw3ghk";
const idempotencyKey = "preview-ecommerce-main-001";
const target = "e-commerce";
const redactedInput = "main";

function stableHash(value: unknown) {
  return createHash("sha256").update(JSON.stringify(value)).digest("hex");
}

function configureTransaction(execution: {
  state: string;
  providerBoundaryAt: Date | null;
}) {
  const tx = {
    executionRecord: {
      findFirst: vi.fn().mockResolvedValue({
        id: executionId,
        state: execution.state,
        providerBoundaryAt: execution.providerBoundaryAt,
        toolName: "trigger_preview_deployment",
        toolVersion: "2026-07-07",
      }),
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
    },
    auditEvent: {
      findFirst: vi.fn().mockResolvedValue(null),
      create: vi.fn().mockResolvedValue({}),
    },
  };

  databaseMocks.getPrisma.mockReturnValue({
    $transaction: async (callback: (transaction: typeof tx) => Promise<unknown>) => callback(tx),
  });

  return tx;
}

beforeEach(() => {
  databaseMocks.getPrisma.mockReset();
});

describe("pre-provider execution abort", () => {
  it("aborts only a reserved execution before the provider boundary and records safe audit evidence", async () => {
    const tx = configureTransaction({ state: "reserved", providerBoundaryAt: null });

    const result = await abortReservedExecutionBeforeProvider(tenant, {
      executionRecordId: executionId,
      safeReason: "No provider adapter is enabled for this test run.",
    });

    expect(result).toEqual({
      executionRecordId: executionId,
      state: "aborted_pre_boundary",
      providerBoundaryReached: false,
      safeReason: "No provider adapter is enabled for this test run.",
    });
    expect(tx.executionRecord.updateMany).toHaveBeenCalledWith({
      where: {
        id: executionId,
        workspaceId: tenant.workspaceId,
        state: "reserved",
        providerBoundaryAt: null,
      },
      data: {
        state: "aborted_pre_boundary",
        errorCode: "PRE_PROVIDER_ABORTED",
      },
    });
    expect(tx.auditEvent.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          eventType: "execution.aborted_pre_boundary",
          safePayload: expect.objectContaining({
            execution_record_id: executionId,
            provider_boundary_reached: false,
            safe_reason: "No provider adapter is enabled for this test run.",
          }),
        }),
      }),
    );
  });

  it("refuses to abort once the provider boundary was reached and makes no mutation", async () => {
    const tx = configureTransaction({
      state: "provider_boundary_reached",
      providerBoundaryAt: new Date("2026-08-01T00:00:00.000Z"),
    });

    await expect(
      abortReservedExecutionBeforeProvider(tenant, {
        executionRecordId: executionId,
        safeReason: "No provider adapter is enabled for this test run.",
      }),
    ).rejects.toMatchObject({
      code: "CONFLICT",
      stage: "pre_provider",
      safeDetails: { reason: "provider_boundary_already_reached" },
    });

    expect(tx.executionRecord.updateMany).not.toHaveBeenCalled();
    expect(tx.auditEvent.create).not.toHaveBeenCalled();
  });
});

describe("approval-backed execution reservation", () => {
  it("consumes one approved request, reserves one execution, and records a pre-boundary audit event", async () => {
    const tx = {
      approvalRequest: {
        findFirst: vi.fn().mockResolvedValue({
          id: approvalId,
          requesterUserId: "requester_test",
          providerConnectionId: null,
          toolName: "trigger_preview_deployment",
          status: "approved",
          expiresAt: new Date("2099-01-01T00:00:00.000Z"),
          targetHash: stableHash(target),
          redactedInputHash: stableHash(redactedInput),
        }),
        updateMany: vi.fn().mockResolvedValue({ count: 1 }),
      },
      executionRecord: {
        findUnique: vi.fn().mockResolvedValue(null),
        create: vi.fn().mockResolvedValue({ id: executionId, state: "reserved" }),
      },
      auditEvent: {
        findFirst: vi.fn().mockResolvedValue(null),
        create: vi.fn().mockResolvedValue({}),
      },
    };
    databaseMocks.getPrisma.mockReturnValue({
      $transaction: async (callback: (transaction: typeof tx) => Promise<unknown>) => callback(tx),
    });

    const result = await reserveExecutionForApprovedRequest(tenant, {
      approvalRequestId: approvalId,
      toolName: "trigger_preview_deployment",
      toolVersion: "2026-07-07",
      idempotencyKey,
      target,
      redactedInput,
    });

    expect(result).toEqual({
      executionRecordId: executionId,
      approvalRequestId: approvalId,
      state: "reserved",
      idempotencyReplayed: false,
      providerBoundaryReached: false,
    });
    expect(tx.approvalRequest.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ id: approvalId, status: "approved", consumedAt: null }),
        data: expect.objectContaining({ status: "consumed" }),
      }),
    );
    expect(tx.executionRecord.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          approvalRequestId: approvalId,
          state: "reserved",
          toolName: "trigger_preview_deployment",
        }),
      }),
    );
    expect(tx.auditEvent.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          eventType: "execution.reserved",
          safePayload: expect.objectContaining({
            approval_request_id: approvalId,
            provider_boundary_reached: false,
          }),
        }),
      }),
    );
  });

  it("replays a consumed approval's matching execution without another approval mutation", async () => {
    const tx = {
      approvalRequest: {
        findFirst: vi.fn().mockResolvedValue({
          id: approvalId,
          requesterUserId: "requester_test",
          providerConnectionId: null,
          toolName: "trigger_preview_deployment",
          status: "consumed",
          expiresAt: new Date("2099-01-01T00:00:00.000Z"),
          targetHash: stableHash(target),
          redactedInputHash: stableHash(redactedInput),
        }),
        updateMany: vi.fn(),
      },
      executionRecord: {
        findUnique: vi.fn().mockResolvedValue({
          id: executionId,
          approvalRequestId: approvalId,
          state: "reserved",
          targetHash: stableHash(target),
          redactedInputHash: stableHash(redactedInput),
          providerBoundaryAt: null,
        }),
        create: vi.fn(),
      },
      auditEvent: { findFirst: vi.fn(), create: vi.fn() },
    };
    databaseMocks.getPrisma.mockReturnValue({
      $transaction: async (callback: (transaction: typeof tx) => Promise<unknown>) => callback(tx),
    });

    const result = await reserveExecutionForApprovedRequest(tenant, {
      approvalRequestId: approvalId,
      toolName: "trigger_preview_deployment",
      toolVersion: "2026-07-07",
      idempotencyKey,
      target,
      redactedInput,
    });

    expect(result).toEqual({
      executionRecordId: executionId,
      approvalRequestId: approvalId,
      state: "reserved",
      idempotencyReplayed: true,
      providerBoundaryReached: false,
    });
    expect(tx.approvalRequest.updateMany).not.toHaveBeenCalled();
    expect(tx.executionRecord.create).not.toHaveBeenCalled();
    expect(tx.auditEvent.create).not.toHaveBeenCalled();
  });

  it("rejects an equivalent key when the target hash differs before consuming approval", async () => {
    const tx = {
      approvalRequest: {
        findFirst: vi.fn().mockResolvedValue({
          id: approvalId,
          requesterUserId: "requester_test",
          providerConnectionId: null,
          toolName: "trigger_preview_deployment",
          status: "approved",
          expiresAt: new Date("2099-01-01T00:00:00.000Z"),
          targetHash: stableHash("different-project"),
          redactedInputHash: stableHash(redactedInput),
        }),
        updateMany: vi.fn(),
      },
      executionRecord: { findUnique: vi.fn(), create: vi.fn() },
      auditEvent: { findFirst: vi.fn(), create: vi.fn() },
    };
    databaseMocks.getPrisma.mockReturnValue({
      $transaction: async (callback: (transaction: typeof tx) => Promise<unknown>) => callback(tx),
    });

    await expect(
      reserveExecutionForApprovedRequest(tenant, {
        approvalRequestId: approvalId,
        toolName: "trigger_preview_deployment",
        toolVersion: "2026-07-07",
        idempotencyKey,
        target,
        redactedInput,
      }),
    ).rejects.toMatchObject({
      code: "IDEMPOTENCY_CONFLICT",
      stage: "idempotency_reservation",
    });

    expect(tx.approvalRequest.updateMany).not.toHaveBeenCalled();
    expect(tx.executionRecord.create).not.toHaveBeenCalled();
  });

  it("returns approval-already-consumed when the atomic approval claim loses a race", async () => {
    const tx = {
      approvalRequest: {
        findFirst: vi.fn().mockResolvedValue({
          id: approvalId,
          requesterUserId: "requester_test",
          providerConnectionId: null,
          toolName: "trigger_preview_deployment",
          status: "approved",
          expiresAt: new Date("2099-01-01T00:00:00.000Z"),
          targetHash: stableHash(target),
          redactedInputHash: stableHash(redactedInput),
        }),
        updateMany: vi.fn().mockResolvedValue({ count: 0 }),
      },
      executionRecord: { findUnique: vi.fn().mockResolvedValue(null), create: vi.fn() },
      auditEvent: { findFirst: vi.fn(), create: vi.fn() },
    };
    databaseMocks.getPrisma.mockReturnValue({
      $transaction: async (callback: (transaction: typeof tx) => Promise<unknown>) => callback(tx),
    });

    await expect(
      reserveExecutionForApprovedRequest(tenant, {
        approvalRequestId: approvalId,
        toolName: "trigger_preview_deployment",
        toolVersion: "2026-07-07",
        idempotencyKey,
        target,
        redactedInput,
      }),
    ).rejects.toMatchObject({
      code: "APPROVAL_ALREADY_CONSUMED",
      stage: "idempotency_reservation",
    });

    expect(tx.executionRecord.create).not.toHaveBeenCalled();
    expect(tx.auditEvent.create).not.toHaveBeenCalled();
  });
});
