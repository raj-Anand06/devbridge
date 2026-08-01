import "server-only";

import { createHash } from "node:crypto";

import { Prisma } from "@prisma/client";

import { AppError } from "@/lib/errors/app-error";
import { ERROR_CODES } from "@/lib/errors/codes";
import { getPrisma } from "@/server/db/prisma";
import type {
  ProviderCallResult,
  ProviderKind,
} from "@/server/providers/types";
import { assertActiveTenant, type TenantContext } from "@/server/tenant/context";

export type ReserveExecutionInput = {
  approvalRequestId: string;
  providerConnectionId?: string;
  toolName: string;
  toolVersion: string;
  idempotencyKey: string;
  target: unknown;
  redactedInput: unknown;
};

export type ReservedExecutionResult = {
  executionRecordId: string;
  approvalRequestId: string;
  state: string;
  idempotencyReplayed: boolean;
  providerBoundaryReached: boolean;
};

export type ExecutionRecordSummary = {
  id: string;
  approvalRequestId: string | null;
  providerConnectionId: string | null;
  toolName: string;
  toolVersion: string;
  state: string;
  providerRequestId: string | null;
  errorCode: string | null;
  providerClaimedAt: string | null;
  providerBoundaryAt: string | null;
  createdAt: string;
  updatedAt: string;
};

export type AbortReservedExecutionInput = {
  executionRecordId: string;
  safeReason: string;
};

export type AbortedExecutionResult = {
  executionRecordId: string;
  state: string;
  providerBoundaryReached: boolean;
  safeReason: string;
};

export type ReconcileExecutionReadEvidenceInput = {
  executionRecordId: string;
  providerKind: "vercel";
  reconciliationTool: string;
  safeObservedStatus: string;
  safeSummary: string;
  resolvedState:
    | "reconciled_succeeded"
    | "reconciled_failed"
    | "reconciliation_unresolved";
};

export type ReconciledExecutionResult = {
  executionRecordId: string;
  previousState: string;
  state: string;
  changed: boolean;
  providerBoundaryReached: boolean;
  providerWriteExecuted: boolean;
  reconciliationRequired: boolean;
  safeObservedStatus: string;
};

type SafeProviderResult = Record<string, string | number | boolean | null>;

export type ExecuteReservedProviderWriteInput = {
  executionRecordId: string;
  providerKind: ProviderKind;
  /**
   * This callback is intentionally supplied only by a write-capable provider
   * adapter. It is called at most once after the durable claim succeeds.
   */
  callProvider: () => Promise<ProviderCallResult<SafeProviderResult>>;
};

export type ProviderWriteExecutionResult = {
  executionRecordId: string;
  state: "aborted_pre_boundary" | "succeeded" | "failed_known";
  providerBoundaryReached: boolean;
  providerWriteExecuted: boolean;
  providerRequestId: string | null;
  safeResult: SafeProviderResult | null;
  errorCode: string | null;
  idempotencyReplayed: boolean;
};

