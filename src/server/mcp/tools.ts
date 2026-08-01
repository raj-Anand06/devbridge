export type ToolRisk = "low" | "medium" | "high" | "critical";
export type ProviderKind = "github" | "vercel" | "mongodb" | "jira";

export type DevBridgeToolDefinition = {
  name: string;
  schemaVersion: string;
  description: string;
  risk: ToolRisk;
  providerKind?: ProviderKind;
  requiresApproval: boolean;
};

export const TOOL_REGISTRY: DevBridgeToolDefinition[] = [
  {
    name: "health_check",
    schemaVersion: "2026-06-27",
    description: "Returns a safe DevBridge readiness summary.",
    risk: "low",
    requiresApproval: false,
  },
  {
    name: "list_provider_connections",
    schemaVersion: "2026-06-27",
    description: "Lists safe provider connection metadata for the current workspace.",
    risk: "low",
    requiresApproval: false,
  },
  {
    name: "get_github_authenticated_user",
    schemaVersion: "2026-07-06",
    description: "Reads safe metadata for the GitHub account connected to this workspace.",
    risk: "low",
    providerKind: "github",
    requiresApproval: false,
  },
  {
    name: "get_github_repository",
    schemaVersion: "2026-07-06",
    description: "Reads safe metadata for a GitHub repository through the connected workspace provider.",
    risk: "low",
    providerKind: "github",
    requiresApproval: false,
  },
  {
    name: "list_github_repositories",
    schemaVersion: "2026-08-02",
    description:
      "Lists a bounded set of safe repository metadata through the connected workspace provider.",
    risk: "low",
    providerKind: "github",
    requiresApproval: false,
  },
  {
    name: "list_github_repository_branches",
    schemaVersion: "2026-08-02",
    description:
      "Lists bounded safe branch metadata for one repository through the connected workspace provider.",
    risk: "low",
    providerKind: "github",
    requiresApproval: false,
  },
  {
    name: "list_github_recent_commits",
    schemaVersion: "2026-08-02",
    description:
      "Lists bounded safe recent-commit metadata without commit messages, diffs, files, or source content.",
    risk: "low",
    providerKind: "github",
    requiresApproval: false,
  },
  {
    name: "list_github_pull_requests",
    schemaVersion: "2026-08-02",
    description:
      "Lists bounded safe pull-request metadata without titles, bodies, comments, diffs, or changed files.",
    risk: "low",
    providerKind: "github",
    requiresApproval: false,
  },
  {
    name: "request_preview_deployment_approval",
    schemaVersion: "2026-07-07",
    description: "Creates a pending approval request for a future governed preview deployment.",
    risk: "high",
    providerKind: "vercel",
    requiresApproval: true,
  },
  {
    name: "reserve_preview_deployment_execution",
    schemaVersion: "2026-07-07",
    description: "Consumes an approved preview deployment approval and reserves one idempotent execution record without calling a provider write endpoint.",
    risk: "high",
    providerKind: "vercel",
    requiresApproval: true,
  },
  {
    name: "list_execution_records",
    schemaVersion: "2026-07-07",
    description: "Lists safe execution/idempotency records for the current workspace.",
    risk: "low",
    requiresApproval: false,
  },
  {
    name: "list_deployment_activity",
    schemaVersion: "2026-07-10",
    description:
      "Lists safe deployment approval/execution activity for the current workspace without raw inputs or provider payloads.",
    risk: "low",
    providerKind: "vercel",
    requiresApproval: false,
  },
  {
    name: "get_vercel_connection_status",
    schemaVersion: "2026-07-10",
    description:
      "Reads safe Vercel provider-connection readiness metadata for the current workspace without calling Vercel.",
    risk: "low",
    providerKind: "vercel",
    requiresApproval: false,
  },
  {
    name: "list_vercel_projects",
    schemaVersion: "2026-07-31",
    description:
      "Lists safe Vercel project metadata visible to the encrypted workspace-scoped Vercel credential.",
    risk: "low",
    providerKind: "vercel",
    requiresApproval: false,
  },
  {
    name: "list_vercel_teams",
    schemaVersion: "2026-07-31",
    description:
      "Lists safe Vercel team IDs visible to the encrypted workspace-scoped Vercel credential.",
    risk: "low",
    providerKind: "vercel",
    requiresApproval: false,
  },
  {
    name: "get_vercel_deployment_status",
    schemaVersion: "2026-07-10",
    description:
      "Reads local fake Vercel deployment status from DevBridge approval/execution records without calling Vercel.",
    risk: "low",
    providerKind: "vercel",
    requiresApproval: false,
  },
  {
    name: "reconcile_vercel_deployment_status",
    schemaVersion: "2026-07-10",
    description:
      "Runs fake read-only Vercel reconciliation against a DevBridge execution record without calling Vercel or repeating a write.",
    risk: "medium",
    providerKind: "vercel",
    requiresApproval: false,
  },
  {
    name: "list_audit_events",
    schemaVersion: "2026-07-10",
    description: "Lists safe audit ledger events for the current workspace.",
    risk: "low",
    requiresApproval: false,
  },
  {
    name: "abort_reserved_execution_before_provider",
    schemaVersion: "2026-07-07",
    description: "Transitions a reserved execution to aborted_pre_boundary without reaching the provider boundary or executing a provider write.",
    risk: "high",
    requiresApproval: true,
  },
  {
    name: "run_readonly_database_query",
    schemaVersion: "2026-06-27",
    description: "Runs an approved read-only MongoDB inspection query.",
    risk: "medium",
    providerKind: "mongodb",
    requiresApproval: false,
  },
  {
    name: "trigger_preview_deployment",
    schemaVersion: "2026-06-27",
    description: "Requests an approved preview deployment through the provider boundary.",
    risk: "high",
    providerKind: "vercel",
    requiresApproval: true,
  },
];
