import "server-only";

import { AppError } from "@/lib/errors/app-error";
import {
  assertProviderCircuitClosed,
  recordProviderReadSuccess,
  recordProviderTransientFailure,
} from "@/server/providers/circuit";
import { loadGithubOAuthCredentialForTenant } from "@/server/repositories/provider-connections";
import type { ProviderCallResult } from "@/server/providers/types";
import type { TenantContext } from "@/server/tenant/context";

export type GithubAuthenticatedAccountInput = {
  providerConnectionId?: string;
};

export type GithubAuthenticatedAccount = {
  providerConnectionId: string;
  providerLabel: string;
  login: string;
  accountType: string;
  profileUrl: string;
  credentialVersion: number;
  scopes: string[];
};

export type GithubRepositoryMetadataInput = {
  owner: string;
  repo: string;
  providerConnectionId?: string;
};

export type GithubRepositoryMetadata = {
  providerConnectionId: string;
  providerLabel: string;
  fullName: string;
  name: string;
  ownerLogin: string;
  ownerType: string;
  private: boolean;
  archived: boolean;
  disabled: boolean;
  defaultBranch: string;
  visibility: string;
  htmlUrl: string;
  description: string | null;
  language: string | null;
  stargazersCount: number;
  forksCount: number;
  openIssuesCount: number;
  pushedAt: string | null;
  updatedAt: string | null;
};

export type GithubRepositoryListInput = {
  providerConnectionId?: string;
  limit?: number;
  sort?: "created" | "updated" | "pushed" | "full_name";
};

export type GithubRepositoryListItem = {
  name: string;
  fullName: string;
  private: boolean;
  archived: boolean;
  defaultBranch: string;
  htmlUrl: string;
  language: string | null;
  updatedAt: string | null;
};

export type GithubRepositoryList = {
  providerConnectionId: string;
  providerLabel: string;
  repositories: GithubRepositoryListItem[];
  limit: number;
  mayHaveMore: boolean;
};

export type GithubRepositoryBranchesInput = {
  owner: string;
  repo: string;
  providerConnectionId?: string;
  limit?: number;
};

export type GithubRepositoryBranch = {
  name: string;
  protected: boolean;
};

export type GithubRepositoryBranches = {
  providerConnectionId: string;
  providerLabel: string;
  fullName: string;
  branches: GithubRepositoryBranch[];
  limit: number;
  mayHaveMore: boolean;
};

export type GithubRecentCommitsInput = {
  owner: string;
  repo: string;
  branch?: string;
  providerConnectionId?: string;
  limit?: number;
};

export type GithubRecentCommit = {
  shaPrefix: string;
  committedAt: string | null;
  authorLogin: string | null;
};

export type GithubRecentCommits = {
  providerConnectionId: string;
  providerLabel: string;
  fullName: string;
  branch: string | null;
  commits: GithubRecentCommit[];
  limit: number;
  mayHaveMore: boolean;
};

export type GithubPullRequestListInput = {
  owner: string;
  repo: string;
  state?: "open" | "closed" | "all";
  providerConnectionId?: string;
  limit?: number;
};

export type GithubPullRequestMetadata = {
  number: number;
  state: "open" | "closed";
  draft: boolean;
  authorLogin: string | null;
  createdAt: string;
  updatedAt: string;
};

export type GithubPullRequestList = {
  providerConnectionId: string;
  providerLabel: string;
  fullName: string;
  requestedState: "open" | "closed" | "all";
  pullRequests: GithubPullRequestMetadata[];
  limit: number;
  mayHaveMore: boolean;
};

type GithubUserResponse = {
  login?: unknown;
  html_url?: unknown;
  type?: unknown;
};

type GithubRepositoryResponse = {
  name?: unknown;
  full_name?: unknown;
  private?: unknown;
  archived?: unknown;
  disabled?: unknown;
  default_branch?: unknown;
  visibility?: unknown;
  html_url?: unknown;
  description?: unknown;
  language?: unknown;
  stargazers_count?: unknown;
  forks_count?: unknown;
  open_issues_count?: unknown;
  pushed_at?: unknown;
  updated_at?: unknown;
  owner?: {
    login?: unknown;
    type?: unknown;
  };
};

