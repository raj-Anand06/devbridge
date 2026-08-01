import "server-only";

import { AppError } from "@/lib/errors/app-error";
import { getPrisma } from "@/server/db/prisma";
import { assertActiveTenant, type TenantContext } from "@/server/tenant/context";

export type WorkspaceUsageSummary = {
  activeMembers: number;
  activeMcpTokens: number;
  connectedProviders: number;
  providerKinds: Array<{ provider: string; count: number }>;
  pendingApprovals: number;
  activeInvitations: number;
  reservedExecutions: number;
  unknownExecutions: number;
  auditEventCount: number;
  auditEventsLast24Hours: number;
};

export async function getWorkspaceUsageForTenant(
  ctx: TenantContext,
): Promise<WorkspaceUsageSummary> {
  assertActiveTenant(ctx);

  try {
    await assertLiveUsageReader(ctx);
    const prisma = getPrisma();
    const now = new Date();
    const oneDayAgo = new Date(now.getTime() - 24 * 60 * 60 * 1_000);

    const [
      activeMembers,
      activeMcpTokens,
      providerConnections,
      pendingApprovals,
      activeInvitations,
      reservedExecutions,
      unknownExecutions,
      auditEventCount,
      auditEventsLast24Hours,
    ] = await Promise.all([
      prisma.workspaceMember.count({ where: { workspaceId: ctx.workspaceId, status: "active" } }),
      prisma.mcpToken.count({ where: { workspaceId: ctx.workspaceId, revokedAt: null, OR: [{ expiresAt: null }, { expiresAt: { gt: now } }] } }),
      prisma.providerConnection.findMany({
        where: { workspaceId: ctx.workspaceId, status: { in: ["connected", "read_only"] } },
        select: { providerKind: true },
      }),
      prisma.approvalRequest.count({ where: { workspaceId: ctx.workspaceId, status: "pending", expiresAt: { gt: now } } }),
      prisma.workspaceInvitation.count({ where: { workspaceId: ctx.workspaceId, status: "pending", expiresAt: { gt: now } } }),
      prisma.executionRecord.count({ where: { workspaceId: ctx.workspaceId, state: "reserved" } }),
      prisma.executionRecord.count({ where: { workspaceId: ctx.workspaceId, state: { in: ["unknown", "failed_timeout", "reconciliation_pending", "reconciliation_unresolved"] } } }),
      prisma.auditEvent.count({ where: { workspaceId: ctx.workspaceId } }),
      prisma.auditEvent.count({ where: { workspaceId: ctx.workspaceId, createdAt: { gte: oneDayAgo } } }),
    ]);

    const providerKindCounts = new Map<string, number>();
    for (const connection of providerConnections) {
      providerKindCounts.set(
        connection.providerKind,
        (providerKindCounts.get(connection.providerKind) ?? 0) + 1,
      );
    }

    return {
      activeMembers,
      activeMcpTokens,
      connectedProviders: providerConnections.length,
      providerKinds: Array.from(providerKindCounts.entries())
        .map(([provider, count]) => ({ provider, count }))
        .sort((left, right) => left.provider.localeCompare(right.provider)),
      pendingApprovals,
      activeInvitations,
      reservedExecutions,
      unknownExecutions,
      auditEventCount,
      auditEventsLast24Hours,
    };
  } catch (cause) {
    if (cause instanceof AppError) throw cause;
    throw new AppError({
      code: "DATABASE_UNAVAILABLE",
      requestId: ctx.requestId,
      stage: "authorization",
      cause,
    });
  }
}

async function assertLiveUsageReader(ctx: TenantContext) {
  if (!ctx.actorUserId || !ctx.membershipId) {
    throw new AppError({ code: "ACCESS_DENIED", requestId: ctx.requestId, stage: "authorization" });
  }

  const membership = await getPrisma().workspaceMember.findFirst({
    where: {
      id: ctx.membershipId,
      workspaceId: ctx.workspaceId,
      userId: ctx.actorUserId,
      status: "active",
      role: { in: ["OWNER", "ADMIN"] },
      workspace: { status: "active" },
    },
    select: { id: true },
  });

  if (!membership) {
    throw new AppError({ code: "ACCESS_DENIED", requestId: ctx.requestId, stage: "authorization" });
  }
}
