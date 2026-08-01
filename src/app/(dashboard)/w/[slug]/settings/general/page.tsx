import { DashboardPageHeader, SafePanel, StatusBadge } from "@/components/dashboard/page-frame";
import { generateRequestId } from "@/server/http/request-context";
import {
  getWorkspacePolicyForTenant,
  workspacePolicyOptions,
} from "@/server/repositories/workspace-policy";
import { requireDashboardTenantForRoute } from "../../_lib/require-dashboard-tenant";
import { updateWorkspacePolicyAction } from "./actions";

export default async function GeneralSettingsPage({
  params,
  searchParams,
}: Readonly<{
  params: Promise<{ slug: string }>;
  searchParams: Promise<{
    policy_action?: string;
    policy_error?: string;
    policy_version?: string;
    request_id?: string;
  }>;
}>) {
  const { slug } = await params;
  const query = await searchParams;
  const tenant = await requireDashboardTenantForRoute(slug, generateRequestId());
  const policy = await getWorkspacePolicyForTenant(tenant.ctx);
  const canManage = tenant.ctx.role === "OWNER";
  const message = query.policy_action
    ? `Policy ${query.policy_action}${query.policy_version ? ` (v${query.policy_version})` : ""}.`
    : query.policy_error
      ? `Policy update failed safely. Code: ${query.policy_error}${
          query.request_id ? ` Request: ${query.request_id}` : ""
        }`
      : null;

  return (
    <div className="space-y-8">
      <DashboardPageHeader
        eyebrow="Settings"
        title="General workspace settings"
        description="Workspace policy is versioned, server-authoritative, and audited. These controls never enable a direct dashboard provider write."
      />

      <SafePanel
        title="Effective workspace policy"
        description="Only an active Owner can create a new policy version. Admins and Members can inspect the current safe policy metadata."
      >
        {message ? (
          <div className="mb-5 rounded-2xl border border-border bg-background/60 p-4 text-sm text-muted-foreground">
            {message}
          </div>
        ) : null}

        <form action={updateWorkspacePolicyAction.bind(null, tenant.workspace.slug)} className="space-y-7">
          <div className="flex flex-wrap gap-2 text-sm">
            <StatusBadge>policy v{policy.version}</StatusBadge>
            <StatusBadge>{policy.rolloutStage.replace(/_/g, " ")}</StatusBadge>
            <StatusBadge>{canManage ? "Owner controls enabled" : "Read-only"}</StatusBadge>
          </div>

          <label className="block max-w-md text-sm font-medium">
            Rollout stage
            <select
              name="rollout_stage"
              defaultValue={policy.rolloutStage}
              disabled={!canManage}
              className="mt-2 block w-full rounded-xl border border-border bg-background px-3 py-2 text-sm disabled:cursor-not-allowed disabled:opacity-50"
            >
              {workspacePolicyOptions.rolloutStages.map((stage) => (
                <option key={stage} value={stage}>
                  {stage.replace(/_/g, " ")}
                </option>
              ))}
            </select>
          </label>

          <fieldset>
            <legend className="text-sm font-medium">Enabled provider categories</legend>
            <p className="mt-1 text-sm text-muted-foreground">
              Disabling a category blocks future provider-management actions. It does not expose or delete encrypted credentials.
            </p>
            <div className="mt-3 grid gap-3 sm:grid-cols-2">
              {workspacePolicyOptions.providerKinds.map((provider) => (
                <label key={provider} className="flex items-center gap-3 rounded-xl border border-border bg-background/50 px-3 py-2 text-sm">
                  <input
                    type="checkbox"
                    name="enabled_provider_kind"
                    value={provider}
                    defaultChecked={policy.enabledProviderKinds.includes(provider)}
                    disabled={!canManage}
                  />
                  {provider}
                </label>
              ))}
            </div>
          </fieldset>

          <fieldset>
            <legend className="text-sm font-medium">Tool categories</legend>
            <p className="mt-1 text-sm text-muted-foreground">
              Only read tools are available in this implementation. Provider writes remain disabled by the MCP approval and provider-boundary rules.
            </p>
            <div className="mt-3 flex flex-wrap gap-3">
              {workspacePolicyOptions.toolCategories.map((category) => (
                <label key={category} className="flex items-center gap-3 rounded-xl border border-border bg-background/50 px-3 py-2 text-sm">
                  <input
                    type="checkbox"
                    name="enabled_tool_category"
                    value={category}
                    defaultChecked={policy.enabledToolCategories.includes(category)}
                    disabled={!canManage}
                  />
                  {category}
                </label>
              ))}
            </div>
          </fieldset>

          <label className="flex items-start gap-3 rounded-xl border border-border bg-background/50 p-4 text-sm">
            <input
              type="checkbox"
              name="member_self_token_allowed"
              defaultChecked={policy.memberSelfTokenAllowed}
              disabled={!canManage}
              className="mt-0.5"
            />
            <span>
              <span className="block font-medium">Allow Members to create their own read-only MCP token</span>
              <span className="mt-1 block text-muted-foreground">
                Viewer access remains denied. Token creation is still subject to live membership checks and audit logging.
              </span>
            </span>
          </label>

          <div className="flex items-center gap-4">
            <button
              type="submit"
              disabled={!canManage}
              className="rounded-full bg-primary px-4 py-2 text-sm font-medium text-primary-foreground disabled:cursor-not-allowed disabled:opacity-50"
            >
              Save policy revision
            </button>
            <p className="text-xs text-muted-foreground">
              Last recorded update: {new Date(policy.updatedAt).toLocaleString()}
            </p>
          </div>
        </form>
      </SafePanel>
    </div>
  );
}