type GithubBranchResponse = {
  name?: unknown;
  protected?: unknown;
};

type GithubCommitResponse = {
  sha?: unknown;
  author?: {
    login?: unknown;
  } | null;
  commit?: {
    author?: {
      date?: unknown;
    } | null;
  } | null;
};

type GithubPullRequestResponse = {
  number?: unknown;
  state?: unknown;
  draft?: unknown;
  user?: {
    login?: unknown;
  } | null;
  created_at?: unknown;
  updated_at?: unknown;
};

const GITHUB_OWNER_OR_REPO_PATTERN = /^[A-Za-z0-9_.-]{1,100}$/;
const DEFAULT_LIST_LIMIT = 25;
const MAX_REPOSITORY_LIST_LIMIT = 50;
const MAX_BRANCH_LIST_LIMIT = 100;
const MAX_COMMIT_LIST_LIMIT = 50;
const MAX_PULL_REQUEST_LIST_LIMIT = 50;

export async function getGithubAuthenticatedAccount(
  ctx: TenantContext,
  input: GithubAuthenticatedAccountInput = {},
): Promise<ProviderCallResult<GithubAuthenticatedAccount>> {
  const credential = await loadGithubOAuthCredentialForTenant(
    ctx,
    input.providerConnectionId,
  );

  let response: Response;
  try {
    response = await fetch("https://api.github.com/user", {
      method: "GET",
      headers: {
        accept: "application/vnd.github+json",
        authorization: `Bearer ${credential.accessToken}`,
        "user-agent": "DevBridge-MCP/0.1.0",
        "x-github-api-version": "2022-11-28",
      },
      cache: "no-store",
    });
  } catch (cause) {
    throw new AppError({
      code: "PROVIDER_UNAVAILABLE",
      requestId: ctx.requestId,
      stage: "provider_call",
      safeDetails: {
        provider: "github",
      },
      cause,
    });
  }

  const providerRequestId = response.headers.get("x-github-request-id") ?? undefined;

  if (response.status === 401 || response.status === 403) {
    throw new AppError({
      code: "PROVIDER_AUTH_EXPIRED",
      requestId: ctx.requestId,
      stage: "provider_call",
      safeDetails: {
        provider: "github",
      },
    });
  }

  if (!response.ok) {
    throw new AppError({
      code: "PROVIDER_UNAVAILABLE",
      requestId: ctx.requestId,
      stage: "provider_call",
      safeDetails: {
        provider: "github",
        status: response.status,
      },
    });
  }

  const body = (await response.json()) as GithubUserResponse;
  if (
    typeof body.login !== "string" ||
    typeof body.html_url !== "string" ||
    typeof body.type !== "string"
  ) {
    throw new AppError({
      code: "PROVIDER_UNAVAILABLE",
      requestId: ctx.requestId,
      stage: "provider_call",
      safeDetails: {
        provider: "github",
      },
    });
  }

  return {
    boundaryReached: true,
    providerRequestId,
    outcome: "success",
    safeResult: {
      providerConnectionId: credential.providerConnectionId,
      providerLabel: credential.displayLabel,
      login: body.login,
      accountType: body.type,
      profileUrl: body.html_url,
      credentialVersion: credential.credentialVersion,
      scopes: credential.scopes,
    },
  };
}

