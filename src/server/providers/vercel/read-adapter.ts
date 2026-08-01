import "server-only";

import { AppError } from "@/lib/errors/app-error";
import type { ProviderCallResult } from "@/server/providers/types";
import { listDeploymentActivityForTenant } from "@/server/repositories/deployments";
import { reconcileExecutionWithReadEvidenceForTenant } from "@/server/repositories/executions";
import {
  getVercelConnectionReadinessForTenant,
  loadVercelApiTokenCredentialForTenant,
} from "@/server/repositories/provider-connections";
import type { TenantContext } from "@/server/tenant/context";

const VERCEL_PROJECT_PATTERN = /^[A-Za-z0-9_.:/-]{1,120}$/;
const VERCEL_DEPLOYMENT_ID_PATTERN = /^[A-Za-z0-9_.:-]{1,160}$/;

export type VercelDeploymentStatusInput = {
  project: string;
  deploymentId?: string;
  providerConnectionId?: string;
  teamId?: string;
  teamSlug?: string;
};

export type VercelDeploymentReconciliationInput = VercelDeploymentStatusInput & {
  executionRecordId: string;
};

export type VercelProjectListInput = {
  providerConnectionId?: string;
  teamId?: string;
  teamSlug?: string;
  limit?: number;
};

export type VercelProjectSummary = {
  providerConnectionId: string;
  providerLabel: string;
  readAdapterMode: "vercel_api";
  id: string;
  name: string;
  framework: string | null;
  latestDeploymentId: string | null;
  latestDeploymentUrl: string | null;
  updatedAt: string | null;
};

export type VercelTeamListInput = {
  providerConnectionId?: string;
  limit?: number;
};

export type VercelTeamSummary = {
  providerConnectionId: string;
  providerLabel: string;
  readAdapterMode: "vercel_api";
  id: string;
  slug: string | null;
  name: string | null;
  createdAt: string | null;
};

export type VercelDeploymentStatus = {
  providerConnectionId: string;
  providerLabel: string;
  providerStatus: string;
  readAdapterMode: "local_fake" | "vercel_api";
  project: string;
  requestedDeploymentId: string | null;
  localStatus:
    | "not_seen_locally"
    | "approval_pending"
    | "approval_approved"
    | "approval_rejected"
    | "approval_expired"
    | "execution_reserved_pre_provider"
    | "execution_aborted_pre_provider"
    | "provider_boundary_reached"
    | "execution_succeeded"
    | "execution_failed"
    | "execution_unknown";
  approvalRequestId: string | null;
  executionRecordId: string | null;
  providerBoundaryReached: boolean;
  providerWriteExecuted: boolean;
  updatedAt: string | null;
  safeSummary: string | null;
  vercelProjectId?: string;
  vercelDeploymentId?: string | null;
  vercelDeploymentUrl?: string | null;
  vercelDeploymentState?: string | null;
  vercelDeploymentTarget?: string | null;
  vercelDeploymentCreatedAt?: string | null;
};

export type VercelDeploymentReconciliation = {
  deploymentStatus: VercelDeploymentStatus;
  reconciliation: {
    executionRecordId: string;
    previousState: string;
    state: string;
    changed: boolean;
    reconciliationRequired: boolean;
    safeObservedStatus: string;
  };
};

