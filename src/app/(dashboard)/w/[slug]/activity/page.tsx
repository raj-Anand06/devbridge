import {
  DashboardPageHeader,
  EmptyState,
  SafePanel,
  StatusBadge,
} from "@/components/dashboard/page-frame";
import { generateRequestId } from "@/server/http/request-context";
import { listExecutionRecordsForTenant } from "@/server/repositories/executions";
import { requireDashboardTenantForRoute } from "../_lib/require-dashboard-tenant";

export default async function ActivityPage({
  params,
}: Readonly<{
  params: Promise<{ slug: string }>;
}>) {
  const { slug } = await params;
  const tenant = await requireDashboardTenantForRoute(slug, generateRequestId());
  const executions = await listExecutionRecordsForTenant(tenant.ctx);

  return (
    <div className="space-y-8">
      <DashboardPageHeader
        eyebrow="Activity"
        title="Tool-call history"
        description="Activity will show redacted tool outcomes, failures, request IDs, and reconciliation hints without storing raw inputs or provider bodies."
      />

      <SafePanel
        title="Recent tool calls"
        description="Rows will be tenant-filtered by workspace and policy before rendering."
      >
        {executions.length === 0 ? (
          <EmptyState
            title="No execution records"
            description="Reserved executions and provider-boundary outcomes will appear here once approved work is consumed."
          />
        ) : (
          <div className="overflow-hidden rounded-2xl border border-border">
            <table className="w-full border-collapse text-left text-sm">
              <caption className="sr-only">Execution records for this workspace</caption>
              <thead className="bg-background/70 text-muted-foreground">
                <tr>
                  <th scope="col" className="px-4 py-3 font-medium">
                    Tool
                  </th>
                  <th scope="col" className="px-4 py-3 font-medium">
                    State
                  </th>
                  <th scope="col" className="px-4 py-3 font-medium">
                    Provider boundary
                  </th>
                  <th scope="col" className="px-4 py-3 font-medium">
                    Error
                  </th>
                  <th scope="col" className="px-4 py-3 font-medium">
                    Updated
                  </th>
                </tr>
              </thead>
              <tbody>
                {executions.map((execution) => (
                  <tr key={execution.id} className="border-t border-border align-top">
                    <td className="px-4 py-3">
                      <div className="font-medium">{execution.toolName}</div>
                      <div className="mt-1 font-mono text-xs text-muted-foreground">
                        {execution.id}
                      </div>
                      {execution.approvalRequestId ? (
                        <div className="mt-1 font-mono text-xs text-muted-foreground">
                          approval {execution.approvalRequestId}
                        </div>
                      ) : null}
                    </td>
                    <td className="px-4 py-3">
                      <StatusBadge>{execution.state}</StatusBadge>
                    </td>
                    <td className="px-4 py-3 text-muted-foreground">
                      {execution.providerBoundaryAt
                        ? new Date(execution.providerBoundaryAt).toLocaleString()
                        : "not reached"}
                    </td>
                    <td className="px-4 py-3 text-muted-foreground">
                      {execution.errorCode ?? "none"}
                    </td>
                    <td className="px-4 py-3 text-muted-foreground">
                      {new Date(execution.updatedAt).toLocaleString()}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </SafePanel>
    </div>
  );
}