export async function getGithubRepositoryMetadata(
  ctx: TenantContext,
  input: GithubRepositoryMetadataInput,
): Promise<ProviderCallResult<GithubRepositoryMetadata>> {
  validateRepositoryPart(input.owner, "owner", ctx.requestId);
  validateRepositoryPart(input.repo, "repo", ctx.requestId);

  const credential = await loadGithubOAuthCredentialForTenant(
    ctx,
    input.providerConnectionId,
  );
  const endpoint = `https://api.github.com/repos/${encodeURIComponent(
    input.owner,
  )}/${encodeURIComponent(input.repo)}`;

  let response: Response;
  try {
    response = await fetch(endpoint, {
      method: "GET",
      headers: {
        accept: "application/vnd.github+json",
        authorization: `Bearer ${credential.accessToken}`,
        "user-agent": "DevBridge-MCP/0.1.0",
        "x-github-api-version": "2022-11-28",
      },
      cache: "no-store",
    });
  } catch (cause) {
    throw new AppError({
      code: "PROVIDER_UNAVAILABLE",
      requestId: ctx.requestId,
      stage: "provider_call",
      safeDetails: {
        provider: "github",
      },
      cause,
    });
  }

  const providerRequestId = response.headers.get("x-github-request-id") ?? undefined;

  if (response.status === 401 || response.status === 403) {
    throw new AppError({
      code: "PROVIDER_AUTH_EXPIRED",
      requestId: ctx.requestId,
      stage: "provider_call",
      safeDetails: {
        provider: "github",
      },
    });
  }

  if (response.status === 404) {
    throw new AppError({
      code: "NOT_FOUND",
      requestId: ctx.requestId,
      stage: "provider_call",
      safeDetails: {
        provider: "github",
      },
    });
  }

  if (!response.ok) {
    throw new AppError({
      code: "PROVIDER_UNAVAILABLE",
      requestId: ctx.requestId,
      stage: "provider_call",
      safeDetails: {
        provider: "github",
        status: response.status,
      },
    });
  }

  const body = (await response.json()) as GithubRepositoryResponse;
  const safeResult = parseGithubRepositoryResponse(
    body,
    credential.providerConnectionId,
    credential.displayLabel,
    ctx.requestId,
  );

  return {
    boundaryReached: true,
    providerRequestId,
    outcome: "success",
    safeResult,
  };
}

export async function listGithubRepositories(
  ctx: TenantContext,
  input: GithubRepositoryListInput = {},
): Promise<ProviderCallResult<GithubRepositoryList>> {
  const limit = validateListLimit(
    input.limit,
    DEFAULT_LIST_LIMIT,
    MAX_REPOSITORY_LIST_LIMIT,
    ctx.requestId,
  );
  const sort = input.sort ?? "updated";
  const credential = await loadGithubOAuthCredentialForTenant(
    ctx,
    input.providerConnectionId,
  );
  const query = new URLSearchParams({
    per_page: String(limit),
    page: "1",
    sort,
    direction: "desc",
    affiliation: "owner,collaborator,organization_member",
  });

  const response = await fetchGithubRead(
    ctx,
    credential.accessToken,
    credential.providerConnectionId,
    `https://api.github.com/user/repos?${query.toString()}`,
  );
  const providerRequestId = response.headers.get("x-github-request-id") ?? undefined;
  const body = (await response.json()) as unknown;

  if (!Array.isArray(body)) {
    throw malformedGithubResponse(ctx.requestId);
  }

  const repositories = body.map((entry) => parseGithubRepositoryListItem(
    entry as GithubRepositoryResponse,
    ctx.requestId,
  ));

  return {
    boundaryReached: true,
    providerRequestId,
    outcome: "success",
    safeResult: {
      providerConnectionId: credential.providerConnectionId,
      providerLabel: credential.displayLabel,
      repositories,
      limit,
      mayHaveMore: repositories.length === limit,
    },
  };
}

export async function listGithubRepositoryBranches(
  ctx: TenantContext,
  input: GithubRepositoryBranchesInput,
): Promise<ProviderCallResult<GithubRepositoryBranches>> {
  validateRepositoryPart(input.owner, "owner", ctx.requestId);
  validateRepositoryPart(input.repo, "repo", ctx.requestId);
  const limit = validateListLimit(
    input.limit,
    DEFAULT_LIST_LIMIT,
    MAX_BRANCH_LIST_LIMIT,
    ctx.requestId,
  );
  const credential = await loadGithubOAuthCredentialForTenant(
    ctx,
    input.providerConnectionId,
  );
  const endpoint = `https://api.github.com/repos/${encodeURIComponent(
    input.owner,
  )}/${encodeURIComponent(input.repo)}/branches?per_page=${limit}&page=1`;
  const response = await fetchGithubRead(
    ctx,
    credential.accessToken,
    credential.providerConnectionId,
    endpoint,
  );
  const providerRequestId = response.headers.get("x-github-request-id") ?? undefined;
  const body = (await response.json()) as unknown;

  if (!Array.isArray(body)) {
    throw malformedGithubResponse(ctx.requestId);
  }

  const branches = body.map((entry) => parseGithubBranchResponse(
    entry as GithubBranchResponse,
    ctx.requestId,
  ));

  return {
    boundaryReached: true,
    providerRequestId,
    outcome: "success",
    safeResult: {
      providerConnectionId: credential.providerConnectionId,
      providerLabel: credential.displayLabel,
      fullName: `${input.owner}/${input.repo}`,
      branches,
      limit,
      mayHaveMore: branches.length === limit,
    },
  };
}