export async function getLocalVercelDeploymentStatus(
  ctx: TenantContext,
  input: VercelDeploymentStatusInput,
): Promise<ProviderCallResult<VercelDeploymentStatus>> {
  validateProject(input.project, ctx.requestId);
  if (input.deploymentId) {
    validateDeploymentId(input.deploymentId, ctx.requestId);
  }

  const connection = await getVercelConnectionReadinessForTenant(
    ctx,
    input.providerConnectionId,
  );

  if (connection.readAdapterEnabled) {
    return getRealVercelDeploymentStatus(ctx, input);
  }

  const activities = await listDeploymentActivityForTenant(ctx);
  const matchingActivity =
    activities.find((activity) => summaryMentionsProject(activity.safeSummary, input.project)) ??
    null;

  return {
    boundaryReached: false,
    outcome: "success",
    safeResult: {
      providerConnectionId: connection.providerConnectionId,
      providerLabel: connection.displayLabel,
      providerStatus: connection.status,
      readAdapterMode: "local_fake",
      project: input.project,
      requestedDeploymentId: input.deploymentId ?? null,
      localStatus: matchingActivity
        ? mapLocalStatus(
            matchingActivity.approvalStatus,
            matchingActivity.execution?.state ?? null,
            matchingActivity.execution?.providerBoundaryAt ?? null,
          )
        : "not_seen_locally",
      approvalRequestId: matchingActivity?.approvalRequestId ?? null,
      executionRecordId: matchingActivity?.execution?.id ?? null,
      providerBoundaryReached: Boolean(matchingActivity?.execution?.providerBoundaryAt),
      providerWriteExecuted: false,
      updatedAt:
        matchingActivity?.execution?.updatedAt ??
        matchingActivity?.consumedAt ??
        matchingActivity?.decidedAt ??
        matchingActivity?.requestedAt ??
        null,
      safeSummary: matchingActivity?.safeSummary ?? null,
    },
  };
}

export async function listVercelProjects(
  ctx: TenantContext,
  input: VercelProjectListInput = {},
): Promise<ProviderCallResult<VercelProjectSummary[]>> {
  const credential = await loadVercelApiTokenCredentialForTenant(
    ctx,
    input.providerConnectionId,
  );
  validateVercelTeamSlug(input.teamSlug, ctx.requestId);
  const teamScope = resolveVercelTeamScope(
    ctx,
    input.teamId,
    input.teamSlug,
    credential.teamId,
  );
  const limit = Math.min(Math.max(input.limit ?? 20, 1), 50);
  const url = new URL("https://api.vercel.com/v9/projects");
  url.searchParams.set("limit", String(limit));
  applyVercelTeamScope(url, teamScope.teamId, teamScope.teamSlug);

  const response = await fetchVercelJson(ctx, credential.apiToken, url.toString());

  if (!isRecord(response) || !Array.isArray(response.projects)) {
    throw malformedVercelResponse(ctx);
  }

  return {
    boundaryReached: true,
    outcome: "success",
    safeResult: response.projects.filter(isRecord).map((project) =>
      parseVercelProjectSummary(
        project,
        credential.providerConnectionId,
        credential.displayLabel,
        ctx,
      ),
    ),
  };
}

export async function listVercelTeams(
  ctx: TenantContext,
  input: VercelTeamListInput = {},
): Promise<ProviderCallResult<VercelTeamSummary[]>> {
  const credential = await loadVercelApiTokenCredentialForTenant(
    ctx,
    input.providerConnectionId,
  );
  const limit = Math.min(Math.max(input.limit ?? 20, 1), 50);
  const url = new URL("https://api.vercel.com/v2/teams");
  url.searchParams.set("limit", String(limit));

  const response = await fetchVercelJson(ctx, credential.apiToken, url.toString());

  if (!isRecord(response) || !Array.isArray(response.teams)) {
    throw malformedVercelResponse(ctx);
  }

  return {
    boundaryReached: true,
    outcome: "success",
    safeResult: response.teams.filter(isRecord).map((team) =>
      parseVercelTeamSummary(
        team,
        credential.providerConnectionId,
        credential.displayLabel,
        ctx,
      ),
    ),
  };
}

function applyVercelTeamScope(
  url: URL,
  teamId: string | undefined,
  teamSlug: string | undefined,
) {
  if (teamId) {
    url.searchParams.set("teamId", teamId);
  }
  if (teamSlug) {
    url.searchParams.set("slug", teamSlug);
  }
}

