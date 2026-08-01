import "server-only";

import { AppError } from "@/lib/errors/app-error";
import { getPrisma } from "@/server/db/prisma";
import { assertActiveTenant, type TenantContext } from "@/server/tenant/context";

export type WorkspaceOverviewSummary = {
  providerConnections: { total: number; ready: number; attention: number };
  pendingApprovals: number;
  unknownExecutions: number;
  activeTokens: number;
  recentExecutions: Array<{ id: string; toolName: string; state: string; updatedAt: string }>;
  latestAuditEvent: { eventType: string; createdAt: string } | null;
};

export async function getWorkspaceOverviewForTenant(
  ctx: TenantContext,
): Promise<WorkspaceOverviewSummary> {
  assertActiveTenant(ctx);

  try {
    await assertLiveWorkspaceMember(ctx);
    const prisma = getPrisma();
    const now = new Date();
    const [providerRows, pendingApprovals, unknownExecutions, activeTokens, recentExecutions, latestAuditEvent] = await Promise.all([
      prisma.providerConnection.findMany({ where: { workspaceId: ctx.workspaceId }, select: { status: true } }),
      prisma.approvalRequest.count({ where: { workspaceId: ctx.workspaceId, status: "pending", expiresAt: { gt: now } } }),
      prisma.executionRecord.count({ where: { workspaceId: ctx.workspaceId, state: { in: ["unknown", "failed_timeout", "reconciliation_pending", "reconciliation_unresolved"] } } }),
      prisma.mcpToken.count({ where: { workspaceId: ctx.workspaceId, revokedAt: null, OR: [{ expiresAt: null }, { expiresAt: { gt: now } }] } }),
      prisma.executionRecord.findMany({ where: { workspaceId: ctx.workspaceId }, orderBy: { updatedAt: "desc" }, take: 5, select: { id: true, toolName: true, state: true, updatedAt: true } }),
      prisma.auditEvent.findFirst({ where: { workspaceId: ctx.workspaceId }, orderBy: { sequenceNumber: "desc" }, select: { eventType: true, createdAt: true } }),
    ]);
    const ready = providerRows.filter((connection) => connection.status === "connected" || connection.status === "read_only").length;

    return {
      providerConnections: { total: providerRows.length, ready, attention: providerRows.length - ready },
      pendingApprovals,
      unknownExecutions,
      activeTokens,
      recentExecutions: recentExecutions.map((execution) => ({ id: execution.id, toolName: execution.toolName, state: execution.state, updatedAt: execution.updatedAt.toISOString() })),
      latestAuditEvent: latestAuditEvent ? { eventType: latestAuditEvent.eventType, createdAt: latestAuditEvent.createdAt.toISOString() } : null,
    };
  } catch (cause) {
    if (cause instanceof AppError) throw cause;
    throw new AppError({ code: "DATABASE_UNAVAILABLE", requestId: ctx.requestId, stage: "authorization", cause });
  }
}

async function assertLiveWorkspaceMember(ctx: TenantContext) {
  if (!ctx.actorUserId || !ctx.membershipId) {
    throw new AppError({ code: "ACCESS_DENIED", requestId: ctx.requestId, stage: "authorization" });
  }
  const membership = await getPrisma().workspaceMember.findFirst({
    where: { id: ctx.membershipId, workspaceId: ctx.workspaceId, userId: ctx.actorUserId, status: "active", workspace: { status: "active" } },
    select: { id: true },
  });
  if (!membership) {
    throw new AppError({ code: "ACCESS_DENIED", requestId: ctx.requestId, stage: "authorization" });
  }
}
