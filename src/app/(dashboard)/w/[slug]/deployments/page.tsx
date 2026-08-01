import {
  DashboardPageHeader,
  EmptyState,
  SafePanel,
  StatusBadge,
} from "@/components/dashboard/page-frame";
import { isAppError } from "@/lib/errors/app-error";
import { generateRequestId } from "@/server/http/request-context";
import {
  getLocalVercelDeploymentStatus,
  type VercelDeploymentStatus,
} from "@/server/providers/vercel/read-adapter";
import { listDeploymentActivityForTenant } from "@/server/repositories/deployments";
import { requireDashboardTenantForRoute } from "../_lib/require-dashboard-tenant";

export default async function DeploymentsPage({
  params,
  searchParams,
}: Readonly<{
  params: Promise<{ slug: string }>;
  searchParams: Promise<{
    project?: string | string[];
    team_id?: string | string[];
    team_slug?: string | string[];
  }>;
}>) {
  const { slug } = await params;
  const query = await searchParams;
  const tenant = await requireDashboardTenantForRoute(slug, generateRequestId());
  const deployments = await listDeploymentActivityForTenant(tenant.ctx);
  const project = firstSearchParam(query.project);
  const teamId = firstSearchParam(query.team_id);
  const teamSlug = firstSearchParam(query.team_slug);
  const lookup = project
    ? await getVercelStatus(tenant.ctx, { project, teamId, teamSlug })
    : null;

  return (
    <div className="space-y-8">
      <DashboardPageHeader
        eyebrow="Deployments"
        title="Read-only deployment status"
        description="Deployment views are evidence surfaces. Promotion, rollback, and rerun actions stay inside the governed MCP tool path."
      />

      <SafePanel
        title="Vercel deployment status"
        description="This safe lookup uses the workspace-scoped Vercel read credential. It never creates, promotes, rolls back, or retries a deployment."
      >
        <form
          method="get"
          action={`/w/${encodeURIComponent(slug)}/deployments`}
          className="grid gap-3 rounded-2xl border border-border bg-background/50 p-4 md:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_minmax(0,1fr)_auto] md:items-end"
        >
          <label className="space-y-2 text-sm">
            <span className="font-medium">Project name</span>
            <input
              name="project"
              defaultValue={project ?? ""}
              required
              maxLength={120}
              autoComplete="off"
              spellCheck={false}
              placeholder="e-commerce"
              className="w-full rounded-xl border border-border bg-background px-3 py-2 font-mono text-sm outline-none transition focus:border-ring"
            />
          </label>
          <label className="space-y-2 text-sm">
            <span className="font-medium">Team ID optional</span>
            <input
              name="team_id"
              defaultValue={teamId ?? ""}
              maxLength={90}
              autoComplete="off"
              spellCheck={false}
              placeholder="team_..."
              className="w-full rounded-xl border border-border bg-background px-3 py-2 font-mono text-sm outline-none transition focus:border-ring"
            />
          </label>
          <label className="space-y-2 text-sm">
            <span className="font-medium">Team slug optional</span>
            <input
              name="team_slug"
              defaultValue={teamSlug ?? ""}
              maxLength={80}
              autoComplete="off"
              spellCheck={false}
              placeholder="your-team-slug"
              className="w-full rounded-xl border border-border bg-background px-3 py-2 font-mono text-sm outline-none transition focus:border-ring"
            />
          </label>
          <button
            type="submit"
            className="inline-flex h-10 w-fit items-center justify-center rounded-full bg-primary px-4 text-sm font-medium text-primary-foreground transition hover:opacity-90"
          >
            Check status
          </button>
        </form>

        <p className="mt-3 text-xs leading-5 text-muted-foreground">
          Supply either a team ID or a team slug, not both. Project and team values are used only
          for this read request and are never treated as credentials.
        </p>

        {lookup?.status ? <VercelStatusResult status={lookup.status} /> : null}
        {lookup?.error ? <VercelStatusError error={lookup.error} /> : null}
      </SafePanel>

      <SafePanel
        title="Deployment list"
        description="Deployment IDs are meaningful only through a provider connection bound to the current workspace."
      >
        {deployments.length === 0 ? (
          <EmptyState
            title="No deployment activity"
            description="Preview deployment approvals and reserved executions will appear here before any real provider write adapter is enabled."
          />
        ) : (
          <div className="overflow-hidden rounded-2xl border border-border">
            <table className="w-full border-collapse text-left text-sm">
              <caption className="sr-only">Deployment activity for this workspace</caption>
              <thead className="bg-background/70 text-muted-foreground">
                <tr>
                  <th scope="col" className="px-4 py-3 font-medium">
                    Request
                  </th>
                  <th scope="col" className="px-4 py-3 font-medium">
                    Approval
                  </th>
                  <th scope="col" className="px-4 py-3 font-medium">
                    Execution
                  </th>
                  <th scope="col" className="px-4 py-3 font-medium">
                    Provider boundary
                  </th>
                  <th scope="col" className="px-4 py-3 font-medium">
                    Updated
                  </th>
                </tr>
              </thead>
              <tbody>
                {deployments.map((deployment) => (
                  <tr
                    key={deployment.approvalRequestId}
                    className="border-t border-border align-top"
                  >
                    <td className="max-w-md px-4 py-3">
                      <div className="font-medium">{deployment.toolName}</div>
                      <p className="mt-1 leading-6 text-muted-foreground">
                        {deployment.safeSummary}
                      </p>
                      <div className="mt-2 font-mono text-xs text-muted-foreground">
                        {deployment.approvalRequestId}
                      </div>
                    </td>
                    <td className="px-4 py-3">
                      <div className="flex flex-wrap gap-2">
                        <StatusBadge>{deployment.approvalStatus}</StatusBadge>
                        <StatusBadge>{deployment.risk}</StatusBadge>
                      </div>
                      <div className="mt-2 text-xs text-muted-foreground">
                        expires {new Date(deployment.expiresAt).toLocaleString()}
                      </div>
                    </td>
                    <td className="px-4 py-3">
                      {deployment.execution ? (
                        <>
                          <StatusBadge>{deployment.execution.state}</StatusBadge>
                          <div className="mt-2 font-mono text-xs text-muted-foreground">
                            {deployment.execution.id}
                          </div>
                          {deployment.execution.errorCode ? (
                            <div className="mt-1 text-xs text-muted-foreground">
                              {deployment.execution.errorCode}
                            </div>
                          ) : null}
                        </>
                      ) : (
                        <span className="text-muted-foreground">not reserved</span>
                      )}
                    </td>
                    <td className="px-4 py-3 text-muted-foreground">
                      {deployment.execution?.providerBoundaryAt
                        ? new Date(
                            deployment.execution.providerBoundaryAt,
                          ).toLocaleString()
                        : "not reached"}
                    </td>
                    <td className="px-4 py-3 text-muted-foreground">
                      {new Date(
                        deployment.execution?.updatedAt ?? deployment.requestedAt,
                      ).toLocaleString()}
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

type VercelLookupInput = {
  project: string;
  teamId?: string;
  teamSlug?: string;
};

async function getVercelStatus(
  ctx: Parameters<typeof getLocalVercelDeploymentStatus>[0],
  input: VercelLookupInput,
): Promise<
  | { status: VercelDeploymentStatus; error?: never }
  | { status?: never; error: { code: string; message: string; requestId: string } }
> {
  try {
    const result = await getLocalVercelDeploymentStatus(ctx, input);

    if (!result.safeResult) {
      return {
        error: {
          code: "PROVIDER_UNAVAILABLE",
          message: "The provider did not return a safe deployment status.",
          requestId: ctx.requestId,
        },
      };
    }

    return { status: result.safeResult };
  } catch (error) {
    if (isAppError(error)) {
      return {
        error: {
          code: error.code,
          message: error.message,
          requestId: error.requestId,
        },
      };
    }

    return {
      error: {
        code: "INTERNAL_ERROR",
        message: "The deployment status could not be loaded.",
        requestId: ctx.requestId,
      },
    };
  }
}

function VercelStatusResult({ status }: Readonly<{ status: VercelDeploymentStatus }>) {
  return (
    <div aria-live="polite" className="mt-5 rounded-2xl border border-border bg-background/50 p-4">
      <div className="flex flex-wrap items-center gap-2">
        <StatusBadge>{status.readAdapterMode}</StatusBadge>
        <StatusBadge>{status.vercelDeploymentState ?? status.localStatus}</StatusBadge>
        {status.vercelDeploymentTarget ? <StatusBadge>{status.vercelDeploymentTarget}</StatusBadge> : null}
      </div>
      <p className="mt-3 text-sm leading-6">{status.safeSummary}</p>
      <dl className="mt-4 grid gap-3 text-sm sm:grid-cols-2 lg:grid-cols-4">
        <div>
          <dt className="text-muted-foreground">Project</dt>
          <dd className="mt-1 font-mono text-xs">{status.project}</dd>
        </div>
        <div>
          <dt className="text-muted-foreground">Deployment ID</dt>
          <dd className="mt-1 break-all font-mono text-xs">
            {status.vercelDeploymentId ?? "No deployment returned"}
          </dd>
        </div>
        <div>
          <dt className="text-muted-foreground">Updated</dt>
          <dd className="mt-1 text-xs">
            {status.updatedAt ? new Date(status.updatedAt).toLocaleString() : "Not available"}
          </dd>
        </div>
        <div>
          <dt className="text-muted-foreground">Provider write</dt>
          <dd className="mt-1 text-xs">{status.providerWriteExecuted ? "Executed" : "Not executed"}</dd>
        </div>
      </dl>
      <p className="mt-4 text-xs leading-5 text-muted-foreground">
        This result is read-only. The external provider was queried, but no Vercel write was
        executed.
      </p>
    </div>
  );
}

function VercelStatusError({
  error,
}: Readonly<{ error: { code: string; message: string; requestId: string } }>) {
  return (
    <div aria-live="polite" className="mt-5 rounded-2xl border border-border bg-background/50 p-4 text-sm">
      <p className="font-medium">{error.message}</p>
      <p className="mt-2 text-muted-foreground">
        Code: <span className="font-mono text-xs">{error.code}</span>
      </p>
      <p className="mt-1 text-muted-foreground">
        Request ID: <span className="font-mono text-xs">{error.requestId}</span>
      </p>
    </div>
  );
}

function firstSearchParam(value: string | string[] | undefined) {
  return typeof value === "string" && value.length > 0 ? value : undefined;
}
