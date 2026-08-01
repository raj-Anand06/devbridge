"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";

import { AppError, isAppError } from "@/lib/errors/app-error";
import { generateRequestId } from "@/server/http/request-context";
import { reconcileLocalVercelDeploymentStatus } from "@/server/providers/vercel/read-adapter";
import { resolveDashboardTenant } from "@/server/tenant/dashboard-tenant";

export async function reconcileVercelExecutionAction(slug: string, formData: FormData): Promise<void> {
  const requestId = generateRequestId();
  let redirectPath = reconciliationPath(slug);

  try {
    const tenant = await resolveDashboardTenant(slug, requestId);
    if (tenant.ctx.role !== "OWNER" && tenant.ctx.role !== "ADMIN") {
      throw new AppError({ code: "ACCESS_DENIED", requestId, stage: "authorization" });
    }

    const executionRecordId = String(formData.get("execution_record_id") ?? "");
    const project = String(formData.get("project") ?? "");
    const teamId = String(formData.get("team_id") ?? "").trim() || undefined;
    const teamSlug = String(formData.get("team_slug") ?? "").trim() || undefined;
    const result = await reconcileLocalVercelDeploymentStatus(tenant.ctx, {
      executionRecordId,
      project,
      teamId,
      teamSlug,
    });

    revalidatePath(reconciliationPath(tenant.workspace.slug));
    revalidatePath(`/w/${encodeURIComponent(tenant.workspace.slug)}/activity`);
    revalidatePath(`/w/${encodeURIComponent(tenant.workspace.slug)}/audit`);
    const state = result.safeResult?.reconciliation.state ?? "completed";
    redirectPath = `${reconciliationPath(tenant.workspace.slug)}?reconciliation_action=${encodeURIComponent(state)}`;
  } catch (error) {
    const safeError = isAppError(error)
      ? error
      : new AppError({ code: "INTERNAL_ERROR", requestId, stage: "reconciliation", cause: error });
    redirectPath = `${reconciliationPath(slug)}?reconciliation_error=${encodeURIComponent(safeError.code)}&request_id=${encodeURIComponent(safeError.requestId)}`;
  }

  redirect(redirectPath);
}

function reconciliationPath(slug: string) {
  return `/w/${encodeURIComponent(slug)}/reconciliation`;
}
