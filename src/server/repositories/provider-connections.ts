import "server-only";

import { createHash } from "node:crypto";

import { Prisma } from "@prisma/client";

import { AppError } from "@/lib/errors/app-error";
import { getPrisma } from "@/server/db/prisma";
import type { GithubAuthenticatedUser, GithubOAuthToken } from "@/server/providers/github/oauth-client";
import { assertActiveTenant, type TenantContext } from "@/server/tenant/context";
import { decryptString, encryptString, type EncryptedPayload } from "@/server/security/encryption";

export type ProviderConnectionSummary = {
  id: string;
  providerKind: string;
  status: string;
  displayLabel: string;
  credentialVersion: number;
  createdAt: string;
  updatedAt: string;
};

export type GithubOAuthCredential = {
  providerConnectionId: string;
  displayLabel: string;
  credentialVersion: number;
  accessToken: string;
  scopes: string[];
};

export type VercelConnectionReadiness = {
  providerConnectionId: string;
  displayLabel: string;
  status: string;
  credentialVersion: number;
  credentialStorage: "none" | "encrypted";
  readAdapterEnabled: boolean;
  teamScopeConfigured: boolean;
};

export type VercelApiTokenCredential = {
  providerConnectionId: string;
  displayLabel: string;
  credentialVersion: number;
  apiToken: string;
  teamId?: string;
};

export async function listProviderConnectionsForTenant(
  ctx: TenantContext,
): Promise<ProviderConnectionSummary[]> {
  try {
    const rows = await getPrisma().providerConnection.findMany({
      where: {
        workspaceId: ctx.workspaceId,
      },
      orderBy: [{ providerKind: "asc" }, { createdAt: "asc" }],
      select: {
        id: true,
        providerKind: true,
        status: true,
        displayLabel: true,
        credentialVersion: true,
        createdAt: true,
        updatedAt: true,
      },
    });

    return rows.map((row) => ({
      id: row.id,
      providerKind: row.providerKind,
      status: row.status,
      displayLabel: row.displayLabel,
      credentialVersion: row.credentialVersion,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
    }));
  } catch (cause) {
    throw new AppError({
      code: "DATABASE_UNAVAILABLE",
      requestId: ctx.requestId,
      stage: "validation",
      cause,
    });
  }
}

export async function connectGithubIdentityForTenant(ctx: TenantContext) {
  assertActiveTenant(ctx);

  try {
    return await runSerializableTransactionWithRetry(ctx, async (tx) => {
        const access = await loadProviderAdminAccess(tx, ctx, "github");

        if (!access.allowed) {
          throw new AppError({
            code: "ACCESS_DENIED",
            requestId: ctx.requestId,
            stage: "authorization",
          });
        }

        const githubIdentity = await tx.authIdentity.findFirst({
          where: {
            userId: access.actorUserId,
            provider: "github",
          },
          select: {
            providerSubjectHash: true,
          },
        });

        if (!githubIdentity) {
          throw new AppError({
            code: "ACCESS_DENIED",
            requestId: ctx.requestId,
            stage: "authorization",
            safeDetails: {
              provider: "github",
            },
          });
        }

        const externalIdentityHash = createHash("sha256")
          .update(`${ctx.workspaceId}:github:${githubIdentity.providerSubjectHash}`)
          .digest("hex");
        const connectedAt = new Date();

        const connection = await tx.providerConnection.upsert({
          where: {
            workspaceId_providerKind_externalIdentityHash: {
              workspaceId: ctx.workspaceId,
              providerKind: "github",
              externalIdentityHash,
            },
          },
          create: {
            workspaceId: ctx.workspaceId,
            providerKind: "github",
            status: "read_only",
            displayLabel: "GitHub identity from dashboard sign-in",
            externalIdentityHash,
            encryptedCredentials: Prisma.JsonNull,
            credentialVersion: 1,
          },
          update: {
            status: "read_only",
            displayLabel: "GitHub identity from dashboard sign-in",
            disabledAt: null,
            credentialVersion: {
              increment: 1,
            },
          },
          select: {
            id: true,
            providerKind: true,
            status: true,
            credentialVersion: true,
          },
        });

        await appendAuditEvent(tx, ctx, "provider_connection.github_identity_linked", {
          provider_connection_id: connection.id,
          provider_kind: connection.providerKind,
          status: connection.status,
          credential_version: connection.credentialVersion,
          connected_at: connectedAt.toISOString(),
          credential_storage: "none",
        });

        return {
          id: connection.id,
          status: connection.status,
          credentialVersion: connection.credentialVersion,
        };
      });
  } catch (cause) {
    throw normalizeRepositoryError(cause, ctx, "authorization");
  }
}

