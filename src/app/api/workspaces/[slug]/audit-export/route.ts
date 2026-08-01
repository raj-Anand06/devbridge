import { cookies } from "next/headers";
import { NextResponse } from "next/server";

import { isAppError } from "@/lib/errors/app-error";
import { AUDIT_EXPORT_COOKIE } from "@/server/audit/export-cookie";
import { generateRequestId } from "@/server/http/request-context";
import { consumeAuditExportForTenant } from "@/server/repositories/audit-exports";
import { resolveDashboardTenant } from "@/server/tenant/dashboard-tenant";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(
  request: Request,
  context: { params: Promise<{ slug: string }> },
) {
  const { slug } = await context.params;
  const requestId = generateRequestId();
  const cookieStore = await cookies();
  const rawToken = cookieStore.get(AUDIT_EXPORT_COOKIE)?.value ?? "";

  try {
    const tenant = await resolveDashboardTenant(slug, requestId);
    const result = await consumeAuditExportForTenant(tenant.ctx, rawToken);
    const response = new NextResponse(result.csv, {
      status: 200,
      headers: {
        "content-type": "text/csv; charset=utf-8",
        "content-disposition": `attachment; filename="${result.filename}"`,
        "cache-control": "no-store, private",
        "x-content-type-options": "nosniff",
        "x-request-id": requestId,
      },
    });
    response.cookies.set(AUDIT_EXPORT_COOKIE, "", {
      httpOnly: true,
      sameSite: "strict",
      path: "/",
      maxAge: 0,
    });
    return response;
  } catch (error) {
    const code = isAppError(error) ? error.code : "INTERNAL_ERROR";
    const safeRequestId = isAppError(error) ? error.requestId : requestId;
    const url = new URL(`/w/${encodeURIComponent(slug)}/audit`, request.url);
    url.searchParams.set("export_error", code);
    url.searchParams.set("request_id", safeRequestId);
    const response = NextResponse.redirect(url);
    response.cookies.set(AUDIT_EXPORT_COOKIE, "", {
      httpOnly: true,
      sameSite: "strict",
      path: "/",
      maxAge: 0,
    });
    return response;
  }
}
