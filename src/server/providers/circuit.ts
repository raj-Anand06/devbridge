import "server-only";

import { AppError } from "@/lib/errors/app-error";
import { getRuntimeEnv } from "@/lib/env";
import { getRedis, isRedisConfigured } from "@/server/redis/client";
import type { ProviderKind, ProviderOperationClass } from "@/server/providers/types";
import type { TenantContext } from "@/server/tenant/context";

const FAILURE_WINDOW_SECONDS = 60;
const FAILURE_THRESHOLD = 5;
const OPEN_MS = 30_000;
const PROBE_MS = 10_000;

type CircuitScope = {
  providerKind: ProviderKind;
  providerConnectionId: string;
  operationClass: ProviderOperationClass;
};

/** Provider circuit state is Redis-only and scoped to workspace/connection/operation. */
export async function assertProviderCircuitClosed(
  ctx: TenantContext,
  scope: CircuitScope,
) {
  if (!isRedisConfigured()) {
    if (getRuntimeEnv().DEVBRIDGE_ENVIRONMENT === "development") return;
    throw providerUnavailable(ctx);
  }

  try {
    const redis = getRedis();
    const keys = circuitKeys(ctx, scope);
    const openUntil = numericValue(await redis.get(keys.open));
    const now = Date.now();

    if (!openUntil) return;
    if (openUntil > now) {
      throw providerUnavailable(ctx, openUntil - now);
    }

    // The first safe read after the open interval is the only half-open probe.
    const probe = await redis.set(keys.probe, "1", { nx: true, px: PROBE_MS });
    if (probe !== "OK") {
      throw providerUnavailable(ctx, PROBE_MS);
    }
  } catch (cause) {
    if (cause instanceof AppError) throw cause;
    throw providerUnavailable(ctx, undefined, cause);
  }
}

export async function recordProviderReadSuccess(
  ctx: TenantContext,
  scope: CircuitScope,
) {
  if (!isRedisConfigured() && getRuntimeEnv().DEVBRIDGE_ENVIRONMENT === "development") return;
  try {
    const redis = getRedis();
    const keys = circuitKeys(ctx, scope);
    await redis.del(keys.failures, keys.open, keys.probe);
  } catch (cause) {
    throw providerUnavailable(ctx, undefined, cause);
  }
}

export async function recordProviderTransientFailure(
  ctx: TenantContext,
  scope: CircuitScope,
) {
  if (!isRedisConfigured() && getRuntimeEnv().DEVBRIDGE_ENVIRONMENT === "development") return;
  try {
    const redis = getRedis();
    const keys = circuitKeys(ctx, scope);
    const count = Number(await redis.incr(keys.failures));
    if (count === 1) await redis.expire(keys.failures, FAILURE_WINDOW_SECONDS);

    if (count >= FAILURE_THRESHOLD) {
      await redis.set(keys.open, String(Date.now() + OPEN_MS), { px: OPEN_MS });
      await redis.del(keys.probe);
    }
  } catch (cause) {
    throw providerUnavailable(ctx, undefined, cause);
  }
}

function circuitKeys(ctx: TenantContext, scope: CircuitScope) {
  const safeScope = [
    "devbridge",
    "circuit",
    "v1",
    ctx.workspaceId,
    scope.providerKind,
    scope.providerConnectionId,
    scope.operationClass,
  ].join(":");
  return {
    failures: `${safeScope}:failures`,
    open: `${safeScope}:open`,
    probe: `${safeScope}:probe`,
  };
}

function numericValue(value: unknown) {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && /^\d+$/.test(value)) return Number(value);
  return null;
}

function providerUnavailable(
  ctx: TenantContext,
  retryAfterMs?: number,
  cause?: unknown,
) {
  return new AppError({
    code: "PROVIDER_UNAVAILABLE",
    requestId: ctx.requestId,
    stage: "provider_call",
    safeDetails: {
      provider: "github",
      retry_after_ms: retryAfterMs ?? null,
    },
    cause,
  });
}
