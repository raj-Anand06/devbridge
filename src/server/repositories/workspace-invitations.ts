import "server-only";

import { createHash } from "node:crypto";

import { Prisma } from "@prisma/client";

import { AppError } from "@/lib/errors/app-error";
import { getPrisma } from "@/server/db/prisma";
import {
  candidateInvitationTokenDigests,
  generateInvitationToken,
  isWellFormedInvitationToken,
} from "@/server/security/invitation-tokens";
import { assertActiveTenant, type TenantContext, type WorkspaceRole } from "@/server/tenant/context";

const INVITABLE_ROLES: WorkspaceRole[] = ["ADMIN", "MEMBER", "VIEWER"];
const INVITATION_TTL_MS = 7 * 24 * 60 * 60 * 1_000;
const INVITATION_ID_PATTERN = /^c[a-z0-9]{20,40}$/i;

export type WorkspaceInvitationSummary = {
  id: string;
  role: WorkspaceRole;
  status: "pending" | "accepted" | "revoked" | "expired";
  expiresAt: string;
  createdAt: string;
  acceptedAt: string | null;
};

export async function listWorkspaceInvitationsForTenant(
  ctx: TenantContext,
): Promise<WorkspaceInvitationSummary[]> {
  try {
    const rows = await getPrisma().workspaceInvitation.findMany({
      where: { workspaceId: ctx.workspaceId },
      orderBy: { createdAt: "desc" },
      take: 100,
      select: { id: true, role: true, status: true, expiresAt: true, createdAt: true, acceptedAt: true },
    });
    const now = Date.now();
    return rows.map((row) => ({
      id: row.id,
      role: row.role as WorkspaceRole,
      status: row.status === "pending" && row.expiresAt.getTime() <= now ? "expired" : row.status,
      expiresAt: row.expiresAt.toISOString(),
      createdAt: row.createdAt.toISOString(),
      acceptedAt: row.acceptedAt?.toISOString() ?? null,
    }));
  } catch (cause) {
    throw new AppError({ code: "DATABASE_UNAVAILABLE", requestId: ctx.requestId, stage: "authorization", cause });
  }
}

export async function createWorkspaceInvitationForTenant(
  ctx: TenantContext,
  role: WorkspaceRole,
): Promise<{ rawToken: string; expiresAt: string; invitationId: string }> {
  assertActiveTenant(ctx);
  assertInvitableRole(role, ctx.requestId);
  const generated = generateInvitationToken();
  const expiresAt = new Date(Date.now() + INVITATION_TTL_MS);

  try {
    return await runSerializableTransactionWithRetry(ctx, async (tx) => {
      const actorRole = await requireLiveInvitationManager(tx, ctx);
      assertRoleMayBeInvitedBy(actorRole, role, ctx.requestId);

      const invitation = await tx.workspaceInvitation.create({
        data: {
          workspaceId: ctx.workspaceId,
          invitedByUserId: ctx.actorUserId!,
          role,
          tokenDigest: generated.digest,
          pepperVersion: generated.pepperVersion,
          expiresAt,
        },
        select: { id: true },
      });

      await appendAuditEvent(tx, ctx, "workspace_invitation.created", {
        invitation_id: invitation.id,
        role,
        expires_at: expiresAt.toISOString(),
        delivery: "one_time_link",
      });

      return { rawToken: generated.rawToken, expiresAt: expiresAt.toISOString(), invitationId: invitation.id };
    });
  } catch (cause) {
    if (cause instanceof AppError) throw cause;
    throw new AppError({ code: "DATABASE_UNAVAILABLE", requestId: ctx.requestId, stage: "authorization", cause });
  }
}

