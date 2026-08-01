import "server-only";

import { createHash, randomBytes } from "node:crypto";

import type { Prisma } from "@prisma/client";

import { AppError } from "@/lib/errors/app-error";
import { getPrisma } from "@/server/db/prisma";
import { generateMcpToken } from "@/server/security/tokens";
import { assertActiveTenant, type TenantContext } from "@/server/tenant/context";

const TOKEN_ID_PATTERN = /^tok_[A-Za-z0-9_-]{20,40}$/;
const TOKEN_LIFETIME_DAYS = 90;
const READ_SCOPE = "mcp:read";

export type McpTokenMetadata = {
  id: string;
  label: string;
  prefix: string;
  scopes: string[];
  createdAt: string;
  lastUsedAt: string | null;
  expiresAt: string | null;
  revokedAt: string | null;
};

export type McpTokenDashboard = {
  canCreate: boolean;
  canRevoke: boolean;
  tokens: McpTokenMetadata[];
};

export async function getMcpTokenDashboardForTenant(
  ctx: TenantContext,
): Promise<McpTokenDashboard> {
  try {
    return await getPrisma().$transaction(async (tx) => {
      const access = await loadLiveTokenAccess(tx, ctx);

      if (!access.allowed) {
        return {
          canCreate: false,
          canRevoke: false,
          tokens: [],
        };
      }

      const tokens = await tx.mcpToken.findMany({
        where: {
          workspaceId: ctx.workspaceId,
          ...(access.selfOnly ? { issuedToUserId: access.actorUserId } : {}),
        },
        orderBy: {
          createdAt: "desc",
        },
        select: {
          id: true,
          label: true,
          prefix: true,
          scopes: true,
          createdAt: true,
          lastUsedAt: true,
          expiresAt: true,
          revokedAt: true,
        },
      });

      const workspaceActive = access.workspaceStatus === "active";

      return {
        canCreate: workspaceActive,
        canRevoke: workspaceActive,
        tokens: tokens.map((token) => ({
          id: token.id,
          label: token.label,
          prefix: token.prefix,
          scopes: token.scopes,
          createdAt: token.createdAt.toISOString(),
          lastUsedAt: token.lastUsedAt?.toISOString() ?? null,
          expiresAt: token.expiresAt?.toISOString() ?? null,
          revokedAt: token.revokedAt?.toISOString() ?? null,
        })),
      };
    });
  } catch (cause) {
    throw normalizeRepositoryError(cause, ctx, "authorization");
  }
}

export async function createMcpTokenForTenant(
  ctx: TenantContext,
  input: { label: string },
) {
  assertActiveTenant(ctx);
  const label = normalizeTokenLabel(input.label, ctx.requestId);

  let generated;
  try {
    generated = generateMcpToken();
  } catch (cause) {
    throw new AppError({
      code: "CONFIGURATION_INVALID",
      requestId: ctx.requestId,
      stage: "validation",
      cause,
    });
  }

  const expiresAt = new Date(Date.now() + TOKEN_LIFETIME_DAYS * 24 * 60 * 60 * 1000);
  const tokenId = `tok_${randomBytes(18).toString("base64url")}`;

  try {
    await getPrisma().$transaction(
      async (tx) => {
        const access = await loadLiveTokenAccess(tx, ctx);
        assertMutationAllowed(access, ctx);

        await tx.mcpToken.create({
          data: {
            id: tokenId,
            workspaceId: ctx.workspaceId,
            issuedToUserId: access.actorUserId,
            label,
            prefix: generated.prefix,
            tokenDigest: generated.digest,
            pepperVersion: generated.pepperVersion,
            scopes: [READ_SCOPE],
            expiresAt,
          },
        });

        await appendAuditEvent(tx, ctx, "mcp_token.created", {
          token_id: tokenId,
          scopes: [READ_SCOPE],
          expires_at: expiresAt.toISOString(),
        });
      },
      { isolationLevel: "Serializable" },
    );

    return {
      id: tokenId,
      rawToken: generated.rawToken,
      expiresAt: expiresAt.toISOString(),
    };
  } catch (cause) {
    throw normalizeRepositoryError(cause, ctx, "authorization");
  }
}

export async function revokeMcpTokenForTenant(ctx: TenantContext, tokenId: string) {
  assertActiveTenant(ctx);

  if (!TOKEN_ID_PATTERN.test(tokenId)) {
    throw new AppError({
      code: "NOT_FOUND",
      requestId: ctx.requestId,
      stage: "authorization",
    });
  }

  try {
    return await getPrisma().$transaction(
      async (tx) => {
        const access = await loadLiveTokenAccess(tx, ctx);
        assertMutationAllowed(access, ctx);

        const token = await tx.mcpToken.findFirst({
          where: {
            id: tokenId,
            workspaceId: ctx.workspaceId,
            ...(access.selfOnly ? { issuedToUserId: access.actorUserId } : {}),
          },
          select: {
            id: true,
            revokedAt: true,
          },
        });

        if (!token) {
          throw new AppError({
            code: "NOT_FOUND",
            requestId: ctx.requestId,
            stage: "authorization",
          });
        }

        if (token.revokedAt) {
          return { changed: false };
        }

        const revokedAt = new Date();
        const updated = await tx.mcpToken.updateMany({
          where: {
            id: tokenId,
            workspaceId: ctx.workspaceId,
            revokedAt: null,
          },
          data: {
            revokedAt,
          },
        });

        if (updated.count !== 1) {
          return { changed: false };
        }

        await appendAuditEvent(tx, ctx, "mcp_token.revoked", {
          token_id: tokenId,
          revoked_at: revokedAt.toISOString(),
        });

        return { changed: true };
      },
      { isolationLevel: "Serializable" },
    );
  } catch (cause) {
    throw normalizeRepositoryError(cause, ctx, "authorization");
  }
}

