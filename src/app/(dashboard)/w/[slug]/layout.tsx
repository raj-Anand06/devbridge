import { DashboardShell } from "@/components/dashboard/dashboard-shell";
import { generateRequestId } from "@/server/http/request-context";
import { requireDashboardTenantForRoute } from "./_lib/require-dashboard-tenant";

export const dynamic = "force-dynamic";
export const revalidate = 0;

export default async function WorkspaceLayout({
  children,
  params,
}: Readonly<{
  children: React.ReactNode;
  params: Promise<{ slug: string }>;
}>) {
  const { slug } = await params;
  const tenant = await requireDashboardTenantForRoute(slug, generateRequestId());

  return (
    <DashboardShell
      slug={tenant.workspace.slug}
      workspaceName={tenant.workspace.name}
      workspaceStatus={tenant.workspace.status}
      role={tenant.ctx.role ?? "VIEWER"}
    >
      {children}
    </DashboardShell>
  );
}