export async function listGithubRecentCommits(
  ctx: TenantContext,
  input: GithubRecentCommitsInput,
): Promise<ProviderCallResult<GithubRecentCommits>> {
  validateRepositoryPart(input.owner, "owner", ctx.requestId);
  validateRepositoryPart(input.repo, "repo", ctx.requestId);
  if (input.branch) validateBranchName(input.branch, ctx.requestId);
  const limit = validateListLimit(
    input.limit,
    DEFAULT_LIST_LIMIT,
    MAX_COMMIT_LIST_LIMIT,
    ctx.requestId,
  );
  const credential = await loadGithubOAuthCredentialForTenant(
    ctx,
    input.providerConnectionId,
  );
  const query = new URLSearchParams({
    per_page: String(limit),
    page: "1",
  });
  if (input.branch) query.set("sha", input.branch);
  const endpoint = `https://api.github.com/repos/${encodeURIComponent(
    input.owner,
  )}/${encodeURIComponent(input.repo)}/commits?${query.toString()}`;
  const response = await fetchGithubRead(
    ctx,
    credential.accessToken,
    credential.providerConnectionId,
    endpoint,
  );
  const providerRequestId = response.headers.get("x-github-request-id") ?? undefined;
  const body = (await response.json()) as unknown;

  if (!Array.isArray(body)) {
    throw malformedGithubResponse(ctx.requestId);
  }

  const commits = body.map((entry) => parseGithubCommitResponse(
    entry as GithubCommitResponse,
    ctx.requestId,
  ));

  return {
    boundaryReached: true,
    providerRequestId,
    outcome: "success",
    safeResult: {
      providerConnectionId: credential.providerConnectionId,
      providerLabel: credential.displayLabel,
      fullName: `${input.owner}/${input.repo}`,
      branch: input.branch ?? null,
      commits,
      limit,
      mayHaveMore: commits.length === limit,
    },
  };
}

export async function listGithubPullRequests(
  ctx: TenantContext,
  input: GithubPullRequestListInput,
): Promise<ProviderCallResult<GithubPullRequestList>> {
  validateRepositoryPart(input.owner, "owner", ctx.requestId);
  validateRepositoryPart(input.repo, "repo", ctx.requestId);
  const limit = validateListLimit(
    input.limit,
    DEFAULT_LIST_LIMIT,
    MAX_PULL_REQUEST_LIST_LIMIT,
    ctx.requestId,
  );
  const state = input.state ?? "open";
  const credential = await loadGithubOAuthCredentialForTenant(
    ctx,
    input.providerConnectionId,
  );
  const query = new URLSearchParams({
    state,
    sort: "updated",
    direction: "desc",
    per_page: String(limit),
    page: "1",
  });
  const endpoint = `https://api.github.com/repos/${encodeURIComponent(
    input.owner,
  )}/${encodeURIComponent(input.repo)}/pulls?${query.toString()}`;
  const response = await fetchGithubRead(
    ctx,
    credential.accessToken,
    credential.providerConnectionId,
    endpoint,
  );
  const providerRequestId = response.headers.get("x-github-request-id") ?? undefined;
  const body = (await response.json()) as unknown;

  if (!Array.isArray(body)) {
    throw malformedGithubResponse(ctx.requestId);
  }

  const pullRequests = body.map((entry) => parseGithubPullRequestResponse(
    entry as GithubPullRequestResponse,
    ctx.requestId,
  ));

  return {
    boundaryReached: true,
    providerRequestId,
    outcome: "success",
    safeResult: {
      providerConnectionId: credential.providerConnectionId,
      providerLabel: credential.displayLabel,
      fullName: `${input.owner}/${input.repo}`,
      requestedState: state,
      pullRequests,
      limit,
      mayHaveMore: pullRequests.length === limit,
    },
  };
}