function resolveVercelTeamScope(
  ctx: TenantContext,
  requestedTeamId: string | undefined,
  requestedTeamSlug: string | undefined,
  storedTeamId: string | undefined,
): { teamId?: string; teamSlug?: string } {
  if (requestedTeamId && requestedTeamSlug) {
    throw new AppError({
      code: "INVALID_REQUEST",
      requestId: ctx.requestId,
      stage: "validation",
      safeDetails: {
        field: "team_id",
      },
    });
  }

  if (requestedTeamId) {
    return { teamId: requestedTeamId };
  }

  if (requestedTeamSlug) {
    return { teamSlug: requestedTeamSlug };
  }

  return storedTeamId ? { teamId: storedTeamId } : {};
}

async function getRealVercelDeploymentStatus(
  ctx: TenantContext,
  input: VercelDeploymentStatusInput,
): Promise<ProviderCallResult<VercelDeploymentStatus>> {
  const credential = await loadVercelApiTokenCredentialForTenant(
    ctx,
    input.providerConnectionId,
  );
  validateVercelTeamSlug(input.teamSlug, ctx.requestId);
  const teamScope = resolveVercelTeamScope(
    ctx,
    input.teamId,
    input.teamSlug,
    credential.teamId,
  );
  const project = await fetchVercelProject(
    ctx,
    credential.apiToken,
    input.project,
    teamScope.teamId,
    teamScope.teamSlug,
  );
  const deployment = input.deploymentId
    ? await fetchVercelDeployment(
        ctx,
        credential.apiToken,
        input.deploymentId,
        teamScope.teamId,
        teamScope.teamSlug,
      )
    : await fetchLatestVercelDeployment(
        ctx,
        credential.apiToken,
        project.id,
        teamScope.teamId,
        teamScope.teamSlug,
      );

  return {
    boundaryReached: true,
    outcome: "success",
    safeResult: {
      providerConnectionId: credential.providerConnectionId,
      providerLabel: credential.displayLabel,
      providerStatus: "connected",
      readAdapterMode: "vercel_api",
      project: project.name,
      requestedDeploymentId: input.deploymentId ?? null,
      localStatus: mapVercelDeploymentState(deployment?.state ?? null),
      approvalRequestId: null,
      executionRecordId: null,
      providerBoundaryReached: true,
      providerWriteExecuted: false,
      updatedAt: deployment?.createdAt ?? null,
      safeSummary: deployment
        ? `Vercel deployment ${deployment.id} is ${deployment.state}.`
        : `No Vercel deployment was returned for ${project.name}.`,
      vercelProjectId: project.id,
      vercelDeploymentId: deployment?.id ?? null,
      vercelDeploymentUrl: deployment?.url ?? null,
      vercelDeploymentState: deployment?.state ?? null,
      vercelDeploymentTarget: deployment?.target ?? null,
      vercelDeploymentCreatedAt: deployment?.createdAt ?? null,
    },
  };
}

export async function reconcileLocalVercelDeploymentStatus(
  ctx: TenantContext,
  input: VercelDeploymentReconciliationInput,
): Promise<ProviderCallResult<VercelDeploymentReconciliation>> {
  validateExecutionRecordId(input.executionRecordId, ctx.requestId);
  const status = await getLocalVercelDeploymentStatus(ctx, input);

  if (!status.safeResult) {
    throw new AppError({
      code: "PROVIDER_UNAVAILABLE",
      requestId: ctx.requestId,
      stage: "reconciliation",
      safeDetails: {
        provider: "vercel",
      },
    });
  }

  const resolvedState = mapReconciliationState(status.safeResult.localStatus);
  const reconciliation = await reconcileExecutionWithReadEvidenceForTenant(ctx, {
    executionRecordId: input.executionRecordId,
    providerKind: "vercel",
    reconciliationTool: "get_vercel_deployment_status",
    safeObservedStatus: status.safeResult.localStatus,
    safeSummary:
      status.safeResult.safeSummary ??
      `Local fake Vercel read found ${status.safeResult.localStatus} for ${input.project}.`,
    resolvedState,
  });

  return {
    boundaryReached: false,
    outcome: "success",
    safeResult: {
      deploymentStatus: status.safeResult,
      reconciliation: {
        executionRecordId: reconciliation.executionRecordId,
        previousState: reconciliation.previousState,
        state: reconciliation.state,
        changed: reconciliation.changed,
        reconciliationRequired: reconciliation.reconciliationRequired,
        safeObservedStatus: reconciliation.safeObservedStatus,
      },
    },
  };
}

