import {
  DashboardPageHeader,
  EmptyState,
  MetricCard,
  SafePanel,
  StatusBadge,
} from "@/components/dashboard/page-frame";
import { generateRequestId } from "@/server/http/request-context";
import { getWorkspaceOverviewForTenant } from "@/server/repositories/workspace-overview";
import { requireDashboardTenantForRoute } from "../_lib/require-dashboard-tenant";

export default async function WorkspaceOverviewPage({
  params,
}: Readonly<{
  params: Promise<{ slug: string }>;
}>) {
  const { slug } = await params;
  const tenant = await requireDashboardTenantForRoute(slug, generateRequestId());
  const overview = await getWorkspaceOverviewForTenant(tenant.ctx);
  const providerHealth =
    overview.providerConnections.total === 0
      ? "Not connected"
      : `${overview.providerConnections.ready}/${overview.providerConnections.total}`;

  return (
    <div className="space-y-8">
      <DashboardPageHeader
        eyebrow="Overview"
        title="Workspace health and setup"
        description={`Live safe health summary for ${tenant.workspace.name}. Workspace membership is resolved before tenant data is rendered.`}
      />

      <section className="grid gap-4 md:grid-cols-4">
        <MetricCard
          label="Provider health"
          value={providerHealth}
          detail={
            overview.providerConnections.attention > 0
              ? `${overview.providerConnections.attention} needs attention.`
              : "Connected/read-only providers are ready."
          }
        />
        <MetricCard
          label="Pending approvals"
          value={String(overview.pendingApprovals)}
          detail="Unexpired governed requests awaiting a decision."
        />
        <MetricCard
          label="Unknown outcomes"
          value={String(overview.unknownExecutions)}
          detail="Only read-only reconciliation can resolve these."
        />
        <MetricCard
          label="Active MCP tokens"
          value={String(overview.activeTokens)}
          detail="Token values are never rendered."
        />
      </section>

      <div className="grid gap-4 lg:grid-cols-[1.1fr_0.9fr]">
        <SafePanel
          title="Setup checklist"
          description="Current workspace setup evidence, rendered without a mutation shortcut."
        >
          <ol className="space-y-3">
            {[
              { label: "Workspace created", complete: true },
              { label: "Provider connected", complete: overview.providerConnections.ready > 0 },
              { label: "MCP token created", complete: overview.activeTokens > 0 },
              { label: "Recent governed activity", complete: overview.recentExecutions.length > 0 },
            ].map((item) => (
              <li
                key={item.label}
                className="flex items-center justify-between rounded-xl bg-background/60 p-3"
              >
                <span className="text-sm">{item.label}</span>
                <StatusBadge>{item.complete ? "Complete" : "Pending"}</StatusBadge>
              </li>
            ))}
          </ol>
        </SafePanel>

        <SafePanel
          title="Recent evidence"
          description="Safe execution state and latest audit evidence for this workspace."
        >
          {overview.recentExecutions.length === 0 ? (
            <EmptyState
              title="No governed activity yet"
              description="Read-only provider calls are available through MCP. Provider writes remain governed by approval and provider-boundary controls."
            />
          ) : (
            <div className="space-y-3">
              {overview.recentExecutions.map((execution) => (
                <div key={execution.id} className="rounded-xl border border-border bg-background/60 p-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-sm font-medium">{execution.toolName}</span>
                    <StatusBadge>{execution.state}</StatusBadge>
                  </div>
                  <p className="mt-2 text-xs text-muted-foreground">
                    Updated {new Date(execution.updatedAt).toLocaleString()}
                  </p>
                </div>
              ))}
            </div>
          )}
          <div className="mt-4 border-t border-border pt-4 text-sm text-muted-foreground">
            {overview.latestAuditEvent ? (
              <>
                Latest audit evidence: <span className="font-medium text-foreground">{overview.latestAuditEvent.eventType}</span> at {new Date(overview.latestAuditEvent.createdAt).toLocaleString()}.
              </>
            ) : (
              "No audit evidence is available yet."
            )}
          </div>
        </SafePanel>
      </div>
    </div>
  );
}