export async function connectGithubOAuthCredentialForTenant(
  ctx: TenantContext,
  input: {
    token: GithubOAuthToken;
    user: GithubAuthenticatedUser;
  },
) {
  assertActiveTenant(ctx);

  try {
    return await runSerializableTransactionWithRetry(ctx, async (tx) => {
        const access = await loadProviderAdminAccess(tx, ctx, "github");

        if (!access.allowed) {
          throw new AppError({
            code: "ACCESS_DENIED",
            requestId: ctx.requestId,
            stage: "authorization",
          });
        }

        const externalIdentityHash = createHash("sha256")
          .update(`${ctx.workspaceId}:github:${input.user.id}`)
          .digest("hex");
        const credentialAad = `provider_connection:${ctx.workspaceId}:github:${externalIdentityHash}`;
        const encryptedAccessToken = encryptString(input.token.accessToken, credentialAad);
        const connectedAt = new Date();
        const safeScopes = input.token.scopes.filter((scope) => /^[A-Za-z0-9:_-]{1,80}$/.test(scope));
        const encryptedCredentials = {
          schema: "github_oauth_v1",
          token_type: input.token.tokenType,
          access_token: encryptedAccessToken,
          scopes: safeScopes,
          connected_at: connectedAt.toISOString(),
        } satisfies Prisma.InputJsonObject;

        const connection = await tx.providerConnection.upsert({
          where: {
            workspaceId_providerKind_externalIdentityHash: {
              workspaceId: ctx.workspaceId,
              providerKind: "github",
              externalIdentityHash,
            },
          },
          create: {
            workspaceId: ctx.workspaceId,
            providerKind: "github",
            status: "connected",
            displayLabel: `GitHub @${input.user.login}`,
            externalIdentityHash,
            encryptedCredentials,
            credentialVersion: 1,
          },
          update: {
            status: "connected",
            displayLabel: `GitHub @${input.user.login}`,
            encryptedCredentials,
            disabledAt: null,
            credentialVersion: {
              increment: 1,
            },
          },
          select: {
            id: true,
            providerKind: true,
            status: true,
            credentialVersion: true,
          },
        });

        await appendAuditEvent(tx, ctx, "provider_connection.github_oauth_connected", {
          provider_connection_id: connection.id,
          provider_kind: connection.providerKind,
          status: connection.status,
          credential_version: connection.credentialVersion,
          connected_at: connectedAt.toISOString(),
          scopes: safeScopes,
          external_account_hash: externalIdentityHash,
        });

        return {
          id: connection.id,
          status: connection.status,
          credentialVersion: connection.credentialVersion,
        };
      });
  } catch (cause) {
    throw normalizeRepositoryError(cause, ctx, "authorization");
  }
}

export async function connectVercelMetadataForTenant(ctx: TenantContext) {
  assertActiveTenant(ctx);

  try {
    return await runSerializableTransactionWithRetry(ctx, async (tx) => {
      const access = await loadProviderAdminAccess(tx, ctx, "vercel");

      if (!access.allowed) {
        throw new AppError({
          code: "ACCESS_DENIED",
          requestId: ctx.requestId,
          stage: "authorization",
        });
      }

      const externalIdentityHash = createHash("sha256")
        .update(`${ctx.workspaceId}:vercel:metadata-only`)
        .digest("hex");
      const connectedAt = new Date();

      const connection = await tx.providerConnection.upsert({
        where: {
          workspaceId_providerKind_externalIdentityHash: {
            workspaceId: ctx.workspaceId,
            providerKind: "vercel",
            externalIdentityHash,
          },
        },
        create: {
          workspaceId: ctx.workspaceId,
          providerKind: "vercel",
          status: "read_only",
          displayLabel: "Vercel metadata-only connection",
          externalIdentityHash,
          encryptedCredentials: Prisma.JsonNull,
          credentialVersion: 1,
        },
        update: {
          status: "read_only",
          displayLabel: "Vercel metadata-only connection",
          encryptedCredentials: Prisma.JsonNull,
          disabledAt: null,
          credentialVersion: {
            increment: 1,
          },
        },
        select: {
          id: true,
          providerKind: true,
          status: true,
          credentialVersion: true,
        },
      });

      await appendAuditEvent(tx, ctx, "provider_connection.vercel_metadata_linked", {
        provider_connection_id: connection.id,
        provider_kind: connection.providerKind,
        status: connection.status,
        credential_version: connection.credentialVersion,
        connected_at: connectedAt.toISOString(),
        credential_storage: "none",
        provider_write_enabled: false,
      });

      return {
        id: connection.id,
        status: connection.status,
        credentialVersion: connection.credentialVersion,
      };
    });
  } catch (cause) {
    throw normalizeRepositoryError(cause, ctx, "authorization");
  }
}