type SafeVercelProject = {
  id: string;
  name: string;
};

type SafeVercelDeployment = {
  id: string;
  url: string | null;
  state: string;
  target: string | null;
  createdAt: string | null;
};

type VercelProjectResponse = {
  id?: unknown;
  name?: unknown;
};

type VercelProjectListItemResponse = VercelProjectResponse & {
  framework?: unknown;
  updatedAt?: unknown;
  latestDeployments?: unknown;
  latestDeployment?: unknown;
};

type VercelTeamResponse = {
  id?: unknown;
  slug?: unknown;
  name?: unknown;
  createdAt?: unknown;
  created?: unknown;
};

type VercelDeploymentResponse = {
  uid?: unknown;
  id?: unknown;
  url?: unknown;
  state?: unknown;
  target?: unknown;
  created?: unknown;
  createdAt?: unknown;
};

type VercelDeploymentListResponse = {
  deployments?: unknown;
};

async function fetchVercelProject(
  ctx: TenantContext,
  apiToken: string,
  idOrName: string,
  teamId?: string,
  teamSlug?: string,
): Promise<SafeVercelProject> {
  const url = new URL(
    `https://api.vercel.com/v9/projects/${encodeURIComponent(idOrName)}`,
  );
  applyVercelTeamScope(url, teamId, teamSlug);

  const response = await fetchVercelJson(
    ctx,
    apiToken,
    url.toString(),
  );

  if (!isRecord(response)) {
    throw malformedVercelResponse(ctx);
  }

  const body = response as VercelProjectResponse;
  if (typeof body.id !== "string" || typeof body.name !== "string") {
    throw malformedVercelResponse(ctx);
  }

  return {
    id: body.id,
    name: body.name,
  };
}

async function fetchLatestVercelDeployment(
  ctx: TenantContext,
  apiToken: string,
  projectId: string,
  teamId?: string,
  teamSlug?: string,
): Promise<SafeVercelDeployment | null> {
  const url = new URL("https://api.vercel.com/v6/deployments");
  url.searchParams.set("projectId", projectId);
  url.searchParams.set("limit", "1");
  applyVercelTeamScope(url, teamId, teamSlug);

  const response = await fetchVercelJson(ctx, apiToken, url.toString());

  if (!isRecord(response)) {
    throw malformedVercelResponse(ctx);
  }

  const body = response as VercelDeploymentListResponse;
  if (!Array.isArray(body.deployments)) {
    throw malformedVercelResponse(ctx);
  }

  const deployment = body.deployments.find(isRecord);
  return deployment ? parseVercelDeployment(deployment, ctx) : null;
}

async function fetchVercelDeployment(
  ctx: TenantContext,
  apiToken: string,
  deploymentId: string,
  teamId?: string,
  teamSlug?: string,
): Promise<SafeVercelDeployment | null> {
  const url = new URL(
    `https://api.vercel.com/v13/deployments/${encodeURIComponent(deploymentId)}`,
  );
  applyVercelTeamScope(url, teamId, teamSlug);

  const response = await fetchVercelJson(
    ctx,
    apiToken,
    url.toString(),
  );

  if (!isRecord(response)) {
    throw malformedVercelResponse(ctx);
  }

  return parseVercelDeployment(response, ctx);
}

