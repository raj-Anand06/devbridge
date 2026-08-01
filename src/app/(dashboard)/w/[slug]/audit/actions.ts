"use server";

import { cookies } from "next/headers";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";

import { AppError, isAppError } from "@/lib/errors/app-error";
import { getRuntimeEnv } from "@/lib/env";
import { AUDIT_EXPORT_COOKIE } from "@/server/audit/export-cookie";
import { generateRequestId } from "@/server/http/request-context";
import { requestAuditExportForTenant } from "@/server/repositories/audit-exports";
import { verifyAuditChainForTenant } from "@/server/repositories/audit-verifications";
import { resolveDashboardTenant } from "@/server/tenant/dashboard-tenant";

export async function requestAuditExportAction(slug: string, formData: FormData): Promise<void> {
  const requestId = generateRequestId();
  let redirectPath = auditPath(slug);

  try {
    const tenant = await resolveDashboardTenant(slug, requestId);
    const result = await requestAuditExportForTenant(tenant.ctx, {
      eventType: String(formData.get("event_type") ?? ""),
      fromDate: String(formData.get("from_date") ?? ""),
      toDate: String(formData.get("to_date") ?? ""),
    });

    const cookieStore = await cookies();
    cookieStore.set(AUDIT_EXPORT_COOKIE, result.rawToken, {
      httpOnly: true,
      sameSite: "strict",
      secure: getRuntimeEnv().DEVBRIDGE_ENVIRONMENT !== "development",
      path: "/",
      maxAge: 15 * 60,
    });

    revalidatePath(auditPath(tenant.workspace.slug));
    redirectPath = `${auditPath(tenant.workspace.slug)}?export_action=ready`;
  } catch (error) {
    const safeError = isAppError(error)
      ? error
      : new AppError({ code: "INTERNAL_ERROR", requestId, stage: "authorization", cause: error });
    redirectPath = `${auditPath(slug)}?export_error=${encodeURIComponent(
      safeError.code,
    )}&request_id=${encodeURIComponent(safeError.requestId)}`;
  }

  redirect(redirectPath);
}

export async function verifyAuditChainAction(slug: string): Promise<void> {
  const requestId = generateRequestId();
  let redirectPath = auditPath(slug);

  try {
    const tenant = await resolveDashboardTenant(slug, requestId);
    const result = await verifyAuditChainForTenant(tenant.ctx);
    revalidatePath(auditPath(tenant.workspace.slug));
    redirectPath = `${auditPath(tenant.workspace.slug)}?verification_status=${encodeURIComponent(
      result.status,
    )}`;
  } catch (error) {
    const safeError = isAppError(error)
      ? error
      : new AppError({ code: "INTERNAL_ERROR", requestId, stage: "authorization", cause: error });
    redirectPath = `${auditPath(slug)}?verification_error=${encodeURIComponent(
      safeError.code,
    )}&request_id=${encodeURIComponent(safeError.requestId)}`;
  }

  redirect(redirectPath);
}

function auditPath(slug: string) {
  return `/w/${encodeURIComponent(slug)}/audit`;
}
