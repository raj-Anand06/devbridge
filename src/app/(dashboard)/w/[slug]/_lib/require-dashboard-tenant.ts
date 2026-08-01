import { notFound, redirect } from "next/navigation";

import { isAppError } from "@/lib/errors/app-error";
import { resolveDashboardTenant } from "@/server/tenant/dashboard-tenant";

export async function requireDashboardTenantForRoute(slug: string, requestId: string) {
  try {
    return await resolveDashboardTenant(slug, requestId);
  } catch (error) {
    if (isAppError(error)) {
      if (error.code === "AUTH_REQUIRED") {
        redirect(`/login?callbackUrl=${encodeURIComponent(`/w/${slug}/overview`)}`);
      }

      if (error.code === "NOT_FOUND") {
        notFound();
      }
    }

    throw error;
  }
}
