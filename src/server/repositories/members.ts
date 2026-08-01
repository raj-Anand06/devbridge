import "server-only";

import { createHash } from "node:crypto";

import { Prisma } from "@prisma/client";

import { AppError } from "@/lib/errors/app-error";
import { getPrisma } from "@/server/db/prisma";
import { assertActiveTenant, type TenantContext, type WorkspaceRole } from "@/server/tenant/context";

const MEMBER_ID_PATTERN = /^c[a-z0-9]{20,40}$/i;
const MANAGED_ROLES: WorkspaceRole[] = ["OWNER", "ADMIN", "MEMBER", "VIEWER"];

export type WorkspaceMemberSummary = {
  id: string;
  role: WorkspaceRole;
  status: "active" | "suspended" | "removed";
  authorizationVersion: number;
  displayName: string;
  createdAt: string;
  updatedAt: string;
  removedAt: string | null;
};

export type MembershipChangeResult = {
  memberId: string;
  changed: boolean;
  role: WorkspaceRole;
  status: "active" | "removed";
};

export async function listWorkspaceMembersForTenant(
  ctx: TenantContext,
): Promise<WorkspaceMemberSummary[]> {
  try {
    const rows = await getPrisma().workspaceMember.findMany({
      where: { workspaceId: ctx.workspaceId },
      orderBy: [{ status: "asc" }, { role: "asc" }, { createdAt: "asc" }],
      select: {
        id: true,
        role: true,
        status: true,
        authorizationVersion: true,
        createdAt: true,
        updatedAt: true,
        removedAt: true,
        user: { select: { name: true } },
      },
    });

    return rows.map((row) => ({
      id: row.id,
      role: row.role as WorkspaceRole,
      status: row.status,
      authorizationVersion: row.authorizationVersion,
      displayName: normalizeDisplayName(row.user.name),
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
      removedAt: row.removedAt?.toISOString() ?? null,
    }));
  } catch (cause) {
    throw new AppError({
      code: "DATABASE_UNAVAILABLE",
      requestId: ctx.requestId,
      stage: "authorization",
      cause,
    });
  }
}

export async function updateWorkspaceMemberRoleForTenant(
  ctx: TenantContext,
  input: { memberId: string; role: WorkspaceRole },
): Promise<MembershipChangeResult> {
  assertActiveTenant(ctx);
  validateMemberId(input.memberId, ctx.requestId);
  validateRole(input.role, ctx.requestId);

  try {
    return await runSerializableTransactionWithRetry(ctx, async (tx) => {
      const { actor, target } = await loadActorAndTarget(tx, ctx, input.memberId);
      assertCanManageTarget(ctx, actor.role as WorkspaceRole, target.role as WorkspaceRole, input.role);

      if (target.role === input.role) {
        return {
          memberId: target.id,
          changed: false,
          role: target.role as WorkspaceRole,
          status: "active",
        };
      }

      if (target.role === "OWNER" && input.role !== "OWNER") {
        await assertOwnerCanBeRemovedOrDemoted(tx, ctx, target.id);
      }

      const updated = await tx.workspaceMember.updateMany({
        where: {
          id: target.id,
          workspaceId: ctx.workspaceId,
          status: "active",
          role: target.role,
        },
        data: {
          role: input.role,
          authorizationVersion: { increment: 1 },
        },
      });

      if (updated.count !== 1) {
        throw new AppError({
          code: "CONFLICT",
          requestId: ctx.requestId,
          stage: "authorization",
        });
      }

      await appendAuditEvent(tx, ctx, "workspace_member.role_changed", {
        membership_id: target.id,
        previous_role: target.role,
        next_role: input.role,
        authorization_version_incremented: true,
      });

      return {
        memberId: target.id,
        changed: true,
        role: input.role,
        status: "active",
      };
    });
  } catch (cause) {
    throw normalizeMembershipError(cause, ctx);
  }
}

export async function removeWorkspaceMemberForTenant(
  ctx: TenantContext,
  memberId: string,
): Promise<MembershipChangeResult> {
  assertActiveTenant(ctx);
  validateMemberId(memberId, ctx.requestId);

  try {
    return await runSerializableTransactionWithRetry(ctx, async (tx) => {
      const { actor, target } = await loadActorAndTarget(tx, ctx, memberId);
      assertCanManageTarget(ctx, actor.role as WorkspaceRole, target.role as WorkspaceRole);

      if (target.role === "OWNER") {
        await assertOwnerCanBeRemovedOrDemoted(tx, ctx, target.id);
      }

      const updated = await tx.workspaceMember.updateMany({
        where: {
          id: target.id,
          workspaceId: ctx.workspaceId,
          status: "active",
          role: target.role,
        },
        data: {
          status: "removed",
          removedAt: new Date(),
          authorizationVersion: { increment: 1 },
        },
      });

      if (updated.count !== 1) {
        throw new AppError({
          code: "CONFLICT",
          requestId: ctx.requestId,
          stage: "authorization",
        });
      }

      await appendAuditEvent(tx, ctx, "workspace_member.removed", {
        membership_id: target.id,
        previous_role: target.role,
        authorization_version_incremented: true,
      });

      return {
        memberId: target.id,
        changed: true,
        role: target.role as WorkspaceRole,
        status: "removed",
      };
    });
  } catch (cause) {
    throw normalizeMembershipError(cause, ctx);
  }
}

