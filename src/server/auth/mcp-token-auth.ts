import "server-only";

import { AppError } from "@/lib/errors/app-error";
import { getPrisma } from "@/server/db/prisma";
import { candidateMcpTokenDigests, isWellFormedMcpToken } from "@/server/security/tokens";
import type { TenantContext, WorkspaceRole, WorkspaceStatus } from "@/server/tenant/context";

const BEARER_PREFIX = "Bearer ";

type CandidateDigest = ReturnType<typeof candidateMcpTokenDigests>[number];

export async function authenticateMcpBearer(
  request: Request,
  requestId: string,
): Promise<TenantContext> {
  const rawToken = parseBearerToken(request, requestId);
  const candidates = getCandidateDigests(rawToken, requestId);
  const prisma = getConfiguredPrisma(requestId);
  const now = new Date();

  const token = await catchDatabaseUnavailable(
    prisma.mcpToken.findFirst({
      where: {
        revokedAt: null,
        OR: candidates.map((candidate) => ({
          tokenDigest: candidate.digest,
          pepperVersion: candidate.pepperVersion,
        })),
      },
      include: {
        workspace: true,
      },
    }),
    requestId,
  );

  if (!token) {
    throw new AppError({
      code: "TOKEN_INVALID",
      requestId,
      stage: "authentication",
    });
  }

  if (token.expiresAt && token.expiresAt <= now) {
    throw new AppError({
      code: "TOKEN_EXPIRED",
      requestId,
      stage: "authentication",
    });
  }

  if (token.workspace.status !== "active") {
    throw new AppError({
      code: "WORKSPACE_INACTIVE",
      requestId,
      stage: "authorization",
    });
  }

  const membership = await catchDatabaseUnavailable(
    prisma.workspaceMember.findUnique({
      where: {
        workspaceId_userId: {
          workspaceId: token.workspaceId,
          userId: token.issuedToUserId,
        },
      },
    }),
    requestId,
  );

  if (!membership || membership.status !== "active") {
    throw new AppError({
      code: "ACCESS_DENIED",
      requestId,
      stage: "authorization",
    });
  }

  await recordTokenUsage(token.id, now, requestId);

  return {
    workspaceId: token.workspaceId,
    actorUserId: token.issuedToUserId,
    membershipId: membership.id,
    role: membership.role as WorkspaceRole,
    workspaceStatus: token.workspace.status as WorkspaceStatus,
    policyVersion: token.workspace.policyVersion,
    requestId,
    actorType: "user",
    authSource: "mcp",
    mcpTokenId: token.id,
  };
}

function parseBearerToken(request: Request, requestId: string) {
  const authorization = request.headers.get("authorization");

  if (!authorization?.startsWith(BEARER_PREFIX)) {
    throw new AppError({
      code: "AUTH_REQUIRED",
      requestId,
      stage: "authentication",
    });
  }

  const rawToken = authorization.slice(BEARER_PREFIX.length).trim();

  if (!isWellFormedMcpToken(rawToken)) {
    throw new AppError({
      code: "TOKEN_INVALID",
      requestId,
      stage: "authentication",
    });
  }

  return rawToken;
}

function getCandidateDigests(rawToken: string, requestId: string): CandidateDigest[] {
  try {
    return candidateMcpTokenDigests(rawToken);
  } catch (cause) {
    throw new AppError({
      code: "CONFIGURATION_INVALID",
      requestId,
      stage: "authentication",
      cause,
    });
  }
}

function getConfiguredPrisma(requestId: string) {
  try {
    return getPrisma();
  } catch (cause) {
    throw new AppError({
      code: "CONFIGURATION_INVALID",
      requestId,
      stage: "authentication",
      cause,
    });
  }
}

async function recordTokenUsage(tokenId: string, lastUsedAt: Date, requestId: string) {
  try {
    await getPrisma().mcpToken.update({
      where: { id: tokenId },
      data: { lastUsedAt },
    });
  } catch (cause) {
    throw new AppError({
      code: "DATABASE_UNAVAILABLE",
      requestId,
      stage: "authentication",
      cause,
    });
  }
}

async function catchDatabaseUnavailable<T>(promise: Promise<T>, requestId: string) {
  try {
    return await promise;
  } catch (cause) {
    throw new AppError({
      code: "DATABASE_UNAVAILABLE",
      requestId,
      stage: "authentication",
      cause,
    });
  }
}