export async function connectVercelApiTokenCredentialForTenant(
  ctx: TenantContext,
  input: {
    apiToken: string;
    label: string;
    teamId?: string;
  },
) {
  assertActiveTenant(ctx);

  const apiToken = normalizeVercelApiToken(input.apiToken, ctx.requestId);
  const label = normalizeProviderLabel(input.label, ctx.requestId);
  const teamId = input.teamId
    ? normalizeVercelTeamId(input.teamId, ctx.requestId)
    : undefined;

  try {
    return await runSerializableTransactionWithRetry(ctx, async (tx) => {
      const access = await loadProviderAdminAccess(tx, ctx, "vercel");

      if (!access.allowed) {
        throw new AppError({
          code: "ACCESS_DENIED",
          requestId: ctx.requestId,
          stage: "authorization",
        });
      }

      const tokenDigest = createHash("sha256").update(apiToken).digest("hex");
      const externalIdentityHash = createHash("sha256")
        .update(`${ctx.workspaceId}:vercel:api-token:${tokenDigest}`)
        .digest("hex");
      const credentialAad = `provider_connection:${ctx.workspaceId}:vercel:${externalIdentityHash}`;
      const connectedAt = new Date();
      const encryptedCredentials = {
        schema: "vercel_api_token_v1",
        api_token: encryptString(apiToken, credentialAad),
        team_id: teamId ? encryptString(teamId, credentialAad) : null,
        connected_at: connectedAt.toISOString(),
        verification: "pending_read_probe",
      } satisfies Prisma.InputJsonObject;

      const connection = await tx.providerConnection.upsert({
        where: {
          workspaceId_providerKind_externalIdentityHash: {
            workspaceId: ctx.workspaceId,
            providerKind: "vercel",
            externalIdentityHash,
          },
        },
        create: {
          workspaceId: ctx.workspaceId,
          providerKind: "vercel",
          status: "connected",
          displayLabel: label,
          externalIdentityHash,
          encryptedCredentials,
          credentialVersion: 1,
        },
        update: {
          status: "connected",
          displayLabel: label,
          encryptedCredentials,
          disabledAt: null,
          credentialVersion: {
            increment: 1,
          },
        },
        select: {
          id: true,
          providerKind: true,
          status: true,
          credentialVersion: true,
        },
      });

      await appendAuditEvent(tx, ctx, "provider_connection.vercel_token_connected", {
        provider_connection_id: connection.id,
        provider_kind: connection.providerKind,
        status: connection.status,
        credential_version: connection.credentialVersion,
        connected_at: connectedAt.toISOString(),
        credential_storage: "encrypted",
        team_scope: teamId ? "configured" : "personal_or_token_default",
        verification: "pending_read_probe",
        provider_write_enabled: false,
      });

      return {
        id: connection.id,
        status: connection.status,
        credentialVersion: connection.credentialVersion,
      };
    });
  } catch (cause) {
    throw normalizeRepositoryError(cause, ctx, "authorization");
  }
}

export async function getVercelConnectionReadinessForTenant(
  ctx: TenantContext,
  providerConnectionId?: string,
): Promise<VercelConnectionReadiness> {
  assertActiveTenant(ctx);

  if (providerConnectionId && !/^c[a-z0-9]{20,40}$/i.test(providerConnectionId)) {
    throw new AppError({
      code: "NOT_FOUND",
      requestId: ctx.requestId,
      stage: "authorization",
    });
  }

  try {
    const connection = await getPrisma().providerConnection.findFirst({
      where: {
        workspaceId: ctx.workspaceId,
        providerKind: "vercel",
        disabledAt: null,
        ...(providerConnectionId ? { id: providerConnectionId } : {}),
      },
      orderBy: {
        updatedAt: "desc",
      },
      select: {
        id: true,
        displayLabel: true,
        status: true,
        encryptedCredentials: true,
        credentialVersion: true,
      },
    });

    if (!connection) {
      throw new AppError({
        code: "NOT_FOUND",
        requestId: ctx.requestId,
        stage: "authorization",
        safeDetails: {
          provider: "vercel",
        },
      });
    }

    return {
      providerConnectionId: connection.id,
      displayLabel: connection.displayLabel,
      status: connection.status,
      credentialVersion: connection.credentialVersion,
      credentialStorage:
        connection.encryptedCredentials &&
        typeof connection.encryptedCredentials === "object"
          ? "encrypted"
          : "none",
      readAdapterEnabled: connection.status === "connected",
      teamScopeConfigured: hasEncryptedVercelTeamId(connection.encryptedCredentials),
    };
  } catch (cause) {
    throw normalizeRepositoryError(cause, ctx, "authorization");
  }
}

