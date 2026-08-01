import "server-only";

import { AppError } from "@/lib/errors/app-error";
import { requireDashboardSession } from "@/server/auth/dashboard-session";
import { getPrisma } from "@/server/db/prisma";
import type { TenantContext, WorkspaceRole, WorkspaceStatus } from "@/server/tenant/context";

const WORKSPACE_SLUG_PATTERN = /^[a-z0-9](?:[a-z0-9]|-(?=[a-z0-9])){1,46}[a-z0-9]$/;

export type DashboardTenant = {
  ctx: TenantContext;
  workspace: {
    id: string;
    name: string;
    slug: string;
    status: WorkspaceStatus;
  };
};

export async function resolveDashboardTenant(
  slug: string,
  requestId: string,
): Promise<DashboardTenant> {
  if (!WORKSPACE_SLUG_PATTERN.test(slug)) {
    throw new AppError({
      code: "NOT_FOUND",
      requestId,
      stage: "authorization",
    });
  }

  const session = await requireDashboardSession(requestId);
  const prisma = getConfiguredPrisma(requestId);

  try {
    const membership = await prisma.workspaceMember.findFirst({
      where: {
        userId: session.user.id,
        status: "active",
        workspace: {
          slug,
          status: {
            notIn: ["deleting", "deleted"],
          },
        },
      },
      include: {
        workspace: {
          select: {
            id: true,
            name: true,
            slug: true,
            status: true,
            policyVersion: true,
          },
        },
      },
    });

    if (!membership) {
      throw new AppError({
        code: "NOT_FOUND",
        requestId,
        stage: "authorization",
      });
    }

    return {
      ctx: {
        workspaceId: membership.workspaceId,
        actorUserId: session.user.id,
        membershipId: membership.id,
        role: membership.role as WorkspaceRole,
        workspaceStatus: membership.workspace.status as WorkspaceStatus,
        policyVersion: membership.workspace.policyVersion,
        requestId,
        actorType: "user",
        authSource: "dashboard",
      },
      workspace: {
        id: membership.workspace.id,
        name: membership.workspace.name,
        slug: membership.workspace.slug,
        status: membership.workspace.status as WorkspaceStatus,
      },
    };
  } catch (cause) {
    if (cause instanceof AppError) {
      throw cause;
    }

    throw new AppError({
      code: "DATABASE_UNAVAILABLE",
      requestId,
      stage: "authorization",
      cause,
    });
  }
}

function getConfiguredPrisma(requestId: string) {
  try {
    return getPrisma();
  } catch (cause) {
    throw new AppError({
      code: "CONFIGURATION_INVALID",
      requestId,
      stage: "authorization",
      cause,
    });
  }
}