export async function revokeWorkspaceInvitationForTenant(ctx: TenantContext, invitationId: string) {
  assertActiveTenant(ctx);
  if (!INVITATION_ID_PATTERN.test(invitationId)) {
    throw new AppError({ code: "NOT_FOUND", requestId: ctx.requestId, stage: "authorization" });
  }

  try {
    return await runSerializableTransactionWithRetry(ctx, async (tx) => {
      const actorRole = await requireLiveInvitationManager(tx, ctx);
      const invitation = await tx.workspaceInvitation.findFirst({
        where: { id: invitationId, workspaceId: ctx.workspaceId },
        select: { id: true, role: true, status: true, expiresAt: true },
      });
      if (!invitation) {
        throw new AppError({ code: "NOT_FOUND", requestId: ctx.requestId, stage: "authorization" });
      }
      assertRoleMayBeInvitedBy(actorRole, invitation.role as WorkspaceRole, ctx.requestId);

      if (invitation.status !== "pending" || invitation.expiresAt <= new Date()) {
        return { changed: false };
      }

      const updated = await tx.workspaceInvitation.updateMany({
        where: { id: invitation.id, workspaceId: ctx.workspaceId, status: "pending" },
        data: { status: "revoked", revokedAt: new Date() },
      });
      if (updated.count !== 1) throw new AppError({ code: "CONFLICT", requestId: ctx.requestId, stage: "authorization" });

      await appendAuditEvent(tx, ctx, "workspace_invitation.revoked", { invitation_id: invitation.id });
      return { changed: true };
    });
  } catch (cause) {
    if (cause instanceof AppError) throw cause;
    throw new AppError({ code: "DATABASE_UNAVAILABLE", requestId: ctx.requestId, stage: "authorization", cause });
  }
}

export async function acceptWorkspaceInvitationForDashboardUser(input: {
  rawToken: string;
  userId: string;
  requestId: string;
}): Promise<{ workspaceSlug: string; role: WorkspaceRole }> {
  if (!isWellFormedInvitationToken(input.rawToken)) {
    throw new AppError({ code: "NOT_FOUND", requestId: input.requestId, stage: "authorization" });
  }
  const candidates = candidateInvitationTokenDigests(input.rawToken);
  const now = new Date();

  try {
    return await getPrisma().$transaction(async (tx) => {
      const invitation = await tx.workspaceInvitation.findFirst({
        where: {
          status: "pending",
          expiresAt: { gt: now },
          OR: candidates.map((candidate) => ({ tokenDigest: candidate.digest, pepperVersion: candidate.pepperVersion })),
        },
        select: { id: true, workspaceId: true, role: true, workspace: { select: { slug: true, status: true } } },
      });
      if (!invitation || invitation.workspace.status !== "active") {
        throw new AppError({ code: "NOT_FOUND", requestId: input.requestId, stage: "authorization" });
      }

      const currentMembership = await tx.workspaceMember.findUnique({
        where: { workspaceId_userId: { workspaceId: invitation.workspaceId, userId: input.userId } },
        select: { id: true, status: true },
      });
      if (currentMembership?.status === "active") {
        throw new AppError({ code: "CONFLICT", requestId: input.requestId, stage: "authorization" });
      }

      const accepted = await tx.workspaceInvitation.updateMany({
        where: { id: invitation.id, status: "pending", expiresAt: { gt: now } },
        data: { status: "accepted", acceptedAt: now, acceptedByUserId: input.userId },
      });
      if (accepted.count !== 1) throw new AppError({ code: "CONFLICT", requestId: input.requestId, stage: "authorization" });

      if (currentMembership) {
        await tx.workspaceMember.update({
          where: { id: currentMembership.id },
          data: { role: invitation.role, status: "active", removedAt: null, authorizationVersion: { increment: 1 } },
        });
      } else {
        await tx.workspaceMember.create({
          data: { workspaceId: invitation.workspaceId, userId: input.userId, role: invitation.role, status: "active" },
        });
      }

      await appendInvitationAcceptanceAuditEvent(tx, invitation.workspaceId, input.userId, invitation.id, invitation.role);
      return { workspaceSlug: invitation.workspace.slug, role: invitation.role as WorkspaceRole };
    }, { isolationLevel: "Serializable" });
  } catch (cause) {
    if (cause instanceof AppError) throw cause;
    throw new AppError({ code: "DATABASE_UNAVAILABLE", requestId: input.requestId, stage: "authorization", cause });
  }
}