export async function listExecutionRecordsForTenant(
  ctx: TenantContext,
): Promise<ExecutionRecordSummary[]> {
  try {
    const rows = await getPrisma().executionRecord.findMany({
      where: {
        workspaceId: ctx.workspaceId,
      },
      orderBy: {
        createdAt: "desc",
      },
      take: 50,
      select: {
        id: true,
        approvalRequestId: true,
        providerConnectionId: true,
        toolName: true,
        toolVersion: true,
        state: true,
        providerRequestId: true,
        errorCode: true,
        providerClaimedAt: true,
        providerBoundaryAt: true,
        createdAt: true,
        updatedAt: true,
      },
    });

    return rows.map((row) => ({
      id: row.id,
      approvalRequestId: row.approvalRequestId,
      providerConnectionId: row.providerConnectionId,
      toolName: row.toolName,
      toolVersion: row.toolVersion,
      state: row.state,
      providerRequestId: row.providerRequestId,
      errorCode: row.errorCode,
      providerClaimedAt: row.providerClaimedAt?.toISOString() ?? null,
      providerBoundaryAt: row.providerBoundaryAt?.toISOString() ?? null,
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

export async function reconcileExecutionWithReadEvidenceForTenant(
  ctx: TenantContext,
  input: ReconcileExecutionReadEvidenceInput,
): Promise<ReconciledExecutionResult> {
  assertActiveTenant(ctx);
  validateCuid(input.executionRecordId, "execution_record_id", ctx.requestId);
  validateSafeReconciliationText(
    input.safeObservedStatus,
    "safe_observed_status",
    ctx.requestId,
  );
  validateSafeReconciliationText(input.safeSummary, "safe_summary", ctx.requestId);

  try {
    return await getPrisma().$transaction(async (tx) => {
      const execution = await tx.executionRecord.findFirst({
        where: {
          id: input.executionRecordId,
          workspaceId: ctx.workspaceId,
        },
        select: {
          id: true,
          state: true,
          toolName: true,
          toolVersion: true,
          providerClaimedAt: true,
          providerBoundaryAt: true,
        },
      });

      if (!execution) {
        throw new AppError({
          code: "NOT_FOUND",
          requestId: ctx.requestId,
          stage: "authorization",
        });
      }

      const reconciliationEligible =
        execution.state === "unknown" ||
        execution.state === "failed_timeout" ||
        execution.state === "reconciliation_pending" ||
        execution.state === "reconciliation_unresolved" ||
        (execution.state === "reserved" &&
          execution.providerClaimedAt !== null &&
          execution.providerBoundaryAt === null);

      if (!reconciliationEligible) {
        return {
          executionRecordId: execution.id,
          previousState: execution.state,
          state: execution.state,
          changed: false,
          providerBoundaryReached: execution.providerBoundaryAt !== null,
          providerWriteExecuted: false,
          reconciliationRequired: false,
          safeObservedStatus: input.safeObservedStatus,
        };
      }

      const updated = await tx.executionRecord.updateMany({
        where: {
          id: execution.id,
          workspaceId: ctx.workspaceId,
          OR: [
            {
              state: {
                in: [
                  "unknown",
                  "failed_timeout",
                  "reconciliation_pending",
                  "reconciliation_unresolved",
                ],
              },
            },
            {
              state: "reserved",
              providerClaimedAt: { not: null },
              providerBoundaryAt: null,
            },
          ],
        },
        data: {
          state: input.resolvedState,
          providerBoundaryAt:
            execution.providerBoundaryAt ?? execution.providerClaimedAt ?? undefined,
          errorCode:
            input.resolvedState === "reconciliation_unresolved"
              ? "RECONCILIATION_UNRESOLVED"
              : null,
        },
      });

      if (updated.count !== 1) {
        throw new AppError({
          code: "CONFLICT",
          requestId: ctx.requestId,
          stage: "reconciliation",
        });
      }

      await appendAuditEvent(tx, ctx, "execution.reconciliation_read", {
        execution_record_id: execution.id,
        tool_name: execution.toolName,
        tool_version: execution.toolVersion,
        provider_kind: input.providerKind,
        reconciliation_tool: input.reconciliationTool,
        previous_state: execution.state,
        resolved_state: input.resolvedState,
        safe_observed_status: input.safeObservedStatus,
        safe_summary: input.safeSummary,
        provider_write_executed: false,
      });

      return {
        executionRecordId: execution.id,
        previousState: execution.state,
        state: input.resolvedState,
        changed: true,
        providerBoundaryReached:
          execution.providerBoundaryAt !== null || execution.providerClaimedAt !== null,
        providerWriteExecuted: false,
        reconciliationRequired: input.resolvedState === "reconciliation_unresolved",
        safeObservedStatus: input.safeObservedStatus,
      };
    });
  } catch (cause) {
    throw normalizeExecutionError(cause, ctx);
  }
}

export async function abortReservedExecutionBeforeProvider(
  ctx: TenantContext,
  input: AbortReservedExecutionInput,
): Promise<AbortedExecutionResult> {
  assertActiveTenant(ctx);
  validateCuid(input.executionRecordId, "execution_record_id", ctx.requestId);

  const safeReason = input.safeReason.trim();
  if (safeReason.length < 6 || safeReason.length > 160) {
    throw new AppError({
      code: "INVALID_REQUEST",
      requestId: ctx.requestId,
      stage: "validation",
      safeDetails: {
        field: "safe_reason",
      },
    });
  }

  try {
    return await getPrisma().$transaction(async (tx) => {
      const execution = await tx.executionRecord.findFirst({
        where: {
          id: input.executionRecordId,
          workspaceId: ctx.workspaceId,
        },
        select: {
          id: true,
          state: true,
          providerClaimedAt: true,
          providerBoundaryAt: true,
          toolName: true,
          toolVersion: true,
        },
      });

      if (!execution) {
        throw new AppError({
          code: "NOT_FOUND",
          requestId: ctx.requestId,
          stage: "authorization",
        });
      }

      if (
        execution.providerBoundaryAt !== null ||
        execution.providerClaimedAt !== null
      ) {
        throw new AppError({
          code: "CONFLICT",
          requestId: ctx.requestId,
          stage: "pre_provider",
          safeDetails: {
            reason:
              execution.providerBoundaryAt !== null
                ? "provider_boundary_already_reached"
                : "provider_claim_already_exists",
          },
        });
      }

      if (execution.state !== "reserved") {
        throw new AppError({
          code: "CONFLICT",
          requestId: ctx.requestId,
          stage: "pre_provider",
          safeDetails: {
            state: execution.state,
          },
        });
      }

      const updated = await tx.executionRecord.updateMany({
        where: {
          id: execution.id,
          workspaceId: ctx.workspaceId,
          state: "reserved",
          providerClaimedAt: null,
          providerBoundaryAt: null,
        },
        data: {
          state: "aborted_pre_boundary",
          errorCode: "PRE_PROVIDER_ABORTED",
        },
      });

      if (updated.count !== 1) {
        throw new AppError({
          code: "CONFLICT",
          requestId: ctx.requestId,
          stage: "pre_provider",
        });
      }

      await appendAuditEvent(tx, ctx, "execution.aborted_pre_boundary", {
        execution_record_id: execution.id,
        tool_name: execution.toolName,
        tool_version: execution.toolVersion,
        provider_boundary_reached: false,
        safe_reason: safeReason,
      });

      return {
        executionRecordId: execution.id,
        state: "aborted_pre_boundary",
        providerBoundaryReached: false,
        safeReason,
      };
    });
  } catch (cause) {
    throw normalizeExecutionError(cause, ctx);
  }
}

/**
 * Runs a provider-changing adapter exactly once for a previously reserved
 * execution. The durable claim is written before the adapter is invoked. A
 * later process crash therefore leaves a claim that must be reconciled; it
 * never authorizes a second provider call.
 *
 * No current production adapter calls this function. It is the single
 * integration point future write adapters must use.
 */
export async function executeReservedProviderWriteOnce(
  ctx: TenantContext,
  input: ExecuteReservedProviderWriteInput,
): Promise<ProviderWriteExecutionResult> {
  assertActiveTenant(ctx);
  validateCuid(input.executionRecordId, "execution_record_id", ctx.requestId);

  const claim = await claimReservedExecutionForProvider(ctx, input);
  if (!claim.claimed) {
    if (claim.state === "succeeded" || claim.state === "failed_known") {
      return {
        executionRecordId: input.executionRecordId,
        state: claim.state,
        providerBoundaryReached: claim.providerBoundaryAt !== null,
        providerWriteExecuted: false,
        providerRequestId: claim.providerRequestId,
        safeResult: sanitizeSafeProviderResult(claim.safeResult),
        errorCode: claim.errorCode,
        idempotencyReplayed: true,
      };
    }

    if (claim.state === "unknown" || claim.state === "failed_timeout") {
      throw unknownOutcomeError(ctx, input.executionRecordId, input.providerKind);
    }

    throw new AppError({
      code: "CONFLICT",
      requestId: ctx.requestId,
      stage: "pre_provider",
      safeDetails: {
        execution_record_id: input.executionRecordId,
        state: claim.state,
        reason: claim.providerClaimedAt
          ? "provider_claim_already_exists"
          : "execution_is_not_reserved",
      },
    });
  }

  let providerResult: ProviderCallResult<SafeProviderResult>;
  try {
    // Intentionally no retry wrapper: this callback can change provider state.
    providerResult = await input.callProvider();
  } catch (cause) {
    await persistUnknownOutcomeBestEffort(ctx, {
      executionRecordId: input.executionRecordId,
      providerKind: input.providerKind,
      providerRequestId: undefined,
      safeReason: "provider_call_threw_after_durable_claim",
    });
    throw unknownOutcomeError(ctx, input.executionRecordId, input.providerKind, cause);
  }

  // A successful result or an explicitly unknown result can never prove that
  // the request was not sent. Treat both as boundary-reaching conservatively.
  const boundaryReached =
    providerResult.boundaryReached || providerResult.outcome !== "failure";

  if (!boundaryReached) {
    return releasePreProviderClaim(ctx, {
      executionRecordId: input.executionRecordId,
      providerKind: input.providerKind,
      errorCode: normalizeProviderErrorCode(providerResult.normalizedErrorCode),
    });
  }

  const normalizedErrorCode = normalizeProviderErrorCode(
    providerResult.normalizedErrorCode,
  );
  const safeResult = sanitizeSafeProviderResult(providerResult.safeResult);

  try {
    const persisted = await persistProviderOutcome(ctx, {
      executionRecordId: input.executionRecordId,
      providerKind: input.providerKind,
      providerRequestId: sanitizeProviderRequestId(providerResult.providerRequestId),
      outcome: providerResult.outcome,
      errorCode: normalizedErrorCode,
      safeResult,
    });

    if (persisted.state === "unknown") {
      throw unknownOutcomeError(ctx, input.executionRecordId, input.providerKind);
    }

    return persisted;
  } catch (cause) {
    if (cause instanceof AppError && cause.code === "PROVIDER_OUTCOME_UNKNOWN") {
      throw cause;
    }

    // The claim and approval consumption are already durable. If terminal
    // persistence is unavailable, the only safe recovery is read-only
    // reconciliation; the provider callback must never run again.
    throw unknownOutcomeError(ctx, input.executionRecordId, input.providerKind, cause);
  }
}

async function claimReservedExecutionForProvider(
  ctx: TenantContext,
  input: Pick<ExecuteReservedProviderWriteInput, "executionRecordId" | "providerKind">,
): Promise<{
  claimed: boolean;
  state: string;
  providerClaimedAt: Date | null;
  providerBoundaryAt: Date | null;
  providerRequestId: string | null;
  safeResult: SafeProviderResult | null;
  errorCode: string | null;
}> {
  try {
    return await getPrisma().$transaction(async (tx) => {
      const execution = await tx.executionRecord.findFirst({
        where: {
          id: input.executionRecordId,
          workspaceId: ctx.workspaceId,
        },
        select: {
          id: true,
          approvalRequestId: true,
          state: true,
          providerClaimedAt: true,
          providerBoundaryAt: true,
          providerRequestId: true,
          safeResult: true,
          errorCode: true,
          toolName: true,
          toolVersion: true,
        },
      });

      if (!execution) {
        throw new AppError({
          code: "NOT_FOUND",
          requestId: ctx.requestId,
          stage: "authorization",
        });
      }

      if (
        execution.state !== "reserved" ||
        execution.providerClaimedAt !== null ||
        execution.providerBoundaryAt !== null
      ) {
        return {
          claimed: false,
          state: execution.state,
          providerClaimedAt: execution.providerClaimedAt,
          providerBoundaryAt: execution.providerBoundaryAt,
          providerRequestId: execution.providerRequestId,
          safeResult: sanitizeSafeProviderResult(execution.safeResult),
          errorCode: execution.errorCode,
        };
      }

      if (execution.approvalRequestId) {
        const approval = await tx.approvalRequest.findFirst({
          where: {
            id: execution.approvalRequestId,
            workspaceId: ctx.workspaceId,
          },
          select: {
            id: true,
            status: true,
            expiresAt: true,
          },
        });

        if (!approval) {
          throw new AppError({
            code: "NOT_FOUND",
            requestId: ctx.requestId,
            stage: "authorization",
          });
        }

        if (approval.status === "approved") {
          if (approval.expiresAt <= new Date()) {
            throw new AppError({
              code: "APPROVAL_REQUIRED",
              requestId: ctx.requestId,
              stage: "approval",
              safeDetails: {
                approval_request_id: approval.id,
                status: "expired",
              },
            });
          }

          const consumed = await tx.approvalRequest.updateMany({
            where: {
              id: approval.id,
              workspaceId: ctx.workspaceId,
              status: "approved",
              consumedAt: null,
              expiresAt: { gt: new Date() },
            },
            data: {
              status: "consumed",
              consumedAt: new Date(),
            },
          });

          if (consumed.count !== 1) {
            throw new AppError({
              code: "APPROVAL_ALREADY_CONSUMED",
              requestId: ctx.requestId,
              stage: "pre_provider",
            });
          }
        } else if (approval.status !== "consumed") {
          throw new AppError({
            code: "APPROVAL_REQUIRED",
            requestId: ctx.requestId,
            stage: "approval",
            safeDetails: {
              approval_request_id: approval.id,
              status: approval.status,
            },
          });
        }
      }

      const claimedAt = new Date();
      const claimed = await tx.executionRecord.updateMany({
        where: {
          id: execution.id,
          workspaceId: ctx.workspaceId,
          state: "reserved",
          providerClaimedAt: null,
          providerBoundaryAt: null,
        },
        data: {
          providerClaimedAt: claimedAt,
        },
      });

      if (claimed.count !== 1) {
        throw new AppError({
          code: "CONFLICT",
          requestId: ctx.requestId,
          stage: "pre_provider",
        });
      }

      await appendAuditEvent(tx, ctx, "execution.provider_claimed", {
        execution_record_id: execution.id,
        tool_name: execution.toolName,
        tool_version: execution.toolVersion,
        provider_kind: input.providerKind,
        provider_boundary_reached: false,
      });

      return {
        claimed: true,
        state: "reserved",
        providerClaimedAt: claimedAt,
        providerBoundaryAt: null,
        providerRequestId: null,
        safeResult: null,
        errorCode: null,
      };
    });
  } catch (cause) {
    throw normalizeExecutionError(cause, ctx, "pre_provider");
  }
}

async function releasePreProviderClaim(
  ctx: TenantContext,
  input: {
    executionRecordId: string;
    providerKind: ProviderKind;
    errorCode: string | null;
  },
): Promise<ProviderWriteExecutionResult> {
  try {
    return await getPrisma().$transaction(async (tx) => {
      const execution = await tx.executionRecord.findFirst({
        where: {
          id: input.executionRecordId,
          workspaceId: ctx.workspaceId,
          state: "reserved",
          providerBoundaryAt: null,
          providerClaimedAt: { not: null },
        },
        select: {
          id: true,
          approvalRequestId: true,
          toolName: true,
          toolVersion: true,
        },
      });

      if (!execution) {
        throw new AppError({
          code: "CONFLICT",
          requestId: ctx.requestId,
          stage: "pre_provider",
        });
      }

      if (execution.approvalRequestId) {
        // Releasing the claim is safe only while we can prove no provider
        // request was sent. Restore the approval for the same intent.
        await tx.approvalRequest.updateMany({
          where: {
            id: execution.approvalRequestId,
            workspaceId: ctx.workspaceId,
            status: "consumed",
          },
          data: {
            status: "approved",
            consumedAt: null,
          },
        });
      }

      await tx.executionRecord.updateMany({
        where: {
          id: execution.id,
          workspaceId: ctx.workspaceId,
          state: "reserved",
          providerBoundaryAt: null,
          providerClaimedAt: { not: null },
        },
        data: {
          state: "aborted_pre_boundary",
          providerClaimedAt: null,
          errorCode: input.errorCode ?? "PRE_PROVIDER_FAILURE",
        },
      });

      await appendAuditEvent(tx, ctx, "execution.claim_released_pre_boundary", {
        execution_record_id: execution.id,
        tool_name: execution.toolName,
        tool_version: execution.toolVersion,
        provider_kind: input.providerKind,
        provider_boundary_reached: false,
      });

      return {
        executionRecordId: execution.id,
        state: "aborted_pre_boundary",
        providerBoundaryReached: false,
        providerWriteExecuted: false,
        providerRequestId: null,
        safeResult: null,
        errorCode: input.errorCode ?? "PRE_PROVIDER_FAILURE",
        idempotencyReplayed: false,
      };
    });
  } catch (cause) {
    throw normalizeExecutionError(cause, ctx, "pre_provider");
  }
}

async function persistProviderOutcome(
  ctx: TenantContext,
  input: {
    executionRecordId: string;
    providerKind: ProviderKind;
    providerRequestId: string | null;
    outcome: "success" | "failure" | "unknown";
    errorCode: string | null;
    safeResult: SafeProviderResult | null;
  },
): Promise<ProviderWriteExecutionResult | { state: "unknown" }> {
  return getPrisma().$transaction(async (tx) => {
    const execution = await tx.executionRecord.findFirst({
      where: {
        id: input.executionRecordId,
        workspaceId: ctx.workspaceId,
        state: "reserved",
        providerBoundaryAt: null,
        providerClaimedAt: { not: null },
      },
      select: {
        id: true,
        toolName: true,
        toolVersion: true,
      },
    });

    if (!execution) {
      throw new AppError({
        code: "CONFLICT",
        requestId: ctx.requestId,
        stage: "post_provider_persistence",
      });
    }

    const state =
      input.outcome === "success"
        ? "succeeded"
        : input.outcome === "failure"
          ? "failed_known"
          : "unknown";
    const errorCode =
      state === "unknown"
        ? "PROVIDER_OUTCOME_UNKNOWN"
        : state === "failed_known"
          ? input.errorCode ?? "PROVIDER_UNAVAILABLE"
          : null;
    const boundaryAt = new Date();

    const updated = await tx.executionRecord.updateMany({
      where: {
        id: execution.id,
        workspaceId: ctx.workspaceId,
        state: "reserved",
        providerBoundaryAt: null,
        providerClaimedAt: { not: null },
      },
      data: {
        state,
        providerBoundaryAt: boundaryAt,
        providerRequestId: input.providerRequestId,
        safeResult: input.safeResult ?? Prisma.JsonNull,
        errorCode,
      },
    });

    if (updated.count !== 1) {
      throw new AppError({
        code: "CONFLICT",
        requestId: ctx.requestId,
        stage: "post_provider_persistence",
      });
    }

    await appendAuditEvent(tx, ctx, "execution.provider_boundary_reached", {
      execution_record_id: execution.id,
      tool_name: execution.toolName,
      tool_version: execution.toolVersion,
      provider_kind: input.providerKind,
      provider_request_id: input.providerRequestId,
      provider_boundary_reached: true,
    });
    await appendAuditEvent(tx, ctx, "execution.provider_outcome_recorded", {
      execution_record_id: execution.id,
      tool_name: execution.toolName,
      tool_version: execution.toolVersion,
      provider_kind: input.providerKind,
      outcome: input.outcome,
      state,
      error_code: errorCode,
      provider_boundary_reached: true,
    });

    if (state === "unknown") {
      return { state };
    }

    return {
      executionRecordId: execution.id,
      state,
      providerBoundaryReached: true,
      providerWriteExecuted: true,
      providerRequestId: input.providerRequestId,
      safeResult: input.safeResult,
      errorCode,
      idempotencyReplayed: false,
    };
  });
}

async function persistUnknownOutcomeBestEffort(
  ctx: TenantContext,
  input: {
    executionRecordId: string;
    providerKind: ProviderKind;
    providerRequestId?: string;
    safeReason: string;
  },
) {
  try {
    await persistProviderOutcome(ctx, {
      executionRecordId: input.executionRecordId,
      providerKind: input.providerKind,
      providerRequestId: sanitizeProviderRequestId(input.providerRequestId),
      outcome: "unknown",
      errorCode: "PROVIDER_OUTCOME_UNKNOWN",
      safeResult: {
        reconciliation_required: true,
        safe_reason: input.safeReason,
      },
    });
  } catch {
    // The original durable claim remains the reconciliation signal. Never let
    // failed outcome persistence trigger another provider callback.
  }
}

export async function reserveExecutionForApprovedRequest(
  ctx: TenantContext,
  input: ReserveExecutionInput,
): Promise<ReservedExecutionResult> {
  assertActiveTenant(ctx);

  if (!ctx.actorUserId) {
    throw new AppError({
      code: "ACCESS_DENIED",
      requestId: ctx.requestId,
      stage: "authorization",
    });
  }

  validateCuid(input.approvalRequestId, "approval_request_id", ctx.requestId);
  if (input.providerConnectionId) {
    validateCuid(input.providerConnectionId, "provider_connection_id", ctx.requestId);
  }
  validateIdempotencyKey(input.idempotencyKey, ctx.requestId);

  const idempotencyKeyHash = stableHash({
    workspace_id: ctx.workspaceId,
    tool_name: input.toolName,
    idempotency_key: input.idempotencyKey,
  });
  const targetHash = stableHash(input.target);
  const redactedInputHash = stableHash(input.redactedInput);

  try {
    return await getPrisma().$transaction(async (tx) => {
      const approval = await tx.approvalRequest.findFirst({
        where: {
          id: input.approvalRequestId,
          workspaceId: ctx.workspaceId,
        },
        select: {
          id: true,
          requesterUserId: true,
          providerConnectionId: true,
          toolName: true,
          status: true,
          expiresAt: true,
          targetHash: true,
          redactedInputHash: true,
        },
      });

      if (!approval) {
        throw new AppError({
          code: "NOT_FOUND",
          requestId: ctx.requestId,
          stage: "authorization",
        });
      }

      if (approval.toolName !== input.toolName) {
        throw new AppError({
          code: "IDEMPOTENCY_CONFLICT",
          requestId: ctx.requestId,
          stage: "idempotency_reservation",
        });
      }

      if (
        approval.targetHash !== targetHash ||
        approval.redactedInputHash !== redactedInputHash ||
        (approval.providerConnectionId ?? undefined) !== input.providerConnectionId
      ) {
        throw new AppError({
          code: "IDEMPOTENCY_CONFLICT",
          requestId: ctx.requestId,
          stage: "idempotency_reservation",
        });
      }

      const now = new Date();
      if (approval.status === "consumed") {
        return await loadExistingExecutionOrThrow(tx, ctx, {
          approvalRequestId: approval.id,
          idempotencyKeyHash,
          toolName: input.toolName,
          targetHash,
          redactedInputHash,
        });
      }

      if (approval.status !== "approved" || approval.expiresAt <= now) {
        if (approval.status === "pending" && approval.expiresAt <= now) {
          await tx.approvalRequest.updateMany({
            where: {
              id: approval.id,
              workspaceId: ctx.workspaceId,
              status: "pending",
            },
            data: {
              status: "expired",
            },
          });
        }

        throw new AppError({
          code: "APPROVAL_REQUIRED",
          requestId: ctx.requestId,
          stage: "approval",
          safeDetails: {
            approval_request_id: approval.id,
            status: approval.status,
          },
        });
      }

      const existing = await tx.executionRecord.findUnique({
        where: {
          workspaceId_idempotencyKeyHash_toolName: {
            workspaceId: ctx.workspaceId,
            idempotencyKeyHash,
            toolName: input.toolName,
          },
        },
        select: {
          id: true,
          approvalRequestId: true,
          state: true,
          targetHash: true,
          redactedInputHash: true,
          providerClaimedAt: true,
          providerBoundaryAt: true,
        },
      });

      if (existing) {
        if (
          existing.approvalRequestId !== approval.id ||
          existing.targetHash !== targetHash ||
          existing.redactedInputHash !== redactedInputHash
        ) {
          throw new AppError({
            code: "IDEMPOTENCY_CONFLICT",
            requestId: ctx.requestId,
            stage: "idempotency_reservation",
          });
        }

        if (
          existing.state === "aborted_pre_boundary" &&
          existing.providerClaimedAt === null &&
          existing.providerBoundaryAt === null
        ) {
          const resumed = await tx.executionRecord.updateMany({
            where: {
              id: existing.id,
              workspaceId: ctx.workspaceId,
              state: "aborted_pre_boundary",
              providerClaimedAt: null,
              providerBoundaryAt: null,
            },
            data: {
              state: "reserved",
              errorCode: null,
            },
          });

          if (resumed.count !== 1) {
            throw new AppError({
              code: "CONFLICT",
              requestId: ctx.requestId,
              stage: "idempotency_reservation",
            });
          }

          await appendAuditEvent(tx, ctx, "execution.resumed_pre_boundary", {
            execution_record_id: existing.id,
            approval_request_id: approval.id,
            tool_name: input.toolName,
            tool_version: input.toolVersion,
            provider_boundary_reached: false,
          });

          return {
            executionRecordId: existing.id,
            approvalRequestId: approval.id,
            state: "reserved",
            idempotencyReplayed: true,
            providerBoundaryReached: false,
          };
        }

        return {
          executionRecordId: existing.id,
          approvalRequestId: approval.id,
          state: existing.state,
          idempotencyReplayed: true,
          providerBoundaryReached: existing.providerBoundaryAt !== null,
        };
      }

      const execution = await tx.executionRecord.create({
        data: {
          workspaceId: ctx.workspaceId,
          approvalRequestId: approval.id,
          providerConnectionId: input.providerConnectionId,
          toolName: input.toolName,
          toolVersion: input.toolVersion,
          state: "reserved",
          idempotencyKeyHash,
          targetHash,
          redactedInputHash,
        },
        select: {
          id: true,
          state: true,
        },
      });

      await appendAuditEvent(tx, ctx, "execution.reserved", {
        execution_record_id: execution.id,
        approval_request_id: approval.id,
        tool_name: input.toolName,
        tool_version: input.toolVersion,
        provider_boundary_reached: false,
      });

      return {
        executionRecordId: execution.id,
        approvalRequestId: approval.id,
        state: execution.state,
        idempotencyReplayed: false,
        providerBoundaryReached: false,
      };
    });
  } catch (cause) {
    throw normalizeExecutionError(cause, ctx);
  }
}

async function loadExistingExecutionOrThrow(
  tx: Prisma.TransactionClient,
  ctx: TenantContext,
  input: {
    approvalRequestId: string;
    idempotencyKeyHash: string;
    toolName: string;
    targetHash: string;
    redactedInputHash: string;
  },
): Promise<ReservedExecutionResult> {
  const existing = await tx.executionRecord.findUnique({
    where: {
      workspaceId_idempotencyKeyHash_toolName: {
        workspaceId: ctx.workspaceId,
        idempotencyKeyHash: input.idempotencyKeyHash,
        toolName: input.toolName,
      },
    },
    select: {
      id: true,
      approvalRequestId: true,
      state: true,
      targetHash: true,
      redactedInputHash: true,
      providerBoundaryAt: true,
    },
  });

  if (
    !existing ||
    existing.approvalRequestId !== input.approvalRequestId ||
    existing.targetHash !== input.targetHash ||
    existing.redactedInputHash !== input.redactedInputHash
  ) {
    throw new AppError({
      code: "APPROVAL_ALREADY_CONSUMED",
      requestId: ctx.requestId,
      stage: "idempotency_reservation",
    });
  }

  return {
    executionRecordId: existing.id,
    approvalRequestId: input.approvalRequestId,
    state: existing.state,
    idempotencyReplayed: true,
    providerBoundaryReached: existing.providerBoundaryAt !== null,
  };
}

function validateCuid(value: string, field: string, requestId: string) {
  if (!/^c[a-z0-9]{20,40}$/i.test(value)) {
    throw new AppError({
      code: "NOT_FOUND",
      requestId,
      stage: "authorization",
      safeDetails: {
        field,
      },
    });
  }
}

function sanitizeSafeProviderResult(value: unknown): SafeProviderResult | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;

  const entries = Object.entries(value as Record<string, unknown>);
  if (entries.length > 16) return null;

  const safe: SafeProviderResult = {};
  for (const [key, entry] of entries) {
    if (!/^[a-z][a-z0-9_]{0,63}$/.test(key)) return null;
    if (
      entry !== null &&
      typeof entry !== "string" &&
      typeof entry !== "number" &&
      typeof entry !== "boolean"
    ) {
      return null;
    }
    if (typeof entry === "string" && (entry.length > 300 || /[\r\n]/.test(entry))) {
      return null;
    }
    safe[key] = entry;
  }

  return safe;
}

function sanitizeProviderRequestId(value: string | undefined): string | null {
  if (!value || !/^[A-Za-z0-9_.:-]{1,160}$/.test(value)) return null;
  return value;
}

function normalizeProviderErrorCode(value: string | undefined): string | null {
  if (!value) return null;
  return (ERROR_CODES as readonly string[]).includes(value)
    ? value
    : "PROVIDER_UNAVAILABLE";
}

function unknownOutcomeError(
  ctx: TenantContext,
  executionRecordId: string,
  providerKind: ProviderKind,
  cause?: unknown,
) {
  return new AppError({
    code: "PROVIDER_OUTCOME_UNKNOWN",
    requestId: ctx.requestId,
    stage: "post_provider_persistence",
    safeDetails: {
      execution_record_id: executionRecordId,
      provider: providerKind,
    },
    cause,
  });
}

function validateIdempotencyKey(value: string, requestId: string) {
  if (!/^[A-Za-z0-9_.:-]{8,160}$/.test(value)) {
    throw new AppError({
      code: "INVALID_REQUEST",
      requestId,
      stage: "validation",
      safeDetails: {
        field: "idempotency_key",
      },
    });
  }
}

function validateSafeReconciliationText(value: string, field: string, requestId: string) {
  const normalized = value.trim();
  if (
    normalized.length < 3 ||
    normalized.length > 300 ||
    !/^[A-Za-z0-9 _.,:/@()[\]-]+$/.test(normalized)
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

function stableHash(value: unknown) {
  return createHash("sha256").update(stableStringify(value)).digest("hex");
}

function stableStringify(value: unknown): string {
  if (value === null || typeof value !== "object") {
    return JSON.stringify(value);
  }

  if (Array.isArray(value)) {
    return `[${value.map(stableStringify).join(",")}]`;
  }

  return `{${Object.entries(value)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([key, entry]) => `${JSON.stringify(key)}:${stableStringify(entry)}`)
    .join(",")}}`;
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

function normalizeExecutionError(
  cause: unknown,
  ctx: TenantContext,
  stage: "idempotency_reservation" | "pre_provider" | "post_provider_persistence" =
    "idempotency_reservation",
) {
  if (cause instanceof AppError) {
    return cause;
  }

  if (
    cause instanceof Prisma.PrismaClientKnownRequestError &&
    cause.code === "P2002"
  ) {
    return new AppError({
      code: "IDEMPOTENCY_CONFLICT",
      requestId: ctx.requestId,
      stage,
      cause,
    });
  }

  return new AppError({
    code: "DATABASE_UNAVAILABLE",
    requestId: ctx.requestId,
    stage,
    cause,
  });
}