export async function loadVercelApiTokenCredentialForTenant(
  ctx: TenantContext,
  providerConnectionId?: string,
): Promise<VercelApiTokenCredential> {
  assertActiveTenant(ctx);

  if (providerConnectionId && !/^c[a-z0-9]{20,40}$/i.test(providerConnectionId)) {
    throw new AppError({
      code: "NOT_FOUND",
      requestId: ctx.requestId,
      stage: "authorization",
    });
  }

  try {
    const connection = await getPrisma().providerConnection.findFirst({
      where: {
        workspaceId: ctx.workspaceId,
        providerKind: "vercel",
        status: "connected",
        disabledAt: null,
        ...(providerConnectionId ? { id: providerConnectionId } : {}),
      },
      orderBy: {
        updatedAt: "desc",
      },
      select: {
        id: true,
        displayLabel: true,
        externalIdentityHash: true,
        encryptedCredentials: true,
        credentialVersion: true,
      },
    });

    if (!connection) {
      throw new AppError({
        code: "NOT_FOUND",
        requestId: ctx.requestId,
        stage: "authorization",
        safeDetails: {
          provider: "vercel",
        },
      });
    }

    if (!connection.externalIdentityHash) {
      throw new AppError({
        code: "PROVIDER_AUTH_EXPIRED",
        requestId: ctx.requestId,
        stage: "authorization",
        safeDetails: {
          provider: "vercel",
        },
      });
    }

    const credentials = parseVercelApiTokenCredentials(
      connection.encryptedCredentials,
      ctx.requestId,
    );
    const credentialAad = `provider_connection:${ctx.workspaceId}:vercel:${connection.externalIdentityHash}`;

    return {
      providerConnectionId: connection.id,
      displayLabel: connection.displayLabel,
      credentialVersion: connection.credentialVersion,
      apiToken: decryptString(credentials.api_token, credentialAad),
      teamId: credentials.team_id
        ? decryptString(credentials.team_id, credentialAad)
        : undefined,
    };
  } catch (cause) {
    throw normalizeRepositoryError(cause, ctx, "authorization");
  }
}

export async function loadGithubOAuthCredentialForTenant(
  ctx: TenantContext,
  providerConnectionId?: string,
): Promise<GithubOAuthCredential> {
  assertActiveTenant(ctx);

  if (providerConnectionId && !/^c[a-z0-9]{20,40}$/i.test(providerConnectionId)) {
    throw new AppError({
      code: "NOT_FOUND",
      requestId: ctx.requestId,
      stage: "authorization",
    });
  }

  try {
    const connection = await getPrisma().providerConnection.findFirst({
      where: {
        workspaceId: ctx.workspaceId,
        providerKind: "github",
        status: "connected",
        disabledAt: null,
        ...(providerConnectionId ? { id: providerConnectionId } : {}),
      },
      orderBy: {
        updatedAt: "desc",
      },
      select: {
        id: true,
        displayLabel: true,
        externalIdentityHash: true,
        encryptedCredentials: true,
        credentialVersion: true,
      },
    });

    if (!connection) {
      throw new AppError({
        code: "NOT_FOUND",
        requestId: ctx.requestId,
        stage: "authorization",
        safeDetails: {
          provider: "github",
        },
      });
    }

    if (!connection.externalIdentityHash) {
      throw new AppError({
        code: "PROVIDER_AUTH_EXPIRED",
        requestId: ctx.requestId,
        stage: "authorization",
        safeDetails: {
          provider: "github",
        },
      });
    }

    const credentials = parseGithubOAuthCredentials(
      connection.encryptedCredentials,
      ctx.requestId,
    );
    const credentialAad = `provider_connection:${ctx.workspaceId}:github:${connection.externalIdentityHash}`;

    return {
      providerConnectionId: connection.id,
      displayLabel: connection.displayLabel,
      credentialVersion: connection.credentialVersion,
      accessToken: decryptString(credentials.access_token, credentialAad),
      scopes: credentials.scopes,
    };
  } catch (cause) {
    throw normalizeRepositoryError(cause, ctx, "authorization");
  }
}