async function fetchVercelJson(
  ctx: TenantContext,
  apiToken: string,
  url: string,
): Promise<unknown> {
  let response: Response;

  try {
    response = await fetch(url, {
      method: "GET",
      headers: {
        authorization: `Bearer ${apiToken}`,
        accept: "application/json",
        "user-agent": "DevBridge-MCP/0.1.0",
      },
      cache: "no-store",
    });
  } catch (cause) {
    throw new AppError({
      code: "PROVIDER_UNAVAILABLE",
      requestId: ctx.requestId,
      stage: "provider_call",
      safeDetails: {
        provider: "vercel",
      },
      cause,
    });
  }

  if (response.status === 401 || response.status === 403) {
    throw new AppError({
      code: "PROVIDER_AUTH_EXPIRED",
      requestId: ctx.requestId,
      stage: "provider_call",
      safeDetails: {
        provider: "vercel",
      },
    });
  }

  if (response.status === 404) {
    throw new AppError({
      code: "NOT_FOUND",
      requestId: ctx.requestId,
      stage: "provider_call",
      safeDetails: {
        provider: "vercel",
      },
    });
  }

  if (!response.ok) {
    throw new AppError({
      code: "PROVIDER_UNAVAILABLE",
      requestId: ctx.requestId,
      stage: "provider_call",
      safeDetails: {
        provider: "vercel",
        status: response.status,
      },
    });
  }

  return response.json();
}

function parseVercelDeployment(
  value: Record<string, unknown>,
  ctx: TenantContext,
): SafeVercelDeployment {
  const body = value as VercelDeploymentResponse;
  const id = typeof body.uid === "string" ? body.uid : body.id;
  const createdValue = body.created ?? body.createdAt;

  if (typeof id !== "string" || typeof body.state !== "string") {
    throw malformedVercelResponse(ctx);
  }

  return {
    id,
    url: typeof body.url === "string" ? normalizeVercelUrl(body.url) : null,
    state: body.state,
    target: typeof body.target === "string" ? body.target : null,
    createdAt:
      typeof createdValue === "number"
        ? new Date(createdValue).toISOString()
        : typeof createdValue === "string"
          ? createdValue
          : null,
  };
}

function parseVercelProjectSummary(
  value: Record<string, unknown>,
  providerConnectionId: string,
  providerLabel: string,
  ctx: TenantContext,
): VercelProjectSummary {
  const body = value as VercelProjectListItemResponse;

  if (typeof body.id !== "string" || typeof body.name !== "string") {
    throw malformedVercelResponse(ctx);
  }

  const latestDeployment = findLatestDeployment(body);

  return {
    providerConnectionId,
    providerLabel,
    readAdapterMode: "vercel_api",
    id: body.id,
    name: body.name,
    framework: typeof body.framework === "string" ? body.framework : null,
    latestDeploymentId: latestDeployment?.id ?? null,
    latestDeploymentUrl: latestDeployment?.url ?? null,
    updatedAt:
      typeof body.updatedAt === "number"
        ? new Date(body.updatedAt).toISOString()
        : typeof body.updatedAt === "string"
          ? body.updatedAt
          : null,
  };
}

function parseVercelTeamSummary(
  value: Record<string, unknown>,
  providerConnectionId: string,
  providerLabel: string,
  ctx: TenantContext,
): VercelTeamSummary {
  const body = value as VercelTeamResponse;
  const createdValue = body.createdAt ?? body.created;

  if (typeof body.id !== "string") {
    throw malformedVercelResponse(ctx);
  }

  return {
    providerConnectionId,
    providerLabel,
    readAdapterMode: "vercel_api",
    id: body.id,
    slug: typeof body.slug === "string" ? body.slug : null,
    name: typeof body.name === "string" ? body.name : null,
    createdAt:
      typeof createdValue === "number"
        ? new Date(createdValue).toISOString()
        : typeof createdValue === "string"
          ? createdValue
          : null,
  };
}

function findLatestDeployment(
  body: VercelProjectListItemResponse,
): SafeVercelDeployment | null {
  const candidates = Array.isArray(body.latestDeployments)
    ? body.latestDeployments
    : body.latestDeployment
      ? [body.latestDeployment]
      : [];

  const candidate = candidates.find(isRecord);
  if (!candidate) {
    return null;
  }

  const id = typeof candidate.uid === "string" ? candidate.uid : candidate.id;
  const state = typeof candidate.state === "string" ? candidate.state : "UNKNOWN";

  if (typeof id !== "string") {
    return null;
  }

  return {
    id,
    state,
    url: typeof candidate.url === "string" ? normalizeVercelUrl(candidate.url) : null,
    target: typeof candidate.target === "string" ? candidate.target : null,
    createdAt: null,
  };
}

