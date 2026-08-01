import "server-only";

import { AppError } from "@/lib/errors/app-error";
import { getPrisma } from "@/server/db/prisma";
import type { TenantContext } from "@/server/tenant/context";

const DEPLOYMENT_TOOL_NAMES = ["trigger_preview_deployment"] as const;

export type DeploymentActivitySummary = {
  approvalRequestId: string;
  providerConnectionId: string | null;
  toolName: string;
  risk: string;
  approvalStatus: string;
  safeSummary: string;
  requestedAt: string;
  expiresAt: string;
  decidedAt: string | null;
  consumedAt: string | null;
  execution: {
    id: string;
    state: string;
    providerBoundaryAt: string | null;
    providerRequestId: string | null;
    errorCode: string | null;
    createdAt: string;
    updatedAt: string;
  } | null;
};

export async function listDeploymentActivityForTenant(
  ctx: TenantContext,
): Promise<DeploymentActivitySummary[]> {
  try {
    const rows = await getPrisma().approvalRequest.findMany({
      where: {
        workspaceId: ctx.workspaceId,
        toolName: {
          in: [...DEPLOYMENT_TOOL_NAMES],
        },
      },
      orderBy: {
        createdAt: "desc",
      },
      take: 50,
      select: {
        id: true,
        providerConnectionId: true,
        toolName: true,
        risk: true,
        status: true,
        safeSummary: true,
        createdAt: true,
        expiresAt: true,
        decidedAt: true,
        consumedAt: true,
        executions: {
          orderBy: {
            createdAt: "desc",
          },
          take: 1,
          select: {
            id: true,
            state: true,
            providerBoundaryAt: true,
            providerRequestId: true,
            errorCode: true,
            createdAt: true,
            updatedAt: true,
          },
        },
      },
    });

    return rows.map((row) => {
      const execution = row.executions[0] ?? null;

      return {
        approvalRequestId: row.id,
        providerConnectionId: row.providerConnectionId,
        toolName: row.toolName,
        risk: row.risk,
        approvalStatus: row.status,
        safeSummary: row.safeSummary,
        requestedAt: row.createdAt.toISOString(),
        expiresAt: row.expiresAt.toISOString(),
        decidedAt: row.decidedAt?.toISOString() ?? null,
        consumedAt: row.consumedAt?.toISOString() ?? null,
        execution: execution
          ? {
              id: execution.id,
              state: execution.state,
              providerBoundaryAt: execution.providerBoundaryAt?.toISOString() ?? null,
              providerRequestId: execution.providerRequestId,
              errorCode: execution.errorCode,
              createdAt: execution.createdAt.toISOString(),
              updatedAt: execution.updatedAt.toISOString(),
            }
          : null,
      };
    });
  } catch (cause) {
    throw new AppError({
      code: "DATABASE_UNAVAILABLE",
      requestId: ctx.requestId,
      stage: "validation",
      cause,
    });
  }
}
