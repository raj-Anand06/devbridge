import "server-only";

import { createHash } from "node:crypto";

import { Prisma } from "@prisma/client";

import { AppError } from "@/lib/errors/app-error";
import { getPrisma } from "@/server/db/prisma";
import { assertActiveTenant, type TenantContext } from "@/server/tenant/context";

const ROLLOUT_STAGES = ["implementation_preview", "internal_alpha", "limited_beta", "production_ga"] as const;
const PROVIDER_KINDS = ["github", "vercel", "mongodb", "jira"] as const;
const TOOL_CATEGORIES = ["read"] as const;

type RolloutStage = (typeof ROLLOUT_STAGES)[number];
type ProviderKind = (typeof PROVIDER_KINDS)[number];
type ToolCategory = (typeof TOOL_CATEGORIES)[number];

export type WorkspacePolicySummary = {
  version: number;
  rolloutStage: RolloutStage;
  memberSelfTokenAllowed: boolean;
  enabledProviderKinds: ProviderKind[];
  enabledToolCategories: ToolCategory[];
  updatedAt: string;
};

export type WorkspacePolicyInput = {
  rolloutStage: RolloutStage;
  memberSelfTokenAllowed: boolean;
  enabledProviderKinds: ProviderKind[];
  enabledToolCategories: ToolCategory[];
};

export const workspacePolicyOptions = {
  rolloutStages: ROLLOUT_STAGES,
  providerKinds: PROVIDER_KINDS,
  toolCategories: TOOL_CATEGORIES,
} as const;

export async function getWorkspacePolicyForTenant(
  ctx: TenantContext,
): Promise<WorkspacePolicySummary> {
  try {
    const workspace = await getPrisma().workspace.findFirst({
      where: { id: ctx.workspaceId },
      select: { policyVersion: true },
    });

    if (!workspace) {
      throw new AppError({
        code: "NOT_FOUND",
        requestId: ctx.requestId,
        stage: "authorization",
      });
    }

    const policy = await getPrisma().workspacePolicy.findUnique({
      where: {
        workspaceId_version: {
          workspaceId: ctx.workspaceId,
          version: workspace.policyVersion,
        },
      },
      select: {
        version: true,
        rolloutStage: true,
        memberSelfTokenAllowed: true,
        enabledProviderKinds: true,
        enabledToolCategories: true,
        updatedAt: true,
      },
    });

    if (!policy) {
      throw new AppError({
        code: "CONFIGURATION_INVALID",
        requestId: ctx.requestId,
        stage: "authorization",
      });
    }

    return toSummary(policy, ctx.requestId);
  } catch (cause) {
    if (cause instanceof AppError) throw cause;
    throw new AppError({
      code: "DATABASE_UNAVAILABLE",
      requestId: ctx.requestId,
      stage: "authorization",
      cause,
    });
  }
}

export async function updateWorkspacePolicyForTenant(
  ctx: TenantContext,
  input: WorkspacePolicyInput,
): Promise<{ changed: boolean; policy: WorkspacePolicySummary }> {
  assertActiveTenant(ctx);
  validatePolicyInput(input, ctx.requestId);

  try {
    return await runSerializableTransactionWithRetry(ctx, async (tx) => {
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
          workspace: { select: { status: true, policyVersion: true } },
        },
      });

      if (!membership || membership.workspace.status !== "active" || membership.role !== "OWNER") {
        throw new AppError({
          code: "ACCESS_DENIED",
          requestId: ctx.requestId,
          stage: "authorization",
        });
      }

      const previous = await tx.workspacePolicy.findUnique({
        where: {
          workspaceId_version: {
            workspaceId: ctx.workspaceId,
            version: membership.workspace.policyVersion,
          },
        },
      });

      if (!previous) {
        throw new AppError({
          code: "CONFIGURATION_INVALID",
          requestId: ctx.requestId,
          stage: "authorization",
        });
      }

      if (matchesPolicy(previous, input)) {
        return { changed: false, policy: toSummary(previous, ctx.requestId) };
      }

      const nextVersion = previous.version + 1;
      const updatedWorkspace = await tx.workspace.updateMany({
        where: {
          id: ctx.workspaceId,
          status: "active",
          policyVersion: previous.version,
        },
        data: { policyVersion: nextVersion },
      });

      if (updatedWorkspace.count !== 1) {
        throw new AppError({
          code: "CONFLICT",
          requestId: ctx.requestId,
          stage: "authorization",
        });
      }

      const created = await tx.workspacePolicy.create({
        data: {
          workspaceId: ctx.workspaceId,
          version: nextVersion,
          rolloutStage: input.rolloutStage,
          memberSelfTokenAllowed: input.memberSelfTokenAllowed,
          enabledProviderKinds: input.enabledProviderKinds,
          enabledToolCategories: input.enabledToolCategories,
        },
      });

      await appendAuditEvent(tx, ctx, "workspace_policy.updated", {
        previous_version: previous.version,
        next_version: created.version,
        rollout_stage: created.rolloutStage,
        member_self_token_allowed: created.memberSelfTokenAllowed,
        enabled_provider_kinds: created.enabledProviderKinds,
        enabled_tool_categories: created.enabledToolCategories,
      });

      return { changed: true, policy: toSummary(created, ctx.requestId) };
    });
  } catch (cause) {
    if (cause instanceof AppError) throw cause;
    throw new AppError({
      code: "DATABASE_UNAVAILABLE",
      requestId: ctx.requestId,
      stage: "authorization",
      cause,
    });
  }
}