type LiveTokenAccess = {
  actorUserId: string;
  allowed: boolean;
  selfOnly: boolean;
  workspaceStatus: string;
};

async function loadLiveTokenAccess(
  tx: Prisma.TransactionClient,
  ctx: TenantContext,
): Promise<LiveTokenAccess> {
  if (!ctx.actorUserId || !ctx.membershipId) {
    throw new AppError({
      code: "ACCESS_DENIED",
      requestId: ctx.requestId,
      stage: "authorization",
    });
  }

  const membership = await tx.workspaceMember.findFirst({
    where: {
      id: ctx.membershipId,
      workspaceId: ctx.workspaceId,
      userId: ctx.actorUserId,
      status: "active",
    },
    select: {
      role: true,
      workspace: {
        select: {
          status: true,
          policyVersion: true,
        },
      },
    },
  });

  if (!membership) {
    throw new AppError({
      code: "ACCESS_DENIED",
      requestId: ctx.requestId,
      stage: "authorization",
    });
  }

  if (membership.role === "OWNER" || membership.role === "ADMIN") {
    return {
      actorUserId: ctx.actorUserId,
      allowed: true,
      selfOnly: false,
      workspaceStatus: membership.workspace.status,
    };
  }

  if (membership.role === "MEMBER") {
    const policy = await tx.workspacePolicy.findUnique({
      where: {
        workspaceId_version: {
          workspaceId: ctx.workspaceId,
          version: membership.workspace.policyVersion,
        },
      },
      select: {
        memberSelfTokenAllowed: true,
      },
    });

    return {
      actorUserId: ctx.actorUserId,
      allowed: policy?.memberSelfTokenAllowed === true,
      selfOnly: true,
      workspaceStatus: membership.workspace.status,
    };
  }

  return {
    actorUserId: ctx.actorUserId,
    allowed: false,
    selfOnly: true,
    workspaceStatus: membership.workspace.status,
  };
}

function assertMutationAllowed(access: LiveTokenAccess, ctx: TenantContext) {
  if (access.workspaceStatus !== "active") {
    throw new AppError({
      code: "WORKSPACE_INACTIVE",
      requestId: ctx.requestId,
      stage: "authorization",
    });
  }

  if (!access.allowed) {
    throw new AppError({
      code: "ACCESS_DENIED",
      requestId: ctx.requestId,
      stage: "authorization",
    });
  }
}

async function appendAuditEvent(
  tx: Prisma.TransactionClient,
  ctx: TenantContext,
  eventType: string,
  safePayload: Prisma.InputJsonValue,
) {
  const previous = await tx.auditEvent.findFirst({
    where: {
      workspaceId: ctx.workspaceId,
    },
    orderBy: {
      sequenceNumber: "desc",
    },
    select: {
      sequenceNumber: true,
      eventHash: true,
    },
  });

  const sequenceNumber = (previous?.sequenceNumber ?? 0n) + 1n;
  const previousHash = previous?.eventHash ?? null;
  const canonical = JSON.stringify({
    workspaceId: ctx.workspaceId,
    sequenceNumber: sequenceNumber.toString(),
    eventType,
    actorType: "user",
    actorUserId: ctx.actorUserId,
    safePayload,
    previousHash,
  });

  await tx.auditEvent.create({
    data: {
      workspaceId: ctx.workspaceId,
      sequenceNumber,
      eventType,
      actorType: "user",
      actorUserId: ctx.actorUserId,
      safePayload,
      previousHash,
      eventHash: createHash("sha256").update(canonical).digest("hex"),
    },
  });
}

function normalizeTokenLabel(label: string, requestId: string) {
  const normalized = label.trim().replace(/\s+/g, " ");

  if (
    normalized.length < 2 ||
    normalized.length > 80 ||
    /[\u0000-\u001f\u007f]/.test(normalized)
  ) {
    throw new AppError({
      code: "INVALID_REQUEST",
      requestId,
      stage: "validation",
      safeDetails: {
        field: "label",
      },
    });
  }

  return normalized;
}

function normalizeRepositoryError(
  cause: unknown,
  ctx: TenantContext,
  stage: "authorization" | "validation",
) {
  if (cause instanceof AppError) {
    return cause;
  }

  return new AppError({
    code: "DATABASE_UNAVAILABLE",
    requestId: ctx.requestId,
    stage,
    cause,
  });
}
