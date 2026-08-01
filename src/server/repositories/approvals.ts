import "server-only";

import { createHash } from "node:crypto";

import { Prisma } from "@prisma/client";

import { AppError } from "@/lib/errors/app-error";
import { getPrisma } from "@/server/db/prisma";
import { assertActiveTenant, type TenantContext } from "@/server/tenant/context";

export type ApprovalRequestSummary = {
  id: string;
  requesterUserId: string;
  providerConnectionId: string | null;
  toolName: string;
  risk: string;
  status: string;
  policyVersion: number;
  safeSummary: string;
  createdAt: string;
  expiresAt: string;
  decidedAt: string | null;
  consumedAt: string | null;
};

export type CreateApprovalRequestInput = {
  toolName: string;
  risk: "medium" | "high" | "critical";
  safeSummary: string;
  target: unknown;
  redactedInput: unknown;
  providerConnectionId?: string;
  expiresInMinutes?: number;
};

export async function listApprovalRequestsForTenant(
  ctx: TenantContext,
): Promise<ApprovalRequestSummary[]> {
  try {
    const rows = await getPrisma().approvalRequest.findMany({
      where: {
        workspaceId: ctx.workspaceId,
      },
      orderBy: [{ status: "asc" }, { createdAt: "desc" }],
      take: 50,
      select: {
        id: true,
        requesterUserId: true,
        providerConnectionId: true,
        toolName: true,
        risk: true,
        status: true,
        policyVersion: true,
        safeSummary: true,
        createdAt: true,
        expiresAt: true,
        decidedAt: true,
        consumedAt: true,
      },
    });

    return rows.map((row) => ({
      id: row.id,
      requesterUserId: row.requesterUserId,
      providerConnectionId: row.providerConnectionId,
      toolName: row.toolName,
      risk: row.risk,
      status: row.status,
      policyVersion: row.policyVersion,
      safeSummary: row.safeSummary,
      createdAt: row.createdAt.toISOString(),
      expiresAt: row.expiresAt.toISOString(),
      decidedAt: row.decidedAt?.toISOString() ?? null,
      consumedAt: row.consumedAt?.toISOString() ?? null,
    }));
  } catch (cause) {
    throw new AppError({
      code: "DATABASE_UNAVAILABLE",
      requestId: ctx.requestId,
      stage: "approval",
      cause,
    });
  }
}

export async function createApprovalRequestForTenant(
  ctx: TenantContext,
  input: CreateApprovalRequestInput,
) {
  assertActiveTenant(ctx);

  if (!ctx.actorUserId) {
    throw new AppError({
      code: "ACCESS_DENIED",
      requestId: ctx.requestId,
      stage: "authorization",
    });
  }

  const safeSummary = input.safeSummary.trim();
  if (safeSummary.length < 10 || safeSummary.length > 500) {
    throw new AppError({
      code: "INVALID_REQUEST",
      requestId: ctx.requestId,
      stage: "validation",
      safeDetails: {
        field: "safe_summary",
      },
    });
  }

  if (
    input.providerConnectionId &&
    !/^c[a-z0-9]{20,40}$/i.test(input.providerConnectionId)
  ) {
    throw new AppError({
      code: "NOT_FOUND",
      requestId: ctx.requestId,
      stage: "authorization",
    });
  }

  try {
    return await getPrisma().$transaction(async (tx) => {
      if (input.providerConnectionId) {
        const providerConnection = await tx.providerConnection.findFirst({
          where: {
            id: input.providerConnectionId,
            workspaceId: ctx.workspaceId,
            disabledAt: null,
          },
          select: {
            id: true,
          },
        });

        if (!providerConnection) {
          throw new AppError({
            code: "NOT_FOUND",
            requestId: ctx.requestId,
            stage: "authorization",
          });
        }
      }

      const approval = await tx.approvalRequest.create({
        data: {
          workspaceId: ctx.workspaceId,
          requesterUserId: ctx.actorUserId!,
          providerConnectionId: input.providerConnectionId,
          toolName: input.toolName,
          risk: input.risk,
          policyVersion: ctx.policyVersion,
          safeSummary,
          targetHash: stableHash(input.target),
          redactedInputHash: stableHash(input.redactedInput),
          expiresAt: new Date(
            Date.now() + Math.min(input.expiresInMinutes ?? 30, 120) * 60_000,
          ),
        },
        select: {
          id: true,
          toolName: true,
          risk: true,
          status: true,
          safeSummary: true,
          expiresAt: true,
        },
      });

      await appendAuditEvent(tx, ctx, "approval.requested", {
        approval_request_id: approval.id,
        tool_name: approval.toolName,
        risk: approval.risk,
        status: approval.status,
      });

      return {
        id: approval.id,
        toolName: approval.toolName,
        risk: approval.risk,
        status: approval.status,
        safeSummary: approval.safeSummary,
        expiresAt: approval.expiresAt.toISOString(),
      };
    });
  } catch (cause) {
    throw normalizeApprovalError(cause, ctx, "approval");
  }
}