async function loadActorAndTarget(
  tx: Prisma.TransactionClient,
  ctx: TenantContext,
  memberId: string,
) {
  if (!ctx.actorUserId || !ctx.membershipId) {
    throw new AppError({
      code: "ACCESS_DENIED",
      requestId: ctx.requestId,
      stage: "authorization",
    });
  }

  const actor = await tx.workspaceMember.findFirst({
    where: {
      id: ctx.membershipId,
      workspaceId: ctx.workspaceId,
      userId: ctx.actorUserId,
      status: "active",
    },
    select: {
      id: true,
      role: true,
      workspace: { select: { status: true } },
    },
  });

  if (!actor || actor.workspace.status !== "active") {
    throw new AppError({
      code: "ACCESS_DENIED",
      requestId: ctx.requestId,
      stage: "authorization",
    });
  }

  const target = await tx.workspaceMember.findFirst({
    where: { id: memberId, workspaceId: ctx.workspaceId, status: "active" },
    select: { id: true, role: true },
  });

  if (!target) {
    throw new AppError({
      code: "NOT_FOUND",
      requestId: ctx.requestId,
      stage: "authorization",
    });
  }

  return { actor, target };
}

function assertCanManageTarget(
  ctx: TenantContext,
  actorRole: WorkspaceRole,
  targetRole: WorkspaceRole,
  nextRole?: WorkspaceRole,
) {
  if (actorRole === "OWNER") return;

  if (
    actorRole !== "ADMIN" ||
    targetRole === "OWNER" ||
    targetRole === "ADMIN" ||
    nextRole === "OWNER" ||
    nextRole === "ADMIN"
  ) {
    throw new AppError({
      code: "ACCESS_DENIED",
      requestId: ctx.requestId,
      stage: "authorization",
    });
  }
}

async function assertOwnerCanBeRemovedOrDemoted(
  tx: Prisma.TransactionClient,
  ctx: TenantContext,
  targetMemberId: string,
) {
  const activeOwnerCount = await tx.workspaceMember.count({
    where: { workspaceId: ctx.workspaceId, status: "active", role: "OWNER" },
  });

  if (activeOwnerCount <= 1) {
    throw new AppError({
      code: "CONFLICT",
      requestId: ctx.requestId,
      stage: "authorization",
      safeDetails: {
        reason: "last_active_owner",
        member_id: targetMemberId,
      },
    });
  }
}

async function appendAuditEvent(
  tx: Prisma.TransactionClient,
  ctx: TenantContext,
  eventType: string,
  safePayload: Prisma.InputJsonValue,
) {
  const previous = await tx.auditEvent.findFirst({
    where: { workspaceId: ctx.workspaceId },
    orderBy: { sequenceNumber: "desc" },
    select: { sequenceNumber: true, eventHash: true },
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

async function runSerializableTransactionWithRetry<T>(
  ctx: TenantContext,
  operation: (tx: Prisma.TransactionClient) => Promise<T>,
): Promise<T> {
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    try {
      return await getPrisma().$transaction(operation, { isolationLevel: "Serializable" });
    } catch (cause) {
      if (!isSerializableWriteConflict(cause) || attempt === 3) throw cause;
      await sleep(serializableRetryDelayMs(attempt, ctx.requestId));
    }
  }

  throw new AppError({
    code: "DATABASE_UNAVAILABLE",
    requestId: ctx.requestId,
    stage: "authorization",
  });
}

function validateMemberId(memberId: string, requestId: string) {
  if (!MEMBER_ID_PATTERN.test(memberId)) {
    throw new AppError({
      code: "NOT_FOUND",
      requestId,
      stage: "authorization",
    });
  }
}

function validateRole(role: WorkspaceRole, requestId: string) {
  if (!MANAGED_ROLES.includes(role)) {
    throw new AppError({
      code: "INVALID_REQUEST",
      requestId,
      stage: "validation",
      safeDetails: { field: "role" },
    });
  }
}

function normalizeDisplayName(name: string | null) {
  const normalized = name?.trim().replace(/\s+/g, " ");
  return normalized && normalized.length <= 80 ? normalized : "Workspace member";
}

function isSerializableWriteConflict(cause: unknown) {
  return cause instanceof Prisma.PrismaClientKnownRequestError && cause.code === "P2034";
}

function serializableRetryDelayMs(attempt: number, requestId: string) {
  const hash = createHash("sha256").update(`${requestId}:${attempt}`).digest();
  return Math.min(attempt === 1 ? 50 : 150, 10 + (hash[0] ?? 0));
}

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function normalizeMembershipError(cause: unknown, ctx: TenantContext) {
  if (cause instanceof AppError) return cause;

  return new AppError({
    code: "DATABASE_UNAVAILABLE",
    requestId: ctx.requestId,
    stage: "authorization",
    cause,
  });
}