async function fetchGithubRead(
  ctx: TenantContext,
  accessToken: string,
  providerConnectionId: string,
  endpoint: string,
): Promise<Response> {
  const circuitScope = {
    providerKind: "github" as const,
    providerConnectionId,
    operationClass: "read" as const,
  };
  await assertProviderCircuitClosed(ctx, circuitScope);

  let response: Response;
  try {
    response = await fetch(endpoint, {
      method: "GET",
      headers: {
        accept: "application/vnd.github+json",
        authorization: `Bearer ${accessToken}`,
        "user-agent": "DevBridge-MCP/0.1.0",
        "x-github-api-version": "2022-11-28",
      },
      cache: "no-store",
    });
  } catch (cause) {
    await recordProviderTransientFailure(ctx, circuitScope);
    throw new AppError({
      code: "PROVIDER_UNAVAILABLE",
      requestId: ctx.requestId,
      stage: "provider_call",
      safeDetails: { provider: "github" },
      cause,
    });
  }

  if (response.status === 401 || response.status === 403) {
    throw new AppError({
      code: "PROVIDER_AUTH_EXPIRED",
      requestId: ctx.requestId,
      stage: "provider_call",
      safeDetails: { provider: "github" },
    });
  }

  if (response.status === 404) {
    throw new AppError({
      code: "NOT_FOUND",
      requestId: ctx.requestId,
      stage: "provider_call",
      safeDetails: { provider: "github" },
    });
  }

  if (!response.ok) {
    await recordProviderTransientFailure(ctx, circuitScope);
    throw new AppError({
      code: "PROVIDER_UNAVAILABLE",
      requestId: ctx.requestId,
      stage: "provider_call",
      safeDetails: {
        provider: "github",
        status: response.status,
      },
    });
  }

  await recordProviderReadSuccess(ctx, circuitScope);

  return response;
}

function validateRepositoryPart(value: string, field: "owner" | "repo", requestId: string) {
  if (
    !GITHUB_OWNER_OR_REPO_PATTERN.test(value) ||
    value.startsWith(".") ||
    value.endsWith(".") ||
    value.includes("..")
  ) {
    throw new AppError({
      code: "INVALID_REQUEST",
      requestId,
      stage: "validation",
      safeDetails: {
        field,
      },
    });
  }
}

function validateBranchName(value: string, requestId: string) {
  if (
    !/^[A-Za-z0-9._/-]{1,255}$/.test(value) ||
    value.startsWith("/") ||
    value.endsWith("/") ||
    value.includes("..") ||
    value.includes("//")
  ) {
    throw new AppError({
      code: "INVALID_REQUEST",
      requestId,
      stage: "validation",
      safeDetails: { field: "branch" },
    });
  }
}

function validateListLimit(
  value: number | undefined,
  defaultValue: number,
  maxValue: number,
  requestId: string,
) {
  const limit = value ?? defaultValue;
  if (!Number.isInteger(limit) || limit < 1 || limit > maxValue) {
    throw new AppError({
      code: "INVALID_REQUEST",
      requestId,
      stage: "validation",
      safeDetails: { field: "limit" },
    });
  }
  return limit;
}

function parseGithubRepositoryListItem(
  body: GithubRepositoryResponse,
  requestId: string,
): GithubRepositoryListItem {
  if (
    typeof body.name !== "string" ||
    typeof body.full_name !== "string" ||
    typeof body.private !== "boolean" ||
    typeof body.archived !== "boolean" ||
    typeof body.default_branch !== "string" ||
    typeof body.html_url !== "string"
  ) {
    throw malformedGithubResponse(requestId);
  }

  return {
    name: body.name,
    fullName: body.full_name,
    private: body.private,
    archived: body.archived,
    defaultBranch: body.default_branch,
    htmlUrl: body.html_url,
    language: typeof body.language === "string" ? body.language : null,
    updatedAt: typeof body.updated_at === "string" ? body.updated_at : null,
  };
}

