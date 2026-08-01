import {
  DashboardPageHeader,
  EmptyState,
  SafePanel,
  StatusBadge,
} from "@/components/dashboard/page-frame";
import { generateRequestId } from "@/server/http/request-context";
import { listExecutionRecordsForTenant } from "@/server/repositories/executions";
import { requireDashboardTenantForRoute } from "../_lib/require-dashboard-tenant";
import { reconcileVercelExecutionAction } from "./actions";

const RECONCILIATION_STATES = new Set([
  "unknown",
  "failed_timeout",
  "reconciliation_pending",
  "reconciliation_unresolved",
]);

export default async function ReconciliationPage({
  params,
  searchParams,
}: Readonly<{
  params: Promise<{ slug: string }>;
  searchParams: Promise<{
    reconciliation_action?: string;
    reconciliation_error?: string;
    request_id?: string;
  }>;
}>) {
  const { slug } = await params;
  const query = await searchParams;
  const tenant = await requireDashboardTenantForRoute(slug, generateRequestId());
  const executions = await listExecutionRecordsForTenant(tenant.ctx);
  const uncertainExecutions = executions.filter((execution) => RECONCILIATION_STATES.has(execution.state));
  const canReconcile = tenant.ctx.role === "OWNER" || tenant.ctx.role === "ADMIN";
  const message = query.reconciliation_action
    ? `Read-only reconciliation completed with state: ${query.reconciliation_action.replace(/_/g, " ")}.`
    : query.reconciliation_error
      ? `Reconciliation failed safely. Code: ${query.reconciliation_error}${
          query.request_id ? ` Request: ${query.request_id}` : ""
        }`
      : null;

  return (
    <div className="space-y-8">
      <DashboardPageHeader
        eyebrow="Recovery"
        title="Unknown outcome reconciliation"
        description="A post-boundary timeout is never permission to repeat a provider write. This page performs documented read-only evidence checks and records any resolved state."
      />

      <SafePanel
        title="Uncertain executions"
        description="Only execution records with unknown, timeout, or unresolved reconciliation states appear here. Vercel is the currently available reconciliation adapter."
      >
        {message ? (
          <div className="mb-5 rounded-2xl border border-border bg-background/60 p-4 text-sm text-muted-foreground">
            {message}
          </div>
        ) : null}
        {uncertainExecutions.length === 0 ? (
          <EmptyState
            title="No uncertain execution outcomes"
            description="There is nothing to reconcile. Reserved, succeeded, failed-known, and aborted-before-provider records do not appear here."
          />
        ) : (
          <div className="space-y-5">
            {uncertainExecutions.map((execution) => (
              <article key={execution.id} className="rounded-2xl border border-border bg-background/50 p-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h2 className="font-medium">{execution.toolName}</h2>
                    <p className="mt-1 font-mono text-xs text-muted-foreground">{execution.id}</p>
                  </div>
                  <StatusBadge>{execution.state}</StatusBadge>
                </div>
                <p className="mt-3 text-sm text-muted-foreground">
                  Provider boundary: {execution.providerBoundaryAt ? new Date(execution.providerBoundaryAt).toLocaleString() : "not recorded"}. No write retry is available.
                </p>
                <form action={reconcileVercelExecutionAction.bind(null, tenant.workspace.slug)} className="mt-4 grid gap-3 md:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_minmax(0,1fr)_auto] md:items-end">
                  <input type="hidden" name="execution_record_id" value={execution.id} />
                  <label className="text-sm"><span className="font-medium">Vercel project</span><input name="project" required maxLength={120} placeholder="e-commerce" disabled={!canReconcile} className="mt-2 block w-full rounded-xl border border-border bg-background px-3 py-2 font-mono text-sm disabled:cursor-not-allowed disabled:opacity-50" /></label>
                  <label className="text-sm"><span className="font-medium">Team ID optional</span><input name="team_id" maxLength={90} placeholder="team_..." disabled={!canReconcile} className="mt-2 block w-full rounded-xl border border-border bg-background px-3 py-2 font-mono text-sm disabled:cursor-not-allowed disabled:opacity-50" /></label>
                  <label className="text-sm"><span className="font-medium">Team slug optional</span><input name="team_slug" maxLength={80} placeholder="your-team-slug" disabled={!canReconcile} className="mt-2 block w-full rounded-xl border border-border bg-background px-3 py-2 font-mono text-sm disabled:cursor-not-allowed disabled:opacity-50" /></label>
                  <button type="submit" disabled={!canReconcile} className="rounded-full border border-border px-4 py-2 text-sm font-medium disabled:cursor-not-allowed disabled:opacity-50">Run read-only check</button>
                </form>
                <p className="mt-3 text-xs leading-5 text-muted-foreground">
                  Supply either team ID or team slug, not both. DevBridge reads deployment status only, updates the durable execution record if evidence resolves it, and appends audit evidence. It never replays the original write.
                </p>
              </article>
            ))}
          </div>
        )}
      </SafePanel>
    </div>
  );
}
