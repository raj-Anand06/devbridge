import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { z } from "zod";

import { AppError } from "@/lib/errors/app-error";
import { getRuntimeEnv } from "@/lib/env";
import { toRestError } from "@/lib/errors/map-to-rest";
import { authenticateMcpBearer } from "@/server/auth/mcp-token-auth";
import { getReadiness } from "@/server/health/readiness";
import { makeRequestContext } from "@/server/http/request-context";
import { jsonResponse } from "@/server/http/responses";
import { safeLog } from "@/server/logging/safe-log";
import { enforceMcpAdmissionRateLimit } from "@/server/rate-limit/mcp-admission";
import {
  getGithubAuthenticatedAccount,
  getGithubRepositoryMetadata,
  listGithubRepositories,
  listGithubRecentCommits,
  listGithubPullRequests,
  listGithubRepositoryBranches,
} from "@/server/providers/github/read-adapter";
import {
  getLocalVercelDeploymentStatus,
  listVercelProjects,
  listVercelTeams,
  reconcileLocalVercelDeploymentStatus,
} from "@/server/providers/vercel/read-adapter";
import { createApprovalRequestForTenant } from "@/server/repositories/approvals";
import { listAuditEventsForTenant } from "@/server/repositories/audit-events";
import { listDeploymentActivityForTenant } from "@/server/repositories/deployments";
import {
  abortReservedExecutionBeforeProvider,
  executeReservedProviderWriteOnce,
  listExecutionRecordsForTenant,
  reserveExecutionForApprovedRequest,
} from "@/server/repositories/executions";
import {
  getVercelConnectionReadinessForTenant,
  listProviderConnectionsForTenant,
} from "@/server/repositories/provider-connections";
import type { TenantContext } from "@/server/tenant/context";

export async function handleMcpRequest(request: Request): Promise<Response> {
  const context = makeRequestContext(request);
  const startedAt = performance.now();

  try {
    if (request.method !== "POST") {
      throw new AppError({
        code: "METHOD_NOT_ALLOWED",
        requestId: context.requestId,
        stage: "admission",
      });
    }

    const tenant = await authenticateMcpBearer(request, context.requestId);
    await enforceMcpAdmissionRateLimit(tenant);
    const server = createTenantMcpServer(tenant);
    const transport = createTransport();

    try {
      await server.connect(transport);
      const response = await transport.handleRequest(request);
      return withMcpResponseHeaders(response, context.requestId);
    } finally {
      await server.close();
    }
  } catch (error) {
    const mapped = toRestError(error, context.requestId);
    safeLog({
      level: mapped.status >= 500 ? "error" : "warning",
      event_name: "mcp.tool.complete",
      request_id: context.requestId,
      route_class: "mcp",
      route_name: "/api/mcp",
      outcome: "error",
      error_code: mapped.body.error.code as never,
      duration_ms: Math.round(performance.now() - startedAt),
    });

    return jsonResponse(mapped.body, {
      requestId: context.requestId,
      status: mapped.status,
      cache: "no-store",
      headers: mapped.status === 405 ? { allow: "POST" } : undefined,
    });
  }
}