function parseGithubBranchResponse(
  body: GithubBranchResponse,
  requestId: string,
): GithubRepositoryBranch {
  if (
    typeof body.name !== "string" ||
    body.name.length < 1 ||
    body.name.length > 255 ||
    typeof body.protected !== "boolean"
  ) {
    throw malformedGithubResponse(requestId);
  }

  return {
    name: body.name,
    protected: body.protected,
  };
}

function parseGithubCommitResponse(
  body: GithubCommitResponse,
  requestId: string,
): GithubRecentCommit {
  if (
    typeof body.sha !== "string" ||
    !/^[a-f0-9]{40}$/i.test(body.sha) ||
    (body.commit?.author?.date !== undefined &&
      body.commit?.author?.date !== null &&
      typeof body.commit.author.date !== "string") ||
    (body.author?.login !== undefined &&
      body.author?.login !== null &&
      typeof body.author.login !== "string")
  ) {
    throw malformedGithubResponse(requestId);
  }

  return {
    shaPrefix: body.sha.slice(0, 12),
    committedAt:
      typeof body.commit?.author?.date === "string"
        ? body.commit.author.date
        : null,
    authorLogin: typeof body.author?.login === "string" ? body.author.login : null,
  };
}

function parseGithubPullRequestResponse(
  body: GithubPullRequestResponse,
  requestId: string,
): GithubPullRequestMetadata {
  if (
    typeof body.number !== "number" ||
    !Number.isInteger(body.number) ||
    body.number < 1 ||
    (body.state !== "open" && body.state !== "closed") ||
    typeof body.draft !== "boolean" ||
    typeof body.created_at !== "string" ||
    typeof body.updated_at !== "string" ||
    (body.user?.login !== undefined &&
      body.user?.login !== null &&
      typeof body.user.login !== "string")
  ) {
    throw malformedGithubResponse(requestId);
  }

  return {
    number: body.number,
    state: body.state,
    draft: body.draft,
    authorLogin: typeof body.user?.login === "string" ? body.user.login : null,
    createdAt: body.created_at,
    updatedAt: body.updated_at,
  };
}

function malformedGithubResponse(requestId: string) {
  return new AppError({
    code: "PROVIDER_UNAVAILABLE",
    requestId,
    stage: "provider_call",
    safeDetails: { provider: "github" },
  });
}

function parseGithubRepositoryResponse(
  body: GithubRepositoryResponse,
  providerConnectionId: string,
  providerLabel: string,
  requestId: string,
): GithubRepositoryMetadata {
  if (
    typeof body.name !== "string" ||
    typeof body.full_name !== "string" ||
    typeof body.private !== "boolean" ||
    typeof body.archived !== "boolean" ||
    typeof body.disabled !== "boolean" ||
    typeof body.default_branch !== "string" ||
    typeof body.visibility !== "string" ||
    typeof body.html_url !== "string" ||
    typeof body.owner?.login !== "string" ||
    typeof body.owner.type !== "string" ||
    typeof body.stargazers_count !== "number" ||
    typeof body.forks_count !== "number" ||
    typeof body.open_issues_count !== "number"
  ) {
    throw new AppError({
      code: "PROVIDER_UNAVAILABLE",
      requestId,
      stage: "provider_call",
      safeDetails: {
        provider: "github",
      },
    });
  }

  return {
    providerConnectionId,
    providerLabel,
    fullName: body.full_name,
    name: body.name,
    ownerLogin: body.owner.login,
    ownerType: body.owner.type,
    private: body.private,
    archived: body.archived,
    disabled: body.disabled,
    defaultBranch: body.default_branch,
    visibility: body.visibility,
    htmlUrl: body.html_url,
    description: typeof body.description === "string" ? body.description : null,
    language: typeof body.language === "string" ? body.language : null,
    stargazersCount: body.stargazers_count,
    forksCount: body.forks_count,
    openIssuesCount: body.open_issues_count,
    pushedAt: typeof body.pushed_at === "string" ? body.pushed_at : null,
    updatedAt: typeof body.updated_at === "string" ? body.updated_at : null,
  };
}
