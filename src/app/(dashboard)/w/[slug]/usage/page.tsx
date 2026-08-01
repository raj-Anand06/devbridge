import { DashboardPageHeader, MetricCard, SafePanel, StatusBadge } from "@/components/dashboard/page-frame";
import { generateRequestId } from "@/server/http/request-context";
import { getWorkspaceUsageForTenant } from "@/server/repositories/workspace-usage";
import { requireDashboardTenantForRoute } from "../_lib/require-dashboard-tenant";

export default async function UsagePage({
  params,
}: Readonly<{
  params: Promise<{ slug: string }>;
}>) {
  const { slug } = await params;
  const tenant = await requireDashboardTenantForRoute(slug, generateRequestId());
  const canViewUsage = tenant.ctx.role === "OWNER" || tenant.ctx.role === "ADMIN";
  const usage = canViewUsage ? await getWorkspaceUsageForTenant(tenant.ctx) : null;

  return (
    <div className="space-y-8">
      <DashboardPageHeader
        eyebrow="Usage"
        title="Quota and saturation"
        description="Safe workspace aggregates are available to Owners and Admins. Redis-backed rate limits, circuit state, and provider quota telemetry remain unavailable until their operational backend is configured."
      />

      <SafePanel
        title="Workspace activity counts"
        description="Counts are scoped to this workspace and never expose raw MCP tokens, provider credentials, provider objects, invitation links, or audit payloads."
      >
        {!usage ? (
          <p className="rounded-2xl border border-dashed border-border bg-background/50 p-6 text-center text-sm leading-6 text-muted-foreground">
            Usage aggregates are available to workspace Owners and Admins. Your current role can still use the governed product features allowed by policy.
          </p>
        ) : (
          <>
            <section className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
              <MetricCard label="Active members" value={String(usage.activeMembers)} detail="Current active workspace memberships." />
              <MetricCard label="Active MCP tokens" value={String(usage.activeMcpTokens)} detail="Unrevoked, unexpired token metadata only." />
              <MetricCard label="Connected providers" value={String(usage.connectedProviders)} detail="Connected or read-only provider records." />
              <MetricCard label="Pending approvals" value={String(usage.pendingApprovals)} detail="Unexpired approval decisions awaiting review." />
              <MetricCard label="Pending invitations" value={String(usage.activeInvitations)} detail="Unexpired capability links awaiting acceptance." />
              <MetricCard label="Reserved executions" value={String(usage.reservedExecutions)} detail="Pre-provider executions that remain reserved." />
              <MetricCard label="Unknown outcomes" value={String(usage.unknownExecutions)} detail="Records requiring read-only reconciliation." />
              <MetricCard label="Audit events" value={String(usage.auditEventCount)} detail={`${usage.auditEventsLast24Hours} appended in the last 24 hours.`} />
            </section>

            <div className="mt-7 grid gap-4 lg:grid-cols-2">
              <div className="rounded-2xl border border-border bg-background/50 p-4">
                <h3 className="font-medium">Provider categories</h3>
                <div className="mt-3 flex flex-wrap gap-2">
                  {usage.providerKinds.length > 0 ? usage.providerKinds.map((provider) => (
                    <StatusBadge key={provider.provider}>{provider.provider}: {provider.count}</StatusBadge>
                  )) : <span className="text-sm text-muted-foreground">No active provider connections.</span>}
                </div>
              </div>
              <div className="rounded-2xl border border-border bg-background/50 p-4">
                <h3 className="font-medium">Telemetry availability</h3>
                <p className="mt-2 text-sm leading-6 text-muted-foreground">
                  Rate-limit windows, provider backoff, circuit state, and external quota consumption require Redis and observability integrations. This page does not estimate those values.
                </p>
              </div>
            </div>
          </>
        )}
      </SafePanel>
    </div>
  );
}