export async function disableProviderConnectionForTenant(
  ctx: TenantContext,
  providerConnectionId: string,
) {
  assertActiveTenant(ctx);

  if (!/^c[a-z0-9]{20,40}$/i.test(providerConnectionId)) {
    throw new AppError({
      code: "NOT_FOUND",
      requestId: ctx.requestId,
      stage: "authorization",
    });
  }

  try {
    return await getPrisma().$transaction(
      async (tx) => {
        const access = await loadProviderAdminAccess(tx, ctx, "github");

        if (!access.allowed) {
          throw new AppError({
            code: "ACCESS_DENIED",
            requestId: ctx.requestId,
            stage: "authorization",
          });
        }

        const connection = await tx.providerConnection.findFirst({
          where: {
            id: providerConnectionId,
            workspaceId: ctx.workspaceId,
          },
          select: {
            id: true,
            disabledAt: true,
            providerKind: true,
          },
        });

        if (!connection) {
          throw new AppError({
            code: "NOT_FOUND",
            requestId: ctx.requestId,
            stage: "authorization",
          });
        }

        if (connection.disabledAt) {
          return { changed: false };
        }

        const disabledAt = new Date();
        const updated = await tx.providerConnection.updateMany({
          where: {
            id: providerConnectionId,
            workspaceId: ctx.workspaceId,
            disabledAt: null,
          },
          data: {
            status: "disabled_by_admin",
            disabledAt,
          },
        });

        if (updated.count !== 1) {
          return { changed: false };
        }

        await appendAuditEvent(tx, ctx, "provider_connection.disabled", {
          provider_connection_id: connection.id,
          provider_kind: connection.providerKind,
          disabled_at: disabledAt.toISOString(),
        });

        return { changed: true };
      },
      { isolationLevel: "Serializable" },
    );
  } catch (cause) {
    throw normalizeRepositoryError(cause, ctx, "authorization");
  }
}

type ProviderAdminAccess = {
  actorUserId: string;
  allowed: boolean;
};

async function loadProviderAdminAccess(
  tx: Prisma.TransactionClient,
  ctx: TenantContext,
  providerKind: "github" | "vercel",
): Promise<ProviderAdminAccess> {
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

  if (membership.workspace.status !== "active") {
    throw new AppError({
      code: "WORKSPACE_INACTIVE",
      requestId: ctx.requestId,
      stage: "authorization",
    });
  }

  const policy = await tx.workspacePolicy.findUnique({
    where: {
      workspaceId_version: {
        workspaceId: ctx.workspaceId,
        version: membership.workspace.policyVersion,
      },
    },
    select: {
      enabledProviderKinds: true,
    },
  });

  return {
    actorUserId: ctx.actorUserId,
    allowed:
      (membership.role === "OWNER" || membership.role === "ADMIN") &&
      (policy?.enabledProviderKinds.includes(providerKind) ?? false),
  };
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
    actorType: ctx.actorType,
    actorUserId: ctx.actorUserId,
    safePayload,
    previousHash,
  });

  await tx.auditEvent.create({
    data: {
      workspaceId: ctx.workspaceId,
      sequenceNumber,
      eventType,
      actorType: ctx.actorType,
      actorUserId: ctx.actorUserId,
      safePayload,
      previousHash,
      eventHash: createHash("sha256").update(canonical).digest("hex"),
    },
  });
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

function normalizeVercelApiToken(value: string, requestId: string) {
  const normalized = value.trim();

  if (
    normalized.length < 20 ||
    normalized.length > 512 ||
    /[\s\x00-\x1F\x7F]/.test(normalized)
  ) {
    throw new AppError({
      code: "INVALID_REQUEST",
      requestId,
      stage: "validation",
      safeDetails: {
        field: "vercel_api_token",
      },
    });
  }

  return normalized;
}