function assertInvitableRole(role: WorkspaceRole, requestId: string) {
  if (!INVITABLE_ROLES.includes(role)) {
    throw new AppError({ code: "INVALID_REQUEST", requestId, stage: "validation", safeDetails: { field: "role" } });
  }
}

async function requireLiveInvitationManager(tx: Prisma.TransactionClient, ctx: TenantContext) {
  if (!ctx.actorUserId || !ctx.membershipId) {
    throw new AppError({ code: "ACCESS_DENIED", requestId: ctx.requestId, stage: "authorization" });
  }
  const membership = await tx.workspaceMember.findFirst({
    where: { id: ctx.membershipId, workspaceId: ctx.workspaceId, userId: ctx.actorUserId, status: "active" },
    select: { role: true, workspace: { select: { status: true } } },
  });
  if (!membership || membership.workspace.status !== "active" || (membership.role !== "OWNER" && membership.role !== "ADMIN")) {
    throw new AppError({ code: "ACCESS_DENIED", requestId: ctx.requestId, stage: "authorization" });
  }
  return membership.role as WorkspaceRole;
}

function assertRoleMayBeInvitedBy(actorRole: WorkspaceRole, invitedRole: WorkspaceRole, requestId: string) {
  if (actorRole === "OWNER") return;
  if (actorRole === "ADMIN" && (invitedRole === "MEMBER" || invitedRole === "VIEWER")) return;
  throw new AppError({ code: "ACCESS_DENIED", requestId, stage: "authorization" });
}

async function appendInvitationAcceptanceAuditEvent(
  tx: Prisma.TransactionClient,
  workspaceId: string,
  actorUserId: string,
  invitationId: string,
  role: string,
) {
  const previous = await tx.auditEvent.findFirst({
    where: { workspaceId }, orderBy: { sequenceNumber: "desc" }, select: { sequenceNumber: true, eventHash: true },
  });
  const sequenceNumber = (previous?.sequenceNumber ?? 0n) + 1n;
  const previousHash = previous?.eventHash ?? null;
  const safePayload = { invitation_id: invitationId, role, membership_activated: true };
  const canonical = JSON.stringify({ workspaceId, sequenceNumber: sequenceNumber.toString(), eventType: "workspace_invitation.accepted", actorType: "user", actorUserId, safePayload, previousHash });
  await tx.auditEvent.create({
    data: { workspaceId, sequenceNumber, eventType: "workspace_invitation.accepted", actorType: "user", actorUserId, safePayload, previousHash, eventHash: createHash("sha256").update(canonical).digest("hex") },
  });
}

async function appendAuditEvent(tx: Prisma.TransactionClient, ctx: TenantContext, eventType: string, safePayload: Prisma.InputJsonValue) {
  const previous = await tx.auditEvent.findFirst({
    where: { workspaceId: ctx.workspaceId }, orderBy: { sequenceNumber: "desc" }, select: { sequenceNumber: true, eventHash: true },
  });
  const sequenceNumber = (previous?.sequenceNumber ?? 0n) + 1n;
  const previousHash = previous?.eventHash ?? null;
  const canonical = JSON.stringify({ workspaceId: ctx.workspaceId, sequenceNumber: sequenceNumber.toString(), eventType, actorType: ctx.actorType, actorUserId: ctx.actorUserId, safePayload, previousHash });
  await tx.auditEvent.create({
    data: { workspaceId: ctx.workspaceId, sequenceNumber, eventType, actorType: ctx.actorType, actorUserId: ctx.actorUserId, safePayload, previousHash, eventHash: createHash("sha256").update(canonical).digest("hex") },
  });
}

async function runSerializableTransactionWithRetry<T>(ctx: TenantContext, operation: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> {
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    try {
      return await getPrisma().$transaction(operation, { isolationLevel: "Serializable" });
    } catch (cause) {
      if (!isSerializableWriteConflict(cause) || attempt === 3) throw cause;
      await sleep(serializableRetryDelayMs(attempt, ctx.requestId));
    }
  }
  throw new AppError({ code: "DATABASE_UNAVAILABLE", requestId: ctx.requestId, stage: "authorization" });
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
