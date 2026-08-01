"use server";

import { createHash } from "node:crypto";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";

import { AppError, isAppError } from "@/lib/errors/app-error";
import { getRuntimeEnv } from "@/lib/env";
import { getPrisma } from "@/server/db/prisma";
import { generateRequestId } from "@/server/http/request-context";
import { decideApprovalRequestForTenant } from "@/server/repositories/approvals";
import { resolveDashboardTenant } from "@/server/tenant/dashboard-tenant";
import type { TenantContext } from "@/server/tenant/context";

export async function decideApprovalAction(
  slug: string,
  formData: FormData,
): Promise<void> {
  const requestId = generateRequestId();
  let redirectPath = `/w/${encodeURIComponent(slug)}/approvals`;

  try {
    const approvalRequestId = String(formData.get("approval_request_id") ?? "");
    const decision = String(formData.get("decision") ?? "");

    if (decision !== "approved" && decision !== "rejected") {
      throw new AppError({
        code: "INVALID_REQUEST",
        requestId,
        stage: "validation",
        safeDetails: {
          field: "decision",
        },
      });
    }

    const tenant = await resolveDashboardTenant(slug, requestId);
    const result = await decideApprovalRequestForTenant(
      tenant.ctx,
      approvalRequestId,
      decision,
    );

    revalidatePath(`/w/${tenant.workspace.slug}/approvals`);
    redirectPath = `/w/${encodeURIComponent(
      tenant.workspace.slug,
    )}/approvals?approval_decision=${encodeURIComponent(result.status)}`;
  } catch (error) {
    const safeError = toSafeActionError(error, requestId);
    redirectPath = `/w/${encodeURIComponent(
      slug,
    )}/approvals?approval_error=${encodeURIComponent(
      safeError.code,
    )}&request_id=${encodeURIComponent(safeError.requestId)}`;
  }

  redirect(redirectPath);
}

export async function devApproveAsSecondApproverAction(
  slug: string,
  formData: FormData,
): Promise<void> {
  const requestId = generateRequestId();
  let redirectPath = `/w/${encodeURIComponent(slug)}/approvals`;

  try {
    assertLocalDevelopmentOnly(requestId);

    const approvalRequestId = String(formData.get("approval_request_id") ?? "");
    const tenant = await resolveDashboardTenant(slug, requestId);

    if (tenant.ctx.role !== "OWNER" && tenant.ctx.role !== "ADMIN") {
      throw new AppError({
        code: "ACCESS_DENIED",
        requestId,
        stage: "authorization",
      });
    }

    const devApproverCtx = await createLocalDevApproverContext(tenant.ctx);
    const result = await decideApprovalRequestForTenant(
      devApproverCtx,
      approvalRequestId,
      "approved",
    );

    revalidatePath(`/w/${tenant.workspace.slug}/approvals`);
    redirectPath = `/w/${encodeURIComponent(
      tenant.workspace.slug,
    )}/approvals?approval_decision=${encodeURIComponent(
      `dev_${result.status}`,
    )}`;
  } catch (error) {
    const safeError = toSafeActionError(error, requestId);
    redirectPath = `/w/${encodeURIComponent(
      slug,
    )}/approvals?approval_error=${encodeURIComponent(
      safeError.code,
    )}&request_id=${encodeURIComponent(safeError.requestId)}`;
  }

  redirect(redirectPath);
}

function toSafeActionError(error: unknown, requestId: string) {
  const safeError = isAppError(error)
    ? error
    : new AppError({
        code: "INTERNAL_ERROR",
        requestId,
        stage: "approval",
        cause: error,
      });

  return {
    ok: false as const,
    code: safeError.code,
    message: safeError.message,
    requestId: safeError.requestId,
  };
}

function assertLocalDevelopmentOnly(requestId: string) {
  const env = getRuntimeEnv();

  if (env.DEVBRIDGE_ENVIRONMENT !== "development") {
    throw new AppError({
      code: "ACCESS_DENIED",
      requestId,
      stage: "authorization",
      safeDetails: {
        reason: "development_only",
      },
    });
  }
}

async function createLocalDevApproverContext(ctx: TenantContext): Promise<TenantContext> {
  const prisma = getPrisma();
  const emailHash = createHash("sha256")
    .update(`devbridge-local-second-approver:${ctx.workspaceId}`)
    .digest("hex");

  const user = await prisma.user.upsert({
    where: {
      emailHash,
    },
    create: {
      emailHash,
      name: "DevBridge Local Second Approver",
    },
    update: {
      name: "DevBridge Local Second Approver",
    },
    select: {
      id: true,
    },
  });

  const membership = await prisma.workspaceMember.upsert({
    where: {
      workspaceId_userId: {
        workspaceId: ctx.workspaceId,
        userId: user.id,
      },
    },
    create: {
      workspaceId: ctx.workspaceId,
      userId: user.id,
      role: "ADMIN",
      status: "active",
    },
    update: {
      role: "ADMIN",
      status: "active",
      removedAt: null,
      authorizationVersion: {
        increment: 1,
      },
    },
    select: {
      id: true,
    },
  });

  return {
    ...ctx,
    actorUserId: user.id,
    membershipId: membership.id,
    role: "ADMIN",
    actorType: "user",
    authSource: "dashboard",
  };
}