function normalizeProviderLabel(value: string, requestId: string) {
  const normalized = value.trim().replace(/\s+/g, " ");

  if (
    normalized.length < 3 ||
    normalized.length > 80 ||
    !/^[A-Za-z0-9 _.,:@()[\]-]+$/.test(normalized)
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

function normalizeVercelTeamId(value: string, requestId: string) {
  const normalized = value.trim();

  if (!/^team_[A-Za-z0-9]{8,80}$/.test(normalized)) {
    throw new AppError({
      code: "INVALID_REQUEST",
      requestId,
      stage: "validation",
      safeDetails: {
        field: "team_id",
      },
    });
  }

  return normalized;
}

function parseGithubOAuthCredentials(
  value: Prisma.JsonValue,
  requestId: string,
): {
  access_token: EncryptedPayload;
  scopes: string[];
} {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new AppError({
      code: "PROVIDER_AUTH_EXPIRED",
      requestId,
      stage: "authorization",
      safeDetails: {
        provider: "github",
      },
    });
  }

  const record = value as Record<string, unknown>;
  if (record.schema !== "github_oauth_v1") {
    throw new AppError({
      code: "PROVIDER_AUTH_EXPIRED",
      requestId,
      stage: "authorization",
      safeDetails: {
        provider: "github",
      },
    });
  }

  const accessToken = record.access_token;
  if (!isEncryptedPayload(accessToken)) {
    throw new AppError({
      code: "PROVIDER_AUTH_EXPIRED",
      requestId,
      stage: "authorization",
      safeDetails: {
        provider: "github",
      },
    });
  }

  return {
    access_token: accessToken,
    scopes: Array.isArray(record.scopes)
      ? record.scopes.filter((scope): scope is string => typeof scope === "string")
      : [],
  };
}

function parseVercelApiTokenCredentials(
  value: Prisma.JsonValue,
  requestId: string,
): {
  api_token: EncryptedPayload;
  team_id?: EncryptedPayload;
} {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new AppError({
      code: "PROVIDER_AUTH_EXPIRED",
      requestId,
      stage: "authorization",
      safeDetails: {
        provider: "vercel",
      },
    });
  }

  const record = value as Record<string, unknown>;
  if (record.schema !== "vercel_api_token_v1") {
    throw new AppError({
      code: "PROVIDER_AUTH_EXPIRED",
      requestId,
      stage: "authorization",
      safeDetails: {
        provider: "vercel",
      },
    });
  }

  const apiToken = record.api_token;
  if (!isEncryptedPayload(apiToken)) {
    throw new AppError({
      code: "PROVIDER_AUTH_EXPIRED",
      requestId,
      stage: "authorization",
      safeDetails: {
        provider: "vercel",
      },
    });
  }

  const teamId = record.team_id;

  return {
    api_token: apiToken,
    team_id: isEncryptedPayload(teamId) ? teamId : undefined,
  };
}

function hasEncryptedVercelTeamId(value: Prisma.JsonValue) {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return false;
  }

  return isEncryptedPayload((value as Record<string, unknown>).team_id);
}

function isEncryptedPayload(value: unknown): value is EncryptedPayload {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return false;
  }

  const record = value as Record<string, unknown>;
  return (
    typeof record.keyVersion === "number" &&
    typeof record.iv === "string" &&
    typeof record.ciphertext === "string" &&
    typeof record.authTag === "string"
  );
}

async function runSerializableTransactionWithRetry<T>(
  ctx: TenantContext,
  operation: (tx: Prisma.TransactionClient) => Promise<T>,
): Promise<T> {
  const maxAttempts = 3;

  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    try {
      return await getPrisma().$transaction(operation, {
        isolationLevel: "Serializable",
      });
    } catch (cause) {
      if (!isSerializableWriteConflict(cause) || attempt === maxAttempts) {
        throw cause;
      }

      await sleep(serializableRetryDelayMs(attempt, ctx.requestId));
    }
  }

  throw new AppError({
    code: "DATABASE_UNAVAILABLE",
    requestId: ctx.requestId,
    stage: "post_provider_persistence",
  });
}

function isSerializableWriteConflict(cause: unknown) {
  return (
    cause instanceof Prisma.PrismaClientKnownRequestError &&
    cause.code === "P2034"
  );
}

function serializableRetryDelayMs(attempt: number, requestId: string) {
  const hash = createHash("sha256")
    .update(`${requestId}:${attempt}`)
    .digest();
  const jitter = hash[0] ?? 0;
  const cap = attempt === 1 ? 50 : 150;

  return Math.min(cap, 10 + jitter);
}

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