function validatePolicyInput(input: WorkspacePolicyInput, requestId: string) {
  if (!ROLLOUT_STAGES.includes(input.rolloutStage)) invalidField("rollout_stage", requestId);
  if (!input.enabledProviderKinds.every((value) => PROVIDER_KINDS.includes(value))) {
    invalidField("enabled_provider_kinds", requestId);
  }
  if (!input.enabledToolCategories.every((value) => TOOL_CATEGORIES.includes(value))) {
    invalidField("enabled_tool_categories", requestId);
  }
}

function invalidField(field: string, requestId: string): never {
  throw new AppError({
    code: "INVALID_REQUEST",
    requestId,
    stage: "validation",
    safeDetails: { field },
  });
}

function matchesPolicy(
  previous: {
    rolloutStage: string;
    memberSelfTokenAllowed: boolean;
    enabledProviderKinds: string[];
    enabledToolCategories: string[];
  },
  input: WorkspacePolicyInput,
) {
  return (
    previous.rolloutStage === input.rolloutStage &&
    previous.memberSelfTokenAllowed === input.memberSelfTokenAllowed &&
    arraysEqual(previous.enabledProviderKinds, input.enabledProviderKinds) &&
    arraysEqual(previous.enabledToolCategories, input.enabledToolCategories)
  );
}

function arraysEqual(left: string[], right: string[]) {
  return left.length === right.length && left.every((value, index) => value === right[index]);
}

function toSummary(
  policy: {
    version: number;
    rolloutStage: string;
    memberSelfTokenAllowed: boolean;
    enabledProviderKinds: string[];
    enabledToolCategories: string[];
    updatedAt: Date;
  },
  requestId: string,
): WorkspacePolicySummary {
  if (!ROLLOUT_STAGES.includes(policy.rolloutStage as RolloutStage)) {
    throw new AppError({ code: "CONFIGURATION_INVALID", requestId, stage: "authorization" });
  }

  const providers = policy.enabledProviderKinds as ProviderKind[];
  const categories = policy.enabledToolCategories as ToolCategory[];
  if (
    !providers.every((value) => PROVIDER_KINDS.includes(value)) ||
    !categories.every((value) => TOOL_CATEGORIES.includes(value))
  ) {
    throw new AppError({ code: "CONFIGURATION_INVALID", requestId, stage: "authorization" });
  }

  return {
    version: policy.version,
    rolloutStage: policy.rolloutStage as RolloutStage,
    memberSelfTokenAllowed: policy.memberSelfTokenAllowed,
    enabledProviderKinds: providers,
    enabledToolCategories: categories,
    updatedAt: policy.updatedAt.toISOString(),
  };
}

async function appendAuditEvent(
  tx: Prisma.TransactionClient,
  ctx: TenantContext,
  eventType: string,
  safePayload: Prisma.InputJsonValue,
) {
  const previous = await tx.auditEvent.findFirst({
    where: { workspaceId: ctx.workspaceId },
    orderBy: { sequenceNumber: "desc" },
    select: { sequenceNumber: true, eventHash: true },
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

async function runSerializableTransactionWithRetry<T>(
  ctx: TenantContext,
  operation: (tx: Prisma.TransactionClient) => Promise<T>,
): Promise<T> {
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    try {
      return await getPrisma().$transaction(operation, { isolationLevel: "Serializable" });
    } catch (cause) {
      if (!isSerializableWriteConflict(cause) || attempt === 3) throw cause;
      await sleep(serializableRetryDelayMs(attempt, ctx.requestId));
    }
  }

  throw new AppError({ code: "DATABASE_UNAVAILABLE", requestId: ctx.requestId, stage: "authorization" });
}

function isSerializableWriteConflict(cause: unknown) {
  return cause instanceof Prisma.PrismaClientKnownRequestError && cause.code === "P2034";
}

function serializableRetryDelayMs(attempt: number, requestId: string) {
  const hash = createHash("sha256").update(`${requestId}:${attempt}`).digest();
  return Math.min(attempt === 1 ? 50 : 150, 10 + (hash[0] ?? 0));
}

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
