import { DashboardPageHeader, SafePanel } from "@/components/dashboard/page-frame";
import { generateRequestId } from "@/server/http/request-context";
import { getMcpTokenDashboardForTenant } from "@/server/repositories/mcp-tokens";
import { requireDashboardTenantForRoute } from "../_lib/require-dashboard-tenant";
import { CreateTokenForm } from "./create-token-form";
import { TokenList } from "./token-list";

export default async function McpTokensPage({
  params,
}: Readonly<{
  params: Promise<{ slug: string }>;
}>) {
  const { slug } = await params;
  const tenant = await requireDashboardTenantForRoute(slug, generateRequestId());
  const dashboard = await getMcpTokenDashboardForTenant(tenant.ctx);

  return (
    <div className="space-y-8">
      <DashboardPageHeader
        eyebrow="MCP Tokens"
        title="Token metadata and IDE setup"
        description="Issue read-only MCP credentials with one-time reveal, durable revocation, and live workspace authorization. Raw tokens never reappear after dismissal."
      />

      <SafePanel
        title="Create a token"
        description="The raw credential exists only in the one-time response. DevBridge stores its HMAC digest and safe metadata."
      >
        <CreateTokenForm slug={tenant.workspace.slug} canCreate={dashboard.canCreate} />
      </SafePanel>

      <SafePanel
        title="Issued tokens"
        description="Only labels, prefixes, scopes, timestamps, and revocation state are rendered after creation."
      >
        <TokenList
          slug={tenant.workspace.slug}
          tokens={dashboard.tokens}
          canRevoke={dashboard.canRevoke}
        />
      </SafePanel>
    </div>
  );
}