function createTenantMcpServer(tenant: TenantContext) {
  const server = new McpServer({
    name: "devbridge-mcp",
    version: "0.1.0",
  });

  server.registerTool(
    "health_check",
    {
      title: "Check DevBridge health",
      description: "Returns a safe DevBridge readiness summary.",
      inputSchema: z.object({}),
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
      _meta: {
        "devbridge/risk": "low",
        "devbridge/schemaVersion": "2026-06-27",
      },
    },
    async () => ({
      content: [
        {
          type: "text",
          text: JSON.stringify(getReadiness().body),
        },
      ],
    }),
  );

  server.registerTool(
    "list_provider_connections",
    {
      title: "List provider connections",
      description: "Lists safe provider connection metadata for the current workspace.",
      inputSchema: z.object({}),
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
      _meta: {
        "devbridge/risk": "low",
        "devbridge/schemaVersion": "2026-06-27",
      },
    },
    async () => {
      try {
        const connections = await listProviderConnectionsForTenant(tenant);
        return {
          content: [
            {
              type: "text" as const,
              text: JSON.stringify({ provider_connections: connections }),
            },
          ],
        };
      } catch (error) {
        return toMcpToolError(error, tenant.requestId);
      }
    },
  );

  server.registerTool(
    "get_github_authenticated_user",
    {
      title: "Get connected GitHub account",
      description:
        "Reads safe metadata for the GitHub account connected to the current workspace.",
      inputSchema: z.object({
        provider_connection_id: z
          .string()
          .regex(/^c[a-z0-9]{20,40}$/i)
          .optional(),
      }),
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: true,
      },
      _meta: {
        "devbridge/risk": "low",
        "devbridge/schemaVersion": "2026-07-06",
        "devbridge/providerKind": "github",
      },
    },
    async (input) => {
      try {
        const result = await getGithubAuthenticatedAccount(tenant, {
          providerConnectionId: input.provider_connection_id,
        });

        return {
          content: [
            {
              type: "text" as const,
              text: JSON.stringify({
                provider: "github",
                outcome: result.outcome,
                provider_request_id: result.providerRequestId,
                account: result.safeResult,
              }),
            },
          ],
        };
      } catch (error) {
        return toMcpToolError(error, tenant.requestId);
      }
    },
  );

  server.registerTool(
    "get_github_repository",
    {
      title: "Get GitHub repository metadata",
      description:
        "Reads safe metadata for a GitHub repository through the current workspace provider connection.",
      inputSchema: z.object({
        owner: z
          .string()
          .min(1)
          .max(100)
          .regex(/^[A-Za-z0-9_.-]+$/),
        repo: z
          .string()
          .min(1)
          .max(100)
          .regex(/^[A-Za-z0-9_.-]+$/),
        provider_connection_id: z
          .string()
          .regex(/^c[a-z0-9]{20,40}$/i)
          .optional(),
      }),
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: true,
      },
      _meta: {
        "devbridge/risk": "low",
        "devbridge/schemaVersion": "2026-07-06",
        "devbridge/providerKind": "github",
      },
    },
    async (input) => {
      try {
        const result = await getGithubRepositoryMetadata(tenant, {
          owner: input.owner,
          repo: input.repo,
          providerConnectionId: input.provider_connection_id,
        });

        return {
          content: [
            {
              type: "text" as const,
              text: JSON.stringify({
                provider: "github",
                outcome: result.outcome,
                provider_request_id: result.providerRequestId,
                repository: result.safeResult,
              }),
            },
          ],
        };
      } catch (error) {
        return toMcpToolError(error, tenant.requestId);
      }
    },
  );

  server.registerTool(
    "list_github_repositories",
    {
      title: "List GitHub repositories",
      description:
        "Lists a bounded set of safe repository metadata visible to the current workspace GitHub connection.",
      inputSchema: z.object({
        limit: z.number().int().min(1).max(50).optional(),
        sort: z.enum(["created", "updated", "pushed", "full_name"]).optional(),
        provider_connection_id: z
          .string()
          .regex(/^c[a-z0-9]{20,40}$/i)
          .optional(),
      }),
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: true,
      },
      _meta: {
        "devbridge/risk": "low",
        "devbridge/schemaVersion": "2026-08-02",
        "devbridge/providerKind": "github",
      },
    },
    async (input) => {
      try {
        const result = await listGithubRepositories(tenant, {
          providerConnectionId: input.provider_connection_id,
          limit: input.limit,
          sort: input.sort,
        });
        return {
          content: [
            {
              type: "text" as const,
              text: JSON.stringify({
                provider: "github",
                outcome: result.outcome,
                provider_request_id: result.providerRequestId,
                repositories: result.safeResult,
              }),
            },
          ],
        };
      } catch (error) {
        return toMcpToolError(error, tenant.requestId);
      }
    },
  );

  server.registerTool(
    "list_github_repository_branches",
    {
      title: "List GitHub repository branches",
      description:
        "Lists a bounded set of safe branch names and protection state for one GitHub repository.",
      inputSchema: z.object({
        owner: z
          .string()
          .min(1)
          .max(100)
          .regex(/^[A-Za-z0-9_.-]+$/),
        repo: z
          .string()
          .min(1)
          .max(100)
          .regex(/^[A-Za-z0-9_.-]+$/),
        limit: z.number().int().min(1).max(100).optional(),
        provider_connection_id: z
          .string()
          .regex(/^c[a-z0-9]{20,40}$/i)
          .optional(),
      }),
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: true,
      },
      _meta: {
        "devbridge/risk": "low",
        "devbridge/schemaVersion": "2026-08-02",
        "devbridge/providerKind": "github",
      },
    },
    async (input) => {
      try {
        const result = await listGithubRepositoryBranches(tenant, {
          owner: input.owner,
          repo: input.repo,
          providerConnectionId: input.provider_connection_id,
          limit: input.limit,
        });
        return {
          content: [
            {
              type: "text" as const,
              text: JSON.stringify({
                provider: "github",
                outcome: result.outcome,
                provider_request_id: result.providerRequestId,
                branches: result.safeResult,
              }),
            },
          ],
        };
      } catch (error) {
        return toMcpToolError(error, tenant.requestId);
      }
    },
  );

  server.registerTool(
    "list_github_recent_commits",
    {
      title: "List recent GitHub commits",
      description:
        "Lists bounded safe commit metadata for one repository. Commit messages, diffs, files, and source content are excluded.",
      inputSchema: z.object({
        owner: z.string().min(1).max(100).regex(/^[A-Za-z0-9_.-]+$/),
        repo: z.string().min(1).max(100).regex(/^[A-Za-z0-9_.-]+$/),
        branch: z
          .string()
          .min(1)
          .max(255)
          .regex(/^[A-Za-z0-9._/-]+$/)
          .optional(),
        limit: z.number().int().min(1).max(50).optional(),
        provider_connection_id: z
          .string()
          .regex(/^c[a-z0-9]{20,40}$/i)
          .optional(),
      }),
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: true,
      },
      _meta: {
        "devbridge/risk": "low",
        "devbridge/schemaVersion": "2026-08-02",
        "devbridge/providerKind": "github",
      },
    },
    async (input) => {
      try {
        const result = await listGithubRecentCommits(tenant, {
          owner: input.owner,
          repo: input.repo,
          branch: input.branch,
          limit: input.limit,
          providerConnectionId: input.provider_connection_id,
        });
        return {
          content: [
            {
              type: "text" as const,
              text: JSON.stringify({
                provider: "github",
                outcome: result.outcome,
                provider_request_id: result.providerRequestId,
                commits: result.safeResult,
              }),
            },
          ],
        };
      } catch (error) {
        return toMcpToolError(error, tenant.requestId);
      }
    },
  );

  server.registerTool(
    "list_github_pull_requests",
    {
      title: "List GitHub pull-request metadata",
      description:
        "Lists bounded safe pull-request metadata for one repository. Pull-request titles, bodies, comments, diffs, and changed files are excluded.",
      inputSchema: z.object({
        owner: z.string().min(1).max(100).regex(/^[A-Za-z0-9_.-]+$/),
        repo: z.string().min(1).max(100).regex(/^[A-Za-z0-9_.-]+$/),
        state: z.enum(["open", "closed", "all"]).optional(),
        limit: z.number().int().min(1).max(50).optional(),
        provider_connection_id: z
          .string()
          .regex(/^c[a-z0-9]{20,40}$/i)
          .optional(),
      }),
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: true,
      },
      _meta: {
        "devbridge/risk": "low",
        "devbridge/schemaVersion": "2026-08-02",
        "devbridge/providerKind": "github",
      },
    },
    async (input) => {
      try {
        const result = await listGithubPullRequests(tenant, {
          owner: input.owner,
          repo: input.repo,
          state: input.state,
          limit: input.limit,
          providerConnectionId: input.provider_connection_id,
        });
        return {
          content: [
            {
              type: "text" as const,
              text: JSON.stringify({
                provider: "github",
                outcome: result.outcome,
                provider_request_id: result.providerRequestId,
                pull_requests: result.safeResult,
              }),
            },
          ],
        };
      } catch (error) {
        return toMcpToolError(error, tenant.requestId);
      }
    },
  );

  server.registerTool(
    "request_preview_deployment_approval",
    {
      title: "Request preview deployment approval",
      description:
        "Creates a pending approval request for a future governed preview deployment. This scaffold does not call a provider write endpoint.",
      inputSchema: z.object({
        project: z
          .string()
          .min(1)
          .max(120)
          .regex(/^[A-Za-z0-9_.:/-]+$/),
        git_ref: z
          .string()
          .min(1)
          .max(120)
          .regex(/^[A-Za-z0-9_.:/-]+$/),
        reason: z.string().min(10).max(300),
        provider_connection_id: z
          .string()
          .regex(/^c[a-z0-9]{20,40}$/i)
          .optional(),
      }),
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: false,
      },
      _meta: {
        "devbridge/risk": "high",
        "devbridge/schemaVersion": "2026-07-07",
        "devbridge/providerKind": "vercel",
        "devbridge/requiresApproval": true,
      },
    },
    async (input) => {
      try {
        const approval = await createApprovalRequestForTenant(tenant, {
          toolName: "trigger_preview_deployment",
          risk: "high",
          providerConnectionId: input.provider_connection_id,
          safeSummary: `Preview deployment requested for ${input.project} at ${input.git_ref}. Reason: ${input.reason}`,
          target: {
            provider: "vercel",
            project: input.project,
            git_ref: input.git_ref,
          },
          redactedInput: {
            project: input.project,
            git_ref: input.git_ref,
            reason: input.reason,
          },
        });

        return {
          content: [
            {
              type: "text" as const,
              text: JSON.stringify({
                approval_required: true,
                approval_request: approval,
                next_step:
                  "Open the DevBridge dashboard approvals page for this workspace to approve or reject the request. No provider write has been executed.",
              }),
            },
          ],
        };
      } catch (error) {
        return toMcpToolError(error, tenant.requestId);
      }
    },
  );

  server.registerTool(
    "reserve_preview_deployment_execution",
    {
      title: "Reserve preview deployment execution",
      description:
        "Consumes an approved preview deployment approval and reserves one idempotent execution record. This scaffold does not call a provider write endpoint.",
      inputSchema: z.object({
        approval_request_id: z.string().regex(/^c[a-z0-9]{20,40}$/i),
        idempotency_key: z.string().min(8).max(160).regex(/^[A-Za-z0-9_.:-]+$/),
        project: z
          .string()
          .min(1)
          .max(120)
          .regex(/^[A-Za-z0-9_.:/-]+$/),
        git_ref: z
          .string()
          .min(1)
          .max(120)
          .regex(/^[A-Za-z0-9_.:/-]+$/),
        reason: z.string().min(10).max(300),
        provider_connection_id: z
          .string()
          .regex(/^c[a-z0-9]{20,40}$/i)
          .optional(),
      }),
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
      _meta: {
        "devbridge/risk": "high",
        "devbridge/schemaVersion": "2026-07-07",
        "devbridge/providerKind": "vercel",
        "devbridge/requiresApproval": true,
        "devbridge/providerBoundary": "not_reached",
      },
    },
    async (input) => {
      try {
        const execution = await reserveExecutionForApprovedRequest(tenant, {
          approvalRequestId: input.approval_request_id,
          providerConnectionId: input.provider_connection_id,
          toolName: "trigger_preview_deployment",
          toolVersion: "2026-07-07",
          idempotencyKey: input.idempotency_key,
          target: {
            provider: "vercel",
            project: input.project,
            git_ref: input.git_ref,
          },
          redactedInput: {
            project: input.project,
            git_ref: input.git_ref,
            reason: input.reason,
          },
        });

        return {
          content: [
            {
              type: "text" as const,
              text: JSON.stringify({
                execution_reserved: true,
                execution,
                provider_boundary_reached: false,
                provider_write_executed: false,
                next_step:
                  "A future implementation may use this reserved execution to enter the provider boundary exactly once.",
              }),
            },
          ],
        };
      } catch (error) {
        return toMcpToolError(error, tenant.requestId);
      }
    },
  );

  server.registerTool(
    "simulate_preview_deployment_provider_outcome",
    {
      title: "Simulate a preview deployment provider outcome",
      description:
        "Development-only deterministic provider-write harness. It records the durable claim, boundary, and outcome without calling Vercel or any provider write endpoint.",
      inputSchema: z.object({
        execution_record_id: z.string().regex(/^c[a-z0-9]{20,40}$/i),
        outcome: z.enum(["success", "failure", "unknown"]),
      }),
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
      _meta: {
        "devbridge/risk": "high",
        "devbridge/schemaVersion": "2026-08-02",
        "devbridge/providerKind": "vercel",
        "devbridge/requiresApproval": true,
        "devbridge/providerBoundary": "simulated_development_only",
      },
    },
    async (input) => {
      try {
        if (getRuntimeEnv().DEVBRIDGE_ENVIRONMENT !== "development") {
          throw new AppError({
            code: "ACCESS_DENIED",
            requestId: tenant.requestId,
            stage: "authorization",
          });
        }

        const execution = await executeReservedProviderWriteOnce(tenant, {
          executionRecordId: input.execution_record_id,
          providerKind: "vercel",
          callProvider: async () => ({
            // This is a deterministic fake. No network request or provider
            // mutation occurs, but it exercises the exact durable write path.
            boundaryReached: true,
            providerRequestId: `dev_sim_${input.execution_record_id.slice(-12)}`,
            outcome: input.outcome,
            normalizedErrorCode:
              input.outcome === "failure" ? "PROVIDER_UNAVAILABLE" : undefined,
            safeResult:
              {
                simulated: true,
                provider_write_executed: false,
                deployment_status:
                  input.outcome === "success" ? "READY" : null,
              },
          }),
        });

        return {
          content: [
            {
              type: "text" as const,
              text: JSON.stringify({
                development_simulation: true,
                provider: "vercel",
                execution,
                provider_write_executed: false,
                next_step:
                  "Inspect execution and audit records. Unknown outcomes must be reconciled through read-only evidence and must never be replayed as a provider write.",
              }),
            },
          ],
        };
      } catch (error) {
        return toMcpToolError(error, tenant.requestId);
      }
    },
  );

  server.registerTool(
    "list_execution_records",
    {
      title: "List execution records",
      description:
        "Lists safe execution/idempotency records for the current workspace without raw inputs or provider payloads.",
      inputSchema: z.object({}),
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
      _meta: {
        "devbridge/risk": "low",
        "devbridge/schemaVersion": "2026-07-07",
      },
    },
    async () => {
      try {
        const executions = await listExecutionRecordsForTenant(tenant);
        return {
          content: [
            {
              type: "text" as const,
              text: JSON.stringify({ execution_records: executions }),
            },
          ],
        };
      } catch (error) {
        return toMcpToolError(error, tenant.requestId);
      }
    },
  );

  server.registerTool(
    "list_deployment_activity",
    {
      title: "List deployment activity",
      description:
        "Lists safe deployment approval and execution activity for the current workspace without raw inputs or provider payloads.",
      inputSchema: z.object({}),
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
      _meta: {
        "devbridge/risk": "low",
        "devbridge/schemaVersion": "2026-07-10",
        "devbridge/providerKind": "vercel",
      },
    },
    async () => {
      try {
        const deploymentActivity = await listDeploymentActivityForTenant(tenant);
        return {
          content: [
            {
              type: "text" as const,
              text: JSON.stringify({ deployment_activity: deploymentActivity }),
            },
          ],
        };
      } catch (error) {
        return toMcpToolError(error, tenant.requestId);
      }
    },
  );

  server.registerTool(
    "get_vercel_connection_status",
    {
      title: "Get Vercel connection status",
      description:
        "Reads safe Vercel provider-connection readiness metadata for the current workspace without calling Vercel.",
      inputSchema: z.object({
        provider_connection_id: z
          .string()
          .regex(/^c[a-z0-9]{20,40}$/i)
          .optional(),
      }),
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
      _meta: {
        "devbridge/risk": "low",
        "devbridge/schemaVersion": "2026-07-10",
        "devbridge/providerKind": "vercel",
        "devbridge/providerBoundary": "not_reached",
      },
    },
    async (input) => {
      try {
        const readiness = await getVercelConnectionReadinessForTenant(
          tenant,
          input.provider_connection_id,
        );

        return {
          content: [
            {
              type: "text" as const,
              text: JSON.stringify({
                provider: "vercel",
                provider_boundary_reached: false,
                provider_write_executed: false,
                connection: readiness,
                team_scope_configured: readiness.teamScopeConfigured,
                next_step: readiness.readAdapterEnabled
                  ? "A future read adapter may call Vercel read endpoints through this workspace connection."
                  : "Vercel is linked as metadata only. Add a scoped credential flow before enabling real Vercel reads.",
              }),
            },
          ],
        };
      } catch (error) {
        return toMcpToolError(error, tenant.requestId);
      }
    },
  );

  server.registerTool(
    "list_vercel_projects",
    {
      title: "List Vercel projects",
      description:
        "Lists safe Vercel project metadata visible to the encrypted workspace-scoped Vercel credential.",
      inputSchema: z.object({
        provider_connection_id: z
          .string()
          .regex(/^c[a-z0-9]{20,40}$/i)
          .optional(),
        team_id: z
          .string()
          .regex(/^team_[A-Za-z0-9]{8,80}$/)
          .optional(),
        team_slug: z
          .string()
          .min(1)
          .max(80)
          .regex(/^[a-z0-9-]+$/)
          .optional(),
        limit: z.number().int().min(1).max(50).optional(),
      }),
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: true,
      },
      _meta: {
        "devbridge/risk": "low",
        "devbridge/schemaVersion": "2026-07-31",
        "devbridge/providerKind": "vercel",
        "devbridge/providerBoundary": "read_only",
        "devbridge/providerWriteExecuted": false,
      },
    },
    async (input) => {
      try {
        const result = await listVercelProjects(tenant, {
          providerConnectionId: input.provider_connection_id,
          teamId: input.team_id,
          teamSlug: input.team_slug,
          limit: input.limit,
        });

        return {
          content: [
            {
              type: "text" as const,
              text: JSON.stringify({
                provider: "vercel",
                outcome: result.outcome,
                provider_boundary_reached: result.boundaryReached,
                provider_write_executed: false,
                projects: result.safeResult,
              }),
            },
          ],
        };
      } catch (error) {
        return toMcpToolError(error, tenant.requestId);
      }
    },
  );

  server.registerTool(
    "list_vercel_teams",
    {
      title: "List Vercel teams",
      description:
        "Lists safe Vercel team IDs visible to the encrypted workspace-scoped Vercel credential.",
      inputSchema: z.object({
        provider_connection_id: z
          .string()
          .regex(/^c[a-z0-9]{20,40}$/i)
          .optional(),
        limit: z.number().int().min(1).max(50).optional(),
      }),
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: true,
      },
      _meta: {
        "devbridge/risk": "low",
        "devbridge/schemaVersion": "2026-07-31",
        "devbridge/providerKind": "vercel",
        "devbridge/providerBoundary": "read_only",
        "devbridge/providerWriteExecuted": false,
      },
    },
    async (input) => {
      try {
        const result = await listVercelTeams(tenant, {
          providerConnectionId: input.provider_connection_id,
          limit: input.limit,
        });

        return {
          content: [
            {
              type: "text" as const,
              text: JSON.stringify({
                provider: "vercel",
                outcome: result.outcome,
                provider_boundary_reached: result.boundaryReached,
                provider_write_executed: false,
                teams: result.safeResult,
              }),
            },
          ],
        };
      } catch (error) {
        return toMcpToolError(error, tenant.requestId);
      }
    },
  );

  server.registerTool(
    "get_vercel_deployment_status",
    {
      title: "Get local Vercel deployment status",
      description:
        "Reads local fake Vercel deployment status from DevBridge approval/execution records without calling Vercel.",
      inputSchema: z.object({
        project: z
          .string()
          .min(1)
          .max(120)
          .regex(/^[A-Za-z0-9_.:/-]+$/),
        deployment_id: z
          .string()
          .min(1)
          .max(160)
          .regex(/^[A-Za-z0-9_.:-]+$/)
          .optional(),
        provider_connection_id: z
          .string()
          .regex(/^c[a-z0-9]{20,40}$/i)
          .optional(),
        team_id: z
          .string()
          .regex(/^team_[A-Za-z0-9]{8,80}$/)
          .optional(),
        team_slug: z
          .string()
          .min(1)
          .max(80)
          .regex(/^[a-z0-9-]+$/)
          .optional(),
      }),
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
      _meta: {
        "devbridge/risk": "low",
        "devbridge/schemaVersion": "2026-07-10",
        "devbridge/providerKind": "vercel",
        "devbridge/providerBoundary": "not_reached",
        "devbridge/readAdapterMode": "local_fake",
      },
    },
    async (input) => {
      try {
        const result = await getLocalVercelDeploymentStatus(tenant, {
          project: input.project,
          deploymentId: input.deployment_id,
          providerConnectionId: input.provider_connection_id,
          teamId: input.team_id,
          teamSlug: input.team_slug,
        });

        return {
          content: [
            {
              type: "text" as const,
              text: JSON.stringify({
                provider: "vercel",
                outcome: result.outcome,
                provider_boundary_reached: result.boundaryReached,
                provider_write_executed: false,
                deployment_status: result.safeResult,
              }),
            },
          ],
        };
      } catch (error) {
        return toMcpToolError(error, tenant.requestId);
      }
    },
  );

  server.registerTool(
    "list_audit_events",
    {
      title: "List audit events",
      description:
        "Lists safe audit ledger events for the current workspace without raw provider payloads or secrets.",
      inputSchema: z.object({}),
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
      _meta: {
        "devbridge/risk": "low",
        "devbridge/schemaVersion": "2026-07-10",
      },
    },
    async () => {
      try {
        const auditEvents = await listAuditEventsForTenant(tenant);
        return {
          content: [
            {
              type: "text" as const,
              text: JSON.stringify({ audit_events: auditEvents }),
            },
          ],
        };
      } catch (error) {
        return toMcpToolError(error, tenant.requestId);
      }
    },
  );

  server.registerTool(
    "reconcile_vercel_deployment_status",
    {
      title: "Reconcile local Vercel deployment status",
      description:
        "Runs fake read-only Vercel reconciliation against a DevBridge execution record without calling Vercel or repeating a write.",
      inputSchema: z.object({
        execution_record_id: z.string().regex(/^c[a-z0-9]{20,40}$/i),
        project: z
          .string()
          .min(1)
          .max(120)
          .regex(/^[A-Za-z0-9_.:/-]+$/),
        deployment_id: z
          .string()
          .min(1)
          .max(160)
          .regex(/^[A-Za-z0-9_.:-]+$/)
          .optional(),
        provider_connection_id: z
          .string()
          .regex(/^c[a-z0-9]{20,40}$/i)
          .optional(),
        team_id: z
          .string()
          .regex(/^team_[A-Za-z0-9]{8,80}$/)
          .optional(),
        team_slug: z
          .string()
          .min(1)
          .max(80)
          .regex(/^[a-z0-9-]+$/)
          .optional(),
      }),
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
      _meta: {
        "devbridge/risk": "medium",
        "devbridge/schemaVersion": "2026-07-10",
        "devbridge/providerKind": "vercel",
        "devbridge/providerBoundary": "not_reached",
        "devbridge/readAdapterMode": "local_fake",
        "devbridge/providerWriteExecuted": false,
      },
    },
    async (input) => {
      try {
        const result = await reconcileLocalVercelDeploymentStatus(tenant, {
          executionRecordId: input.execution_record_id,
          project: input.project,
          deploymentId: input.deployment_id,
          providerConnectionId: input.provider_connection_id,
          teamId: input.team_id,
          teamSlug: input.team_slug,
        });

        return {
          content: [
            {
              type: "text" as const,
              text: JSON.stringify({
                provider: "vercel",
                outcome: result.outcome,
                provider_boundary_reached: result.boundaryReached,
                provider_write_executed: false,
                reconciliation: result.safeResult,
              }),
            },
          ],
        };
      } catch (error) {
        return toMcpToolError(error, tenant.requestId);
      }
    },
  );

  server.registerTool(
    "abort_reserved_execution_before_provider",
    {
      title: "Abort reserved execution before provider",
      description:
        "Transitions a reserved execution to aborted_pre_boundary without reaching the provider boundary or executing a provider write.",
      inputSchema: z.object({
        execution_record_id: z.string().regex(/^c[a-z0-9]{20,40}$/i),
        safe_reason: z.string().min(6).max(160),
      }),
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: false,
      },
      _meta: {
        "devbridge/risk": "high",
        "devbridge/schemaVersion": "2026-07-07",
        "devbridge/providerBoundary": "not_reached",
        "devbridge/providerWriteExecuted": false,
      },
    },
    async (input) => {
      try {
        const result = await abortReservedExecutionBeforeProvider(tenant, {
          executionRecordId: input.execution_record_id,
          safeReason: input.safe_reason,
        });

        return {
          content: [
            {
              type: "text" as const,
              text: JSON.stringify({
                execution_aborted_pre_boundary: true,
                execution: result,
                provider_boundary_reached: false,
                provider_write_executed: false,
              }),
            },
          ],
        };
      } catch (error) {
        return toMcpToolError(error, tenant.requestId);
      }
    },
  );

  return server;
}

function createTransport() {
  const env = getRuntimeEnv();
  const appUrl = env.NEXT_PUBLIC_APP_URL || env.NEXTAUTH_URL || "http://localhost:3000";
  const url = new URL(appUrl);

  return new WebStandardStreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
    enableJsonResponse: true,
    allowedHosts: [url.host],
    allowedOrigins: [url.origin],
    enableDnsRebindingProtection: true,
  });
}

function toMcpToolError(error: unknown, requestId: string) {
  const mapped = toRestError(error, requestId);

  return {
    isError: true as const,
    content: [
      {
        type: "text" as const,
        text: JSON.stringify(mapped.body.error),
      },
    ],
  };
}

function withMcpResponseHeaders(response: Response, requestId: string) {
  const headers = new Headers(response.headers);
  headers.set("cache-control", "no-store");
  headers.set("x-devbridge-request-id", requestId);

  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}