export async function decideApprovalRequestForTenant(
  ctx: TenantContext,
  approvalRequestId: string,
  decision: "approved" | "rejected",
) {
  assertActiveTenant(ctx);

  if (!ctx.actorUserId || (ctx.role !== "OWNER" && ctx.role !== "ADMIN")) {
    throw new AppError({
      code: "ACCESS_DENIED",
      requestId: ctx.requestId,
      stage: "authorization",
    });
  }

  if (!/^c[a-z0-9]{20,40}$/i.test(approvalRequestId)) {
    throw new AppError({
      code: "NOT_FOUND",
      requestId: ctx.requestId,
      stage: "authorization",
    });
  }

  try {
    return await getPrisma().$transaction(async (tx) => {
      const approval = await tx.approvalRequest.findFirst({
        where: {
          id: approvalRequestId,
          workspaceId: ctx.workspaceId,
        },
        select: {
          id: true,
          requesterUserId: true,
          status: true,
          expiresAt: true,
          risk: true,
          toolName: true,
        },
      });

      if (!approval) {
        throw new AppError({
          code: "NOT_FOUND",
          requestId: ctx.requestId,
          stage: "authorization",
        });
      }

      if (approval.requesterUserId === ctx.actorUserId) {
        throw new AppError({
          code: "ACCESS_DENIED",
          requestId: ctx.requestId,
          stage: "approval",
          safeDetails: {
            reason: "separation_of_duty",
          },
        });
      }

      const now = new Date();
      if (approval.status !== "pending" || approval.expiresAt <= now) {
        if (approval.status === "pending" && approval.expiresAt <= now) {
          await tx.approvalRequest.updateMany({
            where: {
              id: approval.id,
              workspaceId: ctx.workspaceId,
              status: "pending",
            },
            data: {
              status: "expired",
            },
          });
        }

        throw new AppError({
          code: "APPROVAL_DECISION_CONFLICT",
          requestId: ctx.requestId,
          stage: "approval",
        });
      }

      const updated = await tx.approvalRequest.updateMany({
        where: {
          id: approval.id,
          workspaceId: ctx.workspaceId,
          status: "pending",
          expiresAt: {
            gt: now,
          },
        },
        data: {
          status: decision,
          decidedAt: now,
        },
      });

      if (updated.count !== 1) {
        throw new AppError({
          code: "APPROVAL_DECISION_CONFLICT",
          requestId: ctx.requestId,
          stage: "approval",
        });
      }

      await appendAuditEvent(tx, ctx, `approval.${decision}`, {
        approval_request_id: approval.id,
        tool_name: approval.toolName,
        risk: approval.risk,
        decided_at: now.toISOString(),
      });

      return {
        changed: true,
        status: decision,
      };
    });
  } catch (cause) {
    throw normalizeApprovalError(cause, ctx, "approval");
  }
}

function stableHash(value: unknown) {
  return createHash("sha256").update(stableStringify(value)).digest("hex");
}

function stableStringify(value: unknown): string {
  if (value === null || typeof value !== "object") {
    return JSON.stringify(value);
  }

  if (Array.isArray(value)) {
    return `[${value.map(stableStringify).join(",")}]`;
  }

  return `{${Object.entries(value)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([key, entry]) => `${JSON.stringify(key)}:${stableStringify(entry)}`)
    .join(",")}}`;
}

async function appendAuditEvent(
  tx: Prisma.TransactionClient,
  ctx: TenantContext,
  eventType: string,
  safePayload: Prisma.InputJsonValue,
) {
  const previous = await tx.auditEvent.findFirst({
    where: {
      workspaceId: ctx.workspaceId,
    },
    orderBy: {
      sequenceNumber: "desc",
    },
    select: {
      sequenceNumber: true,
      eventHash: true,
    },
  });

  const sequenceNumber = (previous?.sequenceNumber ?? 0n) + 1n;
  const previousHash = previous?.eventHash ?? null;
  const canonical = JSON.stringify({
    workspaceId: ctx.workspaceId,
    sequenceNumber: sequenceNumber.toString(),
    eventType,
    actorType: ctx.actorType,
    actorUserId: ctx.actorUserId,
    safePayload,
    previousHash,
  });

  await tx.auditEvent.create({
    data: {
      workspaceId: ctx.workspaceId,
      sequenceNumber,
      eventType,
      actorType: ctx.actorType,
      actorUserId: ctx.actorUserId,
      safePayload,
      previousHash,
      eventHash: createHash("sha256").update(canonical).digest("hex"),
    },
  });
}

function normalizeApprovalError(
  cause: unknown,
  ctx: TenantContext,
  stage: "approval" | "authorization",
) {
  if (cause instanceof AppError) {
    return cause;
  }

  return new AppError({
    code: "DATABASE_UNAVAILABLE",
    requestId: ctx.requestId,
    stage,
    cause,
  });
}
