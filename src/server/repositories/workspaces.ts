import "server-only";

import { createHash } from "node:crypto";

import { AppError } from "@/lib/errors/app-error";
import { getPrisma } from "@/server/db/prisma";

const WORKSPACE_SLUG_PATTERN = /^[a-z0-9](?:[a-z0-9]|-(?=[a-z0-9])){1,46}[a-z0-9]$/;

export type WorkspaceSummary = {
  id: string;
  name: string;
  slug: string;
  status: string;
  role: string;
  updatedAt: string;
};

export async function listWorkspacesForDashboardUser(
  userId: string,
  requestId: string,
): Promise<WorkspaceSummary[]> {
  try {
    const memberships = await getPrisma().workspaceMember.findMany({
      where: {
        userId,
        status: "active",
        workspace: {
          status: {
            notIn: ["deleting", "deleted"],
          },
        },
      },
      orderBy: {
        updatedAt: "desc",
      },
      include: {
        workspace: {
          select: {
            id: true,
            name: true,
            slug: true,
            status: true,
            updatedAt: true,
          },
        },
      },
    });

    return memberships.map((membership) => ({
      id: membership.workspace.id,
      name: membership.workspace.name,
      slug: membership.workspace.slug,
      status: membership.workspace.status,
      role: membership.role,
      updatedAt: membership.workspace.updatedAt.toISOString(),
    }));
  } catch (cause) {
    throw new AppError({
      code: "DATABASE_UNAVAILABLE",
      requestId,
      stage: "authorization",
      cause,
    });
  }
}

export async function createWorkspaceForDashboardUser(
  input: {
    userId: string;
    name: string;
    slug: string;
  },
  requestId: string,
) {
  const name = normalizeWorkspaceName(input.name, requestId);
  const slug = normalizeWorkspaceSlug(input.slug, requestId);

  try {
    const created = await getPrisma().$transaction(async (tx) => {
      const workspace = await tx.workspace.create({
        data: {
          name,
          slug,
          createdByUserId: input.userId,
          policyVersion: 1,
        },
      });

      await tx.workspaceMember.create({
        data: {
          workspaceId: workspace.id,
          userId: input.userId,
          role: "OWNER",
          status: "active",
        },
      });

      await tx.workspacePolicy.create({
        data: {
          workspaceId: workspace.id,
          version: 1,
          rolloutStage: "internal_alpha",
          memberSelfTokenAllowed: false,
          enabledProviderKinds: ["github", "vercel", "mongodb"],
          enabledToolCategories: ["read"],
        },
      });

      const safePayload = {
        workspace_slug: workspace.slug,
        workspace_name: workspace.name,
        policy_version: workspace.policyVersion,
      };
      const canonicalEvent = JSON.stringify({
        workspaceId: workspace.id,
        sequenceNumber: "1",
        eventType: "workspace.created",
        actorType: "user",
        actorUserId: input.userId,
        safePayload,
      });

      await tx.auditEvent.create({
        data: {
          workspaceId: workspace.id,
          sequenceNumber: 1,
          eventType: "workspace.created",
          actorType: "user",
          actorUserId: input.userId,
          safePayload,
          previousHash: null,
          eventHash: sha256(canonicalEvent),
        },
      });

      return {
        id: workspace.id,
        name: workspace.name,
        slug: workspace.slug,
      };
    });

    return created;
  } catch (cause) {
    if (isPrismaUniqueConstraintError(cause)) {
      throw new AppError({
        code: "CONFLICT",
        requestId,
        stage: "validation",
        safeDetails: {
          field: "slug",
        },
        cause,
      });
    }

    throw new AppError({
      code: "DATABASE_UNAVAILABLE",
      requestId,
      stage: "authorization",
      cause,
    });
  }
}

export function normalizeWorkspaceSlug(slug: string, requestId: string) {
  const normalized = slug.trim().toLowerCase();

  if (!WORKSPACE_SLUG_PATTERN.test(normalized)) {
    throw new AppError({
      code: "INVALID_REQUEST",
      requestId,
      stage: "validation",
      safeDetails: {
        field: "slug",
      },
    });
  }

  return normalized;
}

function normalizeWorkspaceName(name: string, requestId: string) {
  const normalized = name.trim().replace(/\s+/g, " ");

  if (normalized.length < 2 || normalized.length > 80) {
    throw new AppError({
      code: "INVALID_REQUEST",
      requestId,
      stage: "validation",
      safeDetails: {
        field: "name",
      },
    });
  }

  return normalized;
}

function sha256(value: string) {
  return createHash("sha256").update(value).digest("hex");
}

function isPrismaUniqueConstraintError(error: unknown) {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    (error as { code?: unknown }).code === "P2002"
  );
}