function normalizeVercelUrl(url: string) {
  return url.startsWith("http://") || url.startsWith("https://")
    ? url
    : `https://${url}`;
}

function malformedVercelResponse(ctx: TenantContext) {
  return new AppError({
    code: "PROVIDER_UNAVAILABLE",
    requestId: ctx.requestId,
    stage: "provider_call",
    safeDetails: {
      provider: "vercel",
    },
  });
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function validateProject(project: string, requestId: string) {
  if (
    !VERCEL_PROJECT_PATTERN.test(project) ||
    project.startsWith(".") ||
    project.endsWith(".") ||
    project.includes("..")
  ) {
    throw new AppError({
      code: "INVALID_REQUEST",
      requestId,
      stage: "validation",
      safeDetails: {
        field: "project",
      },
    });
  }
}

function validateVercelTeamSlug(teamSlug: string | undefined, requestId: string) {
  if (
    teamSlug !== undefined &&
    (!/^[a-z0-9-]{1,80}$/.test(teamSlug) ||
      teamSlug.startsWith("-") ||
      teamSlug.endsWith("-") ||
      teamSlug.includes("--"))
  ) {
    throw new AppError({
      code: "INVALID_REQUEST",
      requestId,
      stage: "validation",
      safeDetails: {
        field: "team_slug",
      },
    });
  }
}

function validateExecutionRecordId(executionRecordId: string, requestId: string) {
  if (!/^c[a-z0-9]{20,40}$/i.test(executionRecordId)) {
    throw new AppError({
      code: "NOT_FOUND",
      requestId,
      stage: "authorization",
      safeDetails: {
        field: "execution_record_id",
      },
    });
  }
}

function validateDeploymentId(deploymentId: string, requestId: string) {
  if (!VERCEL_DEPLOYMENT_ID_PATTERN.test(deploymentId)) {
    throw new AppError({
      code: "INVALID_REQUEST",
      requestId,
      stage: "validation",
      safeDetails: {
        field: "deployment_id",
      },
    });
  }
}

function summaryMentionsProject(summary: string, project: string) {
  return summary.toLowerCase().includes(project.toLowerCase());
}

function mapLocalStatus(
  approvalStatus: string,
  executionState: string | null,
  providerBoundaryAt: string | null,
): VercelDeploymentStatus["localStatus"] {
  if (providerBoundaryAt) {
    return "provider_boundary_reached";
  }

  switch (executionState) {
    case "reserved":
      return "execution_reserved_pre_provider";
    case "aborted_pre_boundary":
      return "execution_aborted_pre_provider";
    case "succeeded":
    case "reconciled_succeeded":
      return "execution_succeeded";
    case "failed_known":
    case "failed_timeout":
    case "reconciled_failed":
      return "execution_failed";
    case "unknown":
    case "reconciliation_pending":
    case "reconciliation_unresolved":
      return "execution_unknown";
    default:
      break;
  }

  switch (approvalStatus) {
    case "pending":
      return "approval_pending";
    case "approved":
      return "approval_approved";
    case "rejected":
      return "approval_rejected";
    case "expired":
      return "approval_expired";
    default:
      return "not_seen_locally";
  }
}

function mapVercelDeploymentState(
  state: string | null,
): VercelDeploymentStatus["localStatus"] {
  switch (state) {
    case "READY":
      return "execution_succeeded";
    case "ERROR":
    case "CANCELED":
      return "execution_failed";
    case "QUEUED":
    case "BUILDING":
    case "INITIALIZING":
      return "provider_boundary_reached";
    default:
      return "not_seen_locally";
  }
}

function mapReconciliationState(
  localStatus: VercelDeploymentStatus["localStatus"],
): "reconciled_succeeded" | "reconciled_failed" | "reconciliation_unresolved" {
  switch (localStatus) {
    case "execution_succeeded":
      return "reconciled_succeeded";
    case "execution_failed":
      return "reconciled_failed";
    default:
      return "reconciliation_unresolved";
  }
}
