import {
  DashboardPageHeader,
  EmptyState,
  SafePanel,
  StatusBadge,
} from "@/components/dashboard/page-frame";
import { listProviderConnectionsForTenant } from "@/server/repositories/provider-connections";
import { generateRequestId } from "@/server/http/request-context";
import { requireDashboardTenantForRoute } from "../_lib/require-dashboard-tenant";
import {
  ConnectGithubIdentityButton,
  ConnectVercelMetadataButton,
  ProviderConnectionActions,
} from "./provider-actions";

export default async function ProvidersPage({
  params,
  searchParams,
}: Readonly<{
  params: Promise<{ slug: string }>;
  searchParams: Promise<{ github_oauth?: string; code?: string; reason?: string }>;
}>) {
  const { slug } = await params;
  const query = await searchParams;
  const tenant = await requireDashboardTenantForRoute(slug, generateRequestId());
  const connections = await listProviderConnectionsForTenant(tenant.ctx);
  const canManageProviders = tenant.ctx.role === "OWNER" || tenant.ctx.role === "ADMIN";
  const oauthMessage =
    query.github_oauth === "connected"
      ? "GitHub OAuth connection completed. The provider credential is encrypted and scoped to this workspace."
      : query.github_oauth === "error"
        ? `GitHub OAuth connection did not complete. Safe code: ${query.code ?? "UNKNOWN"}${
            query.reason ? ` (${query.reason})` : ""
          }`
        : null;

  return (
    <div className="space-y-8">
      <DashboardPageHeader
        eyebrow="Providers"
        title="Provider connections"
        description="Manage workspace-scoped provider metadata without exposing credentials or bypassing the governed MCP provider boundary."
      />

      <ConnectGithubIdentityButton slug={tenant.workspace.slug} canManage={canManageProviders} />
      <ConnectVercelMetadataButton slug={tenant.workspace.slug} canManage={canManageProviders} />

      {oauthMessage ? (
        <div className="rounded-2xl border border-border bg-card p-4 text-sm text-muted-foreground">
          {oauthMessage}
        </div>
      ) : null}

      <SafePanel
        title="Connected providers"
        description="Provider credentials and external identifiers are never rendered directly."
      >
        {connections.length === 0 ? (
          <EmptyState
            title="No providers connected"
            description="Connect GitHub, Vercel, MongoDB, or Jira after provider OAuth and scope verification are implemented."
          />
        ) : (
          <div className="overflow-hidden rounded-2xl border border-border">
            <table className="w-full border-collapse text-left text-sm">
              <caption className="sr-only">Provider connections for this workspace</caption>
              <thead className="bg-background/70 text-muted-foreground">
                <tr>
                  <th scope="col" className="px-4 py-3 font-medium">
                    Provider
                  </th>
                  <th scope="col" className="px-4 py-3 font-medium">
                    Label
                  </th>
                  <th scope="col" className="px-4 py-3 font-medium">
                    Status
                  </th>
                  <th scope="col" className="px-4 py-3 font-medium">
                    Version
                  </th>
                  <th scope="col" className="px-4 py-3 text-right font-medium">
                    Action
                  </th>
                </tr>
              </thead>
              <tbody>
                {connections.map((connection) => (
                  <tr key={connection.id} className="border-t border-border">
                    <td className="px-4 py-3 font-medium">{connection.providerKind}</td>
                    <td className="px-4 py-3 text-muted-foreground">{connection.displayLabel}</td>
                    <td className="px-4 py-3">
                      <StatusBadge>{connection.status}</StatusBadge>
                    </td>
                    <td className="px-4 py-3 font-mono text-xs text-muted-foreground">
                      v{connection.credentialVersion}
                    </td>
                    <td className="px-4 py-3">
                      <ProviderConnectionActions
                        slug={tenant.workspace.slug}
                        connection={connection}
                        canManage={canManageProviders}
                      />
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
